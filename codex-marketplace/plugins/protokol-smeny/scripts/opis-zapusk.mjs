/**
 * ЗАПУСКАТЕЛЬ ЯДРА ОПИСИ — отдельный процесс (С-128; устройство — lib/opis.mjs).
 *
 *   node opis-zapusk.mjs <корень проекта> <путь к ядру>      (настройки описи — JSON в stdin)
 *
 * Зачем отдельным процессом: ядро разбирает код проекта (может не быть typescript, может быть тяжёлый разбор), и его сбой или
 * зависание не должны ронять вход и выход. Родитель держит срок и добивает жёстко, здесь только вызов и печать ответа.
 * Настройки идут через stdin, а не аргументом командной строки: словарь «кто пускает» может перевалить предел длины аргумента
 * (Windows — около 32 КБ; замер ревизора 20.10: блок 41 КБ давал «ядро упало»).
 * Ответ — метка + JSON `{ текст, покрытие? }`: всё, что ядро напечатало до метки (предупреждения, console.log), ответу не мешает.
 * Ядро ничего не пишет: запись описи — команда `protokol-opis --записать`.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const МЕТКА_ОТВЕТА = "\u0001опись-ответ\u0001";
const [корень, путьЯдра] = process.argv.slice(2);
try {
  const настройки = JSON.parse(readFileSync(0, "utf8") || "{}");
  /* require от package.json ПРОЕКТА: typescript и прочее ядро берёт у проекта, а не из папки плагина (иначе режим описи разойдётся с настоящим) */
  /* Код проекта (typescript из его node_modules) — только при доверии, выданном человеком; родитель сообщает его через PROTOKOL_OPIS_DOVERIE. Без доверия ядро идёт в честном режиме без typescript. */
  const requireИзПроекта =
    process.env.PROTOKOL_OPIS_DOVERIE === "1"
      ? createRequire(join(корень, "package.json"))
      : () => {
          throw new Error("проект не доверен: код его node_modules не исполняется");
        };
  const ядро = await import(pathToFileURL(путьЯдра).href);
  if (typeof ядро.собратьОпись !== "function") throw new Error("ядро не экспортирует собратьОпись({ корень, настройки })");
  const опись = await ядро.собратьОпись({ корень, настройки, requireИзПроекта });
  const текст = опись && typeof опись === "object" ? опись.текст : опись;
  if (typeof текст !== "string" || !текст.trim()) throw new Error("ядро вернуло пустой текст описи или не строку");
  const ответ = { текст };
  if (typeof ядро.покрытие === "function") {
    try {
      ответ.покрытие = await ядро.покрытие({ корень, настройки, requireИзПроекта });
    } catch (е) {
      /* покрытие карточек — добавка: её сбой не прячет свежесть самой описи */
      process.stderr.write(`покрытие не посчитано: ${е && е.message}\n`);
    }
  }
  process.stdout.write(`${МЕТКА_ОТВЕТА}${JSON.stringify(ответ)}`);
} catch (е) {
  process.stderr.write(`${(е && е.message) || е}\n`);
  process.exitCode = 1;
}
