import {manualGuide} from "./lib/porog.mjs";
import {thresholdPoint,allowedPoint,thresholdNotice,savedContext as contextSaved} from "./lib/porog.mjs";
/**
 * ВХОД ВСЕХ ХУКОВ ПЛАГИНА (С-128). Событие — первым аргументом (hooks/hooks.json, exec-форма без оболочки).
 *
 * Шаг 2 плана (README): только гейт. Роли ядра приезжают сюда по одной, каждая со своим сторожем
 * (src/lib/__tests__/plagin-protokola-guard.test.ts), поведение сверяется сторожами соседей.
 * Мир 28.09: этот же приём — «хук смотрит файл настроек в папке проекта и выходит, если его нет» — в руководстве
 * Anthropic по хукам плагинов (anthropics/claude-code, plugins/plugin-dev/skills/hook-development).
 *
 * 🔴 ГЕЙТ ДО ЧТЕНИЯ ВВОДА (28.09.2026, оба ревизора). Первая редакция сперва дочитывала ввод до конца и только
 * потом смотрела на файл: не закрой приложение ввод — хук висел до своего срока (30 с) на КАЖДОМ вызове инструмента
 * в КАЖДОМ проекте машины. Теперь: папка проекта из окружения (CLAUDE_PROJECT_DIR приложение даёт всем хукам) —
 * и чужой проект отпускается, не касаясь ввода. Ввод читаем только в своём проекте и не дольше СРОК_ВВОДА.
 */
