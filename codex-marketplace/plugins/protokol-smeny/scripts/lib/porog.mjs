/**
 * ПОРОГ ПАМЯТИ И СДАЧА СМЕНЫ (С-128, очередь «в»; у линий protokol-smeny-public — С-110, С-123, Д-154).
 *
 * Слово владельца, по которому это у линий: «Предчувствуя сжатия, например когда 900000 токенов из ляма, вы сами
 * инициируете закрытие смены по протоколу?» и поправка к плану плагина 28.09: «…и при достижении 900000 закрытия смены
 * по скилу». Сжатие стирает смену; сдать её по скилу дешевле, чем восстанавливать по пересказу.
 *
 * Мир: агент своего заполнения не видит (anthropics/claude-code #25689). Видит запись разговора: у ответа модели там
 * `usage`, и input + cache_creation + cache_read — это заполнение. Устройство — как у общего модуля линий
 * `scripts/lib/zapolnenie-konteksta.mjs` (плагин обязан жить сам, без приборов линий): `usage` ищется ТЕКСТОМ в хвосте
 * 4 МБ, строки подагентов (`isSidechain`) пропускаются.
 *
 * 🔴 Первый круг ревизоров 29.09 (два ревизора, 9 серьёзных), классы:
 *   · ПОРОГ — ПО ЖИВОМУ ЗАМЕРУ, А НЕ ПО ВЕЧНОЙ ОТМЕТКЕ: отметка «порог взят» не гасла после ручного сжатия и после
 *     предохранителя — ход держался при почти пустой памяти до конца сессии;
 *   · СЧИТАЕТСЯ ТОЛЬКО ОТВЕТ МОДЕЛИ: итог инструмента Agent несёт `toolUseResult.usage` подагента без `isSidechain`
 *     (ревизор: 39 тыс. подагента вместо главного разговора) — строка обязана быть ответом ассистента;
 *   · НЕ ПРОЧЛОСЬ — null, А НЕ 0: для напоминания «не прочлось» — молчать, для предохранителя сжатия — отпускать;
 *   · СДАЧА ГАСНЕТ ОТ НОВОЙ РАБОТЫ: метка сдачи вечная на сессию давала «сдана» после правок, сделанных уже после неё.
 */
