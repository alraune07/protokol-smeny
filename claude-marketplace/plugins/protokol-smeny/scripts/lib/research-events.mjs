// Event adapter for enrolled clients whose native hooks replace scripts/hook.
import {completedSearch,recordTrial} from './trial-event.mjs';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {realpathSync,existsSync,readdirSync,lstatSync,readFileSync} from 'node:fs';
import {найтиНастройки} from './nastroyki.mjs';
import {видДействия,началоХода,начатьХод,начатьПродолжение,записатьДействие} from './uchet.mjs';
import {судить} from './zamok.mjs';
import {целиКода,судитьМир} from './mir.mjs';
import {researchProfile} from './review-pair.mjs';
import {docsLibrary} from './python-reference.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
export function researchRoot(root,home=homedir()){
 const p=realpathSync.native(root);
 const n=найтиНастройки(p);
 if(n.есть)return n.корень;
 return join(home,'.config/protokol-smeny/research',hash(process.platform==='win32'?p.toLowerCase():p));
}
export function eventForLine(input,register,home=homedir()){
 const {cwd,session_id:id,hook_event_name:event}=input;
 if(researchProfile(cwd)!=='external')return;
 const root=realpathSync.native(cwd),state=researchRoot(root,home);
 const tool=input.tool_name,t=input.tool_input??{},r=input.tool_response;
 const write=event==='PreToolUse'&&целиКода(input).length&&судить(input,root,{});
 if(!/^[a-z0-9_-]{8,80}$/i.test(id??''))return write?'Не определён сеанс проверки опыта':null;
 if(event==='UserPromptSubmit'){if(!началоХода(state,id)||!statusOnly(input.prompt)||input.attachments?.length||input.images?.length)начатьХод(state,id);return}
 if(event==='PostToolUse'&&!input.error&&!r?.isError&&!r?.error&&!r?.interrupted&&(r?.exit_code==null||r.exit_code===0)){
   const docs=/^mcp__context7__/i.test(tool)?docsLibrary(tool,t,r):'';
   if(docs)записатьДействие(state,id,'справочник',docs,{docs});
   recordTrial(input,state,id);
   const kind=видДействия(input,root,{});
   if(kind==='поиск'&&completedSearch(input,root))записатьДействие(state,id,'поиск','local', {verified:true,...(/^(?:exec-[a-f0-9-]{36}|(?:call_|toolu_|tool_)[a-z0-9_-]{6,160})$/i.test(input.tool_use_id??"")?{nativeCall:input.tool_use_id}:{}),queryHash:hash(String(t.command??''))});
   if(kind==='правка'&&целиКода(input).length)записатьДействие(state,id,'правка','code',{код:true});
   if(tool==='WebFetch'&&r?.ok===true&&typeof r.content==='string'&&r.content.trim()&&!r.redirected&&
     [r.status,r.statusCode,r.code].every(x=>x==null||/^2\d\d$/.test(String(x)))){
     try{
       const u=new URL(t.url);
       if(u.protocol==='https:'&&!u.username&&!u.password&&[r.url,r.finalUrl].every(x=>x==null||new URL(x).href===u.href))
        записатьДействие(state,id,'мир','WebFetch',{sourceHash:hash(u.href)});
     }catch{}
   }
 }
 if(register&&event==='PreToolUse'&&началоХода(state,id))register(input,state);
 if(!write)return;
 if(!началоХода(state,id))return 'ДО ПРАВКИ: сначала начни поручение в этом сеансе и сверь источники.';

 return судитьМир(input,root,{context7:false,pythonContext7:true},id,true,state);
}


export function statusOnly(value){
 return typeof value==="string" && /^(?:как дела|как ид[её]т работа|что по статусу|как продвигается работа|на каком этапе|что с прогрессом|какой статус|как успехи|где мы|что происходит|статус)\s*\?+$/iu.test(value.trim());
}

