// One account per registered line. Only the trusted host supplies the line key.
// Package, role and original version survive handoff, compaction and restarts.
import {createRequire} from "node:module";
import {createHash,randomBytes} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync,existsSync,lstatSync,mkdirSync,realpathSync} from "node:fs";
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
const nested=input=>Boolean(input.agent_id||input.parent_id||input.parent_session_id||input.is_subagent);
const idOK=value=>typeof value==="string" && /^[A-Za-z0-9._:-]{1,200}$/.test(value);

function ownerEvent(db,line,input,version){
  const text=String(input.prompt??"").trim();
  if(nested(input)||!text||input.synthetic||input.is_synthetic||input.source==="fork"||
    /^(?:<|Войди в смену\.?$|Stop hook feedback|This is an app-generated request)/i.test(text))return;
  const event=input.turn_id||input.prompt_id||input.tool_use_id||input.message_id||
    createHash("sha256").update(JSON.stringify([input.session_id,text])).digest("hex");
  if(!idOK(event))return;
  if(!db.prepare("INSERT OR IGNORE INTO events VALUES(?,?)").run(line,event).changes)return;
  const pkg=current(db,line);
  if(!pkg)return;
  const permission=/^Разрешаю одну дополнительную ревизию ([a-f0-9]{24}) (challenge|blind)$/i.exec(text);
  if(permission){
    if(pkg.id===permission[1] && !pkg.closed && version!=="unversioned")
      db.prepare("UPDATE packages SET approval=?,approval_version=?,until_ms=? WHERE id=?")
        .run(permission[2].toLowerCase(),version,Date.now()+900000,pkg.id);
    return;
  }
  // An ordinary request after completion is a fresh task, even in this window.
  // A new task during unfinished work needs an explicit owner boundary.
  if(pkg.closed || /^нов(?:ая задача|ое поручение)\s*[:—-]\s*\S/iu.test(text))
    db.prepare("DELETE FROM current WHERE line=?").run(line);
}

function charge(db,line,input,risk,version,kind){
  if(!idOK(input.tool_use_id)||!idOK(input.session_id))return deny(failed);
  if(nested(input))return deny("Вложенный запуск ревизии запрещён.");
  if(bulk.has(kind))return deny("Проверяющие запускаются по одному с учётом роли.");
  const params=input.tool_input??{};
  if(kind==="spawnagent" && params.fork_turns!=="none")return deny("Ревизорам нужны чистые сеансы.");
  const followup=resume.has(kind);
  let pkg=current(db,line);
  if(!pkg){
    if(followup)return deny("Повторное поручение требует отдельного решения владельца.");
    if(risk===null)return deny(failed);
    if(risk===0)return deny("Для зелёного пакета ревизоры не нужны.");
    const id=token();
    db.prepare("INSERT INTO packages(id,line,owner,risk,version) VALUES(?,?,?,?,?)")
      .run(id,line,input.session_id,risk,version);
    db.prepare("INSERT INTO current VALUES(?,?)").run(line,id);
    pkg=current(db,line);
  }
  if(pkg.closed)return deny("Пакет завершён. Следующий круг доступен по новому поручению владельца.");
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
export function reviewEvent(input,line,root) {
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
    const risk=pre && !nested(input) && !transaction(db=>current(db,line)) ? packageRisk(root) : null;
    if(pre && risk!==null && snapshot(root)!==version)return deny("Во время оценки изменился коммит. Сверь версию пакета.");
    return transaction(db=>pre?charge(db,line,input,risk,version,name):ownerEvent(db,line,input,version))??null;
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
    const roles=pkg?db.prepare("SELECT role,extra,created FROM calls WHERE package=? ORDER BY rowid").all(pkg.id):[];
    return {package:pkg?.id??null,risk:pkg?.risk,closed:Boolean(pkg?.closed),roles,
      total:db.prepare("SELECT COUNT(*) AS n FROM calls WHERE line=?").get(line).n};
  });
}

// Keep the hook synchronous. Unrelated tools perform no Git or SQLite I/O.
export function budgetHook(input) {
  const kind=actionName(input);
  const event=input.hook_event_name;
  const launch=event==="PreToolUse" && (create.has(kind)||resume.has(kind)||bulk.has(kind));
  if(!launch && event!=="UserPromptSubmit" &&
     !(event==="PostToolUse" && /\bmerge\b/.test(input.tool_input?.command??input.tool_input?.cmd??"")))return null;
  try {
    const root=reviewRoot(input.cwd);
    if(!root)return launch && (!input.cwd||!existsSync(input.cwd)) ? deny(failed) : null;
    return reviewEvent(input,lineId(root),root);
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
