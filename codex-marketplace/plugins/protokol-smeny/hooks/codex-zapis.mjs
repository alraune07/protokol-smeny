import { createHash } from "node:crypto";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const UUID_ОКНА = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function путьФайла(путь) {
  return String(путь).startsWith("file:") ? fileURLToPath(путь) : String(путь);
}

function одинКорень(первый, второй) {
  return relative(realpathSync(путьФайла(первый)), realpathSync(путьФайла(второй))) === "";
}

function метаданные(файл) {
  const fd = openSync(файл, "r");
  try {
    const буфер = Buffer.alloc(1024 * 1024);
    const длина = readSync(fd, буфер);
    const конец = буфер.subarray(0, длина).indexOf(10);
    return конец < 0 ? null : JSON.parse(буфер.subarray(0, конец).toString("utf8"));
  } finally {
    closeSync(fd);
  }
}

/** Только собственная запись Codex: дата окна, точный номер и рабочая папка в session_meta. */
export function найдиЗаписьCodex({ сессия, cwd, окружение = process.env, дом = homedir() }) {
  const номер = String(сессия ?? "");
  const части = номер.match(UUID_ОКНА);
  if (!части || !cwd) return "";
  const времяОкна = Number.parseInt(части[1] + части[2], 16);
  const папкаЗаписей = resolve(окружение.CODEX_HOME || join(дом, ".codex"), "sessions");
  // Имя папки может быть по местной дате, а время в UUID — UTC.
  for (const день of [0, -1, 1]) {
    const дата = new Date(времяОкна + день * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "/");
    const папка = join(папкаЗаписей, дата);
    let файлы;
    try { файлы = readdirSync(папка, { withFileTypes: true }); } catch { continue; }
    for (const запись of файлы) {
      if (!запись.isFile() || !запись.name.startsWith("rollout-") || !запись.name.endsWith(`-${номер}.jsonl`)) continue;
      const файл = join(папка, запись.name);
      try {
        const м = метаданные(файл);
        if (м?.type === "session_meta" && м.payload?.id === номер && одинКорень(м.payload.cwd, cwd)) return файл;
      } catch { /* Файл может ещё записываться либо принадлежать другому окну. */ }
    }
  }
  return "";
}

/** Установщик Codex кладёт этот модуль в hooks/, рядом с собственными skills/ манифеста. */
function скилыУстановленногоПротокола() {
  const папка = dirname(fileURLToPath(import.meta.url));
  if (basename(папка) !== "hooks") return null;
  try {
    const манифест = JSON.parse(readFileSync(join(папка, "../.codex-plugin/plugin.json"), "utf8"));
    return манифест.name === "protokol-smeny" && манифест.skills === "./skills" ? resolve(папка, "../skills") : null;
  } catch {
    return null;
  }
}

/** Для отличающейся адаптации оба отпечатка подтверждает личный профиль Codex. */
function копияСкилаПодтверждена(проект, имя, копия, окружение, дом) {
  const оригинал = join(проект, ".claude", "skills", имя, "SKILL.md");
  if (relative(оригинал, realpathSync(оригинал)) !== "" || !lstatSync(оригинал).isFile()) return false;
  const исходник = readFileSync(оригинал);
  if (копия.equals(исходник)) return true;

  const профиль = окружение.CODEX_HOME || join(дом, ".codex");
  if (!isAbsolute(профиль)) return false;
  const физическийПрофиль = realpathSync(профиль);
  const отПроекта = relative(проект, физическийПрофиль);
  if (!отПроекта || (!isAbsolute(отПроекта) && отПроекта !== ".." && !отПроекта.startsWith(".." + sep))) return false;
  const реестр = join(физическийПрофиль, "skill-copies.json");
  const свойства = lstatSync(реестр);
  if (!свойства.isFile() || свойства.nlink !== 1 || relative(реестр, realpathSync(реестр)) !== "") return false;
  const { copies } = JSON.parse(readFileSync(реестр, "utf8"));
  if (!Array.isArray(copies)) return false;
  const записи = copies.filter(з => з?.skill === имя && typeof з.project === "string" &&
    isAbsolute(з.project) && relative(проект, з.project) === "");
  if (записи.length !== 1) return false;
  const sha256 = данные => createHash("sha256").update(данные).digest("hex");
  return записи[0].sourceSha256 === sha256(исходник) && записи[0].copySha256 === sha256(копия);
}

