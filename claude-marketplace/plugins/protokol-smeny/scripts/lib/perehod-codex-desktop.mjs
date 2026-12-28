/** Desktop выполняет агент штатным инструментом; хук резервирует попытку ДО его запуска.
 * Никаких SDK-resume, фоновых процессов, внутренних API или создания по одному тексту модели.
 * input строит native reader; этот модуль не удостоверяет переданные извне свидетельства.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { оценитьПереход, ПЕРВЫЙ_ВХОД } from "./perehod-smeny.mjs";

const wait = reason => ({ action: "wait", reason });
const same = (plan, input) => {
  const fresh = оценитьПереход(input);
  return fresh.action === "create" && fresh.key === plan.key && fresh.mode === plan.mode && fresh.ordinaryExit === plan.ordinaryExit && fresh.ordinaryHandoff === plan.ordinaryHandoff && fresh.exitAt === plan.exitAt && fresh.knowledgeTransfer === plan.knowledgeTransfer &&
    isDeepStrictEqual(fresh.model, plan.model) && fresh.effort === plan.effort &&
    fresh.agent === plan.agent && fresh.permissionsFingerprint === plan.permissionsFingerprint;
};
export const ключПопыткиDesktop = key => createHash("sha256").update("codex-desktop-create:" + key).digest("hex");
export function поручениеНовогоCodex(plan) {
  // Identity and admission are carried by native Desktop delivery and the
  // protected attempt, never by instructions or a key in the new prompt.
  return ПЕРВЫЙ_ВХОД;
}

export function аргументыНовогоCodex(plan, projectID) {
  return { target: { type: "project", projectId: projectID, environment: { type: "local" } },
    model: plan.model.id, thinking: plan.effort, prompt: поручениеНовогоCodex(plan) };
}
function parseResult(response) {
  if (!response || response.isError === true) return null;
  const blocks = response.content;
  if (Array.isArray(blocks)) {
    const text = blocks.filter(b => b?.type === "text");
    if (text.length !== 1) return null;
    try { return JSON.parse(text[0].text); } catch { return null; }
  }
  return response;
}

/** Один model-visible запрос. Повтор Stop не заказывает ещё одно создание. */
export async function запроситьDesktop(input, store) {
  const plan = оценитьПереход(input);
  if (plan.action !== "create" || input.session.client !== "codex") return plan;
  const previous = await store.read(plan.key);
  if (previous && previous.phase!=="review-declined") return previous.phase === "entered" ? { action: "done", successorID: previous.successorID } : wait("already-requested");
  if (!await store.reserve(plan.key, { ...plan, client: "codex", phase: "requested", ...(input.session.rearmed ? {rearmed:true}:{}), epoch: input.session.epoch, sourceTranscript: input.session.transcript })) return wait("reserved");
  return { ...plan, action: "request-desktop", reason:
    (plan.mode === "context" && !plan.ordinaryExit ? "Контекст сохранён. Полная сдача и проверки выпуска остаются отдельными. " : "Смена штатно сдана после собственного порога. ") +
    "Выполни один переход штатными инструментами Codex Desktop: " +
    "сначала list_projects, выбери единственный local-проект с физическим корнем " + JSON.stringify(plan.cwd) +
    ", затем create_thread с target project/local, прежними моделью/effort и следующим prompt:\n" + поручениеНовогоCodex(plan) +
    "\nПри неизвестном результате не повторяй создание. Не используй projectless, fork, SDK или headless. " +
    "Если нужного проекта или инструмента нет, сообщи точный блокер, сохрани старое окно и остановись." };
}

/** Список берётся только из настоящего PostToolUse list_projects. */
export async function связатьПроектDesktop(plan, response, store, physical = p => p) {
  if (plan?.phase !== "requested") return wait("phase");
  const result = parseResult(response);
  if (!Array.isArray(result?.projects)) return wait("projects-unknown");
  const matching = result.projects.filter(p => {
    try { return p.projectKind === "local" && p.hostId === "local" && typeof p.projectId === "string" &&
      physical(p.path) === plan.cwd && Array.isArray(p.rootPaths) && p.rootPaths.length === 1 && physical(p.rootPaths[0]) === plan.cwd; }
    catch { return false; }
  });
  if (matching.length !== 1) return wait("project-ambiguous");
  const value = { ...plan, projectID: matching[0].projectId };
  const committed = await store.write(plan.key, value, { expectedPhase: "requested", expectedExitAt: plan.exitAt });
  return committed?.phase === "requested" ? committed : wait("phase-changed");
}

/** PreToolUse: привязанный project/local и точный полный prompt; резерв попытки атомарен. */
export async function разрешитьСозданиеDesktop(plan, input, args, callID, store) {
  if (plan?.phase !== "requested" || !plan.projectID || typeof callID !== "string" || !callID ||
      !same(plan, input) || !isDeepStrictEqual(args, аргументыНовогоCodex(plan, plan.projectID))) return wait("create-not-authorized");
  if (store.reserveSource && !await store.reserveSource("codex", plan.sourceID, plan.key, input.returnedKey)) return wait("source-already-reserved");
  if (!await store.reserve(ключПопыткиDesktop(plan.key), { phase: "creating", sourceID: plan.sourceID, callID, key: plan.key })) return wait("create-already-attempted");
  const committed = await store.write(plan.key, { ...plan, phase: "creating", callID }, { expectedPhase: "requested", expectedExitAt: plan.exitAt });
  if (committed?.phase !== "creating" || committed.callID !== callID) return wait("phase-changed");
  return { action: "allow", key: plan.key };
}

/** PostToolUse: совпадение настоящего callID. Даже ошибка после возможного создания не разрешает повтор. */
export async function завершитьСозданиеDesktop(plan, response, callID, store, { cancelled = false } = {}) {
  if (plan?.phase !== "creating" || plan.callID !== callID) return wait("call-identity");
  const result = parseResult(response);
  const id = result?.threadId;
  const okay = typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) && id !== plan.sourceID;
  const value = { ...plan, phase: okay && !cancelled ? "created" : "failed", ...(okay ? { successorID: id, ...(plan.mode==="context" && !cancelled ? {pendingAdmission:true,createdAtVerified:Date.now()}:{}) } : { reason: "creation-result-unknown" }),
    ...(cancelled ? { reason: "source-cancelled" } : {}) };
  const committed = await store.write(plan.key, value, { expectedPhase: "creating", expectedCallID: callID });
  return committed.phase === "entered" ? { action: "done", successorID: committed.successorID } :
    okay && committed?.phase === "created" && committed.successorID === id ? { action: "verify-entry", successorID: id } : wait("creation-result-unknown");
}
