import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Node 24 realpathSync can throw EISDIR for a Windows extended drive
// path supplied by Desktop. Resolve the file itself before comparing roots.
function physicalCodexPath(value) {
  if (process.platform === "win32" && typeof value === "string" && /^\\\\\?\\[A-Za-z]:\\/.test(value))
    return realpathSync.native(value);
  return realpathSync(value);
}

let контрактЛиний = null;
try {
  const [линия, сдача] = await Promise.all([import("./liniya.mjs"), import("./sdacha-smeny.mjs").catch(() => import("./lib/sdacha-smeny.mjs"))]);
  контрактЛиний = { слово: линия.словоЛинии, путьСдачи: сдача.путьМеткиСдачи, свежа: сдача.меткаСвежее };
} catch { /* Самостоятельная обвязка без контрактов не принимает линейные квитанции. */ }

/** Сопоставляем события Codex с теми же входами, которые получают приборы Claude/OpenCode. */
export function входыПрибора(событие, { windows = process.platform === "win32" } = {}) {
  const вход = { ...событие, prompt_id: событие.prompt_id ?? событие.turn_id };
  if (["PostToolUse", "Stop", "PreCompact"].includes(вход.hook_event_name)) {
    const запись = строкиСвоегоОкна(вход);
    вход.памятьCodex = памятьCodex(вход, запись);
    вход.transcript_path = запись?.путь ?? "";
    if (запись && (вход.hook_event_name === "Stop" || (вход.памятьCodex && вход.памятьCodex.занято >= вход.памятьCodex.порог))) вход.границаCodex = границаПорогаCodex(вход, запись.путь);
    if (запись && вход.hook_event_name === "Stop") вход.словоВладельцаCodex = последняяГраницаCodex(запись.путь, вход.session_id, true);
    if (вход.hook_event_name === "Stop" && запись && вход.памятьCodex?.занято >= вход.памятьCodex?.порог) {
      // Проектный Stop идёт независимо от личного. Убираем лишь повтор совета
      // о пороге после подтверждённого создания, не выдавая метку полной сдачи.
      вход.передачаКонтекста = естьПреемник(вход);
    }
  }
  if (вход.tool_name === "Bash") {
    const оболочка = basename(String(вход.tool_input?.shell ?? "").replaceAll("\\", "/"));
    if (/^(?:pwsh|powershell)(?:\.exe)?$/i.test(оболочка) || (windows && !оболочка)) вход.tool_name = "PowerShell";
  }
  if (вход.tool_name !== "apply_patch") return [вход];
  const изменение = String(вход.tool_input?.command ?? "");
  const пути = [...new Set([...изменение.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): ([^\r\n]+)$/gm)]
    .map(м => resolve(вход.cwd, м[1])))];
  if (!пути.length) throw new Error("Codex не передал ни одной цели apply_patch");
  return пути.map(file_path => ({ ...вход, tool_name: "Edit", tool_input: { ...вход.tool_input, file_path } }));
}

function естьПреемник(input) {
  try {
    const cwd = realpathSync.native(input.cwd), dir = join(cwd, ".protokol/sostoyanie");
    return естьПреемникВКаталоге(input,cwd,dir);
  } catch { return false; }
}

export function естьПреемникВКаталоге(input,cwd,dir) {
  try {
    if (relative(dir,realpathSync.native(dir))) return false;
    return readdirSync(dir).filter(n => /^perehod-[0-9a-f]{64}\.json$/.test(n)).some(n => {
      try {
        const path=join(dir,n), stat=lstatSync(path);
        if (!stat.isFile() || stat.nlink!==1 || stat.size>16384) return false;
        const r=JSON.parse(readFileSync(path,"utf8"));
        return r.mode==="context" && r.client==="codex" && r.cwd===cwd && r.sourceID===input.session_id &&
          r.key===n.slice(8,-5) && r.exitAt>=Date.parse(input.словоВладельцаCodex) &&
          r.successorID && r.successorID!==r.sourceID && ["created","entered"].includes(r.phase);
      } catch {
        // A missing or unreadable neighbour cannot stand in for this transfer.
        return false;
      }
    });
  } catch { return false; }
}

export function запретПрибора(ответ) {
  return ответ?.decision === "block" || ответ?.hookSpecificOutput?.permissionDecision === "deny";
}

export function остатокСрока(дедлайн) {
  const остаток = Math.ceil(дедлайн - performance.now());
  if (остаток <= 0) throw new Error("Истёк общий срок проверки");
  return остаток;
}


