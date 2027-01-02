// Package review per registered line. Only the trusted host supplies the line key.
// Keep the historical ledger during the transition to branch packages.
import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readdirSync,readFileSync,existsSync,lstatSync,mkdirSync,realpathSync} from "node:fs";
import {homedir} from "node:os";
import {join,relative,dirname,sep as separator} from "node:path";
import {найтиНастройки} from "./nastroyki.mjs";
import {настройкиСудьи,правилаИз,уровеньПутей,веткаСудья,путиПакета} from "./urovni.mjs";



const requireModule=createRequire(import.meta.url);
const roles=["challenge","blind"];
const deny=reason=>({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",
  permissionDecisionReason:reason}});
const failed="Не удалось подтвердить вызов ревизора. Запуск удержан, обычная работа доступна.";
const defaults={
  красный:["(^|/)(?:scripts|hooks|auth|security|billing|migrations|deploy|[.]github|[.]woodpecker|[.]protokol|[.]codex|[.]claude|[.]opencode)(/|$)",
    "(^|/)(?:AGENTS|CLAUDE|SKILL)[.]md$","(?:^|/)(?:package(?:-lock)?[.]json|[.]env.*|Dockerfile)$"],
  жёлтый:["^(src|apps|packages|tests)/.*[.](?:js|jsx|mjs|ts|tsx|py|css)$"],
  зелёный:["^(?:docs|notes)/(?:[^./][^/]*/)*[^./][^/]*[.]md$","^README[.]md$"]
};

export function rank(files,rules=defaults) {
  if(!Array.isArray(files)||!files.length)return 2;
  for(const item of files){
    if(item.удалён || !item.путь || /(^|[\\/])\.\.([\\/]|$)|[\\\0\r\n]/.test(item.путь) ||
      /(?:password|auth|permission|credential|secret|payment|security|billing|login|token|миграци|доступ|оплат)/iu.test(item.путь)) return 2;
  }
  const floor=уровеньПутей(files,правилаИз(defaults));
  const result=уровеньПутей(files,правилаИз(rules));
  if(floor.уровень==="красный" || result.уровень==="красный")return 2;
  if(result.решили.some(entry=>!entry.правило))return 2;
  return result.уровень==="зелёный" && floor.уровень==="зелёный" ? 0 : 1;
}

// The base is chosen independently of the unreviewed branch. A release must
// include the exact target, including direct fast-forwards and merge inputs.
export function packageRisk(root,commit) {
  try {
    // Leave time for the host to deliver the decision even on large trees.
    const deadline=performance.now()+4500;
    const branch=веткаСудья(root,deadline);
    if(!branch)return 2;
    // Draft review covers the workspace. Publication uses the exact immutable
    // change from the trusted base, including deletions and both sides of renames.
    const files=commit===undefined ? путиПакета(root,branch,deadline) : [];
    if(!files)return 2;
    if(commit!==undefined){
      if(!/^[a-f0-9]{40}$/.test(commit))return 2;
      const diff=execFileSync("git",["--no-replace-objects","-C",root,"diff","--no-ext-diff","--no-textconv","--no-renames","-z","--raw",branch+"..."+commit,"--"],
        {windowsHide:true,encoding:"utf8",timeout:3500,stdio:["ignore","pipe","ignore"]}).split("\0");
      if(diff.pop()!=="" || !diff.length || diff.length%2)return 2;
      for(let i=0;i<diff.length;i+=2){
        if(!/^:(?:000000|100644) 100644 [0-9a-f]+ [0-9a-f]+ [AM]$/.test(diff[i]) ||
           !diff[i+1] || diff[i+1].includes("\uFFFD"))return 2;
        files.push({путь:diff[i+1],удалён:false});
      }
    }
    const rules=настройкиСудьи(root,deadline,branch)?.уровни_риска;
    return rank(files,rules??defaults);
  }catch{return 2;}
}

export function reviewRoot(cwd) {
  if(!cwd||!existsSync(cwd))return null;
  let here=realpathSync.native(cwd);
  // A registered project keeps the same meter in subdirectories and nested
  // checkouts. Separate product roots keep distinct physical identities.
  const registry=join(homedir(),".config","protokol-smeny","perehod.json");
  if(existsSync(registry)){
    const paths=JSON.parse(readFileSync(registry,"utf8")).roots;
    if(!Array.isArray(paths) || paths.some(p=>typeof p!=="string"||!p))throw Error("invalid project registry");
    {
      const matches=paths.filter(p=>typeof p==="string" && existsSync(p))
        .map(p=>realpathSync.native(p)).filter(p=>here===p || here.startsWith(p+separator))
        .sort((a,b)=>b.length-a.length);
      if(matches.length)return matches[0];
    }
  }
  const own=найтиНастройки(here);
  if(own.есть && own.корень)return realpathSync.native(own.корень);
  while(true){
    if(existsSync(join(here,".claude","liniya")) ||
       existsSync(join(here,".codex","montazh","montazh.py")))return here;
    const parent=dirname(here);
    if(parent===here || existsSync(join(here,".git")))return null;
    here=parent;
  }
}

export function lineId(root) {
  const physical=realpathSync.native(root);
  return createHash("sha256").update(process.platform==="win32"?physical.toLowerCase():physical).digest("hex");
}

