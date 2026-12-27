/**
 * ПОИСК ПО СЛОЯМ ПРАВДЫ — КОМАНДА `protokol-znaem` (С-128, шаг 4ж). Устройство — lib/znaem.mjs.
 *
 *   protokol-znaem "<тема>"
 *
 * Сперва поиск, потом ответ владельцу: ответ на его вопрос о теме часто уже записан в книге решений, плане, передаче, долгах,
 * журнале или канонах проекта. Вывод печатается ЦЕЛИКОМ и не режется `head`/`tail`: решение владельца стоит в начале, но совпадения
 * слабых слоёв ниже; обрезка прячет их (урок линий protokol-smeny-public).
 */
import { одноСтрока } from "./lib/chistka.mjs";
import { найтиНастройки } from "./lib/nastroyki.mjs";
import { искать } from "./lib/znaem.mjs";
import { включитьЧистыйВывод } from "./lib/chistka.mjs";
включитьЧистыйВывод();
const н = найтиНастройки(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const здесь = н.корень || process.env.CLAUDE_PROJECT_DIR || process.cwd();
if(!process.argv.slice(2).some(a=>['--карта','--проверить-карту','--help','--справка','-h'].includes(a))){
  const {wrapperReceipt}=await import('./lib/trial-event.mjs');
  wrapperReceipt(здесь);
}
const запрос = process.argv.slice(2).filter(a=>!a.startsWith("--")).join(" ").trim();
const карта=process.argv.includes("--проверить-карту")||process.argv.includes("--карта");
try {
  const {guide,inspectMap}=await import("./lib/knowledge.mjs");
  const x=inspectMap(здесь,запрос);
  if(карта||x.name&&!process.argv.includes("--полностью"))console.log(guide(здесь,запрос));
  if(карта){
    for(const link of x.items)console.log("  │ "+x.name+":"+link.line+" → "+link.path);
    process.exit(x.errors.length && process.argv.includes("--проверить-карту")?1:0);
  }
}catch{if(карта){console.error("Карта недоступна");process.exit(1)}}
if (!н.есть) {
  console.log("Протокола смены в этом проекте нет: не найден .protokol/nastroyki.json (до ближайшего .git).");
  process.exit(3);
}
if (н.ошибка) {
  console.log(`🔴 Файл настроек протокола сломан: ${одноСтрока(н.файл, 200)}\n   ${н.ошибка}`);
  process.exit(2);
}
if (!запрос) {
  console.log('protokol-znaem "<тема>": что уже записано про тему — решения, план, передача, долги, каноны, журнал проекта.');
  process.exit(2);
}

const docs=new Map();
let budget=8*1024*1024;
const collect=process.argv.includes("--полностью")?null:(name,text)=>{
 if(docs.size<300&&text.length<=budget&&!docs.has(name)){docs.set(name,{name,text});budget-=text.length;}
};
const { формы, слои } = искать(н.корень, н.настройки, запрос, collect);
if (!формы.length) {
  console.log(`🔴 В запросе «${запрос}» нет слов от трёх знаков: искать нечего. Назови тему словами или кодом (например С-028).`);
  process.exit(2);
}
console.log(`\n🔎 ЧТО УЖЕ ЗАПИСАНО ПРО: «${запрос}»\n   (ищу основы: ${формы.join(", ")})`);
let всего = 0;
for (const с of слои) {
  console.log(`\n══ ${с.имя} ══`);
  if (с.сказано) {
    console.log(`   слой ${с.сказано}`);
    continue;
  }
  if (!с.всего) {
    console.log("   по этим словам ничего");
    continue;
  }
  всего += с.всего;
  let предыдущий = "";
  for (const м of с.совпадения) {
    const место = `${одноСтрока(м.файл, 200)}:${м.номер}`;
    if (м.заголовок && м.заголовок !== предыдущий) console.log(`  ▸ │ ${одноСтрока(м.заголовок, 200)}`);
    предыдущий = м.заголовок;
    console.log(`    ${место}  │ ${одноСтрока(м.строка, 220)}`);
    if (м.рядом && !process.argv.includes("--полностью")) console.log(`    ${место}  │ ${одноСтрока(м.рядом, 220)}`);
  }
  if (с.всего > с.совпадения.length) console.log(`    …и ещё ${с.всего - с.совпадения.length} в этом слое: сузь запрос`);
}
console.log(
  всего
    ? "\n⚠️ Порядок силы: решения владельца > план > передача > долги > каноны > журнал; при споре побеждает верхний. Любой слой мог протухнуть: живой код сильнее."
    : "\n🔴 ОТРИЦАНИЕ ПОИСКА — НЕ ФАКТ. «Не нашлось» значит «по ЭТИМ словам не нашлось», а не «этого нет»: попробуй другие формы слов, код (С-028) и латиницу, посмотри сам предмет, прежде чем сказать владельцу «нет».",
);
if (!process.argv.includes("--полностью")) {
 try {
  const {fallback}=await import("./lib/znaem-fallback.mjs");
  const shown=new Set(слои.flatMap(s=>s.совпадения.map(m=>m.файл+":"+m.номер)));
  const extra=fallback(запрос,[...docs.values()]).filter(m=>docs.has(m.name)&&!shown.has(m.name+":"+m.line));
  if(extra.length)console.log("Возможные источники · проверь по подлиннику");
  for(const m of extra)console.log("  │ "+одноСтрока(m.name,200)+":"+m.line);
 } catch { /* Optional second pass. */ }
 try {
  const {supplement}=await import("./lib/znaem-context.mjs");
  const original=слои.flatMap(s=>(s.совпадения||[]).map(m=>m.файл+":"+m.номер+" "+(m.заголовок||""))).join("\n");
  const more=supplement(здесь,запрос,original,{cfg:н.настройки,deep:process.argv.includes("--опыт")});
  if(more)console.log(more);
 } catch { /* Optional data never blocks a native result. */ }
}
process.exitCode=0;
