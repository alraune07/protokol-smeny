import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Foreign native tasks do not become this window's work;malformed data stays unknown. */
export function фонПереходаOpenCode(value,id){
  if(!Array.isArray(value)||value.some(v=>!v||typeof v!=="object"||Array.isArray(v)||v.sessionID!==undefined&&(typeof v.sessionID!=="string"||!/^ses_[A-Za-z0-9]{1,75}$/.test(v.sessionID))))return null;
  return value.filter(v=>!v.sessionID||v.sessionID===id);
}

/** Конец хода не доказывает успешность обязательных Stop. Ошибка и повтор закрывают переход. */
export function стопРазрешаетПереход(results, repeats, reason, stopped, background) {
  if (repeats !== 0 || reason || stopped || !Array.isArray(background) || background.length || !Array.isArray(results) || !results.length) return false;
  return results.every(r => {
    if (r.код !== 0 || r.таймаут || r.ошибка || r.failed) return false;
    const text = String(r.stdout ?? "").trim();
    if (!text.startsWith("{") && !text.startsWith("[")) return true;
    try { const j = JSON.parse(text); return j && !Array.isArray(j) && typeof j === "object" && j.continue !== false && j.decision !== "block" && !j.hookSpecificOutput?.additionalContext; }
    catch { return false; }
  });
}

/** Только собственная служебная папка точек: root .gitignore и пользовательские пути не меняются. */
export function папкаЛичныхТочекOpenCode(cwd) {
  const root = realpathSync.native(cwd);
  const parent = join(root, ".protokol"), directory = join(parent, "smeny");
  for (const path of [parent, directory]) {
    try { mkdirSync(path); } catch (error) { if (error.code !== "EEXIST") throw error; }
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || relative(path, realpathSync.native(path)) !== "") throw new Error("Папка личных точек перенаправлена");
  }
  const ignore = join(directory, ".gitignore");
  try { writeFileSync(ignore, "*\n", { flag: "wx", mode: 0o600 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  const stat = lstatSync(ignore);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || readFileSync(ignore, "utf8").trim() !== "*") throw new Error("Личная папка точек не исключена из Git");
  return directory;
}

/** Неизменяемый резерв уже записанной точки. Это не квитанция сдачи смены. */
export function раннийСнимокOpenCode(cwd, session, epoch, point) {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(session)) throw new Error("Недопустимый ID снимка");
  const root = realpathSync(cwd), target = resolve(point), rel = relative(root, target);
  if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) throw new Error("Точка вне проекта");
  let parent = dirname(target);
  const missing = [];
  while (!existsSync(parent)) { missing.push(parent); parent = dirname(parent); }
  const physical = realpathSync(parent);
  if (physical !== parent && physical.toLowerCase() !== parent.toLowerCase()) throw new Error("Каталог точки перенаправлен");
  for (const dir of missing.reverse()) mkdirSync(dir);
  const name = "snimok-poroga-" + session + "-" + String(epoch).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) + ".md";
  const snapshot = join(dirname(target), name);
  if (existsSync(snapshot)) {
    const s = lstatSync(snapshot);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1) throw new Error("Снимок перенаправлен");
    return snapshot;
  }
  let text = "Рабочая точка пока отсутствует. Резерв неполон: агент должен немедленно сохранить цель, результат, проверки и следующий шаг.";
  if (existsSync(target)) {
    const s = lstatSync(target);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > 1024 * 1024) throw new Error("Непригодная рабочая точка");
    text = readFileSync(target, "utf8");
  }
  try { writeFileSync(snapshot, "# Ранний резерв OpenCode, не сдача\n\n" + JSON.stringify({ сессия: session, эпоха: epoch, когда: new Date().toISOString(), точка: target, сдачаПодтверждена: false }) + "\n\n" + text, { flag: "wx", mode: 0o600 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  return snapshot;
}

/*
 * ИСПОЛНИТЕЛЬ ХУКОВ CLAUDE CODE ВНУТРИ OPENCODE (V2-плагин; написан по типам SDK 2.3.2, живой сервер машины 2.4.2 — замер 03.12.2026).
 * Решение владельца — Р-300.
 *
 * Зачем. Протокол смены всех линий (Редактум, Сонентис, монтаж) живёт в хуках Claude Code: команды bash в
 * ~/.claude/settings.json и в <папка>/.claude/settings(.local).json. Claude Desktop недоступен — этот плагин
 * исполняет ТЕ ЖЕ команды из ТЕХ ЖЕ файлов так, как их исполняет Claude Code (справка
 * https://code.claude.com/docs/en/hooks): тот же JSON на stdin, Git Bash, параллельно, срок, одинаковая команда —
 * один раз, те же правила ответа. Протокол не переписан: правится он, как и раньше, в приборах линий и в файлах
 * настроек Claude. Файлы Claude Code плагин ТОЛЬКО ЧИТАЕТ.
 *
 * Стенограмму в формате Claude (её читают приборы) пишет в %LOCALAPPDATA%\opencode-protokol\stenogrammy\<окно>.jsonl.
 * Новая линия: положить эту папку в <папка линии>\.opencode\plugins\. Выключить: убрать папку плагина.
 * Памятка — README.md рядом. Сторож — apps/textlab-prod/src/lib/__tests__/huki-claude-opencode-guard.test.ts.
 *
 * Соответствие событий:
 *   SessionStart     — до первого слова нового окна (startup), после перезапуска сервера (resume), после сжатия (compact)
 *   UserPromptSubmit — хук session "prompt"; ответ — в системную часть следующего запроса
 *   PreToolUse       — tool "execute.before" + permission "evaluate" (запрет / спросить по номеру вызова)
 *   PostToolUse      — tool "execute.after" при успехе
 *   PreCompact       — session "compaction"; PostCompact — после сжатия, до следующего слова
 *   Stop             — session "experimental.idle": «держать ход» = служебное сообщение с причиной
 *   Командам агента (shell "create.before") — совместимые флаги Claude Code; номер окна добавляет сам OpenCode,
 *                     но без CLAUDE_PROJECT_DIR (её имеют только хуки и stdio-серверы MCP; на ней стоят замки линий).
 *
 * Лог без содержимого: %TEMP%\opencode\huki.jsonl (сверх 30 МБ — сдвигается в huki.1.jsonl).
 */

const ВИНДА = process.platform === "win32";
/**
 * Регистр в именах файлов НЕ различается: Windows всегда; macOS — на обычном диске APFS (учитывающий регистр APFS ставят
 * вручную, и тогда свернутый регистр читает лишнее, а не теряет своё — справка Apple, Disk Utility: «APFS: Choose this
 * option if you don't need an encrypted or case-sensitive format»). Linux различает регистр всегда — там сравнение точное
 * (27.11: на Linux путь с заглавной буквой в имени папки линии не проходил свернутым сравнением — дверь для ремонта была закрыта).
 */
const РЕГИСТР_НЕ_ВАЖЕН = ВИНДА || process.platform === "darwin";
const ТЕМП = join(tmpdir(), "opencode");
const ЛОГ = join(ТЕМП, "huki.jsonl");
const ПОТОЛОК_ЖУРНАЛА = 30 * 1024 * 1024;
let СЧЁТ_ЗАПИСЕЙ = 0;
// Стенограммы: на Windows — %LOCALAPPDATA%, на Linux и macOS — XDG_DATA_HOME (~/.local/share); имя файла — номер окна.
const СТЕНОГРАММЫ = join(
  ВИНДА ? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local") : process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"),
  "opencode-protokol",
  "stenogrammy",
);
/*
 * Где Git Bash — как у Claude Code и помощника проб test-utils/git-bash.ts: сперва явная настройка
 * (CLAUDE_CODE_GIT_BASH_PATH — переменная самого Claude Code; читается и из процесса, и из блока env файлов настроек —
 * справка env-vars: «Claude Code writes each env entry into the process environment»), потом известные места Git for Windows.
 * Явный путь честен только при двух условиях (справка env-vars, CLAUDE_CODE_GIT_BASH_PATH: «If the path doesn't exist or the
 * file isn't named bash.exe, sh.exe, bash, or sh, Claude Code ignores the variable and auto-detects Git Bash as if it were
 * unset»): файл существует и назван как оболочка. Прежде плагин верил пути слепа — устаревший путь запирал бы все вызовы во
 * всех линиях сразу (находка слепого ревизора 26.11).
 * Голый «bash» на Windows — заглушка WSL, которая не видит ни node, ни путей Windows (урок D105, 23.09). На Linux и macOS —
 * bash из PATH: Claude Code там зовёт shell так же.
 */
const АВТО_BASH =
  [
    process.env.ProgramFiles && join(process.env.ProgramFiles, "Git", "bin", "bash.exe"),
    process.env["ProgramFiles(x86)"] && join(process.env["ProgramFiles(x86)"], "Git", "bin", "bash.exe"),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe"),
    "C:/Program Files/Git/bin/bash.exe",
  ].find((п) => п && ВИНДА && existsSync(п)) || "bash";
/** Оболочка для запуска хуков в этой папке: явная настройка (если она честна) или найденная сами́м. */
function найтиБаш(среда) {
  const явный = String(среда?.CLAUDE_CODE_GIT_BASH_PATH ?? process.env.CLAUDE_CODE_GIT_BASH_PATH ?? "").trim();
  if (явный && isAbsolute(явный) && /^(bash|sh)(\.exe)?$/i.test(String(basename(явный)))) {
    try {
      if (statSync(явный).isFile()) return явный;
    } catch {}
  }
  // Git не по умолчанию (другой диск, scoop): оболочка — рядом с git, найденным в PATH; иначе оставался голый «bash» — заглушка WSL,
  // все хуки падали, и первый же вызов во всех окнах машины запрещался (слепой ревизор 26.11, четвёртый круг)
  try {
    const гит = файлВПути("git");
    const рядом = гит && [join(гит, "..", "..", "bin", "bash.exe"), join(гит, "..", "bin", "bash.exe"), join(гит, "..", "usr", "bin", "bash.exe")].find((п) => existsSync(п));
    if (рядом) return рядом;
  } catch {}
  return АВТО_BASH;
}
/** Bash той же установки Git (usr/bin): его ssh запускает ProxyCommand через $SHELL. Считаем только от найденного пути. */
const кореньGit = (баш) => (isAbsolute(баш) ? join(баш, "..", "..") : null);
const оболочкаSsh = (баш) => {
  const s = кореньGit(баш) && join(кореньGit(баш), "usr", "bin", "bash.exe");
  return s && existsSync(s) ? s : null;
};
const TASKKILL = process.env.SystemRoot ? join(process.env.SystemRoot, "System32", "taskkill.exe") : null;
// ⚠️ НЕ process.execPath: внутри OpenCode это сам opencode-cli.exe (Bun), а не node (замер 22.11). Ищем node.exe: папка
// запуска OpenCode, Program Files, затем папки PATH — установки через nvm, scoop и на другом диске тоже находятся (находка
// слепого ревизора 25.11). Нет — null: подмена npx не сработает, stdio-серверы «npx …» в OpenCode не стартуют.
const NODE_DIR = ВИНДА
  ? [dirname(process.execPath), "C:/Program Files/nodejs", ...(process.env.PATH ?? process.env.Path ?? "").split(delimiter)]
      .map((п) => String(п ?? "").replace(/^"|"$/g, ""))
      .find((п) => п && existsSync(join(п, "node.exe"))) ?? null
  : null;
const СРОК_ПО_УМОЛЧАНИЮ = 600;
const ПОТОЛОК_ТЕКСТА = 10000;
/**
 * Правила deny из настроек Claude Code, которые переводятся в OpenCode (справка
 * https://code.claude.com/docs/en/permissions: «Deny rules prevent Claude Code from using the specified tool»). Без перевода
 * запрет на «git worktree add» и на копии D:\wt-* исчезал бы — а им держится Р-158 (работа только в папке своей линии).
 * Переводятся четыре формы:
 *   · Tool                      — любое имя без скобок и без шаблонных знаков: запрещён любой вызов под этим именем;
 *   · Bash(начало *) и PowerShell(начало *) — запрещена подкоманда с таким началом в любом звене составной команды
 *                                («Deny and ask rules apply when any subcommand matches them»);
 *   · Edit(//путь/**)          — запрещена правка файла по абсолютному пути (шаблон gitignore: «*» — внутри одного сегмента,
 *                                «**» — через каталоги; на Windows путь приводится к POSIX: «//d/…» = D:\…);
 *   · Tool(поле:значение)      — запрещён вызов, у которого это поле ввода равно значению (Agent(isolation:worktree)).
 * Не переводятся: allow и ask, пути относительно файлов настроек, отрицание «!», шаблоны в имени инструмента — в README.
 * Имя-синоним: EnterWorktree в OpenCode — tools.opencode.worktree_create (создать копию через worktree).
 */
const СИНОНИМЫ_OPENCODE = { EnterWorktree: ["opencode_worktree_create"] };
/** Запрещены самим плагином по правилам линий (CLAUDE.md, Р-158: «боковые копии НЕ заводить», «работа — только в папке своей линии»). */
const ЗАПРЕЩЕНО_ПЛАГИНОМ = {
  opencode_worktree_create: "Правило линий (Р-158): боковые копии не заводить — tools.opencode.worktree_create создаёт копию репозитория (worktree).",
  opencode_session_move: "Правило линий (Р-158): работа — только в папке своей линии — tools.opencode.session_move переносит окно в другую папку.",
};
const экр = (т) => т.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const отрицание = (сп) => сп.startsWith("!");
/** Правило целиком: «Tool» или «Tool(спецификатор)». */
const правилоИнструмента = /^([A-Za-z_][\w]*)(?:\((.*)\))?$/;
/** Начало звена составной команды: старт, разделитель, скобка группы или подстановки (для правила «Bash(начало *)»). */
const РАЗРЫВ_ЗВЕНА = "(?:^|[\\s;&|(\\x60])";
/** Шаблон gitignore вида «//абсолютный/путь» → регулярка по пути в POSIX-форме (справка permissions: «C:\Users\alice becomes /c/Users/alice»; правило «Edit(//d/wt-* и дальше любой каталог)» = D:\wt-…). */
function шаблонПутиВРегулярку(шаблон) {
  let р = "^/";
  шаблон.replace(/^\/\//, "").split("/").forEach((с, и) => {
    if (с === "**") р += "(?:/.*)?";
    else if (с === "*") р += и === 0 ? "[^/]*" : "/[^/]*";
    else р += (и === 0 ? "" : "/") + с.split("*").map(экр).join("[^/]*");
  });
  return new RegExp(р + "$", "i");
}
function запретыClaude(папка) {
  const итог = { имена: new Set(Object.keys(ЗАПРЕЩЕНО_ПЛАГИНОМ)), подкоманды: [], пути: [], параметры: [] };
  for (const j of источники(папка).map(читатьJSON)) {
    for (const правило of (Array.isArray(j?.permissions?.deny) ? j.permissions.deny : []).filter((п) => typeof п === "string")) {
      const м = правилоИнструмента.exec(правило.trim());
      if (!м) continue;
      const инструмент = м[1];
      const сп = м[2];
      if (сп === undefined) {
        if (/[*?]/.test(инструмент)) continue;
        итог.имена.add(инструмент);
        for (const с of СИНОНИМЫ_OPENCODE[инструмент] ?? []) итог.имена.add(с);
      } else if (отрицание(сп)) {
        continue;
      } else if (/^(Bash|PowerShell)$/.test(инструмент)) {
        // «Bash(git worktree add *)» — со звездой правило покрывает и продолжение команды, и её голый вид; без звезды — ровно эту команду
        const начало = сп.replace(/:\*$/, "").replace(/\*$/, "").trim();
        if (!начало) continue;
        итог.подкоманды.push({
          правило: правило,
          инструмент: инструмент,
          // слова образца — через любые пробелы: «git  worktree add» и «git	worktree add» — та же команда (находка слепого ревизора 26.11)
          образец: new RegExp(РАЗРЫВ_ЗВЕНА + начало.split(/\s+/).filter(Boolean).map(экр).join("\\s+") + (сп.endsWith("*") ? "(?=\\s|$)" : "(?=$)"), "i"),
        });
      } else if (/^(Edit|Write)$/.test(инструмент) && сп.startsWith("//")) {
        итог.пути.push({ правило: правило, инструмент: инструмент, образец: шаблонПутиВРегулярку(сп) });
      } else if (!/^(Bash|PowerShell|Edit|Write|Read)$/.test(инструмент) && /^[\w-]+\s*:/.test(сп)) {
        итог.параметры.push({ правило: правило, инструмент: инструмент, поле: сп.slice(0, сп.indexOf(":")).trim(), значение: сп.slice(сп.indexOf(":") + 1).trim() });
      }
    }
  }
  return итог;
}
/** Запрещено ли правилами Claude Code или правилами линий: причина либо null. Параметры (Tool(поле:значение)) судятся по сырому вводу OpenCode. */
function запретПравилами(запреты, имя, ввод, сырой) {
  const в = ввод && typeof ввод === "object" ? ввод : {};
  const весь = сырой && typeof сырой === "object" ? сырой : в;
  if (ЗАПРЕЩЕНО_ПЛАГИНОМ[имя]) return ЗАПРЕЩЕНО_ПЛАГИНОМ[имя];
  if (запреты.имена.has(имя)) return `Правило Claude Code (permissions.deny): инструмент «${имя}» запрещён.`;
  if (/^(Bash|PowerShell)$/.test(имя)) {
    for (const п of запреты.подкоманды) {
      if (п.инструмент !== имя) continue;
      if (п.образец.test(String(в.command ?? ""))) return `Правило Claude Code (permissions.deny: ${п.правило}).`;
    }
  }
  if (/^(Edit|Write|NotebookEdit|MultiEdit)$/.test(имя)) {
    const путь = String(в.file_path ?? "").replace(/\\/g, "/").replace(/^([A-Za-z]):/, "/$1").toLowerCase();
    for (const п of запреты.пути) if (п.образец.test(путь)) return `Правило Claude Code (permissions.deny: ${п.правило}).`;
  }
  for (const п of запреты.параметры) {
    if (п.инструмент === имя && п.поле in весь && (п.значение === "*" || String(весь[п.поле]) === п.значение)) return `Правило Claude Code (permissions.deny: ${п.правило}).`;
  }
  return null;
}

/** Как у Claude Code: «8-consecutive-continuation cap», счёт сбрасывается при каждом вызове инструмента. Значение 0 выключает потолок. */
const КАП_ИЗ_СРЕДЫ = process.env.CLAUDE_CODE_STOP_HOOK_BLOCK_CAP;
const ПОТОЛОК_ДЕРЖАНИЙ = КАП_ИЗ_СРЕДЫ !== undefined && КАП_ИЗ_СРЕДЫ.trim() !== "" && Number(КАП_ИЗ_СРЕДЫ) >= 0 ? Number(КАП_ИЗ_СРЕДЫ) : 8;
const НАЧАЛО_ПРОЦЕССА = Date.now() - process.uptime() * 1000;
const ЖИЗНЬ_РЕШЕНИЯ_МС = 10 * 60 * 1000;
const ХРАНИТЬ_ОКОН = 300;
/** Живёт запись «команда → окно»: она кладётся только для вызова, не запрещённого хуком, и снимается созданием оболочки; страховка от хвостов — срок (человек может думать над «спросить» и дольше минуты). */

function лог(вид, данные = {}) {
  try {
    mkdirSync(ТЕМП, { recursive: true });
    // Журнал только растёт (несколько строк на каждый запрос модели): сверх потолка сдвигаем его в huki.1.jsonl — одна
    // копия, текущий начинаем заново. Цель держит читатель — перенос отложится до следующего раза.
    СЧЁТ_ЗАПИСЕЙ += 1;
    if (СЧЁТ_ЗАПИСЕЙ % 500 === 0 && existsSync(ЛОГ) && statSync(ЛОГ).size > ПОТОЛОК_ЖУРНАЛА) {
      try {
        renameSync(ЛОГ, join(ТЕМП, "huki.1.jsonl"));
      } catch {}
    }
    appendFileSync(ЛОГ, JSON.stringify({ t: new Date().toISOString(), вид, ...данные }) + "\n");
  } catch {}
}

const хвост = (sid) => String(sid ?? "").slice(-6);

// ── Настройки Claude: те же три файла, кеш по времени изменения ─────────────────────────────────────────────
const КЕШ_ФАЙЛОВ = new Map();
function читатьJSON(путь) {
  try {
    const м = statSync(путь).mtimeMs;
    const к = КЕШ_ФАЙЛОВ.get(путь);
    if (к && к.м === м) return к.j;
    const j = JSON.parse(readFileSync(путь, "utf8").replace(/^\uFEFF/, ""));
    КЕШ_ФАЙЛОВ.set(путь, { м, j });
    return j;
  } catch {
    return null;
  }
}

/** Три файла настроек Claude Code: личный < проекта < местный. Среда хуков, правила запрета и одобрение серверов MCP — ТОЛЬКО отсюда. */
function источники(папка) {
  return [join(homedir(), ".claude", "settings.json"), join(папка, ".claude", "settings.json"), join(папка, ".claude", "settings.local.json")];
}

/**
 * Источники ХУКОВ: три файла настроек + hooks/hooks.json включённых плагинов Claude (та же форма { hooks: … }).
 * 🔴 Только для хуков (опровергатель 03.12, С1): у Claude Code hooks.json плагина даёт одни хуки. Когда этот список читали ещё и
 * среда, правила запрета и одобрение MCP, hooks.json чужого плагина подключал неодобренный сервер и подменял оболочку всем хукам.
 */
