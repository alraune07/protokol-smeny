/**
 * Общий договор перехода SPEC27: сдача → одно чистое окно → полный вход.
 * Чистая мерка; native adapter передаёт проверенные ID/cwd/квитанцию/политику.
 * Эта функция не принимает текст «сдано» за квитанцию, не ставит меток и не создаёт окно.
 */
import { createHash } from "node:crypto";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { подкомандаGit } from "./zamok.mjs";

export const ПЕРВЫЙ_ВХОД = "Войди в смену.";

const имяКоманды = name => String(name??"").split(/[\\/]/).at(-1).toLowerCase();
function отдельнаяКоманда(command) {
  if(Array.isArray(command) && !/^(?:pwsh|powershell|bash|sh|cmd)(?:\.exe)?$/i.test(имяКоманды(command[0])))return command;
  const shell=Array.isArray(command) ? command.at(-1) : command;
  if(typeof shell!=="string")return null;
  const text=shell.trim().replace(/^&\s+/,"");
  if(!text || /[\r\n;&|`$<>{}()]/.test(text))return null;
  const token=/"[^"]*"|'[^']*'|[^\s"']+/g;
  if(text.replace(token,"").trim())return null;
  return [...text.matchAll(token)].map(([word])=>word.replace(/^(['"])(.*)\1$/,"$2"));
}

export function безопаснаяПроверкаОкна(command) {
  const args=отдельнаяКоманда(command);
  if(!args?.length)return false;
  const name=String(args[0]).toLowerCase();
  const git=/^git(?:\.exe)?$/.test(name) ? подкомандаGit(args.slice(1)) : "";
  const gitOptions=git ? args.slice(args.indexOf(git,1)+1) : [];
  const gitInspection=/^(?:status|rev-parse|log)$/.test(git) ||
    git==="branch" && gitOptions.every(option=>/^(?:--list|--show-current|--all|--remotes|-a|-r)$/.test(option)) ||
    git==="config" && /^(?:--get|--get-all|--list)$/.test(gitOptions[0]??"");
  return (args.length===1 && /^(?:get-location|get-date|pwd|whoami|true|ls|dir|get-childitem)$/.test(name)) ||
    /^(?:get-date|get-childitem|ls|dir|cd|set-location|push-location|pop-location)$/.test(name) ||
    /^(?:echo|write-output|write-host|printf)$/.test(name) ||
    gitInspection ||
    /^(?:sleep|start-sleep|timeout)$/.test(name) ||
    (args.length===2 && /^(?:git|node)(?:\.exe)?$/.test(name) && args[1]==="--version") ||
    (args.length>1 && /^(?:get-content|cat|head|type)$/.test(name));
}
function путьРабочегоФайла(cwd,path,handoff) {
  if(!cwd || typeof path!=="string" || !path || /[*?\[\]~]/.test(path))return null;
  const name=имяКоманды(path),file=resolve(cwd,path),local=relative(cwd,file);
  if(!local || isAbsolute(local) || /^\.\.(?:[\\/]|$)/.test(local) ||
     /(?:^|[\\/])(?:\.git|\.codex|\.claude|\.protokol|\.codex-checkpoints|tmp|temp|scratchpad|node_modules)(?:[\\/]|$)/i.test(local) ||
     /^(?:agents|claude|skill)\.md$|\.(?:tmp|bak|swp)$/i.test(name) ||
     (handoff && имяКоманды(handoff)===name))return null;
  return file;
}
export function файлРаботы(cwd,path,handoff) {
  const file=путьРабочегоФайла(cwd,path,handoff);
  if(!file)return null;
  try{
    const actual=realpathSync.native(file),info=statSync(actual);
    return !relative(file,actual)&&(!handoff||relative(handoff,actual)!=="")&&info.isFile() ? info : null;
  }catch{return null;}
}
export function удалённыйРабочийФайл(cwd,path,handoff) {
  const file=путьРабочегоФайла(cwd,path,handoff);
  if(!file)return false;
  try{
    lstatSync(file);
    return false;
  }catch(error){
    if(error.code!=="ENOENT")return false;
    try { return !relative(dirname(file),realpathSync.native(dirname(file))); }
    catch { return false; }
  }
}
function чтениеРабочихФайлов(args,cwd,handoff) {
  if(!cwd || !handoff)return false;
  const command=имяКоманды(args[0]);
  if(command==="type")return false;
  const inputs=[];
  for(let i=1;i<args.length;i++){
    const word=args[i];
    if(!word.startsWith("-")){inputs.push(word);continue;}
    if(command!=="get-content"){
      if(word==="--")continue;
      return false;
    }
    const flag=word.toLowerCase();
    if(["-path","-literalpath","-raw"].includes(flag))continue;
    if(flag==="-encoding" && /^(?:utf8|utf8bom|utf8nobom)$/i.test(args[i+1]??"")){i++;continue;}
    return false;
  }
  return inputs.length>0&&inputs.every(arg=>файлРаботы(cwd,arg,handoff)?.size>0);
}

export function содержательнаяКомандаРаботы(command, cwd, handoff, result) {
  if(result?.cwd && relative(cwd,result.cwd))return false;
  const shell=Array.isArray(command) ? command.at(-1) : command;
  if(typeof shell!=="string" || !shell.trim())return false;
  const args=отдельнаяКоманда(command);
  if(!args?.length){
    if(/[#\r\n]/.test(shell))return false;
    const parts=shell.split(";");
    return parts.length>1 && parts.every(part=>{
      const read=отдельнаяКоманда(part);
      return read && /^(?:get-content|cat|head)$/.test(String(read[0]).toLowerCase()) &&
        чтениеРабочихФайлов(read,cwd,handoff);
    });
  }
  const name=имяКоманды(args[0]);
  if(/^python(?:3(?:\.\d+)?)?(?:\.exe)?$/.test(name) &&
     new Set(["-m unittest","-m unittest discover"]).has(args.slice(1).join(" "))){
    if(result===undefined)return true;
    const output=typeof result.output==="string"?result.output:"";
    const summaries=[...output.matchAll(/^-{70}\r?\nRan (\d+) tests? in \d+\.\d+s\r?\n\r?\n(OK|FAILED|NO TESTS RAN)(?: \(([^)\r\n]*)\))?\r?$/gm)];
    if(summaries.length!==1)return false;
    const [,count,status,details]=summaries[0];
    const skipped=Number(/\bskipped=(\d+)/.exec(details??"")?.[1]??0);
    return result.cwd===cwd && status==="OK" && Number(count)>skipped;
  }
  if(/^(?:echo|write-output|write-host|printf)$/.test(name) ||
     /^(?:get-date|get-childitem|ls|dir|cd|set-location|push-location|pop-location)$/.test(name) ||
     (args.length===1 && /^(?:ls|dir)$/.test(name)))return false;
  if(args.some(arg=>/^(?:--version|--help|-V|-v|-h)$/.test(arg)) ||
     (/^git(?:\.exe)?$/.test(name) && args.slice(1).includes("status")))return false;
  if(безопаснаяПроверкаОкна(command))
    return /^(?:get-content|cat|head|type)$/.test(name) &&
      чтениеРабочихФайлов(args,cwd,handoff);
  if(/^protokol-(?:vhod|ekzamen|znaem)$/.test(name))return false;
  if(!/^(?:node|pythonw?(?:3(?:\.\d+)?)?)(?:\.exe)?$/.test(name))return false;
  const script=args.slice(1).find(arg=>!/^-(?:i|b|x)$/i.test(arg)&&arg!=="utf8");
  return /\.(?:[cm]?js|py)$/i.test(script??"") && файлРаботы(cwd,script,handoff)?.size>0 &&
    !/^(?:handoff-window\.py|brief\.py|vhod\.mjs|ekzamen\.mjs|znaem(?:-sonentis)?\.mjs)$/.test(имяКоманды(script));
}

export function инструкцияШтатнойСдачи(session, entry, portable) {
  if (!session.thresholdAt || entry?.full !== true || entry.accepted !== true ||
      entry.id !== session.id || entry.cwd !== session.cwd || !Number.isSafeInteger(entry.at) ||
      entry.at < session.epochAt || entry.at > Date.now()) return null;
  const command = portable
    ? ' Последняя команда сдачи: node "' + fileURLToPath(new URL("../vyhod.mjs", import.meta.url)).replaceAll("\\", "/") +
      '" --сессия ' + session.id + ' --сдаю'
    : " Используй штатную команду выхода этой линии.";
  return "Порог памяти. Заверши свои команды и открой обычный скил выхода. Не начинай новые задачи. Личная точка не заменяет местную сдачу. " +
    "Сохрани местную передачу, решения и остаток. В проекте с Git укажи ветку. Сдача не требует публикации. Незавершённые правки оставь на месте." +
    command + "\nПосле успешной сдачи клиент подаст сигнал для открытия одного окна.";
}
const клиенты = new Set(["codex", "opencode", "antigravity"]);
const время = v => Number.isSafeInteger(v) && v > 0;
const строка = v => typeof v === "string" && v.length > 0 && v.length <= 2048 && !/[\x00-\x1f]/u.test(v);
const отказ = reason => ({ action: "wait", reason });
const таЖеМодель = (a, b) => isDeepStrictEqual(a, b);

export function ключПерехода(s) {
  return createHash("sha256").update(JSON.stringify([s.client, s.id, s.cwd, s.epoch, s.thresholdAt])).digest("hex");
}

/** Неизвестный бюджет, результат создания или настройки — остановка, не умолчание «можно». */
export function оценитьПереход({ session: s, receipt: r, policy: p, event: e, record, now = Date.now() } = {}) {
  if (!s || !клиенты.has(s.client) || !строка(s.id) || !строка(s.cwd) || !строка(s.epoch)) return отказ("identity");
  if (!p || p.approved !== true || p.cwd !== s.cwd || !Array.isArray(p.clients) || !p.clients.includes(s.client)) return отказ("authorization");
  const готовПередать = e?.idle === true || (e?.phase === "after-exit" && e.stockExitCompleted === true && e.activeTools === 0);
  // native-enforced: новый запрос идёт обычным путём того же клиента/провайдера; лимиты не сбрасываются,
  // настройки повторов не меняются. Известный отказ лимита и неизвестный способ его контроля не допускаются.
  if (!e || e.root !== true || !готовПередать || e.cancelled !== false || e.plan !== false || !["available", "native-enforced"].includes(e.budget) || e.repeat !== false || e.continue !== true) return отказ("lifecycle");
  if (!Array.isArray(e.background) || e.background.length) return отказ("background");
  if (!время(now) || !время(s.thresholdAt) || s.thresholdAt > now || !время(s.epochAt) || s.epochAt > s.thresholdAt) return отказ("threshold");
  if (!r || r.id !== s.id || r.cwd !== s.cwd || !время(r.at) || r.at < s.thresholdAt || r.at > now || now - r.at > 6 * 3600000) return отказ("exit");
  if (!время(s.lastUserAt) || s.lastUserAt > r.at || !Number.isSafeInteger(s.lastWriteAt) || s.lastWriteAt < 0 || s.lastWriteAt > r.at) return отказ("stale-exit");
  if (!s.model || !строка(s.model.id) || !строка(s.model.providerID) || !строка(s.effort) || !строка(s.agent) || !строка(s.permissionsFingerprint)) return отказ("settings");
  if (r.transfer !== undefined && (typeof r.transfer !== "string" || !/^[0-9a-f]{64}$/.test(r.transfer))) return отказ("knowledge-transfer");
  const key = ключПерехода(s);
  if (r.mode === "context" && !r.transfer && r.ordinaryExit !== true) return отказ("knowledge-transfer");
  if (record !== undefined && record !== null) {
    if (record.key !== key || record.sourceID !== s.id || record.cwd !== s.cwd) return отказ("foreign-record");
    if (record.phase === "entered" && строка(record.successorID) && record.successorID !== s.id) return { action: "done", key, successorID: record.successorID };
    if (["created", "prompted"].includes(record.phase) && строка(record.successorID) && record.successorID !== s.id) return { action: "verify-entry", key, successorID: record.successorID };
    // creating/failed/unknown: вызов мог успеть создать окно. Слепой повтор запрещён.
    return отказ("uncertain-create");
  }
  return {
    action: "create", key, sourceID: s.id, cwd: s.cwd,
    ...(s.client==="opencode" ? {nativeProjectID:s.projectID??null} : {}),
    model: structuredClone(s.model), effort: s.effort, agent: s.agent,
    permissionsFingerprint: s.permissionsFingerprint, exitAt: r.at,
    ...(r.mode === "context" ? { mode: "context", client: s.client } : {}),
    ...(r.ordinaryExit === true ? { ordinaryExit: true, ordinaryHandoff:r.ordinaryHandoff } : {}),
    ...(r.transfer === undefined ? {} : { knowledgeTransfer: r.transfer }),
    prompt: ПЕРВЫЙ_ВХОД, fresh: true, archive: false,
  };
}

/** Создание не доказывает вход: подтверждение приходит только от принятого reader нового окна. */
function своёОкно(plan, successor, expectedID) {
  return строка(expectedID) && successor?.id === expectedID && expectedID !== plan.sourceID && successor.cwd === plan.cwd &&
    (!Object.hasOwn(plan,"nativeProjectID") || plan.nativeProjectID===(successor.projectID??null)) &&
    successor.parentID == null && successor.transfer?.key === plan.key && successor.transfer?.sourceID === plan.sourceID;
}
export function принятьВход(plan, successor, entry, expectedID = plan?.successorID) {
  if (plan?.action !== "create" || !своёОкно(plan, successor, expectedID)) return отказ("successor-identity");
  if (!таЖеМодель(successor.model, plan.model) || successor.effort !== plan.effort || successor.agent !== plan.agent) return отказ("successor-settings");
  if (!entry || entry.id !== successor.id || entry.cwd !== plan.cwd || entry.accepted !== true || entry.full !== true || !время(entry.at) || !время(successor.createdAt) || successor.createdAt < plan.exitAt || entry.at < successor.createdAt || entry.at > Date.now()) return отказ("entry");
  return { action: "done", key: plan.key, sourceID: plan.sourceID, cwd: plan.cwd, successorID: successor.id, phase: "entered" };
}

/**
 * Transport возвращает реальные native metadata, readEntry — квитанцию штатного экзамена.
 * store.reserve обязана быть атомарной между процессами и сохранить creating ДО вызова create.
 * Сбой/неопределённый ответ не повторяется. Никаких archive/remove/compact здесь нет.
 */
export async function выполнитьПереход(input, { store, transport }) {
  const first = оценитьПереход(input);
  if (first.action !== "create") return first;
  if (transport?.nativeUI !== true || transport?.freshRoot !== true || transport?.preserveSettings !== true) return отказ("transport-unaccepted");
  const previous = await store.read(first.key);
  const plan = оценитьПереход({ ...input, record: previous });
  if (plan.action === "done") return plan;
  if (plan.action === "verify-entry") {
    // Only the receiving hook can deliver a context notice. A replayed
    // completion from the source has no output channel in the receiver.
    if (previous.mode==="context")return plan;
    const successor = await transport.read(plan.successorID);
    const entry=await transport.readEntry(plan.successorID);
    const accepted = принятьВход(first, successor, entry, plan.successorID);
    if (accepted.action === "done") await store.write(first.key, { ...previous, ...accepted, enteredAt:entry.at });
    return accepted;
  }
  if (plan.action !== "create") return plan;
  const creating = { ...plan, phase: "creating" };
  let promptStarted=false;
  if (!await store.reserve(plan.key, creating)) return отказ("reserved");
  try {
    // Проверка условий прямо перед побочным действием: пользователь мог отменить работу.
    const refreshed = await transport.refresh(input);
    if (оценитьПереход(refreshed).action !== "create" || refreshed.receipt?.at !== plan.exitAt || оценитьПереход(refreshed).knowledgeTransfer !== plan.knowledgeTransfer || ключПерехода(refreshed.session) !== plan.key ||
        !таЖеМодель(refreshed.session.model, plan.model) || refreshed.session.effort !== plan.effort ||
        refreshed.session.agent !== plan.agent || refreshed.session.permissionsFingerprint !== plan.permissionsFingerprint) {
      await store.write(plan.key, { ...creating, phase: "failed", reason: "conditions-changed", notCreated: true });
      return отказ("conditions-changed");
    }
    if (store.reserveSource && !await store.reserveSource(input.session.client,plan.sourceID,plan.key))
      {
        await store.write(plan.key,{...creating,phase:"failed",notCreated:true,noPrompt:true,reason:"source-already-reserved"},{expectedPhase:"creating"});
        return отказ("source-already-reserved");
      }
    const result = await transport.create(plan);
    if (!result || !строка(result.id) || result.id === plan.sourceID) throw new Error("creation-result");
    const created = { ...creating, phase: "created", successorID: result.id, noPrompt:true };
    await store.write(plan.key, created);
    const successor = await transport.read(result.id);
    const ready = s => своёОкно(plan, s, result.id) && s.fresh === true && время(s.createdAt) && s.createdAt >= plan.exitAt && таЖеМодель(s.model, plan.model) && s.effort === plan.effort && s.agent === plan.agent;
    if (!ready(successor)) throw new Error("successor-settings");
    const beforePrompt = await transport.refresh(input);
    if (оценитьПереход(beforePrompt).action !== "create" || beforePrompt.receipt?.at !== plan.exitAt || оценитьПереход(beforePrompt).knowledgeTransfer !== plan.knowledgeTransfer || ключПерехода(beforePrompt.session) !== plan.key || !таЖеМодель(beforePrompt.session.model, plan.model) || beforePrompt.session.effort !== plan.effort || beforePrompt.session.agent !== plan.agent || beforePrompt.session.permissionsFingerprint !== plan.permissionsFingerprint) throw new Error("conditions-changed-before-prompt");
    if (!ready(await transport.read(result.id))) throw new Error("successor-changed-before-prompt");
    const readyToPrompt={...created,noPrompt:false};
    await store.write(plan.key,readyToPrompt,{expectedPhase:"created"});
    const saved=await store.read(plan.key);
    if(saved?.phase!=="created"||saved.successorID!==result.id||saved.noPrompt!==false)throw Error("prompt-reservation");
    promptStarted=true;
    await transport.prompt(result.id, plan.prompt);
    const observed = await store.read(plan.key);
    if (observed?.phase === "entered" && observed.successorID === result.id) return { action: "done", key: plan.key, successorID: result.id };
    const committed = await store.write(plan.key, { ...readyToPrompt, phase: "prompted" },{expectedPhase:"created"});
    if (committed?.phase === "entered" && committed.successorID === result.id) return { action: "done", key: plan.key, successorID: result.id };
    return { action: "verify-entry", key: plan.key, successorID: result.id };
  } catch {
    // Даже ошибка create могла прийти ПОСЛЕ создания. Запись остаётся, слепого повтора не будет.
    const saved = await store.read(plan.key);
    if (saved?.phase === "entered") return { action: "done", key: plan.key, successorID: saved.successorID };
    const committed = await store.write(plan.key, { ...(saved ?? creating), phase: promptStarted && plan.mode==="context" ? "created":"failed",
      noPrompt:!promptStarted,reason:"transport-failure" },{expectedPhase:saved?.phase});
    if (committed?.phase === "entered") return { action: "done", key: plan.key, successorID: committed.successorID };
    return отказ("transport-failure");
  }
}
