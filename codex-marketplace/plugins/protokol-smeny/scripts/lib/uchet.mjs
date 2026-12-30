/**
 * УЧЁТ ДЕЙСТВИЙ СЕССИИ И СВЕРКА СЛОВ И ДЕЛ (С-128, шаг 4, очередь «а»; роли эталона «писарь учёта действий» и
 * «сверка слов и дел на Stop»; правила «доклад ⟲ после сжатия» и «сделано — только прогнанное после правки»).
 *
 * Учёт: после каждого инструмента — строка в `.protokol/sostoyanie/uchet-<сессия>.jsonl`: правка (файл проекта
 * инструментом или команда, которую замок признал пишущей) или прогон (команда проверок из настроек или известный
 * запуск тестов). Ход: слово владельца открывает новый ход — держания считаются заново.
 *
 * Сверка на конце хода держит ход, если:
 *   · было сжатие, а последнее сообщение не начинается с «⟲ после сжатия» и трёх строк (где мы · в работе · дальше);
 *   · в сообщении слово о готовности, а после последней правки проверок не было.
 * Держит ход так же, как рабочая сверка линий protokol-smeny-public: причина в поток ошибок и код 2 (проверено живьём —
 * «Stop hook feedback»). Предохранитель от круга: один род держания — один раз на ход.
 */
import { createHash as eventHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ПАПКА_СОСТОЯНИЯ, папкаСостояния, записатьСостояние, прочестьМетку, чистыйНомер } from "./sostoyanie.mjs";
import { судить, звеньяКоманды, подкомандаGit } from "./zamok.mjs";
import { заявленаСдача, текстТекущихЗаявлений, когдаСдана, порогВзят } from "./porog.mjs";
import { словаВладельца, ссылкаБезЦитаты, цитатыНеНайдены } from "./zakrytie.mjs";
import { записатьКрик } from "./kriki.mjs";

const файлУчёта = (корень, сессия) => join(корень, ПАПКА_СОСТОЯНИЯ, `uchet-${чистыйНомер(сессия)}.jsonl`);
const файлХода = (корень, сессия) => join(корень, ПАПКА_СОСТОЯНИЯ, `hod-${чистыйНомер(сессия)}.json`);
const файлДоклада = (корень, сессия) => join(корень, ПАПКА_СОСТОЯНИЯ, `doklad-nuzhen-${чистыйНомер(сессия)}.json`);

/*
 * 🔴 ПРОГОН — ЭТО ЗАПУСК, А НЕ УПОМИНАНИЕ (28.09.2026, ревизор-опровергатель): «echo "…npm run proverki…"» засчитывался
 * прогоном по подстроке. Теперь прогон узнаётся по ЗВЕНУ команды (тот же разборщик, что у замка): звено начинается с
 * команды проверок из настроек или с известного запуска тестов.
 */
const ЗАПУСК_ТЕСТОВ = /^(?:npx\s+)?(?:vitest|jest|mocha|pytest|playwright\s+test)\b|^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|t)\b|^(?:go|cargo|dotnet|mvn|gradle|gradlew|make|mix|swift|deno)\s+test\b|^\.\/gradlew\s+test\b|^(?:phpunit|rspec|ctest|tox|nox)\b/i;

/**
 * git-подкоманды, которые НЕ меняют файлы рабочего дерева (мир 19.10: ветка и тег делятся по аргументам, у остальных своё; для УЧЁТА неизвестное
 * считается правкой — ложное «не правка» пропустило бы сверку, а список ниже узкий). commit и add правят историю и индекс, а не содержимое:
 * коммит не обесценивает прогон, и «сделано» после него не требует нового (до 19.10 коммит считался правкой кода — сверка держала зря).
 */
const GIT_БЕЗ_ПРАВОК_ФАЙЛОВ = new Set(["commit", "add", "status", "log", "diff", "show", "branch", "tag", "push", "fetch", "remote", "rev-parse", "rev-list", "config", "ls-files", "ls-tree", "cat-file", "blame", "describe", "shortlog", "reflog"]);

