/** Извлечение только управляющих полей собственной нативной стенограммы, без аккаунтов и env. */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { обычныйJSON, свидетельстваPortable } from "./perehod-portable.mjs";
import { legacyEntry, readLegacyExit } from "./perehod-legacy-receipts.mjs";
import { найтиНастройки } from "./nastroyki.mjs";
import { доводыПодготовкиGit } from "../git-podgotovka-codex.mjs";
import { порогПроекта } from "./porog.mjs";

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ?
  Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const stamp = value => { const n = Date.parse(value ?? ""); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
/** Читает существующие свидетельства lifecycle; не создаёт SessionStart и не правит следы.
 * Нативные compact и старт из session_meta дополнительно учитывает потоковый reader ниже.
 */
export function входПереходаCodex(input, { line = "", data = process.env.PLUGIN_DATA } = {}) {
  try {
    const cwd = realpathSync.native(input.cwd), id = input.session_id, hash = value => createHash("sha256").update(value).digest("hex");
    let epoch = 0;
    const text = file => {
      try { const s = lstatSync(file); return s.isFile() && !s.isSymbolicLink() && s.nlink === 1 && s.size <= 4 * 1024 * 1024 && relative(file, realpathSync.native(file)) === "" ? readFileSync(file, "utf8") : ""; } catch { return ""; }
    };
    const update = value => { const time = stamp(value); if (time > epoch && time <= Date.now() + 1000) epoch = time; };
    const home = process.env.CODEX_HOME || join(homedir(), ".codex");
    const base = data && isAbsolute(data) ? data : join(home, "protokol-codex-data");
    const events = join(base, hash(process.platform === "win32" ? cwd.toLowerCase() : cwd), hash(id), "события.jsonl");
    for (const row of text(events).split("\n")) {
      let r; try { r = JSON.parse(row); } catch { continue; }
      if (r.сессия === id && (r.событие === "PostCompact" || (r.событие === "SessionStart" && ["startup", "resume", "compact"].includes(r.источник)))) update(r.когда);
    }
    const traces = [join(cwd, ".claude/sled-hooka-szhatiya.log")];
    if (line === "sonentis") {
      const key = createHash("sha1").update(cwd.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase()).digest("hex").slice(0, 12);
      traces.push(join(homedir(), ".claude/otmetki-sonentis", "sled-" + key + ".log"));
    }
    for (const trace of traces) for (const row of text(trace).split("\n")) {
      const [at, source, session] = row.trimEnd().split("\t");
      if (session === id && ["startup", "resume", "compact"].includes(source)) update(at);
    }
    const montage = обычныйJSON(join(cwd, ".codex/montazh/state/sessions", id, "session.json"));
    if (montage?.session_id === id) update(montage.epoch);
    return { ...input, границаCodex: epoch ? new Date(epoch).toISOString() : undefined };
  } catch { return input; }
}
import {isDeepStrictEqual} from 'node:util';
export function ownerRequest(text,cwd){
 if(typeof text!=='string')return false
 const value=text.normalize('NFC').replace(/\s+/gu,' ').trim().toLowerCase()
 if(!value||value.length>2048)return false
 const [first,...tail]=value.split(/[.!]+(?: |$)/u)
 const rest=tail.join(' ').trim()
 // A follow-up about recording this permission must never become part of the tool prompt.
 if(rest&&!/^(?:и )?(?:запиши|закрепи|сохрани|добавь|запомни|прибей)(?: уже)?(?: в протоколе)?(?:, что)? (?:на такие переходы )?(?:мо[её] )?(?:постоянное )?(?:разрешение|согласие)(?: есть априори)?$/u.test(rest))return false
 const command=first.replace(/^(?:да[, ]+|пожалуйста[, ]+|давай[, ]+)+/u,'')
 const match=/^(?:(?:разрешаю|подтверждаю|можно|прошу) (?:создать|открыть)|создай|создавай|открой|открывай) (?:новое окно|новый чат)(?: проекта «([^«»\r\n]{1,100})»)?(?: (?:сейчас|здесь|в этом проекте))?(?: и (?:продолжай|продолжи|продолжить) (?:работу|задание|задачу))?$/u.exec(command)
 if(!match)return false
 if(!match[1])return true
 return basename(cwd).normalize('NFC').toLowerCase()===match[1]
}
function approvalEvents(rows,id,callID,expected,exitAt,cwd){
 let denied=0,approval=null,conflict=false,expired=0
 for(const row of rows){
   const p=row.payload,it=p?.item,at=Date.parse(row.timestamp)
   if(denied && at>denied && row.type==='compacted')expired=at
   if(denied && row.type==='event_msg' && ['turn_aborted','turn_cancelled'].includes(p?.type))approval=null
   if(row.type!=='event_msg'||p?.type!=='item_completed'||p.thread_id!==id||!it)continue
   if(it.type==='McpToolCall'&&it.server==='codex_app'&&it.tool==='create_thread'){
     if(it.id!==callID){if(at>=exitAt||denied)conflict=true;continue}
     const msg=it.error?.message
     if(denied||!Number.isSafeInteger(at)||at<exitAt||it.status!=='failed'||it.result!=null||
        it.duration?.secs!==0||it.duration?.nanos!==0||it.environmentId!=='local'||
        it.pluginId!=='codex-app-tools@openai-bundled'||!isDeepStrictEqual(it.arguments,expected)||
        typeof msg!=='string'||!msg.startsWith('This action was rejected due to unacceptable risk.\nReason: ')||
        !msg.includes('\nDo not bypass this rejection through a workaround or indirect execution.')||
        !msg.endsWith('ask for explicit approval only if completion requires the rejected action, after explaining its specific risk.'))return null
     denied=at
   }
   if(denied&&it.type==='UserMessage')approval=null
   if(denied&&at>denied&&it.type==='UserMessage'&&typeof it.client_id==='string'&&it.client_id&&
      it.content?.length===1&&it.content[0]?.type==='text'&&typeof it.id==='string'&&
      ownerRequest(it.content[0].text,cwd)){
      approval={denied,approved:at,message:it.id}
   }
 }
 // After compact the previous request expires permanently. Do not carry consent
 // or permit the old epoch to try again, even if a stale reader returns.
 return conflict?null:expired?{denied,expired}:approval
}
export function denialProof(input,record,expected){
 if(!record||record.client!=='codex'||record.mode!=='context'||record.phase!=='creating'||
    record.action!=='create'||!record.callID||record.successorID||!record.projectID||
    record.sourceID!==input.session_id||record.cwd!==realpathSync.native(input.cwd)||
    !Number.isSafeInteger(record.exitAt)||!/^[a-f0-9]{64}$/.test(record.key))return null
 const path=realpathSync.native(input.transcript_path)
 const root=realpathSync.native(join(process.env.CODEX_HOME||join(homedir(),'.codex'),'sessions'))
 const st=lstatSync(path)
 if(path!==record.sourceTranscript||!path.startsWith(root+sep)||!path.endsWith('-'+record.sourceID+'.jsonl')||
    !st.isFile()||st.nlink!==1)return null
 const rows=записи(path,true)
 try{
   const first=rows.next().value,m=first?.payload
   if(first?.type!=='session_meta'||m?.id!==record.sourceID||realpathSync.native(m.cwd)!==record.cwd||
      m.parent_thread_id||m.forked_from_id||m.attached_to_thread_id||typeof m.source!=='string')return null
   return approvalEvents(rows,record.sourceID,record.callID,expected,record.exitAt,record.cwd)
 }finally{rows.return()}
}
function relevant(prefix) {
  const types = [...prefix.matchAll(/"type"\s*:\s*"([^"\\]+)"/g)].map(m => m[1]);
  if (["session_meta", "turn_context", "world_state", "compacted"].includes(types[0])) return true;
  if (types[0] === "response_item") return types[1] === "function_call_output" ||
    (types[1] === "message" && !/"role"\s*:\s*"(?:assistant|developer|system)"/.test(prefix));
  if (types[0] === "event_msg") return ["token_count", "task_started", "turn_aborted", "turn_cancelled", "context_compacted", "thread_settings_applied", "error"].includes(types[1]) ||
    (types[1] === "item_completed" && (!types[2] || ["CommandExecution", "FileChange", "HookPrompt", "UserMessage"].includes(types[2])));
  return false;
}
/** История может быть сотни МБ. Держим только один ограниченный управляющий JSONL-элемент.
 * Большие reasoning/tool-output строки пропускаем потоково, а неизвестную огромную управляющую строку не принимаем.
 */
// Match the native history replacement by structure, not merely by its label.
// Only old tool audio and omitted internal reasoning may disappear. A change
// to the order, text, arguments, user messages or other output is a real reset.
function audioReplacement(before, data) {
  try {
    const after=data?.replacement_history;
    if(!Array.isArray(before) || !Array.isArray(after) || data.message!=="" ||
        data.compaction_response_id || !before.some(x=>x.type==="message" && x.role==="user"))return false;
    const ids=new Set(after.filter(x=>x.type==="reasoning").map(x=>x.id));
    if([...ids].some(x=>typeof x!=="string" || !x))return false;
    const visible=x=>x.type!=="reasoning" || ids.has(x.id);
    const old=before.filter(visible);
    if(old.length!==after.length)return false;
    const audio=p=>p?.type==="input_audio" && typeof p.audio_url==="string" &&
      /^data:audio\/[^,]+,.+/s.test(p.audio_url) && Object.keys(p).every(k=>k==="type"||k==="audio_url");
    const harmless=p=>!isDeepStrictEqual(p,{type:"input_text",text:""});
    let removed=false;
    for(let i=0;i<old.length;i++){
      const a=old[i], b=after[i];
      if(!a || !b || typeof a.type!=="string" || a.type!==b.type)return false;
      if(a.type==="reasoning"){
        if(!isDeepStrictEqual({content:null,...a},{content:null,...b}))return false;
        continue;
      }
      if(!["function_call_output","custom_tool_call_output"].includes(a.type) ||
         !Array.isArray(a.output) || !Array.isArray(b.output)){
        if(!isDeepStrictEqual(a,b))return false;
        continue;
      }
      if(!isDeepStrictEqual({...a,output:null},{...b,output:null}))return false;
      const x=a.output.filter(harmless),y=b.output.filter(harmless);
      if(x.length && x.every(audio) && isDeepStrictEqual(y,[{type:"input_text",text:"[Audio omitted to fit the combined audio limit.]"}])){
        removed=true;continue;
      }
      let j=0;
      for(const p of x){
        if(j<y.length && isDeepStrictEqual(p,y[j]))j++;
        else if(audio(p))removed=true;
        else return false;
      }
      if(j!==y.length)return false;
    }
    return removed;
  }catch{return false;}
}

function* записи(file, review=false, checkAudio=false) {
  let history=checkAudio?[]:null, historyBytes=0;
  const needed=prefix=>history!==null || keep(prefix);
  const keep = text => relevant(text) || (review && text.includes('"type":"McpToolCall"') && text.includes('"type":"item_completed"'));
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size, chunk = Buffer.alloc(65536);
    let offset = 0, parts = [], length = 0, prefix = Buffer.alloc(0), skip = false, oversized = false;
    while (offset < size) {
      const count = readSync(fd, chunk, 0, Math.min(chunk.length, size - offset), offset); if (!count) throw new Error("Native log changed while reading");
      offset += count; let start = 0;
      while (start < count) {
        const found = chunk.indexOf(10, start), end = found >= 0 && found < count ? found : count;
        const piece = chunk.subarray(start, end);
        if (prefix.length < 8192) prefix = Buffer.concat([prefix, piece.subarray(0, 8192 - prefix.length)]);
        if (prefix.length >= 8192 && !needed(prefix.toString("utf8"))) { skip = true; parts = []; }
        if (!skip && !oversized) {
          length += piece.length;
          // A compacted event embeds replacement_history. Its body can be
          // large; retain the ordinary limit for every other control type.
          const largeBoundary = length > 8 * 1024 * 1024 && /^\s*\{"timestamp":"[^"]{1,40}",(?:"ordinal":\d+,)?"type":"compacted","payload":\{/.test(prefix.toString("utf8"));
          if(length>8*1024*1024 && history!==null && !keep(prefix.toString("utf8"))){
            history=null;skip=true;parts=[];
          }
          if (length > (largeBoundary ? 64 : 8) * 1024 * 1024) { oversized = true; parts = []; }
          else parts.push(Buffer.from(piece));
        }
        if (end < count) {
          if (needed(prefix.toString("utf8"))) {
            if (oversized) throw new Error("Native control record exceeds bounded parser");
            if (!skip && length) {
              const row = JSON.parse(Buffer.concat(parts, length).toString("utf8"));
              if (length > 8 * 1024 * 1024 && (row.type !== "compacted" || !stamp(row.timestamp))) throw new Error("Invalid compacted record");
              if(checkAudio && row.type==="compacted"){
                const same=stamp(row.timestamp)>0 && audioReplacement(history,row.payload);
                history=Array.isArray(row.payload?.replacement_history)?row.payload.replacement_history.slice():null;
                historyBytes=length;
                if(!same)yield row;
              }else{
                if(history!==null && row.type==="response_item"){
                  historyBytes+=length;
                  if(historyBytes>80*1024*1024 || history.length>=50000)history=null;
                  else history.push(row.payload);
                }
                if(keep(prefix.toString("utf8")))yield row;
              }
            }
          }
          parts = []; length = 0; prefix = Buffer.alloc(0); skip = false; oversized = false;
        }
        start = end + 1;
      }
    }
    if (prefix.length) throw new Error("Native log has an incomplete last record");
  } finally { closeSync(fd); }
}
/** Только известная синхронная подготовка перед последней штатной сдачей.
 * Произвольный shell-код, запуск worker, подстановки и хвост после сдачи не принимаются.
 */
