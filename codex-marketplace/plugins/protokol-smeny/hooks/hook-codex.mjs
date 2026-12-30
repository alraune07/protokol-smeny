import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, writeFileSync, mkdirSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { входыПрибора, запретПрибора, остатокСрока, памятьCodex, дополнитьИтогCodex, сопровождатьИнструментCodex, снимокПорогаCodex } from "./codex-huk.mjs";
import { словоЛинии } from "./liniya.mjs";
import { мирИзЗаписиCodex } from "./codex-zapis.mjs";
import { найтиНастройки } from "../scripts/lib/nastroyki.mjs";
import { начатьХод, началоХода, прочестьУчёт, записатьДействие } from "../scripts/lib/uchet.mjs";
import { безНевидимых } from "../scripts/lib/chistka.mjs";
import { записатьСостояние } from "../scripts/lib/sostoyanie.mjs";
import { когдаСдана } from "../scripts/lib/porog.mjs";
import { docsLibrary } from "../scripts/lib/python-reference.mjs";
import { entryAdvice, entryExamHold } from "./entry-skills.mjs";
import {budgetHook} from "../scripts/lib/review-budget.mjs";
import { переходDesktopCodex } from "../scripts/lib/perehod-codex-router.mjs";
import { контекстПередан } from "../scripts/lib/perehod-konteksta.mjs";
import { входПереходаCodex } from "../scripts/lib/perehod-codex-native.mjs";

const knownRoots = JSON.parse(readFileSync(new URL("./sobstvennye-korni.json", import.meta.url), "utf8"));
const legacyEvents = new Set(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PreCompact", "Stop"]);
const wrapperEvents = new Set([...legacyEvents, "PostCompact", "SessionEnd"]);
const engine = fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url));
const hash = value => createHash("sha256").update(value).digest("hex");