/** Что это за действие для сверки: «правка», «прогон» или null (чтение, поиск, прочее). */
function одиночноеДействие(вход, корень, н) {
  const имя = String(вход?.tool_name || "");
  const команда = String(вход?.tool_input?.command || "");
  if (имя === "Bash" || имя === "PowerShell") {
    const своиПроверки = н && typeof н.проверки === "string" ? н.проверки.trim().replace(/\s+/g, " ").toLowerCase() : "";
    const прогон = звеньяКоманды(команда).some((з) => {
      const т = [з.глагол, ...з.аргументы].join(" ").toLowerCase();
      return (своиПроверки && (т === своиПроверки || т.startsWith(своиПроверки + " "))) || ЗАПУСК_ТЕСТОВ.test(т);
    });
    if (прогон) return "прогон";
    /* Команды самого плагина: прогон со свидетельством и поиск по слоям (звено команды, а не подстрока: «echo protokol-znaem» — не поиск). */
    const звенья = звеньяКоманды(команда);
    const скрипт = (з, имя) => /^node(?:\.exe)?$/i.test(з.глагол) && з.аргументы.some((а) => new RegExp(`[\\\\/]scripts[\\\\/]${имя}\\.mjs$`, "i").test(а));
    if (звенья.some((з) => з.глагол === "protokol-proverki" || скрипт(з, "proverki"))) return "прогон";
    if (searchCommand(команда,имя)) return "поиск";
  }
  /* Пишущее действие распознаёт замок правок — одна мерка на оба прибора (урок двух линий «приборы противоречат»).
     Инструмент без пути (mcp__jira__update_issue) файлов проекта не правит — это не правка для сверки (ревизор 28.09). */
  const причина = судить(вход, корень, н);
  if (!причина || /без пути/.test(причина)) return null;
  /* Вся команда — git без изменения файлов дерева (commit, branch, push …): это не правка кода. Смешанная команда остаётся правкой. */
  if (имя === "Bash" || имя === "PowerShell") {
    const звенья = звеньяКоманды(команда);
    /* Перенаправление в файл — это запись, как бы безобидно ни звала git-подкоманда: `git show HEAD~1:src/a.ts > src/a.ts` откатывает код
       (находка ревизоров 19.10). Слияние потоков «2>&1» и «/dev/null» записью не считаем. */
    const безСлияний = команда.replace(/"[^"]*"|'[^']*'/g, '""').replace(/\s*\d?>&\d/g, "").replace(/\s*\d?>\s*\/dev\/null/g, "");
    const пишетВФайл = /(?:^|[^<>|&])\d?>>?\s*[^\s&>]|\btee\b/.test(безСлияний);
    if (!пишетВФайл && звенья.length && звенья.every((з) => з.глагол === "git" && GIT_БЕЗ_ПРАВОК_ФАЙЛОВ.has(подкомандаGit(з.аргументы)))) return null;
  }
  return "правка";
}

export function записатьДействие(корень, сессия, вид, что, доп = {}) {
  if (!вид || !чистыйНомер(сессия)) return;
  папкаСостояния(корень);
  const file=файлУчёта(корень,сессия);
  let lock;
  if (доп.nativeCall && (вид==="поиск"||вид==="испытание")) {
    // One writer for this tool event. Distinct calls do not share the claim.
    const key=eventHash("sha256").update(JSON.stringify([file,вид,доп.nativeCall])).digest("hex");
    lock=join(корень,ПАПКА_СОСТОЯНИЯ,"event-"+key+".lock");
    try { writeFileSync(lock,"",{flag:"wx",mode:0o600}); }
    catch(e){if(e.code==="EEXIST")return;throw e}
  }
  try{
    if(lock&&прочестьУчёт(корень,сессия).some(x=>x.вид===вид&&x.nativeCall===доп.nativeCall))return;
    appendFileSync(file, JSON.stringify({ когда: Date.now(), вид, что: String(что || "").slice(0, 400), ...доп }) + "\n", "utf8");
  }finally{if(lock)rmSync(lock,{force:true})}
}