function подготовкаПередСдачейCodex(command, cwd, id, projectTrusted) {
  if (/[\r\n;&|<>`$(){}#]/.test(command)) return false;
  const tokens = command.match(/"[^"\r\n]*"|'[^'\r\n]*'|[^\s"']+/g) ?? [];
  if (command.replace(/"[^"\r\n]*"|'[^'\r\n]*'|[^\s"']+/g, "").trim()) return false;
  const args = tokens.map(t => /^["']/.test(t) ? t.slice(1, -1) : t);
  const binary = args.shift();
  // A raw git exit cannot prove hook errors or background descendants. Only
  // the package's own tree-waiting, Trace2-verifying instrument is accepted.
  if (/^node(?:\.exe)?$/i.test(binary ?? "")) {
    try {
      const script = realpathSync.native(resolve(cwd, args.shift() ?? ""));
      if (script === realpathSync.native(fileURLToPath(new URL("../git-podgotovka-codex.mjs", import.meta.url)))) return доводыПодготовкиGit(args);
      const allowed = [fileURLToPath(new URL("../proverki.mjs", import.meta.url)),
        ...(projectTrusted ? [join(cwd, "scripts/storozha.mjs"), join(cwd, "scripts/storozha-sonentis.mjs")] : [])]
        .flatMap(p => { try { return [realpathSync.native(p)]; } catch { return []; } });
      return args.length === 0 && allowed.includes(script);
    } catch { return false; }
  }
  if (projectTrusted && /^npm(?:\.cmd|\.exe)?$/i.test(binary ?? "") && args.length === 2 && args[0] === "run" && args[1] === "storozha") {
    const scripts = обычныйJSON(join(cwd, "package.json"), 1024 * 1024)?.scripts;
    return typeof scripts?.storozha === "string" && !scripts.prestorozha && !scripts.poststorozha &&
      подготовкаПередСдачейCodex(scripts.storozha, cwd, id, true);
  }
  if (projectTrusted && /^python(?:3(?:\.13)?)?(?:\.exe)?$/i.test(binary ?? "")) {
    if (args[0] === "-X" && args[1] === "utf8") args.splice(0, 2);
    try {
      return realpathSync.native(resolve(cwd, args.shift() ?? "")) === realpathSync.native(join(cwd, ".codex/montazh/montazh.py")) &&
        JSON.stringify(args) === JSON.stringify(["--session", id, "end", "--sdayu"]);
    } catch { return false; }
  }
  return false;
}
// No evaluation or expansion. Only literal local paths and the exact session
// identifier may precede the installed script. A pipeline masks its exit code.
function простойВыходPS(text, id) {
  const values = new Map();
  let rest = text.trim();
  while (rest.startsWith("$")) {
    const m = /^\$(env:PYTHONIOENCODING|env:PYTHONDONTWRITEBYTECODE|sid|id|plug|pl|py|st|d|vc|cp)[ \t]*=[ \t]*'([a-zA-Zа-яА-ЯёЁ0-9 ._:\/\\-]+)'[ \t]*;\s*/u.exec(rest);
    if (!m || values.has(m[1])) return false;
    if (m[1] === "env:PYTHONIOENCODING" ? m[2] !== "utf-8" :
        m[1] === "env:PYTHONDONTWRITEBYTECODE" ? m[2] !== "1" :
        ["sid", "id"].includes(m[1]) ? m[2] !== id : !isAbsolute(m[2])) return false;
    values.set(m[1], m[2]);
    rest = rest.slice(m[0].length);
  }
  const m = /^node(?:\.exe)?[ \t]+"\$(plug|pl)\/scripts\/vyhod\.mjs"[ \t]+--сессия[ \t]+\$(sid|id)[ \t]+--сдаю$/.exec(rest);
  if (!m || values.get(m[2]) !== id || !values.has(m[1])) return false;
  return realpathSync.native(join(values.get(m[1]), "scripts/vyhod.mjs")) ===
    realpathSync.native(fileURLToPath(new URL("../vyhod.mjs", import.meta.url)));
}
/** Не приравниваем произвольную оболочку со словом vyhod к штатному выходу. */
export function штатнаяКомандаВыходаCodex(command, cwd, id, projectTrusted = false) {
  try {
    let text = command, powerShell = false;
    if (Array.isArray(command)) {
      const shell = basename(String(command[0]).replaceAll("\\", "/")).toLowerCase();
      if (/^(?:pwsh|powershell|bash|sh|cmd)(?:\.exe)?$/.test(shell)) {
        const index = command.findIndex(a => ["-command", "-c", "-lc", "/c"].includes(String(a).toLowerCase()));
        if (index < 0 || index !== command.length - 2) return false;
        powerShell = /^(?:pwsh|powershell)(?:\.exe)?$/.test(shell) && command.slice(1, index).every(arg =>
          ["-noprofile", "-nologo", "-noninteractive"].includes(String(arg).toLowerCase()));
        text = command[index + 1];
      } else text = command.map(x => JSON.stringify(String(x))).join(" ");
    }
    if (typeof text !== "string" || text.length > 8192) return false;
    if (powerShell && text.trim().startsWith("$")) return простойВыходPS(text, id);
    if (/[\r\n]/.test(text)) {
      // Bash/sh escapes and cmd continuations have different parsing rules.
      // Accept only the observed native PowerShell sequence, never a guessed shell.
      if (!powerShell) return false;
      const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      if (!lines.length || !штатнаяКомандаВыходаCodex(lines.at(-1), cwd, id, projectTrusted)) return false;
      const preparation = lines.slice(0, -1);
      if (preparation.length % 2 !== 0) return false;
      for (let index = 0; index < preparation.length; index += 2) {
        if (!подготовкаПередСдачейCodex(preparation[index], cwd, id, projectTrusted) ||
            preparation[index + 1].replace(/\s+/g, " ").toLowerCase() !== "if (-not $?) { exit 1 }; if ($lastexitcode -ne 0) { exit $lastexitcode }") return false;
      }
      return true;
    }
    const tokens = text.match(/"[^"\r\n]*"|'[^'\r\n]*'|[^\s"']+/g) ?? [];
    if (text.replace(/"[^"\r\n]*"|'[^'\r\n]*'|[^\s"']+/g, "").trim()) return false;
    const args = tokens.map(t => /^["']/.test(t) ? t.slice(1, -1) : t);
    if (args[0] === "&") args.shift();
    if (args.some(t => /[\r\n;&|<>`]/.test(t))) return false;
    const executable = String(args.shift()).replaceAll("\\", "/");
    const binary = basename(executable).toLowerCase();
    if (binary === "protokol-vyhod") {
      const wrapper = fileURLToPath(new URL("../../bin/protokol-vyhod", import.meta.url));
      const isStock = executable === "protokol-vyhod" ||
        realpathSync.native(resolve(cwd, executable)) === realpathSync.native(wrapper);
      return isStock && JSON.stringify(args) === JSON.stringify(["--сессия", id, "--сдаю"]);
    }
    if (projectTrusted && /^npm(?:\.cmd|\.exe)?$/.test(binary)) {
      const [action, script, ...rest] = args;
      if (action !== "run" || !["vyhod", "vyhod-son"].includes(script)) return false;
      const scripts = обычныйJSON(join(cwd, "package.json"), 1024 * 1024)?.scripts;
      const body = scripts?.[script];
      if (typeof body !== "string" || !/^node(?:\.exe)?\s+/i.test(body) || scripts["pre" + script] || scripts["post" + script]) return false;
      if (rest[0] === "--") rest.shift();
      return штатнаяКомандаВыходаCodex(body + " " + rest.join(" "), cwd, id, true);
    }
    if (/^node(?:\.exe)?$/.test(binary)) {
      const script = realpathSync.native(resolve(cwd, args.shift() ?? ""));
      const allowed = [fileURLToPath(new URL("../vyhod.mjs", import.meta.url)),
        ...(projectTrusted ? [join(cwd, "scripts/smena-vyhod.mjs"), join(cwd, "scripts/smena-vyhod-sonentis.mjs")] : [])]
        .flatMap(p => { try { return [realpathSync.native(p)]; } catch { return []; } });
      if (!allowed.includes(script)) return false;
      const normalized = [...args];
      const session = normalized.indexOf("--сессия");
      if (session >= 0) { if (normalized[session + 1] !== id) return false; normalized.splice(session, 2); }
      return normalized.length === 1 && normalized[0] === "--сдаю";
    }
    if (projectTrusted && /^python(?:3(?:\.13)?)?(?:\.exe)?$/.test(binary)) {
      if (args[0] === "-X" && args[1] === "utf8") args.splice(0, 2);
      const script = realpathSync.native(resolve(cwd, args.shift() ?? ""));
      const operations = [["--session", id, "end", "--sdayu"], ["--session", id, "mt", "zhurnal", "--sdat"], ["--session", id, "mt", "--", "zhurnal", "--sdat"]];
      return script === realpathSync.native(join(cwd, ".codex/montazh/montazh.py")) && operations.some(operation => JSON.stringify(operation) === JSON.stringify(args));
    }
  } catch { /* неизвестный исход не подтверждает штатный выход */ }
  return false;
}
/** A held compound exit gets model-visible feedback, never a create permission. */
export function неподтверждённаяПодготовкаCodex(command, cwd, id, projectTrusted = false) {
  if (!Array.isArray(command)) return false;
  const index = command.findIndex(a => ["-command", "-c", "-lc", "/c"].includes(String(a).toLowerCase()));
  const text = command[index + 1];
  if (index < 0 || typeof text !== "string" || text.length > 8192) return false;
  if (/(?:vyhod\.mjs|montazh\.py)[^\r\n]*(?:--сдаю|--sdat|--sdayu)(?:\s|[|;]|$)/u.test(text) &&
      !штатнаяКомандаВыходаCodex(command, cwd, id, projectTrusted)) return true;
  if (!/[\r\n]/.test(text)) return false;
  const lines = text.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  return lines.length > 1 && штатнаяКомандаВыходаCodex(lines.at(-1), cwd, id, projectTrusted) &&
    !штатнаяКомандаВыходаCodex(command, cwd, id, projectTrusted);
}