function transaction(fn) {
  // Load SQLite only on metered routes. An unsupported runtime must not
  // consume the ordinary entry, reading or recovery paths.
  const DatabaseSync=process.versions.bun ? requireModule("bun:sqlite").Database : requireModule("node:sqlite").DatabaseSync;
  const dir=join(homedir(),".config","protokol-smeny");
  mkdirSync(dir,{recursive:true});
  if(relative(realpathSync.native(dir),dir))throw Error("redirected");
  const file=join(dir,"review-budget.sqlite");
  if(existsSync(file)){
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.nlink!==1||stat.isSymbolicLink()||stat.size===0)throw Error("unsafe ledger");
  }
  const db=new DatabaseSync(file);
  try{
    db.exec("PRAGMA busy_timeout=1250; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE");
    db.exec([
      "CREATE TABLE IF NOT EXISTS packages(id TEXT PRIMARY KEY, line TEXT NOT NULL, owner TEXT NOT NULL, risk INTEGER NOT NULL, version TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, approval TEXT, approval_version TEXT, until_ms INTEGER)",
      "CREATE TABLE IF NOT EXISTS current(line TEXT PRIMARY KEY, package TEXT NOT NULL REFERENCES packages(id))",
      "CREATE TABLE IF NOT EXISTS events(line TEXT, id TEXT, PRIMARY KEY(line,id))",
      "CREATE TABLE IF NOT EXISTS calls(line TEXT, id TEXT, package TEXT NOT NULL REFERENCES packages(id), role TEXT NOT NULL, extra INTEGER NOT NULL, version TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(line,id))",
      "CREATE TABLE IF NOT EXISTS completions(line TEXT, call TEXT, session TEXT, package TEXT NOT NULL REFERENCES packages(id), PRIMARY KEY(line,call))",
      "CREATE TABLE IF NOT EXISTS task_history(line TEXT NOT NULL,id TEXT PRIMARY KEY,previous TEXT NOT NULL,fingerprint TEXT NOT NULL,event TEXT NOT NULL,tag TEXT NOT NULL,created INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS task_log(line TEXT NOT NULL,event TEXT NOT NULL,package TEXT NOT NULL,kind TEXT NOT NULL,digest TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(line,event))",
      "CREATE UNIQUE INDEX IF NOT EXISTS one_role ON calls(package,role) WHERE extra=0"
    ].join(";\n"));
    const result=fn(db);
    db.exec("COMMIT");
    return result;
  }finally{db.close();}
}

function current(db,line){
  return db.prepare("SELECT p.* FROM current c JOIN packages p ON c.package=p.id AND p.line=c.line WHERE c.line=?").get(line);
}

function snapshot(root) {
  try {
    return execFileSync("git",["--no-replace-objects","-C",root,"rev-parse","HEAD"],
      {encoding:"utf8",timeout:2000,windowsHide:true,stdio:["ignore","pipe","ignore"]}).trim();
  } catch {return "unversioned";}
}

const actionName=input=>String(input.tool_name??"").toLowerCase().replace(/[^a-z0-9]/g,"")
  .replace(/^(?:collaboration|multiagentsv2|multiagentv2|multiagent)/,"");
const create=new Set(["agent","task","subagent","spawnagent"]);
// send_message only queues a message. The operation that wakes an idle
// Codex reviewer is followup_task. Child reports must still reach the parent.
const resume=new Set(["followuptask","resumeagent","sendinput"]);
const bulk=new Set(["spawnagentsoncsv","batchspawn"]);
const nested=input=>Boolean(input.agent_id||input.parent_id||input.parent_session_id||input.is_subagent||
  input.parentSessionId||input.parent_agent_id||input.agentId||input.isSubagent||input.subagent_id);
const idOK=value=>typeof value==="string" && /^[A-Za-z0-9._:-]{1,200}$/.test(value);

const hashEvent=s=>createHash("sha256").update(s).digest("hex");
function matchesGeneration(input,prior,line){
  for(const e of [input,input.metadata,input.message,input.tool_input,input.tool_input?.metadata].filter(Boolean)){
    for(const k of ["target_package_id","owner_generation","task_generation","package_id","target_generation"]){
      if(e[k]!=null&&e[k]!==prior)return false;
    }
    if(e.target_line!=null&&e.target_line!==line)return false;
  }
  return true;
}
// Client is selected by the local entry point, not by text or user metadata.
const validMillis=value=>Number.isSafeInteger(value)&&value>0&&value<=Date.now();
const handoffHash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
function delivered(t,client){
  if(t.client!==client||t.phase!=="entered"||t.action!=="done"||t.firstToolPending!==false||
     !idOK(t.sourceID)||!idOK(t.successorID)||t.sourceID===t.successorID||
     !validMillis(t.exitAt)||!validMillis(t.enteredAt)||t.exitAt>t.enteredAt)return false;
  const created=validMillis(t.createdAtVerified)&&t.exitAt<=t.createdAtVerified&&t.createdAtVerified<=t.enteredAt;
  const result=validMillis(t.firstToolClaimedAt)&&validMillis(t.firstResultAt)&&
    t.enteredAt<=t.firstToolClaimedAt&&t.firstToolClaimedAt<=t.firstResultAt;
  if(client==="opencode"){
    // The OpenCode store records the native read time and the first completed
    // action. The receiver has no Desktop call IDs or admission flag.
    return t.ordinaryExit===true&&t.noPrompt!==true&&(!Object.hasOwn(t,"pendingAdmission")||t.pendingAdmission===false)&&
      (!Object.hasOwn(t,"createdAtVerified")||created)&&validMillis(t.ordinaryReadAt)&&
      t.enteredAt<=t.ordinaryReadAt&&t.ordinaryReadAt<=t.firstResultAt&&
      handoffHash(t.readHandoff)&&result;
  }
  if(client!=="codex"||!created||t.pendingAdmission!==false||
     !idOK(t.readCall)||t.readComplete!==t.readCall)return false;
  if(t.ordinaryExit===true)return result&&idOK(t.firstResultID)&&handoffHash(t.readHandoff);
  return t.requiresRead===true&&t.ordinaryExit===undefined&&t.firstResultAt===undefined;
}
// An older Codex request can be retired by the router after compaction
// before it ever reserves a create call. It cannot transfer a later package.
// This only classifies immutable records; it never creates or retires one.
function retiredBeforePackage(t,tickets,created,client) {
  if(client!=="codex" || t.client!==client || t.mode!=="context" ||
     t.phase!=="not-created" || t.action!=="cancelled" ||
     t.reason!=="unused-request-before-compact" || !validMillis(created) ||
     !validMillis(t.exitAt) || t.exitAt>=created)return false;
  const fields=new Set(["action","key","sourceID","cwd","model","effort","agent",
    "permissionsFingerprint","exitAt","mode","client","knowledgeTransfer",
    "prompt","fresh","archive","phase","epoch","sourceTranscript","projectID","reason",
    "ordinaryExit","ordinaryHandoff","rearmed"]);
  if(("ordinaryExit" in t || "ordinaryHandoff" in t) &&
     (t.ordinaryExit!==true || !handoffHash(t.ordinaryHandoff)))return false;
  if("rearmed" in t && t.rearmed!==true)return false;
  if(Object.keys(t).some(k=>!fields.has(k)) || t.fresh!==true || t.archive!==false ||
     t.agent!=="codex" || t.prompt!=="Войди в смену." || !idOK(t.sourceID) ||
     !handoffHash(t.permissionsFingerprint) ||
     ("knowledgeTransfer" in t ? !handoffHash(t.knowledgeTransfer) : t.ordinaryExit!==true) ||
     !idOK(t.model?.id) || !idOK(t.model?.providerID) || !idOK(t.effort) ||
     typeof t.epoch!=="string" || !/^\d+$/.test(t.epoch) || !validMillis(Number(t.epoch)) || Number(t.epoch)>t.exitAt ||
     typeof t.sourceTranscript!=="string" || !t.sourceTranscript.endsWith("-"+t.sourceID+".jsonl") ||
     ("projectID" in t && !idOK(t.projectID)))return false;
  const proof=tickets.find(x=>x.r===t);
  if(!proof || !(proof.modified>=t.exitAt && proof.modified<created))return false;
  const attempt=hashEvent("codex-desktop-create:"+t.key);
  const reservation=hashEvent(JSON.stringify(["source",client,t.cwd,t.sourceID]));
  return !tickets.some(({r,name})=>{
    if(r===t)return false;
    if(name==="perehod-"+attempt+".json" || r.key===t.key)return true;
    if(r.sourceID===t.sourceID && !r.action && ["unknown","failed","created","prompted"].includes(r.phase))return true;
    if(name!=="perehod-"+reservation+".json" &&
       !(r.sourceID===t.sourceID && !r.action && (r.phase==="creating" || r.phase==="source-reserved")))return false;
    // A real subsequent delivery belongs to its own record. The normal
    // recipient walk still verifies its identity and the complete chain.
    return !tickets.some(({r:next})=>next.sourceID===t.sourceID && next.key===r.key &&
      next.mode==="context" && next.exitAt>=created && delivered(next,client) &&
      (r.phase==="source-reserved" || (r.phase==="creating" && idOK(r.callID) && r.callID===next.callID)));
  });
}