import { действияКоманды, записатьШаги } from "./lib/uchet.mjs";
import {completedSearch,recordTrial} from './lib/trial-event.mjs';
import { безНевидимых, безНевидимыхВДереве, одноСтрока, показПути } from "./lib/chistka.mjs";
import { dirname, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { найтиНастройки } from "./lib/nastroyki.mjs";
import { поставитьМетку, меткаСтоит, чистыйНомер } from "./lib/sostoyanie.mjs";
import { судить, звеньяКоманды, подкомандаGit, путиИнструмента } from "./lib/zamok.mjs";
import { записатьСлово, журналВGit } from "./lib/zhurnal.mjs";
import { видМира, правкаКода, судитьМир } from "./lib/mir.mjs";
import { docsLibrary } from "./lib/python-reference.mjs";
import { createHash } from "node:crypto";
import { видДействия, записатьДействие, начатьХод, потребоватьДоклад, докладНужен, судитьКонецХода } from "./lib/uchet.mjs";
import { замерХука, порогПроекта, окноПроекта, порогНедостижим, порогВзят, когдаСдана } from "./lib/porog.mjs";
import { прочестьУчёт } from "./lib/uchet.mjs";
import { запомнитьСтартСессии } from "./lib/start.mjs";
import { записатьПротоколОкна } from "./lib/panel.mjs";
import { этоОтправка, судитьОтправку } from "./lib/zamok-otpravki.mjs";
import { веткаПроекта, основнаяВетка } from "./lib/paket.mjs";
import { напоминаниеПослеОтправки } from "./lib/zakrytie.mjs";
import { записатьКрик, родПоПричине } from "./lib/kriki.mjs";
import { ТОЧКИ, модулиТочки } from "./lib/moduli.mjs";
import { доверен } from "./lib/doverie.mjs";

/** Громкое действие, запертое до доклада после сжатия: отправка, слияние, запись в книгу решений. */
/*
 * 🔴 ПО ЗВЕНЬЯМ, А НЕ ПО СТРОКЕ (28.09.2026, оба ревизора): «/usr/bin/git push», «git.exe push», «git --git-dir=… push»,
 * «"/c/Program Files/GitHub CLI/gh.exe" pr merge» (ровно так CLAUDE.md велит звать gh) и запись в книгу командой
 * («>> docs/DECISIONS.md», Add-Content) проходили. Имя команды — первое слово звена за обёртками, без пути и «.exe».
 */
function громкоеДействие(вход, корень, н) {
  const книга = н && typeof н.книга_решений === "string" && н.книга_решений.trim() ? н.книга_решений.trim() : "";
  const полный = (п) => resolve(корень, п).replace(/\\/g, "/").toLowerCase();
  const команда = String(вход?.tool_input?.command || "");
  if (команда) {
    for (const з of звеньяКоманды(команда)) {
      const под = подкомандаGit(з.аргументы);
      if (з.глагол === "git" && (под === "push" || под === "merge")) return true;
      if (з.глагол === "gh" && з.аргументы.filter((а) => !/^-/.test(а)).slice(0, 2).join(" ").toLowerCase() === "pr merge") return true;
    }
    /* Книга решений, названная в пишущей команде (перенаправление, tee, Add-Content, cp …), — громкое. */
    if (книга) {
      const имя = книга.replace(/\\/g, "/").split("/").pop().toLowerCase();
      if (команда.replace(/\\/g, "/").toLowerCase().includes(имя) && судить(вход, корень, н)) return true;
    }
    return false;
  }
  const путь = String(вход?.tool_input?.file_path || вход?.tool_input?.notebook_path || "");
  return Boolean(путь && книга && полный(путь) === полный(книга));
}

/** Путь для сверки с замком: потоки NTFS («::$INDEX_ALLOCATION») и точки/пробелы в конце частей Windows отбрасывает — сверка тоже (5-й круг). */
function нормПутьЗамка(корень, п) {
  return resolve(корень, п)
    .replace(/\\/g, "/")
    .replace(/::\$[A-Za-z_]+/g, "")
    .split("/")
    .map((ч) => (ч === "." || ч === ".." ? ч : ч.replace(/[. ]+$/, "")))
    .join("/")
    .toLowerCase();
}

/**
 * Пишет ли действие агента в отметку доверия `~/.protokol-smeny` (5-й круг ревизоров): доверие к настройкам проекта даёт ЧЕЛОВЕК в своём терминале, а агент записывал реестр
 * Write-ом и командой оболочки и сам запускал чужой модуль. Чтение (cat, type, ls, grep…) не трогаем. Нарочная маскировка команды — предел до песочницы ОС (Р-224).
 */
function пишетВДоверие(вход) {
  const арг = вход?.tool_input || {};
  const имя = String(вход?.tool_name || "");
  const пишущий = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/.test(имя) || (/^mcp__/.test(имя) && /write|edit|create|update|delete|move|rename/i.test(имя));
  if (пишущий && путиИнструмента(арг).some((п) => /(^|[\\/])\.protokol-smeny([\\/]|$)/i.test(String(п).replace(/::\$[A-Za-z_]+/g, "")))) return true;
  const к = String(арг.command || "");
  if (!к || !/\.protokol-smeny/i.test(к)) return false;
  const первое = к.trim().split(/\s+/)[0].replace(/^["']|["']$/g, "").toLowerCase();
  return !["cat", "type", "ls", "dir", "head", "tail", "get-content", "select-string", "grep", "rg", "wc", "stat"].includes(первое);
}

// An unrelated write is not a write to the receipt. Only discard literal
// inputs in known read positions. Keep all other mentions for the existing rule.
function onlyStateInputs(command) {
  if (!/sostoyanie/i.test(command) || /\.protokol-smeny/i.test(command)) return false;
  const literal = /^(['"]?)(?:\.\/)?\.protokol\/sostoyanie\/(?:[\p{L}\d_.-]+\/)*[\p{L}\d_.-]+\1$/iu;
  function inputPath(word) {
    return literal.test(word.replaceAll("\\", "/")) && !/(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(word.replace(/^['"]?\.[\\/]/, ""));
  }
  let changed=false;
  const lines=command.split(/\r?\n/);
  function shellPart(part) {
    const m=/^\s*(?:\$\w+\s*=\s*)?(Get-Content|Copy-Item)\s+((?:-(?:LiteralPath|Path|Raw)\s+)*)('[^']+'|"[^"]+"|[^\s;|<>]+)(.*)$/i.exec(part);
    if(!m||!inputPath(m[3]))return part;
    if(/^Get-/i.test(m[1])?!/^\s*(?:-Raw\s*)?$/i.test(m[4]):!/^\s+-Destination\s+\S/i.test(m[4]))return part;
    changed=true;
    return m[4];
  }
  function shellLine(line) {
    let quote="",start=0,out="";
    for(let i=0;i<line.length;i++){
      const c=line[i];
      if(c==="\x60"&&quote!=="'"){i++;continue;}
      if(quote){
        if(c===quote&&line[i+1]===quote)i++;
        else if(c===quote)quote="";
      }else if(c==='"'||c==="'")quote=c;
      else if(c===";"||c==="|"||c===">"){
        out+=shellPart(line.slice(start,i))+c;
        start=i+1;
      }
    }
    return quote?line:out+shellPart(line.slice(start));
  }
  function python(start,end) {
    // Constructor bindings are local to this one literal block. After an
    // import, assignment or an unknown use, do not assume an old binding.
    const names=new Set();
    let module=false;
    for(let j=start;j<end;j++){
      const s=lines[j];
      if(/^import\s+(?:\w+(?:\s+as\s+\w+)?\s*,\s*)*pathlib(?:\s*,\s*\w+(?:\s+as\s+\w+)?)*\s*$/.test(s)){
        names.clear();module=true;continue;
      }
      const direct=/^from\s+pathlib\s+import\s+Path(?:\s+as\s+([A-Za-z_]\w*))?\s*$/.exec(s);
      if(direct){names.add(direct[1]||"Path");continue;}
      const alias=/^([A-Za-z_]\w*)\s*=\s*pathlib\.Path\s*$/.exec(s);
      if(alias&&module){names.add(alias[1]);continue;}
      const read=/^\s*(\w+)\s*=\s*(json\.loads\(\s*)?(pathlib\.Path|[A-Za-z_]\w*)\(\s*('[^']+'|"[^"]+")\s*\)\.read_(?:bytes\(\)|text\(\s*(?:(?:encoding\s*=\s*)?['"]utf-?8(?:-sig)?['"])?\s*\))\s*(\)?)\s*$/.exec(s);
      if(read&&!!read[2]===!!read[5]&&(read[3]==="pathlib.Path"?module:names.has(read[3]))&&inputPath(read[4])){
        names.delete(read[1]);
        if(read[1]==="pathlib")module=false;
        lines[j]="";changed=true;
        continue;
      }
      if(/\b(?:import|exec|eval|globals|locals|setattr|pathlib)\b/.test(s)){names.clear();module=false;continue;}
      const other=s.replace(/\b[A-Za-z_]\w*\.home\(\)/g,"");
      for(const token of other.match(/[A-Za-z_]\w*/g)||[])names.delete(token);
    }
  }
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    const open=/(?:^|;)\s*(?:\$(\w+)\s*=\s*)?@(['"])\s*$/.exec(line);
    if(!open){lines[i]=shellLine(line);continue;}
    const close=open[2]+"@";
    let end=i+1;
    while(end<lines.length&&!lines[end].startsWith(close))end++;
    if(end===lines.length)return false;
    if(!open[1]&&open[2]==="'"&&/^'@\s*\|\s*(?:&\s*)?(?:\$py(?:thon)?|python(?:3(?:\.\d+)?)?(?:\.exe)?|'[^']*[\\/]python(?:3(?:\.\d+)?)?\.exe'|"[^"]*[\\/]python(?:3(?:\.\d+)?)?\.exe")\s+(?:-[BISu]+\s+|-X\s+utf8\s+)*-(?:\s+(?:\$\w+|'[^']*'|"[^"$\x60]*"|"\\?\$\w+(?:[\\/][^"$\x60]*)?"|[-\w.\\/:=]+))*\s*$/i.test(lines[end])){
      python(i+1,end);
    }else if(open[1]&&lines[end].trimEnd()===close){
      // A report converted to bytes is data. Do not elide an executable
      // subexpression or a string reused as a path or command.
      const body=lines.slice(i+1,end).join("\n");
      const name=open[1];
      const bytes=new RegExp("\\[(?:System\\.)?Text\\.Encoding\\]::UTF8\\.GetBytes\\(\\s*\\$"+name+"\\s*\\)","ig");
      const use=new RegExp("\\$(?:\\{"+name+"\\}|"+name+"\\b)","i");
      const tail=lines.slice(end+1).join("\n");
      if(!body.includes("$(")&&bytes.test(tail)&&!use.test(tail.replace(bytes,""))){
        lines.fill("",i+1,end);changed=true;
      }
    }
    i=end;
  }
  return changed&&!/sostoyanie|\.protokol/i.test(lines.join("\n"));
}

/**
 * Пишет ли действие в папку состояния протокола. Правка файла — по пути; команда — по упоминанию папки вместе с
 * пишущим признаком (перенаправление, копирование, запись). Нарочная маскировка команды — предел до песочницы ОС (Р-224).
 */
function пишетВСостояние(вход, корень, н) {
  /*
   * 🔴 МЕРКА «ПИШЕТ» — ЗАМКА, А НЕ СВОЯ (29.09.2026, оба ревизора). Своя регулярка пропускала python/node/find -delete,
   * PowerShell (del, sc, [IO.File]) и пишущие инструменты MCP, а «2>/dev/null» и «=>» принимала за запись — чтение
   * запрещалось. Две мерки одного вида расходились (урок линий «приборы противоречат друг другу»). Теперь: «пишет»
   * решает судья замка (он же судит правки до входа и учёт), здесь — только «куда»: путь инструмента в папке состояния
   * или команда, называющая её (.protokol, sostoyanie). Нарочная маскировка пути — предел до песочницы ОС (Р-224).
   */
  if (!судить(вход, корень, н)) return false;
  const состояние = нормПутьЗамка(корень, ".protokol/sostoyanie");
  const пути = путиИнструмента(вход?.tool_input || {});
  if (пути.length)
    return пути.some((п) => {
      const полный = нормПутьЗамка(корень, п);
      return полный === состояние || полный.startsWith(состояние + "/") || /\/\.protokol-smeny(\/|$)/.test(полный);
    });
  const к = String(вход?.tool_input?.command || "");
  if (onlyStateInputs(к)) return false;
  if (/sostoyanie|\.protokol-smeny/i.test(к)) return true;
  /* команда о файле настроек — не про папку состояния: ею занимается пишетВНастройки (своё сообщение владельцу) */
  if (/nastroyki\.json/i.test(к)) return false;
  return /\.protokol/i.test(к);
}

/** Пишет ли действие в файл настроек протокола проекта: путь инструмента, либо команда с пишущим признаком, называющая файл. */
function пишетВНастройки(вход, корень, н) {
  if (!судить(вход, корень, н)) return false;
  const файл = нормПутьЗамка(корень, ".protokol/nastroyki.json");
  const пути = путиИнструмента(вход?.tool_input || {});
  if (пути.length) return пути.some((п) => нормПутьЗамка(корень, п) === файл);
  return /nastroyki\.json/i.test(String(вход?.tool_input?.command || ""));
}

/** Текущая и основная ветки проекта — для различения слияния в рабочую ветку и выката (этоОтправка). Сбой git — пусто (прежнее поведение). */
function ветки() {
  try {
    return { текущая: веткаПроекта(н.корень), основная: н.ошибка ? "" : основнаяВетка(н.корень, н.настройки) || "" };
  } catch {
    return undefined;
  }
}

const событие = process.argv[2] || "";
/** Папка приборов плагина — для подсказки в PowerShell, где bin/ не на PATH. Прямой слэш: так её поймёт любая оболочка. */
const ПРИБОРЫ = dirname(fileURLToPath(import.meta.url)).replace(/\\/g, "/");
const СРОК_ВВОДА = 3000;

function прочестьВход() {
  return new Promise((готово) => {
    let с = "";
    let кончено = false;
    const закончить = () => {
      if (кончено) return;
      кончено = true;
      clearTimeout(часы);
      process.stdin.pause();
      try {
        готово(JSON.parse(с || "{}"));
      } catch {
        готово({});
      }
    };
    const часы = setTimeout(закончить, СРОК_ВВОДА);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (к) => (с += к));
    process.stdin.on("end", закончить);
    process.stdin.on("error", закончить);
  });
}

/** Вывод и выход: ждём, пока строка уйдёт целиком, — на конвейере write + exit обрезает хвост. */
function ответитьИВыйти(объект) {
  /* Копилка криков (шаг 4и): каждый отказ PreToolUse — строка в журнале сессии; сводка — на выходе смены. */
  const о = объект?.hookSpecificOutput;
  if (о?.permissionDecision === "deny" && н && !н.ошибка) записатьКрик(н.корень, сессия, родПоПричине(о.permissionDecisionReason), о.permissionDecisionReason);
  process.stdout.write(JSON.stringify(безНевидимыхВДереве(объект)), () => process.exit(0));
}

let н = process.env.CLAUDE_PROJECT_DIR ? найтиНастройки(process.env.CLAUDE_PROJECT_DIR) : null;
/* Не наш проект — ни слова, ни решения, ни ожидания ввода: хук обязан быть невидим. */
if (н && !н.есть) {
  try {
    if (!reviewRoot(process.env.CLAUDE_PROJECT_DIR)) process.exit(0);
  } catch {
    // PreToolUse must still read the event to return a real denial on launch
    // or release. A registry error must not prevent ordinary reads or entry.
    if (событие !== "PreToolUse") process.exit(0);
  }
}

import { budgetHook, reviewRoot } from "./lib/review-budget.mjs";
const вход = await прочестьВход();
const сессия = чистыйНомер(вход.session_id);
let ownerNotice="";
if(process.env.PROTOKOL_DISPATCH_PARENT!=="codex" && вход.порогOpenCode===undefined){
  const event={...вход,hook_event_name:событие,cwd:process.env.CLAUDE_PROJECT_DIR||вход.cwd};
  const budget=budgetHook(event,"claude",text=>{ownerNotice=text});
  if(budget) {
    await new Promise(done=>process.stdout.write(JSON.stringify(budget),done));
    process.exit(0);
  }
  if(событие==="PreToolUse" && /(?:^|\s)(?:push|merge)(?:\s|$)/i.test(String(event.tool_input?.command??""))){
    let reason;
    try {
      if(reviewRoot(event.cwd))reason=(await import("./lib/review-pair.mjs")).release(event);
    } catch {
      reason={hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",
        permissionDecisionReason:"Выпуск удержан. Не удалось проверить реестр проекта."}};
    }
    if(reason){
      await new Promise(done=>process.stdout.write(JSON.stringify(reason),done));
      process.exit(0);
    }
  }
}
if (!н) н = найтиНастройки(вход.cwd || process.cwd());
if (!н.есть) process.exit(0);

/** Причина держания замка отправки (все причины разом) — вычисляется в условии ветки PreToolUse. */
let причинаОтправки = null;

if (событие === "SessionStart") {
  if (н.ошибка) {
    ответитьИВыйти({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext:
          `🔴 ПРОТОКОЛ СМЕНЫ: файл настроек проекта сломан — протокол НЕ работает.\n   ${одноСтрока(н.файл, 200)}\n   ${н.ошибка}\n` +
          "   Исправь файл (образец — obrazec-nastroek.json в папке плагина), потом начни сессию заново.",
      },
    });
  } else {
    /* Любой старт — новый контекст: после сжатия, продолжения, очистки и ветвления сводке верить нельзя. */
    // Эти обязанности новой эпохи сохраняются и при отказе writer метки по сроку.
    начатьХод(н.корень, сессия);
    const поставлена = поставитьМетку(н.корень, сессия, вход.source || "");
    /* выход судит «передача правлена в этой сессии» по отпечатку содержимого на старте (ревизоры 29.09: время файла врёт) */
    if (вход.source !== "compact" && вход.source !== "resume") запомнитьСтартСессии(н.корень, сессия, н.настройки);
    /* Окно сразу видно панели победы (мод читает файл протокола окна); нет паспорта линии — писарь молчит, сбой не мешает. */
    записатьПротоколОкна({ корень: н.корень, настройки: н.настройки, сессия, cwd: вход.cwd, раз: 0 });
    const журналУтечёт = журналВGit(н.корень, н.настройки);
    const текст = [
      readFileSync(new URL("../DOVEDENIE.md", import.meta.url), "utf8").trim(),
      `ПРОТОКОЛ СМЕНЫ — проект «${одноСтрока(н.настройки.проект, 80)}» (плагин protokol-smeny, С-128). Повод: ${вход.source || "старт"}.`,
      поставлена
        ? `🔴 ВХОД В СМЕНУ НЕ ПРОЙДЕН — правки в проекте запрещены, пока не сдан экзамен. Твоя сессия: ${сессия}.`
        : "⚠️ Приложение не назвало номер сессии — метку входа поставить нельзя, замок в этой сессии не работает.",
      "   1. protokol-vhod — карточка; полный вход — файлом, прочти ЦЕЛИКОМ (ключ — последней строкой).",
      "   2. Ответы — JSON во ВРЕМЕННОЙ папке (вне проекта): ключ и вопросы из конца файла входа.",
      `   3. protokol-ekzamen --сессия ${сессия || "<номер>"} --ответы <файл> — сдан: метка снята.`,
      `   Команды protokol-* есть только в Bash (claude-code #68896). В PowerShell: node "${ПРИБОРЫ}/vhod.mjs" и node "${ПРИБОРЫ}/ekzamen.mjs".`,
      /* экзамен 21.10: агент не знал protokol-znaem и protokol-vyhod — в старте их не было (владелец: «почему не используешь znaem?») */
      '   Остальные команды: protokol-znaem "<тема>" — поиск по решениям, плану, передаче, долгам, журналу; protokol-vyhod --сессия <номер> — шаги сдачи смены (--сдаю — сдать); protokol-opis — свежесть описи (если подключена).',
      manualGuide,
      порогНедостижим(н.настройки)
        ? `   ⚠️ порог_памяти (${порогПроекта(н.настройки)}) не меньше 95% окна (${окноПроекта(н.настройки)}): закрытие смены по порогу не сработает до сжатия. Назови окно_памяти своей модели.`
        : "",
      ТОЧКИ.some((т) => модулиТочки(н.настройки, т).length) && !доверен(н.корень)
        ? "   💡 В настройках названы модули проекта (команды в точках входа, отправки, выхода), а файл настроек не доверен: хук их не запускает.\n" +
          "      Доверие даёт ВЛАДЕЛЕЦ, а не агент: скажи ему посмотреть команды (protokol-doverie) и выполнить protokol-doverie --дай в своём терминале (без терминала команда не работает). Правка файла настроек снимает доверие."
        : "",
      журналУтечёт
        ? `   ⚠️ Журнал смены (${показПути(н.корень, н.настройки.журнал)}) НЕ исключён из git — слова владельца уйдут в репозиторий. Впиши его в .gitignore.`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    ответитьИВыйти({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: текст } });
  }
} else if (событие === "UserPromptSubmit") {
  /* Слово владельца — строкой в журнал САМО и начало нового хода (держания сверки обнуляются). */
  if (!н.ошибка) {
    try {
      записатьСлово(н.корень, н.настройки, вход.prompt);
    } catch {
      /* журнал не записался (путь занят, нет прав): хук обязан отработать дальше — ход и сводки не должны терять из-за этого */
    }
  }
  if (!н.ошибка) начатьХод(н.корень, сессия);
  if (!н.ошибка && !вход.agent_id) {
    const {historyHint}=await import("./lib/history-hints.mjs");
    const подсказка=[historyHint(н.корень,вход.prompt),ownerNotice].filter(Boolean).join("\n");
    if(подсказка)ответитьИВыйти({hookSpecificOutput:{hookEventName:"UserPromptSubmit",additionalContext:подсказка}});
  }
  process.exit(0);
} else if (событие === "PostToolUse") {
  recordTrial(вход,н.корень,сессия);
  const мирный = видМира(вход);
  if (мирный) {
    /* В учёт — только ЗНАЧЕНИЯ запроса: имя поля libraryName засчитывалось за пакет «@scope/lib» (проба 28.09). */
    let sourceHash;
    const response=вход.tool_response;
    if(вход.tool_name==="WebFetch"&&typeof вход.tool_input?.url==="string"&&response&&
       !вход.error&&!response.isError&&!response.error&&response.ok!==false&&!response.redirected){
      try{
        const u=new URL(вход.tool_input.url);
        const codes=[response.code,response.status,response.statusCode].filter(x=>x!=null);
        const success=(codes.length>0||response.ok===true)&&codes.every(x=>/^2\d\d$/.test(String(x)));
        const body=response.result??response.content;
        const same=[response.url,response.finalUrl].every(x=>x==null||new URL(x).href===u.href);
        if(success&&same&&typeof body==="string"&&body.trim()&&u.protocol==="https:"&&!u.username&&!u.password)
          sourceHash=createHash("sha256").update(u.href).digest("hex");
      }catch{ /* Not a page reference. */ }
    }
    const docs=мирный==="справочник"&&!вход.error?docsLibrary(вход.tool_name,вход.tool_input,response):"";
    записатьДействие(н.корень, сессия, мирный,
      мирный==="мир"?String(вход.tool_name):Object.values(вход.tool_input || {}).map(String).join(" "),
      sourceHash?{sourceHash}:docs?{docs}:{});
  } else {
    const настройки = н.ошибка ? undefined : н.настройки;
    const steps=действияКоманды(вход,н.корень,настройки);
    if(steps)записатьШаги(н.корень,сессия,steps,правкаКода);
    else {
    const вид = видДействия(вход, н.корень, настройки);
    if(вид!=="поиск"||completedSearch(вход,н.корень))записатьДействие(н.корень, сессия, вид, вход.tool_input?.command || вход.tool_input?.file_path || вход.tool_name, {
      ...(["Edit","Write"].includes(вход.tool_name) && typeof вход.tool_input?.file_path==="string" ? {файл:вход.tool_input.file_path} : {}),
      ...(вид==="поиск"?{verified:true,...(/^(?:exec-[a-f0-9-]{36}|(?:call_|toolu_|tool_)[a-z0-9_-]{6,160})$/i.test(вход.tool_use_id??"")?{nativeCall:вход.tool_use_id}:{}),queryHash:createHash("sha256").update(String(вход.tool_input?.command??"")).digest("hex")}:{}),
      код: вид === "правка" && правкаКода(вход, true),
      /* инструмент нужен «паре правок» (lib/mir.mjs): правка оболочкой в пару не входит */
      инструмент: String(вход.tool_name || ""),
    });
    }
  }
  /* Протокол окна для панели победы: не чаще раза в минуту, нет паспорта линии или сбой — молчим (работа важнее панели). */
  if (!н.ошибка) записатьПротоколОкна({ корень: н.корень, настройки: н.настройки, сессия, cwd: вход.cwd });
  /*
   * 🔴 ПОРОГ ПАМЯТИ (очередь «в»): после КАЖДОГО действия — счёт заполнения по записи разговора; с порога — строка агенту
   * рядом с результатом инструмента (hookSpecificOutput.additionalContext, документация hooks, PostToolUse), пока смена
   * не сдана зелёным выходом. Мир 29.09: prep-compact и claude-code-context-handoff ставят тот же флаг по записи.
   */
  const строкиАгенту = [];
  const notice = reserveThreshold();
  if (notice) строкиАгенту.push(указание(notice));
  if (!н.ошибка && этоОтправка(вход, ветки)) {
    const напоминание = напоминаниеПослеОтправки(н.настройки, н.корень);
    if (напоминание) строкиАгенту.push(напоминание);
  }
  if (строкиАгенту.length) ответитьИВыйти({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: строкиАгенту.join("\n\n") } });
  else process.exit(0);
} else if (событие === "Stop" || событие === "PreCompact") {
  const snapshot = reserveThreshold();
  if (snapshot) ответитьИВыйти({systemMessage:указание(snapshot)});
  else process.exit(0);
} else if (событие === "PreToolUse" && пишетВДоверие(вход)) {
  ответитьИВыйти({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        "🔴 Отметку доверия (~/.protokol-smeny) пишет только человек, командой protokol-doverie --дай в своём терминале: доверие запускает команды из файла настроек проекта.\n" +
        "   Скажи владельцу посмотреть команды (protokol-doverie) и выдать доверие самому.",
    },
  });
} else if (событие === "PreToolUse" && пишетВСостояние(вход, н.корень, н.ошибка ? undefined : н.настройки)) {
  ответитьИВыйти({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        "🔴 Папку состояния протокола (.protokol/sostoyanie) пишут только его приборы: метки входа, сдачи и учёт — свидетельства, а не заметки.\n" +
        "   Сдать смену — protokol-vyhod --сдаю; снять метку входа — protokol-ekzamen.",
    },
  });
} else if (событие === "PreToolUse" && пишетВНастройки(вход, н.корень, н.ошибка ? undefined : н.настройки)) {
  /* 🔴 Настройки протокола правит владелец (находка двух ревизоров 19.10): агент, правящий «замок_отправки» или «проверки», выключал замок сам. */
  ответитьИВыйти({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        "🔴 Настройки протокола (.protokol/nastroyki.json) правит владелец: замок отправки, проверки, порог мира и модули — его решения, а не агента.\n" +
        "   Нужно изменить — скажи владельцу, какую строку и зачем; впервые завести настройки — protokol-postavit (он существующие не перезаписывает).",
    },
  });
} else if (событие === "PreToolUse" && н.ошибка && этоОтправка(вход, ветки)) {
  /* Файл настроек есть, но не читается: режим замка неизвестен — не узнать, не пускаю (раньше сломанный JSON молча выключал замок). */
  ответитьИВыйти({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `🔴 ЗАМОК ОТПРАВКИ: файл настроек протокола не читается (${String(н.ошибка).slice(0, 160)}), режим замка неизвестен — отправка и слияние держатся.\n` +
        "   Исправь .protokol/nastroyki.json (его правит владелец) и повтори.",
    },
  });
} else if (
  событие === "PreToolUse" &&
  !н.ошибка &&
  этоОтправка(вход, ветки) &&
  (причинаОтправки = судитьОтправку(н.корень, н.настройки, вход))
) {
  /*
   * 🔴 ЗАМОК ОТПРАВКИ (шаг 4е): git push, git merge, gh pr merge держатся, пока пакет ветки не открыт, нет свежего по отпечатку
   * зелёного прогона и нет итога ревизии (или «не нужна» без кода в диффе). Выключен, пока проект не включит строкой настроек
   * `"замок_отправки": "держать"` — владелец: «не надо чтобы это было жестко». Все причины — одним держанием.
   */
  ответитьИВыйти({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        "🔴 ЗАМОК ОТПРАВКИ: отправка и слияние держатся, пока не выполнено:\n" +
        `${причинаОтправки}\n` +
        "   Порядок: protokol-paket --открыть → работа → круг проверяющих → protokol-paket --итог N --ревизоров M → protokol-proverki → отправка.",
    },
  });
} else if (событие === "PreToolUse" && меткаСтоит(н.корень, сессия)) {
  /* Сломанный файл настроек замок НЕ выключает (ревизор 28.09): держим и без поблажки для журнала. */
  const причина = судить(вход, н.корень, н.ошибка ? undefined : н.настройки);
  if (!причина) process.exit(0);
  ответитьИВыйти({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `🔴 ВХОД В СМЕНУ НЕ ПРОЙДЕН — ${причина}.\n` +
        `   Сделай: protokol-vhod → прочти файл входа целиком → ответы JSON во временную папку →\n` +
        `   protokol-ekzamen --сессия ${сессия} --ответы <файл>. Читать, искать и вести журнал можно и сейчас.`,
    },
  });
} else {
  process.exit(0);
}

function указание(snapshot){
  return (snapshot===true?"Не удалось подтвердить снимок. Сохрани точку вручную. ":"Резерв сохранён в "+snapshot+". ")+thresholdNotice;
}
function reserveThreshold(){
  if(!н?.есть||н.ошибка||!сессия||!allowedPoint(вход))return "";
  try{
    const usage=замерХука(вход,н.настройки);
    if(!(usage.занято>=usage.порог && usage.порог>0)||contextSaved(н.корень,сессия))return "";
    return thresholdPoint(н.корень,сессия,н.настройки,вход,usage);
  }catch{return true}
}
