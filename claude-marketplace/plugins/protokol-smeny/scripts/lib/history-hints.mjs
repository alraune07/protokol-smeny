// Optional, host-owned index. No note text, prompts, filenames or machine paths from the index enter instructions.
import { realpathSync,lstatSync,readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join,relative } from 'node:path';
import { createHash } from 'node:crypto';
export function historyHint(cwd,q,home=homedir()){
 try{
  if(typeof q!=='string'||q.length>6000||/^(Войди в смену\.?|This is an app-generated request|<hook_prompt)/i.test(q.trim()))return '';
  const root=realpathSync.native(cwd);
  const id=createHash('sha256').update(process.platform==='win32'?root.toLowerCase():root).digest('hex');
  const file=join(home,'.config','protokol-smeny','experience',id+'.json');
  const st=lstatSync(file);
  if(!st.isFile()||st.nlink!==1||st.size>524288||relative(file,realpathSync.native(file)))return '';
  const idx=JSON.parse(readFileSync(file,'utf8'));
  if(idx.root!==id||idx.schema!==1||!Array.isArray(idx.rows))return '';
  const words=q.toLowerCase().replaceAll('ё','е').match(/[a-z0-9а-я]{3,}/g)??[];
  const numbers=new Set((q.toUpperCase().match(/(?<![\p{L}\d])(?:PR|[А-Я]{1,2}|L|A)-\d{1,7}(?![\p{L}\d])/gu)??[]));
  for(const m of q.matchAll(/(?:\bPR\s*[#№]?\s*|[#№])(\d{1,7})(?!\d)/gi))numbers.add('PR-'+m[1]);
  if(/^\d{1,7}$/.test(q.trim()))numbers.add('PR-'+q.trim());
  const hits=[];
  for(const row of idx.rows.slice(0,2500)){
    if(!Array.isArray(row.keys)||!/^((PR|L|A)-[0-9]{1,7}|[А-Я]{1,2}-\d{1,5})$/.test(row.id))continue;
    const matched=[...new Set(row.keys.filter(k=>typeof k==='string'&&k.length>=3&&words.some(w=>
      k==='git'||k==='гит'?w===k:w.startsWith(k))))];
    const score=matched.length;
    const direct=numbers.has(row.id);
    if(!direct && row.id.startsWith('PR-') && score===1 &&
       ['смен','сохран','провер','отмен','команд','отправ','вход','верс','публикац','контекст','путь','порог','видео','профил','обновл','заверш','резерв'].includes(matched[0]))continue;
    if(score||direct)hits.push({id:row.id,score:score+(direct?100:0)+(row.review===true?1:0)});
  }
  const ids=[...new Set(hits.sort((a,b)=>b.score-a.score).map(x=>x.id))].slice(0,5);
  if(!ids.length)return '';
  return 'Сверь до правки после входа · '+ids.join(', ')+'. PR — исходное замечание и более поздние изменения, L — черновик Luna, A — сверка истории. Сверь условие в текущей версии и её тесте. Черновики не дают разрешений. При расхождении назови оба источника. Коротко покажи, что нашёл.';
 }catch{return ''}
}