// Native transcripts and read_thread spell the same attachment differently.
// Preserve the order and boundaries of every part, without storing the text.
export function amendmentDigest(parts) {
  if(!Array.isArray(parts)||!parts.length)return null;
  const items=[];
  for(const x of parts){
    if(!x||x.truncated)return null;
    if(x.type==="text"&&typeof x.text==="string")items.push(["text",x.text]);
    else if(["local_image","localImage"].includes(x.type)&&typeof x.path==="string"&&x.path)
      items.push(["local_image",x.path]);
    else return null;
  }
  return createHash("sha256").update(JSON.stringify(items)).digest("hex");
}
export function отпечатокПравCodex(context, id, meta = {}) {
  if (!context?.permission_profile || !context.approval_policy || !context.approvals_reviewer ||
      !Array.isArray(meta.runtime_workspace_roots)) return null;
  // Older Desktop logs omit the preset name. Normalize only the exact
  // observed policy for comparison. No setting is applied to either window.
  const legacy = context.active_permission_profile == null && context.permission_profile.type === "disabled" &&
    Object.keys(context.permission_profile).length === 1 && context.sandbox_policy?.type === "danger-full-access" &&
    Object.keys(context.sandbox_policy).length === 1 && context.approval_policy === "never" &&
    context.approvals_reviewer === "user" && context.file_system_sandbox_policy == null;
  if (!context.active_permission_profile?.id && !legacy) return null;
  const normalize = value => {
    if (typeof value === "string") {
      const path = value.replaceAll("\\", "/").replace(/^\/\/\?\//, "");
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return path.replace(new RegExp("/\\.codex/visualizations/\\d{4}/\\d{2}/\\d{2}/" + escaped + "(?=/|$)", "i"), "/.codex/visualizations/<own-session>");
    }
    if (Array.isArray(value)) return value.map(normalize);
    return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v)])) : value;
  };
  return createHash("sha256").update(JSON.stringify(canonical(normalize({
    profile: context.permission_profile, active: context.active_permission_profile ?? { id: ":danger-full-access" },
    approval: context.approval_policy, reviewer: context.approvals_reviewer,
    sandbox: context.sandbox_policy, filesystem: context.file_system_sandbox_policy,
    runtimeWorkspaceRoots: meta.runtime_workspace_roots,
  })))).digest("hex");
}