function источникиХуков(папка) {
  const итог = [...источники(папка)];
  for (const пл of плагиныClaude(папка)) {
    const п = join(пл.корень, "hooks", "hooks.json");
    if (existsSync(п)) итог.push(п);
  }
  return итог;
}

// ── Битый файл настроек — не «нет хуков», а протокол без голоса ─────────────────────────────────────────────
/** События хуков Claude Code (справка hooks, таблица событий): прочее в hooks — опечатка, Claude такое пропускает со предупреждением. */
const СОБЫТИЯ_ХУКОВ = new Set([
  "SessionStart", "Setup", "UserPromptSubmit", "UserPromptExpansion", "PreSkillShellCommand", "PreToolUse", "PermissionRequest", "PermissionDenied",
  "PostToolUse", "PostToolUseFailure", "PostToolBatch", "Notification", "MessageDisplay", "SubagentStart", "SubagentStop", "TaskCreated", "TaskCompleted",
  "Stop", "StopFailure", "TeammateIdle", "InstructionsLoaded", "ConfigChange", "CwdChanged", "DirectoryAdded", "FileChanged", "WorktreeCreate",
  "WorktreeRemove", "PreCompact", "PostCompact", "PreModelSwitch", "PostModelSwitch", "Elicitation", "ElicitationResult", "SessionEnd",
]);

/**
 * Чем файл настроек неверен по ФОРМЕ, пока JSON целый (справка settings: «Settings Warning: only individual entries fail…
 * Claude Code skips those values and keeps the rest» — и говорит об этом человеку). Пустой список — порядок.
 */
function проблемыФормы(j) {
  if (!j || typeof j !== "object" || Array.isArray(j)) return ["корень файла — не объект настроек"];
  const проблемы = [];
  if (j.hooks !== undefined) {
    if (!j.hooks || typeof j.hooks !== "object" || Array.isArray(j.hooks)) проблемы.push("hooks — не объект");
    else {
      for (const [событие, группы] of Object.entries(j.hooks)) {
        // Неизвестное событие — не порча файла: у Claude Code «Invalid hook event… skipped» (предупреждение, остальное живёт);
        // список событий Claude пополняется, и окно, запертое из-за нового имени, было бы ложным. Идёт в журнал setup.
        if (!СОБЫТИЯ_ХУКОВ.has(событие)) continue;
        if (!Array.isArray(группы)) {
          проблемы.push(`hooks.${событие} — не список`);
          continue;
        }
        группы.forEach((г, и) => {
          if (!г || typeof г !== "object") return проблемы.push(`hooks.${событие}[${и}] — не объект`);
          if (!Array.isArray(г.hooks)) return проблемы.push(`hooks.${событие}[${и}].hooks — не список`);
          (г.hooks ?? []).forEach((х, к) => {
            if (!х || typeof х !== "object") return проблемы.push(`hooks.${событие}[${и}].hooks[${к}] — не объект`);
            if (typeof х.type !== "string") проблемы.push(`hooks.${событие}[${и}].hooks[${к}] — нет поля type`);
            else if (х.type === "command" && typeof х.command !== "string") проблемы.push(`hooks.${событие}[${и}].hooks[${к}] — нет команды (command)`);
          });
        });
      }
    }
  }
  if (j.permissions?.deny !== undefined && !Array.isArray(j.permissions.deny)) проблемы.push("permissions.deny — не список");
  else if (Array.isArray(j.permissions?.deny)) j.permissions.deny.forEach((п, и) => void (typeof п !== "string" && проблемы.push(`permissions.deny[${и}] — не строка`)));
  return проблемы;
}

const КЕШ_ФАЙЛОВ_НАСТРОЕК = new Map();
/**
 * 🔴 СОСТОЯНИЕ ФАЙЛА НАСТРОЕК — ПЯТЬ ВИДОВ (25–26.11.2026; поход в мир: справка settings, «Fix a broken settings file»:
 * «Settings Error… fix the file…, exit, or continue without the broken settings»). Claude Code о битой и неверной форме
 * говорит человеку при старте; в OpenCode спрашивать некому, и «продолжить без» сняло бы часть протокола молча.
 *   · нет          — файла нет: это не неполадка;
 *   · цел          — порядок;
 *   · бит          — не разбирается как JSON (SyntaxError); кешируется по времени и размеру файла;
 *   · форма        — JSON целый, но hooks или permissions.deny записаны не так, как их читает Claude Code; кешируется;
 *   · не читается  — ошибка ввода-вывода (EBUSY, EPERM…): файл держит другая программа. НЕ кешируется — следующий вызов
 *                    прочтёт заново; прежде такая ошибка кешировалась как «битый» и запирала окно до касания файла
 *                    (находка слепого ревизора 26.11).
 * Пауза и повтор: файл могли дописывать в момент чтения (редактор пишет на месте, а не через переименование).
 */
function состояниефайла(путь) {
  let с;
  try {
    с = statSync(путь);
  } catch (е) {
    return { вид: е?.code === "ENOENT" ? "нет" : "не читается", ошибка: String(е?.code ?? е?.message ?? е) };
  }
  const к = КЕШ_ФАЙЛОВ_НАСТРОЕК.get(путь);
  if (к && к.м === с.mtimeMs && к.размер === с.size) return к.состояние;
  const прочесть = () => {
    try {
      return { j: JSON.parse(readFileSync(путь, "utf8").replace(/^\uFEFF/, "")) };
    } catch (е) {
      return е?.name === "SyntaxError"
        ? { вид: "бит", ошибка: String(е?.message ?? е).replace(/^(?:JSON\.parse|JSON Parse error): /, "") }
        : { вид: "не читается", ошибка: String(е?.code ?? е?.message ?? е) };
    }
  };
  let р = прочесть();
  if (р.вид === "не читается") {
    const до = Date.now() + 150;
    while (Date.now() < до) {} // короткая пауза — только для файла, который не прочёлся
    р = прочесть();
    if (р.вид === "не читается") return р;
  }
  const форма = р.вид === "бит" ? [] : проблемыФормы(р.j);
  const состояние = р.вид === "бит" ? { вид: "бит", ошибка: р.ошибка } : форма.length ? { вид: "форма", ошибка: форма.join("; ") } : { вид: "цел" };
  КЕШ_ФАЙЛОВ_НАСТРОЕК.set(путь, { м: с.mtimeMs, размер: с.size, состояние });
  return состояние;
}

/** Файлы настроек, из-за которых судить вызов нечем, — с путём и причиной. */
const битыеНастройки = (папка) =>
  источники(папка)
    .map((путь) => {
      const с = состояниефайла(путь);
      return с.вид === "цел" || с.вид === "нет" ? null : { путь, вид: с.вид, ошибка: с.ошибка };
    })
    .filter(Boolean);

/** Чем файл настроек отличается от того, что исполнитель поддерживает, — строками для журнала (не запрет). */
function предупрежденияНастроек(папка) {
  const итог = [];
  for (const путь of источникиХуков(папка)) {
    const j = читатьJSON(путь);
    if (!j?.hooks || typeof j.hooks !== "object") continue;
    for (const [событие, группы] of Object.entries(j.hooks)) {
      if (!СОБЫТИЯ_ХУКОВ.has(событие)) итог.push(`${событие}: неизвестное исполнителю событие хуков — не исполняется`);
      for (const г of Array.isArray(группы) ? группы : []) {
        for (const х of Array.isArray(г?.hooks) ? г.hooks : []) {
          if (typeof х?.type === "string" && х.type !== "command") итог.push(`${событие}: тип «${х.type}» не исполняется (поддерживаются только command)`);
          if (х?.if) итог.push(`${событие}: поле if не исполняется — хук судит каждое совпадение матчера`);
          if (х?.async || х?.asyncRewake) итог.push(`${событие}: async не исполняется — хук идёт синхронно`);
        }
      }
    }
  }
  // Правила запрета, которые в OpenCode НЕ ДЕЙСТВУЮТ: запрет читать секреты исчез бы без предупреждения (слепой ревизор 26.11,
  // четвёртый круг). Переводятся только четыре формы — раздел «Правила deny» в README.
  for (const путь of источники(папка)) {
    const запреты = читатьJSON(путь)?.permissions?.deny;
    for (const правило of Array.isArray(запреты) ? запреты : []) {
      if (typeof правило !== "string") continue;
      const м = /^([A-Za-z_][\w*?]*)(?:\((.*)\))?$/.exec(правило.trim());
      if (!м) continue;
      const инструмент = м[1];
      const сп = м[2];
      const почему =
        правило.startsWith("!")
          ? "отрицание"
          : /[*?]/.test(инструмент)
            ? "шаблон в имени инструмента"
            : инструмент === "Read" && сп !== undefined
              ? "запрет чтения по пути"
              : /^(Edit|Write)$/.test(инструмент) && сп !== undefined && !сп.startsWith("//")
                ? "путь не абсолютный (//…)"
                : null;
      if (почему) итог.push(`permissions.deny: правило «${правило}» не переводится (${почему}) — в OpenCode оно НЕ действует`);
    }
  }
  return итог;
}

/** Один и тот же файл: там, где файловая система не различает регистр (Windows, обычный диск macOS), путь вызова может отличаться регистром и быть относительным; на Linux — точное сравнение. */
const тотЖеФайл = (папка, а, б) => {
  try {
    const x = абсПуть(папка, а);
    const y = абсПуть(process.cwd(), б);
    if (!x || !y) return false;
    return РЕГИСТР_НЕ_ВАЖЕН ? x.toLowerCase() === y.toLowerCase() : x === y;
  } catch {
    return false;
  }
};

// ── Плагины Claude Code, включённые у владельца: их хуки и скилы (Р-300, пункты (з) и (п); реестр D281, D286; 03.12.2026) ─
/**
 * 🔴 КАЖДЫЙ НОВЫЙ ПРОЕКТ ПОДХВАТЫВАЕТ ПРОТОКОЛ. До этого исполнитель читал только три файла настроек, а «новую линию» в Claude Code
 * ставит плагин (`protokol-smeny`: вход в пустой проект делает он, С-177) — его `hooks/hooks.json` исполнитель не знал, и папка
 * без своего `.claude/settings.json` оставалась в OpenCode без протокола молча. Слово владельца 27.11: «каждый подхватывает.
 * да,это же логично...нет???» (Р-300, (з)); скилы плагина — «а скилы конечно...» (Р-300, (п)).
 * Где что лежит (справка https://code.claude.com/docs/en/plugins-reference):
 *   · включённые — `enabledPlugins` в файлах настроек Claude: { «плагин@marketplace»: true | false }, младший < старшего;
 *   · установленные — ~/.claude/plugins/installed_plugins.json: `plugins` — объект «плагин@marketplace» → [ { scope, installPath,
 *     version, projectPath } ] (в старых схемах — список с полями name и marketplace); installPath — то самое, что Claude Code
 *     даёт хукам и скилам плагина как ${CLAUDE_PLUGIN_ROOT}.
 * Область project/local действует только в своей папке (запись с projectPath берётся, лишь когда это та же папка). Папки нет —
 * плагин потерян: в журнал, хуки из него не берутся. Возвращает [{ имя, корень }], без повторов.
 */
function плагиныClaude(папка, отчёт = {}) {
  const включены = {};
  for (const j of источники(папка).map(читатьJSON)) {
    const с = j?.enabledPlugins;
    if (!с || typeof с !== "object" || Array.isArray(с)) continue;
    for (const [к, з] of Object.entries(с)) if (typeof з === "boolean") включены[к] = з;
  }
  const записи = [];
  const п = читатьJSON(join(homedir(), ".claude", "plugins", "installed_plugins.json"))?.plugins;
  // Фигурные скобки обязательны: без них `else` цеплялся за внутренний if тела for, и объектная схема уходила мимо записей
  if (Array.isArray(п)) {
    for (const з of п) if (з && typeof з === "object") записи.push({ ключ: ключПлагина(з), з });
  } else if (п && typeof п === "object") {
    for (const [к, зн] of Object.entries(п)) for (const з of Array.isArray(зн) ? зн : [зн]) if (з && typeof з === "object") записи.push({ ключ: к, з });
  }
  отчёт.выключены = [];
  отчёт.потеряны = [];
  const итог = [];
  for (const { ключ, з } of записи) {
    if (!ключ || включены[ключ] !== true) {
      if (ключ) отчёт.выключены.push(ключ);
      continue;
    }
    if (з.projectPath && !тотЖеФайл(папка, папка, з.projectPath)) continue;
    const корень = typeof з.installPath === "string" && з.installPath ? з.installPath : null;
    if (!корень || !existsSync(корень)) {
      отчёт.потеряны.push(ключ);
      continue;
    }
    // Одна установка на имя: плагин в двух областях (user и project) не даёт хуки дважды (опровергатель 03.12, зам. 4)
    if (!итог.some((пл) => пл.имя === ключ)) итог.push({ имя: ключ, корень });
  }
  return итог;
}
/** «плагин@marketplace» по записи списка установленных: имя с «@» — как есть; иначе имя + marketplace записи. */
function ключПлагина(з) {
  const имя = String(з?.name ?? "").trim();
  if (!имя) return "";
  if (имя.includes("@") || !з?.marketplace) return имя;
  return `${имя}@${String(з.marketplace).trim()}`;
}
/** Установленная папка плагина, если путь — hooks.json этого плагина; иначе null. */
function кореньПлагина(папка, путь) {
  for (const пл of плагиныClaude(папка)) if (тотЖеФайл(папка, путь, join(пл.корень, "hooks", "hooks.json"))) return пл.корень;
  return null;
}
/** О чём исполнитель молчал (опровергатель 03.12, С2): реестр плагинов Claude бит, а включённые записаны списком — протокол плагина снят без следа. */
function предупрежденияРеестраПлагинов(папка) {
  const итог = [];
  const реестр = join(homedir(), ".claude", "plugins", "installed_plugins.json");
  const с = состояниефайла(реестр);
  if (с.вид === "бит" || с.вид === "форма") итог.push(`реестр плагинов Claude ${реестр} — ${видФайла(с)}: ${с.ошибка} — хуки и скилы плагинов не исполняются`);
  else if (с.вид === "не читается") итог.push(`реестр плагинов Claude ${реестр} не читается (${с.ошибка}) — хуки и скилы плагинов в этом окне не исполняются`);
  for (const путь of источники(папка)) {
    if (Array.isArray(читатьJSON(путь)?.enabledPlugins))
      итог.push(`enabledPlugins в ${путь} — список, а у Claude Code объект «плагин@marketplace»: true | false (Р-255): плагины из него не читаются`);
  }
  return итог;
}
/** Файл hooks.json включённого плагина неисправен — его хуки не исполняются; строкой в журнал (не запрет: сторона — чужой плагин). */
function предупрежденияПлагинов(папка) {
  const итог = [];
  for (const пл of плагиныClaude(папка)) {
    const путь = join(пл.корень, "hooks", "hooks.json");
    if (!existsSync(путь)) continue;
    const с = состояниефайла(путь);
    if (с.вид !== "цел") итог.push(`плагин ${пл.имя}: hooks.json — ${видФайла(с)}: ${с.ошибка} — его хуки не исполняются`);
  }
  return итог;
}
/**
 * Скилы включённых плагинов Claude Code — папка skills плагина в тех же формах, что ищет OpenCode (справка
 * https://opencode.ai/docs/skills, «Discovery» и «IDs»): <id>/SKILL.md либо <id>.md; идентификатор — имя каталога или файла.
 * Имя и описание — из вступительной шапки (frontmatter); без описания скил не показывается модели (там же, «Frontmatter»).
 */
function скилыПлагинов(папка) {
  const итог = [];
  for (const пл of плагиныClaude(папка)) {
    const кореньСкилов = join(пл.корень, "skills");
    let имена;
    try {
      имена = readdirSync(кореньСкилов);
    } catch {
      continue;
    }
    for (const и of имена) {
      if (и.startsWith(".") || и === "node_modules") continue;
      const п = join(кореньСкилов, и);
      let файл;
      try {
        файл = statSync(п).isDirectory() ? { id: и, путь: join(п, "SKILL.md") } : /\.md$/i.test(и) ? { id: и.replace(/\.md$/i, ""), путь: п } : null;
      } catch {
        файл = null;
      }
      if (!файл || !existsSync(файл.путь)) continue;
      let текст;
      try {
        текст = readFileSync(файл.путь, "utf8");
      } catch {
        continue;
      }
      const р = разобратьСкил(текст);
      итог.push({ id: файл.id, name: р.name || файл.id, description: р.description, path: файл.путь, content: р.content, плагин: пл.имя });
    }
  }
  return итог;
}
/** SKILL.md → { name, description, content }: шапка между линиями «---» (однострочные name и description), тело — без шапки. */
function разобратьСкил(текст) {
  const т = String(текст ?? "").replace(/^\uFEFF/, "");
  const м = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(т);
  if (!м) return { name: "", description: undefined, content: т };
  const поля = {};
  const строки = м[1].split(/\r?\n/);
  for (let и = 0; и < строки.length; и++) {
    const р = /^(name|description)\s*:\s*(.*)$/.exec(строки[и]);
    if (!р) continue;
    let з = р[2].trim();
    // Блочные значения YAML («>-», «|»): описание — следующие строки с отступом (опровергатель 03.12, зам. 1: читалось как «>-»)
    const блок = /^[|>][+-]?$/.exec(з);
    if (блок) {
      const куски = [];
      let к = и + 1;
      for (; к < строки.length && (/^\s*$/.test(строки[к]) || /^\s+/.test(строки[к])); к++) куски.push(строки[к].trim());
      и = к - 1;
      з = (блок[0].startsWith("|") ? куски.join("\n") : куски.join(" ")).trim();
    } else з = з.replace(/^["']|["']$/g, "");
    поля[р[1]] = з;
  }
  return { name: поля.name ?? "", description: поля.description || undefined, content: м[2] };
}
/**
 * Путь ЭТОГО файла, если загрузчик оставил его настоящим (file:…/index.js); иначе null. Нужен для уступки проектной копии
 * (см. setup): null — «откуда я — не доказано», и копия НЕ уступает (двойные хуки виднее пропавшего протокола).
 */
function путьПлагина() {
  try {
    const у = import.meta.url;
    if (typeof у !== "string" || !/^file:/i.test(у)) return null;
    const п = fileURLToPath(у);
    return existsSync(п) ? п : null;
  } catch {
    return null;
  }
}

/** OpenCode находит проектный плагин и при старте в подпапке того же репозитория. */
function проектныйПлагин(папка) {
  for (let корень = resolve(папка); ; корень = dirname(корень)) {
    const файл = join(корень, ".opencode", "plugins", "huki-claude", "index.js");
    if (existsSync(файл)) return { корень, файл };
    if (existsSync(join(корень, ".git")) || dirname(корень) === корень) return null;
  }
}

/** Паспорт может лежать выше открытой подпапки, но не в другом репозитории или в личном каталоге. */
function естьПаспортПротокола(папка) {
  const дом = homedir();
  for (let каталог = resolve(папка); dirname(каталог) !== каталог; каталог = dirname(каталог)) {
    if (тотЖеФайл(каталог, каталог, дом)) return false;
    if (existsSync(join(каталог, ".protokol", "nastroyki.json"))) return true;
    if (existsSync(join(каталог, ".git"))) return false;
  }
  return false;
}

const видФайла = (б) => (б.вид === "бит" ? "не разбирается как JSON" : б.вид === "форма" ? "цел по JSON, но неверен по форме" : "не читается (ошибка ввода-вывода)");
const списокБитых = (битые) => битые.map((б) => `· ${б.путь} — ${видФайла(б)}: ${б.ошибка}`).join("\n");
const естьНечитаемый = (битые) => битые.some((б) => б.вид === "не читается");
const чтоДелать = (битые) =>
  естьНечитаемый(битые)
    ? "Файл держит другая программа — это не битый синтаксис. Повтори вызов; повторится — доложи владельцу и запиши строку в журнал смены."
    : "Почини файл (синтаксис JSON и форма полей), доложи владельцу и запиши строку в журнал смены.";
/** Модели — при каждом запросе, пока файл неисправен. */
const текстОБитых = (битые) =>
  `🔴 ФАЙЛ НАСТРОЕК CLAUDE CODE ${естьНечитаемый(битые) ? "НЕ ЧИТАЕТСЯ" : "БИТ"} — хуки из него не исполняются, протокол в этом окне неполон:\n${списокБитых(битые)}\n` +
  `Судить инструменты нечем: кроме чтения и правки самих этих файлов вызовы закрыты. ${чтоДелать(битые)}`;
/** Причиной запрета — в форме, которую читают и модель, и приборы (отказанная попытка — не правка). */
const запретОФайле = (битые) =>
  `файл настроек Claude Code ${естьНечитаемый(битые) ? "не читается" : "бит"}.\n${списокБитых(битые)}\n` +
  `Хуки из него не исполняются, судить вызов нечем. Правки закрыты, пока файл не починят; разрешены чтение и правка самих этих файлов. ${чтоДелать(битые)}`;

/**
 * Матчер — как у Claude Code (справка hooks, «Matcher patterns»): пусто или «*» — всё; только буквы, цифры, _ - пробел , |
 * — точный список имён через | или ,; иначе — регулярное выражение JavaScript БЕЗ привязки к краям (RegExp.test).
 */
function совпал(matcher, значение) {
  if (matcher === undefined || matcher === null || matcher === "" || matcher === "*") return true;
  const м = String(matcher);
  const з = String(значение ?? "");
  if (/^[\p{L}\p{N}_\- ,|]+$/u.test(м)) return м.split(/[|,]/).map((с) => с.trim()).filter(Boolean).includes(з);
  try {
    return new RegExp(м).test(з);
  } catch {
    return м === з;
  }
}

/** Срок по умолчанию — как у Claude Code: 600 с, на UserPromptSubmit 30 с. */
const срокПоУмолчанию = (событие) => (событие === "UserPromptSubmit" ? 30 : СРОК_ПО_УМОЛЧАНИЮ);

/** Блок «env» трёх файлов настроек Claude (личный < проекта < местный): Claude даёт эти переменные хукам. */
function средаНастроек(папка) {
  const итог = {};
  for (const путь of источники(папка)) {
    const j = читатьJSON(путь);
    if (j?.env && typeof j.env === "object") for (const [к, з] of Object.entries(j.env)) if (typeof з === "string") итог[к] = з;
  }
  return итог;
}

/** ${VAR} и ${VAR:-запас} — как Claude Code раскрывает .mcp.json; нет переменной и запаса — текст остаётся как написан. */
const раскрыть = (т, среда) =>
  String(т ?? "").replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, имя, запас) => среда[имя] ?? process.env[имя] ?? запас ?? `\${${имя}}`);

