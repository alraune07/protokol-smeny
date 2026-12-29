// Scope: local advisory workflow plus a PreToolUse check for explicit Git transfers.
// Not a shell sandbox or a server-side branch rule. No background model calls.
// This adds the two named review reports to the existing Claude package check.
// It enforces recorded attestations, not the truth of their content or the isolation of a human.
// No new credential, release permission, Git transport or session-state writer.
// Enabled by project registration. Native release checks run separately.
// Immutable Git subject and stale reviews: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
import {execFileSync} from 'node:child_process';
import {existsSync,readFileSync,realpathSync,lstatSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {этоОтправка} from './zamok-otpravki.mjs';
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
export const guide='Каждая линия собирает связанные изменения в один законченный пакет ветки. Проведи один обоснованный независимый круг по риску. Зелёный — автоматические проверки, жёлтый — опровергатель, красный — опровергатель и слепой по чистой разнице в отдельных сеансах. Запиши фактический итог, исправь замечания, прогони автоматические проверки окончательной редакции. Для отдельной дополнительной проверки опиши конкретный оставшийся существенный риск. Разовые фразы владельца и числовые квоты отменены. Не повторяй комиссию автоматически при правке, смене окна, повторной доставке или сжатии. Остановку и отмену соблюдай. Перед выпуском сверь пакет, версию, подлинные заключения, проверки и действующие полномочия. До разработки назови механизм, версию источника и проверяемую гипотезу. При приёмке покажи опыт на копии, выбор и причину, место применения и повторную проверку. Опровергатель сам ищет вывод обычным вопросом без имён. Запрос и результат сохрани. Для кода и проверок обязательны мутации в копии, с контрольным запуском до и после. Покажи, что сломано, чем замечено и какие изменения прошли незамеченными. Формат доказательств в scripts/lib/WORLD.md рядом с review-pair.mjs. Сверь scripts/lib/WORLD.md в пакете. Журнал, вопрос, вход, техническая смена окна и восстановление свободны.';
const git=(cwd,...args)=>execFileSync('git',['--no-optional-locks','-C',cwd,...args],{windowsHide:true,encoding:'utf8',timeout:4500,stdio:['ignore','pipe','ignore']}).trim();
const sha=/^[a-f0-9]{40}$/;
const ensure=(ok,why)=>{if(!ok)throw Error(why)};
// A correction can reuse its original review only within the independently
// recorded scope. Never re-label a FIX verdict as a PASS for another SHA.
export function checkCorrections(root,source,target,allowed,risk) {
  ensure(root && sha.test(source) && sha.test(target) && source!==target,"Не установлена исходная редакция");
  ensure(git(root,"rev-parse","HEAD")===target && !git(root,"status","--porcelain","--untracked-files=normal"),
    "Проверки исправления требуют чистой проверяемой версии");
  ensure(!git(root,"merge-base","--is-ancestor",source,target),"Чужая история исправления");
  ensure(packageRisk(root,source)===risk && packageRisk(root,target)===risk,"Изменился риск пакета");
  const changed=git(root,"diff","--no-renames","--name-status","-z",source,target,"--").split("\0");
  if(changed.at(-1)==="")changed.pop();
  ensure(allowed.size>0 && changed.length===2*allowed.size,"Исправление за пределами замечаний");
  for(let i=0;i<changed.length;i+=2){
    const path=changed[i+1];
    ensure(changed[i]==="M" && allowed.has(path) && !/(?:^|\/)(?:tests?|__tests__|[.]github|[.]woodpecker|[.]protokol)(?:\/|$)|[.](?:test|spec)[.]|(?:^|\/)(?:package(?:-lock)?[.]json|proverki[.]mjs)$/i.test(path),
      "Требуется отдельная проверка изменённого состава");
    for(const commit of [source,target]){
      const row=git(root,"ls-tree","-z",commit,"--",path);
      ensure(/^100644 blob /.test(row) && row.split("\t").at(-1)===path+"\0","Изменена форма файла");
    }
  }
  const settings=настройкиСудьи(root);
  const proof=прочестьСвидетельство(root);
  const current=settings && отпечатокКода(root,settings);
  ensure(settings && proof && current?.файлов>0 && proof.режим==="полные" &&
    proof.команда===settings.проверки && proof.отпечаток===current.отпечаток &&
    proof.файлов===current.файлов && proof.commit===target,
    "Нужны полные автоматические проверки именно исправленного коммита");
  return true;
}

export function reports(commit,author,dir=join(home,'.config/protokol-smeny/reviews'),root,project){
  ensure(typeof commit==="string" && (sha.test(commit)||/^[a-f0-9]{64}$/.test(commit)),"Не определена версия");
  ensure(typeof author==="string" && /^[a-z0-9_-]{8,100}$/i.test(author),"Не определён ID отправителя");
  if(!project && root)project=projectKey(root);
  const risk=root && sha.test(commit) ? packageRisk(root,commit) : 2;
  if(risk===0)return true;
  const link=join(dir,commit+".corrects");
  const original=existsSync(link)?readReviewFile(link).trim():commit;
  const corrected=original!==commit;
  ensure(!corrected || (root && sha.test(original) && sha.test(commit)),"Неизвестный источник исправлений");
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
      const paths=body.filter(line=>line.startsWith("AUTO-FIX ")).map(line=>line.slice(9));
      ensure(paths.length && paths.every(p=>p && !p.includes("..") && !/[\x00-\x1f:*?\\]/.test(p)),
        "Ревизор не подтвердил границы автоматической проверки");
      for(const path of paths)allowed.add(path);
    }
    if(role==="challenge"){challenge=raw;judgment=verdict;}
  }
  ensure(typeof verifyWorld==="function" && verifyWorld({commit:original,author,dir,challenge,project,judgment})===true,
    "Не подтверждено применение опыта");
  ensure(typeof verifyMutations==="function" && verifyMutations({commit:original,dir,challenge,root,judgment})===true,
    "Не подтверждён прогон мутаций");
  if(corrected)checkCorrections(root,original,commit,allowed,risk);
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
export function release(input,verify=reports){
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
  verify(commit,String(input.session_id||'').toLowerCase(),undefined,root,projectKey(root));
  ensure(typeof checkDebtRelease==='function','Не загружена сверка долгов');
  checkDebtRelease(root,commit);
  if((bin==="gh" && a[0]==="pr" && a[1]==="merge") || (bin==="git" && a[0]==="merge" && a[1]==="--ff-only")){
    const origin=reviewRoot(from) || reviewRoot(root);
    if(origin)expectMerge(input,lineId(origin));
  }
 }catch(e){return deny(e.message)}
}