export function порогПереходаCodex(cwd, { projectTrusted = false } = {}) {
  const cfg = найтиНастройки(cwd);
  if (cfg.есть) return !cfg.ошибка && realpathSync.native(cfg.корень) === cwd ? { ceiling: порогПроекта(cfg.настройки), fraction: 0.9 } : { blocked: true };
  if (projectTrusted && existsSync(join(cwd, ".codex/montazh/montazh.py"))) {
    const config = обычныйJSON(join(cwd, "ПРОТОКОЛ_МОНТАЖА/nastroyki.json"));
    return Number.isSafeInteger(config?.porog_tokenov) && config.porog_tokenov > 0 ? { ceiling: config.porog_tokenov, fraction: 0.88 } : { blocked: true };
  }
  return { ceiling: 900000, fraction: 0.9 };
}

export function прочестьОкноПереходаCodex(input, { home = process.env.CODEX_HOME || join(homedir(), ".codex"), threshold = { ceiling: 900000, fraction: 0.9 }, identityOnly = false, since = null } = {}) {
  let rows;
  try {
    if (threshold.blocked || !Number.isSafeInteger(threshold.ceiling) || threshold.ceiling < 1 || ![0.88, 0.9].includes(threshold.fraction)) return null;
    const id = input.session_id;
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) || !isAbsolute(input.cwd) || !isAbsolute(input.transcript_path ?? "")) return null;
    const cwd = realpathSync.native(input.cwd), path = realpathSync.native(input.transcript_path), root = realpathSync.native(join(home, "sessions"));
    const rel = relative(root, path), stat = lstatSync(path);
    if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep) || !path.endsWith("-" + id + ".jsonl") ||
        !stat.isFile() || stat.nlink !== 1 || stat.size < 1) return null;
    const montage=!identityOnly && existsSync(join(cwd,".codex/montazh/montazh.py"));
    rows = записи(path,false,montage); const meta = rows.next().value;
    if (meta.type !== "session_meta" || meta.payload?.id !== id || realpathSync.native(meta.payload.cwd) !== cwd) return null;
    const m = meta.payload;
    if ((m.source && typeof m.source !== "string") || m.parent_thread_id || m.forked_from_id || m.attached_to_thread_id) return null;
    let epochAt = Math.max(stamp(m.timestamp ?? meta.timestamp), stamp(input.границаCodex)), thresholdAt = 0, lastUserAt = 0, lastWriteAt = 0, control = null;
    let deliveryAt=0, deliveryCount=0;
    let used = null, window = null, background = null, cancelled = false, limited = false, delivery = null, lastCommand = null, toolCommand = null, toolChange = null;
    let runtimeRoots = m.runtime_workspace_roots, providerID = m.model_provider;
    let commandState = null, lastWritePath = null, lowAt = 0, ownerAt = 0, cancelledAt=0, undatedStop=false;
    let pendingUser = null, beforeThreshold = null;
    const amendments = [];
    let unmatched = 0, incomplete = false, sealedUserAt = null;
    for (const row of rows) {
      const p = row.payload ?? {}, at = stamp(row.timestamp);
      if (since && at > since && sealedUserAt === null)
        sealedUserAt = Math.max(lastUserAt,pendingUser?.at??0);
      if (row.type === "compacted" || (row.type === "event_msg" && p.type === "context_compacted")) {
        if (at >= epochAt) { epochAt = at; thresholdAt = 0; used = null; window = null; }
      }
      if (row.type === "turn_context") {
        if (p.cwd && realpathSync.native(p.cwd) !== cwd) return null;
        if (control?.model && p.model !== control.model) { thresholdAt = 0; used = null; window = null; }
        control = p;
      }
      if (row.type === "event_msg" && p.type === "thread_settings_applied" && (!p.thread_id || p.thread_id === id)) {
        const settings = p.thread_settings;
        if (!settings || typeof settings !== "object") return null;
        if (settings.cwd && realpathSync.native(settings.cwd) !== cwd) return null;
        if ((settings.model && control?.model && settings.model !== control.model) ||
            (settings.model_provider_id && settings.model_provider_id !== providerID)) { thresholdAt = 0; used = null; window = null; }
        if (Object.hasOwn(settings, "runtime_workspace_roots")) runtimeRoots = settings.runtime_workspace_roots;
        if (Object.hasOwn(settings, "model_provider_id")) providerID = settings.model_provider_id;
        const fields = ["model", "approval_policy", "approvals_reviewer", "permission_profile", "active_permission_profile", "collaboration_mode", "sandbox_policy", "file_system_sandbox_policy", "permission_mode"];
        control = { ...control, ...Object.fromEntries(fields.filter(key => Object.hasOwn(settings, key)).map(key => [key, settings[key]])),
          ...(Object.hasOwn(settings, "reasoning_effort") ? { effort: settings.reasoning_effort } : {}) };
      }
      if (row.type === "response_item" && p.type === "message" && p.role === "user") {
        const text = (p.content ?? []).filter(c => typeof c?.text === "string").map(c => c.text).join("\n");
        if (pendingUser) lastUserAt = Math.max(lastUserAt, pendingUser.at);
        if (since && at > since) unmatched++;
        pendingUser = { at, text, id: p.id ?? row.metadata?.retained_source?.id?.message_id };
      }
      if (row.type === "event_msg" && p.type === "item_completed" && p.thread_id === id && p.item?.type === "UserMessage") {
        if (since && at > since) {
          if (unmatched !== 1 || !p.item.id || amendments.length >= 10) incomplete = true;
          else {
            const textHash=amendmentDigest(p.item.content);
            if(!textHash)incomplete=true;
            else amendments.push({id:p.item.id,at,textHash});
          }
          unmatched = 0;
        }
        const words=(p.item.content??[]).map(x=>x.text??"").join("").trim();
        if (words && !/^(?:This is an app-generated request|<hook_prompt|<codex_delegation|# AGENTS\.md instructions)/.test(words)) { ownerAt=at; undatedStop=false; }
        if (!at) return null;
        lastUserAt = Math.max(lastUserAt, at);
      }
      if (row.type === "event_msg" && p.type === "item_completed" && p.thread_id === id && p.item?.type === "HookPrompt" &&
          pendingUser?.id && p.item.id === pendingUser.id && Array.isArray(p.item.fragments) && p.item.fragments.length) {
        const fragments = p.item.fragments;
        const parts = [...pendingUser.text.matchAll(/<hook_prompt hook_run_id="([^"]+)">([\s\S]*?)<\/hook_prompt>/g)];
        const noExtraText = pendingUser.text.replace(/<hook_prompt hook_run_id="([^"]+)">([\s\S]*?)<\/hook_prompt>/g, "").trim() === "";
        const wrapped = noExtraText && parts.length === fragments.length && fragments.every((f, index) =>
          typeof f.hookRunId === "string" && f.hookRunId.startsWith("stop:") && f.hookRunId === parts[index][1] && f.text === parts[index][2]);
        const plain = fragments.length === 1 && typeof fragments[0].hookRunId === "string" && fragments[0].hookRunId.startsWith("stop:") && fragments[0].text === pendingUser.text;
        // Только host item ID + точные native fragments. Совпадение текста владельца с reason не даёт исключения.
        if (wrapped || plain) {
          if (since && pendingUser.at > since) unmatched--;
          pendingUser = null;
        }
      }
      // Desktop доставляет поручение нового окна не как role:user, а собственным bridge-элементом.
      // Обычный stdout/function output другого инструмента не считается словом владельца или связью окон.
      if (row.type === "response_item" && p.type === "function_call_output" && p.namespace === "codex_app" &&
          ["create_thread", "send_message_to_thread"].includes(p.name) && typeof p.output === "string") {
        const match = /^<codex_delegation>\s*<source_thread_id>([a-f0-9-]{36})<\/source_thread_id>\s*<input>([\s\S]*)<\/input>\s*<\/codex_delegation>\s*$/i.exec(p.output);
        if (match) {
          if (since && at > since) incomplete = true;
          lastUserAt = Math.max(lastUserAt, at);
          if (p.name === "create_thread") deliveryCount++;
          if (p.name === "create_thread" && !delivery) {
            deliveryAt=at;
            delivery = { sourceID: match[1], text: match[2] };
            if (identityOnly) return { id, cwd, delivery, createdAt: stamp(m.timestamp ?? meta.timestamp) };
          }
        }
      }
      if (row.type === "world_state" && typeof p.full === "boolean") {
        if (p.full) commandState = new Map();
        if (Object.hasOwn(p.state ?? {}, "command_sessions")) {
          const section = p.state.command_sessions;
          if (section === null || section?.sessions === null) commandState = new Map();
          else if (section?.sessions && typeof section.sessions === "object" && !Array.isArray(section.sessions)) {
            if (commandState !== null) for (const [key, delta] of Object.entries(section.sessions)) {
              if (delta === null) commandState.delete(key);
              else if (typeof delta === "object" && !Array.isArray(delta)) commandState.set(key, { ...commandState.get(key), ...delta });
              else commandState.set(key, {});
            }
          } else if (section?.sessions !== undefined || !section || typeof section !== "object") commandState = null;
        }
        background = commandState === null || [...commandState.values()].some(s => !["Running", "Exited"].includes(s.status)) ? null :
          [...commandState].filter(([, s]) => s.status === "Running").map(([key]) => key);
      }
      if (row.type === "event_msg" && ["turn_aborted", "turn_cancelled"].includes(p.type)) {
        cancelled=true;
        undatedStop ||= !at;
        // Order is known even if the cancellation timestamp is missing.
        ownerAt=0;
        cancelledAt=Math.max(cancelledAt,at||lastUserAt);
      }
      if (row.type === "event_msg" && p.type === "task_started") cancelled = false;
      if (row.type === "event_msg" && p.type === "error" && /limit|quota|budget.*exhaust|credit.*exhaust/i.test(JSON.stringify(p.codex_error_info ?? p.code ?? p.error?.code ?? p.message ?? ""))) limited = true;
      if (row.type === "event_msg" && p.type === "item_completed" && p.item?.type === "FileChange" && at >= lastWriteAt) {
        const files = Array.isArray(p.item.changes) ? p.item.changes :
          Object.entries(p.item.changes??{}).map(([path,value])=>({path:value?.move_path ? null : path,kind:value?.type??value?.kind}));
        lastWritePath = p.item.status === "completed" && Array.isArray(files) && files.length === 1 &&
          typeof files[0]?.path === "string" ? files[0].path : null;
        lastWriteAt = at;
        if(p.item.id===input.tool_use_id)toolChange={id:p.item.id,at,changed:true,
          files:files.map(file=>file?.path).filter(path=>typeof path==="string"),
          deletedFiles:files.filter(file=>/^delete$/i.test(file?.kind?.type??file?.kind??file?.type??""))
            .map(file=>file?.path).filter(path=>typeof path==="string"),
          success:p.item.status==="completed"&&files.length>0};
      }
      if (row.type === "event_msg" && p.type === "item_completed" && p.item?.type === "CommandExecution") {
        let вызовВ;
        try {
          const recorded=p.item.cwd;
          if(typeof recorded==="string")вызовВ=realpathSync.native(recorded.startsWith("file:")?fileURLToPath(recorded):recorded);
        }catch{ /* Unknown cwd cannot attest an explicit runner result. */ }
        lastCommand = { at, id:p.item.id, command: p.item.command, cwd:вызовВ,
          output:p.item.aggregated_output, success: p.item.status === "completed" && p.item.exit_code === 0 };
        if(lastCommand.id===input.tool_use_id)toolCommand=lastCommand;
      }
      if (row.type === "event_msg" && p.type === "token_count") {
        if (p.rate_limits && [p.rate_limits.primary, p.rate_limits.secondary].some(x => typeof x?.used_percent === "number"))
          limited = [p.rate_limits.primary, p.rate_limits.secondary].some(x => x?.used_percent >= 100);
        used = p.info?.last_token_usage?.input_tokens; window = p.info?.model_context_window;
        if (Number.isSafeInteger(used) && used > 0 && Number.isSafeInteger(window) && window > 0 &&
            used < Math.min(threshold.ceiling, Math.floor(window*threshold.fraction)) * 0.75) lowAt=at;
        if (Number.isSafeInteger(used) && Number.isSafeInteger(window) && window > 0 && at >= epochAt &&
            used >= Math.min(threshold.ceiling, Math.floor(window * threshold.fraction)) && !thresholdAt) {
          thresholdAt = at;
          // Preserve the work that qualified this window before the threshold.
          // Keep tracking lastUserAt, the real commands, budget and live background below.
          beforeThreshold = { lowAt, ownerAt };
        }
      }
    }
    if (identityOnly) return { id, cwd, delivery, createdAt: stamp(m.timestamp ?? meta.timestamp) };
    if (pendingUser) lastUserAt = Math.max(lastUserAt, pendingUser.at);
    const permissionsFingerprint = отпечатокПравCodex(control, id, { runtime_workspace_roots: runtimeRoots });
    if (!epochAt || !control?.model || !control.effort || !permissionsFingerprint || !lastUserAt) return null;
    if (typeof providerID !== "string" || !providerID) return null;
    return {
      id, client: "codex", cwd, epoch: String(epochAt), epochAt, thresholdAt, lastUserAt, lastWriteAt,
      model: { id: control.model, providerID }, effort: control.effort, agent: m.agent_role ?? "codex", permissionsFingerprint,
      createdAt: stamp(m.timestamp ?? meta.timestamp), parentID: null,
      sealedUserAt, amendments: since && !incomplete && unmatched===0 ? amendments : null,
      control, background, cancelled, cancelledAt, undatedStop, limited, delivery, deliveryAt, deliveryCount, lastCommand, toolCommand, toolChange, lastWritePath, lowAt, ownerAt, beforeThreshold: thresholdAt ? beforeThreshold : null, runtimeWorkspaceRoots: structuredClone(runtimeRoots), transcript: path,
    };
  } catch { return null; } finally { rows?.return(); }
}

