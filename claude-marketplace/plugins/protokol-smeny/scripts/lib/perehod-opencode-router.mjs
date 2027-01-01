/** Реактивный переход родного профиля OpenCode: только после durable execution.succeeded. */
import { lineage } from "./continuity.mjs";
import { join, resolve } from "node:path";
import { eventForLine } from "./research-events.mjs";
import {budgetHook} from "./review-budget.mjs";
import { release as checkPackage } from "./review-pair.mjs";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync, readFileSync, readdirSync, statSync } from "node:fs";
import { профильOpenCode, роднойСтартOpenCode, свидетельстваOpenCode, работаOpenCode, свежестьСдачиOpenCode, пишетВСостояниеПерехода } from "./perehod-opencode-profiles.mjs";
import { папкаСостояния, записатьСостояние } from "./sostoyanie.mjs";
import { обычныйJSON } from "./perehod-portable.mjs";
import { политикаПерехода } from "./perehod-policy.mjs";
import { хранилищеПереходов } from "./perehod-store.mjs";
import { выполнитьПереход, инструкцияШтатнойСдачи, принятьВход, ключПерехода, безопаснаяПроверкаОкна, содержательнаяКомандаРаботы, файлРаботы } from "./perehod-smeny.mjs";
import { окноOpenCode, транспортOpenCode } from "./perehod-opencode.mjs";
import { передачаКонтекста, передачаШтатнойСдачи, сообщениеКонтекста, прочестьКонтекст, штатнаяПередача } from "./perehod-konteksta.mjs";