/** Связывает нативное событие чтения с исходником либо проверенной адаптацией. */
function доказательствоЧтенияCodex(строка, имя, корень, сессия, { окружение = process.env, дом = homedir(), точныйФайл } = {}, части = false) {
  if (!корень || !сессия || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(имя) ||
      строка?.type !== "event_msg" || строка.payload?.type !== "item_completed" ||
      строка.payload.thread_id !== сессия) return false;
  const вызов = строка.payload.item;
  if (вызов?.type !== "CommandExecution" || вызов.status !== "completed" || вызов.exit_code !== 0) return false;
  const [оболочка, флаг, команда] = Array.isArray(вызов.command) ? вызов.command : [];
  if (вызов.command?.length !== 3 || typeof команда !== "string" || !/(?:^|[\\/])(?:pwsh|powershell)(?:\.exe)?$/i.test(оболочка) || флаг !== "-Command") return false;
  let аргументы = команда.match(/^Get-Content[ \t]+([^\r\n]+)$/i)?.[1];
  if (!аргументы) return false;
  const диапазон = части ? /[ \t]+\|[ \t]+Select-Object[ \t]+-Skip[ \t]+(0|[1-9]\d{0,6})[ \t]+-First[ \t]+([1-9]\d{0,2})$/i.exec(аргументы) : null;
  if (диапазон) аргументы = аргументы.slice(0, диапазон.index);
  const путь = /(?:^|[ \t])-LiteralPath[ \t]+(?:'((?:''|[^'])+)'|"([^"`$]+)")(?=[ \t]|$)/i;
  const грубо = /(?:^|[ \t])-Raw(?=[ \t]|$)/i;
  const кодировка = /(?:^|[ \t])-Encoding[ \t]+UTF8(?=[ \t]|$)/i;
  const литерал = путь.exec(аргументы);
  const чтение = литерал?.[1]?.replaceAll("''", "'") ?? литерал?.[2];
  const флаги = аргументы.replace(путь, " ");
  if (!чтение || грубо.test(флаги) === Boolean(диапазон) || !кодировка.test(флаги)) return false;
  if (флаги.replace(грубо, " ").replace(кодировка, " ").trim()) return false;
  try {
    const рабочаяПапка = путьФайла(вызов.cwd);
    if (!одинКорень(корень, рабочаяПапка)) return false;
    const файл = realpathSync(resolve(рабочаяПапка, чтение));
    const проект = realpathSync(корень);
    const наПолке = полка => полка && relative(join(полка, имя, "SKILL.md"), файл) === "";
    const копияCodex = !точныйФайл && наПолке(join(проект, ".agents", "skills"));
    if (точныйФайл ? relative(точныйФайл, файл) !== "" :
      !копияCodex && !наПолке(join(проект, ".claude", "skills")) && !наПолке(скилыУстановленногоПротокола())) return false;
    if (!lstatSync(файл).isFile()) return false;
    const содержимое = readFileSync(файл);
    if (копияCodex && !копияСкилаПодтверждена(проект, имя, содержимое, окружение, дом)) return false;
    const переводСтрок = текст => String(текст ?? "").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
    const подлинник = переводСтрок(содержимое.toString("utf8"));
    const вывод = переводСтрок(вызов.aggregated_output);
    if (!точныйФайл && !подлинник.startsWith(`---\nname: ${имя}\n`)) return false;
    if (!диапазон) return подлинник.trimEnd() === вывод.trimEnd();
    // ReadAllLines (Get-Content без -Raw) не добавляет строку за последним переводом.
    const строки = подлинник.replace(/\n$/, "").split("\n");
    const от = Number(диапазон[1]);
    const до = Math.min(от + Number(диапазон[2]), строки.length);
    if (от >= до || строки.slice(от, до).join("\n") + "\n" !== вывод) return false;
    return { файл, отпечаток: createHash("sha256").update(содержимое).digest("hex"), от, до, всего: строки.length };
  } catch {
    return false;
  }
}

/** Принимает чтение с полным выводом одного завершённого события. */
export function чтениеСкилаCodex(строка, имя, корень, сессия, настройки) {
  return доказательствоЧтенияCodex(строка, имя, корень, сессия, настройки);
}

/** Один разбор записи после события смены. Диапазоны должны покрыть одну версию файла по порядку. */
export function читательСкилаCodex(корень, сессия, { после = 0, ...настройки } = {}) {
  let неполное = null;
  return (строка, имя) => {
    const когда = Date.parse(строка?.timestamp);
    if (!Number.isFinite(когда)) return false;
    const часть = доказательствоЧтенияCodex(строка, имя, корень, сессия, настройки, true);
    if (!часть) return false;
    if (часть === true) {
      неполное = null;
      return true;
    }
    // В нативном item_completed оба времени лежат в payload, отдельно от времени записи события.
    const { started_at_ms: начало, completed_at_ms: конец } = строка.payload;
    if (!Number.isSafeInteger(начало) || !Number.isSafeInteger(конец) ||
        начало <= после || начало > конец || конец > когда) {
      неполное = null;
      return false;
    }
    const продолжение = неполное && часть.файл === неполное.файл && часть.отпечаток === неполное.отпечаток &&
      часть.от === неполное.до && начало >= неполное.конец;
    if (часть.от !== 0 && !продолжение) {
      неполное = null;
      return false;
    }
    неполное = часть.до === часть.всего ? null : { ...часть, конец };
    return неполное === null;
  };
}

