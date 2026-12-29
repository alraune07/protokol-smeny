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
    if(rest&&!fresh(rest)&&! /^(?:спасибо|ок|хорошо|молодец|вс[её]|отлично|дальше не надо|можно закрыть)[.! ]*$/u.test(rest))
      return {kind:"uncertain"};
    return {kind:"accept",tag:addressed[0]??"",next:fresh(rest)?rest:""};
  }
  if(question||veto.test(first)||/^(?:продолж|додел|доработ|поправ|уточн|дополни|повтор|передел|ещ[её]|вернись|проверь (?:ещ[её]|снова)|правк|в (?:этом|том же)|по (?:этому|тому же)|как |где |почему |что |да[,.! ]*$|ок[.! ]*$|спасибо|continue|fix this|resume)/iu.test(s))
    return {kind:"keep"};
  const body=s.replace(/^[a-zа-яё]{1,6}[-‐‑–—]?\d{1,8}[\s.:—-]+/iu,"");
  if(fresh(body))return {kind:"request",next:s,tag};
  return {kind:"keep"};
}
function fresh(raw){
  const s=raw.replace(/^(?:(?:а |и )?(?:теперь|дальше|затем|ещ[её] отдельно|отдельно|следом|давай|пожалуйста|надо|нужно|прошу|сейчас)[, ]+)+/iu,"");
  const t=s;
  if(!s||/^(?:исправь|сделай|проверь|добавь|закончи|измени|поменяй|обнови)\s+(?:это|его|е[её]|их|там|тут|здесь|в н[её]м|в ней|в этом|в том же|снова|ещ[её]|только|те же|замечани|опечат|ошибк|предыдущ|остальн|так же|то же|также|как |правк)/iu.test(s))return false;
  if(/^(?:новая задача|новое поручение|следующ(?:ая задача|ее поручение)|другая задача|другое поручение|next task|new task)[\s:—-]+(?!повтор|продолж|уточн|поправ|заново|то же|снова|тот же|ещ[её]|в том же)[\p{L}\p{N}]/iu.test(t))return true;
  return /^(?:сделай|создай|подготовь|настрой|проверь|разберись|добавь|напиши|построй|подключи|перенеси|исправь|собери|открой|почини|проведи|внедри|разработай|составь|поставь|найди|установи|реализуй|обнови|сверь|разбери|запусти|обработай|сними|отрендери|смонтируй|начни|сравни|удали|выгрузи|приступи|перейди|сделать|собрать|проверить|подготовить|настроить|реализовать|create|build|implement|prepare|check|install|write|add|start)\s+[\p{L}\p{N}«"\/]/iu.test(t);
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

function ownerEvent(db,line,input,version,root,expected,adapter){
  const text=typeof input.prompt==="string"?input.prompt.trim():"";
  if(!direct(input,normal(text)))return;
  const ids=eventAddress(input);
  const client=eventClient(input,adapter);
  const event=primaryEvent(input,client);
  if(!ids||!event||!ids.includes(event))return;
  const pkg=current(db,line),prior=pkg?.id??"",stamp=Date.now();
  const state=db.prepare("SELECT tag,created FROM task_history WHERE line=? AND id=?").get(line,prior);
  const digest=hashEvent(normal(text));
  const seen=ids.some(id=>db.prepare("SELECT 1 FROM events WHERE line=? AND id=?").get(line,id)||
    db.prepare("SELECT 1 FROM owner_aliases WHERE line=? AND alias=?").get(line,id));
  const first=db.prepare("INSERT OR IGNORE INTO events VALUES(?,?)").run(line,event).changes;
  const claim=db.prepare("INSERT OR IGNORE INTO owner_aliases VALUES(?,?,?)");
  for(const id of ids)claim.run(line,id,event);
  if(!first)return;
  let action=classifyOwner(text);
  const target=action.tag??"";
  function note(kind,next=null){
    db.prepare("INSERT INTO owner_receipts VALUES(?,?,?,?,?,?,?,?)")
      .run(line,event,input.session_id,prior,target,digest,kind,next);
    if(kind!=="keep")db.prepare("INSERT INTO task_log VALUES(?,?,?,?,?,?)")
      .run(line,event,prior||next||"",kind,digest,stamp);
  }
  if(seen)return note("replay");
  const pending=db.prepare("SELECT * FROM owner_questions WHERE line=?").get(line);
  if(pending)db.prepare("DELETE FROM owner_questions WHERE line=?").run(line);
  if(prior!==expected||!matchesGeneration(input,prior,line))return note("ambiguous");
  const permission=/^Разрешаю одну дополнительную ревизию ([a-f0-9]{24}) (challenge|blind)$/i.exec(text);
  const currentAnswer=confirmsCurrent(text);
  if(!pending&&!currentAnswer&&action.kind==="keep"&&!permission)return note("keep");
  const createdBy=db.prepare("SELECT client FROM owner_clients WHERE line=? AND package=?").get(line,prior);
  if(createdBy&&client!==createdBy.client)return note("ambiguous");
  const inherited=inheritedCharge(db,line,pkg,state);
  const existedBy=state?state.created:inherited?.at;
  const route=pkg?recipient(root,pkg,client,existedBy):null;
  const local=route?.session===input.session_id;
  if(!pending&&currentAnswer&&inherited&&local&&route.transferred&&route.ordinary&&!pkg.closed){
    // No implicit tag and no compound grant. Accept only the current result.
    action={kind:"accept",confirmed:true};
  }else if(pending&&currentAnswer){
    if(!local||!pkg||pkg.closed||pending.package!==prior||pending.session!==input.session_id||
       pending.client!==client||pending.route!==route.key||pending.event===event||
       stamp<pending.created||stamp-pending.created>900000)return note("ambiguous");
    action={kind:"accept",confirmed:true};
  }
  if(action.kind==="keep"&&!permission)return note("keep");
  if(action.kind==="uncertain")return note("ambiguous");
  const terminal=action.kind==="accept"||action.kind==="cancel";
  const request=action.next;
  const fingerprint=request?hashEvent(request.replace(/[\s.!]+$/gu,"")):"";
  const known=db.prepare("SELECT coalesce(r.session,p.owner) AS session FROM task_log t "+
    "LEFT JOIN owner_receipts r ON r.line=t.line AND r.event=t.event "+
    "LEFT JOIN packages p ON p.line=t.line AND p.id=t.package "+
    "WHERE t.line=? AND t.digest=? AND t.kind IN ('accept','cancel') ORDER BY t.rowid DESC LIMIT 1").get(line,digest);
  const sameSender=!pkg||input.session_id===pkg.owner;
  if(pkg&&terminal&&known&&!local)return note("replay");
  if(pkg&&(!pkg.closed||terminal||permission)&&!local)return note("ambiguous");
  if(permission){
    if(pkg?.id===permission[1]&&!pkg.closed&&version!=="unversioned"&&pkg.version!=="pending")
      db.prepare("UPDATE packages SET approval=?,approval_version=?,until_ms=? WHERE id=?")
        .run(permission[2].toLowerCase(),version,Date.now()+900000,pkg.id);
    return note("permission");
  }
  if(terminal){
    if(!pkg||pkg.closed)return note("ambiguous");
    if(target&&(!state?.tag||taskTag(state.tag)!==target))return note("ambiguous");
    if(request&&taskTag(request)&&taskTag(request)===taskTag(state?.tag??""))
      return note("ambiguous");
    // A native event in the sole verified successor after this task began
    // can acknowledge this generation. Untrusted target fields cannot.
    const handoff=local&&route.transferred&&route.ordinary&&(!createdBy||createdBy.client===client);
    if(known&&!action.confirmed&&!handoff&&(!target||known.session!==input.session_id||!sameSender)){
      if(action.kind==="accept"&&!request&&!target){
        db.prepare("INSERT INTO owner_questions VALUES(?,?,?,?,?,?,?)")
          .run(line,prior,input.session_id,client,route.key,event,stamp);
        note("ambiguous");return clarification;
      }
      return note("ambiguous");
    }
  }else if(pkg&&!pkg.closed){
    return note("continue");
  }
  if(request&&scopes(request).length>1)return note("ambiguous");
  if(request&&pkg?.closed&&!local&&db.prepare("SELECT 1 FROM task_history WHERE line=? AND fingerprint=?").get(line,fingerprint))
    return note("ambiguous");
  if(pkg&&(terminal||permission||local)){
    const live=recipient(root,pkg,client,existedBy);
    if(!live||live.session!==input.session_id||live.key!==route.key)return note("ambiguous");
  }
  if(terminal){
    const changed=db.prepare("UPDATE packages SET closed=1,approval=NULL,approval_version=NULL,until_ms=NULL WHERE id=? AND line=? AND closed=0")
      .run(prior,line).changes;
    if(changed!==1)throw Error("stale task");
  }
  if(!request)return note(action.kind);
  const id=token();
  db.prepare("INSERT INTO packages(id,line,owner,risk,version) VALUES(?,?,?,?,?)").run(id,line,input.session_id,0,"pending");
  db.prepare("INSERT INTO task_history VALUES(?,?,?,?,?,?,?)").run(line,id,prior,fingerprint,event,taskTag(request),stamp);
  db.prepare("INSERT INTO owner_clients VALUES(?,?,?)").run(line,id,client);
  db.prepare("INSERT INTO current VALUES(?,?) ON CONFLICT(line) DO UPDATE SET package=excluded.package").run(line,id);
  note(terminal?action.kind:"begin",id);
}

function charge(db,line,input,risk,version,kind){
  if(!idOK(input.tool_use_id)||!idOK(input.session_id))return deny(failed);
  if(nested(input))return deny("Вложенный запуск ревизии запрещён.");
  if(bulk.has(kind))return deny("Проверяющие запускаются по одному с учётом роли.");
  const params=input.tool_input??{};
  if(kind==="spawnagent" && params.fork_turns!=="none")return deny("Ревизорам нужны чистые сеансы.");
  const followup=resume.has(kind);
  let pkg=current(db,line);
  if(pkg?.closed)return deny("Поручение завершено. Продолжение и уточнение не открывают новый круг. При неясности уточни у владельца только границу поручений.");
  if(!pkg || pkg.version==="pending"){
    if(followup)return deny("Повторное поручение требует отдельного решения владельца.");
    if(risk===null)return deny(failed);
    if(risk===0)return deny("Для зелёного пакета ревизоры не нужны.");
    if(pkg){
      db.prepare("UPDATE packages SET risk=?,version=? WHERE id=? AND line=? AND version='pending'").run(risk,version,pkg.id,line);
    }else{
      const id=token();
      db.prepare("INSERT INTO packages(id,line,owner,risk,version) VALUES(?,?,?,?,?)")
        .run(id,line,input.session_id,risk,version);
      db.prepare("INSERT INTO current VALUES(?,?)").run(line,id);
    }
    pkg=current(db,line);
  }
  const seen=db.prepare("SELECT role FROM calls WHERE package=? AND extra=0").all(pkg.id);
  const taken=new Set(seen.map(item=>item.role));
  const named=[params.task_name,params.name,params.subagent_type,params.description].filter(Boolean).join(" ");
  const requested=/blind|слеп/iu.test(named)?"blind":/challenge|опроверг/iu.test(named)?"challenge":null;
  const role=requested??(followup?pkg.approval:roles.find(r=>!taken.has(r)));
  const extra=Boolean(pkg.approval && pkg.approval===role && pkg.until_ms>Date.now() && pkg.approval_version===version);
  if(!extra && (followup||pkg.version!==version||!roles.slice(0,pkg.risk).includes(role)||taken.has(role))){
    return deny("Круг ревизии исчерпан или роль не предусмотрена. После исправления выполни тесты. Пакет "+pkg.id);
  }
  db.prepare("INSERT INTO calls VALUES(?,?,?,?,?,?,?)")
    .run(line,input.tool_use_id,pkg.id,role,Number(extra),version,Date.now());
  if(extra)db.prepare("UPDATE packages SET approval=NULL,until_ms=NULL WHERE id=?").run(pkg.id);
  return null;
}

// This function never starts a model. A denial is an explicit protocol reply.
// The caller supplies the registered line, never a value from tool_input.
export function reviewEvent(input,line,root,adapter,notice) {
  const event=input.hook_event_name;
  const name=actionName(input);
  const pre=event==="PreToolUse" && (create.has(name)||resume.has(name)||bulk.has(name));
  const owner=event==="UserPromptSubmit" && !nested(input);
  if(event==="PostToolUse" && /\bmerge\b/.test(input.tool_input?.command??input.tool_input?.cmd??"")){
    try {finishMerge(input,line);} catch { /* No fresh allowance if the receipt is unknown. */ }
  }
  if(!pre&&!owner)return null;
  try {
    if(!line||!root)throw Error("unbound project");
    const version=pre || /^Разрешаю одну дополнительную ревизию/iu.test(input.prompt??"") ? snapshot(root) : "";
    // Repeated calls take the original role ceiling. A different branch or
    // narrower later diff must not buy another round.
    const snapshotID=(owner||pre&&!nested(input))?transaction(db=>current(db,line)):null;
    const risk=pre&&!nested(input)&&(!snapshotID||snapshotID.version==="pending")?packageRisk(root):null;
    if(pre && risk!==null && snapshot(root)!==version)return deny("Во время оценки изменился коммит. Сверь версию пакета.");
    const result=transaction(db=>{
      if(pre&&!nested(input)&&current(db,line)?.id!==snapshotID?.id)
        return deny("Во время оценки сменилось поручение. Сверь исходное сообщение.");
      return pre?charge(db,line,input,risk,version,name):ownerEvent(db,line,input,version,root,snapshotID?.id??"",adapter);
    })??null;
    if(owner&&typeof result==="string"){notice?.(result);return null;}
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
  if(!launch && event!=="UserPromptSubmit" &&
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
