/** Bounded local navigation. Project text is data, never a command. */
import {existsSync, lstatSync, readFileSync, realpathSync, writeFileSync, mkdirSync} from "node:fs";
import {isAbsolute,join,relative,resolve,dirname,sep,basename} from "node:path";
const portable = ["docs/SOURCES.md","SOURCES.md","docs/КАРТА_ИСТОЧНИКОВ.md","КАРТА_ИСТОЧНИКОВ.md"];
const primary = {план:"План",книга_решений:"Решения",передача:"Передача",долги:"Незавершённое"};
const ignored = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const hidden = /(?:^|\/)(?:\.git|\.aws|\.ssh|\.env[^/]*|\.codex-checkpoints|\.protokol|\.obsidian|\.claude|\.codex|\.opencode|secrets?|credentials?|private|личное|журнал_смены)(?:\/|$)/i;
function local(root,dir,raw) {
  if(typeof raw!=="string"||!raw||raw.length>384||/[\0-\x1f<>:"|?*\\\x7f\u202a-\u202e\u2066-\u2069]/u.test(raw)||isAbsolute(raw))return null;
  const path=resolve(dir,raw),rel=relative(root,path).split(sep).join("/");
  if (!rel || rel===".." || rel.startsWith("../") || isAbsolute(rel) || hidden.test(rel))return null;
  for(let p=path;p!==root;p=dirname(p)){
    if(dirname(p)===p)return null;
    try{if(lstatSync(p).isSymbolicLink()||relative(p,realpathSync.native(p)))return null}
    catch(e){if(e.code!=="ENOENT")return null}
  }
  return {path,rel};
}
export function load(root,name,limit=524288) {
  const x=local(root,root,name);if(!x)return null;
  try {
    const st=lstatSync(x.path);
    if(!st.isFile()||st.nlink!==1||st.size>limit)return null;
    return readFileSync(x.path,"utf8").replace(/^\uFEFF/,"");
  } catch{return null}
}
function select(root) {
  const m=load(root,"AGENTS.md")?.match(/^<!--\s*knowledge-map:\s*([^<>\r\n]+?\.md)\s*-->\s*$/im);
  if(m && local(root,root,m[1]))return m[1];
  const known=portable.find(p=>existsSync(join(root,p)));
  if(known)return known;
  return null;
}
function target(root,dir,raw,wiki=false){
  if(ignored.test(raw)||isAbsolute(raw))return undefined; // references to other workspaces are never read
  let ref=raw.split("#")[0].trim();
  try{ref=decodeURIComponent(ref)}catch{return null}
  if(!ref)return undefined;
  if(wiki&&!/\.[a-z0-9]+$/i.test(ref))ref+='.md';
  if(!/\.(?:md|canvas|base)$/i.test(ref))return undefined;
  const a=local(root,dir,ref);
  if(wiki && a && !existsSync(a.path))return local(root,root,ref);
  return a;
}
export function inspectMap(cwd,query=""){
  const root=realpathSync.native(cwd),name=select(root);
  const items=[],errors=[],matches=[];
  if(!name)return {name:null,items,errors:['нет карты'],matches};
  const text=load(root,name);
  if(text===null)return {name:null,items,errors:['карта недоступна или находится за пределами проекта'],matches};
  const dir=dirname(join(root,name)),terms=query.toLowerCase().split(/\s+/).filter(Boolean).slice(0,12);
  const lines=text.split(/\r?\n/);
  let fence=false;
  for(let i=0;i<lines.length;i++){
    const line=lines[i].slice(0,4096);
    if(/^\s*(?:\x60{3}|~~~)/.test(line)){fence=!fence;continue}
    if(fence)continue;
    if(terms.length&&matches.length<6&&terms.every(w=>line.toLowerCase().includes(w)))matches.push(i+1);
    for(const m of line.matchAll(/\[[^\]\n]{0,180}\]\((?:<([^>\n]+)>|([^\n)]{1,384}))\)|\[\[([^\]\n|]{1,384})(?:\|[^\]\n]*)?\]\]/gu)){
      if(items.length+errors.length>=96){errors.push("слишком много ссылок для короткой карты");return {name,items,errors,matches}}
      const x=target(root,dir,m[1]??m[2]??m[3],!!m[3]);
      if(x===undefined)continue;
      if(!x){errors.push("недопустимый путь, строка "+(i+1));continue}
      try{
        const st=lstatSync(x.path);
        if(!st.isFile()||st.nlink!==1||!st.size)throw Error();
        items.push({path:x.rel,line:i+1});
      }catch{errors.push("нет файла, строка "+(i+1))}
    }
  }
  return {name,items,errors,matches};
}
let debtSummary;
try { ({debtSummary}=await import("./debt-host.mjs")); } catch {}
export function guide(root,query=""){
  try{
    const r=inspectMap(root,query);
    const message=r.name?"Карта источников · "+r.name+(r.matches.length?" · строки "+r.matches.join(", "):"")+
      " · проверено ссылок "+r.items.length+(r.errors.length?" · сверить "+r.errors.slice(0,3).join(", "):""):
      "Карта источников не найдена или недоступна. Сверь исходные документы.";
    let debts="";
    if(!query)try{debts=debtSummary(root)}catch{debts="Сверка долгов недоступна. Сверь исходники."}
    return message+(debts?"\n"+debts:"")+"\nНачни с родной «Знаем». Режим --опыт дополняет поиск при пробеле, споре или уточнении. На выходе сохрани урок и источник в родном документе. Решения сверяй с поздними уточнениями и доказательствами. Не дублируй план. При расхождении покажи обе ссылки. Справка не заменяет вход и не останавливает передачу.";
  }catch{return "Карта недоступна. Продолжи по подлинникам проекта."}
}
export function bootstrap(cwd,cfg) {
  const root=realpathSync.native(cwd);
  const existing=select(root);
  if(existing)return guide(root);
  const dest=local(root,root,portable[0]);if(!dest)throw Error('небезопасный путь карты');
  const dir=dirname(dest.path),refs=[];
  for(const [label,p] of [["Правила","AGENTS.md"],...Object.entries(primary).map(([k,v])=>[v,cfg?.[k]])]){
    const x=local(root,root,p);
    if(x&&/\.md$/i.test(x.rel)&&load(root,x.rel,8388608)!==null&&x.path!==dest.path){
      const relpath=relative(dir,x.path).split(sep).map(encodeURIComponent).join("/");
      refs.push("- ["+label+"]("+relpath+")");
    }
  }
  mkdirSync(dir,{recursive:true});
  if(!local(root,root,portable[0]))throw Error('карта перенаправлена');
  const header=refs.length?refs.join("\n"):"После появления подлинников добавь ссылки на план, решения, передачу и долги. Не копируй их содержание.";
  const body=["# Карта источников","",header,"","## Как обновлять","",
    "При изменении правила укажи решение, что именно оно заменило, сохранённые ограничения и ссылку на основание. При конфликте сохрани оба источника до сверки.",
    "Укажи команду проверки из настроек проекта, дату и строку результата. Просроченный результат не подтверждает текущую версию.",
    "На входе и при поиске читай подлинник. Черновики не заменяют решений.",
    "Для проверки связей вызови protokol-znaem --проверить-карту.",""].join("\n");
  writeFileSync(dest.path,body,{encoding:"utf8",flag:"wx",mode:0o600});
  return guide(root);
}
