/** Единственная личная Codex-обвязка сопровождает настоящие nested Desktop tools. */
import { судить as checkEntry } from "./zamok.mjs";
import { безопаснаяПроверкаОкна, содержательнаяКомандаРаботы, файлРаботы, удалённыйРабочийФайл } from "./perehod-smeny.mjs";
import { createHash } from "node:crypto";
import { передачаКонтекста, передачаШтатнойСдачи, инструкцияКонтекста, сообщениеКонтекста, прочестьКонтекст, штатнаяПередача } from "./perehod-konteksta.mjs";
import { statSync, existsSync, readdirSync, realpathSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { обычныйJSON } from "./perehod-portable.mjs";
import { политикаПерехода } from "./perehod-policy.mjs";
import { хранилищеПереходов } from "./perehod-store.mjs";
import { инструкцияШтатнойСдачи, оценитьПереход, принятьВход } from "./perehod-smeny.mjs";
import { запроситьDesktop, связатьПроектDesktop, разрешитьСозданиеDesktop, завершитьСозданиеDesktop, аргументыНовогоCodex, поручениеНовогоCodex } from "./perehod-codex-desktop.mjs";
import { прочестьОкноПереходаCodex, свидетельстваПолногоCodex, свидетельстваПроектногоCodex, свежестьПослеВыходаCodex, порогПереходаCodex, неподтверждённаяПодготовкаCodex } from "./perehod-codex-native.mjs";

import { isDeepStrictEqual } from "node:util";
import { homedir } from "node:os";
import { отпечатокПравCodex, amendmentDigest } from "./perehod-codex-native.mjs";

function ownDisplay(s,path){
  if(typeof path!=="string"||!Number.isSafeInteger(s.createdAt))return false;
  const dt=new Date(s.createdAt);
  if(!Number.isFinite(dt.valueOf()))return false;
  // Desktop has used both calendar dates at the UTC/local day boundary.
  return [[dt.getFullYear(),dt.getMonth()+1,dt.getDate()],
          [dt.getUTCFullYear(),dt.getUTCMonth()+1,dt.getUTCDate()]].some(parts=>
    path===join(homedir(),".codex","visualizations",...parts.map(n=>String(n).padStart(2,"0")),s.id));
}
function sameFullWorkspace(from, to, sameID=false) {
  if (process.platform !== "win32" || from.cwd !== to.cwd || (from.id === to.id)!==sameID) return false;
  const full = {permission_profile:{type:"disabled"},sandbox_policy:{type:"danger-full-access"},
    approval_policy:"never",approvals_reviewer:"user", active_permission_profile:{id:":danger-full-access"}};
  return [from,to].every(s => {
    const roots = s.runtimeWorkspaceRoots, c = s.control;
    if (!uuid(s.id) || !c || !Array.isArray(roots) || roots[0] !== s.cwd ||
        ![1,2].includes(roots.length) || c.file_system_sandbox_policy != null ||
        !Object.keys(full).every(k=>(k==="active_permission_profile" && c[k]==null) || isDeepStrictEqual(c[k],full[k]))) return false;
    if(roots.length===2&&!ownDisplay(s,roots[1]))return false;
    const meta={runtime_workspace_roots:roots};
    return отпечатокПравCodex(full,s.id,meta) === s.permissionsFingerprint &&
           отпечатокПравCodex(c,s.id,meta) === s.permissionsFingerprint;
  });
}

// Source may acquire its own display directory between the ticket and B's first hook.
function matchesTicket(a,ticket) {
  if(a.id!==ticket.sourceID || a.cwd!==ticket.cwd)return false;
  if(a.permissionsFingerprint===ticket.permissionsFingerprint)return true;
  if(ticket.mode!=="context"||a.runtimeWorkspaceRoots?.length!==2)return false;
  const from={...a,runtimeWorkspaceRoots:[a.cwd],permissionsFingerprint:ticket.permissionsFingerprint};
  return sameFullWorkspace(from,a,true);
}
function readPeer(input,id) {
  return uuid(id) && /^(?:mcp__codex_app(?:__|\.)|codex_app\.)read_thread$/.test(input.tool_name) && input.tool_input?.threadId===id &&
    (input.tool_input.hostId??"local")==="local";
}
// No time-based retry of create. Reclaim a known, unused receiver only
// after a native read of that exact local peer confirms that it is idle.
function idlePeer(input,ticket,cwd) {
  if(!readPeer(input,ticket.successorID) || input.tool_response?.isError ||
     input.agent_id || input.permission_mode==="plan" || input.continue===false) return false;
  try {
    const raw=input.tool_response;
    const data=raw.content?JSON.parse(raw.content[0].text):raw;
    const peer=data.thread,latest=data.turns?.[0];
    return peer?.id===ticket.successorID && peer.hostId==="local" && peer.kind==="codex" &&
      realpathSync.native(peer.cwd)===cwd && peer.status?.type==="idle" &&
      Array.isArray(data.turns) && input.tool_input?.includeTurns!==false &&
      !input.tool_input?.cursor && !input.tool_input?.itemCursor &&
      (latest ? ["completed","failed","interrupted"].includes(latest.status) :
        data.page?.hasMore===false && Date.now()-ticket.createdAtVerified>=30000);
  }catch{return false}
}
function readCommand(cwd,ticket){
  const file=прочестьКонтекст(cwd,ticket);
  if(!file || /[\r\n]/.test(file))return null;
  if(ticket.ordinaryExit){
    const current=штатнаяПередача(cwd,ticket.client,ticket.sourceID);
    if(!current)return null;
    return process.platform==="win32" ?
      "Get-Content -LiteralPath '"+file.replaceAll("'","''")+"' -Encoding utf8 -TotalCount "+current.lines :
      "head -n "+current.lines+" -- '"+file.replaceAll("'","'\\''")+"'";
  }
  return process.platform==="win32"
    ? "Get-Content -LiteralPath '"+file.replaceAll("'","''")+"' -Raw -Encoding utf8"
    : "cat -- '"+file.replaceAll("'","'\\''")+"'";
}
function completeRead(input,cwd,ticket){
  if(!ticket.readCall||ticket.readCall!==input.tool_use_id||input.truncated||input.tool_input?.truncated)return false;
  const command=readCommand(cwd,ticket),response=input.tool_response;
  if(!command||command!==(input.tool_input?.command??input.tool_input?.cmd)||
     !["Bash","PowerShell","exec_command"].includes(input.tool_name))return false;
  const text=typeof response==="string"?response:
    response?.exit_code===0&&!response.truncated&&!response.isError?response.output:null;
  if(typeof text!=="string")return false;
  const normalize=s=>s.replace(/^\uFEFF/,"").replace(/\r\n/g,"\n");
  const point=прочестьКонтекст(cwd,ticket);
  if(!point)return false;
  if(ticket.ordinaryExit){
    return !!ticket.readHandoff &&
      normalize(text).trimEnd()===штатнаяПередача(cwd,ticket.client,ticket.sourceID,ticket.readHandoff)?.text;
  }
  const expected=normalize(readFileSync(point,"utf8")),actual=normalize(text);
  return !!expected.trim() && (actual===expected || actual===expected+"\n") && !!прочестьКонтекст(cwd,ticket);
}
function readHint(command,ordinary=false){
  if(ordinary)return "Прочти актуальную часть штатной передачи. Если инструмент обрезал вывод, дочитай нужные строки. Для машинного подтверждения прочитанного используй отдельный вызов:\n"+command;
  return "До первой рабочей команды прочти точку целиком отдельным вызовом оболочки. Задай достаточный лимит вывода. Только эта команда без добавлений:\n"+command;
}
function reviewed(response,id,changes) {
  if (!response || response.isError) return false;
  try {
    const data=response.content ? JSON.parse(response.content[0].text) : response;
    const items=data.turns.flatMap(t=>t.items);
    return data.thread.id===id && data.thread.hostId==="local" && changes.every(c=>
      items.some(i=>i.type==="userMessage" && i.id===c.id && !i.truncated && Array.isArray(i.content) && i.content.length &&
        typeof c.textHash==="string" && amendmentDigest(i.content)===c.textHash));
  } catch {return false;}
}

const context = (event, text) => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
const deny = text => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: text } });
const name = input => String(input.tool_name ?? "").replace(/^(?:mcp__codex_app(?:__|\.)|codex_app\.)/, "");
const uuid = id => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const attempt = r => r.phase === "creating" && typeof r.callID === "string" && /^[a-f0-9]{64}$/.test(r.key ?? "") && !r.action;
const claimData = text => typeof text === "string" ? /^Переход смены Codex\. Источник: ([a-f0-9-]{36}); ключ перехода: ([a-f0-9]{64})\./i.exec(text) : null;
const claim = text => !!claimData(text);
function входМерки(native, proof, authorization, { projectTrusted, repeat = false } = {}) {
  const fresh = свежестьПослеВыходаCodex(native, proof?.receipt?.at ?? 0, { projectTrusted, lastWriteAt: proof?.lastWriteAt ?? 0 });
  return { now: Date.now(), policy: authorization, receipt: proof?.receipt,
    session: { ...native, lastWriteAt: fresh.lastWriteAt },
    event: { root: true, phase: "after-exit", stockExitCompleted: !!proof?.receipt, activeTools: 0,
      cancelled: native.cancelled, plan: Boolean(native.control?.permission_mode === "plan" || native.control?.collaboration_mode?.mode === "plan"),
      budget: native.limited ? "exhausted" : "native-enforced", repeat, continue: true, background: fresh.background } };
}