// A Desktop-created recipient may have no UserPromptSubmit. Adopt only its
// already admitted, read and committed transfer. Never turn text into a prompt.
export async function началоПродолженияCodex(input, trusted, home=homedir()) {
 const {session_id:id,cwd,hook_event_name:event}=input;
 const uuid=s=>typeof s==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
 const digest=s=>typeof s==="string" && /^[a-f0-9]{64}$/.test(s);
 if(!trusted || event!=="PreToolUse" || input.agent_id || input.cancelled || input.interrupted ||
    input.continue===false || input.permission_mode==="plan" || !uuid(id))return false;
 try{
  const root=realpathSync.native(cwd),state=researchRoot(root,home);
  if(началоХода(state,id) || !existsSync(join(root,".codex/montazh/montazh.py")))return false;
  const {обычныйJSON:json}=await import("./perehod-portable.mjs");
  const {штатнаяПередача:handoff}=await import("./perehod-konteksta.mjs");
  const {входПереходаCodex:prepare,прочестьОкноПереходаCodex:reader}=await import("./perehod-codex-native.mjs");
  const {политикаПерехода:policy}=await import("./perehod-policy.mjs");
  if(!policy(root,"codex",home)?.approved)return false;
  const folder=join(root,".protokol/sostoyanie");
  const files=()=>readdirSync(folder).filter(n=>/^perehod-[0-9a-f]{64}\.json$/.test(n)).sort();
  const names=files(), incoming=[];
  for(const name of names){
   const t=json(join(folder,name),16384);
   if(!t)return false;
   if(t.successorID===id)incoming.push(t);
   if(t.sourceID===id && t.action)return false;
  }
  if(incoming.length!==1)return false;
  const t=incoming[0],ticket=join(folder,"perehod-"+t.key+".json");
  if(t.client!=="codex" || t.mode!=="context" || t.cwd!==root || t.phase!=="entered" ||
     t.action!=="done" || t.ordinaryExit!==true || t.pendingAdmission!==false ||
     t.firstToolPending!==false || t.requiresRead!==true || !uuid(t.sourceID) || t.sourceID===id ||
     !uuid(t.projectID) || !t.callID || typeof t.readCall!=="string" || !t.readCall ||
     t.readCall!==t.readComplete || !digest(t.knowledgeTransfer) || !digest(t.key) ||
     !digest(t.readHandoff) || t.ordinaryHandoff!==t.readHandoff || t.prompt!=="Войди в смену." ||
     !handoff(root,"codex",t.sourceID,t.readHandoff))return false;
  const times=[t.exitAt,t.createdAtVerified,t.receiverThrough,t.enteredAt,t.firstToolClaimedAt];
  if(times.some((v,i)=>!Number.isSafeInteger(v)||v<=0||v>Date.now()||i>0&&v<times[i-1]))return false;
  const trace=lstatSync(input.transcript_path);
  const a=reader(prepare(input),{home:process.env.CODEX_HOME||join(home,".codex")});
  if(!a || a.id!==id || a.cwd!==root || a.parentID || a.limited || a.cancelled || a.undatedStop ||
     a.cancelledAt || a.ownerAt || a.epochAt>t.enteredAt || a.createdAt<t.exitAt ||
     a.delivery?.sourceID!==t.sourceID || a.delivery?.text!==t.prompt ||
     a.deliveryAt!==t.receiverThrough || a.deliveryCount!==1 ||
     a.control?.permission_mode==="plan" || a.control?.collaboration_mode?.mode==="plan" ||
     a.permissionsFingerprint!==t.successorPermissionsFingerprint ||
     a.model.id!==t.model?.id || a.model.providerID!==t.model?.providerID ||
     a.agent!==t.agent || a.effort!==t.effort)return false;
  const store=join(root,".codex/montazh/state"),dir=join(store,"sessions",id);
  const meta=json(join(dir,"session.json")), key=json(join(dir,"sled/klyuch.json"));
  const status=json(join(dir,"status.json")), link=status?.receivedHandoff;
  if(meta?.session_id!==id || Date.parse(meta.epoch)!==a.epochAt || !key?.klyuch ||
     key.codex_epoch!==meta.epoch || existsSync(join(dir,"epoch-pending.json")) ||
     status?.session!==id || status.agent!=="codex" || status.keyIssued!==true ||
     status.missingReadCount!==0 || status.staleKeyPresent!==false ||
     !(Date.parse(status.at)>=t.enteredAt && Date.parse(status.at)<=Date.now()+1000) ||
     link?.state!=="read" || link.initialPresent!==true || link.handoffIntact!==true ||
     link.journalIntact!==true || !digest(link.initial))return false;
  const bundle=join(store,"closed-handoffs",t.knowledgeTransfer);
  const pair=x=>x?.source===t.sourceID && x.target===id && x.transfer===t.knowledgeTransfer;
  const claimPath=join(bundle,"claim.json"), claim=json(claimPath);
  if(!pair(link) || !pair(json(join(dir,"inherited-handoff.json"))) || !pair(claim) ||
     claim.state!=="committed")return false;
  // Match the exact sorted JSON bytes used for the native archive id.
  const sorted=x=>Array.isArray(x)?"["+x.map(sorted).join(", ")+"]":
    x && typeof x==="object"?"{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+": "+sorted(x[k])).join(", ")+"}":JSON.stringify(x);
  const seal=x=>hash(sorted(x).replace(/[^\x20-\x7e]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")));
  const receipt=json(join(bundle,"receipt.json")), intent=json(join(bundle,"intent.json"),8388608);
  const stamp=path=>{
   const st=lstatSync(path);
   if(!st.isFile() || st.isSymbolicLink() || st.nlink!==1 || st.size>8388608 ||
      realpathSync.native(path)!==path)throw Error("invalid transfer file");
   return hash(readFileSync(path));
  };
  if(receipt?.source!==t.sourceID || receipt.client!=="codex" || receipt.schema!==1 || seal(receipt)!==t.knowledgeTransfer ||
     receipt.home!==root.toLowerCase() || typeof intent?.initial!=="string" || !intent.initial ||
     hash(intent.initial)!==link.initial || stamp(join(bundle,"intent.json"))!==receipt.intent ||
     stamp(join(bundle,"journal.md"))!==receipt.journal || stamp(join(dir,"ПРЕДЫДУЩИЙ_ЖУРНАЛ.md"))!==receipt.journal ||
     stamp(join(bundle,"handoff.md"))!==receipt.handoff || stamp(join(dir,"ПЕРЕДАЧА.md"))!==receipt.handoff)return false;
  if(JSON.stringify(t)!==JSON.stringify(json(ticket,16384)) ||
     JSON.stringify(names)!==JSON.stringify(files()) || !pair(json(claimPath)) ||
     json(claimPath)?.state!=="committed" || json(join(dir,"session.json"))?.epoch!==meta.epoch ||
     existsSync(join(dir,"epoch-pending.json")) || !policy(root,"codex",home)?.approved)return false;
  const last=lstatSync(input.transcript_path);
  if(trace.size!==last.size || trace.mtimeMs!==last.mtimeMs || trace.ino!==last.ino)return false;
  const task=hash(JSON.stringify([root,t.key,t.sourceID,id,t.knowledgeTransfer,meta.epoch,link.initial]));
  return начатьПродолжение(state,id,task);
 }catch{return false;}
}