/** Только сведения хоста. Вывод команды и слова пользователя/модели не описывают жизненный цикл процесса. */
export function фонИзСобытийCodex(строки, сессия, ход) {
  const задачи = new Map(), прежние = new Set();
  let этотХод = false;
  for (const строка of строки) {
    if (!строка.includes('"world_state"') && !строка.includes('"turn_context"') && !строка.includes('"event_msg"')) continue;
    let r;
    try { r = JSON.parse(строка); } catch { continue; }
    const p = r?.payload;
    if (r?.type === "event_msg" && ["turn_aborted", "turn_cancelled"].includes(p?.type) &&
        p.turn_id === ход && (!p.thread_id || p.thread_id === сессия)) return [];
    if (r?.type === "turn_context" || (r?.type === "event_msg" && p?.thread_id && p?.turn_id)) {
      const свой = p?.turn_id === ход && (!p.thread_id || p.thread_id === сессия);
      if (!свой) задачи.clear();
      этотХод = свой;
    }
    if (этотХод && r.type==="event_msg" && p?.type==="item_completed" && p.item?.type==="CommandExecution" && Number.isSafeInteger(p.item.exit_code)) {
      прежние.add(String(p.item.process_id)); задачи.delete(String(p.item.process_id));
    }
    if (!этотХод || r?.type !== "world_state" || typeof p?.full !== "boolean") continue;
    const список = p.state?.command_sessions?.sessions;
    if (!список || typeof список !== "object" || Array.isArray(список)) {
      if(p.full || список===null || p.state?.command_sessions===null) задачи.clear();
      continue;
    }
    if(p.full){
      for(const id of Object.keys(список))if(!задачи.has(id))прежние.add(id);
      for(const id of задачи.keys())if(String(список[id]?.session_id)!==id)задачи.delete(id);
    }
    for (const [id, задача] of Object.entries(список)) {
      if (!/^[1-9]\d{0,14}$/.test(id) || прежние.has(id)) continue;
      if (задача === null) { задачи.delete(id); continue; }
      if (!задача || typeof задача !== "object" || Array.isArray(задача) ||
          (задача.session_id != null && String(задача.session_id) !== id)) { задачи.delete(id); continue; }
      if (!задачи.has(id) && String(задача.session_id) !== id) continue;
      if (["Running","Exited"].includes(задача.status)) задачи.set(id,задача.status);
      else if (Object.hasOwn(задача,"status")) задачи.delete(id);
    }
  }
  return [...задачи].slice(0, 5);
}

export function строкиСвоегоОкна(вход) {
  let fd;
  try {
    let файл = вход.transcript_path;
    if (!файл) {
      const match = /^([a-f0-9]{8})-([a-f0-9]{4})-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.exec(вход.session_id);
      if (!match) return null;
      const время = parseInt(match[1] + match[2], 16);
      const кандидаты = [];
      for (const день of [0, -1, 1]) {
        const дата = new Date(время + день * 86400000).toISOString().slice(0, 10).replaceAll("-", "/");
        const каталог = resolve(process.env.CODEX_HOME || resolve(homedir(), ".codex"), "sessions", дата);
        let имена;
        try { имена = readdirSync(каталог); } catch (error) { if (error.code === "ENOENT") continue; return null; }
        const записи = имена.filter(n => n.startsWith("rollout-") && n.endsWith("-" + вход.session_id + ".jsonl"));
        кандидаты.push(...записи.map(имя => resolve(каталог, имя)));
        if (кандидаты.length > 1) return null;
      }
      if (кандидаты.length === 1) файл = кандидаты[0];
    }
    if (!файл) return null;
    const путь = physicalCodexPath(файл.startsWith("file:") ? fileURLToPath(файл) : файл);
    const хранилище = physicalCodexPath(resolve(process.env.CODEX_HOME || resolve(homedir(), ".codex"), "sessions"));
    const от = relative(хранилище, путь);
    if (!от || от === ".." || от.startsWith(".." + sep) || isAbsolute(от) || !путь.endsWith("-" + вход.session_id + ".jsonl")) return null;
    fd = openSync(путь, "r");
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    const заголовок = Buffer.alloc(Math.min(stat.size, 1024 * 1024));
    const н = readSync(fd, заголовок, 0, заголовок.length, 0);
    const конец = заголовок.subarray(0, н).indexOf(10);
    if (конец < 0) return null;
    const meta = JSON.parse(заголовок.subarray(0, конец).toString("utf8"));
    if (meta.type !== "session_meta" || meta.payload?.id !== вход.session_id ||
        relative(physicalCodexPath(meta.payload.cwd), physicalCodexPath(вход.cwd)) !== "") return null;
    const хвост = Buffer.alloc(Math.min(stat.size, 2 * 1024 * 1024));
    const начало = stat.size - хвост.length;
    const длина = readSync(fd, хвост, 0, хвост.length, начало);
    const строки = хвост.subarray(0, длина).toString("utf8").split("\n");
    if (начало) строки.shift();
    return { путь, строки };
  } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}