// Delivery guards apply to automation. They do not own an interactive chat.
// The host applies independent project, permissions and release checks first.
export async function переходDesktopCodex(input,options={}) {
  if(!политикаПерехода(input?.cwd,"codex"))return null;
  // Stop block delivers the next instruction once. It is not a tool denial.
  if(input.hook_event_name!=="PreToolUse" || name(input)==="create_thread")
    return routeTransfer(input,options);
  const localRequest=async()=>{
    const validTime=x=>Number.isSafeInteger(x)&&x>=0;
    if(input.continue===false || input.reason || input.permission_mode==="plan")return false;
    try {
      const prepared=options.prepare ? options.prepare(input) : input;
      const window=(options.evidence ?? прочестьОкноПереходаCodex)(prepared);
      if(window?.id!==input.session_id || window.cwd!==realpathSync.native(input.cwd) ||
         window.parentID || input.agent_id || window.limited || window.control?.permission_mode==="plan" ||
         window.control?.collaboration_mode?.mode==="plan" || !Number.isSafeInteger(window.ownerAt) || window.ownerAt<=0 || window.cancelled || !validTime(window.cancelledAt??0) || window.ownerAt<=(window.cancelledAt??0))return false;
      const folder=join(window.cwd,".protokol/sostoyanie");
      const records=readdirSync(folder).filter(n=>/^perehod-[0-9a-f]{64}\.json$/.test(n))
        .map(n=>обычныйJSON(join(folder,n),16384)).filter(r=>r?.client==="codex" &&
          r.mode==="context" && r.cwd===window.cwd);
      const sent=records.filter(r=>r.sourceID===window.id && ["creating","created","entered","unknown"].includes(r.phase));
      if(sent.length && (sent.length!==1 || !validTime(sent[0].exitAt) || !(window.ownerAt>sent[0].exitAt)))return false;
      const links=records.filter(r=>r.successorID===window.id);
      if(!links.length)return sent.length===1 || !window.delivery;
      if(links.length!==1 || links[0].sourceID!==window.delivery?.sourceID)return false;
      const link=links[0];
      if(!/^[a-f0-9]{64}$/.test(link.key) || !validTime(link.exitAt) ||
         ![link.enteredAt,link.receiverThrough].every(x=>x===undefined || validTime(x)))return false;
      let after=Math.max(link.exitAt,link.enteredAt??0,link.receiverThrough??0);
      let confirmedChange=false;
      // A receipt can be written by the very owner request we are checking.
      // Prefer the actual sender timeline. Use the receipt only as a conservative
      // fallback if that timeline is missing, never as a new cancellation event.
      if(link.sourceTranscript){
        const sender={...input,session_id:link.sourceID,transcript_path:link.sourceTranscript};
        let a;
        try{a=(options.evidence ?? прочестьОкноПереходаCodex)(options.prepare?options.prepare(sender):sender);}
        catch{a=null;}
        if(a?.id===link.sourceID){
          if(!validTime(a.ownerAt??0) || !validTime(a.cancelledAt??0))return false;
          const stopAt=a.undatedStop || (a.cancelled && !a.cancelledAt)
            ? Math.ceil(statSync(link.sourceTranscript).mtimeMs) : 0;
          const sourceAt=Math.max(a.ownerAt??0,a.cancelledAt??0,stopAt);
          confirmedChange=sourceAt>=window.ownerAt;
          after=Math.max(after,sourceAt);
        }else {
          if(link.phase!=="returned" && !sent.length)return false;
          after=Math.max(after,Math.ceil(statSync(join(folder,"perehod-"+link.key+".json")).mtimeMs));
        }
      } else return false;
      // Every hook runs in a new process. Losing the sender must not revive
      // an already superseded request. Store no text and never change the ticket.
      const superseded=createHash("sha256").update(JSON.stringify([
        "superseded-request",link.key,link.sourceID,window.id,window.ownerAt
      ])).digest("hex");
      if(!validTime(after) || !(window.ownerAt>after)){
        if(confirmedChange)await хранилищеПереходов(window.cwd).reserve(superseded,{phase:"superseded-request"});
        return false;
      }
      return !existsSync(join(folder,"perehod-"+superseded+".json"));
    } catch {return false;}
  };
  let reply;
  try { reply=await routeTransfer(input,options); }
  catch(error) {
    if(await localRequest())return null;
    throw error;
  }
  if(reply?.hookSpecificOutput?.permissionDecision==="deny" && await localRequest())return null;
  return reply;
}