/**
 * Серверы MCP так, как их видит Claude Code в этой папке (справка https://code.claude.com/docs/en/mcp, области
 * local > project > user — одинаковое имя целиком берётся из старшей области):
 *   · user    — ~/.claude.json, mcpServers;
 *   · project — <папка>/.mcp.json;
 *   · local   — ~/.claude.json, projects[<папка>].mcpServers.
 * OpenCode конфигурацию Claude не читает (справка opencode.ai/docs/mcp-servers: только mcp.servers) — без этого блока
 * в OpenCode нет ни Context7, ни Playwright (замер 24.11 по журналу сервера: за всю жизнь сервера MCP подключались
 * только из этого плагина). Явно отключённые не подключаются: disabledMcpjsonServers (проектные), disabledMcpServers
 * (личные и местные). Одобрение проектных — как у Claude Code (справка mcp, «Project server approvals and workspace
 * trust»): сервер из .mcp.json он подключает только после согласия человека («⏸ Pending approval»); согласие лежит в записи
 * папки ~/.claude.json или в файлах настроек (enabledMcpjsonServers — список имён, enableAllProjectMcpServers — всё сразу).
 * Список есть, а имени в нём нет — не подключаем: чужой репозиторий может принести .mcp.json с командой (находка слепого
 * ревизора 25.11). Списков одобрения нет вовсе — берём все проектные, кроме отключённых.
 * Возвращает Map: имя → { с, область }.
 */
function серверыClaude(папка, отчёт = {}) {
  const cj = читатьJSON(join(homedir(), ".claude.json")) ?? {};
  const норм = (п) => String(п).replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
  const записьПапки = Object.entries(cj.projects ?? {}).find(([к]) => норм(к) === норм(папка))?.[1] ?? {};
  const выключеныПроекта = new Set(Array.isArray(записьПапки.disabledMcpjsonServers) ? записьПапки.disabledMcpjsonServers : []);
  const выключены = new Set(Array.isArray(записьПапки.disabledMcpServers) ? записьПапки.disabledMcpServers : []);
  const файлыНастроек = источники(папка).map(читатьJSON);
  for (const j of файлыНастроек) for (const и of j?.disabledMcpjsonServers ?? []) выключеныПроекта.add(и);
  // Одобрение проектных (.mcp.json) — как у Claude Code (справка mcp, «Project server approvals and workspace trust»): список
  // enabledMcpjsonServers есть, а имени в нём нет — не подключаем; enableAllProjectMcpServers — всё сразу. Список лежит в записи
  // папки ~/.claude.json или в файлах настроек; ни того, ни другого нет — берём все проектные, кроме отключённых.
  const спискиОдобрённых = [записьПапки, ...файлыНастроек].filter((з) => Array.isArray(з?.enabledMcpjsonServers));
  // Явное согласие для OpenCode — файлом в папке линии (.opencode/mcp-odobreno.json, {"odobreno": ["имя"]}): Claude Code
  // для этого спрашивает в окне, а в OpenCode спрашивать некому; файлы Claude не трогаем (Р-300).
  const явноOpenCode = читатьJSON(join(папка, ".opencode", "mcp-odobreno.json"))?.odobreno;
  const одобренныеИмена = new Set([
    ...спискиОдобрённых.flatMap((з) => з.enabledMcpjsonServers.map(String)),
    ...(Array.isArray(явноOpenCode) ? явноOpenCode.map(String) : []),
  ]);
  const всеОдобрены = [записьПапки, ...файлыНастроек].some((з) => з?.enableAllProjectMcpServers === true);
  // Списка одобрения нет вовсе — тоже ничего не подключаем: у Claude Code такая папка «⏸ Pending approval» (он спрашивает
  // человека), в OpenCode спрашивать некому; согласие для OpenCode — только файлом .opencode/mcp-odobreno.json. Прежде без
  // списка брались все проектные серверы: чужой репозиторий с .mcp.json запускал бы свою команду молча (оба ревизора 26.11).
  const неодобрен = (имя) => !всеОдобрены && !одобренныеИмена.has(имя);
  отчёт.неодобренные = [];
  const итог = new Map();
  for (const [имя, с] of Object.entries(cj.mcpServers ?? {})) if (!выключены.has(имя)) итог.set(имя, { с, область: "user" });
  for (const [имя, с] of Object.entries(читатьJSON(join(папка, ".mcp.json"))?.mcpServers ?? {})) {
    if (неодобрен(имя)) отчёт.неодобренные.push(имя);
    if (выключеныПроекта.has(имя) || неодобрен(имя)) continue;
    итог.set(имя, { с, область: "project" });
  }
  for (const [имя, с] of Object.entries(записьПапки.mcpServers ?? {})) if (!выключены.has(имя)) итог.set(имя, { с, область: "local" });
  return итог;
}

/**
 * Сервер Claude → настройка OpenCode (справка opencode.ai/docs/mcp-servers): stdio → local, http/sse → remote.
 * codemode:false — инструменты прямые, их видят матчеры Claude («mcp__<сервер>__…»); срок запуска — MCP_TIMEOUT
 * из настроек Claude в миллисекундах (холодный npx дольше 30 секунд OpenCode по умолчанию). Непонятная запись — null:
 * одна битая запись не должна ронять весь плагин (OpenCode выключает плагин при сбое transform — вместе с хуками).
 */
function серверOpenCode(папка, с, среда) {
  if (!с || typeof с !== "object") return null;
  const значения = (о) =>
    Object.fromEntries(
      Object.entries(о ?? {})
        .filter(([, з]) => typeof з === "string")
        .map(([к, з]) => [к, раскрыть(з, среда)]),
    );
  const срокСтарта = Number(среда.MCP_TIMEOUT);
  const срок = срокСтарта > 0 ? { timeout: { startup: срокСтарта } } : {};
  const тип = String(с.type ?? (с.url ? "http" : "stdio")).toLowerCase();
  if (тип !== "stdio") {
    const адрес = раскрыть(с.url, среда);
    if (!/^https?:\/\//i.test(адрес)) return null;
    const заголовки = значения(с.headers);
    // OAuth выключаем только там, где вход и так идёт ключом в заголовке (справка: «only when the server exclusively uses an API key»)
    const ключ = Object.keys(заголовки).some((з) => /authorization|token|api[-_]?key/i.test(з));
    return { type: "remote", url: адрес, headers: заголовки, ...(ключ ? { oauth: false } : {}), codemode: false, ...срок };
  }
  if (typeof с.command !== "string" || !с.command) return null;
  let команда = [раскрыть(с.command, среда), ...(Array.isArray(с.args) ? с.args : []).filter((а) => typeof а === "string").map((а) => раскрыть(а, среда))];
  // npx на Windows — сценарий .cmd, без оболочки не запускается: зовём сам npx-cli.js настоящим node
  const npx = NODE_DIR ? join(NODE_DIR, "node_modules", "npm", "bin", "npx-cli.js") : null;
  if (ВИНДА && npx && /^npx(\.cmd)?$/i.test(команда[0]) && existsSync(npx)) команда = [join(NODE_DIR, "node.exe"), npx, ...команда.slice(1)];
  return {
    type: "local",
    command: команда,
    // Как у Claude Code: серверу — CLAUDE_PROJECT_DIR и его переменные (справка mcp, Option 3), CLAUDECODE (справка env-vars —
    // stdio-серверам тоже), наружу Node идёт через прокси (Р-293).
    environment: { CLAUDE_PROJECT_DIR: папка, CLAUDECODE: "1", NODE_USE_ENV_PROXY: "1", ...значения(с.env) },
    codemode: false,
    ...срок,
  };
}

/** Команды события, подходящие к значению (инструмент, source, trigger). Одинаковые команды — один раз, как у Claude. */
function хукиСобытия(папка, событие, значение) {
  const видел = new Set();
  const итог = [];
  for (const путь of источникиХуков(папка)) {
    const группы = читатьJSON(путь)?.hooks?.[событие];
    // Форма файла судится отдельно (состояниефайла: «цел по JSON, но неверен по форме»); здесь достаточно не упасть —
    // прежнее «for (const г of группы)» на объекте вместо списка роняло setup, и OpenCode выключал плагин молча
    // (находка опровергателя 26.11).
    if (!Array.isArray(группы)) continue;
    for (const г of группы) {
      if (!г || typeof г !== "object") continue;
      if (значение !== undefined && !совпал(г.matcher, значение)) continue;
      for (const х of Array.isArray(г.hooks) ? г.hooks : []) {
        if (!х || typeof х !== "object" || х.type !== "command" || typeof х.command !== "string") continue;
        // Формы Claude Code (справка hooks, «Exec form and shell form»): с args команда — исполняемый файл, ему — аргументы
        // и без оболочки; «shell: powershell» — через powershell.exe. Одинаковый обработчик из двух файлов — один раз.
        // Плагин Claude (03.12, D281): заполнитель ${CLAUDE_PLUGIN_ROOT} — установочная папка плагина (справка plugins-reference).
        // Exec-форма (с args) идёт без оболочки — заполнитель в команде и аргументах подставляем мы, прямыми косыми. Форма через
        // оболочку (bash -c) текстом не трогаем: bash раскроет ${CLAUDE_PLUGIN_ROOT} из среды сам, как у Claude Code, — подстановка
        // в текст внутри кавычек ломала бы путь с «$» или обратной кавычкой (опровергатель 03.12, M7).
        const корень = кореньПлагина(папка, путь);
        const вТексте = (т) => (корень ? String(т).replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, корень.replace(/\\/g, "/")) : String(т));
        const команда = Array.isArray(х.args) ? вТексте(х.command) : х.command;
        const аргументы = Array.isArray(х.args) ? х.args.map((а) => вТексте(а)) : null;
        const ключ = JSON.stringify([команда, аргументы, х.shell, корень ?? null]);
        if (видел.has(ключ)) continue;
        видел.add(ключ);
        итог.push({
          команда,
          аргументы,
          оболочка: х.shell === "powershell" ? "powershell" : null,
          срок: Number(х.timeout) > 0 ? Number(х.timeout) : срокПоУмолчанию(событие),
          приСбое: х.onFailure === "block" ? "block" : "continue",
          ...(корень ? { pluginRoot: корень } : {}),
        });
      }
    }
  }
  return итог;
}

