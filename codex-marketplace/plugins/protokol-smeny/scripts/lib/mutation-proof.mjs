// Release evidence only. No test command from a receipt is ever executed.
// Stryker states: https://stryker-mutator.io/docs/mutation-testing-elements/mutant-states-and-metrics/
import {createHash} from "node:crypto";
import {readFileSync,lstatSync,realpathSync} from "node:fs";
import {join,relative,isAbsolute} from "node:path";
import {execFileSync} from "node:child_process";

const hash=b=>createHash("sha256").update(b).digest("hex");
const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const words=x=>typeof x==="string"&&x.length<=1200&&!/[\p{Cc}\p{Cf}]/u.test(x)&&new Set(x.trim().toLowerCase().split(/\s+/)).size>=3;
function check(v,why){if(!v)throw Error("Мутации · "+why)}
function load(path){
  const st=lstatSync(path);
  check(st.isFile()&&st.nlink===1&&!relative(realpathSync.native(path),path)&&st.size>0&&st.size<=1024*1024,"тип или размер файла");
  const bytes=readFileSync(path);
  check(bytes.length===st.size,"изменение при чтении");
  return {text:new TextDecoder("utf8",{fatal:true}).decode(bytes),sha:hash(bytes)};
}
function inventory(root,dir,commit){
  if(commit.length===40){
    check(typeof root==="string"&&isAbsolute(root),"нужен каталог Git");
    return name=>hash(execFileSync("git",["--no-optional-locks","-C",root,"cat-file","blob",commit+":"+name],
      {env:{...process.env,GIT_NO_LAZY_FETCH:"1",GIT_ALLOW_PROTOCOL:"",GIT_NO_REPLACE_OBJECTS:"1",GIT_TERMINAL_PROMPT:"0"},
       windowsHide:true,stdio:["ignore","pipe","ignore"],timeout:5000,maxBuffer:16*1024*1024}));
  }
  const m=load(join(dir,commit+".manifest.txt"));
  check(m.sha===commit,"опись изменилась");
  const files=new Map();
  for(const line of m.text.trimEnd().split(/\r?\n/)){
    const row=/^(.+) ([a-f0-9]{64})$/.exec(line);
    check(row&&!files.has(row[1]),"неоднозначная опись");
    files.set(row[1],row[2]);
  }
  return name=>files.get(name);
}
function log(row){
  check(typeof row.output==="string"&&row.output.trim().length>=8&&row.output.length<=32768&&hash(row.output)===row.log,"нет точной выдержки прогона");
}
export function verifyMutations({commit,challenge,dir,root,judgment="PASS"}){
  check(typeof commit==="string"&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)&&isAbsolute(dir),"нет версии");
  const file=load(join(dir,commit+".mutations.json"));
  const lines=challenge.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
  const marks=lines.filter(x=>/^MUTATION REVIEW\b/.test(x.trim()));
  check(marks.length===1&&marks[0]==="MUTATION REVIEW "+commit+" "+file.sha&&["PASS","FIX"].includes(judgment)&&lines.at(-1)==="REVIEW CHALLENGE "+judgment+" "+commit,"опровергатель не подтвердил точный прогон");
  const v=JSON.parse(file.text);
  check(v.schema===1&&v.commit===commit&&words(v.scope)&&Array.isArray(v.runs)&&v.runs.length>0&&v.runs.length<=128,"требуется прогон на этой версии");
  const expected=inventory(root,dir,commit),seen=new Set(),files=new Map();
  let caught=0,total=0;
  for(const run of v.runs){
    const {path,original,restored,baseline,repeat,changes}=run;
    check(typeof path==="string"&&path.length<=512&&/^[\p{L}\d_. /@()+\[\]-]+$/u.test(path)&&!path.split("/").some(p=>!p||p===".."||p==="."),"путь цели");
    if(!files.has(path))files.set(path,expected(path));
    check(digest(original)&&original===restored&&original===files.get(path),"цель или восстановление не совпали с пакетом");
    for(const ctrl of [baseline,repeat])log(ctrl);
    for(const ctrl of [baseline,repeat])check(ctrl?.exit===0&&Number.isSafeInteger(ctrl.passed)&&ctrl.passed>0&&ctrl.failed===0&&digest(ctrl.log),"не прошёл контроль исходника или возврата");
    check(baseline.passed===repeat.passed&&words(run.test)&&Array.isArray(changes)&&changes.length>0,"пробы до и после или список поломок");
    for(const x of changes){
      log(x);
      const id=path+":"+x.mutant;
      check(words(x.change)&&digest(x.mutant)&&x.mutant!==original&&!seen.has(id)&&digest(x.log),"неразличимая или повторная поломка");
      seen.add(id);total++;
      if(x.state==="killed"){
        check(x.exit===1&&Number.isSafeInteger(x.failed)&&x.failed>0&&words(x.assertion)&&x.log!==baseline.log&&x.log!==repeat.log&&
          x.output.split(/\r?\n/).includes(x.assertion)&&/^not ok \d+ - \S/.test(x.assertion)&&
          x.output.split(/\r?\n/).some(line=>/^\s*code:\s+(?:ERR_ASSERTION|'ERR_ASSERTION'|"ERR_ASSERTION")\s*$/.test(line))&&
          !/\b(?:SyntaxError|ReferenceError|ERR_MODULE_NOT_FOUND|TimeoutError)\b/.test(x.output),"нужен отказ конкретной проверки");
        caught++;
      }else check(x.state==="survived"&&x.exit===0&&x.failed===0&&x.passed===baseline.passed&&words(x.reason)&&words(x.followup),"неисполненный тест или неразобранная поломка");
    }
  }
  check(v.total===total&&v.killed===caught&&v.survived===total-caught,"итоги расходятся");
  return true;
}
