/** Нативный transport OpenCode V2. Не включает переход без доверенного caller/политики. */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";

const fingerprint = info => createHash("sha256").update(JSON.stringify({ projectID: info.projectID, permissions: info.permissions ?? null })).digest("hex");
export function окноOpenCode(info, effectiveAgent) {
  if (!info || typeof info.id !== "string" || !info.id.startsWith("ses_") || !info.location?.directory || !info.model?.id || !info.model.providerID || !(info.agent ?? effectiveAgent)) throw new Error("Incomplete native session metadata");
  return {
    id: info.id, cwd: realpathSync.native(info.location.directory), parentID: info.parentID ?? null,
    model: structuredClone(info.model), effort: info.model.variant ?? "default", agent: info.agent ?? effectiveAgent,
    permissionsFingerprint: fingerprint(info), createdAt: info.time?.created, transfer: structuredClone(info.metadata?.protocolTransfer ?? null),
  };
}

/** refresh/readEntry принадлежат принимающему протоколу: временные данные агента сюда не подставляются. */
export function транспортOpenCode(ctx, { source, effectiveAgent, refresh, readEntry }) {
  const original = окноOpenCode(source, effectiveAgent);
  if (realpathSync.native(ctx.location.directory) !== original.cwd) throw new Error("Native OpenCode location mismatch");
  for (const name of ["create", "get", "context", "prompt"]) if (typeof ctx.session[name] !== "function") throw new Error("Missing native OpenCode method " + name);
  if (typeof refresh !== "function" || typeof readEntry !== "function") throw new Error("Native evidence readers required");
  return {
    nativeUI: true, freshRoot: true, preserveSettings: true, refresh, readEntry,
    async create(plan) {
      if (plan.sourceID !== original.id || plan.cwd !== original.cwd || plan.permissionsFingerprint !== original.permissionsFingerprint) throw new Error("Source plan mismatch");
      // parentID/fork/history не передаются. Права копируются явно, а не теряются на default.
      return ctx.session.create({
        title: "Продолжение смены", model: structuredClone(source.model), agent: original.agent,
        ...(source.permissions === undefined ? {} : { permissions: structuredClone(source.permissions) }),
        metadata: { protocolTransfer: { sourceID: original.id, key: plan.key, ...(plan.knowledgeTransfer ? { knowledgeTransfer: plan.knowledgeTransfer } : {}) } },
      });
    },
    async read(id) {
      const info = await ctx.session.get({ sessionID: id });
      const messages = await ctx.session.context({ sessionID: id });
      return { ...окноOpenCode(info, original.agent), fresh: Array.isArray(messages) && messages.length === 0 };
    },
    async prompt(id, text) { return ctx.session.prompt({ sessionID: id, text }); },
  };
}
