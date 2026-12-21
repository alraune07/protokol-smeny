// Read-only project adapter. Project data never chooses an executable or a host file.
import {readFileSync,lstatSync,realpathSync,existsSync} from "node:fs";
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
  const git=(...args)=>execFileSync("git",["--no-optional-locks","--literal-pathspecs",...args],options);
  const entry=/^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(git("ls-tree","-z",commit,"--",path).toString());
  requireValue(entry&&entry[2]===path);
  return {name,scope,text:new TextDecoder("utf8",{fatal:true}).decode(git("cat-file","blob",entry[1]))};
 }
 return {name,scope,text:readFile(file)};
}
function tableEntries(doc,template){
 if(!template)return;
 requireValue(["statusLast","revision","measurement"].includes(template));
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
  const closed=!veto&&(template==="measurement"?/✅[^|]{0,40}(?:СНЯТ|закрыт)/iu.test(clean.slice(0,400)):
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
 const data=external(folder,id+".json");if(!data)return;
 requireValue(data.liniya===id&&Array.isArray(data.istochniki));
 const panel={project,total:0,open:[],partial:!data.istochniki.length||data.istochniki.some(x=>x.ok===false)};
 for(const [field,scope] of [["dolgi","debt"],["dyry","defect"]]){
  const block=data[field];if(!block){if(cfg.registers.some(r=>(r.scope||"debt")===scope||r.table==="revision"))panel.partial=true;continue;}
  const registers=cfg.registers.filter(x=>(x.scope||"debt")===scope||x.table==="revision");
  if(!registers.length){if(block.zhivyh||block.spisok?.length)panel.partial=true;continue;}
  requireValue(Number.isSafeInteger(block.zhivyh)&&Array.isArray(block.spisok));
  const n=block.zhivyh+(block.neyasno??0);
  requireValue(Number.isSafeInteger(n)&&n>=0);panel.total+=n;
  const rows=block.spisok.filter(x=>x.status!=="zakryt");
  if(rows.length!==n)panel.partial=true;
  for(const x of rows){
   const reg=registers.find(r=>r.prefix&&String(x.id).startsWith(r.prefix))||(registers.length===1?registers[0]:null);
   panel.open.push({name:reg?.name??"?",key:reg?.table==="measurement"?String(x.id).replace(/^zamer-/,"").toUpperCase():reg?.prefix&&reg.table==="statusLast"?String(x.id).replace(/^(\p{L}+)(\d)/u,"$1-$2"):x.id,scope});
  }
 }
 return panel;
}
export function inspectDebts(cwd,{home=homedir(),commit}={}){
 try{
  const profile=найтиНастройки(cwd),root=physical(profile.есть?profile.корень:cwd);
  const project=debtKey(root),dir=debtHome(root,home);
  requireValue(relative(root,dir).startsWith(".."+(process.platform==="win32"?"\\":"/"))||isAbsolute(relative(root,dir)));
  const config=external(dir,"config.json");
  if(!config&&!profile.есть&&!existsSync(join(dir,"previous.json"))&&!existsSync(join(dir,"observed.json")))return {active:false,ok:false,issues:[]};
  const cfg=config||select(root,profile);
  if(commit&&relative(physical(cwd),root))throw Error("different root");
  const known=external(dir,"previous.json")!==undefined;
  if(!commit&&cfg.reference==="origin/main"){
   commit=execFileSync("git",["--no-optional-locks","-C",root,"rev-parse","--verify","refs/remotes/origin/main"],
    {encoding:"utf8",timeout:4000,windowsHide:true,env:{...process.env,GIT_NO_LAZY_FETCH:"1",GIT_ALLOW_PROTOCOL:"",GIT_NO_REPLACE_OBJECTS:"1"}}).trim();
   requireValue(/^[a-f0-9]{40}$/.test(commit));
  }
  requireValue(!profile.ошибка&&(!config||config.project===project)&&cfg.registers?.length&&cfg.sources?.length&&cfg.registers.length+cfg.sources.length<=60);
  const approved=external(dir,"previous.json"),decisions=external(dir,"decisions.json")??[];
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
  if(!known&&previous!==undefined)issues.push({code:"baseline-required"});
  if(config?.historyPending)issues.push({code:"history-pending"});
  if(audit.snapshot&&audit.snapshot.rows.length===0)issues.push({code:"no-entries"});
  if(!config&&known&&!profile.есть)issues.push({code:"registration-lost"});
  return {active:true,known,project,ok:!issues.length&&audit.ok,issues,snapshot:audit.snapshot};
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
 const dir=debtHome(root,home);
 const previous=external(dir,"previous.json");
 const observed=previous===undefined&&external(dir,"observed.json")!==undefined;
 if(previous===undefined){
  if(external(dir,"config.json")?.requirePrevious)throw Error("Нет подтверждённого снимка долгов.");
  if(!observed)return;
 }
 const report=inspectDebts(root,{home,commit});
 const fatal=new Set(["lost","changed","reused","missing-proof","unparsed-entry","register-unavailable",
    "bad-entry","source-unavailable","new-entry","new-hidden","corrupt-baseline","ambiguous-entry","no-entries","duplicate","duplicate-line","invalid-input","invalid-adapter-input","adapter-mismatch","registration-lost","source-lost"]);
 const registers=new Set(previous?.documents?.filter?.(x=>x[1]==="register").map(x=>x[0])??[]);
 for(const [name,role] of report.snapshot?.documents??[])if(role==="register")registers.add(name);
 const errors=report.issues.filter(i=>i.code==="signal-lost"||
    (i.code==="unreviewed-text"&&registers.has(i.name))||(observed?["ambiguous-entry","bad-entry","lost","changed","reused","corrupt-baseline","new-entry","new-hidden","register-unavailable","duplicate","unparsed-entry","source-lost"].includes(i.code):fatal.has(i.code)));
 if((!report.known&&!observed)||!report.snapshot||errors.length)throw Error("Реестр долгов изменён без подтверждения или не прочитан. Проверь scripts/debts.mjs.");
}