import {denialProof} from './perehod-codex-native.mjs';
export async function reconcileDenial(input,record,store){
 const proof=denialProof(input,record,аргументыНовогоCodex(record,record.projectID))
 if(!proof)return false
 const {sourceID,key,callID,cwd}=record
 const hash=x=>createHash('sha256').update(x).digest('hex')
 const source=hash(JSON.stringify(['source','codex',cwd,sourceID]))
 const attemptKey=hash('codex-desktop-create:'+key)
 const audit=hash(JSON.stringify(['review-declined',key,callID]))
 const a=await store.read(attemptKey),s=await store.read(source)
 if(!isDeepStrictEqual(a,{phase:'creating',sourceID,callID,key})||
    !isDeepStrictEqual(s,{phase:'source-reserved',sourceID,key})||
    !isDeepStrictEqual(await store.read(key),record))return false
 const history={phase:'review-audit',sourceID,key,callID,...proof}
 if(!await store.reserve(audit,history))return false
 // Claim under the same CAS as delayed create completion.
 const claim={...record,phase:'retiring'}
 if(await store.write(key,claim,{expectedPhase:'creating',expectedCallID:callID,expectedExitAt:record.exitAt})!==claim)return false
 for(const [k,old] of [[attemptKey,a],[source,s],[key,claim]]){
    const value={phase:proof.expired&&k!==source?'review-expired':'review-declined',sourceID,key,callID,audit}
    if(await store.write(k,value,{expectedPhase:old.phase,expectedCallID:old.callID})!==value)return false
 }
 return true
}
function stoppedAfter(source,ticket){
  return source.cancelled || source.undatedStop ||
    (source.cancelledAt!=null && (!Number.isSafeInteger(source.cancelledAt) || source.cancelledAt>=ticket.exitAt));
}
async function routeTransfer(input, { prepare = value => value, evidence = прочестьОкноПереходаCodex, proofs = свидетельстваПолногоCodex, projectTrusted = false, policy = политикаПерехода, storeFor = хранилищеПереходов } = {}) {
  const event = input.hook_event_name, tool = name(input);
  if (!["PostToolUse", "PreToolUse", "Stop"].includes(event)) return null;
  const isCreate = tool === "create_thread";
  const cwd = realpathSync.native(input.cwd), authorization = policy(cwd, "codex");
  const folder = join(cwd, ".protokol/sostoyanie");
  const records = existsSync(folder) ? readdirSync(folder).filter(n => /^perehod-[a-f0-9]{64}\.json$/.test(n))
    .map(n => обычныйJSON(join(folder, n), 16384)).filter(r => r && (r.client === "codex" || (r.client == null && uuid(r.sourceID)))) : [];
  const pending = records.filter(r => r.sourceID === input.session_id && r.cwd === cwd && r.action === "create" && !["entered","returned"].includes(r.phase));
  if (pending.length > 1) return event === "PreToolUse" && isCreate ? deny("Несколько эпох перехода требуют сверки; повторное создание запрещено.") : null;
  let record = pending[0];
  if(record?.phase==="creating" && authorization && !isCreate && !input.agent_id && !input.reason &&
     input.continue!==false && input.permission_mode!=="plan" && (event==="Stop" || (event==="PostToolUse" && tool==="list_projects"))){
    try { if(await reconcileDenial(input,record,storeFor(cwd))) {
      if(event==="PostToolUse")return context(event,"Отказ до создания подтверждён, старый запрос завершён. Используй только свежую рабочую точку и новый штатный сигнал. Проверка разрешений сохраняется.");
      return null;
    } }catch{}
  }
  const stockRequest=isCreate && (claim(input.tool_input?.prompt) || input.tool_input?.prompt?.trim()==="Войди в смену.");
  // A return closes A -> B forever, not B -> C after a separate owner task.
  // Never reuse A's reservation. B must qualify through the normal threshold,
  // full entry, fresh checkpoint and one-shot Desktop reservation below.
  const returns=records.filter(r=>r.phase==="returned" && r.mode==="context" && r.cwd===cwd &&
    r.action==="create" && (r.sourceID===input.session_id || r.successorID===input.session_id));
  const back=returns.filter(r=>r.successorID===input.session_id);
  const previous=back.length===1 ? back[0] : null;
  const sentBack=returns.filter(r=>r.sourceID===input.session_id);
  // A return is terminal for the old request. Only the matching native
  // reservation and confirmed attempt may lead to a separate work cycle.
  let returnedSource=null, reviewedRetry=false;
  if(sentBack.length){
    const sourceID=input.session_id, store=storeFor(cwd);
    const hash=x=>createHash("sha256").update(x).digest("hex");
    const lock=await store.read(hash(JSON.stringify(["source","codex",cwd,sourceID])));
    if(lock?.phase==="review-declined" && lock.sourceID===sourceID && lock.callID &&
       lock.audit===hash(JSON.stringify(["review-declined",lock.key,lock.callID]))){
      const audit=await store.read(lock.audit);
      reviewedRetry=audit?.phase==="review-audit" && audit.key===lock.key &&
        audit.sourceID===sourceID && audit.callID===lock.callID && audit.denied>0 &&
        (audit.approved>audit.denied || audit.expired>audit.denied);
    }
    const old=reviewedRetry ? sentBack.reduce((a,b)=>a.exitAt>b.exitAt?a:b) : sentBack.find(r=>r.key===lock?.key);
    if(old && old.client==="codex" && uuid(old.successorID) && old.successorID!==sourceID &&
       old.reason==="source-changed-before-use" && old.firstToolPending===false &&
       old.callID && /^[a-f0-9]{64}$/.test(old.key) &&
       (reviewedRetry || isDeepStrictEqual(lock,{phase:"source-reserved",sourceID,key:old.key})) &&
       isDeepStrictEqual(await store.read(hash("codex-desktop-create:"+old.key)),
         {phase:"creating",sourceID,key:old.key,callID:old.callID}))
      returnedSource=old;
  }
  const returnedParent=previous && previous.client==="codex" && previous.successorID===input.session_id &&
    uuid(previous.sourceID) && previous.sourceID!==input.session_id && previous.callID &&
    previous.reason==="source-changed-before-use" && previous.firstToolPending===false &&
    /^[a-f0-9]{64}$/.test(previous.key) &&
    records.filter(r=>r.successorID===input.session_id && r.cwd===cwd).length===1
    ? previous : null;
  const parent=returnedParent ?? records.find(r=>r.phase==="entered" && r.successorID===input.session_id && r.cwd===cwd);
  const handed=records.some(r=>r.phase==="entered" && r.sourceID===input.session_id && r.successorID && r.cwd===cwd);
  if (returnedParent && event==="PreToolUse" && isCreate && (!stockRequest || (record && (!record.rearmed ||
      record.phase!=="requested" || record.key===returnedParent.key))))
    return deny("Повторное открытие по возвращённой передаче запрещено.");
  if (event==="PreToolUse" && (stockRequest || (isCreate && record)) && (handed || (parent && record && !record.rearmed)))
    return deny("Повторное открытие по старой передаче запрещено.");
  // Only a confirmed, unused recipient may return ownership. A lost
  // create response is never proof that no window was created.
  const refused = returns.find(r=>r.sourceID===input.session_id) ?? returns[0];
  const laterCycle = (returnedSource || (!sentBack.length && returnedParent) ||
    (record && ["creating","created"].includes(record.phase) && !isCreate) ||
    (record?.phase==="creating" && event==="PostToolUse" && isCreate)) &&
    (event!=="PreToolUse" || isCreate);
  if (refused && !laterCycle) {
    if (event==="PreToolUse" && isCreate) return deny("Повторное открытие по возвращённой передаче запрещено.");
    // Даже при возврате получатель может сверить статус исходного окна, не возобновляя дело.
    if (event==="PreToolUse" && refused.successorID===input.session_id && !input.agent_id &&
        readPeer(input,refused.sourceID) && input.tool_input.includeTurns===false &&
        Object.keys(input.tool_input).every(k=>["threadId","hostId","includeTurns"].includes(k))) return null;
    if (refused.successorID===input.session_id)
      return event==="PreToolUse" ? deny("Автоматическое задание отозвано. Окно доступно для прямого поручения.") : null;
    return null;
  }
  // Return only an authenticated, unused transfer. The ordinary entry,
  // cancellation, budget and permissions of A remain in effect.
  const ticket=records.find(r=>r.client==="codex" && r.mode==="context" && ["create","done"].includes(r.action) && r.cwd===cwd &&
    r.successorID===input.session_id && uuid(r.sourceID) && r.sourceID!==input.session_id &&
    (r.phase==="created" || (r.phase==="entered" && r.firstToolPending===true)));
  async function giveBack(r,autoResume=false) {
    if(!r || input.agent_id || r.successorID!==input.session_id || !r.callID)return false;
    const saved=await storeFor(cwd).write(r.key,{...r,autoResume},{returnUnclaimed:true,expectedExitAt:r.exitAt});
    return saved?.phase==="returned";
  }
  const outgoing=records.find(r=>r.mode==="context" && r.sourceID===input.session_id &&
    r.cwd===cwd && ["creating","created","entered"].includes(r.phase) && r.action);
  if(event==="PreToolUse" && (outgoing || record?.phase==="unknown")){
    if(isCreate)return deny("Окно уже создавалось. Повтор запрещён.");
    if(outgoing && !input.agent_id && input.continue!==false && !input.reason && readPeer(input,outgoing.successorID)){
      if(outgoing.phase==="created" || outgoing.firstToolPending===true)return null;
      if(outgoing.phase==="entered" && outgoing.action==="done" && outgoing.firstToolPending===false &&
         input.tool_input.includeTurns===false &&
         Object.keys(input.tool_input).every(k=>["threadId","hostId","includeTurns"].includes(k)))return null;
    }
    return deny("Автоматический перенос завершён. Окно доступно для прямого поручения.");
  }
  if(event==="PostToolUse" && outgoing && authorization &&
     (outgoing.phase==="created" || outgoing.firstToolPending===true) && idlePeer(input,outgoing,cwd)){
    const saved=await storeFor(cwd).write(outgoing.key,{...outgoing,autoResume:false},
      {returnUnclaimed:true,expectedExitAt:outgoing.exitAt});
    if(saved?.phase==="returned")return context(event,"Получатель не приступил. Работа осталась здесь. Сверь актуальное поручение, остановку и лимиты. Другое окно не создавай.");
  }
  const bound = records.some(r => r!==returnedParent && r.action === "create" && r.phase !== "entered" && r.successorID === input.session_id);
  const activeAttempts = records.filter(r => attempt(r) &&
    !records.some(done => done.key === r.key && done.sourceID === r.sourceID &&
      (done.phase === "entered" || (done.phase==="returned" && done.callID===r.callID &&
       done.action==="create" && uuid(done.successorID) && done.cwd===cwd) || (done.phase === "not-created" && done.action === "cancelled" &&
       done.callID === r.callID && done.reason === "knowledge-changed-before-create"))));
  const unknownAttempt = activeAttempts.some(r => r.sourceID === input.session_id);
  if (event === "PreToolUse" && isCreate && unknownAttempt) return deny("Попытка создания уже зафиксирована. Пока её результат не принят, повтор запрещён, даже при повреждении основной записи.");
  const cancelled = input.continue === false || ["cancelled", "canceled", "user_cancelled", "interrupted"].includes(input.reason);
  const modeDenied = Boolean(input.agent_id || input.permission_mode === "plan" || cancelled);
  if (event === "PreToolUse" && stockRequest && (!authorization || modeDenied))
    return deny("Автоматический переход не разрешён в текущей политике или режиме.");
  const possibleIncoming = records.some(r => r.phase !== "entered" && r.sourceID !== input.session_id && r.action === "create") || activeAttempts.some(r => r.sourceID !== input.session_id);
  if (event === "PreToolUse" && !authorization && !possibleIncoming && !records.some(r => r.phase === "entered" && r.successorID === input.session_id)) {
    // Потеря обеих локальных записей не превращает реальную доставку К-03 в обычное независимое окно.
    // Identity-only ничего не разрешает и не удостоверяет права: он нужен только для этого отказа.
    const identity = evidence(input, { identityOnly: true });
    if (claim(identity?.delivery?.text) || identity?.delivery?.text === "Войди в смену.") return deny("Нативное окно заявляет переход К-03, но его защитная запись утрачена. Политика выключена; работу не начинай до восстановления связи.");
  }
  // Уже начатый побочный эффект надо учесть даже после выключения policy/отмены: иначе B останется неизвестным.
  if (event === "PostToolUse" && isCreate && record?.phase === "creating" && !input.agent_id) {
    const result = await завершитьСозданиеDesktop(record, input.tool_response, input.tool_use_id, storeFor(cwd), { cancelled });
    return context(event, result.action === "verify-entry" ? "Создано окно " + result.successorID + ". Создание не повторять; его собственный полный вход проверяется отдельно. Дождись результата через read_thread получателя с turnLimit 1. Если в нём нет событий, через 30 секунд проверь его ещё раз. Не вызывай модель по таймеру. До его экзамена и первого рабочего действия не сообщай об успешной передаче. Не отправляй ему повторный запрос. Старый чат сохрани, не меняй проект." :
      result.action === "done" ? "Собственный полный вход окна " + result.successorID + " подтверждён. Этот ход заверши, старый чат сохрани." :
        "Результат перехода: " + result.reason + ". Не повторяй создание.");
  }
  if(ticket && (!authorization || modeDenied) && !input.agent_id) {
    await giveBack(ticket);
    return event==="PreToolUse"?deny("Допуск приостановлен. Старую передачу не продолжай."):null;
  }
  if ((!authorization || modeDenied) && !possibleIncoming)
    return event === "PreToolUse" && isCreate && record ? deny("Переход отключён, отменён или не разрешён в этом режиме. Создание не запускается.") : null;
  input = prepare(input);
  const threshold = порогПереходаCodex(cwd, { projectTrusted });
  const native = evidence(input, { ignoreUserText: record?.continuationReason ? [record.continuationReason] : [], threshold });
  if (!native) {
    if(ticket && !input.agent_id){
      await giveBack(ticket);
      return event==="PreToolUse"?deny("Настройки получателя не подтверждены. Не продолжай передачу."):null;
    }
    const identity = evidence(input, { identityOnly: true });
    const incomingUnknown = identity?.delivery && records.some(r => r.action === "create" && r.phase !== "entered" &&
      r.sourceID === identity.delivery.sourceID && identity.delivery.text === поручениеНовогоCodex(r));
    // До ответа create ID B ещё нет. Неизвестный вход в тот же корень удерживается, пока side effect не связан.
    // Достоверные независимые окна этот предохранитель не затрагивает.
    const unboundCreation = records.some(r => r.action === "create" && ["creating", "failed", "unknown"].includes(r.phase) && !r.successorID && r.sourceID !== input.session_id) || activeAttempts.some(r => r.sourceID !== input.session_id);
    return event === "PreToolUse" && ((isCreate && (record || stockRequest)) || bound || incomingUnknown || unboundCreation) ?
      deny("Нативные настройки входящего окна не подтверждены; существующее или ещё не связанное создание удержано до сверки.") : null;
  }
  for(const link of [returnedSource,returnedParent].filter(Boolean)){
    const prior=native.beforeThreshold;
    let closed=0;
    try{closed=Math.ceil(statSync(join(folder,"perehod-"+link.key+".json")).mtimeMs)}catch{}
    const marks=[link.exitAt,link.enteredAt??0,link.receiverThrough??0,link.createdAtVerified??0,
                 native.cancelledAt??0,prior?.ownerAt,prior?.lowAt,native.thresholdAt];
    const fresh=closed>0 && link.exitAt>0 && marks.every(v=>Number.isSafeInteger(v)&&v>=0) &&
      native.id===input.session_id && native.cwd===cwd && !native.parentID &&
      (link===returnedSource ? (!record || record.key!==link.key) :
        native.delivery?.sourceID===link.sourceID && native.delivery.text===поручениеНовогоCodex(link)) &&
      prior.ownerAt>Math.max(closed,link.exitAt,link.enteredAt??0,link.receiverThrough??0,
                             link.createdAtVerified??0,native.cancelledAt??0) &&
      prior.lowAt>Math.max(closed,link.enteredAt??0) &&
      native.thresholdAt>Math.max(prior.ownerAt,prior.lowAt) &&
      !native.cancelled && !native.limited && !native.undatedStop && !modeDenied && authorization;
    if(!fresh)return event==="PreToolUse" && isCreate ?
      deny("Возвращённую передачу нельзя повторять без нового поручения и порога.") : null;
  }
  const store = storeFor(cwd);
  async function отметитьВызов(record){
    const editing=/^(?:apply_patch|Edit|Write|MultiEdit|NotebookEdit)$/.test(input.tool_name);
    if(record?.ordinaryExit!==true || record.firstToolPending!==false || record.firstResultAt ||
       (!editing && (!["Bash","PowerShell","exec_command"].includes(input.tool_name) ||
       !содержательнаяКомандаРаботы(input.tool_input?.command??input.tool_input?.cmd,cwd,прочестьКонтекст(cwd,record)))))return;
    await store.write(record.key,{...record,firstWorkCall:input.tool_use_id},
      {firstWork:true,expectedExitAt:record.exitAt});
  }
  if(!input.agent_id && !modeDenied && !native.cancelled && !native.limited){
    const result=native.toolChange??native.toolCommand??native.lastCommand;
    const accepted=records.find(r=>r.phase==="entered" && r.ordinaryExit===true && r.cwd===cwd &&
      r.successorID===native.id && r.firstToolPending===false && !r.firstResultAt &&
      r.successorPermissionsFingerprint===native.permissionsFingerprint && native.lastUserAt>=r.receiverThrough &&
      native.epochAt<=r.enteredAt && native.delivery?.sourceID===r.sourceID &&
      native.delivery.text===поручениеНовогоCodex(r));
    const current=accepted && штатнаяПередача(cwd,accepted.client,accepted.sourceID);
    if(current && event==="PreToolUse" && input.tool_use_id && input.tool_use_id.length<=200 &&
       ["Bash","PowerShell","exec_command"].includes(input.tool_name) &&
       (input.tool_input?.command??input.tool_input?.cmd)===readCommand(cwd,accepted)){
      await store.write(accepted.key,{...accepted,readCall:input.tool_use_id,readHandoff:current.hash},
        {recordRead:true,expectedExitAt:accepted.exitAt});
      return null;
    }
    if(current && event==="PostToolUse" && completeRead(input,cwd,accepted)){
      const read=await store.write(accepted.key,accepted,{confirmRead:true,expectedExitAt:accepted.exitAt});
      if(read?.readComplete===accepted.readCall)
        return context(event,"Чтение актуальной штатной передачи подтверждено.");
    }
    const readCurrent=current && accepted.readCall && accepted.readComplete===accepted.readCall &&
      accepted.readHandoff===current.hash;
    if(readCurrent && event==="PreToolUse")await отметитьВызов(accepted);
    if(readCurrent && event==="PostToolUse" && result?.id && result.id===input.tool_use_id &&
        accepted.firstWorkCalls?.includes(result.id)){
      const handoff=прочестьКонтекст(cwd,accepted);
      if(result.success && (result.changed===true ?
          (result.files?.some(file=>файлРаботы(cwd,file,handoff)) ||
           result.deletedFiles?.some(file=>удалённыйРабочийФайл(cwd,file,handoff))) :
          содержательнаяКомандаРаботы(result.command,cwd,handoff,result))){
        await store.write(accepted.key,{...accepted,firstResultAt:result.at,firstResultID:result.id},
          {firstResult:true,expectedExitAt:accepted.exitAt});
      }else{
        await store.write(accepted.key,{...accepted,firstWorkCall:result.id,discardWorkCall:true},
          {firstWork:true,expectedExitAt:accepted.exitAt});
      }
    }
  }
  if(ticket && !input.agent_id && (native.limited || native.cancelled || native.control?.permission_mode==="plan" ||
      native.control?.collaboration_mode?.mode==="plan" || native.id!==ticket.successorID ||
      native.delivery?.sourceID!==ticket.sourceID || native.delivery?.text!==поручениеНовогоCodex(ticket))) {
    await giveBack(ticket);
    return event==="PreToolUse"?deny("Работа по передаче удержана. Сверь исходное окно."):null;
  }
  if(ticket?.phase==="entered" && !input.agent_id) {
    // Desktop may have updated or restarted after B's exam. An old admission
    // must not certify a different recipient or a different permission set.
    const changed=native.cwd!==ticket.cwd || native.parentID ||
      native.model?.id!==ticket.model.id || native.model?.providerID!==ticket.model.providerID ||
      native.agent!==ticket.agent || native.effort!==ticket.effort ||
      native.permissionsFingerprint!==ticket.successorPermissionsFingerprint ||
      !Number.isSafeInteger(native.epochAt) || native.epochAt>ticket.enteredAt;
    if(changed){
      await giveBack(ticket);
      return event==="PreToolUse"?deny("После входа изменились настройки или началась новая смена. Работа возвращена источнику. Не создавай окно повторно."):null;
    }
    if(event==="PostToolUse" && ticket.requiresRead && ticket.readCall && ticket.readCall===input.tool_use_id){
      let complete=false;
      try{complete=completeRead(input,cwd,ticket)}catch{}
      if(!complete)return context(event,"Чтение точки не подтверждено. Повтори его целиком с достаточным лимитом вывода.");
      const updated=await store.write(ticket.key,ticket,{confirmRead:true,expectedExitAt:ticket.exitAt});
      return updated?.readComplete===ticket.readCall ? context(event,"Точка получена полностью. Сверь исходную цель, ограничения и поздние поправки перед первой работой.") : null;
    }
    // Only the next PreToolUse can claim the work. A result may arrive
    // here after admission for a request made before the exam.
    if(event==="Stop") {
      await giveBack(ticket);
      return null;
    }
    if(event!=="PreToolUse")return null;
    if(isCreate)return deny("Первый шаг получателя не может открывать новое окно.");
    const a=evidence(prepare({...input,session_id:ticket.sourceID,transcript_path:ticket.sourceTranscript}),
      {threshold,since:ticket.exitAt});
    const unchanged=native.lastUserAt===ticket.receiverThrough && a && a.id===ticket.sourceID && a.epoch===ticket.epoch && !stoppedAfter(a,ticket) && !a.limited &&
      a.lastUserAt===ticket.reviewedThrough && a.control?.collaboration_mode?.mode!=="plan" &&
      a.control?.permission_mode!=="plan" && matchesTicket(a,ticket) && !a.parentID &&
      a.model?.id===ticket.model.id && a.model.providerID===ticket.model.providerID && a.effort===ticket.effort &&
      a.agent===ticket.agent && a.lastWriteAt<=ticket.exitAt &&
      (ticket.ordinaryExit ? свежестьПослеВыходаCodex(a,ticket.exitAt,{projectTrusted}).lastWriteAt<=ticket.exitAt :
        !(a.lastCommand?.at>ticket.exitAt)) &&
      Array.isArray(a.background) && !a.background.length && native.permissionsFingerprint===ticket.successorPermissionsFingerprint;
    let validPoint=false;
    if(unchanged)try{
      if(ticket.ordinaryExit){
        const sourceProof=await proofs(cwd,ticket.sourceID) ??
          await свидетельстваПроектногоCodex(cwd,ticket.sourceID,a,
            {trusted:projectTrusted,successorID:native.id,expectedTransfer:ticket.knowledgeTransfer??null});
        validPoint=!!передачаКонтекста(a,sourceProof,{plan:ticket});
      }else validPoint=!!прочестьКонтекст(cwd,ticket);
    }catch{}
    if(!validPoint){
      await giveBack(ticket);
      return deny("Источник изменился до первой команды. Остановись, не продолжай старое поручение.");
    }
    if(ticket.requiresRead){
      const command=readCommand(cwd,ticket);
      if(!command){await giveBack(ticket);return deny("Точка недоступна. Работа возвращена источнику.");}
      const exact=["Bash","PowerShell","exec_command"].includes(input.tool_name) &&
        (input.tool_input?.command??input.tool_input?.cmd)===command;
      if(exact){
        if(!input.tool_use_id||typeof input.tool_use_id!=="string"||input.tool_use_id.length>200)
          return deny("Нет идентификатора команды чтения.");
        const current=ticket.ordinaryExit && штатнаяПередача(cwd,ticket.client,ticket.sourceID);
        const locked=await store.write(ticket.key,{...ticket,readCall:input.tool_use_id,
          ...(current ? {readHandoff:current.hash} : {})},
          {recordRead:true,expectedExitAt:ticket.exitAt});
        return locked?.phase==="entered" && locked.firstToolPending===true && locked.readCall===input.tool_use_id
          ? null:deny("Состояние передачи изменилось. Не продолжай.");
      }
      const shell=input.tool_input?.command??input.tool_input?.cmd;
      if(ticket.ordinaryExit && typeof shell==="string" && shell.trim() &&
         ["Bash","PowerShell","exec_command"].includes(input.tool_name) && безопаснаяПроверкаОкна(shell) &&
         !содержательнаяКомандаРаботы(shell,cwd,прочестьКонтекст(cwd,ticket)))return null;
      if(!ticket.ordinaryExit && (!ticket.readCall || ticket.readComplete!==ticket.readCall ||
         native.lastCommand?.id!==ticket.readCall || !native.lastCommand.success ||
         native.lastCommand.at<ticket.enteredAt))return deny(readHint(command));
    }
    const ack=await store.write(ticket.key,ticket,{ackFirstTool:true,expectedExitAt:ticket.exitAt});
    await отметитьВызов(ack);
    return ack?.phase==="entered" && ack.firstToolPending===false?null:deny("Не подтверждён первый шаг получателя.");
  }
  const incoming = records.filter(r => r!==returnedParent && (r.phase!=="returned" || r.successorID===native.id) && r.action==="create" && r.phase !== "entered" && r.cwd === cwd && native.delivery?.sourceID === r.sourceID && native.delivery.text === поручениеНовогоCodex(r));
  const declared = claimData(native.delivery?.text);
  const completedIncoming = declared && records.some(r => r.phase === "entered" && r.sourceID === native.delivery.sourceID && r.sourceID === declared[1] && r.key === declared[2] && r.successorID === native.id);
  if ((bound || (declared && !completedIncoming)) && !incoming.length)
    return event === "PreToolUse" ? deny("Подлинная доставка полного поручения этому окну не подтверждена.") : null;
  if (incoming.length > 1) return event === "PreToolUse" ? deny("Неоднозначная связь нового окна: работа удержана до сверки.") : null;
  let entryPlan, rejectBeforeEntry, reviewedThrough, extra="";
  if (incoming.length) {
    let source=incoming[0];
    const diagnostic=readPeer(input,source.sourceID);
    const hold=message=>event==="PreToolUse" ? diagnostic ? null : deny(message) :
      event==="PostToolUse" ? context(event,message) : null;
    // The first tool in B can arrive before A's PostToolUse callback.
    if (source.phase==="creating" && event==="PreToolUse" && !source.successorID) {
      for (let i=0;i<10;i++) {
        await new Promise(resolve=>setTimeout(resolve,80));
        const latest=await store.read(source.key);
        if (!latest || latest.callID!==source.callID || latest.key!==source.key ||
            latest.sourceID!==source.sourceID || latest.cwd!==cwd || latest.exitAt!==source.exitAt) break;
        if (latest.phase==="created") {source=incoming[0]=latest; break;}
        if (latest.phase!=="creating") break;
      }
    }
    rejectBeforeEntry=async (message,resume=false)=>{
      if(!["PreToolUse","Stop"].includes(event)||source.mode!=="context"||source.phase!=="created"||
         source.successorID!==native.id || !(native.createdAt>=source.exitAt))return hold(message);
      if(!await giveBack(source,resume))return hold(message);
      return event==="Stop"?null:deny(message+" Работа возвращена источнику. Второе окно не создавай.");
    };
    const mismatch=[
      [source.phase!=="created","создание ещё не подтверждено"],
      [source.successorID!==native.id,"ID получателя"],
      [!(native.createdAt>=source.exitAt),"время создания"],
      [source.model.id!==native.model.id || source.model.providerID!==native.model.providerID,"модель или поставщик"],
      [source.effort!==native.effort,"уровень рассуждения"],[source.agent!==native.agent,"агент"]
    ].filter(x=>x[0]).map(x=>x[1]);
    if (mismatch.length) return rejectBeforeEntry("Вход удержан ("+mismatch.join(", ")+"). Сверь read_thread источника "+source.sourceID+". Создание не повторяй.");
    if (native.cancelled || native.limited || native.control?.collaboration_mode?.mode==="plan" || modeDenied)
      return hold("Получатель остановлен, ограничен или в режиме плана. Не продолжай работу.");
    const sourceWindow = source.sourceTranscript ? evidence(prepare({ ...input, session_id: source.sourceID, transcript_path: source.sourceTranscript }),
      { ignoreUserText: source.continuationReason ? [source.continuationReason] : [], threshold, since:source.exitAt }) : null;
    if (!sourceWindow || sourceWindow.id !== source.sourceID || sourceWindow.epoch !== source.epoch ||
        stoppedAfter(sourceWindow,source) || sourceWindow.limited || sourceWindow.control?.collaboration_mode?.mode === "plan" ||
        !matchesTicket(sourceWindow,source) ||
        sourceWindow.model.id !== source.model.id || sourceWindow.model.providerID !== source.model.providerID ||
        sourceWindow.effort !== source.effort || sourceWindow.agent !== source.agent)
      return rejectBeforeEntry("Состояние, лимит, настройки или эпоха источника изменились. Сверь read_thread "+source.sourceID+".");
    reviewedThrough=sourceWindow.lastUserAt;
    entryPlan=source;
    // К-064. Не сравниваем A с B. Окно действует с правами, выданными ему клиентом.
    let sealed={...sourceWindow,permissionsFingerprint:source.permissionsFingerprint};
    if (sourceWindow.lastUserAt>source.exitAt) {
      const changes=sourceWindow.amendments;
      if (source.mode!=="context" || !Array.isArray(changes) || !changes.length ||
          changes.at(-1).at!==sourceWindow.lastUserAt || !changes.every(c=>uuid(c.id) && c.at>source.exitAt && c.at<=Date.now()))
        return rejectBeforeEntry("После точки есть неподтверждённое уточнение. Сверь read_thread "+source.sourceID+".");
      const digest=createHash("sha256").update(JSON.stringify([source.key,native.id,native.epoch,changes])).digest("hex");
      if (source.reviewDigest!==digest) {
        const hint="После точки есть новые сообщения. Сначала вызови mcp__codex_app__read_thread с threadId "+source.sourceID+
          ", turnLimit 10, itemLimit 100, maxOutputCharsPerItem 20000. Учти все уточнения и остановки. Создание не повторяй.";
        if(event==="Stop")return rejectBeforeEntry(hint);
        if (event!=="PostToolUse" || !diagnostic || !reviewed(input.tool_response,source.sourceID,changes)) return hold(hint);
        const saved=await store.write(source.key,{...source,reviewDigest:digest},
          {expectedPhase:"created",expectedCallID:source.callID,expectedExitAt:source.exitAt});
        if (saved?.reviewDigest!==digest) return hold(hint);
        incoming[0]=source=saved;
        return context(event,"Последние сообщения получены. Остановка и новые ограничения обязательны. Пройди собственный вход, если он ещё не сдан.");
      }
      // Only the message delta was delivered separately. Recheck the sealed snapshot,
      // including live writes, commands, cancellation, budget and all background work.
      sealed={...sealed,lastUserAt:sourceWindow.sealedUserAt};
      extra+=" Учти поздние сообщения источника, включая отмену или остановку. Они новее точки.";
    }
    let sourceProof = await proofs(cwd, source.sourceID) ??
      await свидетельстваПроектногоCodex(cwd, source.sourceID, sourceWindow, { trusted: projectTrusted, successorID: native.id, expectedTransfer: source.knowledgeTransfer ?? null });
    if (source.mode==="context") sourceProof={...sourceProof,receipt:передачаКонтекста(sealed,sourceProof,{plan:source})};
    const sourcePlan=оценитьПереход(входМерки(sealed,sourceProof,{approved:true,cwd,clients:["codex"]},{projectTrusted}));
    if (sourcePlan.action!=="create" || sourcePlan.key!==source.key || sourcePlan.exitAt!==source.exitAt ||
        sourcePlan.knowledgeTransfer!==source.knowledgeTransfer)
      return rejectBeforeEntry("Точка, время, фон или команды источника не прошли проверку ("+(sourcePlan.reason??"snapshot")+").");
  }

  if (modeDenied) return event === "PreToolUse" && isCreate && record ? deny("Переход отменён или не разрешён в этом режиме.") : null;
  const portable = await proofs(cwd, input.session_id);
  let proof = portable ??
    await свидетельстваПроектногоCodex(cwd, input.session_id, native, { trusted: projectTrusted });
  if((returnedSource || returnedParent) && !(proof?.entry?.full===true && proof.entry.accepted===true &&
      proof.entry.id===native.id && proof.entry.cwd===cwd && proof.entry.at>=native.epochAt &&
      Number.isSafeInteger(proof.entry.at) && proof.entry.at<=Date.now()))
    return event==="PreToolUse" && isCreate ? deny("Пройди собственный вход после сжатия и заново сохрани точку. Старый переход не повторяй.") :
      event==="PostToolUse" && tool==="list_projects" ? context(event,"Для новой передачи не подтверждён вход после сжатия. Пройди его, затем сохрани актуальную точку. Не создавай окно до штатного сигнала.") : null;
  // Новый агент удостоверяет свой вход штатным reader, а не строкой из prompt.
  for (const source of incoming.filter(r => r.successorID === native.id && r.phase === "created")) {
    const target = { ...native, transfer: { key: source.key, sourceID: source.sourceID } };
    const freshExam=Number.isSafeInteger(native.epochAt) && proof?.entry?.at>=native.epochAt;
    const accepted = принятьВход(entryPlan, target, freshExam?proof.entry:null, native.id);
    if (accepted.action === "done") {
      if(source.mode==="context" && event==="Stop" && input.stop_hook_active)return rejectBeforeEntry("Завершение без доставки.");
      let notice=null;
      try{if(source.mode==="context")notice=сообщениеКонтекста(cwd,source)}
      catch{return rejectBeforeEntry("Точка изменилась во время входа.")}
      const requiresRead=!!notice;
      if(requiresRead){
        const command=readCommand(cwd,source);
        if(!command)return rejectBeforeEntry("Путь к точке недоступен.");
        if(source.ordinaryExit && штатнаяПередача(cwd,source.client,source.sourceID)?.hash!==source.ordinaryHandoff)
          extra+="\nОбщая передача обновилась после создания окна. Прочти её текущую запись.";
        extra+="\n"+readHint(command,source.ordinaryExit);
        if(source.permissionsFingerprint && native.permissionsFingerprint &&
           source.permissionsFingerprint!==native.permissionsFingerprint)
          extra+="\nПараметры доступа окон различаются. Действуют только права нового окна. Разовое разрешение не переносится.";
      }
      const admission = { ...source, ...accepted, enteredAt:proof.entry.at,pendingAdmission:false,reviewedThrough,firstToolPending:!!notice,requiresRead,receiverThrough:native.lastUserAt,
        successorPermissionsFingerprint:native.permissionsFingerprint };
      // write returns our object only for a successful compare-and-set.
      const saved = await store.write(source.key,admission,
        {expectedPhase:"created",expectedCallID:source.callID,expectedExitAt:source.exitAt});
      if (saved!==admission || saved?.phase!=="entered" || saved.successorID!==native.id)
        return event==="PreToolUse" ? deny("Сверь запись входа. Повторное создание запрещено.") : null;
      if (notice) {
        if(event==="Stop")return {decision:"block",reason:notice+extra};
        if(event==="PreToolUse"){
          const blocked=deny("Команда не запущена. "+notice+extra);
          blocked.hookSpecificOutput.additionalContext=notice+extra;
          return blocked;
        }
        return context(event,notice+extra);
      }
    } else if (source.mode==="context" && event==="PreToolUse" && ["Bash","PowerShell","exec_command"].includes(tool)){
      // The global project gate may not yet have received SessionStart.
      // Apply the same rules even on a bare transport, including the cmd alias.
      const cmd=input.tool_input?.command ?? input.tool_input?.cmd;
      if(typeof cmd!=="string" || !cmd.trim())return deny("Для входа нужна команда чтения или экзамена.");
      const reason=checkEntry({tool_name:tool==="Bash"?"Bash":"PowerShell",tool_input:{command:cmd}},cwd);
      if(reason)return deny("До экзамена и чтения точки запрещена запись в проект. "+reason);
    } else if (source.mode==="context" && event==="PreToolUse" && /^(?:apply_patch|Edit|Write|MultiEdit|NotebookEdit|create_thread)$/.test(tool)){
      return deny("До своего экзамена и чтения точки предметные правки и создание окон запрещены.");
    } else if (source.mode==="context" && event==="Stop"){
      return rejectBeforeEntry("Экзамен не подтверждён.");
    } else if (source.mode === "context" && event === "PostToolUse") {
      return context(event, "Сначала пройди полный вход. Сохранённое дело будет передано после твоего экзамена." + extra);
    }
  }
  if (!authorization) return event === "PreToolUse" && isCreate && record ? deny("Новые переходы отключены личной политикой.") : null;
  if (records.some(r => r.mode==="context" && r.sourceID===native.id && ["created","entered"].includes(r.phase))) return null;
  // A new task after a genuinely low post-entry sample can use this
  // window again. A repeated high entry, a suggestion or a restart cannot.
  const received=parent || native.delivery?.text==="Войди в смену." || declared || incoming.length;
  // A clarification while commands drain invalidates the checkpoint, not a proven work cycle.
  const prior=native.beforeThreshold ?? native;
  const enteredAt=parent?.enteredAt ?? native.createdAt;
  const rearmed=!!parent && prior.lowAt > enteredAt && prior.ownerAt > enteredAt &&
    native.thresholdAt > Math.max(prior.lowAt,prior.ownerAt);
  if (handed || (received && !rearmed)) {
    if (event==="PreToolUse" && (stockRequest || (isCreate && record))) return deny("Это уже получатель. Не создавай следующее окно при входе.");
    return null;
  }
  // A preflight denial may leave a requested record across compaction.
  // Retire only a request with no attempt, after a new verified entry.
  if (record?.phase==="requested" && record.mode==="context" && native.thresholdAt &&
      native.epochAt>record.exitAt && Number(record.epoch)<native.epochAt &&
      proof?.entry?.full && proof.entry.accepted && proof.entry.id===native.id &&
      proof.entry.cwd===cwd && proof.entry.at>=native.epochAt && !unknownAttempt &&
      !native.cancelled && !native.limited && !native.parentID &&
      !records.some(r=>r.sourceID===native.id && r.phase==="source-reserved" && r.key!==returnedSource?.key) &&
      (event==="PostToolUse" || event==="Stop")) {
    const retired=await store.write(record.key,{...record,phase:"not-created",action:"cancelled",
      reason:"unused-request-before-compact"},{expectedPhase:"requested",expectedExitAt:record.exitAt});
    if (retired?.phase!=="not-created") return null;
    record=null;
  }
  const canTransfer = native.thresholdAt && !native.limited && !native.cancelled && !native.parentID &&
    native.control?.permission_mode !== "plan" && native.control?.collaboration_mode?.mode !== "plan";
  // The checkpoint may be sealed only after the native queue drains. Give
  // advance notice even when a watcher is still present or the list is unknown.
  if (canTransfer && (!record || record.phase==="requested") &&
      (!Array.isArray(native.background) || native.background.length) &&
      (event==="PostToolUse" || (event==="Stop" && !input.stop_hook_active)) &&
      инструкцияШтатнойСдачи(native,proof?.entry,!!portable)) {
    const ids=Array.isArray(native.background)?
      native.background.slice(0,12).map(id=>/^\d{1,20}$/.test(String(id))?String(id):"?").join(", "):"неизвестно";
    const hint="Порог памяти. Сначала заверши ожидание своих команд. Фон Codex — "+ids+
      ". Новую работу не начинай. Сохрани в журнале номер внешней проверки для продолжения. "+
      "Получи результаты, проверь зависшие оболочки по команде и времени. Не прерывай активную работу. "+
      "Не создавай окно до отдельного сигнала после освобождения фона.";
    if(event==="PostToolUse")return context(event,hint);
    const once=createHash("sha256").update("drain:"+native.id+":"+native.epoch+":"+native.thresholdAt).digest("hex");
    if(await store.reserve(once,{phase:"drain-request",sourceID:native.id}))return {decision:"block",reason:hint};
    return null;
  }
  if (canTransfer && !record &&
      (!proof?.receipt || proof.receipt.at < Math.max(native.thresholdAt, native.lastUserAt, native.lastWriteAt, proof.lastWriteAt ?? 0)) &&
      Array.isArray(native.background) && !native.background.length) {
    const hint = инструкцияШтатнойСдачи(native, proof?.entry, !!portable);
    if (hint && event === "PostToolUse") return context(event,hint);
    if (hint && event === "Stop" && !input.stop_hook_active) {
      const once=createHash("sha256").update("point:"+native.id+":"+native.epoch+":"+native.thresholdAt).digest("hex");
      if(await store.reserve(once,{phase:"checkpoint-request",sourceID:native.id}))
        return {decision:"block",reason:hint};
    }
  }
  // Finish existing transfers without asking for a second handoff.
  if (canTransfer && record?.mode === "context") {
    const receipt = передачаКонтекста(native, proof, { plan:record });
    if (receipt) proof = { ...proof, receipt };
    else if (record?.phase==="requested" && record.mode==="context" &&
        (native.lastUserAt>record.exitAt || (record.ordinaryExit && proof?.receipt?.at>record.exitAt)) &&
        !unknownAttempt && !records.some(r=>r.sourceID===native.id && r.phase==="source-reserved" && r.key!==returnedSource?.key) &&
        (event==="PostToolUse" || event==="Stop") && Array.isArray(native.background) && !native.background.length) {
      // A late owner message came between sealing and create. Re-read the point.
      // Never refresh a reservation, an unknown attempt or a changed profile.
      const fresh=record.ordinaryExit ? передачаШтатнойСдачи(native,proof) : передачаКонтекста(native,proof,{seal:true});
      if(!fresh || (record.ordinaryExit ? fresh.at<=record.exitAt : fresh.transfer===record.knowledgeTransfer)){
        const hint=record.ordinaryExit ? инструкцияШтатнойСдачи(native,proof?.entry,!!portable) :
          инструкцияКонтекста(native,proof?.entry);
        if(hint && event==="PostToolUse")return context(event,hint);
        if(hint && !input.stop_hook_active){
          const once=createHash("sha256").update("repoint:"+record.key+":"+native.lastUserAt).digest("hex");
          if(await store.reserve(once,{phase:"checkpoint-request",sourceID:native.id}))
            return {decision:"block",reason:hint};
        }
        return null;
      }
      const refreshed=оценитьПереход(входМерки(native,{...proof,receipt:fresh},authorization,{projectTrusted}));
      if(refreshed.action!=="create" || refreshed.key!==record.key || refreshed.exitAt<=record.exitAt ||
         refreshed.model.id!==record.model.id || refreshed.model.providerID!==record.model.providerID ||
         refreshed.agent!==record.agent || refreshed.effort!==record.effort ||
         refreshed.permissionsFingerprint!==record.permissionsFingerprint)return null;
      const updated=await store.write(record.key,{...refreshed,client:"codex",phase:"requested",
        ...(rearmed?{rearmed:true}:{}),epoch:native.epoch,sourceTranscript:native.transcript},
        {expectedPhase:"requested",expectedExitAt:record.exitAt});
      if(updated?.phase!=="requested" || updated.exitAt!==fresh.at || updated.knowledgeTransfer!==fresh.transfer ||
          updated.ordinaryHandoff!==fresh.ordinaryHandoff)return null;
      const message=(record.ordinaryExit ? "Свежая штатная сдача подтверждена. " : "Уточнение сохранено. ") +
        "Повтори list_projects, затем только один штатный create_thread по точным аргументам хука. При неизвестном результате повтор запрещён.";
      if(event==="PostToolUse")return context(event,message);
      return input.stop_hook_active?null:{decision:"block",reason:message};
    }
  }
  if(!record && proof?.receipt){
    proof={...proof,receipt:передачаШтатнойСдачи(native,proof)};
  }
  const current = входМерки(native, proof, authorization, { projectTrusted, repeat: input.stop_hook_active === true });
  if(rearmed)current.session.rearmed=true;
  if(returnedSource && !reviewedRetry)current.returnedKey=returnedSource.key;
  const valid = оценитьПереход(current).action === "create";
  // Only an unused request. An in-flight or unknown attempt must never
  // become retryable, even if the quota changes after dispatch.
  const unused=record?.phase==="requested" && record.mode==="context" && !record.callID &&
    !unknownAttempt && !records.some(r=>r.sourceID===native.id && r.phase==="source-reserved" && r.key!==returnedSource?.key);
  if(unused && native.limited){
    const note="Лимит Codex исчерпан. Создание не запускалось. Сохрани это окно и точку. Не запускай модель до восстановления лимита. После восстановления сверь последнее поручение и дождись штатного сигнала.";
    if(event==="PostToolUse" && tool==="list_projects")return context(event,note);
    if(event==="PreToolUse" && isCreate)return deny(note);
  }
  if(unused && !valid && event==="PostToolUse" && tool==="list_projects")
    return context(event,"Создание не запускалось. Не вызывай create_thread. Проверь актуальность точки и последнее поручение в этом окне, учитывая отмену и ограничения.");
  if(unused && valid && event==="PreToolUse" && isCreate && !record.projectID)
    return deny("Создание не запускалось. Исходное окно остаётся рабочим. Сначала получи подтверждение выбора папки через list_projects. Без точных аргументов от обработчика не вызывай create_thread.");
  if (event === "PreToolUse" && isCreate && (record || valid || stockRequest)) {
    const allowed = await разрешитьСозданиеDesktop(record, current, input.tool_input, input.tool_use_id, store);
    if (allowed.action === "allow" && record?.knowledgeTransfer) {
      // A manual recipient may have claimed the snapshot between the first
      // proof and the create reservation. New recipients now see the protected
      // creating record and cannot claim until its real successor ID is known.
      let again = await proofs(cwd, input.session_id) ??
        await свидетельстваПроектногоCodex(cwd, input.session_id, native, { trusted: projectTrusted });
      if (record.mode === "context") again = { ...again, receipt: передачаКонтекста(native, again,{plan:record}) };
      const check = оценитьПереход(входМерки(native, again, authorization, { projectTrusted }));
      if (check.action !== "create" || check.key !== record.key || check.exitAt !== record.exitAt || check.knowledgeTransfer !== record.knowledgeTransfer) {
        const creating = await store.read(record.key);
        await store.write(record.key, { ...creating, phase: "not-created", action: "cancelled", reason: "knowledge-changed-before-create" },
          { expectedPhase: "creating", expectedCallID: input.tool_use_id });
        return deny("Закрытая передача изменилась или уже занята; create не вызывался.");
      }
    }
    if (allowed.action==="allow") return null;
    const why=!record?.projectID ? "нужна точная привязка list_projects" :
      !proof?.entry && record.mode==="context" ? "проверь доверие к проектному входу и экзамен" :
      !valid ? "сверь актуальность точки и поздние сообщения" : "сверь параметры и состояние попытки";
    return deny("Переход Desktop удержан: "+allowed.reason+". "+why+". Не повторяй создание вслепую.");
  }
  if (event === "PostToolUse" && record?.phase === "requested" && tool === "list_projects" && valid) {
    const bound = await связатьПроектDesktop(record, input.tool_response, store, p => realpathSync.native(p));
    return context(event, bound.projectID ? "Вызови ровно один штатный create_thread с этими точными аргументами:\n" + JSON.stringify(аргументыНовогоCodex(bound, bound.projectID)) : "Переход удержан: " + bound.reason + ". Вариант projectless и другую папку не использовать.");
  }
  if (!valid && event === "PostToolUse" && proof?.receipt && native.thresholdAt && native.lastCommand?.at > proof.receipt.at &&
      неподтверждённаяПодготовкаCodex(native.lastCommand.command, cwd, native.id, projectTrusted))
    return context(event, "Штатная квитанция найдена, но общий код составной команды не подтверждает обязательную подготовку. Не открывай новое окно. Проверь исход каждого шага и фон родными приборами линии. Для подтверждённой составной PowerShell-формы нужен собственный git-podgotovka-codex.mjs для Git и немедленный if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } после каждого обязательного шага. Прежнее зелёное свидетельство не заменяет успех текущей подготовки.");
  if (!valid || input.stop_hook_active === true || (record && !["requested"].includes(record.phase))) return null;
  if (event === "PostToolUse" && !record) {
    const result = await запроситьDesktop(current, store);
    return result.action === "request-desktop" ? context(event, result.reason) : null;
  }
  if (event === "Stop") {
    let reason = record?.continuationReason;
    if (!record) {
      const result = await запроситьDesktop(current, store);
      if (result.action !== "request-desktop") return null;
      reason = result.reason;
    }
    if (!reason) reason = "Точка передачи подтверждена. Заверши уже зарезервированный переход: list_projects, затем единственный create_thread project/local с полным входом. Не создавай дубль при неизвестном результате.";
    const key = record?.key ?? оценитьПереход(current).key;
    const once = createHash("sha256").update("codex-desktop-continuation:" + key).digest("hex");
    if (!await store.reserve(once, { phase: "continuation", sourceID: native.id })) return null;
    const saved = await store.write(key, { ...(await store.read(key)), continuationReason: reason }, { expectedPhase: "requested", expectedExitAt: record?.exitAt ?? current.receipt.at });
    if (saved?.phase !== "requested") return null;
    return { decision: "block", reason };
  }
  return null;
}