function recipient(root,pkg,client,created){
  let key="",ordinary=false;
  const endpoint=session=>({session,key,transferred:!!key,ordinary});
  const dir=join(root,".protokol","sostoyanie");
  if(!existsSync(dir))return endpoint(pkg.owner);
  if(relative(realpathSync.native(dir),dir))return null;
  const rows=[],tickets=[];
  for(const name of readdirSync(dir)){
    if(!/^perehod-[0-9a-f]{64}\.json$/.test(name))continue;
    const path=join(dir,name),st=lstatSync(path);
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16384)return null;
    const r=JSON.parse(readFileSync(path,"utf8"));
    tickets.push({r,name,modified:st.mtimeMs});
    if(!r.action||r.mode!=="context")continue;
    if(r.key!==name.slice(8,-5)||r.cwd!==root||!Number.isSafeInteger(r.exitAt))return null;
    rows.push(r);
  }
  let source=pkg.owner,after=0;
  const visited=new Set();
  while(!visited.has(source)){
    visited.add(source);
    const candidates=rows.filter(r=>r.sourceID===source&&r.exitAt>after &&
      !retiredBeforePackage(r,tickets,created,client));
    if(!candidates.length)return endpoint(source);
    const sent=candidates.filter(r=>r.phase!=="not-created"||r.action!=="cancelled"||
      r.reason!=="owner-withdrawn-undispatched-after-compact"||r.client!=="codex"||client!=="codex"||
      ["successorID","callID","createdAtVerified","enteredAt"].some(k=>k in r)||
      tickets.some(x=>x.r!==r&&(x.r.key===r.key||x.name==="perehod-"+hashEvent("codex-desktop-create:"+r.key)+".json"||
        x.r.sourceID===r.sourceID&&!x.r.action&&["creating","unknown","failed","created","prompted"].includes(x.r.phase)))||
      !Number.isSafeInteger(r.cancelledAt)||r.cancelledAt<=r.exitAt||!/^[a-f0-9]{64}$/.test(r.ownerRequestDigest??""));
    if(!sent.length)return endpoint(source);
    if(sent.length!==1)return null;
    const t=sent[0];
    if(candidates.some(x=>x!==t&&x.cancelledAt>=t.exitAt))return null;
    if(!delivered(t,client)||!validMillis(created)||t.exitAt<created||
       rows.filter(x=>x.successorID===t.successorID).length!==1)return null;
    key=hashEvent(JSON.stringify([key,t]));
    ordinary=t.ordinaryExit===true;
    source=t.successorID;after=t.enteredAt;
  }
  return null;
}
function operationDigest(input,client,role){
  function canonical(v,depth=0){
    if(depth>64)throw Error("operation nesting");
    if(v===null||typeof v==="boolean")return JSON.stringify(v);
    if(typeof v==="string"){
      if(/[\uD800-\uDFFF]/u.test(v))throw Error("invalid unicode");
      return JSON.stringify(v);
    }
    if(typeof v==="number"&&Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v)))
      return JSON.stringify(v);
    if(typeof v!=="object"||Object.getOwnPropertySymbols(v).length)throw Error("non-JSON operation");
    const keys=Object.keys(v);
    if(Array.isArray(v)){
      if(keys.length!==v.length||keys.some((k,i)=>k!==String(i)))throw Error("sparse operation");
      return "["+v.map(x=>canonical(x,depth+1)).join(",")+"]";
    }
    const p=Object.getPrototypeOf(v);
    if(p!==Object.prototype&&p!==null)throw Error("non-JSON object");
    return "{"+keys.sort().map(k=>canonical(k,depth+1)+":"+canonical(v[k],depth+1)).join(",")+"}";
  }
  return hashEvent(canonical({schema:"review-operation-v1",client,role,
    tool:actionName(input),args:input.tool_input??{},
    native:client==="opencode"?input.reviewOperation??null:null}));
}
// A legacy request without content proof cannot authorize any payload.
// Keep the original request/grant/call tables and all historical debits.
// R-218: the line's branch package is the review unit. The release gate
// verifies actual reports, tests and the reviewed revision separately.
import { веткаПроекта, источникПакета } from "./paket.mjs";

