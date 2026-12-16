/** Реактивный переход родного профиля OpenCode: только после durable execution.succeeded. */
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { профильOpenCode, роднойСтартOpenCode, свидетельстваOpenCode, работаOpenCode, свежестьСдачиOpenCode, пишетВСостояниеПерехода } from "./perehod-opencode-profiles.mjs";
import { папкаСостояния, записатьСостояние } from "./sostoyanie.mjs";
import { обычныйJSON } from "./perehod-portable.mjs";
import { политикаПерехода } from "./perehod-policy.mjs";
import { хранилищеПереходов } from "./perehod-store.mjs";
import { выполнитьПереход, принятьВход, ключПерехода } from "./perehod-smeny.mjs";
import { окноOpenCode, транспортOpenCode } from "./perehod-opencode.mjs";

const valid = id => typeof id === "string" && /^ses_[A-Za-z0-9]{1,75}$/.test(id);
export function роутерПереходаOpenCode(ctx, directory, { projectTrusted = false, proofs = свидетельстваOpenCode, policyFor = политикаПерехода, nativeStartFor = роднойСтартOpenCode } = {}) {
  const cwd = realpathSync.native(directory);
  const policy = () => {
    return профильOpenCode(cwd, { projectTrusted }) ? policyFor(cwd, "opencode") : null;
  };
  const path = id => join(папкаСостояния(cwd), "perehod-epoch-" + id + ".json");
  const load = id => valid(id) ? обычныйJSON(path(id)) : null;
  const save = (id, value) => записатьСостояние(path(id), JSON.stringify(value));
  const starts = new Map();
  const proofFor = (id,extra={}) => {
    const epoch=load(id);
    return proofs(cwd,id,{projectTrusted,epochAt:epoch?.epochAt,nativeStartAt:epoch?.nativeStartAt,...extra});
  };
  async function entry(id) {
    if (!policy() || !valid(id)) return null;
    const info = await ctx.session.get({ sessionID: id });
    const tag = info.metadata?.protocolTransfer;
    if (!tag || !/^[a-f0-9]{64}$/.test(tag.key) || !valid(tag.sourceID)) return null;
    const store = хранилищеПереходов(cwd), record = await store.read(tag.key);
    if (!record || record.successorID !== id || record.sourceID !== tag.sourceID || !["created", "prompted"].includes(record.phase)) return null;
    const epoch = load(id);
    const proof = (await proofFor(id))?.entry;
    if(record.knowledgeTransfer){
      const sourceEpoch=load(record.sourceID);
      const source=await proofFor(record.sourceID,{successorID:id,expectedTransfer:record.knowledgeTransfer});
      if(source?.receipt?.transfer!==record.knowledgeTransfer)return null;
    }
    const accepted = принятьВход(record, окноOpenCode(info, record.agent), proof, id);
    if (accepted.action === "done") await store.write(tag.key, { ...record, ...accepted });
    return accepted;
  }
  return {
    protect(input){return профильOpenCode(cwd,{projectTrusted})&&пишетВСостояниеПерехода(input,cwd)?"Папку состояния автосмены пишут только её штатные приборы; квитанции и резервирование не являются заметками агента.":null;},
    async beginStart(id, reason) {
      if (!policy() || !valid(id)) return null;
      const before = профильOpenCode(cwd,{projectTrusted}) === "redaktum" ? await nativeStartFor(cwd,id) : null;
      const attempt={id,reason,before,at:Date.now()}; starts.set(id,attempt); return attempt;
    },
    async start(id, reason, attempt, hooksSucceeded = false) {
      if (!policy() || !valid(id)) return;
      const info = await ctx.session.get({ sessionID: id });
      if (info.parentID || realpathSync.native(info.location.directory) !== cwd) return;
      const completedAt=Date.now(), pending=starts.get(id); starts.delete(id);
      const causal=attempt && attempt===pending && attempt.id===id && attempt.reason===reason;
      const at = causal ? attempt.at : completedAt;
      let nativeStartAt=null;
      if (профильOpenCode(cwd,{projectTrusted}) === "redaktum" && causal && hooksSucceeded) {
        const after=await nativeStartFor(cwd,id);
        if (Number.isSafeInteger(after) && after > 0 && after !== attempt.before && after >= at && after <= completedAt) nativeStartAt=after;
      }
      save(id, { id, cwd, epoch: reason + ":" + at, epochAt: at, nativeStartAt });
    },
    async afterTool(id, usage) {
      if (!policy() || !valid(id)) return;
      await entry(id);
      const epoch = load(id);
      if (!epoch || epoch.id !== id || epoch.cwd !== cwd) return;
      if(epoch.idleCheck){delete epoch.idleCheck;save(id,epoch);}
      if (epoch.thresholdAt || !Number.isSafeInteger(usage?.used) || !Number.isSafeInteger(usage?.threshold) || usage.threshold <= 0 || usage.used < usage.threshold) return;
      save(id, { ...epoch, thresholdAt: Date.now() });
    },
    async idle(id, background, accepted, repeat) {
      if (!policy() || !valid(id)) return;
      const epoch = load(id);
      if (!epoch) return;
      const known=Array.isArray(background);
      save(id, { ...epoch, idleCheck: { at: Date.now(), accepted: known && accepted === true, repeat: repeat !== false, backgroundCount: known ? background.length : null } });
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
        const native = окноOpenCode(info, agent);
        // A claimed M receipt is scoped to the sole persisted successor. Never use it to create another window.
        const transferKey=ключПерехода({...native,client:"opencode",epoch:epoch.epoch,thresholdAt:epoch.thresholdAt});
        const previous=await хранилищеПереходов(cwd).read(transferKey);
        let scoped={};
        if (previous?.knowledgeTransfer && ["created","prompted","entered"].includes(previous.phase)) {
          if (previous.key!==transferKey || previous.sourceID!==id || previous.cwd!==cwd || !valid(previous.successorID) || previous.successorID===id) return null;
          scoped={successorID:previous.successorID,expectedTransfer:previous.knowledgeTransfer};
        }
        let proof = await proofFor(id,scoped);
        if (!proof?.receipt && previous?.phase === "created" && scoped.successorID) {
          // Before the first prompt B cannot have claimed its source yet. A created record still forbids another create.
          const unclaimed=await proofFor(id);
          if (unclaimed?.receipt?.transfer===previous.knowledgeTransfer) proof=unclaimed;
        }
        if (!proof?.entry || proof.entry.id !== id || proof.entry.cwd !== cwd || proof.entry.full !== true || proof.entry.accepted !== true || !proof.receipt || !Number.isSafeInteger(proof.entry.at) || proof.entry.at < epoch.epochAt || proof.entry.at > proof.receipt.at) return null;
        let lastWriteAt=proof.lastWriteAt;
        if(proof.profile!=="portable"){
          const fresh=свежестьСдачиOpenCode(работаOpenCode(messages,id),proof.receipt,proof.profile,cwd,id);
          if(fresh===null)return null;lastWriteAt=Math.max(lastWriteAt,fresh);
        }
        return { now, policy: p, receipt: proof.receipt,
          session: { ...native, client: "opencode", epoch: epoch.epoch, epochAt: epoch.epochAt, thresholdAt: epoch.thresholdAt, lastUserAt: user?.time?.created, lastWriteAt },
          event: { root: true, idle: true, cancelled: false, plan: false, budget: "native-enforced", repeat: epoch.idleCheck.repeat, continue: true, background: [] }, source: info };
      }
      const input = await evidence();
      if (!input) return null;
      const transport = транспортOpenCode(ctx, { source: input.source, effectiveAgent: input.session.agent,
        refresh: async () => await evidence() ?? {},
        readEntry: async sid => {
          const own = (await proofFor(sid))?.entry;
          if (input.receipt.transfer) {
            const source = await proofFor(id,{successorID:sid,expectedTransfer:input.receipt.transfer});
            if (source?.receipt?.transfer !== input.receipt.transfer) return null;
          }
          return own;
        },
      });
      return выполнитьПереход(input, { store: хранилищеПереходов(cwd), transport });
    },
  };
}
