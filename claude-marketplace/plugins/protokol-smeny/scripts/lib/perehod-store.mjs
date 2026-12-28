/** Долговечное резервирование: падение процесса не превращается в право создать ещё одно окно. */
import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { папкаСостояния, записатьСостояние } from "./sostoyanie.mjs";

export function хранилищеПереходов(root) {
  const physical = realpathSync.native(root), directory = папкаСостояния(physical);
  const file = key => {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Invalid transfer key");
    if (realpathSync.native(папкаСостояния(physical)) !== directory) throw new Error("State directory redirected");
    const path = join(directory, "perehod-" + key + ".json");
    if (existsSync(path)) {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 16384) throw new Error("Unsafe transfer record");
    }
    return path;
  };
  return {
    async reserveSource(client, sourceID, key, returnedKey) {
      // The per-epoch key changes on resume. This independent lock never
      // changes with epoch and is obtained only at the side-effect boundary.
      const id = createHash("sha256").update(JSON.stringify(["source",client,physical,sourceID])).digest("hex");
      const value={phase:"source-reserved",sourceID,key};
      if (!returnedKey) return this.reserve(id,value);
      if (client!=="codex" || key===returnedKey) return false;
      // Rotate the reservation only if it still points at this exact closed cycle.
      return await this.write(id,value,{expectedPhase:"source-reserved",expectedKey:returnedKey})===value;
    },
    async read(key) {
      const path = file(key);
      try { return JSON.parse(readFileSync(path, "utf8")); }
      catch (error) { if (error.code === "ENOENT") return undefined; if (error instanceof SyntaxError) return { phase: "unknown" }; throw error; }
    },
    async reserve(key, value) {
      const path = file(key); let fd;
      try { fd = openSync(path, "wx"); }
      catch (error) { if (error.code === "EEXIST") {
        // A tombstone is reusable once, with its own call-id as CAS token.
        const prior=await this.read(key);
        if(prior?.phase!=="review-declined" || !prior.callID || prior.sourceID!==value.sourceID ||
           !["source-reserved","requested","creating"].includes(value.phase) || !prior.audit)return false;
        const audit=await this.read(prior.audit);
        if(audit?.phase!=="review-audit" || audit.key!==prior.key || audit.callID!==prior.callID ||
           audit.sourceID!==prior.sourceID || !audit.denied)return false;
        if(audit.expired){
          if(value.phase!=="source-reserved" || value.key===prior.key || audit.expired<=audit.denied)return false;
        }else if(!audit.approved || audit.approved<=audit.denied)return false;
        return await this.write(key,value,{expectedPhase:prior.phase,expectedCallID:prior.callID})===value;
      } throw error; }
      try { writeFileSync(fd, JSON.stringify(value) + "\n", "utf8"); fsyncSync(fd); }
      finally { closeSync(fd); }
      return true;
    },
    async write(key, value, { expectedKey, expectedPhase, expectedCallID, expectedExitAt, expectedPending, ackFirstTool=false, firstWork=false, firstResult=false, recordRead=false, confirmRead=false, confirmOpenCodeRead=false, returnUnclaimed=false, acceptContext=false } = {}) {
      const lock = file(key) + ".lock"; let fd;
      // Критическая секция целиком синхронна. Между процессами — wx, после аварии
      // занятый lock не даёт разрешения перезаписать состояние или создать окно заново.
      for (let attempt = 0; attempt < 100; attempt++) {
        try { fd = openSync(lock, "wx"); break; }
        catch (error) { if (error.code !== "EEXIST") throw error; await new Promise(ok => setTimeout(ok, 10)); }
      }
      if (fd === undefined) throw new Error("Transfer update busy");
      try {
        const path = file(key); let previous;
        try { previous = JSON.parse(readFileSync(path, "utf8")); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
        // The same exclusive update serializes first use and return. A
        // successful first tool claim is terminal even for a stale caller.
        // The sender may acknowledge its prompt concurrently. Only that
        // monotonic transition is equivalent, and only for this exact ticket.
        if (acceptContext) {
          if(previous?.client!=="opencode" || previous.mode!=="context" || previous.key!==key ||
             previous.sourceID!==value.sourceID || previous.successorID!==value.successorID ||
             previous.knowledgeTransfer!==value.knowledgeTransfer || previous.noPrompt ||
             previous.exitAt!==expectedExitAt || value.phase!=="entered" ||
             !["created","prompted"].includes(previous.phase) ||
             (previous.phase!==expectedPhase && !(expectedPhase==="created" && previous.phase==="prompted")))
            return previous;
          const accepted={...previous,action:"done",phase:"entered",firstToolPending:true,enteredAt:value.enteredAt};
          записатьСостояние(path,JSON.stringify(accepted)+"\n");
          return accepted;
        }
        if (returnUnclaimed) {
          if(!["codex","opencode"].includes(previous?.client) || previous.client!==value.client || previous.mode!=="context" || previous.key!==key ||
             previous.sourceID!==value.sourceID || previous.successorID!==value.successorID ||
             previous.exitAt!==expectedExitAt || !previous.successorID ||
             !(["created","prompted"].includes(previous.phase) ||
               (previous.phase==="entered" && previous.firstToolPending===true)))return previous;
          const returned={...previous,...(previous.client==="opencode" && value.returnID ? {returnID:value.returnID}:{}),action:"create",phase:"returned",firstToolPending:false,reason:"source-changed-before-use",autoResume:value.autoResume===true};
          записатьСостояние(path,JSON.stringify(returned)+"\n");
          return returned;
        }
        if(confirmRead||recordRead){
          if(previous?.phase!=="entered"||(!previous.firstToolPending&&previous.ordinaryExit!==true)||
             previous.firstResultAt||!previous.requiresRead||
             previous.client!=="codex"||previous.key!==key||previous.successorID!==value.successorID||
             previous.exitAt!==expectedExitAt||!value.readCall)return previous;
          if(confirmRead && (previous.readCall!==value.readCall ||
             previous.ordinaryExit===true && previous.readHandoff!==value.readHandoff))return previous;
          if(recordRead && previous.readCall===value.readCall)return previous;
          if(recordRead && previous.ordinaryExit===true && !/^[a-f0-9]{64}$/.test(value.readHandoff??""))return previous;
          const reading={...previous,readCall:value.readCall,readComplete:confirmRead?value.readCall:null,
            ...(recordRead && previous.ordinaryExit===true ? {readHandoff:value.readHandoff} : {})};
          if(recordRead && previous.ordinaryExit===true)delete reading.firstWorkCalls;
          записатьСостояние(path,JSON.stringify(reading)+"\n");
          return reading;
        }
        if(confirmOpenCodeRead){
          if(previous?.phase!=="entered"||previous.ordinaryExit!==true||previous.client!=="opencode"||
             previous.firstToolPending!==false||previous.firstResultAt||previous.key!==key||
             previous.successorID!==value.successorID||previous.exitAt!==expectedExitAt||
             !Number.isSafeInteger(value.ordinaryReadAt)||value.ordinaryReadAt<previous.enteredAt||
             value.ordinaryReadAt>Date.now()||!/^[a-f0-9]{64}$/.test(value.readHandoff??""))return previous;
          const read={...previous,ordinaryReadAt:value.ordinaryReadAt,readHandoff:value.readHandoff};
          записатьСостояние(path,JSON.stringify(read)+"\n");
          return read;
        }
        // Ordinary ownership and proof of reading each have their own event.
        if(ackFirstTool && previous?.ordinaryExit!==true && previous?.requiresRead &&
           (!previous.readCall||previous.readCall!==value.readCall||previous.readComplete!==previous.readCall))return previous;
        if (ackFirstTool && previous?.phase==="entered" && previous.firstToolPending===true &&
            ["codex","opencode"].includes(previous.client) && previous.client===value.client && previous.mode==="context" && previous.key===key &&
            previous.successorID===value.successorID && previous.exitAt===expectedExitAt) {
          if(previous.ordinaryExit===true && previous.client==="opencode" && value.ordinaryReadAt!==undefined &&
             (!Number.isSafeInteger(value.ordinaryReadAt) || value.ordinaryReadAt<previous.enteredAt ||
              !/^[a-f0-9]{64}$/.test(value.readHandoff??"") ||
              value.ordinaryReadAt>Date.now()))return previous;
          const confirmed={...previous,firstToolPending:false,
            ...(previous.ordinaryExit===true && previous.client==="opencode" && value.ordinaryReadAt!==undefined ?
              {ordinaryReadAt:value.ordinaryReadAt,readHandoff:value.readHandoff} : {}),
            ...(previous.ordinaryExit===true ? {firstToolClaimedAt:Date.now()} : {})};
          записатьСостояние(path,JSON.stringify(confirmed)+"\n");
          return confirmed;
        }
        if(firstWork || firstResult){
          if(previous?.phase!=="entered" || previous.ordinaryExit!==true ||
             previous.firstResultAt || previous.key!==key || previous.client!==value.client ||
             previous.successorID!==value.successorID || previous.exitAt!==expectedExitAt)return previous;
          if(previous.client==="opencode"){
            if(!firstResult || previous.firstToolPending!==false || !Number.isSafeInteger(previous.ordinaryReadAt) ||
               !Number.isSafeInteger(previous.firstToolClaimedAt) || !Number.isSafeInteger(value.firstResultAt) ||
               value.firstResultAt<Math.max(previous.firstToolClaimedAt,previous.ordinaryReadAt) ||
               value.firstResultAt>Date.now())return previous;
            const completed={...previous,firstResultAt:value.firstResultAt};
            записатьСостояние(path,JSON.stringify(completed)+"\n");
            return completed;
          }
          if(previous.firstToolPending!==false || !Number.isSafeInteger(previous.firstToolClaimedAt) ||
             !previous.readCall || previous.readComplete!==previous.readCall ||
             previous.readHandoff!==value.readHandoff || previous.readCall!==value.readCall)return previous;
          if(firstWork){
            if(previous.client!=="codex" || typeof value.firstWorkCall!=="string" ||
               !value.firstWorkCall || value.firstWorkCall.length>200)return previous;
            const pending=previous.firstWorkCalls??[];
            const firstWorkCalls=value.discardWorkCall ? pending.filter(id=>id!==value.firstWorkCall) :
              pending.includes(value.firstWorkCall) ? pending : [...pending,value.firstWorkCall];
            const started={...previous,firstWorkCalls};
            const data=JSON.stringify(started)+"\n";
            if(Buffer.byteLength(data)>16384)return previous;
            записатьСостояние(path,data);
            return started;
          }
          if((previous.client==="codex" && !previous.firstWorkCalls?.includes(value.firstResultID)) ||
             !Number.isSafeInteger(value.firstResultAt) ||
             value.firstResultAt<previous.firstToolClaimedAt || value.firstResultAt>Date.now())return previous;
          const completed={...previous,firstResultAt:value.firstResultAt,
            ...(value.firstResultID ? {firstResultID:value.firstResultID} : {})};
          delete completed.firstWorkCalls;
          записатьСостояние(path,JSON.stringify(completed)+"\n");
          return completed;
        }
        if (previous?.phase === "entered" || previous?.phase === "returned" ||
            (expectedPending!==undefined && previous?.pendingAdmission!==expectedPending)) return previous;
        if ((expectedKey !== undefined && (previous?.key!==expectedKey || previous.sourceID!==value.sourceID)) ||
            (expectedExitAt !== undefined && previous?.exitAt !== expectedExitAt) ||
            (expectedPhase !== undefined && previous?.phase !== expectedPhase) ||
            (expectedCallID !== undefined && previous?.callID !== expectedCallID)) return previous;
        записатьСостояние(path, JSON.stringify(value) + "\n");
        return value;
      } finally { closeSync(fd); rmSync(lock, { force: true }); }
    },
  };
}
