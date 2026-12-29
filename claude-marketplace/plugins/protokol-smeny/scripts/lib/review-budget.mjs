// One account per registered line. Only the trusted host supplies the line key.
// Package, role and original version survive handoff, compaction and restarts.
import {createRequire} from "node:module";
import {createHash,randomBytes} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readdirSync,readFileSync,existsSync,lstatSync,mkdirSync,realpathSync} from "node:fs";
import {homedir} from "node:os";
import {join,relative,dirname,sep as separator} from "node:path";
import {найтиНастройки} from "./nastroyki.mjs";
import {настройкиСудьи,правилаИз,уровеньПутей,веткаСудья,путиПакета} from "./urovni.mjs";


const token=()=>randomBytes(12).toString("hex");
const requireModule=createRequire(import.meta.url);
const roles=["challenge","blind"];
const deny=reason=>({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",
  permissionDecisionReason:reason}});
const failed="Бюджет ревизии недоступен. Запуск удержан, обычная работа доступна.";
const defaults={
  красный:["(^|/)(?:scripts|hooks|auth|security|billing|migrations|deploy|[.]github|[.]woodpecker|[.]protokol|[.]codex|[.]claude|[.]opencode)(/|$)",
    "(^|/)(?:AGENTS|CLAUDE)[.]md$","(?:^|/)(?:package(?:-lock)?[.]json|[.]env.*|Dockerfile)$"],
  жёлтый:["^(src|apps|packages|tests)/.*[.](?:js|jsx|mjs|ts|tsx|py|css)$"],
  зелёный:["^(?:docs|notes)/[^/]+[.]md$","^README[.]md$"]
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
    const files=путиПакета(root,branch,deadline);
    if(!files)return 2;
    if(commit){
      if(!/^[a-f0-9]{40}$/.test(commit))return 2;
      const diff=execFileSync("git",["--no-replace-objects","-C",root,"diff","--no-renames","-z","--name-status",branch+"..."+commit,"--"],
        {windowsHide:true,encoding:"utf8",timeout:3500,stdio:["ignore","pipe","ignore"]}).split("\0");
      if(diff.length===1)return 2;
      for(let i=0;i+1<diff.length;i+=2)files.push({путь:diff[i+1],удалён:diff[i]==="D"});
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
    migrateOwnerEvents(db);
    installLedger(db);
    extraSchema(db);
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

// An owner boundary belongs to the project, not to the current process or Git branch.
// Only a direct prompt may change it. Keep message digests, never prompt contents.
const hashEvent=s=>createHash("sha256").update(s).digest("hex");
const normal=s=>s.normalize("NFKC").replace(/[\u200B-\u200F\uFEFF]/gu,"").trim().replace(/\s+/gu," ").toLowerCase();
// Event identity and task identity are different. The random package ID
// is the generation. Native IDs and aliases are scoped by the trusted line.
function migrateOwnerEvents(db){
  db.exec("CREATE TABLE IF NOT EXISTS owner_clients(line TEXT NOT NULL,package TEXT NOT NULL,client TEXT NOT NULL,PRIMARY KEY(line,package));"+
    "CREATE TABLE IF NOT EXISTS owner_questions(line TEXT PRIMARY KEY,package TEXT NOT NULL,session TEXT NOT NULL,client TEXT NOT NULL,route TEXT NOT NULL,event TEXT NOT NULL,created INTEGER NOT NULL)");
  const legacy=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='task_history'").get()?.sql;
  if(/unique\s*\(\s*line\s*,\s*fingerprint\s*\)/i.test(legacy??"")){
    // The existing BEGIN IMMEDIATE covers the copy, indexes and current event.
    // Keep the original table for inspection. Never rewrite calls or balances.
    db.exec("ALTER TABLE task_history RENAME TO task_history_v1;"+
      "CREATE TABLE task_history(line TEXT NOT NULL,id TEXT PRIMARY KEY,previous TEXT NOT NULL,fingerprint TEXT NOT NULL,event TEXT NOT NULL,tag TEXT NOT NULL,created INTEGER NOT NULL);"+
      "INSERT INTO task_history(line,id,previous,fingerprint,event,tag,created) SELECT line,id,previous,fingerprint,event,tag,created FROM task_history_v1;");
  }
  db.exec("CREATE INDEX IF NOT EXISTS work_tag ON task_history(line,tag);"+
    "CREATE TABLE IF NOT EXISTS work_objects(line TEXT NOT NULL,work TEXT NOT NULL PRIMARY KEY,object TEXT NOT NULL);"+
    "CREATE INDEX IF NOT EXISTS work_object ON work_objects(line,object);"+
    "CREATE TABLE IF NOT EXISTS work_focus(line TEXT NOT NULL,session TEXT NOT NULL,event TEXT NOT NULL,work TEXT NOT NULL,blocked INTEGER NOT NULL,PRIMARY KEY(line,session))");
  db.exec("CREATE INDEX IF NOT EXISTS task_text_lookup ON task_history(line,fingerprint);"+
    "CREATE TABLE IF NOT EXISTS owner_receipts(line TEXT NOT NULL,event TEXT NOT NULL,session TEXT NOT NULL,generation TEXT NOT NULL,target TEXT NOT NULL,digest TEXT NOT NULL,outcome TEXT NOT NULL,successor TEXT,PRIMARY KEY(line,event));"+
    "CREATE TABLE IF NOT EXISTS owner_aliases(line TEXT NOT NULL,alias TEXT NOT NULL,event TEXT NOT NULL,PRIMARY KEY(line,alias));"+
    "CREATE INDEX IF NOT EXISTS owner_digests ON owner_receipts(line,digest)");
}

function scopes(fragment){
  return [...new Set([...normal(fragment).matchAll(/(?:^|[^\p{L}\p{N}_])([a-zа-яё]{1,6})[-‐‑–—]?(\d{1,8})(?=$|[^\p{L}\p{N}_])/giu)].map(m=>m[1]+"-"+m[2]))];
}
const taskTag=s=>{
  const tags=scopes(s);
  return tags.length===1?tags[0]:"";
};
function eventAddress(input){
  const names=["turn_id","prompt_id","message_id","event_id","original_turn_id","original_message_id","source_event_id","original_event_id","source_turn_id","source_message_id"];
  const list=[];
  for(const envelope of [input,input.metadata,input.message].filter(Boolean)){
    if(envelope.session_id!=null&&envelope.session_id!==input.session_id)return null;
    for(const key of names)if(envelope[key]!=null){
      if(!idOK(envelope[key]))return null;
      list.push(envelope[key]);
    }
  }
  if(!list.length)return null;
  return [...new Set(list)];
}
// A caller-supplied generation can narrow the target, never prove a handoff.
function matchesGeneration(input,prior,line){
  for(const e of [input,input.metadata,input.message].filter(Boolean)){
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
function eventClient(input,adapter){
  if(adapter!=null)return adapter;
  // Direct compatibility calls have no authority to assert a cross-client session.
  return input.turn_id!=null?"codex":"unbound";
}
function primaryEvent(input,client){
  const key=client==="codex"?input.turn_id:input.prompt_id;
  return idOK(key)?key:null;
}
// One follow-up, scoped to the current session, generation and transfer.
// This confirmation never carries a new instruction or a new reviewer grant.
const clarification="Уточни только границу поручения. Считает ли владелец текущий результат принятым или продолжает эту же работу? До уточнения сохрани действующий бюджет.";
function confirmsCurrent(text){
  const s=normal(text).replace(/^(?:да|я)[,\s]+/u,"").replace(/[.!]+$/u,"");
  const object="(?:(?:текущую|эту) (?:работу|задачу)|(?:текущий|этот) (?:результат|пакет)|(?:текущее|это) поручение)";
  return new RegExp("^(?:принимаю "+object+"|"+object+" принимаю)$","u").test(s);
}

function recipient(root,pkg,client,created){
  let key="",ordinary=false;
  const endpoint=session=>({session,key,transferred:!!key,ordinary});
  const dir=join(root,".protokol","sostoyanie");
  if(!existsSync(dir))return endpoint(pkg.owner);
  if(relative(realpathSync.native(dir),dir))return null;
  const rows=[];
  for(const name of readdirSync(dir)){
    if(!/^perehod-[0-9a-f]{64}\.json$/.test(name))continue;
    const path=join(dir,name),st=lstatSync(path);
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16384)return null;
    const r=JSON.parse(readFileSync(path,"utf8"));
    if(!r.action||r.mode!=="context")continue;
    if(r.key!==name.slice(8,-5)||r.cwd!==root||!Number.isSafeInteger(r.exitAt))return null;
    rows.push(r);
  }
  let source=pkg.owner,after=0;
  const visited=new Set();
  while(!visited.has(source)){
    visited.add(source);
    const candidates=rows.filter(r=>r.sourceID===source&&r.exitAt>after);
    if(!candidates.length)return endpoint(source);
    const sent=candidates.filter(r=>r.phase!=="not-created"||r.action!=="cancelled"||
      r.reason!=="owner-withdrawn-undispatched-after-compact"||"successorID" in r||"callID" in r||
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
function direct(input,text){
  if(typeof input.prompt!=="string"||!idOK(input.session_id)||!text||text.length>262144||
    input.hook_event_name!=="UserPromptSubmit"||input.tool_name||input.tool_input)return false;
  for(const x of [input,input.metadata,input.message].filter(Boolean)){
    if(nested(x)||x.synthetic||x.is_synthetic||x.isSynthetic||x.isMeta||x.is_meta||x.is_agent||
       x.agentId||x.parentSessionId||x.parent_agent_id||x.source_thread_id||x.sourceThreadId||
       x.is_compaction||x.is_resume||x.delegated||x.automation_id||x.from_agent||x.is_automatic||
       x.isSidechain||x.agent_path||x.hook_prompt||x.cancelled||x.interrupted||x.isSynthetic||
       x.agent_type||x.is_automated||x.compacted||x.auto_continue||x.automated||x.is_replay||
       x.replayed||x.delegation||x.is_tool_result||x.is_sub_agent||x.is_compact_summary)return false;
    for(const src of [x.source,x.origin,x.role,x.prompt_source,x.author?.role,x.sender?.role]){
      if(src!=null&&(typeof src!=="string"||!/^(?:user|human|owner|direct|prompt|desktop|cli|vscode)$/i.test(src)))return false;
    }
  }
  return !/^(?:[<>{}\x60#>"«]|войди в смену|stop hook feedback|this is an app-generated|(?:системное|служебное) (?:сообщение|уведомление)|(?:перенос|восстановление|сжатие) контекста|(?:assistant|agent|system|tool)\s*:)/iu.test(text);
}
const acceptance=/^(?:(?:да|хорошо|отлично|спасибо|вс[её]|я)[,\s]+)*(?:(?:задачу|работу|поручение|результат|пакет|исправления|[a-zа-яё]{1,6}[-‐‑–—]?\d{1,8})\s+)?(?:принимаю|принял[аи]?|принят[аоы]?|засчитываю|утверждаю|работа принята|задача закрыта|поручение выполнено|результат принят|всё устраивает|все устраивает|можно закрывать|считаю задачу выполненной|закрываем задачу|закрывай задачу|можно закрывать задачу|accepted|task accepted|i accept)(?:\s+(?:всю работу|работу|задачу|поручение|результат|пакет|исправления|целиком|полностью|[a-zа-яё]{1,6}[-‐‑–—]?\d{1,8}))?(?=$|[\s,.!;:—-])/iu;
function classifyOwner(text){
  const s=normal(text);
  // A quoted instruction, a question or a conditional approval is not acceptance.
  const first=s.split(/[.!?;]/u,1)[0];
  const veto=/^(?:если|когда|пока|допустим|представь|цитата|пример|скажи|напиши|не |ещ[её] не )|(?:^|[\s,])(?:не принимаю|не принято|не закрывай|не закончен|не заверш|не готов|не засчитывай|пока не|только если|при условии|кроме|за исключением|частично|часть |с оговорк|если |но |однако |после того|до тех пор)/iu;
  const question=s[first.length]==="?";
  const tag=taskTag(s);
  const a=acceptance.exec(s);
  const stop=/^(?:(?:я|да|вс[её])[, ]+)?(?:отменяю|отмени|отмена|прекрати|останови|стоп|cancel|stop)(?:\s+(?:(?:эту|это|текущую|текущее)\s+)?(?:задачу|поручение|работу|задание|вс[её]|task|[a-zа-яё]{1,6}[-‐‑–—]?\d{1,8}))?[.! ]*$/iu.test(s);
  if(stop)return scopes(s).length>1?{kind:"uncertain"}:{kind:"cancel",tag:taskTag(s)};
  if(a&&!question&&!veto.test(first)&&!/[?]/u.test(a[0])){
    const addressed=scopes(a[0]);
    if(addressed.length>1)return {kind:"uncertain"};
    const rest=s.slice(a[0].length).replace(/^[\s.,!;:—-]+/u,"").replace(/^откатывать не нужно[.!,; ]*/u,"");
    if(/^(?:но|если|кроме|частично|после|за исключением|с условием|при условии|пока|первую|вторую|только|не|ли|или|когда)(?=$|[\s,.:;!?])/iu.test(rest))return {kind:"keep"};
    if(!rest||/^(?:спасибо|ок|хорошо|молодец|вс[её]|отлично|дальше не надо|можно закрыть)[.! ]*$/u.test(rest))
      return {kind:"accept",tag:addressed[0]??""};
    const next=heading(rest);
    return next?{kind:"accept",tag:addressed[0]??"",next}:{kind:"uncertain"};
  }
  if(question||veto.test(first)||a)return {kind:"uncertain"};
  return {kind:"request",tag,next:heading(s)};
}
// Only an explicit object address in the owner's heading can register named
// work. No inference from verbs, shared words, filenames, prompt hashes or
// turn IDs. Inline references constrain a target but cannot create one.
const declaration=/^(?:новая задача|новое(?: [\p{L}]{1,40})? поручение|следующ(?:ая задача|ее поручение)|другая задача|другое поручение|next task|new task)[\s:—-]+(?!повтор|продолж|уточн|поправ|заново|то же|снова|тот же|ещ[её]|в том же)/iu;
function heading(text){
  const prefix=declaration.exec(text);
  const rest=prefix?text.slice(prefix[0].length):text;
  const tag=taskTag(text);
  const match=/^([a-zа-яё]{1,6}[-‐‑–—]?\d{1,8})\s*[.:—–]\s+(\S.*)$/iu.exec(rest);
  if(!match||!tag||taskTag(match[1])!==tag||text.includes("?")||/^[«"<>#]/u.test(match[2]))return null;
  return tag;
}
function installLedger(db){
  db.exec([
    "CREATE TABLE IF NOT EXISTS assignments(line TEXT NOT NULL,id TEXT PRIMARY KEY REFERENCES packages(id),object TEXT,origin TEXT NOT NULL,parent TEXT NOT NULL,proposal TEXT NOT NULL,confirmation TEXT NOT NULL,source TEXT NOT NULL,UNIQUE(line,object),UNIQUE(line,proposal),UNIQUE(line,confirmation))",
    "CREATE TABLE IF NOT EXISTS pending_work(line TEXT NOT NULL,session TEXT NOT NULL,client TEXT NOT NULL,prior TEXT NOT NULL,event TEXT NOT NULL,digest TEXT NOT NULL,route TEXT NOT NULL,asked INTEGER,version TEXT,nonce TEXT UNIQUE,PRIMARY KEY(line,session),UNIQUE(line,event))",
    "CREATE TABLE IF NOT EXISTS work_answers(line TEXT NOT NULL,event TEXT NOT NULL,proposal TEXT NOT NULL,nonce TEXT NOT NULL UNIQUE,decision TEXT NOT NULL,PRIMARY KEY(line,event),UNIQUE(line,proposal))",
    "CREATE TABLE IF NOT EXISTS extra_roles(line TEXT NOT NULL,package TEXT NOT NULL,role TEXT NOT NULL,version TEXT NOT NULL,nonce TEXT NOT NULL UNIQUE,event TEXT NOT NULL,issued INTEGER NOT NULL,used TEXT,PRIMARY KEY(line,event))",
    "CREATE TABLE IF NOT EXISTS dispatch_ledger(line TEXT NOT NULL,dispatch TEXT NOT NULL,package TEXT NOT NULL,session TEXT NOT NULL,role TEXT NOT NULL,version TEXT NOT NULL,nonce TEXT NOT NULL UNIQUE,grant_event TEXT,phase TEXT NOT NULL,receipt TEXT,PRIMARY KEY(line,dispatch),FOREIGN KEY(line,dispatch) REFERENCES calls(line,id))"
  ].join(";\n"));
}
// Old charge() reserved a package and recorded the first spend without an
// owner-prompt row. A charge proves existence by that time, not creation at
// that time. Read only the current generation inside the existing transaction.
function inheritedCharge(db,line,pkg,state){
  if(!pkg||state||pkg.line!==line||!idOK(pkg.owner)||!/^[a-f0-9]{24}$/.test(pkg.id)||
     ![1,2].includes(pkg.risk)||!idOK(pkg.version)||pkg.version==="pending")return null;
  // A partial modern record must not take the legacy path.
  if(db.prepare("SELECT 1 FROM task_history WHERE id=?").get(pkg.id)||
     db.prepare("SELECT 1 FROM owner_clients WHERE package=?").get(pkg.id)||
     db.prepare("SELECT 1 FROM owner_receipts WHERE successor=?").get(pkg.id)||
     db.prepare("SELECT 1 FROM task_log WHERE package=? AND kind='begin'").get(pkg.id))return null;
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_history_v1'").get()&&
     db.prepare("SELECT 1 FROM task_history_v1 WHERE id=?").get(pkg.id))return null;
  const rows=db.prepare("SELECT a.id,a.line,a.role,a.extra,a.version,a.created,p.owner FROM calls a "+
    "JOIN packages p ON p.id=a.package JOIN current c ON c.package=p.id AND c.line=p.line "+
    "WHERE p.line=? AND p.id=? AND p.owner=? ORDER BY a.created,a.id").all(line,pkg.id,pkg.owner);
  const primary=rows.filter(r=>r.extra===0);
  if(!primary.length||primary.length>pkg.risk||new Set(primary.map(r=>r.role)).size!==primary.length)return null;
  const first=primary[0];
  if(rows.some(r=>r.line!==line||r.owner!==pkg.owner||!idOK(r.id)||!validMillis(r.created)||
     r.created<first.created||![0,1].includes(r.extra)||!roles.slice(0,pkg.risk).includes(r.role)||
     (r.extra===0&&r.version!==pkg.version)))return null;
  return {at:first.created,owner:pkg.owner,call:first.id,package:pkg.id};
}

function focus(db,line,session,event,work,blocked){
  db.prepare("INSERT INTO work_focus(line,session,event,work,blocked) VALUES(?,?,?,?,?) "+
    "ON CONFLICT(line,session) DO UPDATE SET event=excluded.event,work=excluded.work,blocked=excluded.blocked")
    .run(line,session,event,work,blocked?1:0);
}
function addressedWork(db,line,request){
  const tags=scopes(request);
  if(tags.length>1)return {conflict:true};
  const tag=tags[0]??"";
  if(!tag)return {tag};
  const matches=db.prepare("SELECT id FROM task_history WHERE line=? AND tag=? LIMIT 2").all(line,tag);
  return {tag,id:matches[0]?.id,conflict:matches.length>1};
}

const lifetime=900000;
function routeFor(db,root,line,pkg,client){
  if(!pkg)return {session:null,key:"",ordinary:false};
  const state=db.prepare("SELECT created FROM task_history WHERE line=? AND id=?").get(line,pkg.id);
  const old=state?null:inheritedCharge(db,line,pkg,state);
  return recipient(root,pkg,client,state?.created??old?.at);
}
function choiceFor(db,line,session){
  return db.prepare("SELECT * FROM pending_work WHERE line=? AND session=?").get(line,session);
}
// A paid operation can request a single owner decision, never grant it.
// Each short option is a one-use capability in this exact direct conversation.
function ask(db,line,pkg,input,client,route,version,risk,role){
  const item=choiceFor(db,line,input.session_id);
  if(!item||item.prior!==(pkg?.id??"")||item.client!==client||item.route!==route.key)
    return deny("Нет подтверждённого поручения для расхода. Обычная работа доступна.");
  if(!roles.slice(0,risk).includes(role))return deny("Для этой роли нет допуска.");
  if(item.nonce)return deny("Выбор по этому поручению уже запрошен. Нового расхода нет.");
  const nonce=randomBytes(8).toString("hex");
  db.prepare("UPDATE pending_work SET asked=?,version=?,nonce=? WHERE line=? AND event=? AND nonce IS NULL")
    .run(Date.now(),version,nonce,line,item.event);
  return deny("Перед расходом уточни у владельца один раз, к какому делу относится запрос "+item.event.slice(-8)+
    ". Предложи два варианта в этом чате: «Продолжение · 1-"+nonce+"» или «Отдельное дело · 2-"+nonce+
    "». Принимается прямой выбор владельца. Другие инструменты доступны.");
}
const answerPattern=/^(?:Продолжение · )?1-([a-f0-9]{16})$|^(?:Отдельное дело · )?2-([a-f0-9]{16})$/u;
function registerWork(db,line,session,client,prior,tag,proposal,event,digest,stamp){
  const id=token();
  db.prepare("INSERT INTO packages(id,line,owner,risk,version) VALUES(?,?,?,?,?)").run(id,line,session,0,"pending");
  db.prepare("INSERT INTO assignments VALUES(?,?,?,?,?,?,?,?)")
    .run(line,id,tag||null,client,prior,proposal,event,proposal===event?"named":"choice");
  db.prepare("INSERT INTO task_history VALUES(?,?,?,?,?,?,?)")
    .run(line,id,prior,digest,proposal,tag,stamp);
  db.prepare("INSERT INTO owner_clients VALUES(?,?,?)").run(line,id,client);
  db.prepare("INSERT INTO current VALUES(?,?) ON CONFLICT(line) DO UPDATE SET package=excluded.package").run(line,id);
  db.prepare("DELETE FROM pending_work WHERE line=?").run(line);
  return id;
}

// An extra is a capability for one refused dispatch, never an ambient
// permission inferred from a phrase or a locally generated prompt number.
const extraAnswer=/^(?:Разрешить · )?extra\+([a-f0-9]{24})$|^(?:Отказать · )?extra-([a-f0-9]{24})$/u;
const oldGrant=/^Разрешаю одну дополнительную ревизию ([a-f0-9]{24}) (challenge|blind)$/iu;
// Hash the actual operation, not the delivery envelope. Operational IDs
// inside arguments remain significant, including file and target IDs.
// Input is JSON data. Sort object keys recursively, never sort arrays.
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
function payloadProof(db,r){
  const proof=db.prepare("SELECT * FROM extra_payloads WHERE nonce=?").get(r.nonce);
  if(!proof||proof.nonce!==payloadNonce(r,proof.payload,proof.salt))return null;
  return proof;
}
function payloadNonce(r,digest,salt){
  return hashEvent(JSON.stringify(["extra-v1",salt,r.line,r.package,r.client,r.recipient,
    r.route,r.role,r.version,r.request,digest])).slice(0,24);
}

function extraSchema(db){
  db.exec("CREATE TABLE IF NOT EXISTS extra_requests("+
    "line TEXT NOT NULL,package TEXT NOT NULL,client TEXT NOT NULL,recipient TEXT NOT NULL,route TEXT NOT NULL,"+
    "role TEXT NOT NULL,version TEXT NOT NULL,request TEXT NOT NULL,nonce TEXT NOT NULL UNIQUE,created INTEGER NOT NULL,"+
    "state TEXT NOT NULL,native_event TEXT,receipt TEXT UNIQUE,spent TEXT,PRIMARY KEY(line,request),"+
    "FOREIGN KEY(package) REFERENCES packages(id));"+
    "CREATE TABLE IF NOT EXISTS extra_payloads(nonce TEXT PRIMARY KEY REFERENCES extra_requests(nonce),"+
    "salt TEXT NOT NULL,payload TEXT NOT NULL,approved TEXT,spent TEXT);"+
    "CREATE UNIQUE INDEX IF NOT EXISTS one_open_extra ON extra_requests(line,package,role) WHERE state='pending';"+
    "CREATE UNIQUE INDEX IF NOT EXISTS one_extra_answer ON extra_requests(line,client,native_event) WHERE native_event IS NOT NULL");
}
function sameRecipient(row,client,session,route){
  return !!route&&route.session===session&&row.client===client&&row.recipient===session&&row.route===route.key;
}
const currentExtra=(r,at)=>Number.isSafeInteger(r.created)&&r.created>0&&r.created<=at&&at-r.created<lifetime;
function requestExtra(db,line,pkg,input,client,route,role,version){
  const msg="Роль уже использована или недоступна. Новый расход удержан.";
  if(!roles.includes(role)||!["codex","claude","opencode"].includes(client)||
     !route||route.session!==input.session_id||pkg.closed||pkg.version==="pending"||
     !/^[a-f0-9]{40,64}$/.test(version)||!roles.slice(0,pkg.risk).includes(role))return deny(msg);
  const payload=operationDigest(input,client,role);
  const old=db.prepare("SELECT * FROM extra_requests WHERE line=? AND package=? AND role=? AND state='pending'").get(line,pkg.id,role);
  const now=Date.now();
  if(old){
    const proof=payloadProof(db,old);
    if(proof&&old.version===version&&currentExtra(old,now)&&sameRecipient(old,client,input.session_id,route)){
      if(proof.payload!==payload)return deny("Ожидается ответ по другому содержимому. Для нового запроса потребуется отдельный выбор.");
      return deny("Решение по запросу уже ожидается. Повторный запуск удержан.");
    }
    db.prepare("UPDATE extra_requests SET state='stale' WHERE nonce=? AND state='pending'").run(old.nonce);
  }
  const salt=token();
  const nonce=payloadNonce({line,package:pkg.id,client,recipient:input.session_id,route:route.key,
    role,version,request:input.tool_use_id},payload,salt);
  db.prepare("INSERT INTO extra_requests(line,package,client,recipient,route,role,version,request,nonce,created,state) "+
    "VALUES(?,?,?,?,?,?,?,?,?,?,'pending')").run(line,pkg.id,client,input.session_id,route.key,role,version,input.tool_use_id,nonce,now);
  db.prepare("INSERT INTO extra_payloads(nonce,salt,payload) VALUES(?,?,?)").run(nonce,salt,payload);
  return deny("Дополнительная ревизия "+role+" для "+pkg.id+" на "+version+
    ". Запрос "+input.tool_use_id+", SHA-256 операции "+payload+
    ". Предложи владельцу один выбор: «Разрешить · extra+"+nonce+"» или «Отказать · extra-"+nonce+"». Без решения запуск удержан.");
}
function extraDelivery(input,client){
  // OpenCode's ordinary prompt_id is generated by the bridge and must
  // never stand in for proof. Only context-confirmed messages are native.
  if(client==="opencode"){
    if(input.reviewOriginInvalid)return null;
    const event=input.reviewNativeID;
    if(event==null)return {event:null,aliases:[]};
    return idOK(event)?{event,aliases:[event]}:null;
  }
  if(client!=="codex"&&client!=="claude")return null;
  const raw=client==="codex"?input.turn_id:input.prompt_id;
  const aliases=eventAddress(input);
  if(raw==null){
    // No claim about delivery identity. A real, pending nonce is mandatory.
    if([input,input.metadata,input.message].some(x=>x&&x.session_id!=null&&x.session_id!==input.session_id))return null;
    return {event:null,aliases:aliases??[]};
  }
  return idOK(raw)&&aliases&&aliases.includes(raw)?{event:raw,aliases}:null;
}
function confirmExtra(db,line,input,client,root,version,answer){
  const id=answer[1]??answer[2],session=input.session_id,now=Date.now();
  const r=db.prepare("SELECT * FROM extra_requests WHERE line=? AND nonce=? AND state='pending'").get(line,id);
  const pkg=current(db,line);
  if(!r||!pkg||pkg.closed||r.package!==pkg.id||r.version!==version||!currentExtra(r,now)||
    !matchesGeneration(input,pkg.id,line)||input.assignment_id!=null&&input.assignment_id!==pkg.id||
    !sameRecipient(r,client,session,routeFor(db,root,line,pkg,client)))return;
  const proof=payloadProof(db,r);
  if(!proof||proof.approved!==null||proof.spent!==null)return;
  const delivery=extraDelivery(input,client);
  if(!delivery||delivery.aliases.some(a=>db.prepare("SELECT 1 FROM events WHERE line=? AND id=?").get(line,a)||
     db.prepare("SELECT 1 FROM owner_aliases WHERE line=? AND alias=?").get(line,a)))return;
  // A receipt ID belongs to the request. It is not a fabricated owner event.
  const key="extra:"+id;
  if(delivery.event){
    db.prepare("INSERT INTO events VALUES(?,?)").run(line,delivery.event);
    db.prepare("INSERT INTO owner_receipts VALUES(?,?,?,?,?,?,?,NULL)")
      .run(line,delivery.event,session,pkg.id,"",hashEvent(input.prompt),answer[1]?"permission":"declined");
  }
  for(const a of delivery.aliases)db.prepare("INSERT INTO owner_aliases VALUES(?,?,?)").run(line,a,delivery.event??key);
  if(db.prepare("UPDATE extra_requests SET state=?,native_event=?,receipt=? WHERE line=? AND nonce=? AND state='pending'")
    .run(answer[1]?"authorized":"declined",delivery.event,key,line,id).changes!==1)throw Error("stale request");
  if(!answer[1])return;
  if(db.prepare("UPDATE extra_payloads SET approved=payload WHERE nonce=? AND payload=? AND approved IS NULL")
      .run(id,proof.payload).changes!==1)throw Error("approval conflict");
  db.prepare("UPDATE extra_requests SET state='replaced' WHERE line=? AND package=? AND state='authorized' AND nonce<>?").run(line,pkg.id,id);
  db.prepare("INSERT INTO extra_roles VALUES(?,?,?,?,?,?,?,NULL)").run(line,pkg.id,r.role,version,id,key,now);
  db.prepare("UPDATE packages SET approval=?,approval_version=?,until_ms=? WHERE id=? AND line=?")
    .run(r.role,version,now+lifetime,pkg.id,line);
}
function extraForSpend(db,line,pkg,input,client,route,role,version,now){
  const r=db.prepare("SELECT * FROM extra_requests WHERE line=? AND package=? AND state='authorized' AND spent IS NULL").get(line,pkg.id);
  if(!r||!sameRecipient(r,client,input.session_id,route)||r.version!==version||role!==r.role||
    pkg.approval!==role||pkg.approval_version!==version||pkg.until_ms<=now)return null;
  const proof=payloadProof(db,r);
  if(!proof||proof.spent!==null||proof.approved!==proof.payload||
    proof.approved!==operationDigest(input,client,role))return null;
  const grant=db.prepare("SELECT * FROM extra_roles WHERE line=? AND package=? AND event=? AND nonce=? AND used IS NULL")
    .get(line,pkg.id,r.receipt,r.nonce);
  return grant&&grant.role===role&&grant.version===version&&grant.issued>=r.created&&grant.issued<=now&&
    grant.issued+lifetime===pkg.until_ms?grant:null;
}

function ownerEvent(db,line,input,version,root,adapter){
  const text=typeof input.prompt==="string"?input.prompt.trim():"";
  if(!direct(input,normal(text)))return;
  const decision=extraAnswer.exec(text);
  if(decision)return confirmExtra(db,line,input,eventClient(input,adapter),root,version,decision);
  if(oldGrant.test(text))return "Для дополнительной роли нужен выбор по конкретному запросу. Повтор фразы не даёт разрешения.";
  const ids=eventAddress(input),client=eventClient(input,adapter);
  const event=primaryEvent(input,client),session=input.session_id;
  if(!ids||!event||!ids.includes(event)||!["codex","claude","opencode"].includes(client))return;
  const pkg=current(db,line),prior=pkg?.id??"",stamp=Date.now();
  const state=db.prepare("SELECT tag,created,previous FROM task_history WHERE line=? AND id=?").get(line,prior);
  const digest=hashEvent(normal(text));
  const seen=ids.some(id=>db.prepare("SELECT 1 FROM events WHERE line=? AND id=?").get(line,id)||
    db.prepare("SELECT 1 FROM owner_aliases WHERE line=? AND alias=?").get(line,id));
  const first=db.prepare("INSERT OR IGNORE INTO events VALUES(?,?)").run(line,event).changes;
  const claim=db.prepare("INSERT OR IGNORE INTO owner_aliases VALUES(?,?,?)");
  for(const id of ids)claim.run(line,id,event);
  if(!first)return;
  let action=classifyOwner(text);
  const target=action.tag??"";
  function note(kind,next=null,subject=prior){
    if(next)focus(db,line,session,event,next,false);
    else if(kind==="ambiguous"||kind==="continue"||kind==="permission")
      focus(db,line,session,event,subject,kind==="ambiguous");
    db.prepare("INSERT INTO owner_receipts VALUES(?,?,?,?,?,?,?,?)")
      .run(line,event,session,prior,target,digest,kind,next);
    if(kind!=="keep")db.prepare("INSERT INTO task_log VALUES(?,?,?,?,?,?)")
      .run(line,event,prior||next||"",kind,digest,stamp);
  }
  if(seen)return note("replay");
  if((input.assignment_id!=null&&input.assignment_id!==prior)||!matchesGeneration(input,prior,line))return note("ambiguous");
  const createdBy=db.prepare("SELECT client FROM owner_clients WHERE line=? AND package=?").get(line,prior);
  if(createdBy&&client!==createdBy.client)return note("ambiguous");
  const route=routeFor(db,root,line,pkg,client);
  const local=!pkg||route?.session===session;
  const answer=answerPattern.exec(text);
  const item=choiceFor(db,line,session);
  if(answer){
    if(!local||!item||!item.nonce||item.nonce!==(answer[1]??answer[2])||item.client!==client||
       item.prior!==prior||item.route!==route.key||item.version!==version||!validMillis(item.asked)||
       stamp-item.asked>=lifetime||item.event===event)return note("replay");
    const proposal=db.prepare("SELECT * FROM owner_receipts WHERE line=? AND event=?").get(line,item.event);
    if(!proposal||proposal.session!==session||proposal.generation!==prior||proposal.digest!==item.digest||
       proposal.outcome!=="unbound"||proposal.successor)return note("ambiguous");
    db.prepare("DELETE FROM pending_work WHERE line=? AND session=?").run(line,session);
    db.prepare("INSERT INTO work_answers VALUES(?,?,?,?,?)").run(line,event,item.event,item.nonce,answer[2]?"new":"same");
    if(!answer[2])return note("continue");
    const id=registerWork(db,line,session,client,prior,proposal.target||"",item.event,event,item.digest,stamp);
    return note("begin",id);
  }
  if(!local){
    const old=db.prepare("SELECT 1 FROM task_log WHERE line=? AND digest=? AND kind IN ('accept','cancel')").get(line,digest);
    return note(old?"replay":"ambiguous");
  }
  // An unrelated direct prompt supersedes the pending decision. Neither
  // a stale answer nor a replay can revive that prompt.
  if(item)db.prepare("DELETE FROM pending_work WHERE line=? AND session=?").run(line,session);
  const pending=db.prepare("SELECT * FROM owner_questions WHERE line=?").get(line);
  if(pending)db.prepare("DELETE FROM owner_questions WHERE line=?").run(line);
  const inherited=inheritedCharge(db,line,pkg,state);
  const currentAnswer=confirmsCurrent(text);
  if(!pending&&currentAnswer&&inherited&&route.transferred&&route.ordinary&&!pkg.closed){
    action={kind:"accept",confirmed:true};
  }else if(pending&&currentAnswer){
    if(!pkg||pkg.closed||pending.package!==prior||pending.session!==session||pending.client!==client||
       pending.route!==route.key||pending.event===event||stamp<pending.created||stamp-pending.created>lifetime)
      return note("ambiguous");
    action={kind:"accept",confirmed:true};
  }
  if(action.kind==="keep"||action.kind==="uncertain")return note("ambiguous");
  const terminal=action.kind==="accept"||action.kind==="cancel";
  const tag=action.next||"";
  const ref=addressedWork(db,line,terminal?tag:text);
  if(ref.conflict)return note("ambiguous");
  if(!terminal&&ref.id)return note("continue",null,ref.id);
  if(terminal){
    if(!pkg||pkg.closed||ref.id)return note("ambiguous");
    const priorFocus=db.prepare("SELECT work FROM work_focus WHERE line=? AND session=?").get(line,session);
    if(!target&&!action.confirmed&&priorFocus&&priorFocus.work!==prior)return note("ambiguous",null,priorFocus.work);
    if(target&&(!state?.tag||taskTag(state.tag)!==target))return note("ambiguous");
    const known=db.prepare("SELECT coalesce(r.session,p.owner) AS session FROM task_log t "+
      "LEFT JOIN owner_receipts r ON r.line=t.line AND r.event=t.event "+
      "LEFT JOIN packages p ON p.line=t.line AND p.id=t.package "+
      "WHERE t.line=? AND t.digest=? AND t.kind IN ('accept','cancel') ORDER BY t.rowid DESC LIMIT 1").get(line,digest);
    if(known&&!action.confirmed&&!(route.transferred&&route.ordinary)&&
       (!target||known.session!==session||session!==pkg.owner)){
      if(action.kind==="accept"&&!tag&&!target){
        db.prepare("INSERT INTO owner_questions VALUES(?,?,?,?,?,?,?)")
          .run(line,prior,session,client,route.key,event,stamp);
        note("ambiguous");return clarification;
      }
      return note("ambiguous");
    }
  }else if(pkg&&!pkg.closed){
    if(ref.tag&&!tag)return note("ambiguous");
    const used=db.prepare("SELECT COUNT(*) AS n FROM calls WHERE line=? AND package=? AND extra=0").get(line,prior).n;
    if(!tag&&!state?.previous&&!state?.tag&&used<pkg.risk)return note("continue");
    // A confirmed new choice preserves the previous package and its calls.
    // No implicit acceptance of the predecessor and no rotation on delivery.
    db.prepare("INSERT INTO pending_work(line,session,client,prior,event,digest,route) VALUES(?,?,?,?,?,?,?)")
      .run(line,session,client,prior,event,digest,route.key);
    return note("unbound");
  }
  if(pkg?.closed&&!state&&!inherited)return note("ambiguous");
  const live=routeFor(db,root,line,pkg,client);
  if(!live||live.key!==route.key||(pkg&&live.session!==session))return note("ambiguous");
  if(terminal){
    const changed=db.prepare("UPDATE packages SET closed=1,approval=NULL,approval_version=NULL,until_ms=NULL WHERE id=? AND line=? AND closed=0")
      .run(prior,line).changes;
    if(changed!==1)throw Error("stale task");
    if(!tag)return note(action.kind);
  }
  if(!tag||pkg&&!state&&!terminal){
    if(ref.tag&&!tag)return note("ambiguous");
    db.prepare("INSERT INTO pending_work(line,session,client,prior,event,digest,route) VALUES(?,?,?,?,?,?,?)")
      .run(line,session,client,prior,event,digest,route.key);
    return note("unbound");
  }
  const id=registerWork(db,line,session,client,prior,tag,event,event,digest,stamp);
  note(terminal?action.kind:"begin",id);
}

// Only a previously confirmed assignment can be charged. PreToolUse has
// no path that opens a package, including on an empty or legacy database.
function charge(db,line,root,input,risk,version,kind,adapter){
  if(!idOK(input.tool_use_id)||!idOK(input.session_id)||nested(input)||bulk.has(kind))return deny(failed);
  const pkg=current(db,line),id=pkg?.id??"",session=input.session_id,params=input.tool_input??{};
  if(kind==="spawnagent"&&params.fork_turns!=="none")return deny(failed);
  if(!matchesGeneration(input,id,line))return deny(failed);
  if(db.prepare("SELECT 1 FROM extra_requests WHERE line=? AND request=?").get(line,input.tool_use_id)||
     db.prepare("SELECT 1 FROM calls WHERE line=? AND id=?").get(line,input.tool_use_id))return deny("Повторный запуск удержан.");
  const item=choiceFor(db,line,session);
  const origin=db.prepare("SELECT client FROM owner_clients WHERE line=? AND package=?").get(line,id)?.client;
  const client=adapter??origin??item?.client;
  if((origin&&client!==origin)||(item&&client!==item.client))return deny(failed);
  const route=routeFor(db,root,line,pkg,client);
  if(!route||(pkg&&route.session!==session))return deny(failed);
  if(input.assignment_id!=null&&input.assignment_id!==id)return deny(failed);
  const named=[params.task_name,params.name,params.subagent_type,params.description].filter(Boolean).join(" ");
  const blind=/blind|слеп/iu.test(named),challenge=/challenge|опроверг/iu.test(named);
  if(blind&&challenge)return deny(failed);
  const requested=blind?"blind":challenge?"challenge":null;
  const followup=resume.has(kind);
  if(item&&!followup){
    if(![1,2].includes(risk))return deny("Проверка роли здесь не требуется.");
    return ask(db,line,pkg,input,client,route,version,risk,requested??"challenge");
  }
  if(!pkg||pkg.closed)return deny("У этого поручения нет доступного нового расхода.");
  const row=db.prepare("SELECT work,blocked FROM work_focus WHERE line=? AND session=?").get(line,session);
  if(row&&(row.blocked||row.work!==id))return deny(failed);
  const state=db.prepare("SELECT * FROM task_history WHERE line=? AND id=?").get(line,id);
  if(!state&&!inheritedCharge(db,line,pkg,state))return deny(failed);
  if(pkg.version==="pending"){
    if(followup||![1,2].includes(risk)||!state)return deny(failed);
    if(requested&&!roles.slice(0,risk).includes(requested))return deny(failed);
    db.prepare("UPDATE packages SET risk=?,version=? WHERE id=? AND line=? AND version='pending'")
      .run(risk,version,id,line);
  }
  return reserveRole(db,line,current(db,line),input,requested,version,followup,client,route);
}
function reserveRole(db,line,pkg,input,requested,version,followup,client,route){
  const seen=db.prepare("SELECT role FROM calls WHERE package=? AND extra=0").all(pkg.id);
  const taken=new Set(seen.map(r=>r.role));
  const role=requested??(followup?pkg.approval:roles.find(r=>!taken.has(r)));
  const now=Date.now();
  const grant=requested&&extraForSpend(db,line,pkg,input,client,route,requested,version,now);
  const extra=!!grant;
  if(!extra&&(followup||pkg.version!==version||!roles.slice(0,pkg.risk).includes(role)||taken.has(role)))
    return requestExtra(db,line,pkg,input,client,route,requested,version);
  const dispatch=input.tool_use_id;
  if(extra){
    if(db.prepare("UPDATE extra_payloads SET spent=approved WHERE nonce=? AND approved=payload AND spent IS NULL")
      .run(grant.nonce).changes!==1)throw Error("spent operation");
    if(db.prepare("UPDATE extra_requests SET state='spent',spent=? WHERE line=? AND nonce=? AND state='authorized' AND spent IS NULL")
      .run(dispatch,line,grant.nonce).changes!==1)throw Error("spent request");
    if(db.prepare("UPDATE extra_roles SET used=? WHERE line=? AND event=? AND used IS NULL").run(dispatch,line,grant.event).changes!==1)
      throw Error("spent permission");
    db.prepare("UPDATE packages SET approval=NULL,approval_version=NULL,until_ms=NULL WHERE id=?").run(pkg.id);
  }
  db.prepare("INSERT INTO calls VALUES(?,?,?,?,?,?,?)").run(line,dispatch,pkg.id,role,Number(extra),version,now);
  // Fail closed after committing the dispatch. Missing/late feedback does
  // not free the role. Only the matching native result can settle it.
  db.prepare("INSERT INTO dispatch_ledger VALUES(?,?,?,?,?,?,?,?,?,NULL)")
    .run(line,dispatch,pkg.id,input.session_id,role,version,extra?grant.nonce:token(),extra?grant.event:null,"unknown");
  return null;
}
function settle(db,line,input,adapter){
  if(nested(input)||!idOK(input.tool_use_id)||!idOK(input.session_id))return;
  const row=db.prepare("SELECT * FROM dispatch_ledger WHERE line=? AND dispatch=? AND session=? AND phase='unknown'")
    .get(line,input.tool_use_id,input.session_id);
  if(!row||!matchesGeneration(input,row.package,line)||input.hook_event_name!=="PostToolUse")return;
  const source=db.prepare("SELECT client FROM owner_clients WHERE line=? AND package=?").get(line,row.package);
  if(adapter&&source&&source.client!==adapter)return;
  const named=[input.tool_input?.task_name,input.tool_input?.name,input.tool_input?.subagent_type,input.tool_input?.description].filter(Boolean).join(" ");
  if((/blind|слеп/iu.test(named)&&row.role!=="blind")||(/challenge|опроверг/iu.test(named)&&row.role!=="challenge"))return;
  if(input.pending||input.interrupted||input.cancelled||input.error||input.isError)return;
  const r=input.tool_response;
  if(!r||typeof r!=="object"||r.error||r.isError||r.pending||r.cancelled||r.running||r.success===false||
    !idOK(r.agent_id)||r.exit_code!=null&&r.exit_code!==0||r.status!=null&&!/^(ok|success|completed)$/iu.test(r.status))return;
  for(const x of [input,r]){
    if(x.dispatch_id!=null&&x.dispatch_id!==row.dispatch||x.assignment_id!=null&&x.assignment_id!==row.package||
       x.review_role!=null&&x.review_role!==row.role||x.version!=null&&x.version!==row.version||
       x.nonce!=null&&x.nonce!==row.nonce||x.target_line!=null&&x.target_line!==line)return;
  }
  const receipt=hashEvent(JSON.stringify([row.nonce,r.agent_id]));
  db.prepare("UPDATE dispatch_ledger SET phase='sent',receipt=? WHERE line=? AND dispatch=? AND phase='unknown'")
    .run(receipt,line,row.dispatch);
}

export function reviewEvent(input,line,root,adapter,notice) {
  const event=input.hook_event_name;
  const name=actionName(input);
  const pre=event==="PreToolUse" && (create.has(name)||resume.has(name)||bulk.has(name));
  const owner=event==="UserPromptSubmit" && !nested(input);
  if(event==="PostToolUse" && /\bmerge\b/.test(input.tool_input?.command??input.tool_input?.cmd??"")){
    try {finishMerge(input,line);} catch { /* No fresh allowance if the receipt is unknown. */ }
  }
  if(event==="PostToolUse"&&(create.has(name)||resume.has(name))){
    try{transaction(db=>settle(db,line,input,adapter))}catch{} // keep unknown
  }
  if(!pre&&!owner)return null;
  try {
    if(!line||!root)throw Error("unbound project");
    const version=pre || answerPattern.test(input.prompt??"") || extraAnswer.test(String(input.prompt??"").trim()) ? snapshot(root) : "";
    // Repeated calls take the original role ceiling. A different branch or
    // narrower later diff must not buy another round.
    // Claim native deliveries, resolve the work, and record the receipt under
    // one write lock. No two-process read/insert gap for the same owner turn.
    if(owner){
      const response=transaction(db=>ownerEvent(db,line,input,version,root,adapter));
      if(typeof response==="string")notice?.(response);
      return null;
    }
    if(nested(input)||bulk.has(name)||!idOK(input.tool_use_id)||!idOK(input.session_id)||version==="unversioned")return deny(failed);
    const snapshotID=transaction(db=>current(db,line));
    const pendingDecision=transaction(db=>choiceFor(db,line,input.session_id));
    const risk=(!snapshotID||snapshotID.closed||snapshotID.version==="pending"||pendingDecision)?packageRisk(root):null;
    if(snapshot(root)!==version)return deny("Во время оценки изменился коммит. Сверь версию пакета.");
    const result=transaction(db=>{
      if(current(db,line)?.id!==snapshotID?.id||choiceFor(db,line,input.session_id)?.event!==pendingDecision?.event)
        return deny("Во время оценки сменилось поручение. Сверь исходное сообщение.");
      return charge(db,line,root,input,risk,version,name,adapter);
    })??null;
    return result;
  }catch{return pre?deny(failed):null;}
}

// Mark completion only on a matching successful result of an already
// authorised merge. A failed push, a renamed branch or package close is not
// evidence of a finished task.
export function expectMerge(input,line){
  if(!idOK(input.tool_use_id)||!idOK(input.session_id)||nested(input))return;
  transaction(db=>{
    const pkg=current(db,line);
    if(pkg && !pkg.closed)db.prepare("INSERT OR IGNORE INTO completions VALUES(?,?,?,?)")
      .run(line,input.tool_use_id,input.session_id,pkg.id);
  });
}

function finishMerge(input,line){
  if(!idOK(input.tool_use_id)||!idOK(input.session_id)||nested(input))return;
  const r=input.tool_response;
  transaction(db=>{
    const match=db.prepare("DELETE FROM completions WHERE line=? AND call=? AND session=? RETURNING package")
      .get(line,input.tool_use_id,input.session_id);
    if(!match||!r)return;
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
    db.prepare("UPDATE packages SET closed=1,approval=NULL WHERE id=? AND line=?").run(match.package,line);
  });
}

export function reviewStatus(line){
  return transaction(db=>{
    const pkg=current(db,line);
    const state=pkg?db.prepare("SELECT previous,created FROM task_history WHERE line=? AND id=?").get(line,pkg.id):null;
    const last=pkg?db.prepare("SELECT kind FROM task_log WHERE line=? AND package=? ORDER BY rowid DESC LIMIT 1").get(line,pkg.id):null;
    const roles=pkg?db.prepare("SELECT role,extra,created FROM calls WHERE package=? ORDER BY rowid").all(pkg.id):[];
    return {package:pkg?.id??null,session:pkg?.owner??null,previous:state?.previous||null,pending:pkg?.version==="pending"&&!pkg.closed,boundary:last?.kind??null,risk:pkg?.risk,closed:Boolean(pkg?.closed),roles,
      total:db.prepare("SELECT COUNT(*) AS n FROM calls WHERE line=?").get(line).n};
  });
}

// Keep the hook synchronous. Unrelated tools perform no Git or SQLite I/O.
export function budgetHook(input,adapter,notice) {
  const kind=actionName(input);
  const event=input.hook_event_name;
  const launch=event==="PreToolUse" && (create.has(kind)||resume.has(kind)||bulk.has(kind));
  if(!launch && event!=="UserPromptSubmit" && event!=="PostToolUse" && event!=="PostToolUseFailure" &&
     !(event==="PostToolUse" && /\bmerge\b/.test(input.tool_input?.command??input.tool_input?.cmd??"")))return null;
  try {
    const root=reviewRoot(input.cwd);
    if(!root)return launch && (!input.cwd||!existsSync(input.cwd)) ? deny(failed) : null;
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