/** Убить процесс хука со всем деревом: по сроку обязан уйти и прибор под bash, иначе он пишет после своего срока. */
function убитьДерево(р) {
  try {
    if (ВИНДА && TASKKILL && existsSync(TASKKILL)) {
      spawn(TASKKILL, ["/PID", String(р.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      return;
    }
    try {
      process.kill(-р.pid, "SIGKILL"); // группа процессов (если запускалась своя группа)
    } catch {}
    р.kill("SIGKILL");
  } catch {}
}

// ── Запуск команды хука: bash -c, JSON на stdin ─────────────────────────────────────────────────────────────
/**
 * Как Claude Code запускает команду хука (справка hooks, «Exec form and shell form»): с args — исполняемый файл напрямую
 * с аргументами и без оболочки (заполнитель ${CLAUDE_PROJECT_DIR} подставляется), иначе — через оболочку: bash -c, а на
 * Windows с «shell: powershell» — через powershell.exe. Поля if и async не поддерживаются — названо в журнале setup.
 */
function запуститьПроцесс(хук, баш, среда, папка) {
  const опции = { cwd: папка, windowsHide: true, detached: !ВИНДА, stdio: ["pipe", "pipe", "pipe"], env: среда };
  if (хук.аргументы) {
    const подставить = (т) => String(т).replace(/\$\{CLAUDE_PROJECT_DIR\}/g, папка);
    return spawn(подставить(хук.команда), хук.аргументы.map(подставить), опции);
  }
  if (хук.оболочка === "powershell" && ВИНДА) {
    // Полное имя: у сервера OpenCode в PATH нет System32 (вместо него буквальное «%PATH%») — по имени не найдётся
    const полный = process.env.SystemRoot && join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    return spawn(полный && existsSync(полный) ? полный : "powershell.exe", ["-NoProfile", "-Command", хук.команда], опции);
  }
  return spawn(баш, ["-c", хук.команда], опции);
}


function запуститьХук(папка, хук, вход, допСреда = {}) {
  return new Promise((готово) => {
    const начало = Date.now();
    let вывод = "";
    let ошибки = "";
    let конец = false;
    let таймер;
    const закончить = (д) => {
      if (конец) return;
      конец = true;
      clearTimeout(таймер);
      готово({ ...д, мс: Date.now() - начало, stdout: вывод, stderr: ошибки });
    };
    // Ключ пути — тот, что уже есть в окружении (в Windows «Path»): второй ключ «PATH» рядом с ним давал два значения.
    // Node — вперёд пути, только если такая папка есть (на Linux её нет), разделитель — системный.
    const ключПути = Object.keys(process.env).find((к) => к.toUpperCase() === "PATH") ?? "PATH";
    const путьСейчас = process.env[ключПути] ?? "";
    const настройки = средаНастроек(папка);
    const баш = найтиБаш(настройки);
    const sshОболочка = оболочкаSsh(баш);
    const среда = {
      ...process.env,
      ...настройки,
      [ключПути]: NODE_DIR ? NODE_DIR + delimiter + путьСейчас : путьСейчас,
      CLAUDE_PROJECT_DIR: папка,
      // Как у Claude Code (справка env-vars): процессам хуков — номер окна, CLAUDECODE и CLAUDE_CODE_CHILD_SESSION.
      ...(вход?.session_id ? { CLAUDE_CODE_SESSION_ID: String(вход.session_id) } : {}),
      CLAUDECODE: "1",
      CLAUDE_CODE_CHILD_SESSION: "1",
      NODE_USE_ENV_PROXY: "1",
      ...(sshОболочка ? { SHELL: sshОболочка } : {}),
      // Хук плагина Claude получает установочную папку плагина, как у Claude Code (справка plugins-reference, CLAUDE_PLUGIN_ROOT)
      ...(хук.pluginRoot ? { CLAUDE_PLUGIN_ROOT: хук.pluginRoot } : {}),
      ...допСреда,
    };
    let р;
    try {
      р = запуститьПроцесс(хук, баш, среда, папка);
    } catch (е) {
      готово({ код: null, ошибка: String(е?.code ?? е?.name), мс: 0, stdout: "", stderr: "" });
      return;
    }
    таймер = setTimeout(() => {
      убитьДерево(р);
      закончить({ код: null, таймаут: true });
    }, хук.срок * 1000);
    р.stdout.setEncoding("utf8");
    р.stderr.setEncoding("utf8");
    р.stdout.on("data", (д) => {
      if (вывод.length < 4_000_000) вывод += д;
    });
    р.stderr.on("data", (д) => {
      if (ошибки.length < 1_000_000) ошибки += д;
    });
    р.on("error", (е) => закончить({ код: null, ошибка: String(е?.code ?? е?.name) }));
    р.on("close", (код) => закончить({ код }));
    р.stdin.on("error", () => {});
    р.stdin.end(JSON.stringify(вход));
  });
}

function разобратьJSON(текст) {
  const т = String(текст ?? "").trim();
  if (!т.startsWith("{")) return null;
  try {
    return JSON.parse(т);
  } catch {
    return null;
  }
}

/** Текст ответа хука для модели: plain stdout либо additionalContext (SessionStart, UserPromptSubmit). */
function контекстОтвета(р) {
  if (р.код !== 0) return "";
  const j = разобратьJSON(р.stdout);
  if (j) {
    const д = j.hookSpecificOutput?.additionalContext;
    return typeof д === "string" ? д : "";
  }
  return р.stdout.trim();
}

const обрезать = (т) => (т.length > ПОТОЛОК_ТЕКСТА ? т.slice(0, ПОТОЛОК_ТЕКСТА) + "\n…[обрезано исполнителем хуков: потолок 10 000 знаков, как у Claude Code]" : т);

// ── Имена и ввод инструментов: OpenCode → Claude Code ─────────────────────────────────────────────────────
/**
 * 🔴 ИМЯ ИНСТРУМЕНТА ОБОЛОЧКИ — ПО ФАКТУ, А НЕ ПО ПЛАТФОРМЕ (26.11.2026). У Claude Code на Windows инструмент зовётся PowerShell,
 * на Linux и macOS — Bash. OpenCode же выбирает оболочку сам при старте сервера, и она непостоянна: переменная SHELL окружения
 * сервера, затем pwsh и powershell в PATH, затем Git Bash рядом с найденным git, затем COMSPEC (код установленного OpenCode 2.3.2:
 * функция выбора оболочки и построение аргументов «-NoLogo -NoProfile -NonInteractive -Command» против «-c»). 26.11 после
 * перезапуска сервера команды пошли через Git Bash, а хуки по-прежнему получали имя «PowerShell» — замок протокола судит ЯЗЫК
 * команды по этому имени (zamok-protokola.mjs: «if (tool_name === "Bash")»): обходы прокси в синтаксисе bash остались бы не
 * судимыми, а честный curl из bash запрещался бы как «PowerShell без -Proxy». Здесь — та же цепочка, что у OpenCode.
 */
const КЛЮЧ_ПУТИ = Object.keys(process.env).find((к) => к.toUpperCase() === "PATH") ?? "PATH";
const файлВПути = (имя) => {
  for (const папка of String(process.env[КЛЮЧ_ПУТИ] ?? "").split(delimiter)) {
    for (const расширение of ["", ".exe", ".cmd", ".bat"]) {
      try {
        const кандидат = join(папка || ".", имя + расширение);
        if (statSync(кандидат).isFile()) return кандидат;
      } catch {}
    }
  }
  return null;
};
/** Оболочка, в которой OpenCode исполняет команды этого сервера, — тем же выбором, что у него; null — не найдена. */
function оболочкаOpenCode() {
  if (!ВИНДА) return process.env.SHELL || "/bin/bash";
  const git = файлВПути("git");
  return [
    process.env.SHELL,
    файлВПути("pwsh"),
    файлВПути("powershell"),
    git && join(git, "..", "..", "bin", "bash.exe"),
    git && join(git, "..", "bash.exe"),
    process.env.ComSpec || process.env.COMSPEC || "cmd.exe",
  ].find((п) => {
    try {
      return Boolean(п) && statSync(п).isFile();
    } catch {
      return false;
    }
  });
}
const ОБОЛОЧКА_ФАКТОМ = оболочкаOpenCode();
const ИНСТРУМЕНТ_ОБОЛОЧКИ = ОБОЛОЧКА_ФАКТОМ && /(?:^|[\\/])(?:pwsh|powershell)(?:\.exe)?$/i.test(ОБОЛОЧКА_ФАКТОМ) ? "PowerShell" : "Bash";
const ИМЕНА = {
  shell: ИНСТРУМЕНТ_ОБОЛОЧКИ,
  read: "Read",
  edit: "Edit",
  write: "Write",
  grep: "Grep",
  glob: "Glob",
  webfetch: "WebFetch",
  websearch: "WebSearch",
  subagent: "Agent",
  skill: "Skill",
  question: "AskUserQuestion",
  // Заплатка правит файлы не хуже Edit: у моделей GPT в OpenCode файлы правит она (вход — текст заплатки, не путь).
  patch: "Edit",
  apply_patch: "Edit",
};

function серверыMCP(папка) {
  const имена = new Set(серверыClaude(папка).keys()); // серверыClaude возвращает Map: Object.keys от Map дал бы пусто (замер 24.11)
  for (const п of [join(папка, "opencode.json"), join(папка, "opencode.jsonc"), join(homedir(), ".config", "opencode", "opencode.json")]) {
    for (const к of Object.keys(читатьJSON(п)?.mcp?.servers ?? читатьJSON(п)?.mcp ?? {})) имена.add(к); // V2: mcp.servers; старое — mcp
  }
  return [...имена].sort((а, б) => б.length - а.length);
}

function имяClaude(папка, инструмент) {
  const и = String(инструмент ?? "").replace(/\./g, "_");
  if (ИМЕНА[и]) return ИМЕНА[и];
  for (const с of серверыMCP(папка)) {
    if (и.startsWith(с + "_")) return `mcp__${с}__${и.slice(с.length + 1)}`;
  }
  return и; // неизвестный — под своим именем: матчеры Claude его не узнают, как и задумано
}

const инструментЗаплатки = инструмент => инструмент === "patch" || инструмент === "apply_patch";

/** Структурные заголовки идут с начала строки, назначения — сразу после Update. */
function файлыЗаплатки(папка, текст) {
  const строки = String(текст ?? "").trim().split(/\r?\n/);
  if (строки[0] !== "*** Begin Patch" || строки.at(-1) !== "*** End Patch") return [];
  const файлы = new Map();
  const добавить = сыройПуть => {
    const путь = сыройПуть.trim();
    if (!путь || /[\x00-\x1f]/u.test(путь)) return false;
    const полный = абсПуть(папка, путь);
    const ключ = ВИНДА ? полный.toLowerCase() : полный;
    if (!файлы.has(ключ)) файлы.set(ключ, полный);
    return true;
  };
  let можноПеренести = false;
  for (const строка of строки.slice(1, -1)) {
    const секция = /^\*\*\* (Add|Update|Delete) File: (.*)$/.exec(строка);
    if (секция) {
      if (!добавить(секция[2])) return [];
      можноПеренести = секция[1] === "Update";
      continue;
    }
    const перенос = /^\*\*\* Move to: (.*)$/.exec(строка);
    if (перенос && (!можноПеренести || !добавить(перенос[1]))) return [];
    if (!перенос && строка.startsWith("***") && строка !== "*** End of File") return [];
    можноПеренести = false;
  }
  return [...файлы.values()];
}

/** Путь файла — абсолютный, от папки линии: Claude Code присылает хукам «Absolute path to the file to edit» (справка hooks),
 * а OpenCode отдаёт строку модели как есть. Относительный путь уходил мимо правил Edit(//путь/**) и мимо приборов, которые
 * узнают файл только по абсолютному пути (находки обоих ревизоров 26.11). Префикс длинных путей Windows снимается. */
const абсПуть = (папка, путь) => {
  try {
    let п = String(путь ?? "");
    if (process.platform === "win32") {
      п = п.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\(?=[A-Za-z]:[\\/])/, "");
    }
    return п ? resolve(папка, п) : "";
  } catch {
    return String(путь ?? "");
  }
};

function вводClaude(инструмент, ввод, папка) {
  const в = ввод && typeof ввод === "object" ? ввод : {};
  const путь = абсПуть(папка, в.path ?? в.filePath ?? "");
  switch (инструмент) {
    case "shell": {
      // OpenCode задаёт рабочую папку команды полем workdir, а уводит её в фон полем background. У Claude первое — «cd X &&»
      // в тексте команды (учёт и замок «дверь в чужую копию» читают переход и слова-пути), второе — run_in_background. Без
      // перевода команда с workdir в чужой папке выглядела работой в папке линии (находка опровергателя 25.11).
      const работа = typeof в.workdir === "string" && в.workdir ? в.workdir.replace(/\\/g, "/").replace(/"/g, "").replace(/\/+$/, "") : "";
      const команда = String(в.command ?? "");
      return {
        command: работа && работа.toLowerCase() !== String(папка ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() ? `cd "${работа}" && ${команда}` : команда,
        ...(в.description ? { description: в.description } : {}),
        ...(в.timeout ? { timeout: в.timeout } : {}),
        ...(в.background ? { run_in_background: true } : {}),
      };
    }
    case "read":
      return { file_path: путь, ...(в.offset !== undefined ? { offset: в.offset } : {}), ...(в.limit !== undefined ? { limit: в.limit } : {}) };
    case "edit":
      return { file_path: путь, old_string: String(в.oldString ?? ""), new_string: String(в.newString ?? ""), ...(в.replaceAll ? { replace_all: true } : {}) };
    case "write":
      return { file_path: путь, content: String(в.content ?? "") };
    case "grep":
      return { pattern: String(в.pattern ?? ""), ...(в.path ? { path: абсПуть(папка, String(в.path)) } : {}), ...(в.include ? { glob: в.include } : {}) };
    case "glob":
      return { pattern: String(в.pattern ?? ""), ...(в.path ? { path: абсПуть(папка, String(в.path)) } : {}) };
    case "webfetch":
      return { url: String(в.url ?? ""), prompt: String(в.prompt ?? "") };
    case "websearch":
      return { query: String(в.query ?? "") };
    case "subagent":
      return { description: String(в.description ?? ""), prompt: String(в.prompt ?? ""), subagent_type: String(в.agent ?? "") };
    case "skill":
      return { skill: String(в.id ?? в.skill ?? "") };
    default:
      return в;
  }
}

/** Текст заплатки: у OpenCode — поле patchText (справка opencode.ai/docs/tools: «Its patchText uses *** Add File, *** Update File, and *** Delete File sections»); запасные имена — на случай иной сборки. */
const текстЗаплатки = (в) => String(в?.patchText ?? в?.input ?? в?.patch ?? в?.content ?? в?.data ?? "");

/**
 * 🔴 ДВЕРЬ ДЛЯ РЕМОНТА (26.11.2026). Когда отказывает САМ исполнитель — упал до решения, ни один хук не стартовал, все не
 * сработали, — вызов запрещается. Запретить заодно и правку самого исполнителя значило запереть окно на замок, ключ от которого
 * лежит по ту же сторону двери: откатить сломанную редакцию из этого окна было бы нечем. Открытой остаётся только правка файлов
 * внутри <папка линии>/.opencode/plugins/ — тот же принцип, что «неисправный файл настроек можно читать и чинить». Читать при этом
 * можно всегда: код исполнителя, памятку и журнал иначе из окна не прочесть, и причину отказа не узнать (находка слепого
 * ревизора четвёртого круга 26.11: дверь была только на запись).
 */
function физическийПуть(путь) {
  try {
    lstatSync(путь);
  } catch (ошибка) {
    if (ошибка.code !== "ENOENT" || dirname(путь) === путь) throw ошибка;
    return join(физическийПуть(dirname(путь)), basename(путь));
  }
  return realpathSync(путь);
}

const чинитПлагин = (папка, инструмент, сырой) => {
  if (["read", "grep", "glob"].includes(String(инструмент))) return true;
  const в = сырой && typeof сырой === "object" ? сырой : {};
  const корень = resolve(папка, ".opencode", "plugins") + sep;
  // Общая копия лежит вне папки линии (~/.config/opencode/plugins/huki-claude): откатить её из окна новой папки иначе нечем
  // (опровергатель 03.12, зам. 8) — открыта правка и внутри папки ЭТОГО файла.
  const свойКорень = путьПлагина() ? dirname(путьПлагина()) + sep : null;
  const внутри = (п) => {
    try {
      // Регистр складывается только там, где файловая система его не различает (Windows, обычный диск macOS): на Linux
      // сравнение точное. Прежде складывался лишь путь файла, а корень — нет: на Linux путь с заглавной буквой в имени
      // папки линии не проходил проверку «внутри» — дверь для ремонта закрывалась (27.11: красный сторож на сервере проверок, Linux).
      const полный = абсПуть(папка, п);
      if (!полный) return false;
      const начинаетсяС = (путь, к) => РЕГИСТР_НЕ_ВАЖЕН ? путь.toLowerCase().startsWith(к.toLowerCase()) : путь.startsWith(к);
      const под = (к, физическийКорень) => {
        if (!к || !начинаетсяС(полный, к) || !тотЖеФайл(папка, физическийПуть(resolve(к)), физическийКорень)) return false;
        return начинаетсяС(физическийПуть(полный), физическийКорень + sep);
      };
      if (начинаетсяС(полный, корень)) {
        const ожидаемыйКорень = join(физическийПуть(resolve(папка)), ".opencode", "plugins");
        return под(корень, ожидаемыйКорень);
      }
      return Boolean(свойКорень && под(свойКорень, resolve(свойКорень)));
    } catch {
      return false;
    }
  };
  const файлы = инструментЗаплатки(инструмент) ? файлыЗаплатки(папка, текстЗаплатки(в)) : [String(в.path ?? в.filePath ?? "")];
  return ["edit", "write", "patch", "apply_patch"].includes(String(инструмент)) && файлы.length > 0 && файлы.every(внутри);
};

/**
 * Что хукам судить в этом вызове — как у Claude Code, где каждый инструмент приходит своим именем:
 *   · обычный инструмент — одно имя;
 *   · заплатка (patch / apply_patch) — Edit по каждому файлу заплатки;
 *   · кодовый режим (execute) — сам «execute» и каждое имя инструмента, которое зовёт код: tools.X( · tools.X.Y( ·
 *     tools["X"]( · tools['X']["Y"](. В Claude браузерный клик и инструменты серверов шли своими именами и судились матчерами,
 *     а здесь они спрятаны в код. Аргументы вызовов — выражения JavaScript, хукам отдаётся сам код.
 *     Предел: синоним (const c = tools.X; c() и Reflect.get) внутреннее имя теряет — записан в README.
 * Текст не режем: замок протокола судит команды в тексте, хвост за потолком был бы для него невидим (находка слепого ревизора 25.11).
 */
function вариантыВызова(папка, инструмент, ввод, послеВызова = false) {
  const в = ввод && typeof ввод === "object" ? ввод : {};
  if (инструментЗаплатки(инструмент)) {
    const текст = текстЗаплатки(в);
    return файлыЗаплатки(папка, текст).map(file_path => ({ имя: "Edit", ввод: { file_path, patch: текст } }));
  }
  if (инструмент === "execute") {
    const код = String(в.code ?? "");
    // Инструменты, вызванные из кода (tools.X(…)), OpenCode судит ИХ СОБСТВЕННЫМИ событиями — до и после вызова, с настоящим
    // вводом (замер 25.11 по журналу плагина: «browser_tabs_list», затем «execute»; справка tools: «Nested built-in and MCP tools
    // still enforce their own permissions»). Судить их ещё раз по имени в коде — значило гонять хуки дважды и двоить учёт.
    // По коду судятся только те, кого OpenCode разрешения не спрашивает (справка tools: «do not request a built-in permission
    // action», «browser operations do not issue individual permission prompts»): создание копии (worktree) и перенос окна в
    // другую папку — правилами линий запрещены (Р-158) — и браузер, и тот только ДО вызова: после вызова браузер приходит своим событием.
    // Обращение к члену — во всех записях JavaScript: точка (tools.opencode), необязательная цепочка (tools?.opencode), запись в
    // скобках (tools["opencode"]) и цепочка перед скобками (tools?.opencode?.["x"] — знак вопроса, точка, скобка); любое продолжение
    // (.call(…), обращение без скобки вызова) — то же обращение. Прежняя регулярка требовала точку и скобку вызова, и записи
    // проходили мимо Р-158 (находки опровергателя 26.11).
    const член = "(?:\\??\\.\\s*(?:([A-Za-z0-9_$]+)|\\[\\s*[\"']([A-Za-z0-9_$]+)[\"']\\s*\\])|\\[\\s*[\"']([A-Za-z0-9_$]+)[\"']\\s*\\])";
    const пары = [...код.matchAll(new RegExp("\\btools\\s*" + член + "\\s*" + член, "g"))].map((м) => [м[1] ?? м[2] ?? м[3], м[4] ?? м[5] ?? м[6]]);
    const опасные = [
      ...new Set(
        пары
          .filter(([пространство, имя]) => (пространство === "opencode" && /^(worktree_create|session_move)$/.test(имя)) || (пространство === "browser" && !послеВызова))
          .map(([пространство, имя]) => пространство + "_" + имя),
      ),
    ];
    return [{ имя: "execute", ввод: { code: код } }, ...опасные.map((и) => ({ имя: и, ввод: { кодовый_режим: true, tool: и, code: код } }))];
  }
  return [{ имя: имяClaude(папка, инструмент), ввод: вводClaude(инструмент, в, папка) }];
}

function текстИз(x) {
  if (x === null || x === undefined) return "";
  if (typeof x === "string") return x;
  if (Array.isArray(x)) return x.map(текстИз).filter(Boolean).join("\n");
  if (typeof x === "object") {
    if (typeof x.text === "string") return x.text;
    if (x.content !== undefined) return текстИз(x.content);
    if (typeof x.output === "string") return x.output;
    if (typeof x.message === "string") return x.message;
  }
  return "";
}

function ответClaude(инструмент, ввод, результат, папка, событие) {
  const текст = текстИз(результат);
  const путь = абсПуть(папка, ввод?.path ?? ввод?.filePath ?? "");
  if (инструмент === "shell") {
    // Длинный вывод OpenCode сохраняет в файл и пишет «full output saved to <путь>»; у Claude это поле persistedOutputPath —
    // по нему писарь учёта дочитывает вывод целиком (вход в смену судится по нему).
    // Только СОБСТВЕННОЕ уведомление OpenCode — строка с начала: «[showing lines …; full output saved to: <путь>]». Прежде
    // хватало любую строку с этими словами внутри вывода команды (находка опровергателя 26.11: один раз из десяти — чужой путь).
    const сохр = /^\[showing lines \d+-\d+ of \d+[^\]\n]*; full output saved to: ([^\]\n]+)\]\s*$/im.exec(текст);
    // A completed tool event can contain a failed or still running command.
    // Forward only the outcome. Session IDs in the envelope identify the chat.
    const outcome = {};
    for (const part of [событие, событие?.metadata, результат, результат?.metadata]) {
      if (!part || typeof part !== "object") continue;
      const unfinished = part !== событие && (part.session_id != null || part.sessionId != null);
      const terminated = part.signal || part.signalCode || part.signal_code || part.aborted || part.killed ||
        ["exit", "exitCode", "exit_code"].some(key => part[key] === null);
      const failed = unfinished || terminated || part.error || part.is_error || part.isError ||
        part.interrupted || part.cancelled || part.canceled || part.timed_out || part.timedOut ||
        part.pending || part.running || part.success === false || part.ok === false ||
        [part.status, part.state].some(x => x != null && !["completed","success","succeeded","exited",0].includes(x));
      if (failed) outcome.isError = true;
      for (const n of [part.exit, part.exit_code, part.exitCode, part.code]) {
        if (n == null) continue;
        if (n !== 0) outcome.isError = true;
        if (Number.isSafeInteger(n) && !outcome.exit_code) outcome.exit_code = n;
      }
    }
    return { stdout: текст, stderr: "", interrupted: false, isImage: false, ...outcome, ...(сохр ? { persistedOutputPath: сохр[1].trim() } : {}) };
  }
  if (инструментЗаплатки(инструмент)) {
    const filePaths = файлыЗаплатки(папка, текстЗаплатки(ввод));
    return { filePath: filePaths[0] ?? "", filePaths, content: текст };
  }
  // Кодовый режим — как tool_response инструмента REPL у Claude Code (справка code-mode, «Read code output in the hook»)
  if (инструмент === "execute") return { code: String(ввод?.code ?? ""), result: текст, stdout: "", stderr: "" };
  if (инструмент === "edit" || инструмент === "write") return { filePath: путь, content: текст };
  if (инструмент === "read") return { type: "text", file: { filePath: путь, content: текст } };
  // Ответ человека в вопроснике — его слово: приборы читают toolUseResult.answers (lib/mir-do-raboty.mjs).
  if (инструмент === "question") return результат && typeof результат === "object" && "answers" in результат ? { ...результат } : { answers: результат };
  return текст;
}

// ── Стенограмма в формате Claude Code ─────────────────────────────────────────────────────────────────────
const isoВремя = (мс) => new Date(Number(мс) || Date.now()).toISOString();

/** id фоновой задачи в форме Claude (6–12 знаков, цифры и латиница в нижнем регистре): из «shell ID: sh_…» или <shell id="sh_…"> OpenCode. */
const idФона = (сырой) => {
  const короткий = String(сырой ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
  return /^[a-z0-9]{6,12}$/.test(короткий) ? короткий : "";
};
/**
 * Текст ошибки вызова в форме Claude Code. Отказ хука — «PreToolUse:… hook error» (его узнают huk.py и учёт: отказанная
 * попытка правкой не была). Отказ человека — формулировкой Claude, и его слово после «The user said:» — его ищет
 * lib/mir-do-raboty.mjs, а в OpenCode доходит голый текст пояснения (находка опровергателя 25.11). Голый отказ — не слово.
 */
function текстОшибкиИнструмента(состояние) {
  const ошибка = состояние?.error;
  const т = typeof ошибка === "string" ? ошибка : String(ошибка?.message ?? "") || текстИз(состояние?.content);
  if (typeof ошибка === "object" && ошибка?.type === "permission.rejected" && !/^PreToolUse:/.test(т) && !/^🔴 /.test(т)) {
    const сказал = т && !/^rejected by user$/i.test(т) && !/doesn't want to proceed/i.test(т) ? ` The user said: ${т}` : "";
    return `The user doesn't want to proceed with this tool use. The tool use was rejected (e.g. if it was a file edit, the new_string was NOT written to the disk). NOTE: This was likely NOT an automated rejection.${сказал}`;
  }
  // Текст отказа прибора без приставки хука: редакции до 25.11 09:30 UTC писали его со словом владельца, и живая стенограмма
  // держала такие записи — приборы принимали текст замка за задание владельца (находка опровергателя 26.11).
  return /^PreToolUse:/.test(т) || !/^🔴 /.test(т) ? т : `PreToolUse:hook error: ${т}`;
}

function строкиСообщения(папка, sid, м, доп = {}) {
  const база = { sessionId: sid, cwd: папка, uuid: м.id, _oc: м.id };
  const текст = String(м.text ?? "");
  if (м.type === "user" || м.type === "synthetic") {
    const картинки = (м.files ?? []).filter((ф) => /image/i.test(String(ф?.mime ?? ф?.mediaType ?? ф?.type ?? "")));
    const содержимое = картинки.length ? [{ type: "text", text: текст }, ...картинки.map(() => ({ type: "image" }))] : текст;
    const записи = [
      м.type === "user"
        ? { ...база, type: "user", timestamp: isoВремя(м.time?.created), message: { role: "user", content: содержимое } }
        : { ...база, type: "user", isMeta: true, timestamp: isoВремя(м.time?.created), message: { role: "user", content: текст } },
    ];
    // Конец фоновой задачи — уведомлением в форме Claude (<task-notification>): по нему монтаж снимает задачу из «фоновых»
    // (obshchee.py); в форме OpenCode <shell id="sh_…" state="completed"> её не узнаёт ни один прибор линий.
    const meta=м.metadata;
    const уведомление = м.type!=="synthetic" ? null :
      meta?.source==="shell" && /^sh_[a-zA-Z0-9_-]+$/.test(meta.shellID) && (!meta.jobID || meta.jobID===meta.shellID)
        ? ["",meta.shellID,["completed","exited"].includes(meta.state) && Number.isSafeInteger(meta.exit) && meta.exit!==0 ? "failed" : meta.state]
        : meta==null ? /^<shell id="([^"]+)"[^>]*state="(\w+)"/.exec(текст) : null;
    if (уведомление && idФона(уведомление[1]) && ["completed","failed","error","killed","exited","stopped","cancelled","canceled"].includes(уведомление[2])) {
      const статус = { completed: "completed", failed: "failed", error: "failed", killed: "killed", exited: "exited", stopped: "stopped", cancelled:"stopped", canceled:"stopped" }[уведомление[2]] ?? "exited";
      записи.push({
        ...база,
        uuid: м.id + ":notif",
        type: "user",
        isMeta: true,
        timestamp: isoВремя(м.time?.created),
        message: { role: "user", content: `<task-notification>\n<task-id>${idФона(уведомление[1])}</task-id>\n<status>${статус}</status>\n</task-notification>` },
      });
    }
    return записи;
  }
  if (м.type === "compaction" && м.status === "completed") {
    // Граница сжатия — записью system/compact_boundary, как у Claude: за ней приборы линий не берут ответы ДО сжатия за размер
    // памяти (obshchee.py, «tokeny»); postTokens дописывается после первого ответа за границей.
    return [
      {
        ...база,
        uuid: м.id + ":boundary",
        type: "system",
        subtype: "compact_boundary",
        timestamp: isoВремя(м.time?.created),
        compactMetadata: { trigger: String(доп.повод ?? м.reason ?? "auto"), preTokens: Number(доп.preTokens) || null, postTokens: Number(доп.postTokens) || null },
      },
      { ...база, type: "user", isCompactSummary: true, timestamp: isoВремя(м.time?.created), message: { role: "user", content: String(м.summary ?? "") } },
    ];
  }
  if (м.type !== "assistant") return [];
  const части = [];
  const результаты = [];
  for (const ч of м.content ?? []) {
    if (ч?.type === "text" && ч.text) части.push({ type: "text", text: ч.text });
    else if (ч?.type === "tool") {
      const ввод = typeof ч.state?.input === "object" ? ч.state.input : {};
      // Один вызов в стенограмме, с полным набором путей и совместимым полем первого файла.
      let input;
      if (инструментЗаплатки(ч.name)) {
        const patch = текстЗаплатки(ввод);
        const file_paths = файлыЗаплатки(папка, patch);
        input = { file_path: file_paths[0] ?? "", file_paths, patch };
      } else {
        input = вводClaude(ч.name, ввод, папка);
      }
      части.push({ type: "tool_use", id: ч.id, name: имяClaude(папка, ч.name), input });
      if (ч.state?.status === "completed" || ч.state?.status === "error") {
        const ошибка = ч.state.status === "error";
        const текстРезультата = текстИз(ч.state.content);
        // Команда, ушедшая в фон, — со строкой Claude «Command running in background with ID: …»: по ней монтаж знает живые фоновые задачи
        const фон = !ошибка && ч.name==="shell" && ч.state.metadata?.status==="running" && ч.state.metadata?.shellID
          ? idФона(ч.state.metadata.shellID)
          : !ошибка && ч.name==="shell" && ввод?.background ? idФона(/shell ID:\s*(\S+?)[)\]\s]/.exec(текстРезультата)?.[1]) : "";
        результаты.push({
          ...база,
          uuid: м.id + ":" + ч.id,
          type: "user",
          timestamp: isoВремя(ч.time?.completed ?? м.time?.completed ?? м.time?.created),
          message: {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: ч.id, content: фон ? `Command running in background with ID: ${фон}.\n\n${текстРезультата}` : ошибка ? текстОшибкиИнструмента(ч.state) : текстРезультата, is_error: ошибка }],
          },
          toolUseResult: ошибка ? текстОшибкиИнструмента(ч.state) : ответClaude(ч.name, ввод, ч.state.content, папка),
        });
      }
    }
  }
  const т = м.tokens;
  const usage = т
    ? { input_tokens: Number(т.input) || 0, output_tokens: Number(т.output) || 0, cache_read_input_tokens: Number(т.cache?.read) || 0, cache_creation_input_tokens: Number(т.cache?.write) || 0 }
    : undefined;
  return [
    { ...база, type: "assistant", timestamp: isoВремя(м.time?.created ?? м.time?.completed), message: { role: "assistant", model: String(м.model?.id ?? м.model ?? ""), content: части, ...(usage ? { usage } : {}) } },
    ...результаты,
  ];
}