export function памятьCodex(вход, запись) {
  if (вход.permission_mode === "plan" || вход.continue === false ||
      ["cancelled", "canceled", "user_cancelled", "interrupted"].includes(вход.reason)) return null;
  const строки = (запись === undefined ? строкиСвоегоОкна(вход) : запись)?.строки;
  if (!строки) return null;
  let занято = null, окно = null, модель = null;
  let свойХод = true;
  for (const line of строки) {
    if (!/token_count|token_usage_record|context_compacted|"compacted"|"turn_context"/.test(line)) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    const p = r?.payload;
    if (r?.type === "compacted" || (r?.type === "event_msg" && p?.type === "context_compacted")) {
      занято = null; окно = null; модель = null;
    } else if (r?.type === "turn_context") {
      свойХод = !p?.thread_id || p.thread_id === вход.session_id;
      if (!свойХод || (модель && p?.model && p.model !== модель)) { занято = null; окно = null; }
      модель = p?.model ?? null;
    } else if (свойХод && r?.type === "event_msg" && p?.type === "token_count" &&
               (!p.thread_id || p.thread_id === вход.session_id)) {
      занято = p.info?.last_token_usage?.input_tokens;
      окно = p.info?.model_context_window;
    } else if (свойХод && r?.type === "token_usage_record" && p?.thread_id === вход.session_id &&
               (!p.session_id || p.session_id === вход.session_id)) {
      if (модель && p.model && p.model !== модель) окно = null;
      модель = p.model ?? модель;
      занято = p.usage?.input_tokens;
      if (p.model_context_window !== undefined) окно = p.model_context_window;
    }
  }
  if (!Number.isSafeInteger(занято) || занято < 0 || !Number.isSafeInteger(окно) || окно < 1) return null;
  return { занято, окно, порог: Math.max(1, Math.min(900000, Math.floor(окно * 0.9))) };
}

export function сообщениеФонаCodex(вход) {
  if (вход?.hook_event_name !== "Stop" || вход.stop_hook_active === true || вход.permission_mode === "plan" || вход.continue === false ||
      ["cancelled", "canceled", "user_cancelled", "interrupted"].includes(вход.reason) || !вход.turn_id ||
      typeof вход.transcript_path !== "string" || !вход.transcript_path || !вход.session_id) return "";
  const строки = строкиСвоегоОкна(вход)?.строки;
  if (!строки) return "";
  const фон = фонИзСобытийCodex(строки, вход.session_id, вход.turn_id);
  if (!фон.length) return "";
  return "Последняя ведомость Codex содержит процессы этого хода: " +
    фон.map(([id, статус]) => id + " (" + (статус === "Running" ? "выполнялся" : "завершился") + ")").join(", ") +
    ". Для относящейся к поручению работы получи итог штатным инструментом либо укажи конкретный блокер.";
}


export function сопровождатьИнструментCodex(итог, вход, { порогЗакрыт = false } = {}) {
  if (вход?.hook_event_name !== "PostToolUse" || вход.permission_mode === "plan" ||
      итог?.continue === false || запретПрибора(итог)) return итог;
  if (!порогЗакрыт) итог = напомнитьПорогCodex(итог, вход);
  if (!["exec_command", "write_stdin", "Bash"].includes(вход.tool_name)) return итог;
  const ответ = вход.tool_response;
  if (!ответ || typeof ответ !== "object" || !Number.isSafeInteger(ответ.session_id) ||
      ответ.session_id <= 0 || ответ.exit_code != null) return итог;
  const output = итог.hookSpecificOutput || {};
  if (output.hookEventName && output.hookEventName !== "PostToolUse") return итог;
  const hint = "Инструмент вернул идентификатор процесса " + ответ.session_id +
    ". Если поручению нужен итог этой команды, получи его через write_stdin до завершения хода. Для постоянно работающей службы проверь запрошенное состояние.";
  return { ...итог, hookSpecificOutput: { ...output, hookEventName: "PostToolUse",
    additionalContext: [output.additionalContext, hint].filter(Boolean).join("\n") } };
}