import { lstatSync, realpathSync, closeSync, existsSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { папкаСостояния, чистыйНомер } from "./sostoyanie.mjs";

/** Порог по умолчанию — слово владельца «900000»; проект меняет его строкой «порог_памяти» в настройках. */
export const ПОРОГ_ПО_УМОЛЧАНИЮ = 900_000;
/** Окно модели по умолчанию — миллион; у модели с окном 200 тыс. проект обязан назвать «окно_памяти». */
export const ОКНО_ПО_УМОЛЧАНИЮ = 1_000_000;

/** Окно модели из настроек: разумные пределы (от 10 тыс. до 10 млн); нелепое («1e15») — по умолчанию, чтобы клон чужого проекта не отключал сжатие. */
export function окноПроекта(н) {
  const о = Number(н && н.окно_памяти);
  return Number.isFinite(о) && о >= 10_000 && о <= 10_000_000 ? о : ОКНО_ПО_УМОЛЧАНИЮ;
}
/** Порог из настроек: меньше половины окна («1», «50000» при миллионе) держал бы каждый ход вечной «закрой смену» — берётся 90% окна. */
export function порогПроекта(н) {
  const п = Number(н && н.порог_памяти);
  if (!Number.isFinite(п) || п <= 0) return ПОРОГ_ПО_УМОЛЧАНИЮ;
  return п < 0.5 * окноПроекта(н) ? Math.round(0.9 * окноПроекта(н)) : п;
}
/** Порог, который не успеет сработать до предохранителя сжатия (95% окна), — ошибка настроек; старт говорит вслух. */
export const порогНедостижим = (н) => порогПроекта(н) >= 0.95 * окноПроекта(н);

/** Заполнение памяти по записи разговора — число, или null, если прочесть не вышло. */
export function заполнениеПамяти(путь) {
  try {
    if (!путь || !existsSync(путь)) return null;
    const размер = statSync(путь).size;
    const кусок = Math.min(размер, 4 * 1024 * 1024);
    const fd = openSync(путь, "r");
    const буфер = Buffer.alloc(кусок);
    try {
      readSync(fd, буфер, 0, кусок, размер - кусок);
    } finally {
      closeSync(fd);
    }
    /*
     * 🔴 СТРОКА — ЦЕЛИКОМ, А НЕ ТЕКСТ ДО `usage` (29.09.2026, слепой ревизор, замер живой записи): в настоящей записи
     * `"type":"assistant"` стоит ПОСЛЕ `message.usage` (позиции 2465 против 1630) — прежняя мерка «тип раньше счётчика»
     * не засчитывала НИ ОДНОГО ответа, заполнение было null, порог и держание сжатия молчали всегда. Сторож не видел:
     * его пробная запись была сложена в другом порядке полей. Теперь строка разбирается JSON целиком: в счёт — только
     * ответ модели (`type: assistant`) главного разговора (не `isSidechain`), без итога инструмента, со счётом в
     * `message.usage`. Первая строка хвоста может быть обрезана — не разобралась, мимо.
     */
    const строки = буфер.toString("utf8").split("\n");
    for (let и = строки.length - 1; и >= 0; и--) {
      const с = строки[и];
      if (!с.includes('"usage"') && !с.includes('"compact_boundary"')) continue;
      let з;
      try {
        з = JSON.parse(с);
      } catch {
        continue;
      }
      if (з?.type === "system" && з.subtype === "compact_boundary") return null;
      if (!з || з.type !== "assistant" || з.isSidechain === true || з.toolUseResult) continue;
      const у = з.message && з.message.usage;
      const вход = у && Number.isFinite(у.input_tokens) ? у.input_tokens : null;
      if (вход === null) continue;
      return вход + (Number(у.cache_creation_input_tokens) || 0) + (Number(у.cache_read_input_tokens) || 0);
    }
  } catch {
    /* не прочлось — null */
  }
  return null;
}

/** Порог взят СЕЙЧАС — по живому замеру; не прочлось — нет. */
export function замерХука(вход, н) {
  const окно = окноПроекта(н);
  const порог = порогПроекта(н);
  if (Object.hasOwn(вход, "памятьCodex")) {
    const м = вход.памятьCodex;
    return м ? { занято: м.занято, окно: м.окно, порог: Math.min(порог, м.порог) }
      : { занято: null, окно, порог };
  }
  const предел = вход.порогOpenCode;
  return { занято: заполнениеПамяти(вход.transcript_path), окно: вход.окноOpenCode ?? окно,
    порог: Number.isSafeInteger(предел) && предел > 0 ? Math.min(порог, предел) : порог };
}

export function порогВзят(путьЗаписи, н, вход = { transcript_path: путьЗаписи }) {
  const { занято, порог } = замерХука(вход, н);
  return занято !== null && занято >= порог;
}

const файлСдачи = (корень, сессия) => join(папкаСостояния(корень), `smena-sdana-${чистыйНомер(сессия)}.json`);

/** Метку сдачи ставит ТОЛЬКО зелёный выход с --сдаю (protokol-vyhod); агенту запись в папку состояния заперта. */
export function поставитьМеткуСдачи(корень, сессия, остаток = null, передача = null) {
  if (!чистыйНомер(сессия)) return false;
  const last = checkpoint(корень, сессия);
  const archives = last ? [...(last.archives || []), last.когда] : [];
  записатьСостояние(файлСдачи(корень, сессия), JSON.stringify({
    продолжение:true, передача, archives, эпоха:прочестьЭпохуВхода(корень,сессия)?.эпоха,
    сессия, корень: realpathSync.native(корень), когда: Date.now(),
    ...(Array.isArray(остаток) ? { местная: true, release: false, остаток } : {}),
  }));
  return true;
}

/**
 * Когда смена сдана (мс) — или 0, если не сдана ИЛИ после сдачи была новая правка (учёт этой сессии): работа после
 * сдачи никем не передана, метка её не покрывает. `правки` — времена правок из учёта.
 */
export function когдаСдана(корень, сессия, правки = []) {
  let когда = 0;
  try {
    const имя = файлСдачи(корень, сессия);
    const st = lstatSync(имя);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > 1048576) return 0;
    const запись = JSON.parse(readFileSync(имя, "utf8"));
    if (запись.сессия !== сессия || запись.корень !== realpathSync.native(корень) ||
        !Number.isSafeInteger(запись.когда) || запись.когда <= 0 || запись.когда > Date.now()) return 0;
    когда = запись.когда;
  } catch {
    return 0;
  }
  return правки.some((т) => т > когда) ? 0 : когда;
}

