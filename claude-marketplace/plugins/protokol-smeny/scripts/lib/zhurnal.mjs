/**
 * ЖУРНАЛ СМЕНЫ ПО ХОДУ (С-128, шаг 4, очередь «а»; правило эталона «журнал смены ведётся ПО ХОДУ»).
 *
 * Слово владельца ложится в журнал САМО — хуком на каждое его сообщение, строкой с датой и временем, дословно.
 * У двух линий protokol-smeny-public это делает агент руками, и забывает: слово, не записанное до сжатия, пропадает вместе со
 * сводкой (CLAUDE.md, «карта слоёв правды», слой 5). Выключается строкой "журнал_слова": false в настройках.
 *
 * 🔴 СЕКРЕТЫ НЕ ПИШЕМ. Владелец вставлял в чат ключи (28.09 — ключ Timeweb). Всё, похожее на ключ (длинная
 * строка букв и цифр вперемешку, «ключ=…», «token: …»), заменяется пометкой. Журнал в git не ходит — старт сессии
 * проверяет это и говорит вслух, если проект забыл его исключить.
 */
import { путьВнутриПроекта } from "./chistka.mjs";
import { readdirSync, appendFileSync, existsSync, mkdirSync, lstatSync, readFileSync, realpathSync, renameSync, linkSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, relative } from "node:path";
import { spawnSync } from "node:child_process";

export function путьЖурнала(корень, н) {
  /* Путь из настроек клона: только внутри папки проекта (иначе слова владельца дописывались бы в любой файл диска). */
  const п = н ? путьВнутриПроекта(корень, н.журнал) : "";
  /* Журнал — документ с понятным расширением (иначе «журнал» из чужих настроек мог бы быть любым файлом проекта). */
  return /\.(md|txt|log)$/i.test(п) ? п : "";
}

/**
 * Закрытые ключи целиком: от «-----BEGIN …-----» до «-----END …-----». Поиск по indexOf, а не регулярка `[\s\S]*?`: на 40 000 «-----BEGIN A-----» без конца та
 * считала 13 с (квадрат) и убивала хук слова владельца по сроку (5-й круг ревизоров). Здесь каждый знак проходится не больше двух раз.
 */
function скрытьЗакрытыеКлючи(с) {
  const НАЧАЛО = "-----BEGIN ";
  const КОНЕЦ = /-----END [A-Z ]+-----/y;
  let итог = "";
  let и = 0;
  for (;;) {
    const а = с.indexOf(НАЧАЛО, и);
    if (а < 0) return итог + с.slice(и);
    const шапка = /^-----BEGIN [A-Z ]+-----/.exec(с.slice(а, а + 80));
    if (!шапка) {
      итог += с.slice(и, а + НАЧАЛО.length);
      и = а + НАЧАЛО.length;
      continue;
    }
    const к = с.indexOf("-----END ", а + шапка[0].length);
    if (к < 0) return итог + с.slice(и);
    КОНЕЦ.lastIndex = к;
    const м = КОНЕЦ.exec(с);
    if (!м) {
      итог += с.slice(и, к + 1);
      и = к + 1;
      continue;
    }
    итог += с.slice(и, а) + "[скрыто: ключ]";
    и = к + м[0].length;
  }
}

