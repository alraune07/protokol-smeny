import {fileURLToPath} from "node:url";
import test from 'node:test';
import {strict as assert} from 'node:assert';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync,copyFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
const folder=fileURLToPath(new URL('../codex-marketplace/plugins/protokol-smeny/scripts/lib/',import.meta.url));
const mod=name=>import(pathToFileURL(join(folder,name+'.mjs')));
const m=await mod('porog');
const earlier = [
 "Орбита сдала смену штатно.", "Спутник повторно сдал смену при запасе контекста.",
 "По отчёту Спутника, смена сдана.", "Смена сдана Спутником.", "У Мастерской смена сдана.",
 "Планета: смена сдана. Оператор ведёт работу.", "Орбита: смена закрыта.",
 "В предыдущей сессии смена сдана.", "Предыдущую смену я сдал вчера.", "Вчера я сдал смену.",
 "Смену я действительно сдал 30 декабря в 06:29:12 МСК.", "Смену я сдал 30.12.2026 в 06:29:12.",
 "Мастерская закрыла смену.", "В прошлом окне я закрыл смену.", "Агент просто преждевременно сдал смену.",
 "Если смена сдана, перейдём дальше.", "Когда смена сдана, перейду к проекту.",
 "Смена сдана?", "Ты сдал смену? Все норм?", "Смена не сдана.", "Смена не была сдана.",
 "Я не закрыл смену.", "Не сдана смена.", "Я пока не сдал смену.", "Нельзя сказать, что смена сдана.",
 "Закрываю смену.", "«Смена сдана»", "`смена сдана`", "> смена сдана", "Пример:\n```txt\nСмена сдана.\n```",
 "Пример:\n~~~\nСмена сдана.\n~~~", "У соседа смена закрыта.", "Он сдал смену.",
 "Итог смены: пакет закрыт.", "Смена соседей закрыта.", "Я не сказал, что смена сдана.",
];
const current = [
 "Я сдал смену.", "Смену сдал.", "Смена сдана.", "Смена была сдана.", "Сдана смена.",
 "Смена: сдана.", "Сдача смены завершена.", "Смена 26.09 закрыта.", "Смена (утро) сдана.",
 "Итог: закрыла смену.", "Смена закрыта по памяти.", "Закрыл смену сейчас.", "Смена полностью и окончательно сдана.",
 "Смену я действительно сдал.", "Григорий, я закрыл смену.", "Я сдал смену в три часа.", "Я сдал смену в 06:29:12.",
 "Докладываю, что смена сдана.", "Сегодня, когда всё прогнал, смену сдал.",
 "Смена сдана, письмо соседям отправлено.", "Смена сдана: вчерашние хвосты тоже закрыты.",
 "Спутник сдал смену. Я сдал смену.", "Спутник сдал смену, а я закрыл смену.", "Сосед закрыл смену и я сдал смену.",
 "Вчера я сдал смену. Теперь я сдал смену.", "Смену я сдал 30 декабря в 06:29:12 МСК. Смена сдана.",
 "«Смена сдана» — это цитата. Смена сдана.", "Смена не сдана у соседей, моя смена закрыта.",
 "Смена сдана. Продолжаем?", "Не закрыл смену утром — закрыл смену сейчас, всё влито.",
 "Смена сдана, а у соседей пока нет.", "Прошла проверка. Смену я закрыл.",
 "Смена сдана, но код не опубликован.", "Смена сдана. В предыдущей сессии не получилось.",
 "Вчера Спутник сдал смену, а сегодня я сдал смену.", "Он сдал смену. Я свою смену закрыл.",
];
test("атрибуция каждого сообщения, независимо от имени проекта",()=>{
 const start=Date.parse("2026-12-30T15:00:00Z");
 for(const msg of earlier)assert.equal(m.заявленаСдача(msg,start),"",msg);
 for(const msg of current)assert.ok(m.заявленаСдача(msg,start),msg);
 for(const msg of earlier)assert.ok(m.заявленаСдача(msg+"\nТеперь я закрыл смену.",start),msg);
 assert.ok(m.заявленаСдача("Я сдал смену 30 декабря в 18:02:00 МСК.",start));
 assert.ok(m.заявленаСдача("Смену я сдал 31 февраля в 05:11 МСК.",start));
 assert.match(m.текстТекущихЗаявлений("Сосед закрыл смену, а я исправил ошибку."),/\nя исправил/);
 assert.match(m.текстТекущихЗаявлений("Закрыл задачу и смену."),/Закрыл задачу/);
 assert.match(m.текстТекущихЗаявлений("Смена закрыта. Влил [код](https://example.org/a_b)."),/https:\/\/example\.org\/a_b/);
 assert.ok(!m.текстТекущихЗаявлений("Смена закрыта.").includes("закрыта"));
 assert.match(m.текстТекущихЗаявлений("Смена закрыта. Код выкатил."),/выкатил/);
});

test("отдельные решения о текущем выходе и пороге памяти",async()=>{
 const u=await mod("uchet");
 const root=realpathSync.native(mkdtempSync(join(tmpdir(),"proof-106-")));
 const sid="current-session", state=join(root,".protokol/sostoyanie");
 mkdirSync(state,{recursive:true});
 const stop=(msg,high=false)=>{
   const n={порог_памяти:700000,окно_памяти:828400,вопрос_после_поиска:false};
   return String(u.судитьКонецХода({session_id:sid,cwd:root,last_assistant_message:msg,памятьCodex:{занято:high?760000:100,окно:828400,порог:700000}},root,sid,n)??"");
 };
 try{
  for(const high of [false,true])for(const msg of ["Орбита сдала смену.","В предыдущей сессии смена закрыта.","Она сдала смену, а я закрыл смену.","Я сдал смену."]){
    u.начатьХод(root,sid);
    const s=stop(msg,high);
    assert.equal(s.includes("СДАЧА БЕЗ ВЫХОДА"),msg.includes("я закрыл")||msg.startsWith("Я "),msg+" "+s);
    assert.equal(s.includes("ПОРОГ ПАМЯТИ"),high,msg+" "+s);
  }
  u.начатьХод(root,sid);
  m.поставитьМеткуСдачи(root,sid,["release pending"]);
  const name=join(state,'smena-sdana-'+sid+'.json'), mark=JSON.parse(readFileSync(name));
  assert.equal(mark.release,false);
  assert.ok(m.когдаСдана(root,sid));
  assert.doesNotMatch(stop("Смена закрыта.",true),/СДАЧА БЕЗ ВЫХОДА|ПОРОГ ПАМЯТИ/);
  assert.equal(m.когдаСдана(root,sid,[mark.когда+1]),0);
  for(const bad of [{сессия:"other"},{корень:tmpdir()},{когда:Date.now()+60000}]){
    writeFileSync(name,JSON.stringify({...mark,...bad}));
    assert.equal(m.когдаСдана(root,sid),0);
  }
  u.начатьХод(root,sid);writeFileSync(name,JSON.stringify({...mark,когда:Date.now()-10000}));
  assert.match(stop("Я сдал смену."),/СДАЧА БЕЗ ВЫХОДА/);
 }finally{rmSync(root,{recursive:true,force:true})}
});