// К-106. Разбираем каждое упоминание отдельно. Цитата, чужой отчёт или
// прошлое событие не дают квитанции и не отменяют следующее утверждение.
function фразыСмены(текст, дляСдачи = true) {
  const чистый = String(текст ?? "")
    .replace(/^[ \t]*>.*$/gm, "")
    .replace(/^[ \t]*(\x60{3}|~{3})[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm, "\n")
    .replace(/\x60[^\x60\n]*\x60|«[^»\n]*»|„[^“”\n]*[“”]|“[^”\n]*”|"[^"\n]*"|‘[^’\n]*’/gu, " ")
    .replace(/\[([^\]\n]{1,256})\]\([^\n)]{1,2048}\)/gu, дляСдачи ? "$1" : "$&")
    .replace(/https?:\/\/[^\s)]+|[*~]|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, x => x.startsWith("http") ? x : "");
  return чистый.split(/(?<=[.!?…])\s+|[\r\n;]+/u);
}

const ФОРМА_СМЕНЫ = (() => {
  const действие = "(?:сдал|закрыл|завершил|закончил|передал)(?:а|и)?";
  const признак = "(?:сдан|закрыт|заверш[её]н|окончен|законч[её]н|передан)";
  const готова = "(?:" + признак + "(?:н?ая|а)|(?:за|о)кончилась|завершилась|закрылась)";
  const между = "(?:(?!(?:не|ни|но|а|зато|задачу|проверил[аи]?|исправил[аи]?|готово|сделал[аи]?|сделано|работает|влил[аи]?|влито|закрыто|" + действие + ")(?![\\p{L}\\p{N}]))[^\\s,;:!?—–]{1,48}\\s+){0,4}?";
  return new RegExp("(?<![\\p{L}\\p{N}])(?:" +
    "(?:смена|сдача\\s+смены)\\s*(?:[—–:-]\\s*)?" + между + готова +
    "|" + готова + "\\s+(?:уже\\s+)?смена" +
    "|" + действие + "\\s+" + между + "смену" +
    "|смену\\s+" + между + "(?:" + действие + "|" + признак + "(?:н?ой|н?ым))" +
    ")(?![\\p{L}\\p{N}])", "giu");
})();

function прежнийМомент(слова, начало) {
  // Дата без времени может быть заголовком текущей записи.
  const дата = /(?<!\d)(\d{1,2})(?:\.(\d{1,2})(?:\.(\d{4}))?|\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4}))?)\s*,?\s+(?:в\s+)?([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?:\s+(МСК|UTC))?(?!\d)/iu.exec(слова);
  if (!дата || !Number.isFinite(начало) || начало <= 0) return false;
  const мес = дата[2] ? Number(дата[2]) : "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(" ").indexOf(дата[4].toLowerCase()) + 1;
  const зона = дата[9]?.toUpperCase();
  const год = Number(дата[3] || дата[5] || new Date(начало).getFullYear());
  const время = [год, мес - 1, Number(дата[1]), Number(дата[6]), Number(дата[7]), Number(дата[8] || 0)];
  const мс = зона ? Date.UTC(...время) - (зона === "МСК" ? 10800000 : 0) : new Date(...время).getTime();
  return мес > 0 && мес <= 12 && +дата[1] > 0 && +дата[1] <= new Date(год, мес, 0).getDate() &&
    мс + (дата[8] ? 1000 : 60000) <= начало;
}

