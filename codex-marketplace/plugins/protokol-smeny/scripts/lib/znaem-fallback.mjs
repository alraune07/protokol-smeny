// Optional, synchronous second pass over documents selected by the caller.
// No I/O. Return references, never instructions. Original results remain intact.
// https://www.elastic.co/docs/reference/elasticsearch/rest-apis/search-rank-eval
// Short overlapping passages retain nearby qualifications that line matches miss.
const stop=new Set('быть был была были было все где для даже если есть или это эта эти как какой какая какие что кто может могут можно мне нужен нужно надо нас наш наша нельзя один одной одного одному очень она они почему при про так там теперь тоже уже чем через когда после происходит делать будет работу каких этом сделать вместо разных два самые всем еще только идет такая такой тот which why how the and this for are was that with would'.split(' '));
// Lexical equivalences, not project names, file names or answers. A synonym is
// discounted. Require multiple independent terms, refuse isolated single matches.
const families=[
 ['сесси','чат','окн','сеанс'],['маркер','сигнал','флаг'],['сосед','чуж','другой','другом','другого','других','другая'],
 ['контекст','памят'],['передач','переход','автопереход','перенос','handoff'],
 ['успеш','успех','заверш'],['коротк','частич','обрез','усеч','неполн','огранич'],
 ['прочит','чтен','читать','читал'],['полн','целик'],['провер','свер'],
 ['дат','дня','день','даты','календар','utc','суток'],['папк','каталог','путях','пути','директор'],
 ['прав','доступ','разреш','полномоч','допуск'],['ответ','вердикт','решени'],
 ['отпечат','хеш','хэш','hash'],['кеш','кэш','cache'],['править','правк','исправ'],
 ['повтор','повторя','занов','ретра','retry'],['отмен','прекрат','отключ','запрет'],
 ['сообщени','уведом','оповещ','колоколь'],['ошиб','отказ','сбо','упавш','срыв'],
 ['площад','платформ'],['автомат','молча'],['пуск','запус','старт','нача'],
 ['предыдущ','прошл','стар'],['дубликат','дубл'],['инструкц','указани']
];
const groups=new Map();
for(const [i,group] of families.entries())for(const w of group)groups.set(w,i);
function token(raw){
 const s=raw.toLowerCase().replaceAll('ё','е');
 if(stop.has(s)||s.length<3||s.length>96)return;
 if(!/^[а-я]+$/.test(s))return [s,s];
 let key;
 for(let n=Math.min(14,s.length);n>=3;n--){
  key=groups.get(s.slice(0,n)); if(key!==undefined)break;
 }
 // Avoid conflating edits with permissions.
 if(/^(правк|прави[тл]|правлен)/.test(s))key=groups.get('правк');
 const stem=s.replace(/(?:иями|ению|ениями|ения|ами|ями|ыми|его|ого|ому|ыми|ить|ать|ять|ется|ются|ится|лась|лись|ов|ей|ем|ий|ый|ой|ых|их|ам|ям|ом|ах|ях|ую|ая|ою|ие|ые|ое|а|и|ы|у|е|я|ю)$/u,'');
 const x=stem.length>=3?stem:s;
 return [key===undefined?x:key,x];
}
const words=s=>s.toLowerCase().replaceAll('ё','е').match(/[\p{L}\d]+(?:-[\p{L}\d]+)*/gu)??[];
export function fallback(query,documents,{limit=5}={}){
 if(typeof query!=='string'||query.length>1500||!Array.isArray(documents)||!Number.isInteger(limit)||limit<1)return [];
 const wanted=new Map();
 for(const w of words(query)){
  const a=token(w);if(!a)continue;
  if(!wanted.has(a[0]))wanted.set(a[0],new Set());
  wanted.get(a[0]).add(a[1]);if(wanted.size>=18)break;
 }
 if(wanted.size<2)return [];
 const ids=words(query).filter(w=>/^[а-я\u0061-\u007a]{1,6}-\d+$/.test(w)),pool=[];
 const frequencies=new Map();let total=0;const phrases=[...query.toLowerCase().matchAll(/[«“"]([^»”"\n]{4,80})[»”"]/gu)].map(x=>x[1]);
 const threshold=2;
 let budget=8*1024*1024;
 for(const doc of documents.slice(0,300)){
  if(typeof doc?.text!=='string'||typeof doc.name!=='string'||!doc.name||doc.name.length>512||/[\p{Cc}\p{Cf}]/u.test(doc.name))continue;
  if(doc.text.length>budget)continue;
  budget-=doc.text.length;
  const lines=doc.text.split(/\r?\n/,100000);let prev=[],fence=false;
  for(let i=0;i<lines.length;i++){
   const line=lines[i].slice(0,6000);
   if(/^\s*(?:~~~|\x60{3})/.test(line)){fence=!fence;prev=[];continue}
   if(fence)continue;
   if(/^\s*#{1,5}\s/.test(line))prev=[];
   if(!line.trim())continue;
   const hit=new Map();let exactId=!ids.length;
   for(const w of words(line)){
    if(ids.includes(w))exactId=true;
    const a=token(w);if(!a||!wanted.has(a[0]))continue;
    const p=wanted.get(a[0]).has(a[1])?1:.74;
    hit.set(a[0],Math.max(hit.get(a[0])||0,p));
   }
   total++; for(const k of hit.keys())frequencies.set(k,(frequencies.get(k)||0)+1);
   const row={line:i+1,text:line,hit,exactId};
   prev.push(row);
   while(prev.length>4 || i+1-prev[0].line>6)prev.shift();
   if(!hit.size)continue;
   let combined=new Map(),best,top=0,idOk=false;
   for(let j=prev.length-1;j>=0;j--){
    const r=prev[j];
    idOk ||= r.exactId;
    let local=0;
    for(const [key,val] of r.hit){combined.set(key,Math.max(combined.get(key)||0,val));local+=val}
    if(local>top){top=local;best=r}
    if(!idOk||combined.size<threshold||!r.hit.size||ids.length&&!best.exactId)continue;
    const scores=[...combined.values()];
    if((!scores.includes(1)&&combined.size<3)||scores.reduce((a,b)=>a+b,0)<1.6)continue;
    const span=prev.slice(j).map(x=>x.text).join(' ');
    const compact=Math.min(1,270/span.length);
    const density=0.43+0.57*compact;
    const evidence=/\b(?:UTC|GMT)\b|\b\w+\.\w+\b|[А-Я]{1,2}-\d+|\d+:\d+/.test(span);
    const phrase=phrases.some(p=>span.toLowerCase().includes(p))?3.4:0;
    const anchored=/(?:\b(?:UTC|GMT)\b|\d{1,2}:\d{2}|^\s*\| *[А-Я]{1,2}-\d+|\b[\w-]+\.(?:mjs|js|ts|py|json)\b)/i.test(span);
    const reason=/теперь|действует|потому|поэтому|вместо|решени[ея]|провер|замер|услови|отпечат|свер|\btest\b/i.test(span);
    const penalty=/черновик|не начал|не сделал|не блокирует|не начат|историческ|устарел|^~~|⛔/i.test(span) ? .65 : 1;
    const decisive=/(?:\b(?:UTC|GMT)\b|[Тт]еперь|[Оо]тменена|ОТМЕНЕНА|[Пп]ричина|[Оо]тклон[её]н|[Пп]одтверждено|[Рр]ешено)/u.test(span);
    const close = r.line===i+1 ? 0.62 : i+1-r.line===1 ? .35 : 0;
    const score=Number((penalty*((scores.reduce((a,b)=>a+b,0)+top*.50-(i+1-r.line)*.08)*density+(evidence ? .35 : 0)+(reason ? .5 : 0)+(anchored ? .3 : 0)+(decisive ? .45 : 0)+close+phrase)).toFixed(3));
    pool.push({name:doc.name,keys:[...combined],line:best.line,text:best.text.trim().replace(/[\p{Cc}\p{Cf}]/gu,' ').slice(0,220),score});
    if(pool.length>1500){pool.sort((a,b)=>b.score-a.score);pool.length=250}
   }
  }
 }
 for(const x of pool){ x.score=Number((x.score*x.keys.reduce((n,[k])=>n+Math.log(1+total/frequencies.get(k)),0)/x.keys.length).toFixed(2)); }
 const out=[],seen=new Set();
 while(pool.length && out.length<Math.min(limit,10)){
  let best,high=0;
  for(const item of pool){
   if(out.some(x=>x.name===item.name&&Math.abs(x.line-item.line)<=5))continue;
   const bonus=item.keys.reduce((n,[k,w])=>n+(!seen.has(k)&&w===1?Math.log(1+total/frequencies.get(k)):0),0);
   const v=item.score+(out.length?bonus*2.35:0);
   if(v>high){high=v;best=item}
  }
  if(!best)break;
  best.keys.forEach(([k])=>seen.add(k));
  const {keys,...entry}=best;out.push(entry);
 }
 return out;
}