const valid = id => typeof id === "string" && /^ses_[A-Za-z0-9]{1,75}$/.test(id);
function строкиЧтения(output){
  if(typeof output!=="string")return [];
  const raw=output.replace(/\r\n/g,"\n");
  const content=/(?:^|\n)<content>\n([\s\S]*?)\n<\/content>(?:\n|$)/.exec(raw)?.[1];
  if(content===undefined&&/^<(?:path|type)>/.test(raw))return [];
  return (content??raw).split("\n").map(row=>/^[ \t]*(\d+)(?::|[ \t]*\|)[ \t]?(.*)$/u.exec(row)).filter(Boolean);
}
function чтениеШтатнойПередачи(messages,current,exitAt){
  if(!current || !Array.isArray(messages))return 0;
  const lines=current.text.split("\n"),seen=new Map();
  for(const message of messages){
    if(message.type!=="assistant")continue;
    for(const part of message.content??[]){
      if(part.type!=="tool" || part.name!=="read" || part.state?.status!=="completed")continue;
      const at=Number(part.time?.completed);
      const file=part.state.input?.filePath??part.state.input?.path;
      if(!Number.isSafeInteger(at)||at<exitAt||typeof file!=="string"||typeof part.state.output!=="string")continue;
      try{
        if(realpathSync.native(file)!==current.path)continue;
        for(const item of строкиЧтения(part.state.output)){
          const index=Number(item[1])-1;
          if(index>=0&&index<lines.length&&item[2]===lines[index]&&at<(seen.get(index)??Infinity))
            seen.set(index,at);
        }
      }catch{ /* Ignore a read result from an unavailable file. */ }
    }
  }
  if(seen.size!==lines.length)return 0;
  let completed=0;
  for(const at of seen.values())completed=Math.max(completed,at);
  return completed;
}
function рабочийФайл(cwd,input,current){
  const file=input?.filePath??input?.file_path??input?.path;
  return !!файлРаботы(cwd,file,current?.path);
}
function подтверждённоеРабочееЧтение(cwd,state,current){
  const path=state.input?.filePath??state.input?.file_path??state.input?.path;
  const stat=файлРаботы(cwd,path,current?.path);
  if(!stat?.size||stat.size>8*1024*1024)return false;
  try{
    const lines=readFileSync(resolve(cwd,path),"utf8").replace(/^\uFEFF/,"").split(/\r?\n/);
    return строкиЧтения(state.output).some(row=>row[2].trim()&&lines[Number(row[1])-1]===row[2]);
  }catch{return false;}
}
function первоеДействиеOpenCode(messages,cwd,plan,current){
  const start=Math.max(plan.ordinaryReadAt,plan.firstToolClaimedAt);
  const result=работаOpenCode(messages,plan.successorID);
  const times=[];
  for(const command of result?.commands??[]){
    if(!command.success||command.start<start)continue;
    try{
      const actual=realpathSync.native(resolve(cwd,command.workdir??"."));
      if(содержательнаяКомандаРаботы(command.command,cwd,current?.path,{...command,cwd:actual}))times.push(command.at);
    }catch{ /* The working directory could not be established. */ }
  }
  for(const message of messages){
    if(message.type!=="assistant")continue;
    for(const part of message.content??[]){
      if(part.type!=="tool" || !/^(?:read|edit|write)$/.test(part.name) || part.state?.status!=="completed" ||
         !рабочийФайл(cwd,part.state.input,current))continue;
      if(part.name==="read"&&!подтверждённоеРабочееЧтение(cwd,part.state,current))continue;
      const ran=Number(part.time?.ran??part.time?.created),at=Number(part.time?.completed);
      if(Number.isSafeInteger(ran)&&ran>=start&&Number.isSafeInteger(at)&&at>=ran)times.push(at);
    }
  }
  return times.length ? Math.min(...times) : 0;
}
export function роутерПереходаOpenCode(ctx, directory, { projectTrusted = false, proofs = свидетельстваOpenCode, policyFor = политикаПерехода, nativeStartFor = роднойСтартOpenCode } = {}) {
  const cwd = realpathSync.native(directory);
  // A temporarily missing sender cannot erase a cancellation we have seen.
  const returnedHere=new Map(),seenStops=new Map(),seenRequests=new Map(),undated=new Map();
  // Store only observed boundaries, never message text. Immutable timestamps
  // avoid lowering a newer boundary when two hook processes overlap.
  function remember(map,id,at=0){
    if(!valid(id))return 0;
    const directory=папкаСостояния(cwd);
    const prefix="handoff-"+(map===seenStops?"stop-":"request-")+createHash("sha256").update(id).digest("hex")+"-";
    let last=map.get(id)??0;
    for(const name of readdirSync(directory)){
      if(!name.startsWith(prefix))continue;
      const match=/^([1-9][0-9]{0,15})\.json$/.exec(name.slice(prefix.length));
      if(!match)continue;
      const value=Number(match[1]);
      if(Number.isSafeInteger(value))last=Math.max(last,value);
    }
    if(Number.isSafeInteger(at)&&at>last){
      last=at;
      map.set(id,last);
      записатьСостояние(join(directory,prefix+last+".json"),"{}\n");
    }
    if(last>0)map.set(id,last);
    return last;
  }
  function eventTime(at,id,kind,row,position){
    if(Number.isSafeInteger(at)&&at>0)return at;
    // The first observation is a conservative boundary for a missing timestamp.
    // Never let an undated event mask a known newer timestamp.
    const key=JSON.stringify([id,kind,row?.id??position]);
    const signature=createHash("sha256").update(JSON.stringify([row?.type,row?.content,row?.error])).digest('hex');
    if(undated.get(key)?.signature!==signature)undated.set(key,{signature,at:Date.now()});
    return undated.get(key).at;
  }
  const policy = () => null;
  const path = id => join(папкаСостояния(cwd), "perehod-epoch-" + id + ".json");
  const load = id => valid(id) ? обычныйJSON(path(id)) : null;
  const save = (id, value) => записатьСостояние(path(id), JSON.stringify(value));
  const starts = new Map();
  const proofFor = (id,extra={}) => {
    const epoch=load(id);
    return proofs(cwd,id,{projectTrusted,epochAt:epoch?.epochAt,nativeStartAt:epoch?.nativeStartAt,...extra});
  };
  // A sealed file alone cannot prove that the owner still wants the same work.
  async function livePoint(record) {
    try {
      if (!record || record.mode !== "context" || record.cwd !== cwd || !valid(record.sourceID)) return false;
      const sid = record.sourceID, epoch = load(sid);
      if (!epoch?.idleCheck?.accepted || epoch.idleCheck.repeat !== false || epoch.idleCheck.backgroundCount !== 0 ||
          (!record.ordinaryExit && (epoch.context?.exitAt !== record.exitAt ||
            epoch.context.knowledgeTransfer !== record.knowledgeTransfer))) return false;
      const sourceProof = await proofFor(sid,record.ordinaryExit&&record.knowledgeTransfer ?
        {successorID:record.successorID,expectedTransfer:record.knowledgeTransfer} : {});
      const messages = await ctx.session.context({ sessionID:sid });
      const info = await ctx.session.get({ sessionID:sid });
      const assistant = [...messages].reverse().find(m=>m.type==="assistant");
      const users = messages.filter(m=>m.type==="user");
      if (info.id!==sid || info.parentID || info.outcome!=="succeeded" || !assistant || assistant.error ||
          (info.agent??assistant.agent)!=="build" || !users.length ||
          users.some(m=>!Number.isSafeInteger(m.time?.created) || m.time.created>record.exitAt) ||
          !Number.isSafeInteger(info.time?.idle) || !Number.isSafeInteger(info.time?.busy) ||
          info.time.busy>epoch.idleCheck.at || info.time.idle<epoch.idleCheck.at) return false;
      const native=окноOpenCode(info,"build"),work=работаOpenCode(messages,sid);
      if(!work || native.cwd!==cwd || native.permissionsFingerprint!==record.permissionsFingerprint ||
          native.effort!==record.effort || native.model.id!==record.model.id || native.model.providerID!==record.model.providerID ||
          ключПерехода({...native,client:"opencode",epoch:epoch.epoch,thresholdAt:epoch.thresholdAt})!==record.key)return false;
      const receipt=передачаКонтекста({...native,...epoch,client:"opencode",background:[],
        lastUserAt:users.at(-1).time.created,lastWriteAt:work.lastWriteAt,lastCommand:work.commands.at(-1)},sourceProof,{plan:record});
      if(!receipt || receipt.transfer!==record.knowledgeTransfer)return false;
      if(!record.ordinaryExit)return !!прочестьКонтекст(cwd,record);
      const fresh=свежестьСдачиOpenCode(work,receipt,sourceProof.profile,cwd,sid);
      return fresh!==null && Math.max(fresh,sourceProof.lastWriteAt??0)<=record.exitAt;
    } catch { return false; }
  }
  async function returnUnused(record) {
    const returnID=randomUUID();
    const saved=await хранилищеПереходов(cwd).write(record.key,{...record,returnID},
      {returnUnclaimed:true,expectedExitAt:record.exitAt});
    if(saved?.phase!=="returned")return false;
    // The local check may itself write a return after the owner's request.
    // Only the exact receipt observed here can use the live sender boundary.
    if(saved.returnID===returnID && record.phase==="entered" && record.firstToolPending===true &&
       saved.sourceID===record.sourceID && saved.successorID===record.successorID &&
       saved.exitAt===record.exitAt && saved.key===record.key){
      const path=join(папкаСостояния(cwd),"perehod-"+record.key+".json");
      returnedHere.set(record.key,{returnID,time:statSync(path).mtimeMs});
    }
    return true;
  }
  async function entry(id,canDeliver=true,deliver=null) {
    if (!policy() || !valid(id)) return null;
    const info = await ctx.session.get({ sessionID: id });
    const tag = info.metadata?.protocolTransfer;
    if (!tag || !/^[a-f0-9]{64}$/.test(tag.key) || !valid(tag.sourceID)) return null;
    const store = хранилищеПереходов(cwd), record = await store.read(tag.key);
    if (!record || record.successorID !== id || record.sourceID !== tag.sourceID || !["created", "prompted"].includes(record.phase)) return null;
    if(record.noPrompt || (record.mode==="context" && !canDeliver))return null;
    const proof = (await proofFor(id))?.entry;
    if(record.mode==="context"){
      if(!await livePoint(record)){await returnUnused(record);return {action:"wait",notice:"Переход удержан. Источник остановлен, изменился или недоступен. Не продолжай прежнее дело. Сверь последние сообщения владельца."};}
    }else if(record.knowledgeTransfer){
      const sourceEpoch=load(record.sourceID);
      const source=await proofFor(record.sourceID,{successorID:id,expectedTransfer:record.knowledgeTransfer});
      if(source?.receipt?.transfer!==record.knowledgeTransfer)return null;
    }
    const accepted = принятьВход(record, окноOpenCode(info, record.agent), proof, id);
    if (accepted.action === "done") {
      let notice=null;
      if(record.mode==="context"){
        const once=createHash("sha256").update("notice:"+tag.key+":"+id).digest("hex");
        if(!await store.reserve(once,{phase:"notice-reserved",sourceID:record.sourceID,successorID:id}))
          return {action:"wait"};
        try {
          notice=сообщениеКонтекста(cwd,record);
          if(record.ordinaryExit){
            const current=штатнаяПередача(cwd,record.client,record.sourceID);
            if(!current)throw Error("Changed stock handoff");
            if(current.hash!==record.ordinaryHandoff)notice+=" Общая передача обновилась после создания окна.";
            notice+=" Открой начало файла "+JSON.stringify(current.path)+" штатным инструментом чтения.";
          }
          if(deliver)await deliver(notice);
        } catch {
          await returnUnused(record);
          return {action:"wait",reason:"notice-delivery"};
        }
      }
      const current=await store.read(tag.key);
      if(!current||current.successorID!==id||current.exitAt!==record.exitAt ||
         !["prompted","created"].includes(current.phase))return {action:"wait"};
      const saved=await store.write(tag.key, { ...record, ...accepted, enteredAt:proof.at, firstToolPending:!!notice },
        {expectedPhase:current.phase,expectedExitAt:record.exitAt,acceptContext:!!notice});
      if(saved?.phase!=="entered"||saved.successorID!==id)return {action:"wait"};
      if(notice)return {...accepted,notice};
    }
    return accepted;
  }
  async function receiver(id,epoch,info) {
    if (!info?.metadata?.protocolTransfer && !lineage(cwd,id)) return false;
    const tag=info?.metadata?.protocolTransfer;
    if(!tag || !/^[a-f0-9]{64}$/.test(tag.key))return true;
    const r=await хранилищеПереходов(cwd).read(tag.key);
    if(!r || r.phase!=="entered" || r.successorID!==id || !r.enteredAt ||
       !(epoch.lowAt>r.enteredAt && epoch.thresholdAt>epoch.lowAt))return true;
    const messages=await ctx.session.context({sessionID:id});
    return !messages.some(m=>m.type==="user" && m.time?.created>r.enteredAt &&
      m.time.created<epoch.thresholdAt && m.content?.some(part=>part.type==="text" && !part.synthetic &&
      typeof part.text==="string" && part.text.trim() && !/^(?:This is an app-generated request|Stop hook feedback:|<hook_prompt)/.test(part.text.trim())));
  }
  return {
    async beforeStop(id,deliver){
      if(!policy())return false;
      if(typeof deliver!=="function")return null;
      const accepted=await entry(id,true,deliver);
      return accepted?.reason==="notice-delivery"?"returned":accepted?.notice&&accepted.action==="done"?"sent":null;
    },
    async retired(id,sourceOnly=false,input) {
      if(!sourceOnly)return false;
      // Preserve eligibility, late cancellation, acknowledgement and duplicate
      // suppression. A genuine local user message releases tool use only.
      const retired=await this.trackTransfer(id,sourceOnly,input);
      if(sourceOnly || !retired)return retired;
      try{
        const info=await ctx.session.get({sessionID:id});
        if(info?.id!==id || info.parentID || realpathSync.native(info.location.directory)!==cwd)return true;
        cancelledAt(info,null);
        const messages=await ctx.session.context({sessionID:id});
        const firstUser=messages.find(m=>m.type==="user");
        const realRequest=row=>row.type==="user" && row.content?.some(part=>
            part.type==="text" && !part.synthetic && typeof part.text==="string" && part.text.trim() &&
            !/^(?:This is an app-generated request|Stop hook feedback:|<hook_prompt)/i.test(part.text.trim()));
        function forgetRemoved(id,rows,kind){
          for(const k of undated.keys()){
            const [sid,field,index]=JSON.parse(k);
            if(id!==sid || field!==kind || !Number.isInteger(index))continue;
            const r=rows[index];
            if(!r || r.id!=null || (kind==="error"
              ? r.type!=="assistant" || !r.error || (Number.isSafeInteger(r.time?.completed??r.time?.created) && (r.time?.completed??r.time?.created)>0)
              : !realRequest(r) || (Number.isSafeInteger(r.time?.created) && r.time.created>0)))undated.delete(k);
          }
        }
        function cancelledAt(session,rows){
          if(rows)forgetRemoved(session.id,rows,"error");
          let last=seenStops.get(session.id)??0;
          for(const [field,at] of [['cancelledAt',session.cancelledAt],['time.cancelled',session.time?.cancelled]]){
            if(at==null || (Number.isSafeInteger(at)&&at>0))
              undated.delete(JSON.stringify([session.id,field,session.id]));
            if(at!=null)last=Math.max(last,eventTime(at,session.id,field,session,0));
          }
          const stopped=["cancelled","aborted","interrupted"].includes(session.outcome);
          const when=session.cancelledAt??session.time?.cancelled??session.time?.idle;
          // A new episode must not reuse the previous undated cancellation.
          if(!stopped || (Number.isSafeInteger(when)&&when>0))
            undated.delete(JSON.stringify([session.id,'outcome',session.id]));
          if(stopped)last=Math.max(last,eventTime(when,session.id,'outcome',session,0));
          for(const [index,row] of (rows??[]).entries())if(row.type==="assistant"&&row.error)
            last=Math.max(last,eventTime(row.time?.completed??row.time?.created,session.id,'error',row,index));
          last=remember(seenStops,session.id,last);
          return last;
        }
        function sourceBoundary(sender,rows){
          forgetRemoved(sender.id,rows,"request");
          let last=seenRequests.get(sender.id)??0;
          for(const [index,row] of rows.entries())if(realRequest(row))
            last=Math.max(last,eventTime(row.time?.created,sender.id,'request',row,index));
          last=Math.max(last,seenRequests.get(sender.id)??0);
          last=remember(seenRequests,sender.id,last);
          return Math.max(last,cancelledAt(sender,rows));
        }
        // A sender may go offline before the recipient first reads it.
        // Observe local requests in the same cache as remote requests, but do
        // not compare the owner's own message to itself.
        sourceBoundary(info,messages);
        let revoked=cancelledAt(info,messages);
        if(await this.trackTransfer(id,true)){
          const folder=папкаСостояния(cwd);
          const sent=readdirSync(folder).filter(n=>/^perehod-[0-9a-f]{64}\.json$/.test(n))
            .map(n=>обычныйJSON(join(folder,n),16384))
            .filter(r=>r?.client==="opencode" && r.mode==="context" && r.cwd===cwd && r.sourceID===id &&
              ["creating","created","prompted","entered","failed"].includes(r.phase));
          const old=info.metadata?.protocolTransfer?.sourceID;
          if(old && valid(old)){
            revoked=Math.max(revoked,remember(seenStops,old),remember(seenRequests,old));
            const prior=await ctx.session.get({sessionID:old}).catch(()=>null);
            if(prior?.id===old){
              const events=await ctx.session.context({sessionID:old}).catch(()=>null);
              revoked=Math.max(revoked,events?sourceBoundary(prior,events):cancelledAt(prior,null));
            }
          }
          revoked=Math.max(revoked,seenStops.get(id)??0,remember(seenStops,old),remember(seenRequests,old));
          return sent.length!==1 || !messages.some(m=>m.type==="user" &&
            Number.isSafeInteger(m.time?.created) && m.time.created>Math.max(revoked,sent[0].exitAt) &&
            m.content?.some(part=>part.type==="text" && !part.synthetic && typeof part.text==="string" &&
              part.text.trim() && !/^(?:This is an app-generated request|Stop hook feedback:|<hook_prompt)/i.test(part.text.trim())));
        }
        const tag=info.metadata?.protocolTransfer;
        if(!tag)return true;
        const plan=await хранилищеПереходов(cwd).read(tag.key);
        if(!plan || plan.key!==tag.key || plan.client!=="opencode" || plan.successorID!==id || plan.sourceID!==tag.sourceID || plan.cwd!==cwd)return true;
        let liveBoundary=Math.max(remember(seenStops,tag.sourceID),remember(seenRequests,tag.sourceID))>plan.exitAt;
        let after=Math.max(revoked,plan.exitAt,plan.enteredAt??0,remember(seenStops,tag.sourceID),remember(seenRequests,tag.sourceID));
        try{
          const sender=await ctx.session.get({sessionID:tag.sourceID});
          if(sender?.id!==tag.sourceID)throw Error('missing sender');
          after=Math.max(after,cancelledAt(sender,null));
          const sourceMessages=await ctx.session.context({sessionID:tag.sourceID});
          const boundary=sourceBoundary(sender,sourceMessages);
          after=Math.max(after,boundary);
          liveBoundary=boundary>plan.exitAt;
        }catch{
          if(plan.phase!=="returned")return true;
        }
        after=Math.max(after,seenStops.get(id)??0,remember(seenStops,tag.sourceID),remember(seenRequests,tag.sourceID));
        const request=messages.filter(m=>m.type==="user" && Number.isSafeInteger(m.time?.created) &&
          m.time.created>after && m.content?.some(part=>
          part.type==="text" && !part.synthetic && typeof part.text==="string" &&
          !(m===firstUser && /^Войди в смену\.?$/i.test(part.text.trim())) &&
          part.text.trim() && !/^(?:This is an app-generated request|Stop hook feedback:|<hook_prompt)/i.test(part.text.trim())))
          .sort((a,b)=>b.time.created-a.time.created)[0];
        if(!request)return true;
        if(plan.phase!=="returned")return false;
        const path=join(папкаСостояния(cwd),"perehod-"+tag.key+".json");
        const time=statSync(path).mtimeMs;
        if(request.time.created>Math.ceil(time))return false;
        if(!plan.returnID)return true;
        // The owner's command can cause its own return. A restart may honor only
        // that command, after all more recent cancellations and requests above.
        const claim=createHash("sha256").update(JSON.stringify([
          "direct-after-return",cwd,tag.key,tag.sourceID,id,plan.exitAt,plan.enteredAt,
          plan.returnID,time,request.time.created,request.id??null
        ])).digest("hex");
        const store=хранилищеПереходов(cwd);
        const here=returnedHere.get(tag.key);
        if(liveBoundary && here?.time===time && here.returnID===plan.returnID)
          await store.reserve(claim,{phase:"direct-after-return"});
        return (await store.read(claim))?.phase!=="direct-after-return";
      }catch{return true;}
    },
    async trackTransfer(id,sourceOnly,input) {
      if(!policy())return false;
      if(!valid(id) || !policy())return false;
      if(!sourceOnly){
        // The pre-tool gate must run before a tool can change the project.
        try{
          const info=await ctx.session.get({sessionID:id});
          const tag=info?.metadata?.protocolTransfer;
          if(tag){
            if(info.id!==id||!valid(tag.sourceID)||!/^[a-f0-9]{64}$/.test(tag.key))return true;
            const store=хранилищеПереходов(cwd),plan=await store.read(tag.key);
            if(!plan||plan.key!==tag.key||plan.cwd!==cwd||plan.sourceID!==tag.sourceID||plan.successorID!==id||
               plan.noPrompt||!["created","prompted","entered"].includes(plan.phase))return true;
            if(plan.mode==="context" && (plan.phase!=="entered"||plan.firstToolPending)){
              if(!await livePoint(plan)){await returnUnused(plan);return true;}
              if(plan.phase==="entered"){
                let ordinaryReadAt,readHandoff;
                if(plan.ordinaryExit){
                  const tool=input?.tool_name;
                  if(!tool)return Boolean(input);
                  const current=штатнаяПередача(cwd,plan.client,plan.sourceID);
                  if(/^(?:Glob|Grep|WebFetch|WebSearch|Skill|Question)$/i.test(tool))return false;
                  const isRead=/^Read$/i.test(tool);
                  if(isRead&&!рабочийФайл(cwd,input.tool_input,current))return false;
                  const shell=input.tool_input?.command??input.tool_input?.cmd;
                  const safeShell=/^(?:Bash|PowerShell|shell|exec_command)$/i.test(tool)&&безопаснаяПроверкаОкна(shell);
                  if(safeShell&&!содержательнаяКомандаРаботы(shell,cwd,current?.path))return false;
                  ordinaryReadAt=чтениеШтатнойПередачи(await ctx.session.context({sessionID:id}),current,
                    Math.max(plan.enteredAt,info.time?.created??plan.enteredAt));
                  if(ordinaryReadAt)readHandoff=current.hash;
                  else ordinaryReadAt=undefined;
                }
                const saved=await store.write(tag.key,{...plan,firstToolPending:false,ordinaryReadAt,readHandoff},
                  {expectedPhase:"entered",expectedExitAt:plan.exitAt,ackFirstTool:true});
                if(saved?.phase!=="entered"||saved.firstToolPending!==false)return true;
              }
            }
          }
        }catch{return true}
      }
      const dir=папкаСостояния(cwd);
      for(const name of readdirSync(dir).filter(n=>/^perehod-[0-9a-f]{64}\.json$/.test(n))){
        const plan=обычныйJSON(join(dir,name),16384);
        if(plan?.mode!=="context" || plan.client!=="opencode" || plan.cwd!==cwd || plan.sourceID!==id ||
           name!=="perehod-"+plan.key+".json" || !["creating","created","prompted","entered","failed"].includes(plan.phase) ||
           plan.notCreated || (plan.phase==="failed"&&plan.noPrompt===true))continue;
        if(!sourceOnly && (plan.phase==="prompted" || (plan.phase==="created" && plan.noPrompt===false) ||
            (plan.phase==="entered" && plan.firstToolPending===true)) &&
            !await livePoint(plan) && await returnUnused(plan))continue;
        return true;
      }
      return false;
    },
    research(input,notice){
      budgetHook({...input,cwd},"opencode",notice);
      return eventForLine({...input,cwd});
    },
    protect(input){
      const block=budgetHook({...input,cwd,hook_event_name:"PreToolUse"},"opencode");
      if(block)return block.hookSpecificOutput.permissionDecisionReason;
      // Some project bridges replace the generic entry hook. Check before dispatch.
      const refusal=checkPackage({...input,cwd})?.hookSpecificOutput?.permissionDecisionReason;
      if(refusal)return refusal;
      const early=eventForLine({...input,cwd});
      if(early)return early;
      return профильOpenCode(cwd,{projectTrusted})&&пишетВСостояниеПерехода(input,cwd)?"Папку состояния автосмены пишут только её штатные приборы; квитанции и резервирование не являются заметками агента.":null;},
    async beginStart(id, reason) {
      if (!policy() || !valid(id)) return null;
      const before = профильOpenCode(cwd,{projectTrusted}) === "redaktum" ? await nativeStartFor(cwd,id) : null;
      const attempt={id,reason,before,at:Date.now()}; starts.set(id,attempt); return attempt;
    },
    async start(id, reason, attempt, hooksSucceeded = false) {
      if (!policy() || !valid(id)) return;
      const info = await ctx.session.get({ sessionID: id });
      if (info.parentID || realpathSync.native(info.location.directory) !== cwd) return;
      const completedAt=Date.now(), pending=starts.get(id); starts.delete(id);
      const causal=attempt && attempt===pending && attempt.id===id && attempt.reason===reason;
      const at = causal ? attempt.at : completedAt;
      let nativeStartAt=null;
      if (профильOpenCode(cwd,{projectTrusted}) === "redaktum" && causal && hooksSucceeded) {
        const after=await nativeStartFor(cwd,id);
        if (Number.isSafeInteger(after) && after > 0 && after !== attempt.before && after >= at && after <= completedAt) nativeStartAt=after;
      }
      // Reopening the sender to inspect it is not itself an amendment.
      // Keep the sealed source evidence until return or the first work claim.
      if(reason==="resume" && load(id)?.thresholdAt && await this.retired(id,true))return;
      save(id, { id, cwd, epoch: reason + ":" + at, epochAt: at, nativeStartAt });
    },
    async afterTool(id, usage) {
      if(!policy())return backupAfterTool(cwd,id,usage);
      if (!policy() || !valid(id)) return;
      if (await this.retired(id,true))return;
      const result = await entry(id);
      if(result?.notice)return result.notice;
      const info=await ctx.session.get({sessionID:id});
      const tag=info?.metadata?.protocolTransfer;
      if(tag&&/^[a-f0-9]{64}$/.test(tag.key)){
        const store=хранилищеПереходов(cwd);
        let plan=await store.read(tag.key);
        if(plan?.ordinaryExit===true&&plan.successorID===id&&plan.sourceID===tag.sourceID&&
           plan.phase==="entered"&&plan.firstToolPending===false&&!plan.firstResultAt){
          const messages=await ctx.session.context({sessionID:id});
          const current=штатнаяПередача(cwd,plan.client,plan.sourceID);
          if(current && plan.readHandoff!==current.hash){
            const ordinaryReadAt=чтениеШтатнойПередачи(messages,current,
              Math.max(plan.enteredAt,info.time?.created??plan.enteredAt));
            if(ordinaryReadAt)plan=await store.write(tag.key,{...plan,ordinaryReadAt,readHandoff:current.hash},
              {confirmOpenCodeRead:true,expectedExitAt:plan.exitAt});
          }
          const firstResultAt=current&&plan?.readHandoff===current.hash&&первоеДействиеOpenCode(messages,cwd,plan,current);
          if(firstResultAt)await store.write(tag.key,{...plan,firstResultAt},
            {firstResult:true,expectedExitAt:plan.exitAt});
        }
      }
      const epoch = load(id);
      if (!epoch || epoch.id !== id || epoch.cwd !== cwd) return;
      if(epoch.idleCheck || epoch.context){delete epoch.idleCheck;delete epoch.context;save(id,epoch);}
      if (!epoch.thresholdAt && usage?.used>0 && usage.used<usage.threshold*0.75) {
        epoch.lowAt=Date.now();save(id,epoch);
      }
      if (!epoch.thresholdAt) {
        if (!Number.isSafeInteger(usage?.used) || !Number.isSafeInteger(usage?.threshold) || usage.threshold <= 0 || usage.used < usage.threshold) return;
        epoch.thresholdAt=Date.now();
        save(id, epoch);
      }
      if(await receiver(id,epoch,info))return;
      const proof = await proofFor(id);
      if (!proof?.receipt || proof.receipt.at < epoch.thresholdAt)
        return инструкцияШтатнойСдачи(epoch,proof?.entry,proof?.profile==="portable");
    },
    async idle(id, background, accepted, repeat) {
      if (!policy() || !valid(id)) return;
      const epoch = load(id);
      if (!epoch) return;
      const known=Array.isArray(background);
      save(id, { ...epoch, idleCheck: { at: Date.now(), accepted: known && accepted === true, repeat: repeat !== false, backgroundCount: known ? background.length : null } });
    },
    async completed(event) {
      const id = event?.data?.sessionID;
      if (event?.type !== "session.execution.succeeded" || !policy() || !valid(id)) return null;
      await entry(id,false);
      async function evidence() {
        const now = Date.now(), p = policy(), epoch = load(id);
        const info = await ctx.session.get({ sessionID: id });
        if (!p || !epoch?.thresholdAt || info.parentID || info.outcome !== "succeeded" || info.time?.idle !== event.created || info.time.idle < info.time.busy || !epoch.idleCheck?.accepted || epoch.idleCheck.repeat !== false || epoch.idleCheck.backgroundCount !== 0 || epoch.idleCheck.at < info.time.busy || epoch.idleCheck.at > event.created) return null;
        const messages = await ctx.session.context({ sessionID: id });
        const user = [...messages].reverse().find(m => m.type === "user");
        const assistant = [...messages].reverse().find(m => m.type === "assistant");
        const agent = info.agent ?? assistant?.agent;
        // Режим плана и неизвестные агенты не получают автоматический запуск другого окна.
        if (agent !== "build" || assistant?.error) return null;
        const native = окноOpenCode(info, agent);
        // A claimed M receipt is scoped to the sole persisted successor. Never use it to create another window.
        const transferKey=ключПерехода({...native,client:"opencode",epoch:epoch.epoch,thresholdAt:epoch.thresholdAt});
        const previous=await хранилищеПереходов(cwd).read(transferKey);
        if(!previous && (await retiredSource(id) || await receiver(id,epoch,info)))return null;
        let scoped={};
        if (previous?.knowledgeTransfer && ["created","prompted","entered"].includes(previous.phase)) {
          if (previous.key!==transferKey || previous.sourceID!==id || previous.cwd!==cwd || !valid(previous.successorID) || previous.successorID===id) return null;
          scoped={successorID:previous.successorID,expectedTransfer:previous.knowledgeTransfer};
        }
        let proof = await proofFor(id,scoped);
        // Before the prompt the new session cannot have claimed its source yet.
        if (!proof?.receipt && previous?.phase==="created" && previous.noPrompt===true && scoped.successorID) {
          const unclaimed=await proofFor(id);
          if (unclaimed?.receipt?.transfer===previous.knowledgeTransfer) proof=unclaimed;
        }
        if (previous?.mode==="context" || (!previous && epoch.context)) {
          const work=работаOpenCode(messages,id);
          if(!work)return null;
          const receipt=передачаКонтекста({...native,...epoch,client:"opencode",background:[],
            lastUserAt:user?.time?.created,lastWriteAt:work.lastWriteAt,lastCommand:work.commands.at(-1)},proof,
            {plan:previous?.ordinaryExit ? previous : epoch.context});
          if(receipt)proof={...proof,receipt,lastWriteAt:Math.max(work.lastWriteAt,proof.lastWriteAt??0)};
          else return null;
        }
        if (!proof?.entry || proof.entry.id !== id || proof.entry.cwd !== cwd || proof.entry.full !== true || proof.entry.accepted !== true || !proof.receipt || !Number.isSafeInteger(proof.entry.at) || proof.entry.at < epoch.epochAt || proof.entry.at > proof.receipt.at) return null;
        const receipt=proof.receipt.mode==="context" ? proof.receipt : передачаШтатнойСдачи({...native,client:"opencode"},proof);
        if(!receipt)return null;
        let lastWriteAt=proof.lastWriteAt;
        if((proof.profile!=="portable" && receipt.mode!=="context")||receipt.ordinaryExit){
          const fresh=свежестьСдачиOpenCode(работаOpenCode(messages,id),receipt,proof.profile,cwd,id);
          if(fresh===null)return null;lastWriteAt=Math.max(lastWriteAt,fresh);
        }
        return { now, policy: p, receipt,
          session: { ...native, client: "opencode", epoch: epoch.epoch, epochAt: epoch.epochAt, thresholdAt: epoch.thresholdAt, lastUserAt: user?.time?.created, lastWriteAt },
          event: { root: true, idle: true, cancelled: false, plan: false, budget: "native-enforced", repeat: epoch.idleCheck.repeat, continue: true, background: [] }, source: info };
      }
      const retiredSource = sid=>this.retired(sid,true);
      const input = await evidence();
      if (!input) return null;
      const transport = транспортOpenCode(ctx, { source: input.source, effectiveAgent: input.session.agent,
        refresh: async () => await evidence() ?? {},
        readEntry: async sid => {
          const own = (await proofFor(sid))?.entry;
          if (input.receipt.mode==="context") {
            const plan=await хранилищеПереходов(cwd).read(ключПерехода(input.session));
            if(!await livePoint(plan))return null;
          } else if (input.receipt.transfer) {
            const source = await proofFor(id,{successorID:sid,expectedTransfer:input.receipt.transfer});
            if (source?.receipt?.transfer !== input.receipt.transfer) return null;
          }
          return own;
        },
      });
      return выполнитьПереход(input, { store: хранилищеПереходов(cwd), transport });
    },
  };
}

import {thresholdPoint,allowedPoint,thresholdNotice,savedContext} from "./porog.mjs";
import {найтиНастройки as lookupConfig} from "./nastroyki.mjs";
function backupAfterTool(cwd,id,usage){
 if(!id||!allowedPoint(usage)||!Number.isFinite(usage.used)||!(usage.threshold>0&&usage.used>=usage.threshold))return;
 const event={...usage,cwd,session_id:id};
 try{
  const cfg=lookupConfig(cwd);
  if(!cfg?.есть || cfg.ошибка)return thresholdNotice;
  if(savedContext(cfg.корень,id))return;
  const path=thresholdPoint(cfg.корень,id,cfg.настройки,event,{занято:usage.used,порог:usage.threshold});
  if(path)return "Резерв сохранён в "+path+". "+thresholdNotice;
 }catch{return "Проверь сохранение рабочей точки. "+thresholdNotice}
}
