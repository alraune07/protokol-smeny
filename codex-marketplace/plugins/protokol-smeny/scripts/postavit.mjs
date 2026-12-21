/**
 * УСТАНОВЩИК ПРОТОКОЛА В ПРОЕКТЕ — КОМАНДА `protokol-postavit` (С-128, шаг 4и). Устройство — lib/postavit.mjs и lib/novyy-proekt.mjs.
 *
 *   protokol-postavit                         показать, какие настройки создаст (ничего не пишет, код 0)
 *   protokol-postavit --запиши                создать .protokol/nastroyki.json и строку журнала в .gitignore
 *   protokol-postavit --проверки "<команда>"  задать команду проверок сам (П7: когда её не определить по файлам проекта; можно и --проверки=<команда>)
 *   protokol-postavit --объяви                вписать магазин protokol-smeny-public и плагин протокола в .claude/settings.json ПРОЕКТА
 *   protokol-postavit --с-модом               то же и мод «Панель победы» (там, где мод уже стоит, он не объявляется — хуки задвоятся)
 *
 * Неизвестный флаг или лишнее слово — код 2 (опечатка `--проверка` не должна молча пропасть).
 * Ставит протокол В ПРОЕКТ (файл настроек), а не плагин на машину: установка плагина — действие человека по его слову (С-128, п. 6):
 *   /plugin marketplace add alraune07/protokol-smeny   →   /plugin install protokol-smeny@protokol-smeny-public
 * Объявление в настройках проекта ничего не ставит; спросит ли приложение доверие и предложит ли установку на чистой машине — НЕ проверено живьём. Всё пишется только с --запиши.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { установить, проверитьОкружение, проверитьКомандуПроверок } from "./lib/postavit.mjs";
import { объявитьМагазин, модУстановленДругимПутём, плагинПротоколаДругогоМагазина } from "./lib/novyy-proekt.mjs";
import { включитьЧистыйВывод } from "./lib/chistka.mjs";
включитьЧистыйВывод();

const ПЛАГИН = join(dirname(fileURLToPath(import.meta.url)), "..");
const образец = JSON.parse(readFileSync(join(ПЛАГИН, "obrazec-nastroek.json"), "utf8").replace(/^﻿/, ""));
const ФЛАГИ = new Set(["--запиши", "--объяви", "--с-модом"]);

/** Разбор аргументов: { флаги, проверки } или { ошибка }. `--проверки=команда` равно `--проверки команда`. */
function разобрать(аргументы) {
  const арг = [];
  for (const а of аргументы) {
    const м = /^--проверки=([\s\S]*)$/.exec(а);
    if (м) арг.push("--проверки", м[1]);
    else арг.push(а);
  }
  const флаги = new Set();
  let проверки;
  for (let и = 0; и < арг.length; и++) {
    const а = арг[и];
    if (а === "--проверки") {
      const сырое = арг[и + 1];
      if (сырое === undefined || сырое.startsWith("--")) return { ошибка: '--проверки без значения: protokol-postavit --проверки "npm test"' };
      if (проверки !== undefined) return { ошибка: "--проверки задан дважды: оставь один (иначе второй молча затёр бы первый)" };
      const п = проверитьКомандуПроверок(сырое);
      if (п.ошибка) return { ошибка: `--проверки: ${п.ошибка}` };
      проверки = п.команда;
      и += 1;
    } else if (ФЛАГИ.has(а)) {
      флаги.add(а);
    } else {
      return { ошибка: `неизвестный аргумент «${а}»: знаю ${[...ФЛАГИ, "--проверки <команда>"].join(", ")}` };
    }
  }
  return { флаги, проверки: проверки ?? "" };
}

const разбор = разобрать(process.argv.slice(2));
if (разбор.ошибка) {
  console.log(`🔴 ${разбор.ошибка}`);
  process.exit(2);
}
const писать = разбор.флаги.has("--запиши");
const сМодом = разбор.флаги.has("--с-модом");
const объявлять = разбор.флаги.has("--объяви") || сМодом;
const проверки = разбор.проверки;

