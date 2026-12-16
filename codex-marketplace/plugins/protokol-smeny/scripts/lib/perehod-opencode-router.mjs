/** Реактивный переход переносимого профиля OpenCode: только после durable execution.succeeded. */
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { найтиНастройки } from "./nastroyki.mjs";
import { папкаСостояния, записатьСостояние } from "./sostoyanie.mjs";
import { обычныйJSON, свидетельстваPortable } from "./perehod-portable.mjs";
import { политикаПерехода } from "./perehod-policy.mjs";
import { хранилищеПереходов } from "./perehod-store.mjs";
import { выполнитьПереход, принятьВход } from "./perehod-smeny.mjs";
import { окноOpenCode, транспортOpenCode } from "./perehod-opencode.mjs";

const valid = id => typeof id === "string" && /^ses_[A-Za-z0-9]{1,75}$/.test(id);
export function роутерПереходаOpenCode(ctx, directory) {
  const cwd = realpathSync.native(directory);
  const policy = () => {
    const cfg = найтиНастройки(cwd);
    return cfg.есть && !cfg.ошибка && realpathSync.native(cfg.корень) === cwd ? политикаПерехода(cwd, "opencode") : null;
  };
  const path = id => join(папкаСостояния(cwd), "perehod-epoch-" + id + ".json");
  const load = id => valid(id) ? обычныйJSON(path(id)) : null;
  const save = (id, value) => записатьСостояние(path(id), JSON.stringify(value));
  async function entry(id) {
    if (!policy() || !valid(id)) return null;
    const info = await ctx.session.get({ sessionID: id });
    const tag = info.metadata?.protocolTransfer;
    if (!tag || !/^[a-f0-9]{64}$/.test(tag.key) || !valid(tag.sourceID)) return null;
    const store = хранилищеПереходов(cwd), record = await store.read(tag.key);
    if (!record || record.successorID !== id || record.sourceID !== tag.sourceID || !["created", "prompted"].includes(record.phase)) return null;
    const proof = свидетельстваPortable(cwd, id)?.entry;
    const accepted = принятьВход(record, окноOpenCode(info, record.agent), proof, id);
    if (accepted.action === "done") await store.write(tag.key, accepted);
    return accepted;
  }
  return {
    async start(id, reason) {
      if (!policy() || !valid(id)) return;
      const info = await ctx.session.get({ sessionID: id });
      if (info.parentID || realpathSync.native(info.location.directory) !== cwd) return;
      const at = Date.now(); save(id, { id, cwd, epoch: reason + ":" + at, epochAt: at });
    },
    async afterTool(id, usage) {
      if (!policy() || !valid(id)) return;
      await entry(id);
      const epoch = load(id);
      if (!epoch || epoch.id !== id || epoch.cwd !== cwd || epoch.thresholdAt || !Number.isSafeInteger(usage?.used) || !Number.isSafeInteger(usage?.threshold) || usage.threshold <= 0 || usage.used < usage.threshold) return;
      save(id, { ...epoch, thresholdAt: Date.now() });
    },
    async idle(id, background, accepted, repeat) {
      if (!policy() || !valid(id)) return;
      const epoch = load(id);
      if (!epoch || !Array.isArray(background)) return;
      save(id, { ...epoch, idleCheck: { at: Date.now(), accepted: accepted === true, repeat: repeat !== false, backgroundCount: background.length } });
    },
    async completed(event) {
      const id = event?.data?.sessionID;
      if (event?.type !== "session.execution.succeeded" || !policy() || !valid(id)) return null;
      await entry(id);
      async function evidence() {
        const now = Date.now(), p = policy(), epoch = load(id);
        const info = await ctx.session.get({ sessionID: id });
        if (!p || !epoch?.thresholdAt || info.parentID || info.outcome !== "succeeded" || info.time?.idle !== event.created || info.time.idle < info.time.busy || !epoch.idleCheck?.accepted || epoch.idleCheck.repeat !== false || epoch.idleCheck.backgroundCount !== 0 || epoch.idleCheck.at < info.time.busy || epoch.idleCheck.at > event.created) return null;
        const messages = await ctx.session.context({ sessionID: id });
        const user = [...messages].reverse().find(m => m.type === "user");
        const assistant = [...messages].reverse().find(m => m.type === "assistant");
        const agent = info.agent ?? assistant?.agent;
        // Режим плана и неизвестные агенты не получают автоматический запуск другого окна.
        if (agent !== "build" || assistant?.error) return null;
        const native = окноOpenCode(info, agent), proof = свидетельстваPortable(cwd, id);
        if (!proof) return null;
        return { now, policy: p, receipt: proof.receipt,
          session: { ...native, client: "opencode", epoch: epoch.epoch, epochAt: epoch.epochAt, thresholdAt: epoch.thresholdAt, lastUserAt: user?.time?.created, lastWriteAt: proof.lastWriteAt },
          event: { root: true, idle: true, cancelled: false, plan: false, budget: "native-enforced", repeat: epoch.idleCheck.repeat, continue: true, background: [] }, source: info };
      }
      const input = await evidence();
      if (!input) return null;
      const transport = транспортOpenCode(ctx, { source: input.source, effectiveAgent: input.session.agent,
        refresh: async () => await evidence() ?? {},
        readEntry: async sid => свидетельстваPortable(cwd, sid)?.entry,
      });
      return выполнитьПереход(input, { store: хранилищеПереходов(cwd), transport });
    },
  };
}
