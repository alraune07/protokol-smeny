// Read-only project adapter. Project data never chooses an executable or a host file.
import {readFileSync,readdirSync,lstatSync,realpathSync,existsSync} from "node:fs";
import {join,resolve,relative,isAbsolute,dirname} from "node:path";
import {homedir} from "node:os";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {найтиНастройки} from "./nastroyki.mjs";
import {путьДокумента} from "./chistka.mjs";
import {auditDebts} from "./debt-guard.mjs";
const sha=s=>createHash("sha256").update(s).digest("hex");
const physical=p=>realpathSync.native(p);
const limit=8*1024*1024;
function requireValue(ok){if(!ok)throw Error("invalid debt input")}
function readFile(path){
 const st=lstatSync(path);
 requireValue(st.isFile()&&st.nlink===1&&!relative(physical(path),resolve(path))&&st.size<=limit);
 const buf=readFileSync(path);requireValue(buf.length===st.size);
 return new TextDecoder("utf8",{fatal:true}).decode(buf);
}
export function debtKey(root){
 const p=physical(root);return sha(process.platform==="win32"?p.toLowerCase():p);
}
export const debtHome=(root,home=homedir())=>join(home,".config/protokol-smeny/debts",debtKey(root));
function external(dir,name){
 const path=join(dir,name);
 try{return JSON.parse(readFile(path))}
 catch(e){if(e.code==="ENOENT"&&!existsSync(path))return undefined;throw e}
}
function select(root,profile){
 const cfg=profile?.настройки||{};
 const reg=cfg.долги||"docs/DOLGI.md";
 const paths=[cfg.план||"docs/PLAN.md",cfg.книга_решений||"docs/DECISIONS.md",cfg.передача||"docs/HANDOFF.md",cfg.журнал||"zhurnal-smeny.md"];
 return {registers:[{name:reg,path:reg}],sources:[...new Set(paths.filter(s=>s!==reg))].map(path=>({name:path,path,local:path===paths[3]&&!paths.slice(0,3).includes(path)}))};
}
function loadDoc(root,spec,commit){
 const {path,name,scope="debt"}=spec;
 requireValue(typeof path==="string"&&typeof name==="string"&&!isAbsolute(path)&&
  !/[:\\\p{C}]/u.test(path)&&path.split("/").every(x=>x&&!x.startsWith("."))&&/\.md$/i.test(path));
 const file=путьДокумента(root,path);
 requireValue(file&&relative(root,file).replaceAll("\\","/")===path);
 if(commit){
  requireValue(/^[0-9a-f]{40}$/.test(commit));
  const options={cwd:root,windowsHide:true,stdio:["ignore","pipe","ignore"],maxBuffer:limit,timeout:5000,
   env:{...process.env,GIT_NO_REPLACE_OBJECTS:"1",GIT_ALLOW_PROTOCOL:"",GIT_NO_LAZY_FETCH:"1",GIT_TERMINAL_PROMPT:"0"}};
  const git=(...args)=>execFileSync("git",["--no-optional-locks","--literal-pathspecs",...args],{...options,windowsHide:true});
  const entry=/^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(git("ls-tree","-z",commit,"--",path).toString());
  requireValue(entry&&entry[2]===path);
  return {name,scope,text:new TextDecoder("utf8",{fatal:true}).decode(git("cat-file","blob",entry[1]))};
 }
 return {name,scope,text:readFile(file)};
}
function tableEntries(doc,template){
 if(!template)return;
 requireValue(["statusLast","revision","measurement","leadingStatus"].includes(template));
 const out=[];
 for(const [i,row] of doc.text.split(/\r\n?|\n/).entries()){
  const m=/^\s*\|\s*([\p{L}]{1,12}-?\d{1,9}[\p{L}]?)\s*\|/u.exec(row);
  if(!m)continue;
  const cells=row.split("|").map(s=>s.trim());if(!cells.at(-1))cells.pop();
  const title=cells[2].replace(/~~.*?~~/g,"").trim();
  const clean=row.replace(/~~.*?~~/g,"");
  const status=cells.at(-1).replace(/~~.*?~~/g,"").trim(), revision=template==="revision";
  const marks=[...row.replace(/~~.*?~~/g,"").matchAll(/\*\*\[([^\]]+)\]\*\*/gu)]
   .filter(m=>/ЗАКРЫТ|РЕШЕНО|СНЯТО|СДЕЛАНО|ОТМЕНЕНО|ИСПРАВЛЕНО|ЧАСТИЧНО|НАПОЛОВИНУ/iu.test(m[1])&&
    !/(?:^|\s)(?:НЕ|НЕТ|БУДЕТ|БУДУТ|ПЛАНИРУЕТСЯ|НУЖНО|НАДО|ТРЕБУЕТСЯ)\s/iu.test(m[1].split(/[,;—]/)[0]));
  const mark=marks.at(-1)?.[0];
  const partial=s=>/частичн|наполовину|не закрыт|жив[оы].{0,3} оста[её]т|оста[её]тся жив|^✅\s*\**шаг(?!\p{L})/iu.test(s);
  const negative=/(?:^|[^\p{L}])(?:не\s+(?:закрыт|выполнен|снят|заверш[её]н|сделан|готов)|нет\s+(?:подтверждения|улики)|остаток\s+открыт|❌|ещ[её]\s+открыт)/iu;
  const incomplete=(s)=>negative.test(s)||/частичн|наполовину|не\s+до\s+конца/iu.test(s);
  const primary=revision?title:template==="measurement"?clean:status;
  const heading=primary.split(/[;\n]|(?: — |: )/u)[0].slice(0,120);
  const veto=incomplete(primary.replace(/[*_~\x60]/gu,""))||incomplete(heading)||!!mark&&incomplete(mark)||/^\s*✅\s*(?:\*\*)?(?:шаг|этап)\s*\d/iu.test(primary);
  // The Station's native register uses an explicit terminal prefix.
  // A later check mark can describe a single step, not the entire row.
  const closed=template==="leadingStatus"?
   /^✅\s*ЗАКРЫТ(?:О|А|Ы)?(?:\s|[.:,;]|$)/iu.test(status.replace(/^[\s*~]+/u,''))&&!incomplete(status.split(/\s+·\s*было\s*:/iu)[0].replace(/[*_`~]/gu,'')):
   !veto&&(template==="measurement"?/✅[^|]{0,40}(?:СНЯТ|закрыт)/iu.test(clean.slice(0,400)):
   revision?(!/(?:^\**✅\s*\**шаг(?!\p{L})|^✅\s*(?:закрыто\s+)?частичн|жив[оы].{0,3} оста[её]т|оста[её]тся жив)/iu.test(title)&&(/^✅/.test(title)||!!mark&&(!partial(mark)||/целиком/iu.test(mark)))):
    !/^(?:живой|открыт)/iu.test(status)&&!partial(status)&&
      (/^(?:закрыто|отозван)/iu.test(status)||/✅|\[ЗАКРЫТ/iu.test(status)));
  // Keep the entire row in the fingerprint. Evidence must be a distinct
  // excerpt, never a copy of the label or an isolated completion mark.
  const measurement=template==="measurement";
  const evidence=measurement?clean.slice(m[0].length,400):revision?mark||title:status;
  const claimed=[...evidence.matchAll(/улика\s*:\s*([^)|]*)/giu)];
  const proof=claimed.length?(claimed.length===1?claimed[0][1].trim():""):evidence.match(/(?:#\d+|\b[a-f0-9]{7,40}\b|\d{1,2}\.\d{2}(?:\.\d{2,4})?|[А-ЯЁ]{1,6}-\d+|улика:\s*[^|)]+)/iu)?.[0]
    ??(measurement||revision?evidence.match(/(?:СНЯТ|ЗАКРЫТ[АО]?|СДЕЛАНО)\s+([^|]{8,90})/iu)?.[1]:"")
    ??"";
  out.push({key:m[1],label:row.slice(m[0].length).trim(),line:i+1,closed,
    scope:template==="revision"&&/^[ABC]\d/.test(m[1])?"defect":doc.scope,
    proof:closed?proof:""});
 }
 doc.entries=out;
}
function panelData(cfg,project,dir){
 if(!cfg.panel)return external(dir,"panel.json");
 const id=cfg.panel;
 requireValue(/^[a-z0-9_-]{1,60}$/.test(id));
 const folder=process.env.PANEL_DANNYE||(process.platform==="win32"?"C:/Users/Public/panel-pobedy":null);
 if(!folder||!isAbsolute(folder))return;
 const file=join(folder,id+".json");
 if(!existsSync(file))return;
 const raw=readFile(file),data=JSON.parse(raw);
 requireValue(typeof data.sobrano==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(data.sobrano)&&
    Number.isFinite(Date.parse(data.sobrano))&&new Date(data.sobrano.slice(0,10)+"T00:00:00Z").toISOString().slice(0,10)===data.sobrano.slice(0,10));
 requireValue(data.liniya===id&&Array.isArray(data.istochniki));
 const panel={project,total:0,open:[],partial:!data.istochniki.length||data.istochniki.some(x=>x.ok!==true)};
 panel.closed={}; const counts={debt:0,defect:0},states=new Map();
 const summary=[],shownRows=[];
 const visible=new Map(),shown=new Set();
 panel.shownClosed=[];
 const rowId=r=>JSON.stringify([r.name,r.key,r.scope]);
 let short=false;
 for(const [field,scope] of [["dolgi","debt"],["dyry","defect"]]){
  const block=data[field];if(!block){if(cfg.registers.some(r=>(r.scope||"debt")===scope||r.table==="revision"))panel.partial=true;continue;}
  const registers=cfg.registers.filter(x=>(x.scope||"debt")===scope||x.table==="revision");
  if(!registers.length&&!cfg.extraSources?.length){if((block.zakryto??0)!==0||block.zhivyh!==0||(block.neyasno??0)!==0||(block.chastichno??0)!==0||!Array.isArray(block.spisok)||block.spisok.length)panel.partial=true;continue;}
  requireValue(Number.isSafeInteger(block.zhivyh)&&block.zhivyh>=0&&Array.isArray(block.spisok)&&
    Number.isSafeInteger(block.neyasno??0)&&(block.neyasno??0)>=0);
  const unknown=block.neyasno??0,partial=block.chastichno??0;
  requireValue(Number.isSafeInteger(partial)&&partial>=0&&Number.isSafeInteger(block.zakryto??0)&&(block.zakryto??0)>=0);
  const live=block.zhivyh-(cfg.separatePartial===true?0:partial);
  requireValue(live>=0);
  const n=live+unknown+partial;
  requireValue(Number.isSafeInteger(n)&&n>=0);panel.total+=n;
  const rows=block.spisok.filter(x=>x.status!=="zakryt");
  for(const [state,count] of [["zhiv",live],["neyasno",unknown],["chastichno",partial],["zakryt",block.zakryto??0]]){
    if(block.spisok.filter(x=>x.status===state).length>count)panel.partial=true;
  }
  panel.closed[scope]=block.zakryto??0; counts[scope]=n; summary.push([scope,live,unknown,partial,block.zakryto??0]);
  for(const [status,count] of Object.entries({zhiv:live,neyasno:unknown,chastichno:partial}))states.set(scope+' '+status,count);
  if(rows.length<n)short=true;
  if(rows.length>n)panel.partial=true;
  for(const x of block.spisok){
   requireValue(typeof x.id==="string"&&x.id.trim()&&["zhiv","chastichno","neyasno","zakryt"].includes(x.status));
   const reg=registers.find(r=>r.prefix&&String(x.id).startsWith(r.prefix))||(registers.length===1?registers[0]:null);
   const row={name:reg?.name??"?",key:reg?.table==="measurement"?String(x.id).replace(/^zamer-/,"").toUpperCase():reg?.prefix&&["statusLast","leadingStatus"].includes(reg.table)?String(x.id).replace(/^(\p{L}+)(\d)/u,"$1-$2"):x.id,scope};
   const identity=rowId(row);shownRows.push([identity,x.status,x.nazvanie??null]);
   requireValue(!shown.has(identity));shown.add(identity);
   if(x.status==="zakryt"){panel.shownClosed.push(row);continue}
   panel.open.push({...row,status:x.status});
   visible.set(identity,x);
  }
 }
 // The display may be a short list. A second artifact produced by its
 // collector is authoritative only for that same run and exact display.
 panel.presentation=sha(JSON.stringify([summary,shownRows.sort()]));
 const independent=cfg.extraSources?.length?external(dir,"panel-extras.json"):undefined;
  let receipt;
 if(short){
   const hashed="panel-full-"+sha(raw)+".json";
   const value=external(dir,hashed);
   receipt=value===undefined?external(dir,"panel-full.json"):value;
   if(value!==undefined)requireValue(value&&typeof value==="object");
 }
 if(!receipt&&!short&&cfg.extraSources?.length){
   receipt={schema:1,project,sobrano:data.sobrano,displaySha256:sha(raw),open:panel.open,extras:independent?.items};
 }
 if(!receipt){
   if(short||cfg.extraSources?.length)panel.partial=true;
   return panel;
 }
 requireValue(receipt.schema===1&&receipt.project===project&&receipt.displaySha256===sha(raw)&&
   typeof data.sobrano==="string"&&data.sobrano===receipt.sobrano&&Number.isFinite(Date.parse(data.sobrano))&&
   Array.isArray(receipt.open)&&receipt.open.length===panel.total);
 if(short)panel.presentation=sha(JSON.stringify([panel.presentation,
   receipt.open.map(x=>[rowId(x),x.status]).sort()]));
 const full=new Map();
 for(const x of receipt.open){
   requireValue(typeof x.name==="string"&&x.name.trim()&&typeof x.key==="string"&&x.key.trim()&&
     ["debt","defect"].includes(x.scope)&&!full.has(rowId(x)));
   const which=x.scope+' '+x.status;
   requireValue(states.has(which)&&(!visible.has(rowId(x))||visible.get(rowId(x)).status===x.status));
   states.set(which,states.get(which)-1);
   full.set(rowId(x),x); counts[x.scope]--;
 }
 requireValue([...states.values()].every(n=>n===0)&&counts.debt===0&&counts.defect===0&&[...visible.keys()].every(k=>full.has(k)));
 // Independently enrolled supplementary inputs (owner questions, computed
 // display indicators). Never drop an unknown key just because it is extra.
 const extras=receipt.extras??[];
 requireValue(Array.isArray(extras));
 const expected=new Set(cfg.extraSources??[]);
 const sources=new Set();
 if(expected.size)requireValue(independent?.project===project&&independent.schema===1&&
    typeof independent.review==="string"&&independent.review.trim().length>=12&&Array.isArray(independent.items));
 const extraMap=new Map((independent?.items??[]).map(x=>[rowId(x),x]));
 requireValue(extraMap.size===(independent?.items??[]).length);
 for(const x of extras){
   const k=rowId(x);
   const proof=extraMap.get(k);
   requireValue(proof&&proof.title===x.title&&proof.evidence===x.evidence&&proof.source===x.source&&
     expected.has(x.source)&&x.source&&Array.isArray(cfg.extraSources)&&full.has(k)&&
     visible.has(k)&&typeof x.evidence==="string"&&x.evidence.trim().length>=12&&
     typeof x.title==="string"&&x.title.trim()&&x.title===visible.get(k).nazvanie);
   full.delete(k);extraMap.delete(k);sources.add(x.source);
 }
 requireValue(extraMap.size===0&&[...expected].every(k=>sources.has(k)));
 panel.additional=extras;
 panel.open=[...full.values()];
 panel.total=panel.open.length;
 return panel;
}
export function inspectDebts(cwd,{home=homedir(),commit,resumeApproval}={}){
 try{
  const profile=найтиНастройки(cwd),root=physical(profile.есть?profile.корень:cwd);
  const project=debtKey(root),dir=debtHome(root,home);
  requireValue(relative(root,dir).startsWith(".."+(process.platform==="win32"?"\\":"/"))||isAbsolute(relative(root,dir)));
  const config=external(dir,"config.json");
  if(!config&&!profile.есть&&!["previous.json","observed.json","current.json"].some(n=>existsSync(join(dir,n))))return {active:false,ok:false,issues:[]};
  const cfg=config||select(root,profile);
  if(commit&&relative(physical(cwd),root))throw Error("different root");
  const installed=external(dir,"current.json");
  if(installed===undefined&&existsSync(dir)){
    const restoring=typeof resumeApproval==="string"&&/^[a-f0-9]{64}$/.test(resumeApproval)&&
      existsSync(join(dir,"candidate-"+resumeApproval+".json"));
    requireValue(restoring||!readdirSync(dir).some(x=>/^history-(?:initial|[0-9a-f]{64})\.json$/i.test(x)));
  }
  if(installed!==undefined)requireValue(installed?.schema===1&&installed.project===project&&installed.previous?.checksum&&
     installed.previous.project===project&&installed.previous.checksum===installed.review?.baseline&&installed.review.project===project&&
     installed.review.schema===1&&typeof installed.review.review==="string"&&installed.review.review.trim().length>=12&&
     Array.isArray(installed.review.reviewers)&&installed.review.reviewers.length===2&&
     installed.review.reviewers.every(id=>typeof id==="string"&&/^[a-z0-9_-]{8,128}$/i.test(id))&&
     new Set(installed.review.reviewers.map(id=>id.toLowerCase())).size===2);
  const approved=installed?.previous??external(dir,"previous.json");
  const known=approved!==undefined;
  if(!commit&&cfg.reference==="origin/main"){
   commit=execFileSync("git",["--no-optional-locks","-C",root,"rev-parse","--verify","refs/remotes/origin/main"],
    {encoding:"utf8",timeout:4000,windowsHide:true,env:{...process.env,GIT_NO_LAZY_FETCH:"1",GIT_ALLOW_PROTOCOL:"",GIT_NO_REPLACE_OBJECTS:"1"}}).trim();
   requireValue(/^[a-f0-9]{40}$/.test(commit));
  }
  requireValue(!profile.ошибка&&(!config||config.project===project)&&cfg.registers?.length&&cfg.sources?.length&&cfg.registers.length+cfg.sources.length<=60);
  const decisions=external(dir,"decisions.json")??[];
  requireValue(approved!==null);
  const previous=approved===undefined?external(dir,"observed.json"):approved;
  requireValue(previous!==null);
  const failures=[];let budget=32*1024*1024;
  function doc(spec,register){
   try{
    const x=loadDoc(root,spec,!register&&spec.local===true?undefined:commit);
    budget-=Buffer.byteLength(x.text);requireValue(budget>=0);
    if(register)tableEntries(x,spec.table);
    return x;
   }catch{
    failures.push({code:register?"register-unavailable":"source-unavailable",name:spec.name});
    return {name:spec.name,text:""};
   }
  }
  const registers=cfg.registers.map(s=>doc(s,true));
  const sources=cfg.sources.map(s=>doc(s,false));
  const panel=panelData(cfg,project,dir);
  const audit=auditDebts({project,registers,sources,previous,panel,decisions,initial:previous===undefined});
  const issues=[...failures,...audit.issues];
  if(audit.snapshot&&panel?.closed){
    for(const [scope,count] of Object.entries(panel.closed))
      if(audit.snapshot.rows.filter(x=>x.scope===scope&&x.closed).length!==count)
        issues.push({code:'closed-count-mismatch',scope});
  }
  if(installed&&installed.review?.presentation!==(panel?.presentation??null))issues.push({code:"panel-changed"});
  if(!known&&previous!==undefined)issues.push({code:"baseline-required"});
  if(config?.historyPending)issues.push({code:"history-pending"});
  if(audit.snapshot&&audit.snapshot.rows.length===0)issues.push({code:"no-entries"});
  if(!config&&known&&!profile.есть)issues.push({code:"registration-lost"});
  // Pending history stays visible. Its only release exception is an exact,
  // independently accepted list of older unresolved signals. No new or
  // changed text, register ID, state, panel discrepancy or missing source.
  const pending=config?.historyPending===true&&known?(installed?.review??external(dir,"pending.json")):undefined;
  const eligible=new Set();
  if(config?.historyPending===true&&!pending&&previous){
    const active=new Set(previous.signals);
    for(const x of issues){
     if(x.code==="review-source"&&active.has(x.signal))eligible.add(x);
     if(["missing-proof","review-evidence"].includes(x.code)){
       const current=audit.snapshot?.rows.find(r=>r.name===x.name&&r.line===x.line&&r.closed);
       if(current&&previous.rows.some(r=>r.name===x.name&&r.key===current.key&&r.closed&&r.fingerprint===current.fingerprint))eligible.add(x);
     }
    }
  }
  const carried=new Set();
  if(pending!==undefined){
    requireValue(pending.schema===1&&pending.project===project&&pending.baseline===approved.checksum&&
      Array.isArray(pending.signals)&&Array.isArray(pending.evidence)&&
      typeof pending.review==="string"&&pending.review.trim().length>=12);
    const oldSignals=new Set(approved.signals);
    for(const s of pending.signals){
      requireValue(oldSignals.has(s)&&!carried.has(s));
      carried.add(s);
    }
    const old=new Map(approved.rows.map(r=>[JSON.stringify([r.name,r.key]),r]));
    for(const e of pending.evidence){
      const prior=old.get(JSON.stringify([e.name,e.key]));
      requireValue(prior?.closed&&prior.fingerprint===e.fingerprint);
      const current=audit.snapshot.rows.find(r=>r.name===e.name&&r.key===e.key);
      if(current?.fingerprint===prior.fingerprint&&current.closed)carried.add(JSON.stringify([current.name,current.line]));
    }
  }
  const blockers=issues.filter(x=>{
    if(!pending)return true;
    if(x.code==="history-pending")return false;
    if(x.code==="review-source")return !carried.has(x.signal);
    if(["missing-proof","review-evidence"].includes(x.code))return !carried.has(JSON.stringify([x.name,x.line]));
    return true;
  });
  const offerBlockers=blockers.filter(x=>x.code!=="baseline-required"&&x.code!=="history-pending"&&x.code!=="panel-changed"&&!eligible.has(x));
  return {active:true,known,observed:previous!==undefined,project,presentation:panel?.presentation??null,ok:!issues.length&&audit.ok,currentReady:!!(!resumeApproval&&known&&audit.snapshot&&!blockers.length),issues,blockers,offerBlockers,snapshot:audit.snapshot};
 }catch{return {active:true,ok:false,issues:[{code:"invalid-adapter-input"}]}}
}
export function debtSummary(cwd){
 const check=inspectDebts(cwd);
 if(!check.active)return "";
 const lost=check.issues.filter(i=>["lost","reused","changed","register-unavailable","duplicate","source-lost","panel-missing"].includes(i.code));
 const state=check.ok?"сверены":("нужна сверка, сигналов "+check.issues.length+", расхождений "+lost.length);
 return "Долги · "+state+(check.known?"":" · нет принятого снимка")+". Проверь scripts/debts.mjs. Не принимай отсутствие записи за закрытие.";
}

export function checkDebtRelease(root,commit,{home=homedir()}={}){
 // Read-only checks, initialisation and recovery remain available. Release
 // requires positive proof for this exact revision, not absence of a known error.
 const report=inspectDebts(root,{home,commit});
 if(!report.active || !report.known || !report.snapshot || !report.currentReady){
  const codes=[...new Set((report.issues??[]).map(x=>x.code))];
  if(!report.known)codes.unshift("approved-baseline-required");
  throw Error("Долги не приняты. "+codes.join(", ")+". Проверь scripts/debts.mjs --json.");
 }
}