function coveredByProject(rule, cwd, input) {
  if (!rule?.path || !rule?.hookFile || !rule?.sourceSha256 || !rule?.activeHooks?.length) return false;
  try {
    const suffix = relative(realpathSync.native(rule.path), cwd);
    if (suffix !== "" && (!rule.subfolders || isAbsolute(suffix) ||
      suffix === ".." || suffix.startsWith(".." + sep))) return false;

    const source = realpathSync.native(rule.hookFile);
    const bytes = readFileSync(source);
    if (hash(bytes) !== rule.sourceSha256) return false;
    const home = process.env.CODEX_HOME || join(homedir(), ".codex");
    const settings = readFileSync(join(home, "config.toml"), "utf8");
    const identity = text => text.replaceAll("\\", "/").replace(/^\/\/\?\//, "").toLowerCase();
    const headers = new Map();
    for (const block of settings.split(/(?=^\[)/m)) {
      const title = block.split(/\r?\n/, 1)[0];
      const key = title.match(/^\[hooks\.state\.'([^']+)'\]$/)?.[1]
        ?? (() => { try { return JSON.parse(title.match(/^\[hooks\.state\.(".*")\]$/)?.[1]); } catch { return null; } })();
      if (typeof key === "string") headers.set(identity(key), block);
    }
    const event = input.hook_event_name[0].toLowerCase() + input.hook_event_name.slice(1);
    return rule.activeHooks.some(hook => {
      if (hook.event !== event || !matcherApplies(hook.matcher, input)) return false;
      const block = headers.get(identity(hook.key)) ?? "";
      const trusted = block.match(/^trusted_hash\s*=\s*["'](sha256:[0-9a-f]{64})["']/im)?.[1];
      return trusted === hook.hash && !/^enabled\s*=\s*false\b/im.test(block);
    });
  } catch (error) {
    if (!["ENOENT", "ENOTDIR", "EPERM", "EACCES"].includes(error.code) && !(error instanceof SyntaxError)) throw error;
    return false;
  }
}

// Trust the project entry reader independently of the current tool matcher.
// This never suppresses a native tool guard or authorizes a tool call.
function trustedEntry(rule, cwd, input) {
  if (coveredByProject(rule, cwd, input)) return true;
  if (input.hook_event_name !== "PreToolUse" || !rule?.path) return false;
  try {
    return realpathSync.native(rule.path) === cwd &&
      coveredByProject(rule,cwd,{hook_event_name:"SessionStart",source:"startup"}) &&
      coveredByProject(rule,cwd,{hook_event_name:"PreToolUse",tool_name:"Bash"}) &&
      coveredByProject(rule,cwd,{hook_event_name:"PostToolUse",tool_name:"Bash"});
  } catch { return false; }
}

function matcherApplies(matcher, input) {
  if (!matcher || matcher === "*") return true;
  const values = {
    SessionStart: input.source,
    SessionEnd: input.reason ?? "other",
    PreToolUse: input.tool_name,
    PostToolUse: input.tool_name,
    PreCompact: input.trigger,
    PostCompact: input.trigger
  };
  if (!Object.hasOwn(values, input.hook_event_name)) return true;
  const eventValue = values[input.hook_event_name];
  if (eventValue === undefined) return false;
  try {
    const pattern = new RegExp(matcher);
    return pattern.test(eventValue) ||
      (eventValue === "apply_patch" && (pattern.test("Edit") || pattern.test("Write")));
  } catch {
    return false;
  }
}

function context(event, text) {
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
}

function checkpointInstruction(checkpoint) {
  return "В длительной работе держи цель, проверенное сделанное и следующий шаг в личной точке этого чата " +
    JSON.stringify(checkpoint) + ". Если файл уже есть, прочти его. Пароли и ключи туда не записывай.";
}

function обычнаяЗаметка(file) {
  try {
    const s = lstatSync(file);
    return s.isFile() && s.nlink === 1 && relative(file, realpathSync.native(file)) === "";
  } catch { return false; }
}

function рабочаяТочка(cwd, directory, session) {
  const name = "zhurnal-codex-" + session + ".md";
  const fallback = join(directory, name);
  if (dirname(cwd) === cwd || relative(homedir(), cwd) === "") return fallback;
  const dir = join(cwd, ".codex-checkpoints");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (relative(dir, realpathSync.native(dir)) !== "") return fallback;
    try { writeFileSync(join(dir, ".gitignore"), "*\n", { flag: "wx" }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    const ignore = join(dir, ".gitignore");
    if (!обычнаяЗаметка(ignore) || readFileSync(ignore, "utf8").trim() !== "*") return fallback;
    const file = join(dir, name);
    try { lstatSync(file); if (!обычнаяЗаметка(file)) return fallback; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    return file;
  } catch { return fallback; }
}

function recovery(checkpoint, transcript) {
  return [
    "⟲ после сжатия. Восстанови цель владельца, подтверждённое сделанное, проверки и следующий шаг.",
    "Если существует рабочая точка, прочти её: " + JSON.stringify(checkpoint) + ".",
    transcript ? "Сообщения этого чата доступны в локальной стенограмме: " + JSON.stringify(transcript) + "." : "",
    "Дай владельцу краткий статус и продолжи с той же точки."
  ].filter(Boolean).join("\n");
}

function legacy(event, input) {
  let result = {};
  const preTool = event === "PreToolUse";
  const deadline = performance.now() + (preTool ? 12_000 : 15_000);
  for (const entry of входыПрибора({ ...input, hook_event_name: event })) {
    // The wrapper has already checked the bound successor and checkpoint
    // digest. A second normalization must not lose that decision.
    if (event === "Stop") entry.передачаКонтекста = input.передачаКонтекста === true;
    const child = spawnSync(process.execPath, [engine, event], {
      cwd: entry.cwd,
      env: { ...process.env, CLAUDE_PROJECT_DIR: entry.cwd, CLAUDE_CODE_SESSION_ID: entry.session_id, PROTOKOL_DISPATCH_PARENT:"codex" },
      input: JSON.stringify(entry),
      encoding: "utf8",
      windowsHide: true,
      timeout: остатокСрока(deadline),
      maxBuffer: 1024 * 1024
    });
    if (child.error) throw child.error;
    if (child.stderr) process.stderr.write(child.stderr);
    if (child.status !== 0) {
      process.exitCode = preTool ? 2 : child.status ?? 1;
      return {};
    }
    if (!child.stdout.trim()) continue;
    result = JSON.parse(child.stdout);
    const decision = result.hookSpecificOutput;
    if (decision?.permissionDecision === "ask" && preTool) decision.permissionDecision = "deny";
    if (запретПрибора(result)) break;
  }
  return result;
}

import {completedSearch,observedTrial} from "../scripts/lib/trial-event.mjs";
function registerWeb(input, projectRoot) {
  const session = input.session_id;
  const start = началоХода(projectRoot, session);
  const seen=new Set(прочестьУчёт(projectRoot,session).map(x=>x.nativeCall).filter(Boolean));
  const pending=[];
  function observe({id,когда,command,output,tool}){
    if(когда<start||когда>Date.now()+1000||seen.has(id))return;
    const event={cwd:input.cwd,tool_name:tool,tool_input:{command},tool_response:{exit_code:0,output}};
    if(completedSearch(event,input.cwd))pending.push(['поиск',{когда,nativeCall:id,verified:true,queryHash:hash(command)}]);
    else {
      const trial=observedTrial(event);
      if(trial)pending.push(['испытание',{когда,nativeCall:id,...trial}]);
    }
  }
  function observeDocs({id,когда,tool,args,result}){
    if(когда<start||когда>Date.now()+1000||seen.has(id))return;
    const docs=docsLibrary(tool,args,result);
    if(docs)pending.push(["справочник",{когда,nativeCall:id,docs}]);
  }
  const web = мирИзЗаписиCodex({ сессия: session, cwd: input.cwd, turn:input.turn_id, observe, observeDocs });
  const since = Math.max(start, web.задание);
  for(const [kind,row] of pending)if(row.когда>=since&&!seen.has(row.nativeCall)){
    записатьДействие(projectRoot,session,kind,"Codex completed",row);
    seen.add(row.nativeCall);
  }
  if(since>start&&!прочестьУчёт(projectRoot,session).some(x=>x.вид==="поручение"&&x.когда===since))
    записатьДействие(projectRoot,session,"поручение","Codex",{когда:since});
  const registered = new Set(прочестьУчёт(projectRoot, session).filter(row => row.вид === "мир").map(row => row.когда+":"+(row.sourceHash||"")));
  const byTime=new Map();
  for(const entry of web.источники??[]){
    if(!byTime.has(entry.когда))byTime.set(entry.когда,new Set());
    byTime.get(entry.когда).add(entry.sourceHash);
  }
  for (const time of new Set(web.походы)) {
    if(time<since)continue;
    for(const sourceHash of byTime.get(time)??[""])
      if(!registered.has(time+":"+sourceHash))
        записатьДействие(projectRoot, session, "мир", "WebSearch Codex", sourceHash?{когда:time,sourceHash}:{когда:time});
  }
}

function run(input) {
  const event = input.hook_event_name;
  if (!wrapperEvents.has(event) || typeof input.cwd !== "string" || !isAbsolute(input.cwd)
    || typeof input.session_id !== "string" || !input.session_id.trim()) return {};
  const cwd = realpathSync.native(input.cwd);
  if (knownRoots.some(rule => coveredByProject(rule, cwd, input))) return {};

  const data = process.env.PLUGIN_DATA;
  if (!data || !isAbsolute(data)) throw new Error("Codex не передал абсолютный путь данных плагина");
  const session = hash(input.session_id);
  const directory = join(data, hash(process.platform === "win32" ? cwd.toLowerCase() : cwd), session);
  const snapshot = join(directory, "после-сжатия.txt");
  const transcript = typeof input.transcript_path === "string" && isAbsolute(input.transcript_path) ? input.transcript_path : null;
  const parent = найтиНастройки(cwd);
  // A nested workspace owns its startup and checkpoint. Keep the full
  // parent checks for every tool and record research for this session.
  const nested = parent.есть && !parent.ошибка && parent.корень && relative(parent.корень,cwd);
  if(nested && event==="UserPromptSubmit") начатьХод(parent.корень,input.session_id);
  const profile = nested && !["PreToolUse","PostToolUse"].includes(event) ? {есть:false} : parent;

  if (parent.есть && !parent.ошибка && ["PreToolUse", "Stop"].includes(event)) registerWeb(input, parent.корень);

  if (event === "PreToolUse") {
    const result = profile.есть ? legacy(event, input) : {};
    if (process.exitCode || запретПрибора(result)) return result;
    let reminder;
    try {
      reminder = readFileSync(snapshot, "utf8");
      unlinkSync(snapshot);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (!reminder) return result;
    result.hookSpecificOutput ??= { hookEventName: event };
    const output = result.hookSpecificOutput;
    output.additionalContext = [reminder, output.additionalContext].filter(Boolean).join("\n");
    return result;
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const checkpoint = ["SessionStart", "PreCompact", "PostCompact"].includes(event)
    ? рабочаяТочка(cwd, directory, session)
    : null;
  const row = { когда: new Date().toISOString(), событие: event, сессия: input.session_id, ход: input.turn_id ?? null,
    агент: input.agent_id ?? null, адаптер: hash(readFileSync(fileURLToPath(import.meta.url))) };
  const прежние = checkpoint ? [
    join(cwd, ".protokol", "sostoyanie", "zhurnal-codex-" + session + ".md"),
    join(directory, "zhurnal-codex-" + session + ".md")
  ].filter(p => p !== checkpoint && обычнаяЗаметка(p)) : [];
  const копия = join(directory, "точка-перед-сжатием.md");
  if (event === "PreCompact") {
    let ранний;
    try { ранний = снимокПорогаCodex(input)?.путь; }
    catch (error) { process.stderr.write("Ранний резерв Codex: " + error.message + "\n"); }
    const source = обычнаяЗаметка(checkpoint) ? checkpoint : прежние[0] ?? ранний;
    row.снимок = false;
    if (existsSync(копия)) unlinkSync(копия);
    if (source && lstatSync(source).size <= 1024 * 1024) {
      записатьСостояние(копия, readFileSync(source, "utf8"));
      row.снимок = true;
    }
  }
  const переход = checkpoint && !обычнаяЗаметка(checkpoint) ? [
    ...прежние, ...(обычнаяЗаметка(копия) ? [копия] : [])
  ].map(p => "Для восстановления прочти прежнюю точку своего чата: " + JSON.stringify(p)).join("\n") : "";
  const доступ = checkpoint && dirname(checkpoint) === directory
    ? "Рабочая папка для заметки недоступна. Если личный каталог закрыт песочницей, сохрани передачу в разрешённом проектном журнале." : "";
  const маршрут = [переход, доступ].filter(Boolean).join("\n");
  if (event === "PostToolUse") row.инструмент = input.tool_name;
  if (event === "SessionStart") row.источник = input.source;
  if (event === "PreCompact" || event === "PostCompact") row.естьТочка = existsSync(checkpoint);
  appendFileSync(join(directory, "события.jsonl"), JSON.stringify(row) + "\n", { encoding: "utf8", mode: 0o600 });

  if (event === "PostCompact") {
    const hint = [recovery(checkpoint, transcript), маршрут, entryAdvice({cwd})].filter(Boolean).join("\n");
    записатьСостояние(snapshot, hint);
    const restored = profile.есть
      ? legacy("SessionStart", { ...input, source: "compact" }).hookSpecificOutput?.additionalContext
      : "";
    if (restored) записатьСостояние(snapshot, hint + "\n\n" + restored);
    return { systemMessage: "⟲ после сжатия. Рабочая точка этого чата готова к восстановлению." };
  }
  if (profile.есть && legacyEvents.has(event)) {
    const result = legacy(event, input);
    if (event === "PostToolUse" && !process.exitCode) {
      const правки = прочестьУчёт(profile.корень, input.session_id).filter(row => row.вид === "правка").map(row => row.когда);
      const сдана = когдаСдана(profile.корень, input.session_id, правки);
      return сопровождатьИнструментCodex(result, input, { порогЗакрыт: !!сдана });
    }
    if (event === "Stop" && !process.exitCode) return дополнитьИтогCodex(result, input);
    if (event === "SessionStart" && !process.exitCode) {
      const output = (result.hookSpecificOutput ??= { hookEventName: event });
      output.additionalContext = [output.additionalContext, checkpointInstruction(checkpoint), маршрут].filter(Boolean).join("\n\n");
    }
    return result;
  }

  if (event === "PostToolUse" || event === "Stop") {
    const м = памятьCodex(input);
    if (м && м.занято >= м.порог) {
      const заметка = "Порог памяти: " + м.занято + " из " + м.окно + ", порог " + м.порог +
        ". Сохрани цель, проверки и следующий шаг в рабочей точке этого чата. Снимок сам по себе не подтверждает сдачу смены.";
      if (event === "PostToolUse") return сопровождатьИнструментCodex(context(event, заметка), input);
      return дополнитьИтогCodex({ systemMessage: заметка }, input);
    }
    if (event === "PostToolUse") return сопровождатьИнструментCodex({}, input);
  }
  if (event === "Stop") return дополнитьИтогCodex({}, input);
  if (event === "SessionStart") {
    return context(event, [
      "Протокол смены. Рабочая папка: " + JSON.stringify(cwd) + ".",
      "Перед правками прочти правила этой папки, например AGENTS.md, если он есть.",
      checkpointInstruction(checkpoint), маршрут,
      "Общий zhurnal-smeny.md используй при явной передаче работы между чатами.",
      "Полный протокол с правилами и экзаменом доступен через навык postavit. Если владелец поручил вести новый проект, примени этот навык до первой реализации: штатный установщик, проверка найденных подлинников и команд, доверие владельца, затем собственный полный вход. Существующий профиль не перезаписывай."
    ].join("\n"));
  }
  return {};
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
  let ownerNotice="";
  const stopped=budgetHook(input,"codex",text=>{ownerNotice=text});
  if(stopped){
    process.stdout.write(JSON.stringify(stopped));
  }else{
  // Один удостоверенный путь для всех Stop-веток и независимого Desktop reader.
  if (input.hook_event_name === "Stop") {
    input = входыПрибора(input)[0];
    input.передачаКонтекста = контекстПередан(realpathSync.native(input.cwd),input.session_id);
  }
  const review = input.hook_event_name==="PreToolUse" ?
    (await import("../scripts/lib/review-pair.mjs")).release(input) : null;
  let rejection;
  if(!review&&["PreToolUse","PostToolUse","UserPromptSubmit"].includes(input.hook_event_name)&&input.cwd&&
    (await import("../scripts/lib/review-pair.mjs")).researchProfile(input.cwd)==="external"){
    const {eventForLine,началоПродолженияCodex}=await import("../scripts/lib/research-events.mjs");
    if(input.hook_event_name==="PreToolUse" && !input.agent_id) {
      const current=realpathSync.native(input.cwd);
      await началоПродолженияCodex(input,knownRoots.some(rule=>trustedEntry(rule,current,input)));
    }
    for(const entry of входыПрибора(input)){
      const why=eventForLine(entry,registerWeb);
      if(why){rejection={hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:why}};break}
    }
  }
  const skills = input.hook_event_name==="PreToolUse" && !review && !rejection ? entryExamHold(input) : "";
  const ordinary = review || rejection || (skills
    ? {hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:skills}}
    : run(input));
  if(input.hook_event_name==="SessionStart" && !input.agent_id && input.source!=="fork" &&
      !process.exitCode && ordinary?.continue!==false && !запретПрибора(ordinary)){
    const advice=entryAdvice(input);
    if(advice){
      const out=ordinary.hookSpecificOutput??={hookEventName:"SessionStart"};
      out.additionalContext=[out.additionalContext,advice].filter(Boolean).join("\n\n");
    }
  }
  if(input.hook_event_name==="SessionStart" && !input.agent_id && !process.exitCode && ordinary && ordinary.continue!==false &&
      existsSync(join(input.cwd,".protokol/nastroyki.json"))) {
    try {
      const {guide}=await import("../scripts/lib/knowledge.mjs");
      const out=ordinary.hookSpecificOutput??={hookEventName:"SessionStart"};
      const {guide:acceptance}=await import("../scripts/lib/review-pair.mjs");
      out.additionalContext=[out.additionalContext,guide(input.cwd),acceptance].filter(Boolean).join("\n");
    } catch { /* Optional, independent of entry. */ }
  }
  if(input.hook_event_name==="UserPromptSubmit" && !input.agent_id && !process.exitCode && ordinary && ordinary.continue!==false) {
    const {historyHint}=await import("../scripts/lib/history-hints.mjs");
    const h=[historyHint(input.cwd,input.prompt),ownerNotice].filter(Boolean).join("\n");
    if(h) {
      const o=ordinary.hookSpecificOutput??={hookEventName:"UserPromptSubmit"};
      if(!o.additionalContext?.includes(h))o.additionalContext=[o.additionalContext,h].filter(Boolean).join("\n");
    }
  }
  let result = ordinary;
  if (!process.exitCode && ordinary?.continue !== false && !запретПрибора(ordinary)) {
    const physical = realpathSync.native(input.cwd);
    const transfer = await переходDesktopCodex(input, { prepare: item => входПереходаCodex(item, { line: словоЛинии(item.cwd) }), projectTrusted: knownRoots.some(rule => trustedEntry(rule, physical, input)) });
    if (transfer) result = { ...ordinary, ...transfer,
      ...(transfer.hookSpecificOutput ? { hookSpecificOutput: { ...ordinary.hookSpecificOutput, ...transfer.hookSpecificOutput,
        ...(ordinary.hookSpecificOutput?.additionalContext && transfer.hookSpecificOutput.additionalContext ?
          { additionalContext: ordinary.hookSpecificOutput.additionalContext + "\n" + transfer.hookSpecificOutput.additionalContext } : {}) } } : {}) };
  }
  if(!input.agent_id && !process.exitCode && result?.continue!==false && !запретПрибора(result) &&
      input.cwd && isAbsolute(input.cwd)){
    try {
      const tasks=await import("../scripts/lib/background-work.mjs");
      const {строкиСвоегоОкна}=await import("./codex-huk.mjs");
      result=tasks.codex(input,result,()=>tasks.readTurn(строкиСвоегоОкна(input),input.turn_id));
      if(input.hook_event_name==="PreToolUse" && !input.передачаКонтекста && tasks.project(input.cwd)) {
        const {arm}=await import("../scripts/lib/background-watch.mjs");
        arm(input);
      }
    } catch { /* Optional display cannot override entry, release or transition gates. */ }
  }
  process.stdout.write(JSON.stringify(result));
  }
} catch (error) {
  process.stderr.write("Протокол Codex: " + безНевидимых(error.message) + "\n");
  process.exitCode = input?.hook_event_name === "PreToolUse" ? 2 : 1;
}
