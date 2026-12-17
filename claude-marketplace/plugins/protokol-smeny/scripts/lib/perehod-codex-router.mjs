/** Единственная личная Codex-обвязка сопровождает настоящие nested Desktop tools. */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { обычныйJSON } from "./perehod-portable.mjs";
import { политикаПерехода } from "./perehod-policy.mjs";
import { хранилищеПереходов } from "./perehod-store.mjs";
import { оценитьПереход, принятьВход } from "./perehod-smeny.mjs";
import { запроситьDesktop, связатьПроектDesktop, разрешитьСозданиеDesktop, завершитьСозданиеDesktop, аргументыНовогоCodex, поручениеНовогоCodex } from "./perehod-codex-desktop.mjs";
import { прочестьОкноПереходаCodex, свидетельстваПолногоCodex, свидетельстваПроектногоCodex, свежестьПослеВыходаCodex, порогПереходаCodex, неподтверждённаяПодготовкаCodex } from "./perehod-codex-native.mjs";

const context = (event, text) => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
const deny = text => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: text } });
const name = input => String(input.tool_name ?? "").replace(/^mcp__codex_app[._]+/, "");
const uuid = id => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const attempt = r => r.phase === "creating" && typeof r.callID === "string" && /^[a-f0-9]{64}$/.test(r.key ?? "") && !r.action;
const claimData = text => typeof text === "string" ? /^Переход смены Codex\. Источник: ([a-f0-9-]{36}); ключ перехода: ([a-f0-9]{64})\./i.exec(text) : null;
const claim = text => !!claimData(text);
function входМерки(native, proof, authorization, { projectTrusted, repeat = false } = {}) {
  const fresh = свежестьПослеВыходаCodex(native, proof?.receipt?.at ?? 0, { projectTrusted, lastWriteAt: proof?.lastWriteAt ?? 0 });
  return { now: Date.now(), policy: authorization, receipt: proof?.receipt,
    session: { ...native, lastWriteAt: fresh.lastWriteAt },
    event: { root: true, phase: "after-exit", stockExitCompleted: !!proof?.receipt, activeTools: 0,
      cancelled: native.cancelled, plan: Boolean(native.control?.permission_mode === "plan" || native.control?.collaboration_mode?.mode === "plan"),
      budget: native.limited ? "exhausted" : "native-enforced", repeat, continue: true, background: fresh.background } };
}

