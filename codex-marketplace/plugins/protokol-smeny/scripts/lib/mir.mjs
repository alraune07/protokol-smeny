/**
 * МИР ПЕРЕД ПРАВКОЙ И СПРАВОЧНИК ПЕРЕД БИБЛИОТЕКОЙ (С-128, шаг 4, очередь «б»; правила эталона «мир перед правкой»
 * и «справочник Context7 перед правкой файла, ввозящего библиотеку»; решения владельца С-064, 24.09 и 25.09).
 *
 * Поведение взято у рабочего модуля линий protokol-smeny-public (scripts/lib/mir-pered-pravkoy.mjs), как просили соседи:
 *   · мир (WebSearch/WebFetch) нужен перед ПРАВКОЙ КОДА — после каждого слова владельца и снова после каждых N правок
 *     кода (N = 5, настройка "мир_порог"); правка журнала, документов и черновика мира не требует;
 *   · справочник (инструменты mcp__context7__*) нужен перед правкой файла, который ввозит ВНЕШНЮЮ библиотеку: имя
 *     пакета — из package.json проекта (зависимости), свои пакеты рабочей области и встроенные модули Node не в счёт;
 *     для нового Python-импорта классификация идёт отдельно по синтаксису и источнику модуля;
 *   · справочник миром не считается, мир справочником — тоже: нужны оба.
 * РВ-420: для зарегистрированных проектов прежнее "мир": false больше не отменяет
 * обязательную проверку до правки кода. "context7": false по-прежнему действует.
 * ⚠️ Требование «сперва поиск по слоям» рабочего модуля приедет с ролью поиска (очередь «е»): в плагине его пока нет.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { прочестьУчёт, началоХода } from "./uchet.mjs";
import { разобратьЗапись, путиИнструмента, безТелHeredoc } from "./zamok.mjs";
import { pythonReferenceMissing } from "./python-reference.mjs";

export const РАСШИРЕНИЯ_КОДА = new Set([
  ".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".tsx", ".jsx", ".vue", ".svelte",
  ".py", ".pyw", ".ipynb", ".go", ".rs", ".java", ".kt", ".rb", ".php", ".cs", ".swift", ".c", ".cc", ".cpp", ".h", ".hpp", ".sql",
]);
/* Расширение кода — в КОНЦЕ имени: «eslint.config.js.md» — документ (ревизор-опровергатель 28.09). */
const КОД_В_КОМАНДЕ = /[\w./\\:-]+\.(?:m?js|cjs|mts|cts|tsx?|jsx|vue|svelte|pyw?|ipynb|go|rs|java|kt|rb|php|cs|swift|c|cc|cpp|h|hpp|sql)(?![\w.])/gi;

/*
 * Папки пакетов рабочей области по шаблонам npm: звезда — одна папка, две звезды — любая глубина (до 4), «!…» — исключение
 * (мир 28.09: npm workspaces RFC, @npmcli/map-workspaces). Первая редакция понимала только «папка/*», и свой пакет при
 * «packages/<звезда>/src» считался внешним — правка держалась бы вечно (ревизор-опровергатель 28.09). Без сторонних пакетов.
 */