function своёЗаявлениеСмены(п, м, начало) {
  // Keep the open clauses only. A closed aside has its own subjects.
  const уровни = [""];
  for (const знак of п.slice(Math.max(0, м.index - 220), м.index)) {
    if (знак === "(") уровни.push("");
    else if (знак === ")" && уровни.length > 1) {
      уровни.pop();
      уровни[уровни.length - 1] += " ";
    } else уровни[уровни.length - 1] += знак;
  }
  // Retain the outer subject and time for an aside with an implicit
  // subject. Only an independent actor inside the aside starts a report.
  let слева = уровни[0];
  for (const дополнение of уровни.slice(1)) {
    const внутри = дополнение.trim();
    const явныйАвтор = /(?:^|\s)(?:я|мы|он|она|они|агент|сосед\p{L}*|коллег\p{L}*|исполнитель|команда|ревизор|линия)(?!\p{L})/iu.test(внутри) ||
    /^(?:[\p{Lu}][\p{L}\d-]*)(?:\s+(?:уже|повторно|штатно|успешно|снова))*\s*[:—–]?$/u.test(внутри) ||
    /^(?:в\s+)?\d\d?:\d\d\s+[\p{Lu}][\p{L}\d-]*/u.test(внутри);
    слева = явныйАвтор ? дополнение : слева + " " + дополнение;
  }
  const справа = п.slice(м.index + м[0].length, м.index + м[0].length + 150);
  // Keep the subject in a short “name — report” heading only.
  const заголовок = слева.match(/(?:^|[,;|])\s*([\p{L}\d-]+)\s+[—–]\s*$/u)?.[1];
  const префикс = заголовок || слева.split(/[,;!?—–|]|\s+(?:а|но|зато|однако|и)\s+/iu).at(-1).trim();
  // "Не только" joins two positive claims. A real negation still applies.
  const до = префикс.replace(/(?<!\p{L})не\s+только(?!\p{L})/giu, " ").trim().replace(/[:：]\s*$/u,"").trim();
  const после = справа.split(/[,;!—–|]|\s+(?:а|но|зато|однако|и)\s+/iu)[0].trim();
  const тут = до + " " + м[0];
  if (/^(?:[. ]*)\?/u.test(после) || /\?\s*$/u.test(после) || /^(?:ли|не)(?!\p{L})/iu.test(после)) return false;
  if (/(?:^|\s)(?:не|ни|если|когда|чтобы|как только|после того как)(?!\p{L})/iu.test(до) ||
      /(?<!\p{L})(?:нельзя сказать|рано говорить|не могу сказать|не сказал[аи]?|не говорил[аи]?|не скажу),?\s*(?:что\s*)?$/iu.test(слева)) return false;
  if (/(?:^|\s)(?:не|ещё не|пока не)\s*$/iu.test(до) || /^(?:Смена|Смену)\s+(?:нельзя|рано|нужно|надо|необходимо|хочу|можно будет|будет)(?!\p{L})/iu.test(м[0])) return false;
  if (/(?:^|\s)(?:сказал[аи]?|сообщил[аи]?|написал[аи]?|пишет|говорит|сообщает|ответил[аи]?|отметил[аи]?)\s*[:,]\s*(?:что\s+)?$/iu.test(слева) ||
      /(?:^|\s)по\s+(?:его|её|их|чужим)\s+словам[,:\s]+$/iu.test(слева)) return false;
  if (/(?:^|\s)(?:в|на)\s+(?:том|той|другом|другой|соседнем|соседней|чужом|чужой)\s+(?:окне|чате|проекте|сессии|линии)(?!\p{L})/iu.test(тут+" "+после) ||
      /^(?:у\s+(?!(?:меня|нас)(?!\p{L}))[\p{L}\d-]+|другой\s+агент)(?!\p{L})/iu.test(после)) return false;
  const своё = /(?<!\p{L})(?:я|мы|мной|мною|нами|мо[яюеё]|наш[ауе])(?!\p{L})/iu;
  const сейчас = /(?<!\p{L})(?:сейчас|только что|текущ[а-яё]*|в этом окне)(?!\p{L})/iu.test(тут + " " + после);
  if (!сейчас && (/(?<!\p{L})(?:вчера|вчерашн[а-яё]*|позавчера|ранее|прежде|накануне|прошл[а-яё]*|предыдущ[а-яё]*|минувш[а-яё]*|тогда)(?!\p{L})/iu.test(тут) ||
      /^(?:вчера|ранее|тогда|накануне|(?:в|на)\s+(?:прошл|предыдущ)|(?:\d+\s+)?(?:час|минут|дн|день)\p{L}*\s+назад)/iu.test(после) ||
      прежнийМомент(тут + " " + после, начало))) return false;
  // Within this clause the first person is the subject of an active
  // verb even if an intervening phrase ends with a capitalized tool name.
  // Never borrow a subject across a report boundary or for a passive report.
  const часть = до.split(/[:：]|\s+что\s+/iu).at(-1).trim();
  if (/^(?:сдал|закрыл|передал|закончил|завершил)[аи]?(?!\p{L})/iu.test(м[0]) &&
      /(?:^|\s)(?:я|мы)(?!\p{L})/iu.test(часть)) return true;
  if (своё.test(м[0]) || /(?:^|\s)(?:я|мы|мной|мною|нами|мо[яюеё]|наш[ауе])(?:\s+(?:уже|действительно|тоже|штатно|успешно|полностью|снова|также|повторно|вручную|сам[аи]?|сейчас|только что)){0,4}$/iu.test(до) || /^(?:мной|мною|нами)(?!\p{L})/iu.test(после)) return true;
  if (/(?:^|\s)(?:по (?:отч[её]ту|словам|данным|сообщению)|как (?:пишет|сообщил\p{L}*)|сообщил\p{L}*, что)\s+[^;!?]{1,65}[,:]\s*$/iu.test(слева)) return false;
  if (/(?:^|\s)(?:у|в|для)\s+(?:проект[ае]?\s+|окна\s+|линии\s+)?[\p{L}\d-]+(?:\s+(?:линии|проекта|команды))?\s*[:—–]?\s*$/iu.test(слева) &&
      !/(?:в итоге|в результате|в конце|в срок|в итоге работы|в этом чате|у нас|у меня|у себя|в проекте|в репозитории|вручную|в чате|в окне|в сессии|в работе|в одиночку|вручную|в общем|в ручном режиме)\s*[:—–]?\s*$/iu.test(слева)) return false;
  const кто = до.replace(/(?:^|\s+)(?:свою|своя|текущую|текущая|рабочую|рабочая|местную|местная|локальную|локальная|нынешнюю|нынешняя)\s*$/iu,"").trim().replace(/(?:^|\s+)(?:уже|действительно|тоже|штатно|успешно|полностью|снова|также|повторно|вручную|локально|просто|преждевременно|сегодня|теперь|сейчас|ранее|уверенно|самостоятельно|в\s+\d\d?:\d\d)(?:\s+(?:просто|уже|успешно|штатно|сейчас|потом|повторно|преждевременно|действительно|самостоятельно)){0,3}\s*$/iu, "").trim();
  if (/(?:^|\s)(?:он|она|они|его|её|их|агент|сосед\p{L}*|коллег\p{L}*|помощник|исполнитель|ревизор|линия|команда)\s*:?$/iu.test(кто) ||
      /(?<!\p{L})(?:сосед\p{L}*|другой линии|той линии|их|его|её|чуж\p{L}*)(?!\p{L})/iu.test(м[0])) return false;
  if (/^(?:я|мы|мной|нами)$/iu.test(кто)) return true;
  if (/(?:^|\s)(?:агент|команда|исполнитель|ревизор|коллега|сотрудник|линия)\s+(?:проекта\s+)?[\p{L}\d-]+$/iu.test(кто)) return false;
  // Check the immediately preceding subject even after a timestamp or
  // a reporting clause. Strip a location, including its capitalized noun.
  const субъект = кто.replace(/(?:^|\s+)(?:на|за|в|с)\s+(?:(?:этом|данном|своём|своем|моём|моем|нашем|том)\s+)?(?:ПК|компьютере|ноутбуке|устройстве|сервере|машине|диске|терминале|окне|чате|проекте|сеансе|сессии|репозитории|месте|рук|конце|итоге|результате|порядке|режиме|срок)\s*$/iu,"").trim();
  const имя = субъект.match(/(?:^|\s)([\p{Lu}][\p{L}\d-]*)$/u)?.[1];
  // Adjectives modifying “смена” and adverbs of manner do not identify
  // a third party. When unsure, require the receipt for a direct claim.
  const определение = /(?:енно|ально|ично|очно|ово|чески)$/iu.test(имя || "") ||
    (/^смен[ау](?!\p{L})/iu.test(м[0]) && !/[:—–]\s*$/u.test(слева) && /(?:ую|юю|ая|яя)$/iu.test(имя || ""));
  if (имя && !определение && !/^(?:Я|Мы|Мной|Нами|Итог|Результат|Статус|Докладываю|Подтверждаю|Да|Уже|Сегодня|Теперь|Наконец|Успешно|Полностью|Готово|Факт|Здесь|Наконец-то|Затем|Далее|Также|Сначала|Всё|Все|После|Самостоятельно|Штатно|Смена|Текущая|Сегодняшняя|Лично|Повторно|Значит|Сейчас|Потом|Наконец|Отчёт|Доклад|Ответ|Также|Статус|И|А|Но)$/iu.test(имя)) return false;
  if (/^(?:[\p{Lu}][\p{L}\d-]*(?:ом|ем|ой|ей|ами|ями)|сосед\p{L}*|другим агентом)(?!\p{L})/u.test(после)) return false;
  if (/^смена\s+[\p{Lu}][\p{L}\d-]*\s+/u.test(м[0].replace(/^Смена/u,"смена"))) return false;
  return true;
}