for (const п of проверитьОкружение()) console.log(`🔴 ${п}`);
const р = установить(process.env.CLAUDE_PROJECT_DIR || process.cwd(), { писать, образец, проверки });
if (р.ошибка) {
  console.log(`🔴 ${р.ошибка}`);
  process.exit(2);
}
if (р.уже) {
  console.log(`✅ Протокол в этом проекте уже заведён: ${р.файл}\n   Настройки не перезаписываю. Включить модули можно строками в этом файле: замок_отправки, вопрос_после_поиска, решение_с_цитатой, память.`);
  if (проверки) console.log(`   💡 --проверки не применён: файл настроек протокола правит человек, а не установщик (иначе доверие к файлу ничего бы не значило) — попроси владельца вписать поле «проверки» в этот файл (агент его не правит): ${JSON.stringify(проверки)}.`);
  if (р.записано && р.записано.length) console.log(`   ✅ Добавлено: ${р.записано.join(", ")} (прошлый запуск оборвался между двумя записями).`);
} else {
  console.log(`${писать ? "✅ УСТАНОВЛЕНО в проект" : "ПЛАН УСТАНОВКИ (ничего не записано)"}: ${р.корень}`);
  console.log(JSON.stringify(р.настройки, null, 2));
  if (р.заметки.length) console.log("\n💡 Поправь руками:\n" + р.заметки.map((з) => `   · ${з}`).join("\n"));
  if (писать) console.log(`\nЗаписано: ${р.записано.join(", ")}.`);
}

let код = 0;
if (объявлять) {
  const о = объявитьМагазин(р.корень, {
    сМодом,
    писать,
    модУстановлен: модУстановленДругимПутём({ корень: р.корень }),
    плагинПротоколаУстановлен: плагинПротоколаДругогоМагазина({ корень: р.корень }),
  });
  if (о.ошибка) {
    console.log(`\n🔴 --объяви: ${о.ошибка}`);
    код = 2;
  } else {
    console.log(`\n${писать ? "✅ ОБЪЯВЛЕНО" : "ПЛАН ОБЪЯВЛЕНИЯ (ничего не записано)"} в ${о.файл}: ${о.записано.length ? о.записано.join(", ") : "менять нечего"}`);
    if (о.заметки.length) console.log("💡 " + о.заметки.join("\n💡 "));
    console.log("   Само объявление ничего не ставит: на чистой машине приложение МОЖЕТ спросить доверие к магазину и предложить установку — это не проверено живьём; надёжный путь: /plugin marketplace add и /plugin install рукой.");
  }
}

if (код === 0 && писать && !р.уже) console.log("Дальше: начни новую сессию в проекте (хук поставит метку входа), потом protokol-vhod → прочти файл целиком → protokol-ekzamen.");
else if (код === 0 && !писать && !р.уже) console.log("\nЗаписать: та же команда с добавленным --запиши (флаги --проверки, --объяви, --с-модом повтори).");
if (код === 0 && писать && !р.уже) {
  // Existing projects and existing documents are never rewritten.
  try {
    const fs=await import("node:fs"),path=await import("node:path");
    const {путьДокумента}=await import("./lib/chistka.mjs");
    const target=путьДокумента(р.корень,р.настройки.долги||"docs/DOLGI.md");
    if (target&&!fs.existsSync(target)&&path.dirname(target)===path.join(р.корень,"docs")&&path.basename(target)==="DOLGI.md"){
      fs.mkdirSync(path.dirname(target),{recursive:true});
      if(!path.relative(path.dirname(target),fs.realpathSync.native(path.dirname(target))))
        fs.writeFileSync(target,"# Долги проекта\n<!-- панель: долги -->\n\nПорядок учёта и сверки в scripts/lib/DEBTS.md плагина.\n",{flag:"wx",mode:0o600});
    }
  } catch {console.log("Сверь доступность реестра долгов. Не перезаписывай документы.");}
  try { const {bootstrap}=await import("./lib/knowledge.mjs");console.log(bootstrap(р.корень,р.настройки)); }
  catch {console.log("Сверь карту источников. Установка сохранена.");}
}
process.exit(код);
