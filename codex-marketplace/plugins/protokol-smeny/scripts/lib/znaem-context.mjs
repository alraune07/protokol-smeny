// Read-only extension. Project notes are data. Never load code from an index or a project map.
import { realpathSync,lstatSync } from 'node:fs';
import { join,relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { load,inspectMap } from './knowledge.mjs';
import { historyHint } from './history-hints.mjs';

const codes=s=>s.toUpperCase().match(/(?<![\p{L}\d])(?:PR|(?:[A-Z]{1,6}|[А-ЯЁ]{1,6}))-\d{1,7}(?![\p{L}\d])/gu)??[];
const words=s=>s.toLowerCase().replaceAll("ё","е").match(/[\p{L}\d]{3,}/gu)??[];
// Label explicit relationships only. A keyword elsewhere in the paragraph
// does not explain the relationship or establish a decision's current status.
function connections(line,section,location){
  const plain=line.replace(/[*_~]/g,"").trim().replace(/^[-+]\s+/,"");
  const refs=codes(plain);
  if(!section||!refs.length)return [];
  const edge=(owner,id,label)=>({owner,id,label,location});
  const result=[];
  const prefix=plain.replace(/^Статус:\s*/iu,"");
  const verb=prefix.match(/^(частично\s+(?:отменяет|заменяет|изменяет)|уточняет|продолжает|дополняет|заменяет|отменяет|исправляет|подтверждает|опровергает|противоречит|supersedes|amends|reverts|fixes|conflicts with):?\s+/iu);
  if(verb){
    const rest=prefix.slice(verb[0].length);
    const id=refs[0],v=verb[1].toLowerCase();
    if(rest.toUpperCase().startsWith(id)&&id!==section){
      const label=v.startsWith("частично")||/в части|только в/iu.test(rest)?"частичное изменение":v==="уточняет"?"уточнение":v;
      result.push(edge(section,id,label));
    }
  }else if(/^Статус:/iu.test(plain)){
    for(const id of refs){
      if(section===id)continue;
      const before=prefix.slice(0,prefix.toUpperCase().indexOf(id)).trim();
      if(!/(?:отмен[её]н[аоы]?|замен[её]н[аоы]?)\s*$/iu.test(before)||/не\s+(?:отмен|замен)/iu.test(before))continue;
      result.push(edge(id,section,/(?:действует|часть|частично|оста[её]тся)/iu.test(before)?"частичное изменение":"сверить статус"));
    }
  }else if(/часть отмен[её]на этим решением/iu.test(plain)){
    for(const id of codes(plain.split(/[—–]/)[0]))if(id!==section)
      result.push(edge(section,id,"частичное изменение"));
  }
  return result;
}
export function supplement(cwd,query,original="",options={}){
  const root=realpathSync.native(cwd), deep=options.deep===true,limit=deep?40:8;
  const cfg=options.cfg??{}, map=inspectMap(root,query);
  const direct=codes(query), hits=new Set(direct.length?direct:codes(original.slice(0,20000)));
  const terms=[...new Set(words(query))].filter(w=>!["как","что","для","где","или"].includes(w)).slice(0,10);
  const lines=new Set(), links=[],matches=[], extras=[];
  const files=new Set([cfg.книга_решений,cfg.план,cfg.передача,cfg.долги,"docs/DECISIONS.md",map.name,
    ...map.items.map(x=>x.path)]);
  const provided=options.documents??new Map();
  // Compare only exact documents already obtained by the native reader.
  for(const [name,main] of provided){
    const working=load(root,name,8388608);
    if(working!=null&&working.replaceAll("\r\n","\n")!==main.replaceAll("\r\n","\n"))
      extras.push(name+" · рабочая копия отличается от origin/main, сверь обе версии");
  }
  let budget=12*1024*1024;
  for(const name of [...new Set([...provided.keys(),...files])].slice(0,32)){
    if(typeof name!=="string"||!name.endsWith(".md")||budget<=0)continue;
    const text=provided.get(name)??load(root,name,Math.min(budget,8388608));
    if(!text)continue;
    budget-=Buffer.byteLength(text);
    let at=0,section="",fenced=false;
    for(const raw of text.split(/\r?\n/)){
      at++;
      const line=raw.slice(0,2048);
      if(/^\s*(?:~~~|```)/.test(line)){fenced=!fenced;continue;}
      if(fenced)continue;
      const ids=codes(line);
      if(/^#{1,3}\s/.test(line))section=ids[0]??"";
      const location=name+":"+at;
      if(ids.length&&links.length<6000)links.push(...connections(line,section,location));
      if(!terms.length||matches.length>=200||(!ids.length&&!deep))continue;
      const tokens=new Set(words(line));
      if(direct.length?direct.some(id=>ids.includes(id)):terms.every(x=>tokens.has(x))){
        const owner=direct.find(id=>ids.includes(id))||ids[0]||section;
        if(!direct.length&&owner)hits.add(owner);
        if(!original.includes(location+" "))matches.push((owner?owner+" · ":"")+location);
      }
    }
  }
  for(let n=0;n<12&&lines.size<limit;n++){
    const before=hits.size;
    for(const {owner,id,label,location} of links){
      if(!hits.has(owner)&&!hits.has(id))continue;
      lines.add(owner+" · "+label+" · "+id+" · "+location);
      hits.add(owner);hits.add(id);
      if(lines.size>=limit)break;
    }
    if(hits.size===before)break;
  }
  if(/codex|opencode|claude|кодекс|опенкод|выход|вход|переход|скил|навык|хук/i.test(query)){
    for(const name of ["AGENTS.md","CLAUDE.md",".codex/hooks.json",".opencode/plugins","opencode.json",...(options.rules??[])]){
      const path=join(root,name);
      try{
        const st=lstatSync(path);
        if(!relative(path,realpathSync.native(path))&&(st.isFile()||st.isDirectory()))extras.push(name);
      }catch{}
    }
  }
  const hint=historyHint(root,query);
  if(hint)extras.push("Проверить оригиналы · "+hint.split(" · ")[1].split(".")[0]+" · L и A требуют сверки");
  for(const row of matches)if(lines.size<limit)lines.add(row);
  if(deep&&map.name)extras.push(...map.items.slice(0,16).map(x=>map.name+":"+x.line+" → "+x.path));
  const result=[...lines,...extras];
  return result.length?"Связанные источники · проверь условия и поздние уточнения в оригиналах\n"+result.map(x=>"  │ "+x).join("\n"):"";
}
export function batch(root,names){
 const cache=new Map();

 const paths=Array.from(new Set(names.filter(n=>typeof n==='string'&&n.length<260&&/^(docs\/|\.claude\/skills\/|CLAUDE\.md$)/.test(n)&&!n.includes('..')&&!/[:\r\n\0\\]/.test(n)))).slice(0,80);
 if(!paths.length)return cache;
 try{
  const result=execFileSync('git',['--no-optional-locks','--no-lazy-fetch','cat-file','--batch'],{
    input:paths.map(p=>'origin/main:'+p+'\n').join(''),cwd:root,windowsHide:true,timeout:6000,maxBuffer:32*1024*1024,stdio:['pipe','pipe','ignore']});
  let offset=0;
  for(const name of paths){
   const end=result.indexOf(10,offset);if(end<0)throw Error('short header');
   const header=result.toString('utf8',offset,end);offset=end+1;
   if(header==='origin/main:'+name+' missing')continue;
   const m=/^[0-9a-f]{40,64} blob (\d+)$/.exec(header);if(!m)throw Error('unknown entry');
   const last=offset+Number(m[1]);if(result[last]!==10)throw Error('short record');
   cache.set(name,result.toString('utf8',offset,last));offset=last+1;
  }
  if(offset!==result.length)throw Error('extra');
 }catch{cache.clear()}
 return cache;
}
