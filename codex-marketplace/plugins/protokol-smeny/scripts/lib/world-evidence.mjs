// Release evidence only. No shell, network, model, hooks or mutable state.
// Decision/alternatives: https://github.com/adr/madr/blob/develop/template/adr-template.md
// Separate relevance check: https://www.elastic.co/docs/reference/elasticsearch/rest-apis/search-rank-eval
import {createHash} from 'node:crypto';
import {openSync, fstatSync, closeSync, readFileSync, realpathSync, lstatSync} from 'node:fs';
import {join, relative, isAbsolute} from 'node:path';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const canon = s => s.normalize('NFKC').toLowerCase().replace(/ё/g,'е')
  .replace(/[^\p{L}\d]+/gu,' ').trim();
const weak = /^(?:да|нет|тест|проба|работает|проверено|изучено|проверил|принято|успех|готово|ok|pass|done|test|true|todo|tbd|n a|пример|источник|ссылка|заполнить|см выше|все хорошо|без замечаний|все работает)$/;
const id = /^[a-z0-9_-]{8,100}$/i;
function must(ok,what){ if(!ok)throw new Error('Мир · '+what); }
function text(v,label){
  must(typeof v==='string' && v===v.trim() && v.length<=2048 && !/[\p{Cc}\p{Cf}]/u.test(v) && canon(v) && !weak.test(canon(v)),label);
  return v;
}
function read(dir,name){
  const path=join(dir,name);
  must(!relative(path,realpathSync.native(path))&&!lstatSync(path).isSymbolicLink(),'перенаправление '+name);
  const fd=openSync(path,'r');
  try{
    const stat=fstatSync(fd);
    must(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=262144,'размер или тип '+name);
    const bytes=readFileSync(fd);
    const content=new TextDecoder('utf-8',{fatal:true}).decode(bytes).replaceAll('\r\n','\n');
    must(!content.includes('\0'),'не текст '+name);
    return {content,hash:sha(bytes)};
  }finally{closeSync(fd)}
}
function proof(dir,commit,kind,section,needle){
  const f=read(dir,commit+'.'+kind+'.txt');
  must(section.sha256===f.hash,kind+' · материал изменился после проверки');
  const lines=f.content.split('\n');
  must(lines.shift()==='PACKAGE '+commit,kind+' · другая версия');
  if(kind==='recall')must(lines.shift()==='QUERY '+section.query,'повторный вопрос не совпадает');
  const evidence=lines.join('\n').trim();
  must(evidence&&lines.some(line=>line.includes(needle)),kind+' · наблюдение отсутствует в приложении');
  return evidence;
}
export function verifyWorld({commit,author,dir,challenge,project,judgment="PASS"}={}){
  must(typeof commit==='string'&&/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit),'требуется полная версия');
  must(typeof author==='string'&&id.test(author)&&typeof dir==='string'&&isAbsolute(dir),'автор или папка');
  if(commit.length===64)must(read(dir,commit+'.manifest.txt').hash===commit,'опись изменилась');
  const file=read(dir,commit+'.world.json');
  const v=JSON.parse(file.content);
    // Bind the receipt to the caller's registered root. Existing named
  // receipts are valid only when explicitly bound by the caller.
  must(typeof project==='string' && /^(?:[a-z][a-z0-9_-]{1,39}|[a-f0-9]{64})$/.test(project) &&
    v?.schema===1 && v.commit===commit && v.project===project,'проект или версия решения');
  const fields=new Set();
  function fact(value,label){
    const norm=canon(text(value,label));
    must(new Set(norm.split(' ')).size>=3&&!fields.has(norm),label+' · нужен отдельный содержательный вывод');
    fields.add(norm);
  }
  fact(v.task,'задача');
  const {source:s,trial:t,decision:d,result:r,recall:q}=v;
  must(s&&t&&d&&r&&q,'неполный разбор');
  const url=new URL(text(s.url,'первоисточник'));
  must(url.protocol==='https:'&&url.pathname!=='/'&&!url.username&&!url.password,'нужна конкретная страница первоисточника');
  text(s.version,'версия источника');
  must(!/^(?:main|head|latest|master|текущая|последняя)$/i.test(s.version),'укажи точную версию или дату');
  fact(s.mechanism,'как работает чужое решение');
  fact(s.limit,'границы применимости');
  must(['code','spec'].includes(s.access),'код или спецификация');
  text(s.code,'файл и функция либо раздел первоисточника');
  must(s.code!==s.url&&/[#:/§. ]/u.test(s.code),'где разобран механизм');
  fact(t.scenario,'опыт на копии');fact(t.expected,'критерий');
  const before=proof(dir,commit,'trial',t,text(t.observed,'наблюдение на копии'));
  must(['reuse','adapt','own','reject'].includes(d.choice),'решение по источнику');
  fact(d.alternative,'с чем сравнивали');fact(d.reason,'почему выбран этот путь');fact(d.effect,'какое следствие у выбора');
  text(r.location,'место применения в проекте');
  must(/[./:#§]/.test(r.location),'путь к месту применения');
  fact(r.check,'проверка результата после решения');
  const after=proof(dir,commit,'result',r,text(r.observed,'контрольное наблюдение'));
  must(before!==after,'вместо проверки результата скопирован исходный опыт');
  text(q.query,'независимый вопрос');fact(q.lesson,'вывод следующего агента');
  const target=text(q.target,'адрес результата');
  must(/[a-z\d_а-яё-]+\.md(?=[:#\s]|$)/iu.test(target),'назови найденный документ и строку');
  must(!/(?:https?:|\.md\b|\b[a-f0-9]{12,}\b|(?:К|РВ|С|Р)-\d+)/iu.test(q.query)&&!canon(q.query).includes(canon(target)),'вопрос уже содержит адрес или номер');
  const found=proof(dir,commit,'recall',q,target);
  must(found!==before&&found!==after,'поиск не подтверждён отдельной выдачей');
  must(typeof challenge==='string','нужен полный отзыв опровергателя');
  const lines=challenge.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const who=/^Reviewer: ([a-z0-9_-]{8,100})$/i.exec(lines.shift())?.[1];
  must(who&&who.toLowerCase()!==author.toLowerCase()&&['PASS','FIX'].includes(judgment)&&lines.pop()==='REVIEW CHALLENGE '+judgment+' '+commit,'несовпадение ревизора или его заключения');
  const marks=lines.filter(x=>/^WORLD REVIEW\b/.test(x.trim()));
  must(marks.length===1&&marks[0]==='WORLD REVIEW '+commit+' '+file.hash,'опровергатель не подтвердил точный комплект');
  fact(lines.filter(x=>x!==marks[0]&&!/^MUTATION REVIEW\b/.test(x.trim())).join(' ').trim(),'собственное заключение опровергателя');
  return true;
}
