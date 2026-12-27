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
    async write(key, value, { expectedKey, expectedPhase, expectedCallID, expectedExitAt, expectedPending, ackFirstTool=false, recordRead=false, confirmRead=false, returnUnclaimed=false, acceptContext=false } = {}) {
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
        if(confirmRead){
          if(previous?.phase!=="entered"||!previous.firstToolPending||!previous.requiresRead||
             previous.client!=="codex"||previous.key!==key||previous.successorID!==value.successorID||
             previous.exitAt!==expectedExitAt||!value.readCall||previous.readCall!==value.readCall)return previous;
          const complete={...previous,readComplete:previous.readCall};
          записатьСостояние(path,JSON.stringify(complete)+"\n");
          return complete;
        }
        if(recordRead){
          if(previous?.phase!=="entered"||!previous.firstToolPending||!previous.requiresRead||
             previous.client!=="codex"||previous.key!==key||previous.successorID!==value.successorID||
             previous.exitAt!==expectedExitAt||previous.readCall===value.readCall)return previous;
          const reading={...previous,readCall:value.readCall,readComplete:null};
          записатьСостояние(path,JSON.stringify(reading)+"\n");
          return reading;
        }
        if(ackFirstTool && previous?.requiresRead && (!previous.readCall||previous.readCall!==value.readCall||previous.readComplete!==previous.readCall))return previous;
        if (ackFirstTool && previous?.phase==="entered" && previous.firstToolPending===true &&
            ["codex","opencode"].includes(previous.client) && previous.client===value.client && previous.mode==="context" && previous.key===key &&
            previous.successorID===value.successorID && previous.exitAt===expectedExitAt) {
          const confirmed={...previous,firstToolPending:false};
          записатьСостояние(path,JSON.stringify(confirmed)+"\n");
          return confirmed;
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