/** Резерв по доверенной стенограмме. Ни отправка предупреждения, ни копия не ставят квитанцию сдачи. */
export function снимокПорогаCodex(вход) {
  if (вход?.agent_id || вход?.permission_mode === "plan" || вход?.continue === false ||
      ["cancelled", "canceled", "user_cancelled", "interrupted"].includes(вход?.reason)) return null;
  const запись = строкиСвоегоОкна(вход);
  const память = памятьCodex(вход, запись);
  if (!память || память.занято < память.порог) return null;
  const hash = value => createHash("sha256").update(value).digest("hex");
  const cwd = physicalCodexPath(вход.cwd);
  const dir = resolve(cwd, ".codex-checkpoints");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (relative(dir, physicalCodexPath(dir)) !== "") throw new Error("Каталог снимка перенаправлен");
  const id = hash(вход.session_id);
  const point = resolve(dir, "zhurnal-codex-" + id + ".md");
  // Граница могла давно уйти за хвост счётчика. Ищем настоящее событие назад до начала файла.
  const boundary = границаПорогаCodex(вход, запись.путь);
  const snapshot = resolve(dir, "snimok-poroga-" + id + "-" + hash(boundary).slice(0, 12) + ".md");
  try {
    const s = lstatSync(snapshot);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1) throw new Error("Снимок не является отдельным файлом");
    return { путь: snapshot, память, эпоха: boundary, создан: false };
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  let pointText = "Личная рабочая точка на момент порога отсутствовала. Снимок неполон: немедленно сохрани цель и следующий шаг. Собственная стенограмма указана выше.";
  let source = null;
  try {
    const s = lstatSync(point);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > 1024 * 1024) throw new Error("Рабочая точка непригодна для снимка");
    pointText = readFileSync(point, "utf8");
    source = point;
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (!source) {
    const line = контрактЛиний?.слово(cwd) ?? "";
    const journal = line === "sonentis" || line === "сонентис" ? "zhurnal-smeny-sonentis.md"
      : line === "redaktum" || line === "редактум" ? "zhurnal-smeny.md" : null;
    if (journal) {
      const path = resolve(cwd, journal);
      try {
        const s = lstatSync(path);
        if (s.isFile() && !s.isSymbolicLink() && s.nlink === 1 && s.size <= 4 * 1024 * 1024) {
          const text = readFileSync(path, "utf8").slice(-128 * 1024);
          if (text.includes(вход.session_id)) { pointText = "Резерв проектного журнала (не квитанция сдачи):\n\n" + text; source = path; }
        }
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  const text = "# Автоматический резерв при превышении порога\n\n" +
    JSON.stringify({ когда: new Date().toISOString(), сессия: вход.session_id, cwd, ...память,
      эпоха: boundary, стенограмма: запись.путь, рабочаяТочка: point, источник: source,
      устаревшаяТочка: !!source && Number.isFinite(Date.parse(boundary)) && lstatSync(source).mtimeMs <= Date.parse(boundary),
      неполный: !source, сдачаПодтверждена: false }, null, 2) + "\n\n" + pointText;
  try { writeFileSync(snapshot, text, { flag: "wx", mode: 0o600 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  return { путь: snapshot, память, эпоха: boundary, создан: true };
}

function границаПорогаCodex(вход, transcript) {
  const compact = последняяГраницаCodex(transcript);
  let date = Date.parse(compact);
  try {
    const hash = value => createHash("sha256").update(value).digest("hex");
    const cwd = physicalCodexPath(вход.cwd);
    const home = process.env.CODEX_HOME || resolve(homedir(), ".codex");
    const events = resolve(home, "protokol-codex-data", hash(process.platform === "win32" ? cwd.toLowerCase() : cwd), hash(вход.session_id), "события.jsonl");
    const s = lstatSync(events);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > 4 * 1024 * 1024) throw new Error("Непригодный журнал событий");
    for (const line of readFileSync(events, "utf8").split("\n")) {
      let row; try { row = JSON.parse(line); } catch { continue; }
      if (row.сессия !== вход.session_id || (row.событие !== "PostCompact" &&
          !(row.событие === "SessionStart" && ["startup", "resume", "compact"].includes(row.источник)))) continue;
      const time = Date.parse(row.когда);
      if (Number.isFinite(time) && (!Number.isFinite(date) || time > date)) date = time;
    }
  } catch { /* Нет нативного журнала обёртки — остаётся граница своей стенограммы. */ }
  const cwd = physicalCodexPath(вход.cwd);
  const key = createHash("sha1").update(cwd.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()).digest("hex").slice(0, 12);
  const traces = [resolve(cwd, ".claude/sled-hooka-szhatiya.log")];
  if (контрактЛиний?.слово(cwd) === "sonentis") traces.push(resolve(dirname(контрактЛиний.путьСдачи("sonentis", homedir())), "sled-" + key + ".log"));
  for (const trace of traces) {
    try {
      const s = lstatSync(trace);
      if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > 4 * 1024 * 1024) continue;
      for (const line of readFileSync(trace, "utf8").split("\n")) {
        const [stamp, source, id] = line.trimEnd().split("\t");
        const time = Date.parse(stamp);
        if (id === вход.session_id && ["startup", "resume", "compact", "fork"].includes(source) &&
            Number.isFinite(time) && time <= Date.now() + 1000 && (!Number.isFinite(date) || time > date)) date = time;
      }
    } catch { /* Родной след этой линии отсутствует. */ }
  }
  return Number.isFinite(date) ? new Date(date).toISOString() : compact;
}

function последняяГраницаCodex(path, session = "", слово = false) {
  const fd = openSync(path, "r");
  try {
    let end = fstatSync(fd).size, suffix = "";
    while (end > 0) {
      const start = Math.max(0, end - 1024 * 1024), bytes = Buffer.alloc(end - start);
      readSync(fd, bytes, 0, bytes.length, start);
      const lines = (bytes.toString("utf8") + suffix).split("\n");
      suffix = start ? lines.shift() : "";
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!(слово ? /"user_message"|"UserMessage"/ : /"compacted"|"context_compacted"/).test(lines[i])) continue;
        let row; try { row = JSON.parse(lines[i]); } catch { continue; }
        if (слово) {
          const p = row.payload;
          if (row.type === "event_msg" && (!p?.thread_id || p.thread_id === session) &&
              (p?.type === "user_message" || (p?.type === "item_completed" && p.thread_id === session && p.item?.type === "UserMessage")) &&
              Number.isFinite(Date.parse(row.timestamp))) return row.timestamp;
          continue;
        }
        if (row.type === "compacted" || (row.type === "event_msg" && row.payload?.type === "context_compacted")) return String(row.timestamp ?? start + ":" + i);
      }
      end = start;
    }
    return слово ? "" : "startup";
  } finally { closeSync(fd); }
}

export function напомнитьПорогCodex(итог, вход) {
  if (вход?.hook_event_name !== "PostToolUse" || итог?.continue === false || запретПрибора(итог)) return итог;
  let снимок;
  try { снимок = снимокПорогаCodex(вход); }
  catch (error) { process.stderr.write("Резерв порога Codex не записан: " + error.message + "\n"); }
  if (!снимок) return итог;
  if (свояСдачаCodex(вход, снимок.эпоха)) return итог;
  const output = итог.hookSpecificOutput || {};
  if (output.hookEventName && output.hookEventName !== "PostToolUse") return итог;
  const hint = "Порог памяти превышен: " + снимок.память.занято + "/" + снимок.память.окно +
    ", порог " + снимок.память.порог + ". Автоматический резерв: " + JSON.stringify(снимок.путь) +
    ". Сохрани свежую цель, проверенное сделанное, решения, следующий шаг и блокеры в личной рабочей точке. " +
    "Затем пройди штатный скил выхода своей линии. В Codex прочти его SKILL.md штатным чтением файла, " +
    "не вызывай отсутствующий инструмент Skill. Резерв и отправка напоминания не означают сдачу. " +
    "Не начинай новую предметную работу; заверши доступные шаги закрытия, сохрани точный блокер, если выход удержан. " +
    "Отмена владельца и режим плана сохраняют приоритет.";
  return { ...итог, hookSpecificOutput: { ...output, hookEventName: "PostToolUse",
    additionalContext: [output.additionalContext, hint].filter(Boolean).join("\n") } };
}

/** Подавление подсказки — лишь по квитанции настоящего выхода своего UUID и проекта, не общей дате линии. */
function свояСдачаCodex(вход, epoch) {
  try {
    const cwd = physicalCodexPath(вход.cwd);
    const line = контрактЛиний?.слово(cwd);
    if (!["sonentis", "redaktum"].includes(line)) return false;
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(вход.session_id)) return false;
    const match = /^([a-f0-9]{8})-([a-f0-9]{4})-/i.exec(вход.session_id);
    const start = epoch === "startup" && match ? parseInt(match[1] + match[2], 16) : Date.parse(epoch);
    const word = Date.parse(последняяГраницаCodex(строкиСвоегоОкна(вход).путь, вход.session_id, true)) || 0;
    return Number.isFinite(start) && контрактЛиний.свежа(line, homedir(), Math.max(start, word), Date.now(), { сессия: вход.session_id, корень: cwd });
  } catch { return false; }
}

export function дополнитьИтогCodex(результат, вход) {
  if (результат?.continue === false || запретПрибора(результат)) return результат;
  const сообщение = сообщениеФонаCodex(вход);
  return сообщение ? { ...результат, systemMessage: [результат?.systemMessage, сообщение].filter(Boolean).join("\n") } : результат;
}

function запустить() {
  const [оболочка, команда] = process.argv.slice(2);
  const событие = JSON.parse(readFileSync(0, "utf8"));
  if (!оболочка || !команда || typeof событие.cwd !== "string" || typeof событие.session_id !== "string") {
    throw new Error("Неполный ввод хуков Codex");
  }
  const передИнструментом = событие.hook_event_name === "PreToolUse";
  const сверкаСонентиса = событие.hook_event_name === "Stop" && команда.includes("scripts/sverka-slov-sonentis.mjs");
  // Внешний хук Сонентиса ждёт 30 с. Оставляем 3 с на запуск адаптера и возврат ответа.
  const срок = сверкаСонентиса ? 27_000 : передИнструментом ? 12_000 : 15_000;
  const дедлайн = performance.now() + срок;
  let последнийВывод = "";
  const входы = входыПрибора(событие);
  for (const вход of входы) {
    const ответ = spawnSync(оболочка, ["-c", команда], {
      cwd: событие.cwd,
      env: { ...process.env, CLAUDE_PROJECT_DIR: событие.cwd, CLAUDE_CODE_SESSION_ID: событие.session_id },
      input: JSON.stringify(вход),
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      timeout: остатокСрока(дедлайн),
    });
    if (ответ.error || ответ.status === null) throw ответ.error ?? new Error("Процесс проверки оборвался");
    if (ответ.stderr) process.stderr.write(ответ.stderr);
    const вывод = ответ.stdout || "";
    let запрос;
    try { запрос = JSON.parse(вывод); } catch { /* Простое сообщение без вердикта. */ }
    if (запрос?.hookSpecificOutput?.permissionDecision === "ask" && передИнструментом) {
      запрос.hookSpecificOutput.permissionDecision = "deny";
      process.stdout.write(JSON.stringify(запрос));
      return;
    }
    if (ответ.status !== 0 || запретПрибора(запрос)) {
      if (вывод) process.stdout.write(вывод);
      process.exitCode = ответ.status !== 0 && передИнструментом ? 2 : ответ.status;
      return;
    }
    последнийВывод = вывод || последнийВывод;
  }
  // Только конечная сверка линии. Соседние приборы Stop сохраняют исходный вывод.
  const конец = событие.hook_event_name === "Stop" && /\bsverka-slov-(?:i-del|sonentis)\.mjs\b/.test(команда);
  const учёт = событие.hook_event_name === "PostToolUse" && /\b(?:uchet-deystviy|uchyot-del-sonentis)\.mjs\b/.test(команда);
  if (конец || учёт) {
    let прежний;
    try { прежний = JSON.parse(последнийВывод || "{}"); } catch { /* Свободный вывод оставляем как есть. */ }
    if (прежний && typeof прежний === "object" && !Array.isArray(прежний)) {
      const итог = конец ? дополнитьИтогCodex(прежний, входы[0]) : сопровождатьИнструментCodex(прежний, событие);
      if (итог !== прежний) последнийВывод = JSON.stringify(итог);
    }
  }
  if (последнийВывод) process.stdout.write(последнийВывод);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { запустить(); } catch (ошибка) {
    process.stderr.write(`Протокол Codex: ${ошибка.message}\n`);
    process.exitCode = 2;
  }
}