/** Hosted WebSearch не вызывает PostToolUse. Доказательство берём из событий самого Codex. */
export function мирИзЗаписиCodex({ сессия, cwd, turn, observe, observeDocs, подходитЗадание = () => true, окружение, дом }) {
  const пусто = { задание: 0, походы: [] };
  if (!UUID_ОКНА.test(String(сессия))) return пусто;
  const доверенная = найдиЗаписьCodex({ сессия, cwd, окружение, дом });
  // Используем подтверждённый session_meta путь, даже если хук передал другой путь или пропустил поле.
  if (!доверенная) return пусто;
  let fd;
  try {
    fd = openSync(доверенная, "r");
    const размер = fstatSync(fd).size;
    const длина = Math.min(размер, 16 * 1024 * 1024);
    const буфер = Buffer.alloc(длина);
    const прочитано = readSync(fd, буфер, 0, длина, размер - длина);
    const строки = буфер.subarray(0, прочитано).toString("utf8").split("\n");
    if (размер > длина) строки.shift();
    let задание = 0;
    const походы = [];
    const источники = [];
    for (const строка of строки) {
      if (!строка.includes('"item_completed"') || !/"(?:UserMessage|CommandExecution|web\.search|McpToolCall)"/.test(строка)) continue;
      let з;
      try { з = JSON.parse(строка); } catch { continue; }
      const п = з.payload;
      const когда = Date.parse(з.timestamp);
      if (з.type !== "event_msg" || п?.type !== "item_completed" || п.thread_id !== сессия || !когда) continue;
      const элемент = п.item;
      if (элемент?.type === "McpToolCall" && элемент.server === "context7" && элемент.status === "completed" &&
          (!turn || п.turn_id === turn) && typeof observeDocs === "function" && typeof элемент.id === "string")
        observeDocs({id:элемент.id,когда,tool:элемент.tool,args:элемент.arguments,result:элемент.result});
      if (элемент?.type==="CommandExecution" && typeof observe==="function" && turn && п.turn_id===turn &&
          элемент.source==="unified_exec_startup" && элемент.status==="completed" && элемент.exit_code===0 &&
          /^exec-[a-f0-9-]{36}$/i.test(элемент.id)&&Array.isArray(элемент.command)&&typeof элемент.aggregated_output==="string"&&
          элемент.command.length===3&&typeof элемент.command[2]==="string"&&элемент.command[2].length<=8192&&
          /^(?:node(?:\.exe)?|protokol-znaem)\s+/iu.test(элемент.command[2])&&
          typeof элемент.cwd==="string"&&элемент.cwd){
        const [bin,flag,command]=элемент.command;
        if(typeof bin!=="string"||!isAbsolute(bin)||!/^(-Command|-c)$/i.test(flag)||
          !/^(?:powershell|pwsh|bash|sh)(?:[.]exe)?$/i.test(basename(bin)))continue;
        try{if(!одинКорень(cwd,элемент.cwd))continue}catch{continue}
        observe({id:элемент.id,когда,command,output:элемент.aggregated_output,tool:/^(?:bash|sh)(?:[.]exe)?$/i.test(basename(bin))?'Bash':'PowerShell'});
        continue;
      }
      if (элемент?.type === "Extension" && элемент.kind === "web.search" && элемент.action?.type) {
        походы.push(когда);
        const action=элемент.action;
        if (["openPage","findInPage"].includes(action.type) && typeof action.url==="string") {
          try {
            const u=new URL(action.url);
            // Codex exposes a result reference, not an HTTP response.
            const confirmed=x=>!x?.error&&x?.ok!==false&&!x?.redirected&&
              [x?.finalUrl,x?.final_url,x?.responseURL].every(y=>y==null||new URL(y).href===u.href)&&
              [x?.code,x?.status,x?.statusCode].every(y=>y==null||y==='completed'||/^2\d\d$/.test(String(y)));
            const result=confirmed(элемент)&&confirmed(action)&&Array.isArray(элемент.results)&&элемент.results.some(r=>
              r?.type==="text_result"&&r.url===u.href&&confirmed(r)&&
              typeof r.snippet==="string"&&r.snippet.trim()&&
              !/^(?:error\b|failed\b|could not|not found|redirect|moved permanently|[345]\d\d\b)/i.test(r.snippet.trim()));
            if(result&&!элемент.error&&элемент.ok!==false&&u.protocol==="https:"&&!u.username&&!u.password)
              источники.push({когда,sourceHash:createHash("sha256").update(u.href).digest("hex")});
          } catch { /* No verified source for a non-URL event. */ }
        }
      }
      if (элемент?.type !== "UserMessage" || !Array.isArray(элемент.content)) continue;
      const текст = элемент.content.filter((ч) => ч.type === "text").map((ч) => ч.text).join(" ").trim();
      const служебное = /^<(?:hook_prompt|codex_delegation|cross-session-message|environment_context)\b/i.test(текст);
      if (служебное || (элемент.content.length === 1 && statusOnly(текст)) || (текст ? !подходитЗадание(текст) : !элемент.content.some((ч) => /image/i.test(ч.type)))) continue;
      задание = Math.max(задание, когда);
    }
    return источники.length ? { задание, походы, источники } : { задание, походы };
  } catch {
    return пусто;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}


export function statusOnly(value){
 return typeof value==="string" && /^(?:как дела|как ид[её]т работа|что по статусу|как продвигается работа|на каком этапе|что с прогрессом|какой статус|как успехи|где мы|что происходит|статус)\s*\?+$/iu.test(value.trim());
}