export async function переходDesktopCodex(input, { prepare = value => value, evidence = прочестьОкноПереходаCodex, proofs = свидетельстваПолногоCodex, projectTrusted = false, policy = политикаПерехода, storeFor = хранилищеПереходов } = {}) {
  const event = input.hook_event_name, tool = name(input);
  if (!["PostToolUse", "PreToolUse", "Stop"].includes(event)) return null;
  const isCreate = tool === "create_thread";
  const cwd = realpathSync.native(input.cwd), authorization = policy(cwd, "codex");
  const folder = join(cwd, ".protokol/sostoyanie");
  const records = existsSync(folder) ? readdirSync(folder).filter(n => /^perehod-[a-f0-9]{64}\.json$/.test(n))
    .map(n => обычныйJSON(join(folder, n), 16384)).filter(r => r && (r.client === "codex" || (r.client == null && uuid(r.sourceID)))) : [];
  const pending = records.filter(r => r.sourceID === input.session_id && r.cwd === cwd && r.action === "create" && r.phase !== "entered");
  if (pending.length > 1) return event === "PreToolUse" && isCreate ? deny("Несколько эпох перехода требуют сверки; повторное создание запрещено.") : null;
  const record = pending[0];
  const bound = records.some(r => r.action === "create" && r.phase !== "entered" && r.successorID === input.session_id);
  const activeAttempts = records.filter(r => attempt(r) &&
    !records.some(done => done.key === r.key && done.sourceID === r.sourceID &&
      (done.phase === "entered" || (done.phase === "not-created" && done.action === "cancelled" &&
       done.callID === r.callID && done.reason === "knowledge-changed-before-create"))));
  const unknownAttempt = activeAttempts.some(r => r.sourceID === input.session_id);
  if (event === "PreToolUse" && isCreate && unknownAttempt) return deny("Попытка создания уже зафиксирована. Пока её результат не принят, повтор запрещён, даже при повреждении основной записи.");
  const cancelled = input.continue === false || ["cancelled", "canceled", "user_cancelled", "interrupted"].includes(input.reason);
  const modeDenied = Boolean(input.agent_id || input.permission_mode === "plan" || cancelled);
  if (event === "PreToolUse" && isCreate && claim(input.tool_input?.prompt) && (!authorization || modeDenied))
    return deny("Автоматический переход не разрешён в текущей политике или режиме.");
  const possibleIncoming = records.some(r => r.phase !== "entered" && r.sourceID !== input.session_id && r.action === "create") || activeAttempts.some(r => r.sourceID !== input.session_id);
  if (event === "PreToolUse" && !authorization && !possibleIncoming && !records.some(r => r.phase === "entered" && r.successorID === input.session_id)) {
    // Потеря обеих локальных записей не превращает реальную доставку К-03 в обычное независимое окно.
    // Identity-only ничего не разрешает и не удостоверяет права: он нужен только для этого отказа.
    const identity = evidence(input, { identityOnly: true });
    if (claim(identity?.delivery?.text) || identity?.delivery?.text === "Войди в смену.") return deny("Нативное окно заявляет переход К-03, но его защитная запись утрачена. Политика выключена; работу не начинай до восстановления связи.");
  }
  // Уже начатый побочный эффект надо учесть даже после выключения policy/отмены: иначе B останется неизвестным.
  if (event === "PostToolUse" && isCreate && record?.phase === "creating" && !input.agent_id) {
    const result = await завершитьСозданиеDesktop(record, input.tool_response, input.tool_use_id, storeFor(cwd), { cancelled });
    return context(event, result.action === "verify-entry" ? "Создано окно " + result.successorID + ". Создание не повторять; его собственный полный вход проверяется отдельно. Предметную работу продолжает новое окно, этот ход заверши. Старый чат сохрани." :
      result.action === "done" ? "Собственный полный вход окна " + result.successorID + " подтверждён. Этот ход заверши, старый чат сохрани." :
        "Результат перехода: " + result.reason + ". Не повторяй создание.");
  }
  if ((!authorization || modeDenied) && !possibleIncoming)
    return event === "PreToolUse" && isCreate && record ? deny("Переход отключён, отменён или не разрешён в этом режиме. Создание не запускается.") : null;
  input = prepare(input);
  const threshold = порогПереходаCodex(cwd, { projectTrusted });
  const native = evidence(input, { ignoreUserText: record?.continuationReason ? [record.continuationReason] : [], threshold });
  if (!native) {
    const identity = evidence(input, { identityOnly: true });
    const incomingUnknown = identity?.delivery && records.some(r => r.action === "create" && r.phase !== "entered" &&
      r.sourceID === identity.delivery.sourceID && identity.delivery.text === поручениеНовогоCodex(r));
    // До ответа create ID B ещё нет. Неизвестный вход в тот же корень удерживается, пока side effect не связан.
    // Достоверные независимые окна этот предохранитель не затрагивает.
    const unboundCreation = records.some(r => r.action === "create" && ["creating", "failed", "unknown"].includes(r.phase) && !r.successorID && r.sourceID !== input.session_id) || activeAttempts.some(r => r.sourceID !== input.session_id);
    return event === "PreToolUse" && ((isCreate && (record || claim(input.tool_input?.prompt))) || bound || incomingUnknown || unboundCreation) ?
      deny("Нативные настройки входящего окна не подтверждены; существующее или ещё не связанное создание удержано до сверки.") : null;
  }
  const store = storeFor(cwd);
  const incoming = records.filter(r => r.phase !== "entered" && r.cwd === cwd && native.delivery?.sourceID === r.sourceID && native.delivery.text === поручениеНовогоCodex(r));
  const declared = claimData(native.delivery?.text);
  const completedIncoming = declared && records.some(r => r.phase === "entered" && r.sourceID === native.delivery.sourceID && r.sourceID === declared[1] && r.key === declared[2] && r.successorID === native.id);
  if ((bound || (declared && !completedIncoming)) && !incoming.length)
    return event === "PreToolUse" ? deny("Подлинная доставка полного поручения этому окну не подтверждена.") : null;
  if (incoming.length > 1) return event === "PreToolUse" ? deny("Неоднозначная связь нового окна: работа удержана до сверки.") : null;
  if (incoming.length) {
    const source = incoming[0];
    const sameSettings = source.phase === "created" && source.successorID === native.id && native.createdAt >= source.exitAt &&
      source.model.id === native.model.id && source.model.providerID === native.model.providerID &&
      source.effort === native.effort && source.agent === native.agent && source.permissionsFingerprint === native.permissionsFingerprint;
    if (!sameSettings) return event === "PreToolUse" ? deny("ID нового окна, модель или права ещё не подтверждены. Не начинай работу, сохрани старый чат.") :
      context(event, "Переход не принят: связь окна или его настройки требуют сверки; продуктовую работу не начинай.");
    const sourceWindow = source.sourceTranscript ? evidence(prepare({ ...input, session_id: source.sourceID, transcript_path: source.sourceTranscript }),
      { ignoreUserText: source.continuationReason ? [source.continuationReason] : [], threshold }) : null;
    if (!sourceWindow || sourceWindow.id !== source.sourceID || sourceWindow.epoch !== source.epoch ||
        sourceWindow.cancelled || sourceWindow.limited || sourceWindow.control?.collaboration_mode?.mode === "plan" ||
        sourceWindow.lastUserAt > source.exitAt || sourceWindow.permissionsFingerprint !== source.permissionsFingerprint ||
        sourceWindow.model.id !== source.model.id || sourceWindow.model.providerID !== source.model.providerID || sourceWindow.effort !== source.effort || sourceWindow.agent !== source.agent)
      return event === "PreToolUse" ? deny("После создания изменились условия исходной смены или их нельзя подтвердить. Работу нового окна не начинай до сверки.") : null;
    const sourceProof = await proofs(cwd, source.sourceID) ??
      await свидетельстваПроектногоCodex(cwd, source.sourceID, sourceWindow, { trusted: projectTrusted, successorID: native.id, expectedTransfer: source.knowledgeTransfer ?? null });
    // У уже созданного B есть ранее выданный durable-допуск, даже если новые переходы выключены.
    // Это только повторная чистая мерка, не новое разрешение вызвать create.
    const sourcePlan = оценитьПереход(входМерки(sourceWindow, sourceProof, { approved: true, cwd, clients: ["codex"] }, { projectTrusted }));
    if (sourcePlan.action !== "create" || sourcePlan.key !== source.key || sourcePlan.exitAt !== source.exitAt || sourcePlan.knowledgeTransfer !== source.knowledgeTransfer)
      return event === "PreToolUse" ? deny("Исходная сдача уже не свежая либо после неё появился или неизвестен фон. Полный вход получателя не принят.") : null;
  }
  if (modeDenied) return event === "PreToolUse" && isCreate && record ? deny("Переход отменён или не разрешён в этом режиме.") : null;
  const proof = await proofs(cwd, input.session_id) ??
    await свидетельстваПроектногоCodex(cwd, input.session_id, native, { trusted: projectTrusted });
  // Новый агент удостоверяет свой вход штатным reader, а не строкой из prompt.
  for (const source of incoming.filter(r => r.successorID === native.id && r.phase === "created")) {
    const target = { ...native, transfer: { key: source.key, sourceID: source.sourceID } };
    const accepted = принятьВход(source, target, proof?.entry, native.id);
    if (accepted.action === "done") await store.write(source.key, accepted);
  }
  if (!authorization) return event === "PreToolUse" && isCreate && record ? deny("Новые переходы отключены личной политикой.") : null;
  const current = входМерки(native, proof, authorization, { projectTrusted, repeat: input.stop_hook_active === true });
  const valid = оценитьПереход(current).action === "create";
  if (event === "PreToolUse" && isCreate && (record || valid || claim(input.tool_input?.prompt))) {
    const allowed = await разрешитьСозданиеDesktop(record, current, input.tool_input, input.tool_use_id, store);
    if (allowed.action === "allow" && record?.knowledgeTransfer) {
      // A manual recipient may have claimed the snapshot between the first
      // proof and the create reservation. New recipients now see the protected
      // creating record and cannot claim until its real successor ID is known.
      const again = await proofs(cwd, input.session_id) ??
        await свидетельстваПроектногоCodex(cwd, input.session_id, native, { trusted: projectTrusted });
      const check = оценитьПереход(входМерки(native, again, authorization, { projectTrusted }));
      if (check.action !== "create" || check.key !== record.key || check.exitAt !== record.exitAt || check.knowledgeTransfer !== record.knowledgeTransfer) {
        const creating = await store.read(record.key);
        await store.write(record.key, { ...creating, phase: "not-created", action: "cancelled", reason: "knowledge-changed-before-create" },
          { expectedPhase: "creating", expectedCallID: input.tool_use_id });
        return deny("Закрытая передача изменилась или уже занята; create не вызывался.");
      }
    }
    return allowed.action === "allow" ? null : deny("Переход Desktop удержан: " + allowed.reason + ". Не повторяй создание вслепую.");
  }
  if (event === "PostToolUse" && record?.phase === "requested" && tool === "list_projects" && valid) {
    const bound = await связатьПроектDesktop(record, input.tool_response, store, p => realpathSync.native(p));
    return context(event, bound.projectID ? "Вызови ровно один штатный create_thread с этими точными аргументами:\n" + JSON.stringify(аргументыНовогоCodex(bound, bound.projectID)) : "Переход удержан: " + bound.reason + ". Вариант projectless и другую папку не использовать.");
  }
  if (!valid && event === "PostToolUse" && proof?.receipt && native.thresholdAt && native.lastCommand?.at > proof.receipt.at &&
      неподтверждённаяПодготовкаCodex(native.lastCommand.command, cwd, native.id, projectTrusted))
    return context(event, "Штатная квитанция найдена, но общий код составной команды не подтверждает обязательную подготовку. Не открывай новое окно. Проверь исход каждого шага и фон родными приборами линии. Для подтверждённой составной PowerShell-формы нужен собственный git-podgotovka-codex.mjs для Git и немедленный if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } после каждого обязательного шага. Прежнее зелёное свидетельство не заменяет успех текущей подготовки.");
  if (!valid || input.stop_hook_active === true || (record && !["requested"].includes(record.phase))) return null;
  if (event === "PostToolUse" && !record) {
    const result = await запроситьDesktop(current, store);
    return result.action === "request-desktop" ? context(event, result.reason) : null;
  }
  if (event === "Stop") {
    let reason = record?.continuationReason;
    if (!record) {
      const result = await запроситьDesktop(current, store);
      if (result.action !== "request-desktop") return null;
      reason = result.reason;
    }
    if (!reason) reason = "Штатная сдача подтверждена. Заверши уже зарезервированный переход: list_projects, затем единственный create_thread project/local с полным входом. Не создавай дубль при неизвестном результате.";
    const key = record?.key ?? оценитьПереход(current).key;
    const once = createHash("sha256").update("codex-desktop-continuation:" + key).digest("hex");
    if (!await store.reserve(once, { phase: "continuation", sourceID: native.id })) return null;
    const saved = await store.write(key, { ...(await store.read(key)), continuationReason: reason }, { expectedPhase: "requested" });
    if (saved?.phase !== "requested") return null;
    return { decision: "block", reason };
  }
  return null;
}