/**
 * 🔴 СТЕНОГРАММА — ХРОНОЛОГИЯ (26.11.2026, находки опровергателя). Время записей не идёт назад: OpenCode ставит сообщению
 * ассистента время позже завершения его же инструмента (в живой стенограмме 833 шага назад), а приборы читают стенограмму
 * по порядку и по времени. Граница сжатия несёт размер памяти ДО (последний ответ перед ней) и ПОСЛЕ (первый за ней).
 */
function выровнятьСтенограмму(все) {
  const сумма = (u) => (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  const usage = (з) => (з.type === "assistant" && з.message?.usage ? з.message.usage : null);
  for (const [и, с] of все.entries()) {
    if (с.type !== "system" || с.subtype !== "compact_boundary") continue;
    if (!с.compactMetadata) с.compactMetadata = {};
    if (!с.compactMetadata.postTokens) {
      const u = все.slice(и + 1).map(usage).find(Boolean);
      if (u) с.compactMetadata.postTokens = сумма(u);
    }
    {
      // Размер ДО — по последнему ответу перед границей (та же сумма, что меряет событие сжатия). Прежнее значение из хранилища —
      // только запас, когда ответа перед границей нет: иначе чужое сжатие того же окна оставило бы на границе другой размер
      const u = все.slice(0, и).map(usage).reverse().find(Boolean);
      if (u) с.compactMetadata.preTokens = сумма(u);
    }
  }
  let пред = 0;
  for (const с of все) {
    const t = Date.parse(с.timestamp);
    if (!Number.isFinite(t)) continue;
    const ровно = Math.max(t, пред);
    if (ровно !== t) с.timestamp = new Date(ровно).toISOString();
    пред = ровно;
  }
}


function путьСтенограммы(sid) {
  return join(СТЕНОГРАММЫ, `${String(sid).replace(/[^A-Za-z0-9_-]/g, "")}.jsonl`);
}

/** Хранилище плагина только растёт: держим последние N окон (по времени записи). */
async function подрезать(ключ, n, поле = "когда") {
  const все = (await хранилище.get(ключ)) ?? {};
  const ключи = Object.keys(все);
  if (ключи.length <= n) return;
  const время = (к) => String((typeof все[к] === "object" ? все[к]?.[поле] : все[к]) ?? "");
  ключи.sort((а, б) => время(а).localeCompare(время(б)));
  for (const к of ключи.slice(0, ключи.length - n)) delete все[к];
  await хранилище.set(ключ, все);
}

/**
 * Карты хранилища читаются, правятся и пишутся целиком — по очереди на ключ: два окна, стартующие разом, иначе затирают
 * пометку или текст друг друга (находка слепого ревизора 25.11).
 */
const ОЧЕРЕДИ_КЛЮЧЕЙ = new Map();
const сКлючом = (ключ, дело) => {
  const ход = (ОЧЕРЕДИ_КЛЮЧЕЙ.get(ключ) ?? Promise.resolve()).then(дело, дело);
  ОЧЕРЕДИ_КЛЮЧЕЙ.set(ключ, ход.catch(() => {}));
  return ход;
};

let хранилище; // контекст хранилища плагина (объявлен до подрезать: та зовёт его на верхнем уровне модуля)

// ── Плагин ────────────────────────────────────────────────────────────────────────────────────────────────
/** Общая копия (общее место OpenCode) узнаёт себя по пути ЭТОГО файла. */
const ОБЩАЯ_КОПИЯ = () => {
  const я = путьПлагина();
  return Boolean(я && тотЖеФайл(homedir(), я, join(homedir(), ".config", "opencode", "plugins", "huki-claude", "index.js")));
};
export default {
  // 🔴 У общей копии СВОЙ идентификатор: OpenCode держит один плагин на id (2.4.2: вторая копия — «Duplicate plugin ID», failed).
  // С одним id общая копия отбивала проектную и, уступив, гасила протокол линии (опровергатель 03.12, Б1 — доказано на настоящем загрузчике).
  id: ОБЩАЯ_КОПИЯ() ? "protokol.huki-claude.obshchiy" : "protokol.huki-claude",
  async setup(ctx) {
    const рабочаяПапка = ctx.location.directory;
    // OpenCode 2.4.2 загружает общую копию раньше проектной. Статус active в реестре
    // подтверждает успешный setup проектной копии по её точному пути.
    const я = путьПлагина();
    const проектная = проектныйПлагин(рабочаяПапка);
    const общая = join(homedir(), ".config", "opencode", "plugins", "huki-claude", "index.js");
    const общаяКопия = я && тотЖеФайл(рабочаяПапка, я, общая);
    const папка = проектная && (общаяКопия || (я && тотЖеФайл(рабочаяПапка, я, проектная.файл))) ? проектная.корень : рабочаяПапка;
    const ждёмПроектный = Boolean(общаяКопия && проектная && ctx.plugin?.list);
    let проектАктивен = ждёмПроектный ? null : false;
    let проверкаРеестра;
    const сверитьПроектный = () => {
      if (!ждёмПроектный) return false;
      проверкаРеестра ??= (async () => {
        try {
          const { data } = await ctx.plugin.list();
          // Во время setup OpenCode 2.4.2 возвращает пустой список.
          if (!data.some(п => п.id === "protokol.huki-claude.obshchiy" && п.state?.status === "active")) return проектАктивен;
          const активен = data.some(п => п.id === "protokol.huki-claude" && п.state?.status === "active" &&
            п.source?.type === "local" && typeof п.source.path === "string" &&
            тотЖеФайл(рабочаяПапка, п.source.path, dirname(проектная.файл)));
          if (проектАктивен !== активен) {
            проектАктивен = активен;
            if (активен) лог("уступка", { папка: рабочаяПапка, откудаПлагин: я, проектная: проектная.файл });
            else лог("проектный-плагин-бит", { папка: рабочаяПапка, файл: проектная.файл });
            // Пересчитать трансформации после запуска обеих копий или смены активной.
            void Promise.allSettled([ctx.mcp?.reload?.(), ctx.skill?.reload?.()]);
          }
        } catch { /* Без свежего списка сохраняем последнее доказанное состояние. */ }
        return проектАктивен;
      })().finally(() => { проверкаРеестра = undefined; });
      return проверкаРеестра;
    };
    const хук = (область, имя, действие) => ctx[область].hook(имя, ждёмПроектный
      ? async (событие) => { if (!(await сверитьПроектный())) return действие(событие); }
      : действие);
    const безПаспорта = () => !естьПаспортПротокола(папка) &&
      (общаяКопия || !хукиСобытия(папка, "SessionStart").length);
    const рабочаяТочка = (sid) => JSON.stringify(join(папкаЛичныхТочекOpenCode(папка), basename(путьСтенограммы(sid), ".jsonl"), "zhurnal-smeny.md"));
    хранилище = ctx.storage;
    const события = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PreCompact", "PostCompact", "Stop"];
    const отчётПлагинов = {};
    лог("setup", {
      version: ctx.app?.version,
      папка,
      откудаПлагин: я,
      bash: найтиБаш(средаНастроек(папка)),
      оболочка: ОБОЛОЧКА_ФАКТОМ,
      инструментОболочки: ИНСТРУМЕНТ_ОБОЛОЧКИ,
      предупреждения: [...предупрежденияНастроек(папка), ...предупрежденияПлагинов(папка), ...предупрежденияРеестраПлагинов(папка)],
      хуков: Object.fromEntries(события.map((с) => [с, хукиСобытия(папка, с).length])),
      плагиныClaude: плагиныClaude(папка, отчётПлагинов).map((пл) => пл.имя),
      плагиныВыключены: отчётПлагинов.выключены,
      плагиныПотеряны: отчётПлагинов.потеряны,
      процессНачат: new Date(НАЧАЛО_ПРОЦЕССА).toISOString(),
    });

    // Хвосты убитых записей стенограммы (25.11 остался ses_df70….jsonl.tmp): старше часа — убрать. После строки журнала setup:
    // журнал пишется первой, что бы ни случилось дальше (находка слепого ревизора 26.11)
    try {
      for (const и of readdirSync(СТЕНОГРАММЫ)) {
        const п = join(СТЕНОГРАММЫ, и);
        if (и.endsWith(".tmp") && Date.now() - statSync(п).mtimeMs > 3_600_000) unlinkSync(п);
      }
    } catch {}
    // Серверы MCP Claude Code — в OpenCode (как загрузчик .mcp.json у oh-my-opencode). Сервер, который OpenCode уже знает
    // под этим именем, не трогаем. Ключи доступа уходят только в память OpenCode; в журнал — только имена и области.
    if (ctx.mcp?.transform) {
      try {
        // Переданную функцию OpenCode зовёт тогда, когда перечитывает реестр серверов, — не в момент регистрации: журнал
        // сразу после transform показывал «взяты: []» тринадцать раз подряд, а серверы подключались (замер опровергателя 25.11).
        // Поэтому журнал — внутри самой функции, а применить просим сразу: конфигурация могла измениться.
        await ctx.mcp.transform((editor) => {
          if (проектАктивен !== false) return;
          try {
            const среда = { ...process.env, ...средаНастроек(папка) };
            const взяты = [];
            const ужеБыли = [];
            const непонятны = [];
            const требуютНастройкиПроекта = [];
            const отчётMcp = {};
            for (const [имя, { с, область }] of серверыClaude(папка, отчётMcp)) {
              if (editor.get(имя)) {
                ужеБыли.push(имя);
                continue;
              }
              // Premiere видит рабочие проекты владельца. Доступ объявляет сама линия.
              if (область === "user" && имя === "premiere-pro") {
                требуютНастройкиПроекта.push(имя);
                continue;
              }
              const настройка = серверOpenCode(папка, с, среда);
              if (!настройка) {
                непонятны.push(имя);
                continue;
              }
              editor.set(имя, настройка);
              взяты.push(область + ":" + имя);
            }
            лог("mcp", { папка, взяты, ужеБыли, непонятны, требуютНастройкиПроекта, неодобренные: отчётMcp.неодобренные });
          } catch (х) {
            лог("mcp-функция-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
          }
        });
        if (ctx.mcp.reload) await ctx.mcp.reload();
      } catch (х) {
        лог("mcp-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
      }
    }
    // Скилы включённых плагинов Claude Code — в OpenCode (03.12.2026, D286; слово владельца 27.11: «а скилы конечно...вы без них
    // что ли сейчас с сонентисом?»). Плагин ставится в Claude Code ради скилов не меньше, чем ради хуков, а OpenCode папку
    // плагина не видит (справка skills, «Discovery»: только свои папки и массив skills в настройке). Здесь тот же приём, каким
    // OpenCode регистрирует скилы из настройки, — ctx.skill.transform + reload (справка build/plugins/server). Скил с занятым
    // идентификатором не добавляется: у проектного или личного скила с тем же именем старшинство — как в OpenCode, где поздний
    // источник перекрывает ранний. Не поддерживается этой версией OpenCode — в журнал, хуки это не задевает.
    if (!ctx.skill?.transform) лог("скилы", { добавлены: [], причина: "у этой версии OpenCode нет ctx.skill.transform — скилы плагинов Claude окну не показываются" });
    else {
      const добавлены = [];
      const заняты = [];
      const пропущены = [];
      const ошибки = [];
      try {
        const все = скилыПлагинов(папка);
        await ctx.skill.transform((editor) => {
          if (проектАктивен !== false) return;
          for (const с of все) {
            // 🔴 Схема OpenCode строга: описание — непустая строка. Скил без описания НЕ добавляем: ошибка внутри transform
            // отключает плагин ЦЕЛИКОМ — вместе со всеми хуками линии (опровергатель 03.12, Б2: «Plugin disabled after
            // skill.transform failed»; журнал при этом писал «добавлены»). Каждый add — в своём try/catch ВНУТРИ функции transform.
            if (typeof с.description !== "string" || !с.description.trim()) {
              пропущены.push(с.id);
              continue;
            }
            try {
              if (editor.get(с.id)) {
                заняты.push(с.id);
                continue;
              }
              editor.add({ id: с.id, name: с.name, description: с.description, path: с.path, content: с.content });
              добавлены.push(с.id);
            } catch (х) {
              ошибки.push(`${с.id}: ${String(х?.message ?? х).slice(0, 160)}`);
            }
          }
          // Журнал — ВНУТРИ функции: OpenCode зовёт её, когда перечитывает скилы, а не в момент регистрации transform
          // (замер 03.12 07:33 на живом сервере: строка сразу после transform была пустой, а скилы в окно пришли)
          лог("скилы", { добавлены, заняты, пропущены, ошибки });
        });
        if (ctx.skill.reload) await ctx.skill.reload();
      } catch (х) {
        лог("скилы-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
      }
    }

    // Хуки вешаются всегда, даже если в файлах настроек сейчас пусто: файлы перечитываются на каждом событии, а ранний
    // выход оставлял бы папку без протокола до перезагрузки (находка слепого ревизора 23.11).

    const РЕШЕНИЯ = new Map(); // id вызова → { effect, message, когда }
    const КОРНИ = new Map(); // sessionID → { корень, агент }
    const ОЧЕРЕДЬ_СТАРТА = new Map(); // sessionID → промис старта (один старт на окно, без гонки)
    const РАЗОВЫЙ = new Map(); // sessionID → [текст] — в системную часть следующего запроса, один раз
    const ДЕРЖАНИЯ = new Map(); // sessionID → сколько раз подряд Stop держал ход (сброс — на каждом инструменте, как у Claude)
    const ПРИЧИНА_СЖАТИЯ = new Map();
    const ПРИВЕТСТВОВАНО_В_ПРОЦЕССЕ = new Set(); // окна, для которых «SessionStart-не-нужен» уже записан в журнал этим процессом
    const ЗАПОЛНЕНИЕ_ДО_СЖАТИЯ = new Map(); // окно → заполнение контекста последним ответом до сжатия (для границы в стенограмме)
    const ОЧЕРЕДЬ_СТЕНОГРАММ = new Map();
    const ЗАПОЛНЕНИЕ_ПОРОГА = new Map();
    const ЭПОХИ_ПОРОГА = new Map();
    const СЖАТИЯ_ПОРОГА = new Map();
    let фонРаботы=null;
    let переходСмены = null;
    let нуженСтартПерехода = () => false;
    try {
      const ядро = плагиныClaude(папка).find(p => p.имя.startsWith("protokol-smeny@"));
      const modulePath = ядро && join(ядро.корень, "scripts/lib/perehod-opencode-router.mjs");
      if (modulePath && existsSync(modulePath)) {
        const { роутерПереходаOpenCode } = await import(pathToFileURL(modulePath).href);
        переходСмены = роутерПереходаOpenCode(ctx, папка, { projectTrusted: !общаяКопия });
        try{
          const path=join(ядро.корень,"scripts/lib/background-work.mjs");
          if(existsSync(path))фонРаботы=await import(pathToFileURL(path).href);
        }catch{ /* The native shell owns delivery even without the display. */ }
        const {профильOpenCode}=await import(pathToFileURL(join(ядро.корень,"scripts/lib/perehod-opencode-profiles.mjs")).href);
        const {политикаПерехода}=await import(pathToFileURL(join(ядро.корень,"scripts/lib/perehod-policy.mjs")).href);
        const {папкаСостояния}=await import(pathToFileURL(join(ядро.корень,"scripts/lib/sostoyanie.mjs")).href);
        const {обычныйJSON}=await import(pathToFileURL(join(ядро.корень,"scripts/lib/perehod-portable.mjs")).href);
        нуженСтартПерехода = sid => {
          if(!/^ses_[A-Za-z0-9]{1,75}$/.test(sid)||!политикаПерехода(папка,"opencode"))return false;
          const профиль=профильOpenCode(папка,{projectTrusted:!общаяКопия});if(!профиль)return false;
          const epoch=обычныйJSON(join(папкаСостояния(папка),"perehod-epoch-"+sid+".json"));
          return !epoch||epoch.id!==sid||epoch.cwd!==realpathSync.native(папка)||!Number.isSafeInteger(epoch.epochAt)||epoch.epochAt<=0||профиль==="redaktum"&&(!Number.isSafeInteger(epoch.nativeStartAt)||epoch.nativeStartAt<=0);
        };
      }
    } catch (error) { лог("переход-загрузка-сбой", { тип: String(error.name) }); }

    /** Главное окно сессии и не подагент ли она. Сбой чтения НЕ кэшируется: следующее событие спросит снова. */
    const корень = async (sid) => {
      if (КОРНИ.has(sid)) return КОРНИ.get(sid);
      let тек = sid;
      let агент = false;
      let сбой = false;
      for (let i = 0; i < 8; i++) {
        let с;
        try {
          с = await ctx.session.get({ sessionID: тек });
        } catch {
          сбой = true;
          break;
        }
        const род = с?.parentID ?? с?.data?.parentID;
        if (!род) break;
        агент = true;
        тек = род;
      }
      const итог = { корень: тек, агент };
      // При сбое судим как главное окно (строже: подагент получил бы лишний Stop, а главное окно — не потеряло бы его).
      if (!сбой) КОРНИ.set(sid, итог);
      else лог("корень-не-прочитался", { sid: хвост(sid) });
      return итог;
    };

    const сообщенияОкна = async (sid) => {
      try {
        const о = await ctx.session.context({ sessionID: sid });
        return Array.isArray(о) ? о : Array.isArray(о?.data) ? о.data : [];
      } catch (е) {
        лог("context-сбой", { sid: хвост(sid), тип: String(е?.name ?? е) });
        return [];
      }
    };

    /**
     * 🔴 НОМЕР ХОДА — prompt_id во входе хуков (26.11.2026, находка опровергателя; справка hooks, общие поля входа:
     * «prompt_id: Unique identifier for the user's prompt that started this turn»). Сверка конца хода строит по нему метку
     * «держали» (sverka-slov-i-del.mjs: sha1(session_id|prompt_id)): с пустым prompt_id метка одна на всё окно, в ней
     * копился счёт удержаний — и с 23.11 19:28 UTC сверка не держала ни одного хода.
     * Ход начинается словом владельца: хук prompt выдаёт условный номер, хук context (у него уже видно сообщение владельца)
     * привязывает номер к нему; новое сообщение владельца — новый номер. Номер живёт и в хранилище: плагин перезагружается
     * при любой смене файлов, в том числе посреди хода, а после сжатия истории в окне нет — номер берётся оттуда.
     */
    const ХОД = new Map(); // sid → { id, сообщение: номер сообщения владельца, к которому привязан ("" — ещё не привязан) }
    const записатьХод = (sid, запись) => {
      ХОД.set(sid, запись);
      сКлючом("ход", async () => {
        const все = (await хранилище.get("ход")) ?? {};
        все[sid] = { ...запись, когда: new Date().toISOString() };
        await хранилище.set("ход", все);
        await подрезать("ход", ХРАНИТЬ_ОКОН);
      }).catch(() => {});
    };
    const номерХода = async (sid, сообщения) => {
      if (!sid) return "";
      let текущий = ХОД.get(sid);
      if (!текущий?.id) {
        // отказ хранилища не должен ронять каждый вызов: без запасной записи просто начинаем ход заново
        try {
          текущий = ((await хранилище.get("ход")) ?? {})[sid] ?? null;
        } catch {
          текущий = null;
        }
      }
      const м = сообщения ?? (текущий?.id && текущий.сообщение ? null : await сообщенияОкна(sid)); // привязанный ход историю не перечитывает
      const слово = м ? [...м].reverse().find((с) => с.type === "user") : undefined;
      const номер = слово?.id ? String(слово.id) : "";
      // Новое слово владельца после привязанного хода — новый ход (prompt_id — номер этого сообщения). Истории нет
      // (после сжатия окно отдаёт лишь сообщения за границей) — ход продолжается: слово без сообщения не начинается.
      const новоеСлово = Boolean(номер && текущий?.сообщение && номер !== текущий.сообщение);
      const запись =
        !текущий?.id || новоеСлово
          ? { id: номер || новыйНомер(), сообщение: номер }
          : текущий.сообщение || !номер
            ? текущий
            : { ...текущий, сообщение: номер };
      if (запись !== текущий) записатьХод(sid, запись);
      return запись.id;
    };
    const новыйНомер = () => "prompt_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const новыйХод = (sid) => {const id=новыйНомер(); записатьХод(sid, { id, сообщение: "" });return id;};

    /** Пересобрать стенограмму: сообщения окна + ранняя история, ушедшая из окна при сжатии (сохраняется). */
    const собратьСтенограмму = async (sid, сообщения) => {
      const путь = путьСтенограммы(sid);
      try {
        const м = сообщения ?? (await сообщенияОкна(sid));
        try{фонРаботы?.opencode(папка,sid,м)}catch{ /* Never block the native event. */ }
        const last = [...м].reverse().find(row => row.type === "assistant" && row.tokens)?.tokens;
        if (last) ЗАПОЛНЕНИЕ_ПОРОГА.set(sid, (Number(last.input) || 0) + (Number(last.cache?.read) || 0) + (Number(last.cache?.write) || 0));
        const compact = [...м].reverse().find(row => row.type === "compaction" && row.status === "completed");
        if (compact?.id && СЖАТИЯ_ПОРОГА.get(sid) !== compact.id) { СЖАТИЯ_ПОРОГА.set(sid, compact.id); ЭПОХИ_ПОРОГА.set(sid, compact.id); }
        const новые = [];
        // Заполнение до сжатия живёт и в хранилище: после перезагрузки плагина карта памяти пуста, и граница оставалась без preTokens
        // (находка опровергателя 26.11).
        const заполнения = (await хранилище.get("заполнениеДо")) ?? {};
        for (const с of м) {
          const граница = с.type === "compaction" && с.status === "completed";
          новые.push(...строкиСообщения(папка, sid, с, граница ? { повод: ПРИЧИНА_СЖАТИЯ.get(sid), preTokens: ЗАПОЛНЕНИЕ_ДО_СЖАТИЯ.get(sid) ?? заполнения[sid] ?? null } : {}));
        }
        // postTokens границы — заполнение контекста первым ответом ЗА границей (input + cache, как считает прибор линий)
        for (const [и, с] of новые.entries()) {
          if (с.type !== "system" || с.subtype !== "compact_boundary" || с.compactMetadata?.postTokens) continue;
          const u = новые.slice(и + 1).find((з) => з.type === "assistant" && з.message?.usage)?.message.usage;
          if (u) с.compactMetadata.postTokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        }
        const есть = new Set(новые.map((с) => с._oc));
        const прежние = [];
        if (existsSync(путь)) {
          for (const с of readFileSync(путь, "utf8").split("\n")) {
            if (!с) continue;
            try {
              const о = JSON.parse(с);
              if (!есть.has(о._oc)) прежние.push(о);
            } catch {}
          }
        }
        mkdirSync(СТЕНОГРАММЫ, { recursive: true });
        // Как write-file-atomic (npm): у каждой записи своё временное имя, одновременные записи в один файл — очередью.
        const времен = `${путь}.${process.pid}.${++СЧЁТ_ЗАПИСЕЙ}.tmp`;
        try {
          const все = [...прежние, ...новые];
          выровнятьСтенограмму(все);
          const данные = все.map((с) => JSON.stringify(с)).join("\n") + "\n";
          writeFileSync(времен, данные, "utf8");
          // Как graceful-fs на Windows: цель держит читатель или антивирус — EPERM/EACCES/EBUSY, повтор с нарастающей паузой.
          for (let попытка = 0; ; попытка++) {
            try {
              renameSync(времен, путь);
              break;
            } catch (е) {
              if (!["EPERM", "EACCES", "EBUSY"].includes(е?.code) || попытка >= 10) {
                // Цель дольше держат читатель или антивирус: устаревшая стенограмма хуже неатомарной записи — пишем прямо в цель
                // (25.11 четыре раза хуки судили по старой стенограмме; находка опровергателя 26.11).
                writeFileSync(путь, данные, "utf8");
                лог("стенограмма-напрямую", { sid: хвост(sid), попытка, код: String(е?.code ?? "") });
                break;
              }
              await new Promise((г) => setTimeout(г, 25 * 2 ** попытка));
            }
          }
          try {
            unlinkSync(времен); // после прямой записи в цель временный файл остаётся — убрать
          } catch {}
        } catch (е) {
          try {
            unlinkSync(времен);
          } catch {}
          throw е;
        }
      } catch (е) {
        лог("стенограмма-сбой", { sid: хвост(sid), тип: String(е?.code ?? е?.name ?? е), сообщение: String(е?.message ?? "").slice(0, 160) });
      }
      return путь;
    };

    /** Записи стенограммы одного окна — по очереди (одновременные инструменты пишут её разом). */
    const стенограмма = (sid, сообщения) => {
      const следующая = (ОЧЕРЕДЬ_СТЕНОГРАММ.get(sid) ?? Promise.resolve()).then(() => собратьСтенограмму(sid, сообщения));
      ОЧЕРЕДЬ_СТЕНОГРАММ.set(sid, следующая.catch(() => {}));
      return следующая;
    };

    const основаВхода = (sid, событие, путь) => ({ session_id: sid, transcript_path: путь, cwd: папка, permission_mode: "default", hook_event_name: событие });

    /**
     * Порог памяти для хуков. По слову владельца — 900 000 (С-110, «900000 токенов из ляма»), но автосжатие OpenCode
     * срабатывает раньше (замер 25.11 по базе: ≈790 тыс.) — порог выше точки сжатия движка недостижим, и «память полна —
     * сдай смену» молчало бы (находка опровергателя 25.11). Плагин меряет точку движка — заполнение последнего запроса
     * перед сжатием — и подаёт хукам порог с запасом 10 %, пока замера не было — 700 000. Приборы читают его из переменных
     * REDAKTUM_POROG_SZHATIYA и SONENTIS_POROG_SZHATIYA (так у них уже устроено), файлы Claude не трогаем.
     */
    const окнаМоделей = new Map(); // sessionID → последняя выбранная модель и её предел входа
    async function уточнитьОкно(event) {
      const { sessionID, model } = event;
      if (!model?.id || !model.providerID) { окнаМоделей.delete(sessionID); return; }
      const ключ = JSON.stringify([model.providerID, model.id]);
      const прежнее = окнаМоделей.get(sessionID);
      if (прежнее?.ключ !== ключ) окнаМоделей.delete(sessionID);
      try {
        const { data } = await ctx.model.list();
        const limit = data.find(m => m.id === model.id && m.providerID === model.providerID)?.limit;
        if (!Number.isSafeInteger(limit?.context) || limit.context <= 0) return;
        const окно = Math.min(limit.context, Number.isSafeInteger(limit.input) && limit.input > 0 ? limit.input : limit.context);
        if (прежнее?.ключ === ключ && прежнее.окно === окно) return;
        // Автосжатие OpenCode может начинаться уже при 85% окна; оставляем ещё 10%.
        окнаМоделей.set(sessionID, { ключ, окно, порог: Math.max(1, Math.min(900000, Math.floor(окно * 0.75))) });
      } catch { /* Пока каталог недоступен, сохраняется прежняя калибровка. */ }
    }
    const ПОРОГ_ПО_УМОЛЧАНИЮ = 700_000;
    let порогСжатия = ПОРОГ_ПО_УМОЛЧАНИЮ;
    try {
      // отказ хранилища при загрузке не должен отвергать setup: OpenCode выключил бы плагин целиком — и протокол снялся бы молча
      порогСжатия = Number((await хранилище.get("порогСжатия"))?.порог) || ПОРОГ_ПО_УМОЛЧАНИЮ;
    } catch {}

    const выполнить = async (событие, значение, вход, допСреда, операция, доставка) => {
      if(событие==="PostToolUse"){
        // Retain original subagent arguments and a native receipt for the
        // review ledger only. Generic Claude hooks still get their usual text.
        const evidence=операция && доставка ? {...вход,reviewOperation:операция,tool_response:доставка} : вход;
        переходСмены?.research?.(evidence);
      }
      if(событие==="UserPromptSubmit"&&КОРНИ.get(вход.session_id)?.агент===false)
        переходСмены?.research?.(вход,text=>положитьРазово(вход.session_id,text));
      if(событие==="PreToolUse"){
        const why=переходСмены?.protect(операция?{...вход,reviewOperation:операция}:вход) || (await переходСмены?.retired?.(вход.session_id,false,вход) ? "Сверь штатную передачу и действующее окно." : null);
        if(why)return [{код:0,stdout:JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:why}}),stderr:"",мс:0,хук:{команда:"protocol-transition-state"}}];
      }
      const хуки = хукиСобытия(папка, событие, значение);
      if (!хуки.length) return [];
      const модель = окнаМоделей.get(вход.session_id);
      const порогОкна = модель?.порог ?? порогСжатия;
      const средаПорога = { REDAKTUM_POROG_SZHATIYA: String(порогОкна), SONENTIS_POROG_SZHATIYA: String(порогОкна) };
      // prompt_id — общий для всех хуков хода, как у Claude Code; без него сверка конца хода мертва (см. номерХода)
      вход = { ...вход, порогOpenCode: порогОкна, окноOpenCode: модель?.окно, prompt_id: вход.prompt_id ?? await номерХода(String(вход?.session_id ?? "")) };
      const итоги = (await Promise.all(хуки.map((х) => запуститьХук(папка, х, вход, { ...средаПорога, ...допСреда })))).map((р, i) => ({ ...р, хук: хуки[i] }));
      лог(событие, {
        sid: хвост(вход.session_id),
        значение: typeof значение === "string" ? значение : undefined,
        итоги: итоги.map((р) => (р.таймаут ? "таймаут" : р.ошибка ? "ошибка:" + р.ошибка : р.код) + "/" + р.мс + "мс"),
      });
      await услышатьХуки(событие, итоги, вход);
      if (событие === "PostToolUse" && !вход.agent_id && вход.permission_mode !== "plan") {
        try {
          const notice = await переходСмены?.afterTool(вход.session_id, { used: ЗАПОЛНЕНИЕ_ПОРОГА.get(вход.session_id), threshold: порогОкна });
          if(typeof notice==="string") положитьРазово(вход.session_id,notice);
        }
        catch (error) { лог("переход-учёт-сбой", { sid: хвост(вход.session_id), тип: String(error.name) }); }
        const предупреждение = итоги.some(row => /ПАМЯТЬ РАЗГОВОРА ПОЧТИ ПОЛНА|ПОРОГ ПАМЯТИ/.test(контекстОтвета(row) || ""));
        if (предупреждение) {
          try {
            const snapshot = раннийСнимокOpenCode(папка, вход.session_id, ЭПОХИ_ПОРОГА.get(вход.session_id) ?? "startup", JSON.parse(рабочаяТочка(вход.session_id)));
            положитьРазово(вход.session_id, `Ранний резерв: ${JSON.stringify(snapshot)}. Это не сдача. Обнови личную рабочую точку и выполни штатный выход своей линии до сжатия.`);
          } catch (error) { лог("порог-снимок-сбой", { sid: хвост(вход.session_id), сообщение: String(error.message).slice(0, 160) }); }
        }
      }
      return итоги;
    };
    const положитьРазово = (sid, текст) => {
      if (!текст) return;
      const с = РАЗОВЫЙ.get(sid) ?? [];
      с.push(обрезать(текст));
      РАЗОВЫЙ.set(sid, с);
      // и в хранилище: перезагрузка плагина (любое сохранение в .opencode/plugins) не должна стирать сказанное хуками —
      // строки приборов владельцу, «ЗАПРЕТ ПОТЕРЯН», «велел остановиться» (слепой ревизор 26.11, четвёртый круг)
      сКлючом("разовое", async () => {
        const все = (await хранилище.get("разовое")) ?? {};
        все[sid] = РАЗОВЫЙ.get(sid) ?? [];
        await хранилище.set("разовое", все);
        await подрезать("разовое", ХРАНИТЬ_ОКОН);
      }).catch(() => {});
    };

    /**
     * 🔴 ВСЁ, ЧТО ХУКИ СКАЗАЛИ ИЛИ ЧЕМ НЕ СРАБОТАЛИ, МОДЕЛЬ ОБЯЗАНА СЛЫШАТЬ (26.11.2026, находки обоих ревизоров; справка hooks:
     * «additionalContext: String added to Claude's context», «systemMessage: Warning message shown to the user»). У Claude Code
     * строки видит человек в окне; здесь окно чужое, и единственный канал к владельцу — сам агент.
     *   · systemMessage — строка прибора владельцу («пропуск вслух»: замок очереди, замок протокола, учёт на пороге памяти);
     *   · additionalContext из PreToolUse — контекст к результату вызова (замок очереди при отказанном ключе панели, Р-229);
     *   · continue:false вне PreToolUse и Stop — прибор велел остановиться;
     *   · сбой: срок вышел, код не 0 и не 2, код 2 там, где он не норма (Stop — удержание, UserPromptSubmit разобран в своём хуке).
     * В PreToolUse сбои судит сам обработчик (все упали — запрет, часть — строка), здесь — только сказанное.
     */
    const услышатьХуки = async (событие, итоги, вход) => {
      const sid = вход?.session_id;
      const владелец = [];
      const контекст = [];
      const остановки = [];
      const сбои = [];
      for (const р of итоги) {
        const j = разобратьJSON(р.stdout);
        if (typeof j?.systemMessage === "string" && j.systemMessage.trim()) владелец.push(j.systemMessage.trim());
        const до = j?.hookSpecificOutput;
        if (событие === "PreToolUse" && typeof до?.additionalContext === "string" && до.additionalContext.trim() && до.permissionDecision !== "defer") контекст.push(до.additionalContext.trim());
        // PostCompact, SessionStart, Notification, StopFailure — без управления решением: справка hooks — «Claude Code discards a
        // PostCompact hook's systemMessage and continue fields»; «велел остановиться» от них модель получать не должна
        if (!["PreToolUse", "Stop", "UserPromptSubmit", "PostCompact", "SessionStart", "Notification", "StopFailure"].includes(событие) && j?.continue === false) остановки.push(String(j.stopReason ?? j.reason ?? "").slice(0, 200) || "без причины");
        const первая = String(р.stderr ?? "").trim().split("\n")[0].slice(0, 160);
        if (р.таймаут) сбои.push("срок вышел");
        else if (р.ошибка && р.код === null) continue; // не стартовал — своим текстом ниже
        else if (р.код !== 0 && р.код !== 2) сбои.push(`код ${р.код}${первая ? " (" + первая + ")" : ""}`);
        else if (р.код === 2 && ["SessionStart", "PreCompact", "PostCompact"].includes(событие)) сбои.push(`остановлен с ошибкой (код 2): ${первая || "без причины"}`);
      }
      if (владелец.length && событие !== "PostCompact") положитьРазово(sid, `🗣 СТРОКА ПРИБОРА ВЛАДЕЛЬЦУ (systemMessage, событие «${событие}») — передай владельцу дословно:\n${владелец.join("\n")}`);
      // Та же строка прибор часто кладёт и в systemMessage, и в additionalContext (замок очереди): дважды не повторять
      const только = контекст.filter((т) => !владелец.includes(т));
      if (только.length) положитьРазово(sid, только.join("\n\n"));
      if (остановки.length) {
        положитьРазово(sid, `🔴 Хук «${событие}» велел остановиться (continue:false): ${остановки.join("; ")}. Остановись, ничего не меняй дальше, доложи владельцу и запиши строку в журнал смены.`);
        лог("ХУК-ВЕЛЕЛ-ОСТАНОВИТЬСЯ", { sid: хвост(sid), событие });
      }
      // Вне PreToolUse не стартовавший хук запретить уже ничего не может (событие случилось) — но молчать нельзя:
      // например, не стартовавший хук учёта оставил бы действие без записи. Модель слышит об этом один раз.
      if (событие !== "PreToolUse") {
        const неСтарт = итоги.filter((р) => р.ошибка && !р.таймаут && р.код === null);
        if (неСтарт.length) {
          положитьРазово(sid, `🔴 хук ${событие} не смог стартовать (${неСтарт.map((р) => String(р.хук?.команда ?? "").slice(0, 80) + ": " + р.ошибка).join("; ")}): его решение потеряно. Повторится — доложи владельцу и запиши строку в журнал смены.`);
          лог("ХУК-НЕ-СТАРТОВАЛ", { sid: хвост(sid), событие, хуки: неСтарт.map((р) => String(р.ошибка)) });
        }
      }
      if (событие !== "PreToolUse" && сбои.length) {
        положитьРазово(sid, `⚠️ Хуки «${событие}» не сработали как задумано — их суд потерян или не дошёл: ${сбои.join("; ")}. Доложи владельцу и запиши строку в журнал смены.`);
        лог("ХУКИ-СО-СБОЕМ", { sid: хвост(sid), событие, сбои });
      }
    };

    const sessionStart = async (sid, источник, сообщения) => {
      const путь = await стенограмма(sid, сообщения);
      ЭПОХИ_ПОРОГА.set(sid, источник + "-" + Date.now());
      const попыткаВхода = await переходСмены?.beginStart(sid, источник);
      const итоги = await выполнить("SessionStart", источник, { ...основаВхода(sid, "SessionStart", путь), source: источник });
      const контекст = итоги.map((р) => контекстОтвета(р)).filter(Boolean);
      if(фонРаботы?.ocGuide && фонРаботы.project(папка))контекст.push(фонРаботы.ocGuide);
      if (безПаспорта()) {
        контекст.push(`Протокол смены. Рабочая папка ${JSON.stringify(папка)}. Перед правками прочти правила этой папки, например AGENTS.md. В длительной работе веди журнал своего чата ${рабочаяТочка(sid)}: цель владельца, проверенное сделанное, текущая проверка и следующий шаг. Если журнал уже есть, прочти его. Общий журнал проекта используй для явной передачи между чатами. Секреты в журнал не записывай и держи его вне git. Полный протокол с экзаменом доступен через штатный установщик профиля.`);
        if (источник === "compact" || источник === "resume") {
          const повод = источник === "compact" ? "⟲ после сжатия" : "Возврат в смену";
          положитьРазово(sid, `${повод}. Восстанови текущую задачу по рабочей точке ${рабочаяТочка(sid)} и стенограмме этого окна ${JSON.stringify(путь)}. Дай владельцу краткий статус и продолжи с той же точки.`);
        }
        лог("общий-вход", { папка, источник, sid: хвост(sid) });
      }
      const текст = контекст.join("\n\n");
      // Ответ SessionStart держится в системной части до следующего SessionStart (как context у Claude).
      await сКлючом("старт", async () => {
        const все = (await хранилище.get("старт")) ?? {};
        все[sid] = { когда: new Date().toISOString(), текст: текст ? обрезать(текст) : "" };
        await хранилище.set("старт", все);
        await подрезать("старт", ХРАНИТЬ_ОКОН);
      });
      try { await переходСмены?.start(sid, источник, попыткаВхода, итоги.length > 0 && итоги.every(р => р.код === 0 && !р.ошибка)); }
      catch (error) { лог("переход-эпоха-сбой", { sid: хвост(sid), тип: String(error.name) }); }
    };

    /**
     * Старт окна — один на окно, по очереди: SessionStart (startup / resume / compact) и PostCompact. Зовётся и от слова
     * владельца (хук prompt — до UserPromptSubmit), и от запроса к модели: у Claude SessionStart идёт ДО первого слова.
     * Знакомые окна помнятся в постоянном хранилище: плагин перезагружается внутри того же процесса сервера при любой
     * смене файлов, и память в оперативке пропадает. По «нет ответов агента» новое окно НЕ узнать: после сжатия OpenCode
     * отдаёт только сообщения после сжатия. А compact и resume приборы различают (posle-szhatiya.mjs, долг D31).
     */
    const стартОкна = (sid) => {
      const идущий = ОЧЕРЕДЬ_СТАРТА.get(sid);
      if (идущий) return идущий;
      const промис = (async () => {
        try {
          const м = await сообщенияОкна(sid);
          const сж = [...м].reverse().find((с) => с.type === "compaction" && с.status === "completed");
          const сжатиеСвежее = Boolean(сж && Number(сж.time?.created ?? 0) >= НАЧАЛО_ПРОЦЕССА);
          const сжатия = (await хранилище.get("сжатия")) ?? {};
          const окна = (await хранилище.get("окна")) ?? {};
          const запись = окна[sid]; // { когда, процесс }; до 25.11 хранилась строкой — время знакомства
          const знакомо = Boolean(запись);
          const приветствованПроцессом = typeof запись === "object" && запись?.процесс === НАЧАЛО_ПРОЦЕССА;
          const виденныйИд = typeof сжатия[sid] === "object" ? сжатия[sid]?.id : сжатия[sid]; // до 25.11 лежал строкой
          // Сжатие надо провести, если плагин его ещё не видел; у незнакомого окна прошедшее до этого процесса сжатие — уже история.
          const обработатьСжатие = Boolean(сж && виденныйИд !== сж.id && (знакомо || сжатиеСвежее));
          const истории = м.filter((с) => !(["user", "synthetic"].includes(с.type) && Number(с.time?.created) >= НАЧАЛО_ПРОЦЕССА));
          const всяДоПроцесса = истории.length > 0 && истории.every((с) => Number(с.time?.completed ?? с.time?.created) < НАЧАЛО_ПРОЦЕССА);
          let повод = null;
          if (!знакомо && !сж && !м.some((с) => с.type === "assistant")) повод = "startup"; // новое окно — без истории
          // Возврат в окно после перезапуска сервера — ОДИН раз на процесс: иначе каждый запрос к модели до первого ответа
          // повторял resume (находка слепого ревизора 25.11), а повторный resume сбрасывал счёт входа в смену.
          else if (!обработатьСжатие && всяДоПроцесса && !приветствованПроцессом) повод = "resume";
          else if (!знакомо && !обработатьСжатие) повод = "resume"; // окно с историей, впервые увиденное плагином
          // A real native callback after enabling/upgrading the protocol must establish its first own epoch.
          // Resume is emitted through the ordinary project hooks; existing admission is never manufactured.
          if(!повод&&!обработатьСжатие&&нуженСтартПерехода(sid))повод="resume";
          if (повод) await sessionStart(sid, повод, м);
          else if (!обработатьСжатие && !ПРИВЕТСТВОВАНО_В_ПРОЦЕССЕ.has(sid)) {
            ПРИВЕТСТВОВАНО_В_ПРОЦЕССЕ.add(sid);
            лог("SessionStart-не-нужен", { sid: хвост(sid), причина: "окно продолжается в том же процессе (перезагрузка плагина)" });
          }
          // Знакомым окно становится ТОЛЬКО после исполненного старта: упавший или оборванный перезапуском сервера старт
          // не должен съесть вход в смену молча (находка слепого ревизора 25.11).
          await сКлючом("окна", async () => {
            const все = (await хранилище.get("окна")) ?? {};
            const прежнее = все[sid];
            все[sid] = {
              когда: typeof прежнее === "string" ? прежнее : прежнее?.когда ?? new Date().toISOString(),
              процесс: повод ? НАЧАЛО_ПРОЦЕССА : прежнее?.процесс ?? НАЧАЛО_ПРОЦЕССА,
            };
            await хранилище.set("окна", все);
            await подрезать("окна", ХРАНИТЬ_ОКОН);
          });
          if (сж && виденныйИд !== сж.id) {
            if (обработатьСжатие) {
              // Сжатие знакомого окна: PostCompact, затем SessionStart(compact) — как у Claude Code
              const путь = await стенограмма(sid, м);
              const причина = сж.reason ?? ПРИЧИНА_СЖАТИЯ.get(sid) ?? "auto";
              лог("сжатие-обработано", { sid: хвост(sid), причина, хуковPostCompact: хукиСобытия(папка, "PostCompact", причина).length });
              await выполнить("PostCompact", причина, { ...основаВхода(sid, "PostCompact", путь), trigger: причина, compact_summary: String(сж.summary ?? "") });
              await sessionStart(sid, "compact", м);
            }
            // Помечаем ПОСЛЕ исполненного сжатия — по той же причине, что и знакомство: не съесть вход в смену.
            await сКлючом("сжатия", async () => {
              const все = (await хранилище.get("сжатия")) ?? {};
              все[sid] = { id: сж.id, когда: new Date().toISOString() };
              await хранилище.set("сжатия", все);
              await подрезать("сжатия", ХРАНИТЬ_ОКОН);
            });
          }
        } catch (х) {
          лог("старт-исключение", { sid: хвост(sid), тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
        } finally {
          ОЧЕРЕДЬ_СТАРТА.delete(sid);
        }
      })();
      ОЧЕРЕДЬ_СТАРТА.set(sid, промис);
      return промис;
    };

    // ── Слово владельца: сперва старт окна (как у Claude — до первого слова), затем UserPromptSubmit ────────────
    await хук("session", "prompt", async (event) => {
      try {
        const idХода=новыйХод(String(event.sessionID ?? "")); // новое слово владельца — новый ход и новый prompt_id
        const sid = event.sessionID;
        const к = await корень(sid);
        if (к.агент) return;
        await стартОкна(sid);
        ДЕРЖАНИЯ.set(sid, 0);
        const п = event.prompt;
        const текст = typeof п === "string" ? п : String(п?.text ?? "");
        const путь = await стенограмма(sid);
        // A transport turn is for the ordinary hooks. Only a matching native
        // user message in this session can attest a delivery ID for extra.
        const evidence={};
        if(/^(?:(?:Разрешить|Отказать) · )?extra[+-]/u.test(текст.trim())){
          const supplied=event.messageID;
          const bad=x=>x&&(x.synthetic||x.isSynthetic||x.is_synthetic||x.is_agent||x.isMeta||x.is_meta||
            x.agent_id||x.parent_session_id||x.source_thread_id||x.sourceThreadId||x.delegated||x.automation_id||
            x.is_compaction||x.is_replay||x.replayed||x.is_automatic||x.is_tool_result||
            [x.role,x.source,x.origin,x.author?.role].some(y=>y!=null&&!/^(?:user|human|owner|direct|prompt|desktop|cli|vscode)$/i.test(y)));
          if([event,event.metadata,event.message,event.message?.metadata,п,п?.metadata].some(bad))evidence.reviewOriginInvalid=true;
          if(supplied!=null){
            const messages=await сообщенияОкна(sid);
            const matching=messages.filter(m=>m.id===supplied);
            const row=matching[0];
            if(typeof supplied!=="string"||!/^[A-Za-z0-9._:-]{1,200}$/.test(supplied))evidence.reviewOriginInvalid=true;
            else if(matching.length){
              if(matching.length!==1||row.type!=="user"||row.text!==текст||bad(row)||bad(row.metadata)||
                 (row.sessionID!=null&&row.sessionID!==sid)||
                 [...messages].reverse().find(m=>m.type==="user")!==row)evidence.reviewOriginInvalid=true;
              else if(!evidence.reviewOriginInvalid)evidence.reviewNativeID=supplied;
            }
          }
        }
        const итоги = await выполнить("UserPromptSubmit", undefined, { ...основаВхода(sid, "UserPromptSubmit", путь), prompt: текст, prompt_id:idХода,...evidence });
        for (const р of итоги) {
          // OpenCode не даёт хуку prompt остановить или стереть сообщение (справка: «do not expose a typed rejection API»):
          // отказ хука модель получает припиской к следующему запросу.
          if (р.код === 2) положитьРазово(sid, `Хук UserPromptSubmit отклонил сообщение: ${р.stderr.trim()}`);
          const j = р.код === 0 ? разобратьJSON(р.stdout) : null;
          if (j?.decision === "block") положитьРазово(sid, `Хук UserPromptSubmit отклонил сообщение: ${String(j.reason ?? "")}`);
          положитьРазово(sid, контекстОтвета(р));
        }
      } catch (х) {
        лог("prompt-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
      }
    });

    // ── Запрос к модели: старт окна (если слово пришло не через хук prompt) + системный текст ─────────────────
    await хук("session", "context", async (event) => {
      try {
        const sid = event.sessionID;
        const к = await корень(sid);
        if (к.агент) return; // подагенту SessionStart не положен, как у Claude
        await стартОкна(sid);
        await уточнитьОкно(event);
        await номерХода(sid, event.messages);
        const старт = ((await хранилище.get("старт")) ?? {})[sid];
        const текстСтарта = typeof старт === "string" ? старт : старт?.текст; // записи до 24.11 — строкой
        if (текстСтарта) event.system.push({ type: "text", text: текстСтарта });
        let разово = РАЗОВЫЙ.get(sid);
        if (!разово?.length) {
          // после перезагрузки плагина карта пуста — сказанное хуками берём из хранилища (сперва ждём очереди записей)
          await (ОЧЕРЕДИ_КЛЮЧЕЙ.get("разовое") ?? Promise.resolve()).catch(() => {});
          try {
            разово = ((await хранилище.get("разовое")) ?? {})[sid];
          } catch {
            разово = undefined;
          }
          if (разово?.length) РАЗОВЫЙ.set(sid, разово);
        }
        if (разово?.length) {
          РАЗОВЫЙ.delete(sid);
          event.system.push({ type: "text", text: разово.join("\n\n") });
          сКлючом("разовое", async () => {
            const все = (await хранилище.get("разовое")) ?? {};
            delete все[sid];
            await хранилище.set("разовое", все);
          }).catch(() => {});
        }
        // Битый файл настроек — модель слышит об этом при каждом запросе, а не только на первом же инструменте
        const битые = битыеНастройки(папка);
        if (битые.length) event.system.push({ type: "text", text: текстОБитых(битые) });
      } catch (х) {
        лог("context-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
      }
    });

    // ── PreToolUse ─────────────────────────────────────────────────────────────────────────────────────────
    await хук("tool", "execute.before", async (event) => {
      try {
        const к = await корень(event.sessionID);
        const sid = к.корень;
        ДЕРЖАНИЯ.set(sid, 0); // как у Claude: счёт удержаний Stop сбрасывается при каждом вызове инструмента
        for (const [ид, р] of РЕШЕНИЯ) if (Date.now() - р.когда > ЖИЗНЬ_РЕШЕНИЯ_МС) РЕШЕНИЯ.delete(ид); // отказ, до которого вызов не дошёл

        const варианты = вариантыВызова(папка, event.tool, event.input);
        const путь = await стенограмма(sid);
        const агент = к.агент ? { agent_id: event.sessionID, agent_type: String(event.agent ?? "") } : {};
        const заплаткаНеПрочитана = инструментЗаплатки(event.tool) && варианты.length === 0;
        let решение = заплаткаНеПрочитана ? "deny" : null; // deny > ask > allow
        const причиныЗапрета = заплаткаНеПрочитана
          ? ["PreToolUse:Edit hook error: не удалось определить все затронутые пути заплатки."]
          : [];
        const причиныВопроса = [];
        let хуковСтартовало = 0; // хуки, чей процесс реально пошёл; «не запустился» (нет Git Bash) стартом не считается
        const неполадки = [];
        const неСтартовали = []; // хуки, чей ПРОЦЕСС не запустился (ошибка запуска, не выход и не срок)
        const неудачи = []; // хуки, что стартовали, но вышли не нулём и не двойкой либо не уложились в срок
        // 🔴 Битый файл настроек: судить вызов нечем. Claude Code здесь спрашивает человека («Settings Error»: чинить,
        // выйти или продолжить без файла); в OpenCode спрашивать некому, а «продолжить без» сняло бы часть протокола
        // молча. Запрещаем с именем файла и позицией ошибки. Единственное исключение — правка САМОГО битого файла:
        // запрети её тоже — окно не починить было бы никогда.
        const битые = битыеНастройки(папка);
        // Чинить и читать можно ТОЛЬКО сами неисправные файлы: иначе окно не починить никогда (сначала файл нужно прочитать).
        const чинитТолькоБитые =
          битые.length > 0 &&
          варианты.length > 0 &&
          ((["edit", "write", "patch", "apply_patch"].includes(String(event.tool)) &&
            варианты.every((вар) => битые.some((б) => тотЖеФайл(папка, вар.ввод?.file_path, б.путь)))) ||
            // чтение и поиск — только по САМОМУ неисправному файлу (сначала его нужно прочесть, потом чинить); папку не открываем
            (["read", "grep", "glob"].includes(String(event.tool)) &&
              варианты.every((вар) => битые.some((б) => тотЖеФайл(папка, вар.ввод?.file_path ?? вар.ввод?.path, б.путь)))));
        if (битые.length && !чинитТолькоБитые) {
          решение = "deny";
          причиныЗапрета.push(`PreToolUse:${варианты[0]?.имя ?? String(event.tool)} hook error: ${запретОФайле(битые)}`);
          лог("НАСТРОЙКИ-БИТЫ", { sid: хвост(sid), tool: event.tool, файлов: битые.length });
        }
        for (const вар of решение === "deny" && битые.length ? [] : варианты) {
          const delivery = {};
          if (event.tool === "subagent" || event.tool === "task") {
            for (const part of [event, event.metadata, event.message, event.message?.metadata]) {
              if (part?.is_replay || part?.replayed) delivery.is_replay = true;
              if (part?.cancelled || part?.canceled) delivery.cancelled = true;
              if (part?.interrupted || part?.aborted) delivery.interrupted = true;
            }
          }
          const итоги = await выполнить("PreToolUse", вар.имя, {
            ...основаВхода(sid, "PreToolUse", путь), tool_name: вар.имя,
            tool_input: вар.ввод, tool_use_id: event.id, ...агент, ...delivery
          }, undefined, {tool:event.tool,input:event.input??{},agent:event.agent??null});
          for (const р of итоги) {
            if (!р.ошибка) хуковСтартовало++;
            if (р.таймаут) неудачи.push(`${вар.имя}: срок вышел`);
            else if (!р.ошибка && р.код !== 0 && р.код !== 2) неудачи.push(`${вар.имя}: код ${р.код}${р.stderr.trim() ? " (" + р.stderr.trim().split("\n")[0].slice(0, 120) + ")" : ""}`);
            if (р.код === 2) {
              решение = "deny";
              // формулировка Claude Code (справка hooks, «Other exit codes»): «PreToolUse:<Инструмент> hook error: <причина>» —
              // по ней отказанные хуком попытки узнают монтаж (huk.py) и учёт линий: правкой они не были
              причиныЗапрета.push(`PreToolUse:${вар.имя} hook error: ${р.stderr.trim() || "хук вернул код 2 без причины"}`);
              continue;
            }
            const j = р.код === 2 ? null : разобратьJSON(р.stdout);
            if (р.код !== 0 && р.код !== 2) {
              // сбой и срок у Claude — не решение, кроме хука с onFailure: "block" (справка hooks, «Timeouts», «Other exit codes»)
              неполадки.push(`${вар.имя}: ${р.таймаут ? "срок вышел" : р.ошибка ? "не запустился (" + р.ошибка + ")" : "код " + р.код}`);
              if (р.ошибка && !р.таймаут) неСтартовали.push(`${вар.имя}: ошибка запуска ${р.ошибка}`);
              if (р.хук?.приСбое === "block") {
                решение = "deny";
                причиныЗапрета.push(`PreToolUse:${вар.имя} hook error: хук не отработал (${р.таймаут ? "срок вышел" : "код " + р.код}), а у него onFailure: "block".`);
                continue;
              }
              // Иной код, но JSON валиден — решает JSON: «When a PreToolUse hook exits 1 but prints JSON that passes validation,
              // that JSON can still decide what happens» (справка hooks, Exit code output; находка опровергателя 25.11).
            }
            if (!j) {
              // код 0, а stdout ПОХОЖ на JSON, но не разбирается — «испорченный ответ»: с onFailure: "block" он блокирует, как у Claude
              // (справка hooks, «Block the action when a hook fails»: «Invalid output: The JSON output can't be parsed…»; там же:
              // «Plain-text stdout from a command hook isn't a failure» — обычный текст отказом не считается)
              if (р.хук?.приСбое === "block" && р.stdout.trim().startsWith("{")) {
                решение = "deny";
                причиныЗапрета.push(`PreToolUse:${вар.имя} hook error: хук испортил ответ (код 0, но stdout — не разбираемый JSON), а у него onFailure: "block".`);
              }
              continue;
            }
            const h = j.hookSpecificOutput ?? {};
            const пр = h.permissionDecision ?? (j.decision === "block" ? "deny" : j.decision === "approve" ? "allow" : null);
            const причина = String(h.permissionDecisionReason ?? j.reason ?? j.stopReason ?? "");
            // continue:false у Claude не запрещает сам вызов, а останавливает работу целиком; здесь он может только
            // запретить вызов (строже по вызову, мягче по ходу) — записано в README.
            if (j.continue === false || пр === "deny") {
              решение = "deny";
              причиныЗапрета.push(`PreToolUse:${вар.имя} hook error: ${причина || (j.continue === false ? "хук остановил работу (continue:false)" : "отказ хука без причины")}`);
            } else if (пр === "ask" && решение !== "deny") {
              решение = "ask";
              причиныВопроса.push(причина);
            } else if (пр === "allow" && !решение) {
              решение = "allow";
            }
          }
        }
        // Ни один хук не исполнился (нет Git Bash, не читаются настройки) — протокол снят молча. Не пускаем: замок без
        // голоса хуже запертого инструмента (Claude в этом случае падает сам — «Failed hooks on Windows without Git Bash»).
        // Считаем только реально стартовавшие процессы: раньше «не запустился» входил в счёт, и защита была мёртвой (находка слепого ревизора 25.11).
        // 🔴 ОДИН ИЗ ХУКОВ НЕ СТАРТОВАЛ, А ОСТАЛЬНЫЕ ИСПОЛНИЛИСЬ: суд потерянного хука пропадал бы молча (у Claude «сбой хука —
        // не решение»). Найдено ломанием 25.11 под нагрузкой: у вызова Write из двух хуков один не запустился, и отказ второго
        // ушёл без следа. Защита «ни один хук не стартовал» здесь молчит — она считает только полный провал.
        if (хуковСтартовало > 0 && неСтартовали.length && !чинитПлагин(папка, event.tool, event.input)) {
          решение = "deny";
          причиныЗапрета.push(
            `PreToolUse:${варианты[0]?.имя ?? String(event.tool)} hook error: хук протокола не смог стартовать (${неСтартовали.join("; ")}), а остальные исполнились — его суд потерян, вызов судить нечем. Повтори вызов; повторится — доложи владельцу и запиши строку в журнал смены.`,
          );
          лог("ХУК-НЕ-СТАРТОВАЛ", { sid: хвост(sid), tool: event.tool, хуки: неСтартовали });
        }
        // 🔴 ВСЕ хуки вызова, что стартовали, не сработали (код или срок): вызов никто не судил. У Claude Code человек видит
        // «hook error»; здесь не запретить — значит пропустить молча (находка опровергателя 26.11). Часть хуков — строка модели.
        if (!битые.length && хуковСтартовало > 0 && хуковСтартовало === неудачи.length && !чинитПлагин(папка, event.tool, event.input)) {
          решение = "deny";
          причиныЗапрета.push(`PreToolUse:${варианты[0]?.имя ?? String(event.tool)} hook error: ни один хук вызова не сработал (${неудачи.join("; ")}), судить вызов нечем. Открыто только чтение (и правка самого исполнителя в .opencode/plugins), пока хуки не заработают.`);
          лог("ХУКИ-НЕ-СРАБОТАЛИ", { sid: хвост(sid), tool: event.tool, неудачи });
        } else if (!битые.length && неудачи.length) {
          положитьРазово(sid, `⚠️ Часть хуков вызова «${event.tool}» не сработала — их суд потерян: ${неудачи.join("; ")}. Доложи владельцу и запиши строку в журнал смены.`);
          лог("ХУКИ-СО-СБОЕМ", { sid: хвост(sid), tool: event.tool, неудачи });
        }
        const хукиЕсть = варианты.some((вар) => хукиСобытия(папка, "PreToolUse", вар.имя).length > 0);
        if (!битые.length && хукиЕсть && хуковСтартовало === 0 && !чинитПлагин(папка, event.tool, event.input)) {
          решение = "deny";
          // с приставкой хука: без неё стенограмма приняла бы этот текст за слово владельца («The user said: …»)
          причиныЗапрета.push(
            `PreToolUse:${варианты[0]?.имя ?? String(event.tool)} hook error: Протокол смены не может исполниться в этой папке: ни один хук Claude Code не запустился (${неполадки.join("; ") || "нет хуков для запуска"}). Открыто только чтение (и правка самого исполнителя в .opencode/plugins), пока протокол не заработает.`,
          );
          лог("ХУКИ-НЕ-ЗАПУСТИЛИСЬ", { sid: хвост(sid), tool: event.tool, неполадки });
        }
        // Правила deny из настроек Claude Code и правила линий — сильнее «спросить» и «пустить» хука: у Claude deny судится
        // первым (справка permissions: «Rules are evaluated in order: deny, then ask, then allow»).
        const запреты = запретыClaude(папка);
        for (const вар of варианты) {
          const почему = запретПравилами(запреты, вар.имя, вар.ввод, event.input);
          if (почему) {
            решение = "deny";
            // с приставкой хука — иначе стенограмма записала бы правило владельца его же словом («The user said: …»)
            причиныЗапрета.push(`PreToolUse:${вар.имя} hook error: ${почему}`);
          }
        }
        if (решение === "deny" || решение === "ask") {
          const сообщение = обрезать((решение === "deny" ? причиныЗапрета : причиныВопроса).filter(Boolean).join("\n\n"));
          РЕШЕНИЯ.set(event.id, { effect: решение, message: сообщение, когда: Date.now() });
          // и в хранилище: перезагрузка плагина между этим вызовом и решением разрешения иначе теряла бы запрет (находка опровергателя 25.11)
          сКлючом("решения", async () => {
            const все = (await хранилище.get("решения")) ?? {};
            for (const [ид, р] of Object.entries(все)) if (Date.now() - р.когда > ЖИЗНЬ_РЕШЕНИЯ_МС) delete все[ид];
            все[event.id] = { effect: решение, message: сообщение, когда: Date.now() };
            await хранилище.set("решения", все);
          }).catch(() => {});
        }
        if (решение) лог("PreToolUse-решение", { sid: хвост(sid), tool: event.tool, решение });
      } catch (х) {
        лог("before-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
        // 🔴 ПАДЕНИЕ ДО РЕШЕНИЯ — ВЫЗОВ ЗАКРЫТ: пропустить его значило снять суд всех хуков молча. У Claude Code сбойный хук
        // человек видит в окне; здесь исполнитель сам себе не судья (находка опровергателя 26.11: permissions.deny строкой в
        // настройках — и отказ хука терялся на каждом вызове). Имя инструменту берём без вызова цепочки имён: та же цепочка могла
        // только что упасть, а второй бросок проглотил бы и запрет — вызов ушёл бы без суда (слепой ревизор 26.11, четвёртый круг).
        let имя = String(event?.tool ?? "");
        try {
          имя = имяClaude(папка, event.tool);
        } catch {}
        const ремонтирует = (() => {
          try {
            return чинитПлагин(папка, event?.tool, event?.input);
          } catch {
            return false;
          }
        })();
        try {
          if (event?.id && !ремонтирует) {
            РЕШЕНИЯ.set(event.id, {
              effect: "deny",
              message: `PreToolUse:${имя} hook error: исполнитель хуков упал до решения (${String(х?.name ?? х)}: ${String(х?.message ?? "").slice(0, 160)}), судить вызов нечем. Вызов закрыт, открыто чтение. Повтори; повторится — доложи владельцу и запиши строку в журнал смены.`,
              когда: Date.now(),
            });
            лог("ПАДЕНИЕ-ДО-РЕШЕНИЯ", { tool: event.tool, sid: хвост(String(event.sessionID ?? "")) });
          }
        } catch {}
      }
    });

    await хук("permission", "evaluate", async (event) => {
      try {
        // сперва память, затем хранилище: после перезагрузки плагина память пуста, а запрет обязан дожить до решения
        const ид = event.source?.id;
        const р = РЕШЕНИЯ.get(ид) ?? ((await хранилище.get("решения")) ?? {})[ид];
        if (!р) return;
        event.effect = р.effect;
        if (р.message) event.message = р.message;
        лог("evaluate", { action: event.action, решение: р.effect });
      } catch (х) {
        лог("evaluate-исключение", { тип: String(х?.name ?? х) });
      }
    });

    // ── PostToolUse ────────────────────────────────────────────────────────────────────────────────────────
    await хук("tool", "execute.after", async (event) => {
      try {
        if(фонРаботы && event.tool==="shell"){
          try{фонРаботы.tool(папка,event.sessionID,event)}catch{}
        }
        const запрет = РЕШЕНИЯ.get(event.id);
        РЕШЕНИЯ.delete(event.id);
        сКлючом("решения", async () => {
          const все = (await хранилище.get("решения")) ?? {};
          if (все[event.id]) {
            delete все[event.id];
            await хранилище.set("решения", все);
          }
        }).catch(() => {});
        const к = await корень(event.sessionID);
        const sid = к.корень;
        const completedReview = (event.tool === "subagent" || event.tool === "task") &&
          typeof event.status === "string" && /^(ok|success|succeeded|completed)$/iu.test(event.status);
        if (запрет?.effect === "deny" && (event.status === "completed" || completedReview)) {
          // Запрет был, а инструмент всё же исполнился: проверку разрешения этот инструмент не спросил. Молчать нельзя.
          лог("ЗАПРЕТ-ПОТЕРЯН", { tool: event.tool, sid: хвост(sid) });
          положитьРазово(
            sid,
            `🔴 ЗАПРЕТ ПОТЕРЯН: хук протокола запретил «${event.tool}», а OpenCode всё же его исполнил. Остановись, ничего не меняй дальше, доложи владельцу и запиши строку в журнал смены.`,
          );
          return;
        }
        if (event.status !== "completed" && !completedReview) return; // PostToolUse у Claude — только на успех
        // Судим теми же именами, что и до вызова (вариантыВызова): кодовый режим — сам и по именам инструментов в коде,
        // заплатка — Edit по каждому файлу. Прежде «после» шло одним именем и сырым вводом (находка слепого ревизора 25.11).
        const варианты = вариантыВызова(папка, event.tool, event.input, true);
        if (!переходСмены?.research && !варианты.some((вар) => хукиСобытия(папка, "PostToolUse", вар.имя).length) && !безПаспорта()) return;
        const путь = await стенограмма(sid);
        if (!к.агент && безПаспорта() && (ЗАПОЛНЕНИЕ_ПОРОГА.get(sid) ?? 0) >= (окнаМоделей.get(sid)?.порог ?? порогСжатия)) {
          const snapshot = раннийСнимокOpenCode(папка, sid, ЭПОХИ_ПОРОГА.get(sid) ?? "startup", JSON.parse(рабочаяТочка(sid)));
          положитьРазово(sid, `Порог памяти превышен. Ранний резерв: ${JSON.stringify(snapshot)}. Сохрани цель, проверки и следующий шаг в ${рабочаяТочка(sid)}. Пройди скил выхода своего протокола; снимок не означает сдачу.`);
        }
        const этоЗаплатка = инструментЗаплатки(event.tool);
        let ответИнструмента = ответClaude(event.tool, event.input, event.result, папка, event);
        // Only a completed native webfetch supplies a document. The bridge
        // does not expose a status for redirects, so do not claim one.
        if(event.status==="completed"&&event.tool==="webfetch"&&typeof ответИнструмента==="string"&&ответИнструмента.trim()&&
           !/^(?:error\b|failed\b|could not|not found|[345]\d\d\b)/i.test(ответИнструмента.trim())&&
           !event.result?.error&&!event.result?.isError&&event.result?.ok!==false&&!event.result?.redirected&&
           [event.result?.code,event.result?.status,event.result?.statusCode].every(x=>x==null||/^2\d\d$/.test(String(x))))
          ответИнструмента={content:ответИнструмента,ok:true,url:event.result?.url??event.input?.url,finalUrl:event.result?.finalUrl};
        for (const вар of варианты) {
          if (!переходСмены?.research && !хукиСобытия(папка, "PostToolUse", вар.имя).length) continue;
          const review=event.tool==="subagent" || event.tool==="task";
          const identity=review?{tool:event.tool,input:event.input??{},agent:event.agent??null}:undefined;
          const result=event.result;
          const native=review && result && typeof result==="object" && typeof result.agent_id==="string"
            ? {...result, is_error:[event, event.metadata, event.message, event.message?.metadata,
                result, result.metadata, result.message, result.message?.metadata].some(x=>x&&(
                x.is_replay||x.replayed||x.run_in_background||x.killed||x.failed||x.isCancelled||
                x.isCanceled||x.isInterrupted||x.isAborted||x.returncode!=null&&x.returncode!==0||
                x.error||x.isError||x.is_error||x.canceled||x.cancelled||x.interrupted||x.aborted||x.running||
                x.pending||x.timed_out||x.timedOut||x.signal||x.killed||x.background||x.ok===false||
                x.success===false||x.completed===false||[x.exit_code,x.exitCode,x.code].some(y=>y!=null&&y!==0)||
                [x.status,x.state].some(y=>y!=null&&(typeof y!=="string"||!/^(ok|success|succeeded|completed)$/iu.test(y)))))}
            : undefined;
          const итоги = await выполнить("PostToolUse", вар.имя, {
            ...основаВхода(sid, "PostToolUse", путь),
            tool_name: вар.имя,
            tool_input: вар.ввод,
            tool_response: этоЗаплатка ? { filePath: вар.ввод.file_path, content: ответИнструмента.content } : ответИнструмента,
            tool_use_id: event.id,
            ...(к.агент ? { agent_id: event.sessionID, agent_type: String(event.agent ?? "") } : {}),
          }, undefined, identity, native);
          for (const р of итоги) {
            if (р.код === 2 && р.stderr.trim()) положитьРазово(sid, `Хук PostToolUse (${вар.имя}): ${р.stderr.trim()}`);
            const j = р.код === 0 ? разобратьJSON(р.stdout) : null;
            if (j?.decision === "block" && j.reason) положитьРазово(sid, `Хук PostToolUse (${вар.имя}): ${j.reason}`);
            const д = j?.hookSpecificOutput?.additionalContext;
            if (typeof д === "string" && д) положитьРазово(sid, д);
          }
        }
      } catch (х) {
        лог("after-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
      }
    });

    // ── PreCompact ─────────────────────────────────────────────────────────────────────────────────────────
    await хук("session", "compaction", async (event) => {
      try {
        const к = await корень(event.sessionID);
        if (к.агент) return;
        const sid = event.sessionID;
        const путь = await стенограмма(sid);
        // Повод сжатия знает только событие session.compaction.started; придёт позже этого хука — останется «auto»
        // (для матчеров «manual|auto» без разницы, повод после сжатия берётся из самого сообщения сжатия).
        const причина = ПРИЧИНА_СЖАТИЯ.get(sid) ?? "auto";
        const до = [...(event.messages ?? [])].reverse().find((с) => с.type === "assistant" && с.tokens)?.tokens;
        if (до) {
          const заполнение = (Number(до.input) || 0) + (Number(до.cache?.read) || 0) + (Number(до.cache?.write) || 0);
          ЗАПОЛНЕНИЕ_ДО_СЖАТИЯ.set(sid, заполнение);
          // точка сжатия движка — самое большое заполнение, при котором движок решил сжать; порог хуков — на 10 % ниже неё
          // Заполнение до сжатия — границе в стенограмме и в хранилище (карта памяти пуста после перезагрузки плагина)
          await сКлючом("заполнениеДо", async () => {
            const все = (await хранилище.get("заполнениеДо")) ?? {};
            все[sid] = заполнение;
            for (const к of Object.keys(все).slice(0, -50)) delete все[к];
            await хранилище.set("заполнениеДо", все);
          });
          // Точку движка меряем ТОЛЬКО по автоматическому сжатию: ручное бывает на любом заполнении — иначе порог уезжал
          // вниз, и приборы требовали «ЗАКРЫВАЙ СМЕНУ» на 45 тысячах (находка опровергателя 26.11).
          if (причина === "auto" && заполнение > 0 && окнаМоделей.has(sid)) {
            const модель = окнаМоделей.get(sid);
            модель.порог = Math.min(модель.порог, Math.max(1, Math.floor(заполнение * 0.9)));
          } else if (причина === "auto") {
            const точка = Math.max(заполнение, Number((await хранилище.get("порогСжатия"))?.точка) || 0);
            порогСжатия = Math.min(900_000, Math.round(точка * 0.9));
            await хранилище.set("порогСжатия", { точка, порог: порогСжатия, когда: new Date().toISOString() });
          }
        }
        const итоги = await выполнить("PreCompact", причина, { ...основаВхода(sid, "PreCompact", путь), trigger: причина, custom_instructions: "" });
        // Как у Claude Code (справка hooks, PreCompact): «When a PreCompact hook exits 0 and doesn't block, Claude Code uses
        // its stdout as instructions for the compaction summary» — иначе указание прибора («сохрани в сводке дословно…») пропадало
        // (находка опровергателя 25.11). Потолок тот же — 10 000 знаков на хук.
        const указание = итоги.filter((р) => р.код === 0).map((р) => обрезать(р.stdout.trim())).filter(Boolean).join("\n\n");
        if (указание) event.system.push({ type: "text", text: `Instructions for the compaction summary (stdout of the PreCompact hooks):\n${указание}` });
        if (безПаспорта()) {
          event.system.push({ type: "text", text: `Сохрани в сводке цель владельца, подтверждённое сделанное, результаты проверок и следующий шаг. Рабочая точка этого чата — ${рабочаяТочка(sid)}.` });
          лог("общее-сжатие", { папка, причина, sid: хвост(sid) });
        }
      } catch (х) {
        лог("compaction-исключение", { тип: String(х?.name ?? х) });
      }
    });

    // ── Stop: конец хода ───────────────────────────────────────────────────────────────────────────────────
    await хук("session", "experimental.idle", async (event) => {
      try {
        const sid = event.sessionID;
        const к = await корень(sid);
        if (к.агент) return; // у подагента Stop не свой (SubagentStop), как у Claude
        // Stop идёт всегда, и при живой фоновой работе — как у Claude Code: фон отдаётся полем background_tasks, а приборы
        // линий его не читают. Прежний пропуск («хук придёт снова») оставлял ход без сверки — находка опровергателя 25.11.
        const авторитетныйФон = фонПереходаOpenCode(event.background,sid);
        // A malformed neighbour makes the transfer unsafe. It does not hide a
        // confirmed job of this session or identify any ownerless task.
        const фоновые = Array.isArray(event.background) && /^ses_[A-Za-z0-9]{1,75}$/.test(sid)
          ? event.background.filter(v=>v && typeof v==="object" && !Array.isArray(v) && v.sessionID===sid)
          : [];
        try{фонРаботы?.idle(папка,sid,фоновые)}catch{}
        try { await переходСмены?.idle(sid, авторитетныйФон, false); }
        catch (error) { лог("переход-stop-учёт-сбой", { sid: хвост(sid), тип: String(error.name) }); }
        const м = await сообщенияОкна(sid);
        const путь = await стенограмма(sid, м);
        const последний = [...м].reverse().find((с) => с.type === "assistant");
        const текст = (последний?.content ?? []).filter((ч) => ч?.type === "text").map((ч) => ч.text).join("\n");
        const держаний = ДЕРЖАНИЯ.get(sid) ?? 0;
        const передачаКонтекста = !держаний && await переходСмены?.technicalStop?.(sid,авторитетныйФон) === true;
        const итоги = await выполнить("Stop", undefined, {
          ...основаВхода(sid, "Stop", путь),
          передачаКонтекста,
          stop_hook_active: держаний > 0,
          last_assistant_message: текст,
          background_tasks: фоновые.map((ф) => ({ id: String(ф.id ?? ф.sessionID ?? ""), description: String(ф.description ?? ф.command ?? "") })),
        });
        const причины = [];
        let неДержать = false;
        const упалМолча = [];
        for (const р of итоги) {
          const j = р.код === 0 || р.код === 2 ? разобратьJSON(р.stdout) : null; // иной код у Stop — не решение (справка hooks)
          if (р.код === 2) {
            // «JSON that sets continue: false: on events such as Stop… the field takes precedence over exit code 2, so Claude
            // ends its turn» (справка hooks): код 2 с таким ответом ход не держит (находка слепого ревизора 26.11).
            if (j?.continue === false) {
              неДержать = true;
              continue;
            }
            // «exits 2 with nothing on stdout and its stderr says a file is missing… non-blocking error» (справка hooks):
            // потерянный скрипт хука не держит ход по кругу — сверка просто не прошла, и модель об этом слышит
            if (!р.stdout.trim() && /No such file or directory/i.test(р.stderr)) {
              упалМолча.push(р.stderr.trim().split("\n")[0].slice(0, 160));
              continue;
            }
            причины.push(р.stderr.trim() || "хук Stop вернул код 2 без причины");
          }
          if (!j) continue;
          if (j.continue === false) неДержать = true;
          if (j.decision === "block") причины.push(String(j.reason ?? "") || "хук Stop держит ход без причины");
          // additionalContext на Stop продолжает ход так же, как block (справка, «Stop decision control»)
          const д = j.hookSpecificOutput?.additionalContext;
          if (typeof д === "string" && д && j.decision !== "block") причины.push(д);
        }
        // Фон бывает и у соседнего чата. Только SDK-снимок с явным владельцем,
        // без описания задачи и без самовольного возобновления остановленного хода.
        if (!неДержать && !держаний) {
          const ids = [...new Set(фоновые.filter(ф => ф?.sessionID === sid && typeof ф.id === "string" &&
            /^[a-zA-Z0-9_-]{1,96}$/.test(ф.id)).map(ф => ф.id))].slice(0, 5);
          if (ids.length) {
            const фон = "В ведомости OpenCode на момент Stop были фоновые задачи этого чата: " + ids.join(", ") +
              ". Для работы по поручению получи результат штатным инструментом либо укажи конкретный блокер.";
            if (причины.length) причины.push(фон);
            else if (!РАЗОВЫЙ.get(sid)?.includes(фон)) положитьРазово(sid, фон);
          }
        }
        if (!неДержать && !держаний && !упалМолча.length && Array.isArray(авторитетныйФон) && !авторитетныйФон.length) {
          const delivered = await переходСмены?.beforeStop?.(sid, async notice => {
            const text = [notice,...new Set(причины.filter(Boolean))].join("\n\n");
            ДЕРЖАНИЯ.set(sid, держаний + 1);
            await ctx.session.synthetic({sessionID:sid,text:обрезать("Stop hook feedback:\n"+text),
              description:"Хук Stop (протокол смены)",delivery:"queue",resume:true});
          });
          if (delivered) {
            if (delivered === "returned") ДЕРЖАНИЯ.set(sid, 0);
            лог("переход-доставка",{sid:хвост(sid),delivered});
            return;
          }
        }
        const причина = [...new Set(причины.filter(Boolean))].join("\n\n");
        if (упалМолча.length) положитьРазово(sid, `⚠️ Хук Stop не сработал — сверка конца хода не прошла: ${упалМолча.join("; ")}. Доложи владельцу и запиши строку в журнал смены.`);
        if (!причина || неДержать) {
          try { await переходСмены?.idle(sid, авторитетныйФон, стопРазрешаетПереход(итоги, держаний, причина, неДержать, авторитетныйФон), держаний > 0); }
          catch (error) { лог("переход-stop-учёт-сбой", { sid: хвост(sid), тип: String(error.name) }); }
          ДЕРЖАНИЯ.set(sid, 0);
          return;
        }
        if (ПОТОЛОК_ДЕРЖАНИЙ > 0 && держаний >= ПОТОЛОК_ДЕРЖАНИЙ) {
          лог("Stop-потолок", { sid: хвост(sid), держаний });
          // У Claude Code о снятом потолке человек видит строку; здесь ход кончится молча — скажем модели в следующем ходе
          положитьРазово(sid, `Сверка конца хода остановлена на потолке (${держаний} удержаний подряд): последнее её требование не исполнено. Скажи владельцу и разбери его сам.`);
          return;
        }
        ДЕРЖАНИЯ.set(sid, держаний + 1);
        await ctx.session.synthetic({ sessionID: sid, text: обрезать(`Stop hook feedback:\n${причина}`), description: "Хук Stop (протокол смены)", delivery: "queue", resume: true });
        лог("Stop-держит", { sid: хвост(sid), держаний: держаний + 1 });
      } catch (х) {
        лог("idle-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
      }
    });

    // ── Оболочка агента: совместимое окружение и прокси для Node ──────────────────────────────────────────
    await хук("shell", "create.before", (event) => {
      try {
        event.env.NODE_USE_ENV_PROXY = "1";
        event.env.CLAUDECODE = "1";
        event.env.CLAUDE_CODE_CHILD_SESSION = "1";
        // ⚠️ БЕЗ CLAUDE_PROJECT_DIR: у Claude Code её получают хуки и stdio-серверы MCP, но НЕ команды агента (справка
        // env-vars — там её нет в списке для Bash/PowerShell), и весь протокол на этом стоит: «в оболочке агента бывает
        // пуст» (zamok-vhoda.mjs:323), «задан, только когда прибор зовёт хук» (smena-sonentis.mjs:1708). С ней прибор,
        // запущенный пробой из песочницы, смотрит на НАСТОЯЩУЮ папку: 6 проб Сонентиса краснели и пояс ставил настоящую
        // метку входа (замер 25.11). Не добавлять мало: снять и унаследованную от сервера OpenCode (находка слепого ревизора 25.11).
        // OpenCode добавляет OPENCODE_SESSION_ID после этого хука. По одному тексту команды окно установить нельзя.
        for (const ключ of Object.keys(event.env)) {
          if (/^(CLAUDE_PROJECT_DIR|CLAUDE_CODE_SESSION_ID|CLAUDE_SESSION_ID|MONTAZH_TRANSKRIPT)$/i.test(ключ)) delete event.env[ключ];
        }
        // У Claude команды агента шли через Git Bash: curl, ssh и прочее из Git были под рукой (на них стоят smena.mjs,
        // самосверка, чтение базы). В оболочке OpenCode их нет — добавляем те же папки Git В КОНЕЦ пути этой команды;
        // системный PATH машины не трогаем.
        const путь = event.env.PATH ?? event.env.Path ?? process.env.PATH ?? process.env.Path ?? "";
        const кореньГита = кореньGit(найтиБаш(средаНастроек(папка)));
        // На Linux и macOS bash — из PATH, установки Git for Windows рядом нет: корень пуст, добавлять нечего. Прежде join(null, …)
        // падал — и падение выше по коду стоило команде номера окна (27.11: красный сторож на сервере проверок, Linux).
        const git = (кореньГита ? ["ucrt64", "mingw64", "usr"] : []).map((п) => join(кореньГита, п, "bin")).filter((п) => existsSync(п) && !путь.toLowerCase().includes(п.toLowerCase()));
        if (git.length) {
          const новый = [путь, ...git].filter(Boolean).join(delimiter);
          event.env.PATH = новый;
          event.env.Path = новый; // в Windows ключ живёт как «Path»: без этого побеждает старое значение
        }
        // ssh из Git запускает ProxyCommand (наш выход через прокси) оболочкой из SHELL; у Claude там был bash.
        const sshОболочка = оболочкаSsh(найтиБаш(средаНастроек(папка)));
        if (sshОболочка) event.env.SHELL = sshОболочка;
      } catch (х) {
        лог("оболочка-исключение", { тип: String(х?.name ?? х), сообщение: String(х?.message ?? "").slice(0, 200) });
      }
    });

    // ── Повод сжатия (auto/manual) — из событий ─────────────────────────────────────────────────────────────
    const стоп = new AbortController();
    if (ждёмПроектный) void (async () => {
      for (let попытка = 0; !стоп.signal.aborted && проектАктивен === null && попытка < 20; попытка += 1) {
        await new Promise(готово => setTimeout(готово, 100));
        await сверитьПроектный();
      }
    })();
    void (async () => {
      try {
        for await (const е of ctx.event.subscribe({ types: ["session.compaction.started", "session.execution.succeeded"], signal: стоп.signal })) {
          if (await сверитьПроектный()) continue;
          if (е.type === "session.compaction.started" && е.data?.sessionID) ПРИЧИНА_СЖАТИЯ.set(е.data.sessionID, е.data.reason === "manual" ? "manual" : "auto");
          if (е.type === "session.execution.succeeded" && переходСмены) {
            void переходСмены.completed(е).then(result => {
              if (result) лог("переход-результат", { sid: хвост(е.data?.sessionID), action: result.action, reason: result.reason });
            }).catch(error => лог("переход-исполнение-сбой", { тип: String(error.name) }));
          }
        }
      } catch (х) {
        if (!стоп.signal.aborted) лог("подписка-оборвалась", { тип: String(х?.name ?? х) });
      }
    })();
    return () => стоп.abort();
  },
};
