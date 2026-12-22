// Read-only pre-edit evidence. Full WORLD and independent reviews remain
// mandatory at release. The receipt is bound to the task, physical root,
// latest recorded research event, intended paths and a separate trial log.
// No untrusted command, plugin, network or model is executed by this code.
import {digest} from './trial-event.mjs';
import {verifyWorld} from './world-evidence.mjs';
import {projectKey} from './review-pair.mjs';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {resolve,join,relative,isAbsolute,dirname,sep} from 'node:path';
import {realpathSync,readFileSync,lstatSync} from 'node:fs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const normalized=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim();
const must=(v,message)=>{if(!v)throw Error(message)};
function regular(path){
 const st=lstatSync(path);
 must(st.isFile()&&st.nlink===1&&st.size>0&&st.size<=262144&&!relative(path,realpathSync.native(path)),'неверный файл опыта');
 const bytes=readFileSync(path);
 must(bytes.length===st.size,'размер изменился');
 const data=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 must(!data.includes('\0'),'неверный формат');
 return {data,hash:sha(bytes)};
}
const projectPath=p=>process.platform==='win32'?p.toLowerCase():p;
function named(root,target){
 must(typeof target==='string'&&target.length&&target.length<=2048&&!/[\p{C}*?]/u.test(target),'неизвестная цель');
 const file=resolve(root,target),name=relative(root,file);
 must(name&&!isAbsolute(name)&&name!=='..'&&!name.startsWith('../')&&!name.startsWith('..\\'),'файл вне проекта');
 for(let part=file;relative(root,part)!=='';part=dirname(part)){
   must(part!==dirname(part),'не определён каталог');
   const stat=lstatSync(part,{throwIfNoEntry:false});
   if(!stat)continue;
   must(!stat.isSymbolicLink()&&!relative(part,realpathSync.native(part)),'проверить фактическую папку');
   must(part===file?stat.isFile()&&stat.nlink===1:stat.isDirectory(),'необычный путь файла');
 }
 return projectPath(name.split(sep).join('/'));
}
export function beforeKey({root,session,start,events,files,home=homedir()}){
 const physical=realpathSync.native(root);
 const project=sha(projectPath(physical));
 must(typeof session==='string'&&/^[a-z0-9_-]{8,128}$/i.test(session)&&Number.isSafeInteger(start)&&start>0,'не определено начало поручения');
 const boundary=events.reduce((at,x)=>x.вид==='поручение'&&Number.isSafeInteger(x.когда)?Math.max(at,x.когда):at,start);
 const recent=events.filter(x=>x.когда>=boundary);
 const source=recent.filter(x=>x.вид==='мир'&&/^[a-f0-9]{64}$/.test(x.sourceHash??'')).at(-1);
 const local=recent.filter(x=>x.вид==='поиск').at(-1);
 must(source&&local?.verified===true,'сначала поиск по проекту, затем открой страницу первоисточника');
 must(local.когда<=source.когда&&recent.indexOf(local)<recent.indexOf(source),'после уточнения поиска открой источник повторно');
 must(Array.isArray(files)&&files.length,'нет списка файлов');
 const research=sha(JSON.stringify([session,start,boundary,project,local,source]));
 const dir=join(home,'.config','protokol-smeny','before',project);
 const outside=relative(physical,dir);
 must(isAbsolute(outside)||outside.startsWith('..'+sep),'справка должна быть вне проекта');
 return {project,session,start,research,files:files.map(f=>named(physical,f)),dir,physical,source};
}
// One immutable receipt per experiment. The log names both the research
// event and the concrete application. The log's own digest is excluded.
export function probeKey(v){
 return sha(JSON.stringify([v.project,v.session,v.start,v.research,v.files,
   v.task,v.localConclusion,v.source,v.trial.scenario,v.trial.expected]));
}
export function trialHeader(v){
 const t=v.trial;
 const binding=sha(JSON.stringify([v.project,v.session,v.start,v.research,v.files,
   v.task,v.localConclusion,v.source,v.reuse??null,t.scenario,t.expected,t.observed,v.decision]));
 return 'RESEARCH '+v.research+'\nPLAN '+binding;
}
export function checkBeforeEdit(input){
 try{
  const k=beforeKey(input);
  const v=JSON.parse(regular(join(k.dir,k.research+'.json')).data);
  must(v?.schema===1&&v.project===k.project&&v.session===k.session&&v.start===k.start&&v.research===k.research,'чужая или устаревшая запись');
  must(Array.isArray(v.files)&&v.files.length>0&&v.files.length<=128,'нет области правки');
  const scope=new Set(v.files.map(f=>named(k.physical,f)));
  must(k.files.every(f=>scope.has(f)),'запись не охватывает файл');
  const used=new Set();
  function fact(t,match){
    must(typeof t==='string'&&t.length<=2048&&!/[\p{C}]/u.test(t),'пустое поле');
    const n=normalized(t);
    must(new Set(n.split(' ')).size>=3&&(!used.has(n)||typeof match==='string'&&n===normalized(match)),'нужны отдельные выводы');
    used.add(n);
  }
  const {source:s,trial:t,decision:d}=v;
  fact(v.task);fact(v.localConclusion);
  const url=new URL(s.url);
  must(url.protocol==='https:'&&url.pathname!=='/'&&!url.username&&!url.password,'нет первоисточника');
  must(sha(url.href)===k.source.sourceHash,'сначала прочти указанный первоисточник и сверяй его адрес');
  must(['spec','code'].includes(s.access)&&typeof s.version==='string'&&/\d/.test(s.version)&&
    typeof s.code==='string'&&/[§#:/\.]/u.test(s.code)&&s.code!==s.url,'укажи версию и конкретное место');
  fact(s.mechanism);fact(s.limit);
  fact(t.scenario);fact(t.expected);fact(t.observed,t.expected);
  if(v.reuse!=null){
    const commit=v.reuse;
    must(typeof commit==='string'&&/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit),'нет точной версии прежней проверки');
    const dir=join(input.home??homedir(),'.config','protokol-smeny','reviews');
    const challenge=regular(join(dir,commit+'.challenge.md')).data;
    const blind=regular(join(dir,commit+'.blind.md')).data.trim().split(/\r?\n/);
    const reviewer=/^Reviewer: ([a-z0-9_-]{8,100})$/i.exec(blind[0])?.[1]?.toLowerCase();
    must(reviewer&&reviewer!==v.session.toLowerCase()&&reviewer!==challenge.split(/\r?\n/)[0].slice(10).toLowerCase()&&
      blind.at(-1)==='REVIEW BLIND PASS '+commit,'не подтверждена прежняя пара');
    const prior=regular(join(dir,commit+'.world.json'));
    must(verifyWorld({commit,author:v.session,dir,challenge,project:projectKey(k.physical)})&&
      regular(join(dir,commit+'.world.json')).hash===prior.hash,'проверка старого опыта изменилась');
    const old=JSON.parse(prior.data);
    must(Object.keys(old.source).every(key=>old.source[key]===s[key])&&
      ['scenario','expected','observed','sha256'].every(key=>old.trial[key]===t[key])&&
      v.task===old.task&&v.files.includes(old.result.location.split(/[:#]/)[0])&&d.choice==='reuse',
      'прошлая проверка не совпадает с задачей, версией или местом применения');
    must(v.files.length===1&&k.files.length===1,'повторная проверка только для того же файла');
  }else{
  const log=regular(join(k.dir,k.research+'.trial.txt'));
  const lines=log.data.replaceAll('\r\n','\n').split('\n');
  must(t.sha256===log.hash&&lines.splice(0,2).join('\n')===trialHeader(v)&&lines.includes('# OBSERVED '+t.observed),'результат пробы не совпал');
  const plan=probeKey(v),outputHash=digest(lines.join('\n'));
  must(input.events.some(e=>e.вид==='испытание'&&e.когда>=k.source.когда&&e.plan===plan&&e.outputHash===outputHash),
    'нет подтверждённого запуска пробы с таким выводом в этом сеансе');
  }
  must(['reuse','adapt','own','reject'].includes(d.choice),'нет выбора');
  fact(d.alternative);fact(d.reason);fact(d.effect);
  return null;
 }catch(e){
  const reason=e?.code==='ENOENT'?'не приложен опыт на копии':String(e.message).slice(0,130);
  return 'ДО ПРАВКИ: '+reason+'. Подготовь основание через scripts/before-edit.mjs. Вход и чтение свободны.';
 }
}
