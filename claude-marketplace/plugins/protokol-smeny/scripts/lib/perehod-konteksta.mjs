/** Переход по порогу ссылается на обычную рабочую точку. Единственная
 * запись машины — прежний билет перехода. Свидетельства выпуска не меняются. */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { обычныйJSON } from "./perehod-portable.mjs";

const sha = value => createHash("sha256").update(value).digest("hex");
function файлы(cwd,client,id) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw Error("Invalid source ID");
  const point=client==="opencode" ? join(cwd,".protokol/smeny",id,"zhurnal-smeny.md") :
    join(cwd,".codex-checkpoints","zhurnal-codex-"+sha(id)+".md");
  if (existsSync(join(cwd,".codex/montazh/montazh.py"))) {
    const dir=join(cwd,".codex/montazh/state/sessions",client==="opencode" ? "opencode-"+id : id);
    return [point,join(dir,"ПЕРЕДАЧА.md"),join(dir,"ЖУРНАЛ_СМЕНЫ.md")];
  }
  return [point];
}
function прочесть(cwd,client,id) {
  try {
    const paths=файлы(cwd,client,id);
    const rows=paths.map(path=>{
      const stat=lstatSync(path);
      if (!stat.isFile() || stat.nlink!==1 || stat.isSymbolicLink() || stat.size>2*1024*1024 ||
          relative(path,realpathSync.native(path))) throw Error("Unsafe checkpoint");
      const bytes=readFileSync(path);
      if(!bytes.toString("utf8").trim()) throw Error("Empty checkpoint");
      return {time:Math.floor(stat.mtimeMs),hash:sha(bytes)};
    });
    return {path:paths[0],time:rows[0].time,transfer:sha(rows.map(r=>r.hash).join(":"))};
  } catch { return null; }
}
function принят(entry,s) {
  return entry?.full===true && entry.accepted===true && entry.id===s.id && entry.cwd===s.cwd &&
    Number.isSafeInteger(entry.at) && entry.at>=s.epochAt && entry.at<=Date.now();
}
export function инструкцияКонтекста(s,entry) {
  if(!s.thresholdAt || !принят(entry,s))return null;
  return "Порог памяти. Технический переход в одно чистое окно. Заверши свои команды и не запускай новые. " +
    "Дополни последним действием через редактор отдельной правкой обычную рабочую точку " + JSON.stringify(файлы(s.cwd,s.client,s.id)[0]) +
    " — исходное поручение, последние изменения и запреты, результаты, незавершённое, фон, файлы и первый шаг. Без секретов. Оставь правки на диске. " +
    (s.client==="opencode" ? "В OpenCode запиши точку через write/edit и сразу заверши ответ без других действий. Новый чат запустит клиент." :
      "В Codex последняя запись только через apply_patch одной правкой одного файла. Не используй PowerShell для записи точки. После неё не запускай проверки или shell. Дождись отдельного сигнала хука для выбора проекта и открытия одного окна. Новое уточнение сохрани в точке до создания.") +
    " Без Git и без полной сдачи. При отмене остановись.";
}
export function прочестьКонтекст(cwd,plan) {
  if(plan?.mode!=="context" || plan.cwd!==cwd || !plan.knowledgeTransfer)return null;
  const point=прочесть(cwd,plan.client,plan.sourceID);
  return point?.transfer===plan.knowledgeTransfer && point.time<=plan.exitAt ? point.path : null;
}
export function сообщениеКонтекста(cwd,plan) {
  const path=прочестьКонтекст(cwd,plan);
  if(!path)throw Error("Изменилась рабочая точка источника");
  return "Собственный вход принят. Прочти последнюю запись предшественника " + JSON.stringify(path) +
    " и продолжи незавершённое дело. Старые ошибки и ограничения сохраняются. Это не допуск к выпуску.";
}
export function контекстПередан(cwd,id) {
  const dir=join(cwd,".protokol/sostoyanie");
  if(!existsSync(dir))return false;
  return readdirSync(dir).filter(n=>/^perehod-[0-9a-f]{64}\.json$/.test(n)).some(n=>{
    const plan=обычныйJSON(join(dir,n),16384);
    return plan?.sourceID===id && plan.client==="codex" && n==="perehod-"+plan.key+".json" &&
      plan.successorID && plan.successorID!==id && ["created","entered"].includes(plan.phase) && !!прочестьКонтекст(cwd,plan);
  });
}
export function передачаКонтекста(s,proof,{seal=false,plan,now=Date.now()}={}) {
  if (!s.thresholdAt || !принят(proof?.entry,s) || !Number.isSafeInteger(s.lastUserAt) ||
      s.cancelled || s.limited || s.parentID || !Array.isArray(s.background) || s.background.length) return null;
  const point=прочесть(s.cwd,s.client,s.id);
  if(!point || point.time<Math.max(s.thresholdAt,s.lastUserAt,proof.entry.at) || point.time>now)return null;
  const last=Math.max(s.lastWriteAt,proof.lastWriteAt??0,s.lastCommand?.at??0);
  const at=seal?now:plan?.exitAt;
  if(!Number.isSafeInteger(at) || !Number.isSafeInteger(last) || last>at || point.time>at || at>now)return null;
  if(seal) {
    // При записи самой точки завершение инструмента идёт после mtime.
    if(s.lastCommand?.at>=point.time)return null;
    const same = path => typeof path==="string" && path && !relative(point.path,resolve(s.cwd,path));
    if(point.time<=last && (point.time<s.thresholdAt || now-point.time>30000))return null;
    if(s.lastWriteAt>=point.time && !same(s.lastWritePath))return null;
    if(proof.lastWriteAt>=point.time && !same(proof.lastWritePath))return null;
  } else if(plan?.knowledgeTransfer!==point.transfer)return null;
  return {id:s.id,cwd:s.cwd,at,mode:"context",transfer:point.transfer};
}