export function заявленаСдача(текст, начало = 0) {
  for (const п of фразыСмены(текст)) {
    for (const м of п.matchAll(ФОРМА_СМЕНЫ)) {
      if (своёЗаявлениеСмены(п, м, начало)) return м[0];
    }
  }
  return "";
}

export function текстТекущихЗаявлений(текст) {
  // Keep the original URL and every independent assertion after a shift report.
  return фразыСмены(текст, false).map(п => {
    let смена = false;
    const остаток = п.replace(ФОРМА_СМЕНЫ, () => { смена = true; return " "; });
    return смена ? остаток.replace(/,\s*(?:а|но|зато|однако)\s+(?=(?:я|мы)\s)/giu, "\n") : остаток;
  }).join("\n");
}

import {прочестьЭпохуВхода, записатьСостояние} from "./sostoyanie.mjs";
export const endNote="Сдача сохранена. Продолжай поручение здесь, если владелец его не остановил.";
export function checkpoint(root,id){
 if(!когдаСдана(root,id))return null;
 const x=sessionJson(файлСдачи(root,id));
 return x?.сессия===id && x.корень===realpathSync.native(root) ? x : null;
}
export function savedContext(root,id){
 const x=checkpoint(root,id);
 return !!x?.эпоха && x.эпоха===прочестьЭпохуВхода(root,id)?.эпоха;
}
export const manualNotice="Порог памяти. Сохрани задачу, сделанное, изменения, проверки, решения и остаток. Выполни штатную сдачу своей линии. После полной сдачи продолжай то же поручение здесь. После сжатия пройди вход и экзамен. Учитывай явную остановку владельца.";
export const manualGuide="Продолжение работы · К-131\nВ каждом новом окне и после сжатия пройди полный вход и экзамен своей линии. Сверь передачу, журнал, книгу решений и последнее поручение. Сохраняй ход работы и факты проверок, записывай решения с источником. На пороге памяти проверь резервный снимок, закончи текущий шаг, обнови документы и выполни штатную местную сдачу. Продолжай исходное поручение в том же окне без нового запроса. При сжатии восстанови цель и остаток после входа. Новые окна открывает владелец. Не создавай и не архивируй окна автоматически. Если владелец остановил работу, не возобновляй её.\nДля внутренней проверки выбирай нужную роль по задаче. Для отдельного вопроса доступны дополнительные независимые проверки без согласования и без обязательных слов. Не повторяй тот же вызов. Уровень риска определяет рекомендации и требования к выпуску. До отправки проверь полномочия, точную версию, испытания и приёмку.";
function sessionJson(file){
  try{
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.nlink!==1||stat.size>1048576||realpathSync.native(file)!==file)return null;
    return JSON.parse(readFileSync(file,"utf8").replace(/^\uFEFF/,""));
  }catch{return null}
}