/** Одна мерка используется перед созданием и перед допуском получателя. Неизвестная shell-работа после выхода — не свежая сдача. */
export function свежестьПослеВыходаCodex(native, exitAt, { projectTrusted = false, lastWriteAt = 0 } = {}) {
  const commandAfterExit = native.lastCommand?.at > exitAt &&
    !(native.lastCommand.success && штатнаяКомандаВыходаCodex(native.lastCommand.command, native.cwd, native.id, projectTrusted));
  return { lastWriteAt: Math.max(native.lastWriteAt, lastWriteAt, commandAfterExit ? native.lastCommand.at : 0), background: native.background };
}

/** Не создаёт паспорт и не считает базовый вход полным. Чужие проектные readers подключаются отдельно. */
export function свидетельстваПолногоCodex(cwd, id) {
  if (!existsSync(join(cwd, ".protokol/nastroyki.json"))) return null;
  return свидетельстваPortable(cwd, id);
}

/** Только для корня, где личная обвязка независимо подтвердила enabled/trusted проектный хук.
 * Используются собственные readers линий, а не новый экзамен/параллельный переносимый паспорт.
 */
export async function свидетельстваПроектногоCodex(cwd, id, native, { trusted = false, home = homedir(), run = spawnSync, successorID = null, expectedTransfer = null } = {}) {
  if (!trusted || native?.cwd !== cwd || native.id !== id) return null;
  let line;
  try { line = readFileSync(join(cwd, ".claude/liniya"), "utf8").trim(); } catch { /* Монтаж имеет отдельный адаптер. */ }
  if (["sonentis", "redaktum"].includes(line)) {
    const examModule = await import(pathToFileURL(join(cwd, "scripts", line === "sonentis" ? "vhod-ekzamen-sonentis.mjs" : "vhod-ekzamen.mjs")).href);
    const exam = examModule.состояниеЭкзамена(cwd, id), at = stamp(exam.когда);
    let full = false;
    if (exam.сдан && at >= native.epochAt) {
      if (line === "sonentis") full = (await examModule.входПройден({ корень: cwd, сессия: id, cwd, запись: native.transcript, экзаменПосле: native.epochAt })).сдан === true;
      else {
        const skills = await import(pathToFileURL(join(cwd, "scripts/lib/skily-po-sobytiyu-redaktum.mjs")).href);
        const result = skills.скилыНеОткрыты({ папка: cwd, сессия: id, имена: skills.скилыВхода(cwd) });
        full = result.записиЕсть === true && Array.isArray(result.неЗваны) && result.неЗваны.length === 0;
      }
    }
    const receipt=readLegacyExit(home,line,{id,cwd,client:"codex"});
    return { receipt, lastWriteAt: native.lastWriteAt, lastWritePath:native.lastWritePath,
      entry: legacyEntry(id,cwd,at,full) };
  }
  const adapter = join(cwd, ".codex/montazh/montazh.py"), directory = join(cwd, ".codex/montazh/state/sessions", id);
  const meta = обычныйJSON(join(directory, "session.json")), key = обычныйJSON(join(directory, "sled/klyuch.json"));
  if (!existsSync(adapter) || meta?.session_id !== id || !key?.klyuch || key.codex_epoch !== meta.epoch) return null;
  // Штатный status пересчитывает missing_reads самим монтажным адаптером. Не обращается к Premiere и не сдаёт экзамен.
  const python = join(home, "AppData/Local/Programs/Python/Python313/python.exe");
  const probe = run(python, ["-X", "utf8", adapter, "--session", id, "status"], { cwd, encoding: "utf8", timeout: 8000, maxBuffer: 65536, windowsHide: true });
  let status; try { if (!probe.error && probe.status === 0) status = JSON.parse(probe.stdout); } catch { /* неизвестный исход */ }
  const at = Math.floor(lstatSync(join(directory, "sled/klyuch.json")).mtimeMs);
  const full = status?.session === id && status.keyIssued === true && status.missingReadCount === 0 && at >= stamp(meta.epoch);
  const handed = обычныйJSON(join(directory, "sled/metka_sdachi.json"));
  const exitAt = stamp(handed?.kogda);
  // end --sdayu precedes journal --sdat. Only the adapter's published closed
  // snapshot certifies that both steps completed and binds their exact source.
  const closed = status?.closedHandoff;
  const pathKey = value => typeof value === "string" ? value.replaceAll("\\", "/").toLowerCase() : "";
  const free = closed?.target === null && closed?.claimState === null;
  const binding = successorID !== null || expectedTransfer !== null;
  const receiverAllowed = !binding ? free : typeof successorID === "string" && successorID && successorID !== id &&
    typeof expectedTransfer === "string" && /^[0-9a-f]{64}$/.test(expectedTransfer) && expectedTransfer === closed?.transfer &&
    (free || (closed?.target === successorID && ["reserved", "committed"].includes(closed?.claimState)));
  let published = false;
  try {
    published = receiverAllowed && full && closed?.schema === 1 && closed.id === id && closed.epoch === meta.epoch &&
      typeof closed.transfer === "string" && /^[0-9a-f]{64}$/.test(closed.transfer) &&
      pathKey(closed.cwd) === pathKey(cwd) && realpathSync.native(closed.cwd) === cwd && stamp(closed.at) === exitAt;
  } catch { /* Missing, foreign or unverifiable publication is not a closed shift. */ }
  return { receipt: published && handed?.klyuch === key.klyuch && exitAt >= stamp(meta.epoch) && exitAt <= Date.now() ? { id, cwd, at: exitAt, transfer: closed.transfer } : null,
    entry: full ? { id, cwd, at, accepted: true, full: true } : null, lastWriteAt: native.lastWriteAt, lastWritePath:native.lastWritePath };
}
