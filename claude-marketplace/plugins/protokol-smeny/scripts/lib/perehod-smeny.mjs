/**
 * Общий договор перехода SPEC27: сдача → одно чистое окно → полный вход.
 * Чистая мерка; native adapter передаёт проверенные ID/cwd/квитанцию/политику.
 * Эта функция не принимает текст «сдано» за квитанцию, не ставит меток и не создаёт окно.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export const ПЕРВЫЙ_ВХОД = "Войди в смену.";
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
  if (r.mode === "context" && !r.transfer) return отказ("knowledge-transfer");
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