export function прочестьУчёт(корень, сессия) {
  const ф = файлУчёта(корень, сессия);
  if (!existsSync(ф)) return [];
  return readFileSync(ф, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((с) => {
      try {
        return JSON.parse(с);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/** Слово владельца — начало нового хода: держания обнуляются. */
// The same transfer must never replace a direct task or reset its review state.
export function начатьПродолжение(корень, сессия, передача) {
  if (чистыйНомер(сессия)!==сессия || !/^[0-9a-f]{64}$/.test(передача)) return false;
  папкаСостояния(корень);
  try {
    writeFileSync(файлХода(корень, сессия), JSON.stringify({ начало: Date.now(), держания: [], передача }),
      { flag: "wx", encoding: "utf8", mode: 0o600 });
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

export function начатьХод(корень, сессия) {
  if (!чистыйНомер(сессия)) return;
  папкаСостояния(корень);
  записатьСостояние(файлХода(корень, сессия), JSON.stringify({ начало: Date.now(), держания: [] }));
}

export function потребоватьДоклад(корень, сессия) {
  if (!чистыйНомер(сессия)) return;
  папкаСостояния(корень);
  записатьСостояние(файлДоклада(корень, сессия), JSON.stringify({ когда: Date.now() }));
}

export const докладНужен = (корень, сессия) => Boolean(чистыйНомер(сессия)) && existsSync(файлДоклада(корень, сессия));

/*
 * 🔴 СЛОВО ГОТОВНОСТИ — С ОТРИЦАНИЕМ И БЕЗ ЛОЖНЫХ (28.09.2026, слепой ревизор): «тесты не прошли, доделываю» и «готов
 * обсудить» держали ход. Голое «готов» и «прошли» убраны; «проверки/тесты прошли» — фразой; слово с «не», «ни», «ещё не»
 * перед ним не считается. Мир (claimcheck): держать только на противоречии, ложная тревога дороже.
 */
const СЛОВО_ГОТОВНОСТИ = /(?:^|[^\p{L}])(сделано|сделал|сделала|готово|влито|влил|проверено|проверил|работает|исправлено|исправил|починил|закрыто|закрыта|закрыл|(?:тесты|проверки|пояс|сторожа)\s+(?:прошли|зелёные|зеленые))(?=$|[^\p{L}])/giu;
const ОТРИЦАНИЕ_ПЕРЕД = /(?:^|[^\p{L}])(?:не|ни|ещё\s+не|еще\s+не|пока\s+не)\s+$/iu;

/* Мир 28.09 (claimcheck): условие и вопрос — не утверждение: «когда тесты пройдут», «если заработает», «исправлено?». */
const УСЛОВИЕ = /(?:^|[^\p{L}])(?:когда|если|как\s+только|после\s+того\s+как|чтобы)(?=$|[^\p{L}])/iu;

function словоГотовности(текст) {
  for (const м of String(текст).matchAll(СЛОВО_ГОТОВНОСТИ)) {
    const начало = м.index + (м[0].length - м[1].length);
    const до = текст.slice(Math.max(0, начало - 12), начало);
    if (ОТРИЦАНИЕ_ПЕРЕД.test(до)) continue;
    /* «сделано ещё не всё», «готово не до конца» — отрицание после слова. */
    if (/^\s+(?:ещё\s+|еще\s+|пока\s+)?не(?:\s|$)/iu.test(текст.slice(начало + м[1].length, начало + м[1].length + 16))) continue;
    const началоФразы = Math.max(текст.lastIndexOf(".", начало), текст.lastIndexOf("\n", начало), текст.lastIndexOf("!", начало)) + 1;
    const конецФразы = текст.slice(начало).search(/[.!?\n]/);
    const фраза = текст.slice(началоФразы, конецФразы < 0 ? текст.length : начало + конецФразы + 1);
    if (/\?\s*$/.test(фраза) || УСЛОВИЕ.test(текст.slice(началоФразы, начало))) continue;
    return м[1];
  }
  return "";
}

/**
 * Сообщение кончается вопросительной строкой (последняя непустая строка, закрывающие кавычки и скобки не мешают); доклад ⟲ не вопрос.
 * Предел вслух: это эвристика по тексту (Stop-хук не видит `AskUserQuestion`, мир 19.10), поэтому она включается настройкой, а не всегда.
 */
export function кончаетсяВопросом(текст) {
  const строки = String(текст).split(/\r?\n/).map((с) => с.trim()).filter(Boolean);
  const последняя = строки[строки.length - 1] || "";
  if (/^⟲/.test(строки[0] || "")) return false;
  return последняя.length >= 12 && /\?[\s"'»”)\]*_`]*$/.test(последняя);
}

/** Доклад после сжатия: первая строка «⟲ после сжатия», следом строки «где мы», «в работе», «дальше» — по строкам. */
export function доложилПослеСжатия(текст) {
  const строки = String(текст).split(/\r?\n/).map((с) => с.trim()).filter(Boolean);
  if (!/^⟲\s*после\s+сжатия/i.test(строки[0] || "")) return false;
  const следом = строки.slice(1, 6).map((с) => с.toLowerCase());
  return ["где мы", "в работе", "дальше"].every((н) => следом.some((с) => с.startsWith(н)));
}

/**
 * Суд конца хода. Возвращает причину держания или null.
 * @param {{ last_assistant_message?: string, stop_hook_active?: boolean }} вход
 */
export function судитьКонецХода(вход, корень, сессия, настройки) {
  if (!чистыйНомер(сессия)) return null;
  /* Штатный предохранитель Claude Code от круга (документация hooks, Stop): ход уже продолжен держанием — второй раз не
     держим, даже если файл хода потерян (ревизор 28.09: «файл удалили — держит снова»). */
  const текст = String(вход?.last_assistant_message ?? "");
  /* доклад, написанный в продолжении после держания, засчитывается и там: иначе запор отправки не снимался никогда
     (опровергатель 29.09 — исполненный доклад держал «ДОКЛАДА НЕ БЫЛО» на пуше) */
  if (вход?.stop_hook_active === true) {
    if (докладНужен(корень, сессия) && доложилПослеСжатия(текст)) rmSync(файлДоклада(корень, сессия), { force: true });
    return null;
  }
  let ход;
  try {
    ход = JSON.parse(readFileSync(файлХода(корень, сессия), "utf8"));
  } catch {
    ход = { начало: 0, держания: [] };
  }
  /*
   * 🔴 ВСЕ ПРИЧИНЫ — ОДНИМ ДЕРЖАНИЕМ (29.09.2026, опровергатель очереди «в»). Прежде суд возвращал ПЕРВУЮ причину, а
   * второй Stop хода приходит со stop_hook_active и не судится вовсе: держание порога выключало сверку «сделано» до конца
   * смены — ровно в конце смены, где она нужнее всего. Теперь причины собираются, каждый род — не больше раза за ход.
   */
  const причины = [];
  const держать = (род, причина) => {
    if ((ход.держания || []).includes(род)) return;
    ход.держания = [...(ход.держания || []), род];
    причины.push(причина);
    записатьКрик(корень, сессия, `конец хода: ${род}`, причина); /* копилка криков (шаг 4и) */
  };
  const продолжениеРазрешено = вход?.permission_mode !== "plan" && вход?.continue !== false &&
    !["cancelled", "canceled", "user_cancelled", "interrupted"].includes(вход?.reason);
  if (продолжениеРазрешено && прочестьМетку(корень, сессия)?.повод === "compact") {
    держать("вход-после-сжатия", "После сжатия экзамен этого окна ещё не сдан. Прочти вход и сдай экзамен; доклад и сохранённая точка его не заменяют.");
  }
  const учёт = прочестьУчёт(корень, сессия);
  const правки = учёт.filter((з) => з.вид === "правка").map((з) => з.когда);

  if (докладНужен(корень, сессия)) {
    if (доложилПослеСжатия(текст)) rmSync(файлДоклада(корень, сессия), { force: true });
    else
      держать(
        "доклад",
        "🔴 ДОКЛАДА ПОСЛЕ СЖАТИЯ НЕ БЫЛО. Первое сообщение владельцу после сжатия обязано начинаться строкой\n" +
          "   «⟲ после сжатия» и тремя строками: где мы · в работе · дальше. Метка ⟲ — чтобы он видел своим глазом, что ты\n" +
          "   вернулся в себя, а не работаешь по пересказу. До доклада отправка и слияние заперты.",
      );
  }

  /*
   * 🔴 СДАЧА — ТОЛЬКО ЗЕЛЁНЫМ ВЫХОДОМ (очередь «в»; у линий — Д-154). «Смена сдана» держится, если метки зелёного выхода
   * нет ПОСЛЕ начала хода (последнего слова владельца) или после неё была новая правка: сдача по памяти — пересказ.
   */
  const сдача = заявленаСдача(текст, ход.начало || 0);
  // A missing turn boundary cannot establish ownership of an old receipt.
  const сдана = Number.isSafeInteger(ход.начало) && ход.начало > 0 &&
    когдаСдана(корень, сессия, правки) >= ход.начало;
  if (сдача && !сдана) {
    держать(
      "сдача",
      `🔴 СДАЧА БЕЗ ВЫХОДА: в докладе «${сдача}», а зелёного выхода после его последнего слова (и после последней правки) нет.\n` +
        `   Сдача — это protokol-vyhod --сессия ${сессия} --сдаю до зелёного: он и ставит метку. Не сдано — скажи владельцу прямо,\n` +
        "   чего не хватает («закрываю смену» — начало сдачи, не держится).",
    );
  }

  /*
   * 🔴 ПОРОГ ПАМЯТИ (очередь «в»; у линий — С-110, С-123) — по ЖИВОМУ замеру записи разговора этого хода: после сжатия
   * памяти мало, и держания нет (вечная отметка держала до конца сессии — ревизоры 29.09).
   */
  if (продолжениеРазрешено && !сдана && вход?.передачаКонтекста !== true && порогВзят(вход?.transcript_path, настройки, вход)) {
    держать(
      "порог",
      "🔴 ПОРОГ ПАМЯТИ ВЗЯТ — ЗАКРОЙ СМЕНУ ДО СЖАТИЯ. Сжатие сотрёт смену; сдать её по скилу дешевле, чем восстанавливать\n" +
        "   по пересказу. Порядок: скил /protokol-smeny:vyhod → передача и журнал → " +
        `protokol-vyhod --сессия ${сессия} --сдаю до зелёного → владельцу одной строкой, что сдано и что первым делом.`,
    );
  }

  const слово = словоГотовности(текстТекущихЗаявлений(текст));
  if (слово) {
    if (!свежийПрогон(учёт.filter(з => з.вид !== "правка" || з.код !== false))) {
      держать(
        "сделано",
        `🔴 СВЕРКА СЛОВ И ДЕЛ: в докладе «${слово}», а после последней правки проверок не было.\n` +
          "   «Сделано» доказывается прогоном ПОСЛЕ правки. Прогони проверки проекта и назови владельцу числа —\n" +
          "   или скажи прямо, что это черновик и проверять пока нечего.",
      );
    }
  }

  /*
   * 🔴 ССЫЛКА НА ВЛАДЕЛЬЦА БЕЗ ЕГО СЛОВ (шаг 4з; у линий — «ссылаешься на владельца — приводи слова дословно, нет цитаты — пиши «я считаю»»).
   * Включается строкой настроек `"решение_с_цитатой": true`: по тексту это эвристика, и протокол мягкий.
   */
  if (настройки?.решение_с_цитатой === true) {
    const фраза = ссылкаБезЦитаты(текст);
    const выдуманные = цитатыНеНайдены(текст, словаВладельца(вход?.transcript_path));
    if (фраза) {
      держать(
        "цитата",
        `🔴 ССЫЛКА НА ВЛАДЕЛЬЦА БЕЗ ЕГО СЛОВ: «${фраза}», а его слов дословно в кавычках в сообщении нет.\n` +
          "   Решение без цитаты — вывод агента, выданный за решение. Приведи его слова дословно — или напиши «я считаю».",
      );
    } else if (выдуманные.length) {
      держать(
        "цитата",
        `🔴 ЦИТАТЫ ВЛАДЕЛЬЦА НЕТ В ЕГО СООБЩЕНИЯХ: «${выдуманные[0]}»${выдуманные.length > 1 ? ` и ещё ${выдуманные.length - 1}` : ""}.\n` +
          "   Кавычки сами по себе ничего не доказывают: слов владельца в записи разговора с такой строкой нет. Найди его настоящие слова —\n" +
          "   или напиши «я считаю» и не приписывай мысль ему.",
      );
    }
  }

  /*
   * 🔴 ВОПРОС ВЛАДЕЛЬЦУ БЕЗ ПОИСКА (шаг 4ж; у линий — слова владельца 23.09: «почему znaem не используешь»). Ответ на вопрос часто уже записан
   * в книге решений, плане, передаче. Включается строкой настроек `"вопрос_после_поиска": true` (по умолчанию выключено: протокол мягкий).
   * Вопрос — когда сообщение кончается вопросительной строкой; засчитывается поиск по слоям или поход в мир ПОСЛЕ слова владельца.
   */
  if (настройки?.вопрос_после_поиска === true && кончаетсяВопросом(текст)) {
    const начало = ход.начало || 0;
    if (!учёт.some((з) => з.когда >= начало && (з.вид === "поиск" || з.вид === "мир"))) {
      держать(
        "вопрос",
        "🔴 ВОПРОС ВЛАДЕЛЬЦУ БЕЗ ПОИСКА: после его последнего слова не было ни поиска по слоям проекта, ни похода в мир.\n" +
          '   Сперва protokol-znaem "<тема>" — ответ часто уже записан в книге решений, плане, передаче. Нашёл — сними вопрос и скажи, где\n' +
          "   записано. Не нашёл — назови, что поднял. Вопрос остаётся только там, где нужно ЕГО решение: деньги, слова продукта, выкат, приоритет.",
      );
    }
  }

  if (!причины.length) return null;
  папкаСостояния(корень);
  записатьСостояние(файлХода(корень, сессия), JSON.stringify(ход));
  return причины.join("\n\n");
}

/** Когда начался текущий ход (последнее слово владельца или старт сессии); 0 — неизвестно. */
export function началоХода(корень, сессия) {
  try {
    return Number(JSON.parse(readFileSync(файлХода(корень, сессия), "utf8")).начало) || 0;
  } catch {
    return 0;
  }
}

// Shell lists, not substrings. Never evaluate text. A pipeline has no
// reliable ordering between its writers and its test runner.
export function orderedChecks(input, classify, configured = "", dialect = "portable") {
  const name=input?.tool_name;
  if (!["Bash","PowerShell"].includes(name)) return null;
  const ps=name==="PowerShell";
  const raw=String(input.tool_input?.command??"");
  if (!raw) return null;
  const parts=[];
  let word="", quote="", opaque=false, guard="", heredoc="", blockComment=false;
  const flush=op=>{
    if(word.trim()) { parts.push({text:word.trim(),guard}); guard=op; }
    else if(op!=="\n") guard=op;
    word="";
  };
  for(let i=0;i<raw.length;i++){
    const c=raw[i],n=raw[i+1];
    if(blockComment){if(c==="#"&&n===">"){i++;blockComment=false}continue}
    if(heredoc){
      const j=raw.indexOf("\n",i), end=j<0?raw.length:j;
      const line=raw.slice(i,end).replace(/\r$/,"");
      if(ps&&line.startsWith(heredoc)){
        i+=heredoc.length-1;heredoc="";word+=" placeholder ";continue;
      }
      if(!ps&&line.trimStart()===heredoc){heredoc="";flush("\n")}
      i=end;continue;
    }
    if((ps?c.charCodeAt(0)===96:c==="\\")&&quote!=="'"){
      word+=c+(n??"");i++;continue;
    }
    if(quote){
      word+=c;
      if(c===quote){if(ps&&n===quote){word+=n;i++}else quote=""}
      continue;
    }
    if(ps&&c==="@"&&(n==="'"||n==='"')&&/^[ \t]*\r?\n/.test(raw.slice(i+2,i+30))){
      heredoc=n+"@";i=raw.indexOf("\n",i);continue;
    }
    if(ps&&c==="<"&&n==="#"){blockComment=true;i++;word+=" ";continue}
    if(c==="#"&&(!word||/\s$/.test(word))){
      const j=raw.indexOf("\n",i);
      if(j<0)break;
      i=j;flush("\n");continue;
    }
    if(c==="'"||c==='"'){quote=c;word+=c;continue}
    if(!ps&&c==="<"&&n==="<"&&raw[i+2]!=="<"){
      const j=raw.indexOf("\n",i);
      const tag=j<0?null:/^<<-?\s*['"]?([a-zA-Z_]\w*)['"]?\s*$/.exec(raw.slice(i,j));
      if(tag){heredoc=tag[1];i=j;continue}
      opaque=true;
    }
    if((c==="&"||c==="|")&&n===c){flush(c+n);i++;continue}
    if(c===";"||c==="\n"){flush(c);continue}
    if(c==="&"&&raw[i-1]!==">"&&!(ps&&!word.trim()))opaque=true;
    word+=c;
  }
  flush("");
  if(quote||heredoc||blockComment)opaque=true;
  const response=input.tool_response;
  const status=response&&typeof response==="object"?response:{};
  // Only the summary writer actually reads the saved file during classify().
  const savedFile=dialect==="summary"&&typeof status.persistedOutputPath==="string"&&status.persistedOutputPath.trim().length>0;
  const codes=[status,status.metadata].flatMap(m=>m?Object.entries(m)
    .filter(([k])=>/^(?:exit|code|exit_?code|return_?code|exit_?status)$/i.test(k)).map(([,value])=>value):[]);
  const background=m=>m&&Object.entries(m).some(([k,v])=>v!=null&&v!==false&&/^(?:runinbackground|background(?:ed|taskid|id)?|taskid|jobid|async|pending|inprogress|isrunning|isbackground|isasync)$/i.test(k.replaceAll("_","")));
  const stopped=background(input.tool_input)||[status,status.metadata].some(m=>m&&(
    background(m)||
    m.timed_out||m.timedOut||m.killed||m.terminated||m.aborted||m.cancelled||m.canceled||m.interrupted||m.signal||m.exit_signal||
    m.is_error||m.isError||m.error||m.ok===false||m.success===false||m.running||m.session_id!=null||m.sessionId!=null||m.completed===false||
    (!savedFile&&(m.persistedOutputPath||m.truncated||m.output_truncated||m.outputTruncated||m.isTruncated||m.is_truncated))||
    [m.status,m.state].some(x=>x!==undefined&&!/^(?:ok|success|succeeded|completed|finished|done|exited|passed)$/i.test(String(x)))
  ));
  // Only the envelope of a native string response is metadata. Never
  // infer an exit status from a line in stdout or a nested log.
  if(typeof response==="string"&&/^Exit code: 0\r?\nWall time: [^\r\n]+\r?\nOutput:\r?\n/.test(response))codes.push(0);
  const content=Array.isArray(status.content)?status.content.filter(x=>x?.type==="text").map(x=>x.text).join("\n"):status.content;
  const text=(typeof response==="string"?response:[...new Set([status.stdout,status.output,content,status.stderr].filter(x=>typeof x==="string").map(s=>s.trim()))].join("\n")).replace(/\x1b\[[\d;]*m/g,"");
  const failed=stopped||input.timed_out||input.timedOut||input.interrupted||input.cancelled||input.error||input.is_error||input.isError||codes.some(x=>x!==0)||failedExecution(text,savedFile);
  const summaryCount=Math.max(...[/✅ Проверки (?:БЫСТРЫЕ )?зелёные/gu,/^(?:#|ℹ) pass [1-9]\d*\b/gm,/^\s*Test Files\s+[1-9]\d*\s+passed/gm,/^\s*Tests:?\s+[1-9]\d*\s+passed/gm,/^\s*(?:=+\s*)?[1-9]\d* (?:passed|passing)\b/gm,/^Ran [1-9]\d* tests? in [^\n]+\s+OK\b/gm,/^ok[ \t]+(?![^\r\n]*\[(?:no tests to run|no test files|no tests)\])\S+[ \t]+(?:\d+(?:\.\d+)?s|\(cached\))(?=[ \t]|$)/gm].map(re=>(text.match(re)||[]).length));
  const configuredText=String(configured||"").trim().replace(/\s+/g," ").toLowerCase();
  const events=[];
  let runners=0,ambiguous=false;
  for(const [index,part] of parts.entries()){
    const s=part.text;
    // Mask string arguments for operators and branching. Retain the
    // original statement for the project's own write detector.
    const plain=s.replace(/"(?:\\.|[^"])*"|'(?:''|[^'])*'/g,"''");
    if(/^(?:if|elif|then|else|fi|while|for|foreach|function|switch|try|catch|trap|return|throw|break|continue|exit)\b|[{}()]/i.test(plain)&&!(ps&&index===parts.length-1&&/^exit \$LASTEXITCODE$/i.test(plain)))ambiguous=true;
    const literal=ps&&/^['"]/.test(s);
    const cmd=literal?"":s.replace(/^&\s+/,"").replace(/^["']([^"'\s]+)["'](?=\s|$)/,"$1").replace(/\s+/g," ");
    const node=/^(?:(?:[a-z]:)?[^\s]*[\\/])?node(?:\.exe)?\s+/i.exec(cmd);
    const script=node?cmd.slice(node[0].length).match(/^(?:"([^"]+)"|'([^']+)'|(\S+))/):null;
    const file=script&&(script[1]||script[2]||script[3]);
    const official=!!file&&/(?:^|[\\/])proverki\.mjs$/i.test(file)||/^protokol-proverki(?:\s|$)/i.test(cmd);
    const known=official||/^(?:protokol-proverki|node(?:\.exe)?\s+--test|(?:npx\s+)?(?:vitest|jest|mocha|pytest|phpunit|rspec|ctest|tox|nox|playwright\s+test)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|t|storozha)|(?:go|cargo|dotnet|mvn|gradle|gradlew|make|mix|swift|deno)\s+test|(?:python[0-9.]*|py)(?:\.exe)?\s+-m\s+(?:unittest|pytest))(?=\s|$|\|)/i.test(cmd)||
      !!configuredText&&(cmd.toLowerCase()===configuredText||cmd.toLowerCase().startsWith(configuredText+" "));
    const kind=classify(s);
    if(known){
      runners++;
      const redirects=/(?:^|[^>])>(?!&\d)|\|\s*(?:tee(?:-object)?|set-content|out-file|add-content)\b/i.test(plain.replace(/\d?>&\d/g,""));
      const piped=plain.includes("|");
      // Only our official checker emits a self-contained terminal verdict.
      const safePipe=!piped||(ps&&official&&/^[^|]+\|\s*Select-Object\s+-Last\s+[1-9]\d*$/i.test(plain));
      const savedSummary=savedFile&&kind==="прогон";
      const partial=/^Warning: truncated output|^Could not find |^Cannot find module/im.test(text)||
        (text.match(/^(?:#|ℹ) pass [1-9]\d*\b/gm)||[]).length>(text.match(/^(?:#|ℹ) fail 0\b/gm)||[]).length;
      const proof=savedSummary||(!partial&&summaryCount>=runners);
      // The final status only attests the last pipeline. An earlier
      // conditional may have been skipped even when the shell exited 0.
      const reached=part.guard!=="||"&&(part.guard!=="&&"||
        (index===parts.length-1&&!piped&&codes.includes(0)&&!parts.some(x=>x.guard==="||")));
      const valid=!failed&&!opaque&&!ambiguous&&reached&&safePipe&&!redirects&&
        !/(?:^|\s)(?:--help|-h|--version|--list(?:Tests)?|--collect-only|--dry-run|--showConfig|--watch(?:All)?(?:=true)?|--ui|--debug|--interactive|--co)(?:\s|$)/i.test(cmd)&&
        !/\$\(|\$\{|[{}]/.test(cmd)&&
        (dialect!=="summary"||kind==="прогон")&&
        (!official||(/^✅ Проверки (?:БЫСТРЫЕ )?зелёные(?:\s|$)/mu.test(text)&&!/свидетельство не положено/iu.test(text)))&&
        proof;
      events.push({kind:valid?"прогон":"нет-подтверждения",index,text:s});
      if(redirects||kind==="правка"&&!safePipe)events.push({kind:"правка",index,text:s});
    }else if(kind==="правка") events.push({kind,index,text:s});
    else if(kind==="прогон")events.push({kind:"нет-подтверждения",index,text:s});
    // A single stdout cannot attribute a summary to a runner if a
    // different pipeline could have printed it. Accept only simple
    // silent writes, literal setup and the known status trailer.
    if(!known){
      const silent=ps && /^(?:(?:placeholder|''|\$\w+)\s*\|\s*)?(?:Set-Content|Add-Content|Out-File)\s+[^|;&(){}]+$/i.test(plain) &&
        !/-PassThru\b|\$\(/i.test(s);
      const simple=/^(?:echo|printf)\s+[a-z0-9._ -]+\s>>?\s*(?:\.\/)?[a-z0-9_.-]+$/i.test(s)||
        ps&&/^(?:\$\w+\s*=\s*(?:''|\d+|\$\w+)|Get-Date(?: -Format [\w:.-]+)?|exit \$LASTEXITCODE)$/i.test(plain);
      if((!silent&&!simple)||/\$\(|\x60/.test(s)||/-Pass(?:T(?:h(?:r(?:u)?)?)?)?\b/i.test(s))ambiguous=true;
    }
  }
  if(!runners&&!events.some(x=>x.kind==="нет-подтверждения"))return null;
  // There is no per-process output boundary in a combined tool result.
  // Two summaries can belong to one process or duplicate stdout and output.
  // For a non-official runner a later command masks its exit status.
  // Keep the historical event before a subsequent edit (it cannot
  // authorize the edit), but do not grant any other intermediate credit.
  for(const e of events)if(e.kind==="прогон"&&e.index<parts.length-1){
    const tail=parts.slice(e.index+1);
    const statusTrailer=ps&&tail.length===1&&!["&&","||"].includes(tail[0].guard)&&/^exit \$LASTEXITCODE$/i.test(tail[0].text);
    const signed=ps&&/^(?:protokol-proverki\b|(?:&\s*)?node(?:\.exe)?\s+["']?(?:[^"'\s]*[\\/])?proverki\.mjs["']?(?:\s|$|\|))/i.test(e.text)&&
      /^✅ Проверки (?:БЫСТРЫЕ )?зелёные(?:\s|$)/mu.test(text)&&tail.every(x=>/^(?:Get-Date(?: -Format [\w:.-]+)?|exit \$LASTEXITCODE)$/i.test(x.text));
    if(!statusTrailer&&!signed&&!events.some(x=>x.kind==="правка"&&x.index>e.index))e.kind="нет-подтверждения";
  }
  if(ambiguous||runners>1)
    for(const e of events)if(e.kind==="прогон")e.kind="нет-подтверждения";
  return events;
}
function failedExecution(text,preview=false){
  text=text.replace(/\x1b\[[\d;]*m/g,"");
  // TAP reports the test name after a positive result or a subtest header.
  // Mask signal names in titles only, retaining any truncation marker.
  text=text.replace(/^[ \t]*(?:ok[ \t]+\d+[ \t]+-[ \t]+|# Subtest:[ \t]+|✔[ \t]+)[^\r\n]*/gm,line=>line.replace(/\bSIG[A-Z0-9]{2,}\b/g,"signal"));
  if(/^(?![ \t]*(?:ok[ \t]+\d+[ \t]+-|# Subtest:|✔))[ \t]*(?:(?:[^\r\n:]+:[ \t]+){1,2})?(?:\d+[ \t]+)?(?:Killed|Terminated|Aborted|Bus error|Segmentation fault|Illegal instruction|Floating point exception|Hangup|Quit)\b/im.test(text))return true;
  for(const [,total,detail] of text.matchAll(/^Ran (\d+) tests? in [^\n]+\s+OK[ \t]*\(([^)\r\n]*)\)/gm)){
    const counts=detail.split(',').map(s=>/^(?:skipped|expected failures)=(\d+)$/.exec(s.trim()));
    if(counts.some(x=>!x)||counts.reduce((sum,x)=>sum+Number(x[1]),0)>=Number(total))return true;
  }
  if(!preview&&/(?:обрезан[аоы]? хуком|вывод (?:обрезан|усеч[её]н|сокращ[её]н)|часть вывода пропущена|(?:^|[\[(…])\s*(?:обрезано|усечено|truncated)|\b(?:output|lines?|tokens?|characters?) (?:was )?(?:truncated|omitted)\b)/imu.test(text))return true;
  if(/\b(?:KeyboardInterrupt|InterruptedError|CancelledError|TimeoutError|SystemExit|(?:running|started) in (?:the )?background|terminated unexpectedly|received signal|caught signal)\b/i.test(text))return true;
  if(/\bSIG[A-Z0-9]{2,}\b/.test(text)||/\b(?:exited with signal|terminated by|killed by|waiting for (?:file |code )?changes|watch mode|watching for|press (?:h|q|enter|any key) to|still running|in progress|execution (?:failed|aborted|interrupted)|segmentation fault|core dumped|out of memory|no tests? (?:executed|discovered|selected))\b/im.test(text))return true;
  if(/^\s*(?:Process running with session ID|Error:|Traceback \(|No tests found|(?:#|ℹ) (?:pass|tests) 0\b|0 passed\b|[1-9]\d* errors?\b|not ok \d|(?:#|ℹ) (?:fail|cancelled) [1-9]|FAILED\b|❌|🔴 Проверки)/im.test(text))return true;
  if(/\b[1-9]\d* (?:errors?|fail(?:ed|ing|ures?)?|cancelled|aborted|timed out)\b|\b(?:failures?|errors?):\s*[1-9]|\bRan 0 tests?\b|(?:Exit code:|exited with code)\s*-?[1-9]\d*\b|^\s*(?:Unhandled Error|FAIL(?:ED)?\b|✖|× |ERROR\b|Bail out!|panic:)/im.test(text))return true;
  if(/\b(?:Tests?|Test Files|Suites?):?\s+0\s+(?:passed|passing)\b|\b0 (?:tests? (?:run|passed)|passing)\b|^\s*(?:no tests (?:found|ran|collected)|tests? failed|failure\b|fatal\b|exception\b|process (?:killed|terminated|interrupted)|command (?:failed|killed|terminated|interrupted))|\b(?:exit(?:ed with)?[_ ]?(?:code|status)|return[_ ]?code)[:= ]+\s*-?[1-9]\d*/im.test(text))return true;
  return /^\s*(?:npm (?:ERR!|error\b)|ERR_PNPM_|ELIFECYCLE\b|yarn error\b|error Command failed\b|error: script\b|node: bad option|Command failed with exit code|timeout\b|interrupted\b|killed\b|terminated\b|cancel[l]?ed\b|aborted\b)|\b(?:timed out|ETIMEDOUT|SIG(?:TERM|KILL|INT)|exit status [1-9]\d*)\b/im.test(text);
}

export function действияКоманды(вход, корень, н) {
  const part=command=>({...вход,tool_input:{...вход.tool_input,command}});
  const steps=orderedChecks(вход,command=>одиночноеДействие(part(command),корень,н),н?.проверки);
  if(!steps)return null;
  return steps.map(x=>({...x,input:part(x.text)}));
}
export function видДействия(вход, корень, н) {
  const steps=действияКоманды(вход,корень,н);
  return steps?steps.filter(x=>x.kind!=="нет-подтверждения").at(-1)?.kind??null:одиночноеДействие(вход,корень,н);
}
// One append for a whole call. Ties are settled by the order of the
// records, never by inventing later wall-clock timestamps.
export function записатьШаги(корень,сессия,steps,код) {
  if(!чистыйНомер(сессия)||!steps.length)return;
  папкаСостояния(корень);
  const когда=Date.now();
  const data=steps.map(({kind:вид,index:шаг,text,input})=>JSON.stringify({
    когда,вид,шаг,что:text.slice(0,400),код:вид==="правка"&&код(input,true),инструмент:input.tool_name
  })).join("\n")+"\n";
  appendFileSync(файлУчёта(корень,сессия),data,"utf8");
}
export function свежийПрогон(rows,codeOnly=false){
  let change=-1,run=-1;
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    if(row.вид==="правка"&&(!codeOnly||row.код))change=i;
    if(row.вид==="прогон")run=i;
    if(row.вид==="нет-подтверждения")run=-1;
  }
  return change<0||run>change;
}

// One literal invocation. Neither evaluation nor a search embedded in a pipeline counts.
export function searchCommand(command,tool='Bash'){
 if(typeof command!=='string'||/[\r\n$;&|<>`\x00]/u.test(command.replace(/^\s*&\s+(?=["'])/u,'')))return null;
 const ps=tool==='PowerShell', raw=command.trim(), call=ps&&/^&\s+/u.test(raw);
 if(!ps&&tool!=='Bash'||(!call&&ps&&/^["']/u.test(raw)))return null;
 const line=call?raw.replace(/^&\s+/u,''):raw;
 const re=/(?:"([^"]+)"|'([^']+)'|([^\s"';&|<>]+))(?:[ \t]+|$)/uy;
 const args=[];
 for(let pos=0;pos<line.length;){
  re.lastIndex=pos;
  const m=re.exec(line);
  if(!m||args.length>=4)return null;
  args.push({text:m[1]??m[2]??m[3],bare:m[3]!=null});pos=re.lastIndex;
 }
 if(args.length<2)return null;
 const exe=args.shift().text, node=/^node(?:\.exe)?$/iu.test(exe);
 if(!node&&!/(?:^|[\\/])protokol-znaem$/u.test(exe))return null;
 if(!node&&ps)return null;
 const file=node?args.shift().text:exe;
 if(node&&!/(?:^|[\\/])scripts[\\/]znaem(?:-sonentis)?\.mjs$/iu.test(file))return null;
 if(!args.length||args.length>2)return null;
 const mode=args.find(x=>['--опыт','--полностью'].includes(x.text));
 const query=args.filter(x=>x!==mode);
 if(query.length!==1)return null;
 const topic=query[0].text.trim();
 if(!/[\p{L}\p{N}]/u.test(topic)||topic.startsWith('-')||topic.startsWith('/?')||
    (query[0].bare&&!/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(query[0].text)))return null;
 return {node,file,argv:args.map(a=>a.text)};
}