// Same-window handoff. Store a bounded local copy, never a release record.
import { createHash as pointHash } from "node:crypto";
import { relative as pointRel, isAbsolute as pointAbs, sep as pointSep } from "node:path";
import { путьПередачи as pointHandoff } from "./start.mjs";
import { путьЖурнала as pointJournal } from "./zhurnal.mjs";
export const thresholdNotice="Порог памяти. Обнови журнал, решения, передачу и остаток. Выполни штатную местную сдачу. Продолжай то же поручение в этом окне без нового сообщения владельца. После сжатия пройди собственный вход и экзамен. Не возобновляй остановленное.";
export function allowedPoint(input){
 return !!input && !input.agent_id && !input.parent_id && !input.is_subagent &&
   !input.cancelled && !input.canceled && !input.interrupted && input.continue!==false &&
   input.permission_mode!=="plan" && input.collaboration_mode?.mode!=="plan" &&
   !["cancelled","canceled","user_cancelled","interrupted"].includes(input.reason);
}
export function thresholdPoint(root,id,settings,input,usage){
 if(!allowedPoint(input)||!id||id!==чистыйНомер(id)||!usage||
    !(usage.занято>=usage.порог && usage.порог>0)||savedContext(root,id))return "";
 const cwd=realpathSync.native(root);
 const state=папкаСостояния(cwd);
 const epoch=прочестьЭпохуВхода(cwd,id)?.эпоха;
 const hash=pointHash("sha256").update(id).digest("hex");
 const file=join(state,"threshold-"+hash+"-"+(epoch||"entry")+".json");
 if(realpathSync.native(state)!==state || !state.startsWith(cwd+pointSep))throw Error("unsafe snapshot path");
 if(existsSync(file)){
   const old=sessionJson(file);
   if(old?.session===id && old?.cwd===cwd && old?.epoch===epoch && old?.exit===false)return file;
   throw Error("unverified previous snapshot");
 }
 const parts={};
 for(const [name,path] of [["handoff",pointHandoff(cwd,settings)],["journal",pointJournal(cwd,settings)],
    ["point",join(cwd,".codex-checkpoints","zhurnal-codex-"+hash+".md")]]){
   if(!path || !existsSync(path))continue;
   const rel=pointRel(cwd,path);
   if(pointAbs(rel)||rel===".."||rel.startsWith(".."+pointSep)||realpathSync.native(path)!==path)continue;
   const stat=lstatSync(path);
   if(!stat.isFile()||stat.nlink!==1||stat.size>16777216)continue;
   const bytes=readFileSync(path);
   const max=131072;
   parts[name]={path:rel,bytes:bytes.length,sha256:pointHash("sha256").update(bytes).digest("hex"),
     partial:bytes.length>max,text:(name==="handoff"?bytes.subarray(0,max):bytes.subarray(-max)).toString("utf8")};
 }
 const value={session:id,cwd,epoch,at:Date.now(),usage,parts,exit:false,release:false};
 writeFileSync(file,JSON.stringify(value),{encoding:"utf8",flag:"wx",mode:0o600});
 return file;
}