// Store only a digest. Presentation, transport labels and a new commit
// are not new risk evidence. Keep negations, targets and failure modes.
function reviewIdentity(text){
  // Protect path and identifier structure before normalising surrounding prose.
  // Keep the relative order and case of targets. Equivalent slash styles use one key.
  const textWithTargets=text.normalize("NFKC").replace(/\p{Cf}/gu,"").replace(/\\/g,"/")
    .replace(/!+(?=[\p{L}\p{N}_$(])|¬/gu,m=>" logicalnot ".repeat(m.length))
    .replace(/(?:[A-Za-z]:\/|(?:\.\.?\/)+|\/+)?[\p{L}\p{N}]+(?:[./_:@-]+[\p{L}\p{N}]+)+|(?:[A-Za-z]:\/|(?:\.\.?\/)+|\/+)[\p{L}\p{N}]+/gu,
      token=>/^[0-9]+(?:\.[0-9]+)+$/.test(token)||/^sha-(?:1|256)$/i.test(token)?token:" target"+hashEvent(token)+" ");
  const words=textWithTargets.toLowerCase().replace(/ё/gu,"е")
    .replace(/<[-=]+>|↔|⇔/gu," bidirectional ")
    .replace(/[-=]+>|→|⇒/gu," rightarrow ").replace(/<-+|<={2,}|←|⇐/gu," leftarrow ")
    .replace(/\bafter\s+(?:the\s+)?(?:correction|fix|amendment|update)\b/gu," ")
    .replace(/после\s+(?:исправления|исправлений|правки|правок|обновления)(?!\p{L})/gu," ")
    .replace(/\p{Cf}/gu,"")
    // Keep bare numbers, including long timeouts and integer boundaries.
    .replace(/(?<![\p{L}\p{N}])(?:commit|sha(?:-?1|-?256)?|коммит)\s*[:=#]?\s*[a-f0-9]{7,64}(?![\p{L}\p{N}])/gu," ")
    .replace(/(?<![\p{L}\p{N}])(?=[a-f0-9]*[a-f])(?=[a-f0-9]*[0-9])[a-f0-9]{7,64}(?![\p{L}\p{N}])/gu," ")
    .replace(/[−﹣－]/gu,"-")
    .replace(/(?<![\p{L}\p{N}])-(?=[0-9])/gu," minus ")
    .replace(/(?<=\d)[.,](?=\d)/gu," decimal ")
    .replace(/<=|≤/gu," lte ").replace(/>=|≥/gu," gte ")
    .replace(/!==/gu," strictneq ").replace(/===/gu," stricteq ")
    .replace(/==/gu," eq ").replace(/!=|≠/gu," neq ").replace(/</gu," lt ").replace(/>/gu," gt ")
    .replace(/&&|∧/gu," logicaland ").replace(/\|\||∨/gu," logicalor ")
    .match(/[\p{L}\p{N}]+/gu)??[];
  const noise=/^(?:the|a|an|in|of|to|on|for|and|please|review|verify|check|again|risk|risks|specific|additional|extra|new|challenge|blind|version|commit|риск(?:а|и|ов)?|дополнительн(?:ая|ый|ую|о)|повторн(?:ая|ый|ую|о)|нов(?:ая|ый|ую)|проверь(?:те)?|провер(?:ка|ку|ить)|пожалуйста|еще|раз|версия|коммит|на|при|из|и|с|по|для|в|после|обновленн(?:ый|ой)|v\d+)$/u;
  const ordered=words.filter(w=>!noise.test(w));
  const rolesInPhrase=/^(?:from|to|into|из|в|от|к|с|на|для|до)$/u;
  const directional=words.some(w=>rolesInPhrase.test(w));
  const meaning=words.filter(w=>!noise.test(w)||rolesInPhrase.test(w)||(directional&&w==="a"));
  const terms=meaning.filter((word,i)=>word!==meaning[i-1]);
  const intent=terms.filter(w=>!/^(?:повторить|повторно|перепроверь(?:те)?|перепроверить|заново|recheck|repeat|again)$/u.test(w));
  const subject=intent.filter(w=>!/^(?:whole|complete|entire|full|package|second|весь|пакет)$/u.test(w));
  // v3 stored an unordered set. Compare historic charges without writing them again.
  const prior="v3:"+hashEvent(JSON.stringify([...new Set(ordered)].sort()));
  return {logical:"v4:"+hashEvent(JSON.stringify(intent)),prior,terms:subject.length};
}

// An internal review can refer to a linked checkout. Text only selects an
// already registered worktree, never a release right or a project identity.
function localReviewScope(root,line,input){
  const primary=reviewScope(root,line);
  if(!existsSync(join(root,".git")))return primary;
  const a=input.tool_input??{};
  const text=[input.cwd===root?"":input.cwd,a.message,a.prompt,a.description].filter(v=>typeof v==="string").join("\n").replace(/\\/g,"/");
  if(!text.includes(root.replace(/\\/g,"/")+"/")&&!/[a-f0-9]{40}/i.test(text)&&
     !/(?:[A-Za-z]:|^|\s)\/[^\s]+\/[^\s]+/m.test(text))return primary;
  const list=execFileSync("git",["--no-replace-objects","-C",root,"worktree","list","--porcelain","-z"],
    {encoding:"utf8",timeout:4000,windowsHide:true,stdio:["ignore","pipe","ignore"]});
  const candidates=[];
  for(const record of list.split("\0\0")){
    const [where,head,...rest]=record.split("\0");
    if(!where.startsWith("worktree ")||!/^HEAD [a-f0-9]{40}$/.test(head)||rest.some(v=>v.startsWith("prunable")))continue;
    const path=where.slice(9),version=head.slice(5);
    const pos=text.indexOf(path);
    const named=pos>=0&&(!text[pos+path.length]||/[\s/'"\x60),.;\]}]/.test(text[pos+path.length]));
    const pinned=text.includes(version);
    if((named||pinned)&&existsSync(path))candidates.push({path,version,named,pinned});
  }
  const exact=candidates.filter(c=>c.named&&relative(root,c.path)!=="");
  const targets=exact.length?exact:candidates.filter(c=>c.pinned);
  if(!targets.length||new Set(targets.map(c=>c.version)).size!==1)return primary;
  const target=targets[0];
  if(target.version===primary.version||!relative(root,target.path))return primary;
  const path=realpathSync.native(target.path);
  if(relative(path,target.path)||snapshot(path)!==target.version)throw Error("worktree changed");
  const scope=reviewScope(path,line);
  if(scope.version!==target.version)throw Error("version changed");
  // Two linked views of the same commit are one review, even on different branches.
  if(scope.opened==null)scope.id=hashEvent(JSON.stringify([line,"linked",scope.version]));
  return scope;
}

function reviewScope(root,line) {
  const branch=веткаПроекта(root);
  const {native,package:pkg}=branch?источникПакета(root,branch):{native:false,package:null};
  const version=snapshot(root);
  const opened=Number.isSafeInteger(pkg?.когда) ? pkg.когда : null;
  const id=hashEvent(JSON.stringify([line,branch,opened??version]));
  return {id,version,opened,native:!!native,branch,initial:pkg?.предшественник,closed:pkg?.открыт===false,finished:Boolean(pkg?.итог||pkg?.неНужна)};
}

// Link pre-upgrade HEAD-based debits without rewriting any call or result.
function previousScopes(db,line,scope){
  if(scope.opened==null)return [scope.id];
  const old=db.prepare("SELECT DISTINCT scope,version FROM package_reviews WHERE line=? AND (created>=? OR version=?)").all(line,scope.opened,scope.initial??"");
  return [scope.id,...old.filter(r=>r.scope!==scope.id&&r.scope===hashEvent(JSON.stringify([line,scope.branch,r.version]))).map(r=>r.scope)];
}

function prepareAudit(db) {
  db.exec("CREATE TABLE IF NOT EXISTS reviewer_targets(owner TEXT,target TEXT,PRIMARY KEY(owner,target))");
  db.exec("CREATE TABLE IF NOT EXISTS review_merge_calls(line TEXT,call TEXT,digest TEXT NOT NULL,PRIMARY KEY(line,call))");
  db.exec("CREATE TABLE IF NOT EXISTS review_operations(line TEXT,scope TEXT,role TEXT,logical TEXT,dispatch TEXT,PRIMARY KEY(line,scope,role,logical))");
  db.exec("CREATE TABLE IF NOT EXISTS review_merges(line TEXT,call TEXT,session TEXT,scope TEXT,completed INTEGER,PRIMARY KEY(line,call))");
  db.exec("CREATE TABLE IF NOT EXISTS package_reviews("+
    "line TEXT NOT NULL, scope TEXT NOT NULL, dispatch TEXT NOT NULL, owner TEXT NOT NULL,"+
    "client TEXT NOT NULL, role TEXT NOT NULL, version TEXT NOT NULL, digest TEXT NOT NULL,"+
    "created INTEGER NOT NULL, phase TEXT NOT NULL, PRIMARY KEY(line,dispatch),"+
    "UNIQUE(line,scope,role,digest))");
}
function declaredRole(input){
  const found=new Set([reviewRole(input.tool_input??{}),input.review_role,input.metadata?.review_role,
    input.tool_input?.review_role,input.tool_input?.metadata?.review_role].filter(x=>x!=null&&x!==""));
  if(!found.size)return null;
  const [role]=found;
  return found.size===1&&roles.includes(role)?role:"conflict";
}
function ordinaryFollowup(input){
  const p=input.tool_input??{},target=p.target;
  if(typeof target!=="string"||!target.trim()||declaredRole(input)||nested(input)||
     !idOK(input.tool_use_id)||!idOK(input.session_id)||replayedReview(input)||
     [input,input.metadata,p,p.metadata].some(x=>x&&(x.cancelled||x.canceled||x.interrupted||x.is_replay||x.continue===false)))return false;
  const name=target.split("/").at(-1);
  if(reviewRole({task_name:name}))return false;
  if(!existsSync(join(homedir(),".config","protokol-smeny","review-budget.sqlite")))return true;
  return transaction(db=>{
    prepareAudit(db);
    return !db.prepare("SELECT 1 FROM reviewer_targets WHERE owner=? AND target IN (?,?)")
      .get(input.session_id,hashEvent(target),hashEvent(name));
  });
}
function replayedReview(input){
  if(input.hook_event_name!=="PreToolUse"||!idOK(input.tool_use_id))return false;
  try{
    if(!existsSync(join(homedir(),".config","protokol-smeny","review-budget.sqlite")))return false;
    return transaction(db=>{
      prepareAudit(db);
      return !!db.prepare("SELECT 1 FROM package_reviews WHERE dispatch=? AND owner=?").get(input.tool_use_id,input.session_id??"");
    });
  }catch{return !!input.is_replay;}
}
function reviewRole(params) {
  const label=[params.task_name,params.name,params.subagent_type,params.description].filter(Boolean).join(" ");
  const a=/challenge|опроверг/iu.test(label), b=/blind|слеп/iu.test(label);
  return a && b ? "conflict" : a ? "challenge" : b ? "blind" : null;
}
// A new local review cannot inherit the original reviewer's release authority.
function freshLocalReview(root,session){
  if(!idOK(session))return false;
  const dir=join(root,".protokol","sostoyanie");
  try{
    const read=(name,ext="json")=>{
      const path=join(dir,name+"-"+session+"."+ext),st=lstatSync(path);
      if(!st.isFile()||st.nlink!==1||st.isSymbolicLink()||relative(realpathSync.native(path),path))throw Error("receipt");
      return readFileSync(path,"utf8");
    };
    const receipt=JSON.parse(read("sdano")), entry=receipt.вход;
    const epoch=JSON.parse(read("epoch-vhoda")).эпоха;
    return !!epoch&&entry?.id===session&&entry.cwd===root&&entry.epoch===epoch&&
      receipt.эпоха===epoch&&receipt.вопросов>0&&entry.sha256===hashEvent(read("vhod","txt"));
  }catch{return false;}
}
function submitReview(db,input,line,root,client,scope,role) {
  prepareAudit(db);
  const {tool_use_id:call,session_id:session}=input;
  if(!matchesGeneration(input,scope.id,line)||input.assignment_id!=null&&input.assignment_id!==scope.id)return deny(failed);
  if([input,input.metadata,input.tool_input].some(x=>x&&(
      x.version!=null&&x.version!==scope.version||x.target_line!=null&&x.target_line!==line||
      x.review_role!=null&&x.review_role!==role||x.assignment_id!=null&&x.assignment_id!==scope.id)))return deny(failed);
  const seen=previousScopes(db,line,scope);
  const marks=seen.map(()=>"?").join(",");
  if(db.prepare("SELECT 1 FROM review_merges WHERE line=? AND scope IN ("+marks+") AND completed IS NOT NULL").get(line,...seen))
    return deny("Пакет уже влит. Сверь новую работу линии.");
  if(scope.closed)return deny("Пакет закрыт.");
  const params=input.tool_input;
  const text=[params.message,params.prompt,params.description].find(x=>typeof x==="string"&&x.trim())??"";
  // Risk determines release evidence. Internal roles are independent of that level.
  const {logical,prior,terms}=reviewIdentity(text);
  if(!text.trim())return deny("Пустое поручение.");
  if(db.prepare("SELECT 1 FROM calls WHERE line=? AND id=?").get(line,call))
    return deny("Ранее учтённый вызов.");
  const first=db.prepare("SELECT owner,created,client FROM package_reviews WHERE line=? AND scope IN ("+marks+") ORDER BY rowid LIMIT 1").get(line,...seen);
  if(first){
    // A follow-up must identify a distinct risk, not merely change the call ID.
    const target=recipient(root,first,first.client,first.created);
    const local=target && !target.transferred && target.session===first.owner &&
      target.session!==session && first.client===client && freshLocalReview(root,session);
    if(!target||!local&&target.session!==session||first.client!==client)return deny("Сверь получателя пакета и принятую передачу.");
  }
  const digest=operationDigest(input,client,role);
  // A cosmetic role name or a fresh transport ID cannot create a new operation.
  // The full digest, including all arguments, still binds the delivery result.
  // Earlier versions stored a digest alone. Only an exact match to the
  // original text can safely supply a missing canonical identity. Do not
  // discard a historical debit just because a new spelling hashes differently.
  const legacy=hashEvent(text.normalize("NFC").trim());
  const past=db.prepare("SELECT p.owner,p.dispatch,o.logical FROM package_reviews p LEFT JOIN review_operations o "+
    "ON o.line=p.line AND o.scope=p.scope AND o.role=p.role AND o.dispatch=p.dispatch "+
    "WHERE p.line=? AND p.scope IN ("+marks+") AND p.role=?").all(line,...seen,role);
  if(past.length){
    if(!terms)return deny("Повтор без самостоятельного вопроса.");
    db.exec("CREATE TABLE IF NOT EXISTS review_canonical(line TEXT,dispatch TEXT,logical TEXT,PRIMARY KEY(line,dispatch))");
    for(const row of past){
      if(row.logical===legacy){
        db.prepare("INSERT OR IGNORE INTO review_canonical VALUES(?,?,?)").run(line,row.dispatch,logical);
        return deny("Повтор той же ревизии удержан.");
      }
      const known=/^v[34]:/.test(row.logical??"") ? row.logical :
        db.prepare("SELECT logical FROM review_canonical WHERE line=? AND dispatch=?").get(line,row.dispatch)?.logical;
      // Older raw hashes cannot describe a different session's new question.
      // Keep the original debit. Exact digests and repeat IDs still match above.
      if(!known && row.owner!==session && /^[a-f0-9]{64}$/.test(row.logical??"") &&
          freshLocalReview(root,session))continue;
      if(!known)return deny("Не удалось отличить новый риск от прежнего. Сверь исходное обоснование этой роли.");
      if(known===logical || known===prior)return deny("Повтор той же ревизии удержан.");
    }
  }
  const count=db.prepare("INSERT OR IGNORE INTO package_reviews VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run(line,scope.id,call,session,client,role,scope.version,digest,Date.now(),"unknown").changes;
  if(count!==1)return deny("Повтор той же ревизии удержан. Сверь исход первого вызова.");
  db.prepare("INSERT INTO review_operations VALUES(?,?,?,?,?)").run(line,scope.id,role,logical,call);
  // The host can address a worker by its task name even before its UUID is known.
  for(const name of [input.tool_input?.task_name,input.tool_input?.name]){
    if(typeof name==="string"&&name.trim())
      db.prepare("INSERT OR IGNORE INTO reviewer_targets VALUES(?,?)").run(session,hashEvent(name.split("/").at(-1)));
  }
  return null;
}

export function reviewEvent(input,line,root,adapter) {
  const kind=actionName(input), event=input.hook_event_name;
  const launch=create.has(kind)||resume.has(kind)||bulk.has(kind);
  if(!launch)return null;
  const params=input.tool_input??{};
  const role=declaredRole(input);
  const client=adapter??"codex";
  if(event==="PostToolUse"){
    const r=input.tool_response;
    const failedResult=x=>x&&(x.error||x.isError||x.is_error||x.interrupted||x.cancelled||x.canceled||
      x.aborted||x.killed||x.signal||x.pending||x.running||x.timed_out||x.timedOut||x.background||
      x.success===false||x.completed===false||x.ok===false||
      [x.exit_code,x.exitCode,x.returncode,x.code].some(v=>v!=null&&v!==0)||
      [x.status,x.state].some(v=>v!=null&&!/^(ok|success|succeeded|completed)$/iu.test(String(v))));
    if(nested(input)||!idOK(input.tool_use_id)||!idOK(input.session_id)||!role||
       !r||!idOK(r.agent_id)||[input,input.metadata,r,r.metadata].some(failedResult))return null;
    try{transaction(db=>{
      prepareAudit(db);
      const row=db.prepare("SELECT * FROM package_reviews WHERE line=? AND dispatch=?").get(line,input.tool_use_id);
      if(!row||row.owner!==input.session_id||row.client!==client||row.role!==role||
         row.digest!==operationDigest(input,client,role)||!matchesGeneration(input,row.scope,line))return;
      if(!matchesGeneration(r,row.scope,line))return;
      for(const x of [input,input.metadata,params,params.metadata,r,r.metadata].filter(Boolean)){
        if(x.dispatch_id!=null&&x.dispatch_id!==row.dispatch||x.assignment_id!=null&&x.assignment_id!==row.scope||
           x.review_role!=null&&x.review_role!==role||x.target_line!=null&&x.target_line!==line||
           x.version!=null&&x.version!==row.version)return;
      }
      const changed=db.prepare("UPDATE package_reviews SET phase='sent' WHERE line=? AND dispatch=? AND phase='unknown'")
        .run(line,input.tool_use_id).changes;
      if(changed)db.prepare("INSERT OR IGNORE INTO reviewer_targets VALUES(?,?)").run(row.owner,hashEvent(r.agent_id));
    });}catch{/* Uncertain delivery stays recorded. */}
    return null;
  }
  if(event!=="PreToolUse")return null;
  const cancelled=x=>x&&(x.cancelled||x.canceled||x.interrupted||x.is_replay||x.continue===false);
  if([input,input.metadata,params,params.metadata].some(cancelled)||
     bulk.has(kind)||nested(input)||resume.has(kind)||role==="conflict"||
     !idOK(input.tool_use_id)||!idOK(input.session_id)||!line||!root)return deny(failed);
  if(!role)return deny("Выбери независимую роль challenge или blind для готового пакета.");
  try {
    const scope=localReviewScope(root,line,input);
    if(adapter&&!["codex","opencode","claude"].includes(adapter))return deny(failed);
    const currentScope=localReviewScope(root,line,input);
    if(currentScope.id!==scope.id||currentScope.version!==scope.version||currentScope.closed||currentScope.finished!==scope.finished)return deny(failed);
    return transaction(db=>submitReview(db,input,line,root,client,currentScope,role));
  }catch{return deny(failed);}
}

// Mark completion only on a matching successful result of an already
// authorised merge. A failed push, a renamed branch or package close is not
// evidence of a finished task.
export function expectMerge(input,line,checkedSource){
  if(!idOK(input.tool_use_id)||!idOK(input.session_id)||nested(input))return;
  const root=reviewRoot(input.cwd);
  if(!root||lineId(root)!==line)return;
  const scope=reviewScope(root,line);
  const command=input.tool_input?.command??input.tool_input?.cmd??"";
  // A merge executed for another checkout cannot close this checkout's package.
  if(!command.includes(scope.version)||scope.version==="unversioned")return;
  transaction(db=>{
    prepareAudit(db);
    const aliases=previousScopes(db,line,scope);
    const marks=aliases.map(()=>"?").join(",");
    const first=db.prepare("SELECT owner,created,client FROM package_reviews WHERE line=? AND scope IN ("+marks+") ORDER BY rowid LIMIT 1")
      .get(line,...aliases);
    if(!first||recipient(root,first,first.client,first.created)?.session!==input.session_id)return;
    if(!db.prepare("SELECT 1 FROM package_reviews WHERE line=? AND scope IN ("+marks+") AND version IN (?,?)")
        .get(line,...aliases,scope.version,checkedSource??scope.version))return;
    if(input.cancelled||input.canceled||input.interrupted||!matchesGeneration(input,scope.id,line))return;
    const added=db.prepare("INSERT OR IGNORE INTO review_merges VALUES(?,?,?,?,NULL)")
      .run(line,input.tool_use_id,input.session_id,scope.id);
    if(added.changes===1)db.prepare("INSERT INTO review_merge_calls VALUES(?,?,?)")
      .run(line,input.tool_use_id,operationDigest(input,"merge","receipt"));
  });
}

function finishMerge(input,line){
  if(!idOK(input.tool_use_id)||!idOK(input.session_id)||nested(input))return;
  const r=input.tool_response;
  transaction(db=>{
    prepareAudit(db);
    const match=db.prepare("SELECT scope FROM review_merges WHERE line=? AND call=? AND session=? AND completed IS NULL")
      .get(line,input.tool_use_id,input.session_id);
    if(!match||!r||!matchesGeneration(input,match.scope,line))return;
    const start=db.prepare("SELECT digest FROM review_merge_calls WHERE line=? AND call=?").get(line,input.tool_use_id);
    if(!start||start.digest!==operationDigest(input,"merge","receipt"))return;
    const pending=m=>m && (m.error||m.isError||m.is_error||m.interrupted||m.cancelled||m.canceled||
      m.timed_out||m.timedOut||m.killed||m.aborted||m.signal||m.running||m.pending||m.background||
      m.run_in_background||m.ok===false||m.success===false||m.completed===false);
    const badStatus=m=>pending(m)||[m.state,m.status].some(s=>s!=null&&
      !/^(?:ok|success|succeeded|completed|finished|done|exited|passed)$/i.test(String(s)));
    const exitCodes=rows=>rows.flatMap(m=>Object.entries(m)
      .filter(([k])=>/^(?:exit|code|exit_?code|return_?code|exit_?status)$/i.test(k)).map(([,v])=>v));
    // A native success header is subordinate to cancellation of the tool event.
    const outer=[input,input.metadata].filter(Boolean);
    if(pending(input.tool_input)||outer.some(badStatus)||exitCodes(outer).some(code=>code!==0))return;
    if(typeof r==="string"){
      // Only a native envelope, never a line in stdout or a nested log.
      if(!/^Exit code: 0\r?\nWall time: [^\r\n]+\r?\nOutput:\r?\n/.test(r))return;
    }else{
      const rows=[r,r.metadata].filter(Boolean);
      if(rows.some(m=>badStatus(m)||m.session_id!=null||m.sessionId!=null))return;
      const codes=exitCodes(rows);
      if(!codes.length||codes.some(code=>code!==0))return;
    }
    db.prepare("UPDATE review_merges SET completed=? WHERE line=? AND call=? AND session=?").run(Date.now(),line,input.tool_use_id,input.session_id);
  });
}

export function reviewStatus(line){
  return transaction(db=>{
    const pkg=current(db,line);
    const state=pkg?db.prepare("SELECT previous,created FROM task_history WHERE line=? AND id=?").get(line,pkg.id):null;
    const last=pkg?db.prepare("SELECT kind FROM task_log WHERE line=? AND package=? ORDER BY rowid DESC LIMIT 1").get(line,pkg.id):null;
    prepareAudit(db);
    const runs=db.prepare("SELECT role,version,created,phase FROM package_reviews WHERE line=? ORDER BY rowid").all(line);
    const roles=pkg?db.prepare("SELECT role,extra,created FROM calls WHERE package=? ORDER BY rowid").all(pkg.id):[];
    return {reviews:runs,package:pkg?.id??null,session:pkg?.owner??null,previous:state?.previous||null,pending:pkg?.version==="pending"&&!pkg.closed,boundary:last?.kind??null,risk:pkg?.risk,closed:Boolean(pkg?.closed),roles,
      total:db.prepare("SELECT COUNT(*) AS n FROM calls WHERE line=?").get(line).n};
  });
}

// Keep the hook synchronous. Unrelated tools perform no Git or SQLite I/O.
// Read-only connector responses bind a native pull request to its actual
// destination. Do not treat prose or a command result as a GitHub response.
export function observeGithubPull(input){
 if(input.hook_event_name!=="PostToolUse"||!/^mcp__codex_apps__github__?fetch_pr$/.test(input.tool_name??"")||
    !idOK(input.session_id)||nested(input))return;
 const t=input.tool_input??{},r=input.tool_response;
 const repo=t.repo_full_name??t.repository_full_name,n=t.pr_number;
 if(typeof repo!=="string"||!/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repo)||!Number.isSafeInteger(n)||n<1)return;
 const p=(r?.structuredContent??r?.structured_content)?.pull_request;
 const valid=p&&p.number===n&&p.url==="https://github.com/"+repo+"/pull/"+n&&
   p.state==="open"&&p.merged===false&&p.draft===false&&typeof p.base==="string"&&
   /^[a-f0-9]{40}$/.test(p.head_sha)&&/^[a-f0-9]{40}$/.test(p.base_sha)&&
   ![input,input.metadata,r,r.metadata].some(x=>x&&(x.error||x.isError||x.is_error||x.cancelled||x.canceled||x.interrupted||x.is_replay));
 try{transaction(db=>{
  db.exec("CREATE TABLE IF NOT EXISTS github_pull_seen(owner TEXT,repo TEXT,pr INTEGER,head TEXT,branch TEXT,base TEXT,seen INTEGER,PRIMARY KEY(owner,repo,pr))");
  db.prepare("DELETE FROM github_pull_seen WHERE owner=? AND repo=? AND pr=?").run(input.session_id,repo,n);
  if(valid)db.prepare("INSERT INTO github_pull_seen VALUES(?,?,?,?,?,?,?)")
    .run(input.session_id,repo,n,p.head_sha,p.base,p.base_sha,Date.now());
 });}catch{/* No observation is a reason to use the live API. */}
}
export function lastGithubPull(owner,repo,n){
 try{return transaction(db=>{
   const row=db.prepare("SELECT head,branch,base,seen FROM github_pull_seen WHERE owner=? AND repo=? AND pr=?").get(owner,repo,n);
   if(row&&Date.now()>=row.seen&&Date.now()-row.seen<60000)return row;
 });}catch{return undefined;}
}

export function budgetHook(input,adapter,notice) {
  observeGithubPull(input);
  if(protectsRegistry(input))return deny("Реестр пакетов изменяют только штатные команды открытия, итога и закрытия.");
  const kind=actionName(input);
  const event=input.hook_event_name;
  if(create.has(kind)&&!declaredRole(input))return replayedReview(input)?deny(failed):null;
  const launch=event==="PreToolUse" && (create.has(kind)||resume.has(kind)||bulk.has(kind));
  const completed=event==="PostToolUse" && (create.has(kind)||resume.has(kind));
  const merge=event==="PostToolUse" && /\bmerge\b/.test(input.tool_input?.command??input.tool_input?.cmd??"");
  if(!launch&&!completed&&!merge)return null;
  try {
    if(launch&&kind==="followuptask"&&ordinaryFollowup(input))return null;
    const root=reviewRoot(input.cwd);
    if(!root)return launch && (!input.cwd||!existsSync(input.cwd)) ? deny(failed) : null;
    if(merge)finishMerge(input,lineId(root));
    return reviewEvent(input,lineId(root),root,adapter,notice);
  }catch{return launch?deny(failed):null;}
}

export function dispatchReview(input,dispatch){
  const kind=actionName(input);
  if(input.hook_event_name!=="PreToolUse" || !create.has(kind) && !resume.has(kind))return deny(failed);
  try{
    if(!reviewRoot(input.cwd))return deny(failed);
  }catch{return deny(failed);}
  const blocked=budgetHook(input);
  if(blocked)return blocked;
  return dispatch();
}

// The native registry is lifecycle state, not an ordinary project document.
// This hook is shared by Codex, Claude and OpenCode, including project adapters.
import {путиИнструмента as registryPaths,судить as classifyWrite} from "./zamok.mjs";
import {resolve as registryPath} from "node:path";
function protectsRegistry(input){
  if(input?.hook_event_name!=="PreToolUse"||!input.cwd)return false;
  const args=input.tool_input??{};
  const tool=String(input.tool_name??"").toLowerCase();
  const nativePath=value=>{
    const clean=String(value).replace(/\\/g,"/").replace(/::\$[a-z_]+/ig,"");
    return /(?:^|\/)\.claude\/pakety\.json(?:$|[:/])/i.test(clean);
  };
  const working=registryPath(input.cwd,args.workdir??args.cwd??".");
  const matches=file=>{
    const full=registryPath(working,file);
    if(nativePath(full))return true;
    try{return nativePath(realpathSync.native(full))}catch{return false}
  };
  if(/^apply_patch$/.test(tool)){
    const patch=typeof args==="string"?args:String(args.input??args.patch??"");
    for(const row of patch.split(/\r?\n/)){
      const target=/^\*\*\* (?:Update File|Delete File|Add File|Move to): (.+)$/.exec(row);
      if(target&&matches(target[1].trim()))return true;
    }
  }
  const command=args.command??args.cmd;
  if(typeof command==="string"&&/^(?:powershell|bash|exec_command|shell_command|shell)$/.test(tool)){
    if(!/pakety\.json/i.test(command))return false;
    const text=command.replace(/\\/g,"/").replace(/\/\.\//g,"/");
    if(!/\.claude\/+pakety\.json/i.test(text) &&
       !(/(?:^|[/'"\s])\.claude(?:[/'"\s;]|$)/i.test(text)||/[/\\]\.claude$/i.test(working)))return false;
    return Boolean(classifyWrite({...input,tool_name:tool==="powershell"?"PowerShell":"Bash",tool_input:{command}},working,{код:["."]}));
  }
  if(!/^(?:write|edit|multiedit|notebookedit|update|apply_patch)$|(?:write|edit|move|rename|delete|patch|replace|create|append|remove|update).*file|file.*(?:write|edit|patch|move|delete)/i.test(tool))return false;
  return registryPaths(args).some(matches);
}