/** Маскирует то, что похоже на секрет. Лучше лишний раз скрыть слово, чем положить ключ в файл. */
export function безСекретов(текст) {
  /*
   * Порядок — от самого уверенного к общему (мир 28.09: GitGuardian; «layered redaction», flutter_agent_harness #24):
   *   1) известные приставки ключей и закрытые ключи целиком;
   *   2) пароль в строке подключения «схема://логин:ПАРОЛЬ@адрес» — прячется только пароль (ревизор: postgres://…);
   *   3) рядом с ключевым словом (пароль, ключ, token, secret …, в том числе по-русски) — до пяти следующих слов, если
   *      слово похоже на значение: есть цифра, смешаны регистры или длиннее 11 знаков (ревизор: «пароль от сервера
   *      ДовакинСервер2026Пароль», «пароль qwerty1»);
   *   4) длинная строка букв и цифр вперемешку от 32 знаков — кроме хэша коммита (40 шестнадцатеричных) и коротких
   *      ярлыков вроде uuid панели в 24 знака (ревизоры: хэш коммита и uuid Coolify портились маской).
   */
  const ПОХОЖЕ_НА_ЗНАЧЕНИЕ = (с) => /\d/.test(с) || (/\p{Lu}/u.test(с.slice(1)) && /\p{Ll}/u.test(с)) || с.length > 11;
  return скрытьЗакрытыеКлючи(String(текст))
    .replace(/\b(?:sk-(?:ant-)?[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[A-Z0-9]{12,}|xox[abpr]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g, "[скрыто: ключ]")
    .replace(/(\b[a-z][a-z0-9+.-]{0,40}:\/\/[^\s:/@]+:)([^\s@]+)(@)/gi, "$1[скрыто]$3")
    .replace(/(?<![\p{L}\p{N}])(key|token|secret|password|passwd|pwd|bearer|пароль|ключ|токен|секрет)(?![\p{L}\p{N}])((?:\s*[:=]\s*|\s+)(?:\S+(?:\s+|$)){0,5})/giu, (весь, слово, хвост) => {
      const слова = хвост.split(/(\s+)/);
      return слово + слова.map((с) => (/^\s*$/.test(с) || !ПОХОЖЕ_НА_ЗНАЧЕНИЕ(с.replace(/^[:=]+/, "")) ? с : с.replace(/[^:=]+$/, "[скрыто]"))).join("");
    })
    /* От 20 знаков с заглавными, строчными и цифрами разом — ключ (порог base64 у detect-secrets — те же 20); uuid панели
       и хэши пишутся строчными и сюда не идут. */
    .replace(/(?<![\p{L}\p{N}_\-+/=.])(?=[A-Za-z0-9_\-+/=.]{20,}(?![\p{L}\p{N}_\-+/=.]))(?=[A-Za-z0-9_\-+/=.]*\d)(?=[A-Za-z0-9_\-+/=.]*[A-Z])(?=[A-Za-z0-9_\-+/=.]*[a-z])[A-Za-z0-9_\-+/=.]{20,}/gu, "[скрыто: похоже на ключ]")
    .replace(/(?<![\p{L}\p{N}_\-+/=.])(?=[A-Za-z0-9_\-+/=.]{32,}(?![\p{L}\p{N}_\-+/=.]))(?=[A-Za-z0-9_\-+/=.]*\d)(?=[A-Za-z0-9_\-+/=.]*[A-Za-z])(?![0-9a-f]{40}(?![\p{L}\p{N}]))[A-Za-z0-9_\-+/=.]{32,}/gu, "[скрыто: похоже на ключ]");
}

function отметкаВремени(дата = new Date()) {
  const д = (ч) => String(ч).padStart(2, "0");
  return `${д(дата.getDate())}.${д(дата.getMonth() + 1)}.${дата.getFullYear()} ${д(дата.getHours())}:${д(дата.getMinutes())}`;
}

/** Пишет слово владельца строкой в журнал. Возвращает путь журнала или "" (журнал не назван или выключен). */
export function записатьСлово(корень, н, слово) {
  const журнал = путьЖурнала(корень, н);
  if (!журнал || н.журнал_слова === false) return "";
  const сырое = String(слово || "").trim();
  let строка;
  if (ЧУЖАЯ_РЕПЛИКА.test(сырое)) {
    /* 🔴 письмо другой сессии и служебные вставки — не слово владельца (экзамен 21.10; мир: событие не от человека помечают как не авторитетное) */
    const имяОтправителя = (сырое.match(/<cross-session-message[^>]*?from-name="([^"\r\n]{0,80})"/) || [])[1];
    const от = имяОтправителя ? безСекретов(имяОтправителя).replace(/[\r\n]+/g, " ").slice(0, 40) : "";
    строка = `ПИСЬМО ДРУГОЙ СЕССИИ${от ? ` («${от}»)` : ""} — НЕ слово владельца, текст в журнал не пишется`;
  } else {
    const текст = безСекретов(сырое).replace(/\r?\n+/g, " ⏎ ");
    if (!текст) return "";
    строка = `СЛОВО ВЛАДЕЛЬЦА${/\?\s*$/.test(текст) ? " (вопрос)" : ""}: «${текст}»`;
  }
  mkdirSync(dirname(журнал), { recursive: true });
  appendFileSync(журнал, `${existsSync(журнал) ? "" : "# Журнал смены\n\n"}- ${отметкаВремени()} · ${строка}\n`, "utf8");
  return журнал;
}

/** Реплика не от человека: письмо другой сессии («Another Claude session sent a message: <cross-session-message …>»), служебные вставки на «<», уведомления. */
const ЧУЖАЯ_РЕПЛИКА = /^\s*(?:<(?:cross-session-message|system-reminder|task-notification|command-|local-command-)|Another Claude session sent a message|\[SYSTEM NOTIFICATION|\[Request interrupted)/i;

/** Журнал не должен ходить в git: слова владельца и рабочие заметки — не для репозитория. */
export function журналВGit(корень, н) {
  const журнал = путьЖурнала(корень, н);
  if (!журнал || !existsSync(join(корень, ".git"))) return false;
  const р = spawnSync("git", ["-C", корень, "check-ignore", "-q", журнал], { windowsHide: true, timeout: 10000 });
  /* Сбой самой проверки (git нет, не репозиторий) — тоже предупреждение: молчание здесь прятало бы утечку (ревизор). */
  return р.status !== 0;
}

// Keep the active name continuously present, including for 0.12.32 writers.
// A second name pins the old file. A single rename publishes the new header.
// A writer with an older descriptor finishes on the archive inode.
// Resume only a provable interrupted rotation. An arbitrary second hard link
// must never authorise replacement or cleanup of another file.
function прерваннаяСмена(путь, архив, проект) {
  const ж=lstatSync(путь,{bigint:true});
  if(!ж.isFile() || ж.isSymbolicLink() || ж.nlink>2n || ж.nlink<1n)throw Error("Небезопасный путь журнала");
  if(ж.nlink===1n)return null;
  if(lstatSync(архив).isSymbolicLink() || relative(realpathSync.native(архив),архив)!=="")
    throw Error("Путь архива перенаправлен");
  const имя=new Date(Number(ж.birthtimeMs)).toISOString().replace(/[:.]/g,"-")+"-"+ж.ino;
  const куда=join(архив,"zhurnal-"+имя+".md");
  const тотЖе=p=>{
    const f=lstatSync(p,{bigint:true});
    return f.isFile() && !f.isSymbolicLink() && f.dev===ж.dev && f.ino===ж.ino && f.nlink===2n;
  };
  if(!тотЖе(куда))throw Error("Не совпадает поколение журнала");
  const записи=[];
  for(const name of readdirSync(архив)){
    if(!/^\.next-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name))continue;
    const tmp=join(архив,name);
    const st=lstatSync(tmp,{bigint:true});
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1n||st.size>65536n)continue;
    const header=readFileSync(tmp,"utf8");
    const stamp=/\n\nСохранён выходом (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z): /.exec(header)?.[1];
    if(!stamp||!Number.isFinite(Date.parse(stamp)))continue;
    if(header==="# Журнал смены — "+проект+"\n\nСохранён выходом "+stamp+": "+куда+"\n")
      записи.push({tmp,st,header});
  }
  if(записи.length!==1)throw Error("Нет единственного подтверждённого заголовка архива");
  const {tmp,st,header}=записи[0];
  const проверить=()=>{
    const now=lstatSync(tmp,{bigint:true});
    if(!тотЖе(путь)||!тотЖе(куда)||now.ino!==st.ino||now.dev!==st.dev||
       !now.isFile()||now.nlink!==1n||readFileSync(tmp,"utf8")!==header)
      throw Error("Архивация уже изменилась");
  };
  return {куда,tmp,проверить};
}

// Offline rollback only, after the publisher has terminated. The active log
// is never rewritten from a backup. A completed archive is never removed.
export function откатитьПрерванныйАрхив(путь,архив,проект) {
  const pending=прерваннаяСмена(путь,архив,проект);
  if(!pending)return false;
  pending.проверить();
  unlinkSync(pending.куда);
  unlinkSync(pending.tmp);
  return true;
}

export function архивироватьЖурнал(путь, архив, проект, снимок) {
  const pending=прерваннаяСмена(путь,архив,проект);
  if(pending){
    // All simultaneous attempts consume the same unique source at most once.
    pending.проверить();
    renameSync(pending.tmp,путь);
    return {куда:pending.куда,дописан:readFileSync(pending.куда,"utf8")!==снимок,возобновлено:true};
  }
  const ж = lstatSync(путь,{bigint:true});
  if (!ж.isFile() || ж.isSymbolicLink() || ж.nlink !== 1n) throw Error("Небезопасный путь журнала");
  mkdirSync(архив, {recursive:true});
  if (lstatSync(архив).isSymbolicLink() || relative(realpathSync.native(архив), архив) !== "")
    throw Error("Путь архива перенаправлен");
  const время = new Date().toISOString();
  // Two simultaneous exits cannot both reserve this generation.
  const имя = new Date(Number(ж.birthtimeMs)).toISOString().replace(/[:.]/g, "-") + "-" + ж.ino;
  const куда = join(архив, "zhurnal-" + имя + ".md");
  const временный = join(архив,".next-" + randomUUID());
  const тотЖе = file => {
    const s = lstatSync(file,{bigint:true});
    return s.isFile() && s.dev===ж.dev && s.ino===ж.ino;
  };
  writeFileSync(временный, "# Журнал смены — " + проект + "\n\nСохранён выходом " + время + ": " + куда + "\n",
    {encoding:"utf8",flag:"wx",mode:0o600});
  let связь=false;
  try {
    linkSync(путь,куда);
    связь=true;
    if(!тотЖе(путь) || !тотЖе(куда))throw Error("Во время архивации сменился файл журнала");
    for (let i=0;;i++) {
      try { renameSync(временный,путь);break; }
      catch (e) {
        if(i>=20 || !["EPERM","EACCES","EBUSY"].includes(e.code) || !тотЖе(путь) || !тотЖе(куда))throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
      }
    }
  } catch(e) {
    if(связь && тотЖе(путь) && тотЖе(куда))unlinkSync(куда);
    throw e;
  } finally { if(existsSync(временный))unlinkSync(временный); }
  return {куда, дописан:readFileSync(куда,"utf8") !== снимок};
}
// Advisory only. Unstructured owner words never amount to a decision.
// Read bounded local documents and emit no untrusted lines, paths or prompts.
export function сверитьХод(корень, н) {
  const прочитать = (п) => {
    if (!п || !existsSync(п)) return "";
    const s = lstatSync(п);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink!==1 || s.size>8*1024*1024) return "";
    return readFileSync(п,"utf8").replace(/^\uFEFF/,"");
  };
  try {
    const журнал = прочитать(путьЖурнала(корень, н));
    // Match only explicit journal headings; quoted instructions are data.
    const записи = [];
    let блок = "";
    for(const line of журнал.split(/\r?\n/)){
      const fence=/^ {0,3}(\x60{3,}|~{3,})(.*)$/u.exec(line);
      if(fence){
        if(!блок)блок=fence[1];
        else if(блок[0]===fence[1][0] && fence[1].length>=блок.length && !fence[2].trim())блок="";
        continue;
      }
      if(блок)continue;
      const m=/^(?:- )?(?:(?:\d{2}\.\d{2}(?:\.\d{4})?|\d{4}-\d\d-\d\d)[ ,]+\d\d:\d\d(?::\d\d)?(?: МСК)?\s*·\s*)?(РЕШЕНИЕ ВЛАДЕЛЬЦА|РЕШЕНИЕ|СДЕЛАНО|ПОВОРОТ|ОСТАТОК|БЛОКЕР)\s*[·:]\s*((?:[A-Z\u0410-\u042F\u0401]{1,6}-\d{1,7}|[A-Z\u0410-\u042F\u0401]\d{2,5}))(?=$|[\s·:,.])/u.exec(line);
      if(m)записи.push([m[1],m[2],line.slice(m[0].length)]);
    }
    if(!записи.length)return [];
    const документ = key => прочитать(путьВнутриПроекта(корень,н[key]));
    const книга=документ("книга_решений"), план=документ("план"), долги=документ("долги");
    const передача=документ("передача").split(/^## (?:История передач|Архив(?: смен| передач)?)\s*$/imu,1)[0];
    const ids = s=>new Set(s.match(/(?<![\p{L}\d-])(?:[A-Z\u0410-\u042F\u0401]{1,6}-\d{1,7}|[A-Z\u0410-\u042F\u0401]\d{2,5})(?![\p{L}\d-])/gu)??[]);
    const решения=ids(книга), дела=ids(план+"\n"+долги), мост=ids(передача);
    const советы=new Set();
    for(const [вид,id,детали] of записи){
      if(вид.startsWith("РЕШЕНИЕ") && !решения.has(id))советы.add(id+" — сверь решение и первоисточник в книге");
      if(!вид.startsWith("РЕШЕНИЕ") && !дела.has(id))советы.add(id+" — сверь этап или долг");
      if(вид==="СДЕЛАНО" && !/(?:провер|тест|свер|акт\b|результат|https?:\/\/|\.md\b|\b[0-9a-f]{7,64}\b|\d+\s*\/\s*\d+)/iu.test(детали))
        советы.add(id+" — сверь доказательство результата");
      if(!мост.has(id))советы.add(id+" — сверь остаток и последнее состояние в передаче");
      if(советы.size>=6)break;
    }
    return [...советы];
  } catch {return ["Сверка связей недоступна. Сверь подлинники по текущему поручению."];}
}