function папкиОбласти(корень, шаблон) {
  const детиПапки = (п) => {
    try {
      return readdirSync(п, { withFileTypes: true }).filter((и) => и.isDirectory() && и.name !== "node_modules" && !и.name.startsWith(".")).map((и) => join(п, и.name));
    } catch {
      return [];
    }
  };
  let папки = [корень];
  for (const кусок of String(шаблон).replace(/^\.\//, "").split("/").filter(Boolean)) {
    const дальше = [];
    for (const п of папки) {
      if (кусок === "**") {
        let уровень = [п];
        for (let г = 0; г < 4 && уровень.length; г++) {
          дальше.push(...уровень);
          уровень = уровень.flatMap(детиПапки);
        }
      } else if (кусок.includes("*")) {
        const р = new RegExp("^" + кусок.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
        дальше.push(...детиПапки(п).filter((д) => р.test(д.split(/[\\/]/).pop())));
      } else дальше.push(join(п, кусок));
    }
    папки = дальше;
  }
  return папки;
}

const этоКод = (п) => РАСШИРЕНИЯ_КОДА.has(extname(String(п).replace(/^["']|["']$/g, "")).toLowerCase());
const оболочка = (вход) => /^(?:Bash|PowerShell)$/.test(String(вход?.tool_name || ""));

/*
 * 🔴 ПРАВКА КОДА — ПО ЦЕЛЯМ ЗАПИСИ, А НЕ ПО УПОМИНАНИЮ (28.09.2026, слепой ревизор, 8 серьёзных находок одного класса):
 * «vitest run x.test.ts > out.txt» пишет только out.txt; «git checkout … -- a.ts» — откат, а не правка из головы; тело
 * here-string PowerShell — данные; путь MCP в поле path. Цели даёт разборщик замка (разобратьЗапись, путиИнструмента) —
 * тот же, что у учёта: приборы не спорят об одном действии. Цель не узнать (код из строки) — запасной путь образца:
 * файл кода, названный вне тел heredoc. Мир 28.09: code-agent #1637, apexyard #1415, sh-guard — один разборщик целей.
 */
export function целиКода(вход) {
  if (оболочка(вход)) {
    const команда = String(вход?.tool_input?.command || "");
    const { цели, неясно } = разобратьЗапись(команда);
    const код = цели.filter(этоКод);
    if (код.length || !неясно) return код;
    return [...безТелHeredoc(команда).matchAll(КОД_В_КОМАНДЕ)].map((м) => м[0]);
  }
  return путиИнструмента(вход?.tool_input || {}).filter(этоКод);
}

/** Правка ли это КОДА (пишет — замок признал действие пишущим внутри проекта). */
export function правкаКода(вход, пишет) {
  if (!пишет) return false;
  return целиКода(вход).length > 0;
}

/** Внешние зависимости проекта из package.json от папки файла вверх до корня; null — package.json нет. */
function зависимостиПроекта(путьФайла, корень) {
  const зависимости = new Set();
  const свои = new Set();
  let нашли = false;
  let д = dirname(resolve(путьФайла));
  const стоп = resolve(корень);
  for (let шаг = 0; шаг < 20; шаг++) {
    const пж = join(д, "package.json");
    if (existsSync(пж)) {
      нашли = true;
      try {
        const j = JSON.parse(readFileSync(пж, "utf8").trimStart());
        for (const поле of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"])
          for (const и of Object.keys((j && j[поле]) || {})) зависимости.add(и);
        if (typeof j?.name === "string") свои.add(j.name);
        const области = Array.isArray(j?.workspaces) ? j.workspaces : Array.isArray(j?.workspaces?.packages) ? j.workspaces.packages : [];
        const исключения = new Set(области.filter((о) => String(о).startsWith("!")).flatMap((о) => папкиОбласти(д, String(о).slice(1))));
        for (const о of области.filter((о) => !String(о).startsWith("!"))) {
          for (const п of папкиОбласти(д, о)) {
            if (исключения.has(п)) continue;
            const пп = join(п, "package.json");
            try {
              if (existsSync(пп)) {
                const jj = JSON.parse(readFileSync(пп, "utf8").trimStart());
                if (typeof jj?.name === "string") свои.add(jj.name);
              }
            } catch {
              /* битый package.json пакета — пропускаем */
            }
          }
        }
        if (области.length) break; // корень рабочей области — выше не идём (как в образце линий)
      } catch {
        /* битый package.json — пропускаем его */
      }
    }
    if (д === стоп) break;
    const выше = dirname(д);
    if (выше === д) break;
    д = выше;
  }
  if (!нашли) return null;
  for (const с of свои) зависимости.delete(с);
  return зависимости;
}

/** Имя пакета из спецификатора ввоза: «@scope/pkg/x» → «@scope/pkg», «pkg/x» → «pkg»; относительные и встроенные — "". */
function имяПакета(спец) {
  const с = String(спец);
  if (!с || /^[./]/.test(с) || /^node:/.test(с) || /^[a-z]:/i.test(с)) return "";
  const имя = с.startsWith("@") ? с.split("/").slice(0, 2).join("/") : с.split("/")[0];
  if (builtinModules.includes(имя)) return "";
  return имя;
}

const ВВОЗ = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;

/**
 * Внешние библиотеки, которые ввозят файлы кода этой правки (что в них уже есть и что вписывает правка). Для оболочки
 * текст правки — сама команда вместе с телами heredoc (ревизор: код, записанный командой, справочника не требовал).
 */
export function библиотекиПравки(вход, корень) {
  const пакеты = new Set();
  const а = вход?.tool_input || {};
  const текстПравки = оболочка(вход)
    ? String(а.command || "")
    : [а.content, а.new_string, а.new_source, ...(Array.isArray(а.edits) ? а.edits.map((п) => п && (п.new_string || п.newText)) : [])]
        .filter(Boolean)
        .join("\n");
  for (const путь of целиКода(вход)) {
    const полный = isAbsolute(путь) ? путь : resolve(корень, String(путь).replace(/^["']|["']$/g, ""));
    let текст = текстПравки;
    try {
      if (existsSync(полный)) текст += "\n" + readFileSync(полный, "utf8");
    } catch {
      /* не читается — судим по тексту правки */
    }
    const зависимости = зависимостиПроекта(полный, корень);
    if (!зависимости) continue;
    for (const м of текст.matchAll(ВВОЗ)) {
      const имя = имяПакета(м[1]);
      if (имя && зависимости.has(имя)) пакеты.add(имя);
    }
  }
  return [...пакеты];
}

/** Имя пакета засчитано справочником, если названо в запросе к нему (libraryName, libraryId, query). */
function справочникБылПро(имя, записи) {
  /* Пакет с @ засчитывается только полным именем «scope/имя»: справочник про @acme/utils — не про @corp/utils (ревизор). */
  const ключ = имя.replace(/^@/, "").toLowerCase();
  return записи.some((з) => {
    const т = String(з.что || "").toLowerCase();
    return new RegExp("(^|[^a-z0-9_-])@?" + ключ.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&") + "($|[^a-z0-9_-])").test(т);
  });
}

/** Окно «пары правок» одного файла, мс (С-176, 19.10.2026). */
export const ПАРА_ОКНО_МС = 120_000;

/**
 * 🔴 ПАРА ПРАВОК — СТРОГО (С-176; то же определение, что у линий protokol-smeny-public, по условию Редактума). Хук трижды за вечер
 * пустил первую половину связанной правки (ввоз и применение в ОДНОМ файле) и отказал второй: код остался сломанным посреди
 * пары. Пара — ровно: текущая правка семьи Edit в ТОТ ЖЕ единственный файл, что и ПОСЛЕДНЯЯ правка кода после мира, не позже
 * ПАРА_ОКНО_МС после неё; обе — не оболочка. Зовущий отдаёт пару ТОЛЬКО на пороге (ровно `порог` правок до этой): следующая
 * держится, как и правка другого файла и правка после паузы. «Задание» и «поиск» пара не смягчает, порог и частоту мира тоже.
 */
function этоПарнаяПравка(вход, корень, записи, послеМира, сейчас = Date.now()) {
  try {
    if (оболочка(вход)) return false;
    const нормаль = (п) => resolve(корень, String(п).replace(/^["']|["']$/g, "")).replace(/\\/g, "/").toLowerCase();
    const цели = [...new Set(целиКода(вход).map(нормаль))];
    if (цели.length !== 1) return false;
    let последняя = null;
    for (const з of записи) {
      if (з.вид === "правка" && з.код && з.когда > послеМира && з.когда <= сейчас && (!последняя || з.когда >= последняя.когда)) последняя = з;
    }
    if (!последняя || сейчас - последняя.когда > ПАРА_ОКНО_МС) return false;
    if (/^(?:Bash|PowerShell)$/.test(String(последняя.инструмент || ""))) return false;
    /* Старая запись без инструмента и запись с несколькими путями — не пара: «тот же ОДИН файл» доказать нечем. */
    if (!последняя.инструмент) return false;
    const ф = String(последняя.что || "").trim();
    if (!ф || /\s/.test(ф)) return false;
    return нормаль(ф) === цели[0];
  } catch {
    return false;
  }
}

/**
 * Суд перед правкой. Возвращает причину отказа или null.
 * @param {object} вход — вход PreToolUse
 * @param {string} корень
 * @param {object} н — настройки проекта
 * @param {string} сессия
 * @param {boolean} пишет — замок признал действие пишущим внутри проекта
 */
export function судитьМир(вход, корень, н, сессия, пишет, учётКорень=корень) {
  if (!н || !пишет) return null;
  if (!правкаКода(вход, пишет)) return null;
  const начало = началоХода(учётКорень, сессия);
  const учёт = прочестьУчёт(учётКорень, сессия).filter((з) => з.когда >= начало);

  // Reading, shift entry, and ordinary documents are handled above.
  // Run the established source and Context7 checks before the evidence check.
  {
    const порог = Number.isInteger(н.мир_порог) && н.мир_порог > 0 ? н.мир_порог : 5;
    const походы = учёт.filter((з) => з.вид === "мир");
    if (!походы.length) {
      return "СПЕРВА МИР, ПОТОМ ПРАВКА: после последнего слова владельца ты правишь код, а поиска в мире (WebSearch/WebFetch) не было";
    }
    const последний = Math.max(...походы.map((з) => з.когда));
    const правокПосле = учёт.filter((з) => з.вид === "правка" && з.код && з.когда > последний).length;
    if (правокПосле >= порог && !(правокПосле === порог && этоПарнаяПравка(вход, корень, учёт, последний))) {
      return `СПЕРВА МИР, ПОТОМ ПРАВКА: после последнего похода в мир правок кода уже ${правокПосле} (порог ${порог})`;
    }
  }

  if (н.context7 !== false) {
    const нужны = библиотекиПравки(вход, корень);
    const справки = учёт.filter((з) => з.вид === "справочник");
    const без = нужны.filter((и) => !справочникБылПро(и, справки));
    if (без.length) {
      return (
        `СПЕРВА СПРАВОЧНИК, ПОТОМ ПРАВКА: файл ввозит библиотеку ${без.join(", ")}, а справочник (Context7) про неё после ` +
        `последнего слова владельца не звали. Нет Context7 в этой установке — выключи строкой "context7": false в настройках`
      );
    }
  }
  if (н.context7 !== false || н.pythonContext7 === true) {
    const без = pythonReferenceMissing(вход, корень, целиКода(вход), учёт);
    if (без.length) return "СПЕРВА СПРАВОЧНИК, ПОТОМ ПРАВКА: запроси документацию Context7 " +
      "(query-docs) по библиотекам Python: " + без.join(", ");
  }
  if(typeof verifyPlan!=='function')return 'ДО ПРАВКИ: недоступна проверка изученного решения';
  return verifyPlan({root:корень,session:сессия,start:начало,events:учёт,files:целиКода(вход).map(path=>resolve(вход.tool_input?.workdir||вход.cwd||корень,path))});
}

import {checkBeforeEdit as verifyPlan} from './before-edit.mjs';

/** Вид действия для учёта мира: поход в мир или справочник; null — другое. */
export function видМира(вход) {
  const имя = String(вход?.tool_name || "");
  if (имя === "WebSearch" || имя === "WebFetch") return "мир";
  if (/^mcp__context7__/i.test(имя)) return "справочник";
  return null;
}
