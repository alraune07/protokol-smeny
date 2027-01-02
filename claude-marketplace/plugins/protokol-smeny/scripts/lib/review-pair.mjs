// Scope: local advisory workflow plus a PreToolUse check for explicit Git transfers.
// Not a shell sandbox or a server-side branch rule. No background model calls.
// This adds the two named review reports to the existing Claude package check.
// It enforces recorded attestations, not the truth of their content or the isolation of a human.
// No new credential, release permission, Git transport or session-state writer.
// Enabled by project registration. Native release checks run separately.
// Immutable Git subject and stale reviews: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,realpathSync,lstatSync,readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {этоОтправка,судитьОтправку,режимЗамка} from './zamok-otpravki.mjs';
import {найтиНастройки} from './nastroyki.mjs';
import {звеньяКоманды,подкомандаGit} from './zamok.mjs';

// Evidence must not affect entry, recovery, ordinary work or shift transfer.
import {createHash} from 'node:crypto';
let verifyMutations;
try { ({verifyMutations}=await import('./mutation-proof.mjs')); } catch {}
let checkDebtRelease;
try { ({checkDebtRelease}=await import('./debt-host.mjs')); } catch {}
let verifyWorld;
try { ({verifyWorld}=await import('./world-evidence.mjs')); } catch {}
const home=homedir();
const real=p=>realpathSync.native(p);
export function projectKey(root){
 const p=real(root);
 const registered=найтиНастройки(p);
 const key=registered.есть?real(registered.корень):p;
 return createHash('sha256').update(process.platform==='win32'?key.toLowerCase():key).digest('hex');
}
// Portable and explicitly registered host profiles have one owner each.
export function researchProfile(dir){
 if(!dir||!isAbsolute(dir)||!existsSync(dir))return null;
 const p=real(dir);
 if(найтиНастройки(p).есть)return 'portable';
 const external=false;
 return external?'external':null;
}
export function enrolled(dir){return researchProfile(dir)!==null;}
import {packageRisk,expectMerge,lineId,reviewRoot} from "./review-budget.mjs";
import {настройкиСудьи} from "./urovni.mjs";
import {отпечатокКода} from "./otpechatok.mjs";
import {прочестьСвидетельство} from "./paket.mjs";
export const guide="Продолжение работы · К-131\nВ каждом новом окне и после сжатия пройди полный вход и экзамен своей линии. Сверь передачу, журнал, книгу решений и последнее поручение. Сохраняй ход работы и факты проверок, записывай решения с источником. На пороге памяти проверь резервный снимок, закончи текущий шаг, обнови документы и выполни штатную местную сдачу. Продолжай исходное поручение в том же окне без нового запроса. При сжатии восстанови цель и остаток после входа. Новые окна открывает владелец. Не создавай и не архивируй окна автоматически. Если владелец остановил работу, не возобновляй её.\nДля внутренней проверки выбирай нужную роль по задаче. Для отдельного вопроса доступны дополнительные независимые проверки без согласования и без обязательных слов. Не повторяй тот же вызов. Уровень риска определяет рекомендации и требования к выпуску. До отправки проверь полномочия, точную версию, испытания и приёмку.";
const git=(cwd,...args)=>execFileSync('git',['--no-optional-locks','-C',cwd,...args],{windowsHide:true,encoding:'utf8',timeout:4500,stdio:['ignore','pipe','ignore']}).trim();
const sha=/^[a-f0-9]{40}$/;
const ensure=(ok,why)=>{if(!ok)throw Error(why)};
// A correction belongs to one independently reviewed package. A FIX is
// never a PASS, and neither a link nor a green check grants a wider scope.
const digestCorrection = data=>createHash("sha256").update(data).digest("hex");
const isManifest = id=>typeof id==="string" && /^[a-f0-9]{64}$/.test(id);
const testPath = p=>/(?:^|\/)(?:tests?|__tests__|specs?)(?:\/|$)|(?:^|\/)(?:test_|proba-)|(?:[.](?:test|spec)[.]|_test[.])/iu.test(p);
function safeCorrectionPath(p) {
  return typeof p==="string" && p.length>0 && p.length<=512 && p===p.trim() &&
    !/[\p{C}:*?\\|<>"\uFFFD]/u.test(p) &&
    p.split("/").every(x=>x && x!=="." && x!==".." && !/[. ]$/.test(x) && !/^\.git$/i.test(x));
}
function changeAllowed(name,scope,added,oldBytes,newBytes) {
  ensure(safeCorrectionPath(name) && scope.has(name),"Изменение за границами замечания");
  ensure(!/(?:^|\/)(?:\.github|\.woodpecker|\.protokol|\.gitlab|\.husky)(?:\/|$)|(?:^|\/)(?:package(?:-lock)?[.]json|proverki[.]mjs|[.]gitattributes|[.]gitmodules|(?:jest|vitest|vite|playwright)[.]config[.][^/]+)$/i.test(name),
    "Нельзя менять источник правил или программу проверок");
  const test=testPath(name);
  ensure(!added || test,"Добавлять можно только согласованные проверки");
  if(!test)return false;
  const before=added?Buffer.alloc(0):oldBytes();
  const after=newBytes();
  ensure(after.length>before.length && after.subarray(0,before.length).equals(before),
    "Старые тесты должны сохраниться целиком. Новый случай допиши в конец или в отдельный файл");
  const extra=new TextDecoder("utf8",{fatal:true}).decode(after.subarray(before.length));
  ensure(!after.includes(0) && (!before.length || before.at(-1)===10 || /^\r?\n/.test(extra)) &&
    extra.trim() && !/(?:\.\s*(?:only|skip|todo)\b|(?:^|\W)(?:xdescribe|xit|xtest|fdescribe|fit)\s*\(|(?:process|sys)\s*\.\s*exit\b|--(?:grep|test-name-pattern))/iu.test(extra),
    "Проверка отключена или изменяет прежний набор");
  return true;
}
function checkedBlob(root,commit,p) {
  return execFileSync("git",["--no-replace-objects","--literal-pathspecs","-C",root,"cat-file","blob",commit+":"+p],
    {windowsHide:true,stdio:["ignore","pipe","ignore"],maxBuffer:16*1024*1024,timeout:4000});
}
function regularCorrection(file) {
  const st=lstatSync(file);
  ensure(st.isFile() && st.nlink===1 && st.size<=16*1024*1024 && !relative(real(file),file),"Недопустимый файл исправления");
  const bytes=readFileSync(file);
  ensure(st.size===bytes.length,"Размер изменился");
  return bytes;
}
function inventoryForCorrection(dir,id) {
  ensure(isManifest(id),"Нужен номер описи");
  const bytes=regularCorrection(join(dir,id+".manifest.txt"));
  ensure(digestCorrection(bytes)===id,"Изменена опись исправления");
  const lines=new TextDecoder("utf8",{fatal:true}).decode(bytes).replace(/\r\n/g,"\n").split("\n");
  if(lines.at(-1)==="")lines.pop();
  const result=new Map(),seen=new Set();
  for(const line of lines){
    const row=/^(.+) ([a-f0-9]{64})$/.exec(line);
    ensure(row && safeCorrectionPath(row[1]),"Недопустимая строка описи");
    const key=row[1].normalize("NFC").toLowerCase();
    ensure(!seen.has(key),"Повтор пути в описи");
    seen.add(key);result.set(row[1],row[2]);
  }
  ensure(result.size>0,"Пустая опись");
  return result;
}
// Only the caller runs the tests. Never execute commands in reports.
// The reviewer fixes the suite identity. Both runs use the corrected code,
// first with the reviewed tests, then with the final expanded suite.
function fullRuns(dir,source,target,checks,expanded) {
  ensure(checks?.size===1,"Для этой поставки нужна одна согласованная команда AUTO-CHECK");
  const receipt=JSON.parse(readReviewFile(join(dir,target+".checks.json")));
  ensure(receipt.schema===1 && receipt.source===source && receipt.target===target &&
    typeof receipt.command==="string" && checks.has(receipt.command) && receipt.command.trim(),
    "Не совпали версии или команда проверок");
  function run(stage,tests){
    const log=readReviewFile(join(dir,target+"."+stage+".tap"));
    const row=receipt[stage];
    ensure(row?.code===0 && row.codeVersion===target && row.testVersion===tests &&
      row.sha256===digestCorrection(log),"Нужен успешный полный прогон точной версии");
    const lines=log.replace(/\r\n/g,"\n").trimEnd().split("\n");
    const ids=lines.filter(x=>/^ok \d+ - .+/.test(x)).map(x=>x.replace(/^ok \d+ - /,""));
    ensure(lines[0]==="TAP version 13" && ids.length>0 &&
      !lines.some(x=>/^(?:not ok\b|Bail out!)|#\s*(?:skip|todo)\b(?!\s+0$)/i.test(x)) &&
      ["tests "+ids.length,"pass "+ids.length,"fail 0","cancelled 0","skipped 0","todo 0"].every(x=>{
        const found=lines.filter(l=>l.startsWith("# "+x.split(" ")[0]+" "));
        return found.length===1 && found[0]==="# "+x;
      }),"Неполный прогон или пропущенные проверки");
    return ids;
  }
  const old=run("control",source),after=run("final",target);
  ensure(!expanded || after.length>old.length,"Новая проверка не исполнилась");
  const count=new Map();
  for(const name of after)count.set(name,(count.get(name)||0)+1);
  for(const name of old){
    ensure(count.get(name)>0,"Пропала исходная проверка");
    count.set(name,count.get(name)-1);
  }
}
export function checkInventoryCorrection(dir,source,target,allowed,candidate,checks) {
  ensure(isManifest(source) && isManifest(target) && source!==target && typeof candidate==="string" &&
    isAbsolute(candidate) && !relative(real(candidate),candidate) && lstatSync(candidate).isDirectory(),"Нужна физическая папка поставки");
  ensure(allowed.size>0,"Нет границ исправления");
  const old=inventoryForCorrection(dir,source),now=inventoryForCorrection(dir,target);
  for(const name of old.keys())ensure(now.has(name),"Удалён ранее проверенный файл");
  const names=new Set();
  function scan(folder,prefix=""){
    for(const entry of readdirSync(folder,{withFileTypes:true})){
      const p=prefix+entry.name;
      ensure(!entry.isSymbolicLink() && safeCorrectionPath(p),"Недопустимая ссылка в поставке");
      if(entry.isDirectory())scan(join(folder,entry.name),p+"/");
      else {ensure(entry.isFile()&&now.has(p),"Лишний файл поставки");names.add(p);}
    }
  }
  scan(candidate);
  let changed=0,expanded=false;
  for(const [name,sum] of now){
    const data=regularCorrection(join(candidate,name));
    ensure(names.has(name) && digestCorrection(data)===sum,"Байты поставки отличаются от описи");
    if(sum===old.get(name))continue;
    changed++;
    const previous=()=>{
      const b=regularCorrection(join(dir,source+".files",name));
      ensure(digestCorrection(b)===old.get(name),"Изменена прежняя проверка");
      return b;
    };
    if(changeAllowed(name,allowed,!old.has(name),previous,()=>data))expanded=true;
  }
  ensure(changed>0,"Пустое исправление");
  fullRuns(dir,source,target,checks,expanded);
  return true;
}
export function checkCorrections(root,source,target,allowed,risk,dir,checks) {
  ensure(root && sha.test(source) && sha.test(target) && source!==target,"Не установлена исходная редакция");
  ensure(git(root,"rev-parse","HEAD")===target && !git(root,"status","--porcelain","--untracked-files=normal"),
    "Проверки исправления требуют чистой проверяемой версии");
  ensure(!git(root,"--no-replace-objects","merge-base","--is-ancestor",source,target),"Чужая история исправления");
  ensure(packageRisk(root,source)===risk && packageRisk(root,target)===risk,"Изменился риск пакета");
  const changed=git(root,"--no-replace-objects","diff-tree","--no-commit-id","-r","--no-renames","--no-ext-diff","--no-textconv","-z","--raw",source,target,"--").split("\0");
  if(changed.at(-1)==="")changed.pop();
  ensure(allowed.size>0 && changed.length>0 && changed.length%2===0,"Нет исправлений в проверяемой области");
  let expanded=false;
  for(let i=0;i<changed.length;i+=2){
    const row=changed[i],p=changed[i+1];
    ensure(/^:(?:100644 100644 [a-f0-9]+ [a-f0-9]+ M|000000 100644 0+ [a-f0-9]+ A)$/.test(row),"Изменена форма файла");
    if(changeAllowed(p,allowed,row.endsWith(" A"),()=>checkedBlob(root,source,p),()=>checkedBlob(root,target,p)))expanded=true;
  }
  const settings=настройкиСудьи(root);
  ensure(settings || !найтиНастройки(root).есть,"Не подтверждён базовый профиль проверок");
  if(settings){
    const proof=прочестьСвидетельство(root);
    const current=отпечатокКода(root,settings);
    ensure(proof && current?.файлов>0 && proof.режим==="полные" &&
      proof.команда===settings.проверки && proof.отпечаток===current.отпечаток &&
      proof.файлов===current.файлов && proof.commit===target,
      "Нужны полные автоматические проверки именно исправленного коммита");
  }
  if(!settings)fullRuns(dir,source,target,checks,expanded);
  return true;
}

export function reports(commit,author,dir=join(home,'.config/protokol-smeny/reviews'),root,project,candidate,onVerified){
  ensure(typeof commit==="string" && (sha.test(commit)||/^[a-f0-9]{64}$/.test(commit)),"Не определена версия");
  ensure(typeof author==="string" && /^[a-z0-9_-]{8,100}$/i.test(author),"Не определён ID отправителя");
  if(!project && root)project=projectKey(root);
  const risk=root && sha.test(commit) ? packageRisk(root,commit) : 2;
  const link=join(dir,commit+".corrects");
  const original=existsSync(link)?readReviewFile(link).trim():commit;
  const corrected=original!==commit;
  if(risk===0 && !corrected)return true;
  const local=isManifest(commit);
  const checks=new Set();
  ensure(!corrected || (risk>0 && (local ? isManifest(original) : root && sha.test(original))),"Неизвестный источник исправлений");
  const seen=new Set([author.toLowerCase()]);
  const allowed=new Set();
  let challenge,judgment;
  for(const role of ["challenge","blind"].slice(0,risk)){
    const raw=readReviewFile(join(dir,original+"."+role+".md"));
    const [header,...body]=raw.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
    const id=/^Reviewer: ([a-z0-9_-]{8,100})$/i.exec(header)?.[1]?.toLowerCase();
    const last=body.pop();
    const verdict=last==="REVIEW "+role.toUpperCase()+" FIX "+original ? "FIX" : "PASS";
    ensure(id&&!seen.has(id)&&body.join("").trim()&&last==="REVIEW "+role.toUpperCase()+" "+verdict+" "+original,
      "Не подтверждено заключение "+role);
    seen.add(id);
    if(verdict==="FIX"){
      ensure(corrected,"Открытые замечания");
      let paths=body.filter(line=>line.startsWith("AUTO-FIX ")).map(line=>line.slice(9));
      const commands=body.filter(line=>line.startsWith("AUTO-CHECK ")).map(line=>line.slice(11));
      if(!paths.length){
        const note=JSON.parse(readReviewFile(join(dir,original+"."+role+".scope.json")));
        ensure(note.source===original && note.reviewer===id && note.reportHash===digestCorrection(raw) &&
          Array.isArray(note.paths),"Не подтверждено уточнение исходного FIX");
        paths=note.paths;
        if(note.command)commands.push(note.command);
      }
      ensure(paths.length && paths.every(safeCorrectionPath),"Ревизор не подтвердил границы автоматической проверки");
      for(const path of paths)allowed.add(path);
      for(const cmd of commands){
        ensure(typeof cmd==="string" && cmd.trim()===cmd && cmd.length>0 && !/[\r\n\0]/.test(cmd),"Не указана проверка");
        checks.add(cmd);
      }
    }
    if(role==="challenge"){challenge=raw;judgment=verdict;}
  }
// Absence of optional material is not a veto. If a reviewer actually
  // attests to a file, the signed content must match the submitted proof.
  if(typeof challenge==="string"){
    const claims=challenge.split(/\r?\n/).map(s=>s.trim());
    if(claims.some(s=>/^WORLD REVIEW\b/.test(s)))
      ensure(typeof verifyWorld==="function"&&verifyWorld({commit:original,author,dir,challenge,project,judgment})===true,
        "Приложение не совпало с заключением");
    if(claims.some(s=>/^MUTATION REVIEW\b/.test(s)))
      ensure(typeof verifyMutations==="function"&&verifyMutations({commit:original,dir,challenge,root,judgment})===true,
        "Журнал не совпал с заключением");
  }
  if(corrected){
    ensure(allowed.size>0 && checks.size<=1,"Нужен исходный FIX и согласованная проверка");
    if(local)checkInventoryCorrection(dir,original,commit,allowed,candidate,checks);
    else checkCorrections(root,original,commit,allowed,risk,dir,checks);
  }
  if(corrected && typeof onVerified==="function")onVerified(original);
  return true;
}

function readReviewFile(path){
  ensure(existsSync(path),"Нет отчёта "+path.split(/[\\/]/).at(-1));
  const st=lstatSync(path);
  ensure(st.isFile()&&st.nlink===1&&!st.isSymbolicLink()&&!relative(real(path),path)&&st.size<=262144,
    "Недопустимый файл ревизии");
  return readFileSync(path,"utf8");
}

function deny(reason){return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'Выпуск удержан. '+reason+' '+guide}}}
// Check the accepted checkout before a fast-forward. Only the receiver is
// used for branch policy. The incoming checkout must be clean and published.
export function reviewedCheckout(receiver,commit){
  const root=real(receiver);
  const local=(cwd,...args)=>git(cwd,"--no-replace-objects",...args);
  const head=local(root,"rev-parse","HEAD");
  if(head===commit)return root;
  const branch=local(root,"branch","--show-current");
  const common=cwd=>real(local(cwd,"rev-parse","--path-format=absolute","--git-common-dir"));
  const clean=cwd=>!local(cwd,"status","--porcelain=v1","--untracked-files=normal","--ignore-submodules=none")&&
    local(cwd,"ls-files","-v","-z").split("\0").every(v=>!v||v.startsWith("H "));
  const remote=b=>local(root,"rev-parse","--verify","refs/remotes/origin/"+b+"^{commit}");
  ensure(sha.test(commit)&&branch&&remote(branch)===head&&clean(root),"Проверь чистую принимающую ветку и базу origin");
  local(root,"merge-base","--is-ancestor",head,commit);
  const selected=[];
  for(const entry of local(root,"worktree","list","--porcelain","-z").split("\0\0")){
    const [where,ref,...fields]=entry.split("\0");
    if(ref!=="HEAD "+commit||!where.startsWith("worktree ")||fields.some(x=>x.startsWith("prunable")))continue;
    const label=fields.find(x=>x.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length);
    if(!label)continue;
    const p=real(where.slice(9));
    if(p===root||common(p)!==common(root))continue;
    if(local(p,"branch","--show-current")!==label||local(p,"rev-parse","HEAD")!==commit)continue;
    if(remote(label)!==commit||!clean(p))continue;
    // Keep project-bound attestations scoped to their own checkout.
    if(найтиНастройки(root).есть||найтиНастройки(p).есть)continue;
    selected.push(p);
  }
  ensure(selected.length===1,"Нужна одна чистая проверенная рабочая копия точной версии origin");
  return selected[0];
}

// A native GitHub request has no shell working directory. The local record
// selects the inspected checkout. It never replaces reviews or a test run.
import {lastGithubPull} from "./review-budget.mjs";
export function matchesGithubPull(p,r){
 return !!p&&p.number===r.number&&p.state==="open"&&p.merged===false&&p.draft===false&&
   p.base?.repo?.full_name===r.repository&&p.base.ref===r.branch&&p.head?.sha===r.head;
}
function currentGithubPull(root,r){
 let server;
 try{
  server=JSON.parse(execFileSync("gh",["api","repos/"+r.repository+"/pulls/"+r.number],
    {cwd:root,windowsHide:true,encoding:"utf8",stdio:["ignore","pipe","ignore"],timeout:10000,maxBuffer:4194304}));
 }catch{
  const fresh=lastGithubPull(r.owner,r.repository,r.number);
  return !!fresh&&fresh.branch===r.branch&&fresh.head===r.head&&fresh.base===r.base;
 }
 return matchesGithubPull(server,r);
}

const githubMergeTool=/^mcp__codex_apps__github__?merge_pull_request$/;
function githubMerge(input,verify){
 const t=input.tool_input??{},head=t.expected_head_sha;
 ensure(input.hook_event_name==="PreToolUse"&&typeof head==="string"&&sha.test(head)&&
   Number.isSafeInteger(t.pr_number)&&t.pr_number>0&&t.merge_method==="merge"&&
   typeof t.repository_full_name==="string"&&/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(t.repository_full_name)&&
   Object.keys(t).every(k=>["repository_full_name","pr_number","expected_head_sha","merge_method","commit_message","commit_title"].includes(k)),
   "Сверь репозиторий, номер и полную версию запроса GitHub");
 const r=JSON.parse(readReviewFile(join(home,".config/protokol-smeny/reviews",head+".github.json")));
 ensure(r.schema===1&&r.head===head&&r.number===t.pr_number&&r.repository===t.repository_full_name&&
   r.owner===input.session_id&&/^[a-z0-9_-]{8,100}$/i.test(r.owner)&&
   !input.agentId&&!input.parentSessionId&&!input.isSubagent&&!input.subagent_id&&!input.agent_id&&!input.parent_agent_id&&!input.parent_session_id&&!input.is_subagent&&!input.parent_id&&
   ![input,input.metadata,t].some(x=>x&&(x.cancelled||x.canceled||x.interrupted||x.is_replay||x.continue===false))&&
   sha.test(r.base)&&sha.test(r.tree)&&
   isAbsolute(r.root)&&isAbsolute(r.caller)&&!relative(real(r.caller),real(input.cwd)),
   "Не совпали запрос GitHub, исполнитель или принятая версия");
 const root=real(r.root),repo="https://github.com/"+t.repository_full_name+".git";
 const local=(...a)=>git(root,"--no-replace-objects",...a);
 ensure(!relative(root,r.root)&&!relative(root,real(local("rev-parse","--show-toplevel")))&&
   enrolled(root)&&local("remote","get-url","--all","origin")===repo&&local("rev-parse","HEAD")===head&&
   !local("status","--porcelain","--untracked-files=normal","--ignore-submodules=none")&&
   local("ls-files","-v","-z").split("\0").every(v=>!v||v.startsWith("H ")),"Сверь чистую копию GitHub и origin");
 const profile=найтиНастройки(root);
 ensure(profile.есть&&!profile.ошибка&&r.branch===profile.настройки.основная_ветка,
   "Не совпала целевая ветка проекта");
 const baseRef="refs/heads/"+r.branch,prRef="refs/pull/"+t.pr_number+"/head";
 const refs=local("ls-remote","--refs","origin",baseRef,prRef).split(/\r?\n/);
 ensure(refs.length===2&&refs.includes(r.base+"\t"+baseRef)&&refs.includes(head+"\t"+prRef)&&
   local("merge-tree","--write-tree",r.base,head)===r.tree,"Изменились ветка, состав или версия на GitHub");
 const command="gh pr merge "+t.pr_number+" --match-head-commit "+head+" --merge";
 // Pass the equivalent operation only to the policy evaluators. Never run gh here.
 const operation={...input,tool_name:"PowerShell",tool_input:{command,workdir:root}};
 ensure(!!настройкиСудьи(root)&&packageRisk(root,head)>0,"Нет профиля проверенной поставки");
 ensure(этоОтправка(operation),"Не распознан выпуск GitHub");
 const result=release(operation,verify);
 if(result)return result;
 ensure(currentGithubPull(root,r),"Сверь целевую ветку и статус самого запроса GitHub");
 ensure(local("rev-parse","HEAD")===head&&local("remote","get-url","origin")===repo,"Изменилась проверяемая копия");
}
export function release(input,verify=reports){
 if(githubMergeTool.test(input.tool_name??"")&&input.cwd&&(enrolled(input.cwd)||reviewRoot(input.cwd))){
  try{return githubMerge(input,verify)}catch(e){return deny(e.message)}
 }
 const t=input.tool_input||{},command=String(t.command??t.cmd??''),tool=input.tool_name||'';
 if(!/(?:push|merge)/i.test(command+' '+tool))return;
 const std={...input,tool_input:{...t,command}},parts=звеньяКоманды(command);
 const push=parts.some(p=>p.глагол==='git'&&подкомандаGit(p.аргументы)==='push');
 if(!этоОтправка(std)&&!push)return;
 const from=input.cwd||process.cwd(),work=resolve(from,t.workdir||t.cwd||'.');
 const dirs=parts.map(({глагол,аргументы:a})=>{
  let dir=work;
  if(глагол==='git')for(let i=0;i<a.length;i++){
   if(a[i]==='-C'&&a[i+1])dir=resolve(dir,a[++i]);
   else if(['-c','--config-env','--git-dir','--work-tree','--namespace','--exec-path','--super-prefix','--attr-source'].includes(a[i]))i++;
   else if(!a[i].startsWith('-'))break;
  }
  return dir;
 });
 const hints=parts.flatMap(p=>p.аргументы.flatMap((v,i,a)=>{
   const m=/^--(?:git-dir|work-tree)(?:=(.*))?$/.exec(v);
   return m?[resolve(work,m[1]||a[i+1]||'.')]:[];
 }));
 try{
  if(![...dirs,...hints,work,from].some(dir=>enrolled(dir)||reviewRoot(dir)))return;
  ensure(!/push_files|merge_pull_request/i.test(tool)&&!hints.length&&parts.length===1&&!/[;&|\r\n$<>]/.test(command),'Одна явная команда git или gh с проверяемой версией.');
  const {глагол:bin,аргументы:a}=parts[0];
  if(bin==='git')while(['-C','--no-optional-locks','--no-pager'].includes(a[0]))a.splice(0,a[0]==='-C'?2:1);
  if(bin==='git'&&a[0]==='push'&&a.some(v=>['-n','--dry-run'].includes(v))&&
     a.slice(1).every(v=>['-n','--dry-run','-u','--set-upstream','--porcelain','--verbose','--no-follow-tags'].includes(v)||/^[\p{L}\p{N}_./][\p{L}\p{N}_./:-]*$/u.test(v)))return;
  const root=real(git(dirs[0],'rev-parse','--show-toplevel'));
  const branch=git(root,'branch','--show-current');
  const profile=найтиНастройки(root);
  if(profile.есть&&profile.ошибка)throw Error('Повреждены настройки проекта');
  let commit=git(root,'rev-parse','HEAD');
  if(bin==='git'&&a[0]==='push'){
   const rest=a.slice(1).filter(x=>!['--set-upstream','-u','--porcelain','--verbose','--no-follow-tags'].includes(x));
   ensure(branch&&rest.length===2&&rest[0]==='origin'&&rest[1]===commit+':refs/heads/'+branch&&a.includes('--no-follow-tags'),'git push --no-follow-tags origin ПОЛНЫЙ_SHA:refs/heads/текущая-ветка');
  }else if(bin==='gh'&&a[0]==='pr'&&a[1]==='merge'){
   ensure(a.length===6&&/^\d+$/.test(a[2])&&a[3]==='--match-head-commit'&&a[4]===commit&&['--merge','--squash','--rebase'].includes(a[5]),'gh pr merge НОМЕР --match-head-commit ПОЛНЫЙ_SHA --merge');
  }else if(bin==='git'&&a[0]==='merge'){
   ensure(a.length===3&&a[1]==='--ff-only'&&sha.test(a[2]),'Для слияния нужны --ff-only и проверенный SHA');
   commit=a[2];
  }else throw Error('Не определена версия для выпуска');
  let checkedSource;
  const incoming=bin==='git' && a[0]==='merge' && a[1]==='--ff-only' &&
    existsSync(join(home,'.config/protokol-smeny/reviews',commit+'.corrects')) ? reviewedCheckout(root,commit) : root;
  verify(commit,String(input.session_id||'').toLowerCase(),undefined,incoming,projectKey(root),undefined,
    source=>{if(verify===reports)checkedSource=source});
  if(profile.есть&&режимЗамка(profile.настройки)==="выкл"){
   const reason=судитьОтправку(root,profile.настройки,std);
   ensure(!reason,reason);
  }
  if((bin==="gh" && a[0]==="pr" && a[1]==="merge") || (bin==="git" && a[0]==="merge" && a[1]==="--ff-only")){
    const origin=reviewRoot(from) || reviewRoot(root);
    if(origin)expectMerge(input,lineId(origin),checkedSource);
  }
 }catch(e){return deny(e.message)}
}

// Diagnostic callers can distinguish absent proof from a successful check.
// No failed diagnostic creates a delivery receipt or changes the review result.
export function inspectReleaseEvidence(args){
 const result={};
 for(const [name,check] of [["world",verifyWorld],["mutations",verifyMutations],
     ["debts",()=>{checkDebtRelease(args.root,args.commit);return true}]]){
   try{result[name]={verified:check(args)===true};}
   catch(e){result[name]={verified:false,reason:String(e.message)};}
 }
 return result;
}
