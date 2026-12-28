/** Existing project admission/exit readers. No portable passport or replacement exam. */
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { судить, путиИнструмента } from "./zamok.mjs";
import { найтиНастройки } from "./nastroyki.mjs";
import { обычныйJSON, свидетельстваPortable } from "./perehod-portable.mjs";
const stamp = value => typeof value === "number" ? (Number.isSafeInteger(value) ? value : 0) : (Date.parse(value ?? "") || 0);
const valid = id => typeof id === "string" && /^ses_[A-Za-z0-9]{1,75}$/.test(id);
const physical = path => realpathSync.native(path);
function bytes(file, max = 64 * 1024 * 1024) {
  const s = lstatSync(file);
  if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > max || physical(file) !== resolve(file)) throw new Error("Unsafe project evidence");
  return readFileSync(file);
}
function jsonLines(file) { return bytes(file).toString("utf8").split(/\r?\n/).filter(s => s.trim()).map(s => JSON.parse(s)); }
async function moduleAt(cwd, name) { const file = join(cwd, name); bytes(file, 8 * 1024 * 1024); return import(pathToFileURL(file).href); }
export function профильOpenCode(cwd, { projectTrusted = false } = {}) {
  try {
    const cfg = найтиНастройки(cwd);
    if (cfg.есть && !cfg.ошибка && physical(cfg.корень) === cwd) return "portable";
    if (projectTrusted) {
      const marker = join(cwd, ".claude/liniya");
      if (existsSync(marker)) {
        const line = bytes(marker, 128).toString("utf8").replace(/^\uFEFF/, "").trim();
        if (["sonentis", "redaktum"].includes(line)) return line;
      }
      if (existsSync(join(cwd, ".codex/montazh/montazh.py"))) return "montage";
    }
    if (existsSync(join(cwd, "ПРОТОКОЛ_СТАНЦИИ/pribory/obshchee.py"))) return "station";
  } catch { /* Missing/untrusted profile never becomes a basic admission. */ }
  return null;
}
function scopedReceipt(file, id, cwd, epochAt, now) {
  const row = обычныйJSON(file), at = stamp(row?.когда ?? row?.kogda);
  try {
    if ((row?.сессия ?? row?.sessiya) !== id || physical(row.корень ?? row.koren) !== cwd || at < epochAt || at > now) return null;
    return { id, cwd, at };
  } catch { return null; }
}
/** Only trusted native context parts, never an assistant's textual claim of a successful command. */
export function работаOpenCode(messages, id) {
  if (!Array.isArray(messages)) return null;
  const commands = []; let lastWriteAt = 0, lastWritePath = null;
  for (const m of messages) {
    if (m.sessionID && m.sessionID !== id) return null;
    if (["model-switched", "agent-switched", "location-switched", "shell"].includes(m.type)) {
      const at = stamp(m.time?.completed ?? m.time?.created); if (!at) return null;
      if(at>=lastWriteAt){lastWriteAt=at;lastWritePath=null;}
    }
    if (m.type !== "assistant") continue;
    for (const part of m.content ?? []) {
      if (part.type !== "tool") continue;
      const s = part.state, at = stamp(part.time?.completed), start = stamp(part.time?.ran ?? part.time?.created);
      if (!["completed", "error"].includes(s?.status) || !at || !start || start > at) return null;
      if (part.name === "shell") {
        commands.push({ command: s.input?.command, workdir:s.input?.workdir??s.input?.cwd,
          output:s.output??s.metadata?.output, at, start,
          success: s.status === "completed" && s.metadata?.status === "completed" && s.metadata?.exit === 0 });
      } else if (!["read", "glob", "grep", "webfetch", "websearch", "skill", "question"].includes(part.name) && at>=lastWriteAt) {
        const path=s.input?.path ?? s.input?.filePath ?? s.input?.file_path;
        lastWritePath = ["write","edit"].includes(part.name) && s.status==="completed" && typeof path==="string" ? path : null;
        lastWriteAt=at;
      }
    }
  }
  return { commands, lastWriteAt, lastWritePath };
}
/** Canonical stock exit forms. Unknown shell syntax after exit is activity, never permission. */
export function командаСдачиOpenCode(command, profile, cwd, id) {
  if (typeof command !== "string" || /[\r\n;|`$<>]/u.test(command)) return null;
  const text = command.trim();
  if (["redaktum", "sonentis"].includes(profile)) {
    const script = profile === "sonentis" ? "vyhod-son" : "vyhod";
    return new RegExp("^npm(?:\\.cmd)?\\s+run\\s+" + script + "\\s+--\\s+--сдаю$").test(text) ? "exit" : null;
  }
  const tokens = [...text.matchAll(/'([^']*)'|"([^"]*)"|([^\s'"]+)/g)].map(m => m[1] ?? m[2] ?? m[3]);
  if (tokens[0] === "&") tokens.shift();
  const exe = tokens.shift();
  if(profile==="portable"){
    const executable=(exe??"").replaceAll("\\","/");
    if(executable.split("/").at(-1)==="protokol-vyhod"){
      const wrapper=fileURLToPath(new URL("../../bin/protokol-vyhod",import.meta.url));
      try{
        const isStock=executable==="protokol-vyhod" || physical(resolve(cwd,executable))===physical(wrapper);
        return isStock && JSON.stringify(tokens)===JSON.stringify(["--сессия",id,"--сдаю"]) ? "exit" : null;
      }catch{return null;}
    }
    const script=tokens.shift();
    try {
      if(/(?:^|[\\/])node(?:\.exe)?$/i.test(exe??"") && script &&
          physical(resolve(cwd,script))===physical(fileURLToPath(new URL("../vyhod.mjs",import.meta.url))) &&
          JSON.stringify(tokens)===JSON.stringify(["--сессия",id,"--сдаю"]))return "exit";
    }catch{ /* An unknown script is not the stock exit. */ }
    return null;
  }
  if (!exe || !/(?:^|[\\/])python(?:3(?:\.\d+)?)?(?:\.exe)?$/i.test(exe)) return null;
  if (tokens[0] === "-X" && tokens[1] === "utf8") tokens.splice(0, 2);
  const script = tokens.shift();
  try {
    if (profile === "montage" && physical(script) === physical(join(cwd, ".codex/montazh/montazh.py"))) {
      if (JSON.stringify(tokens) === JSON.stringify(["--client", "opencode", "--session", id, "end", "--sdayu"])) return "exit";
      if (JSON.stringify(tokens) === JSON.stringify(["--client", "opencode", "--session", id, "mt", "zhurnal", "--sdat"])) return "archive";
    }
    if (profile === "station") {
      if (physical(script) === physical(join(cwd, "ПРОТОКОЛ_СТАНЦИИ/pribory/vyhod.py")) && JSON.stringify(tokens) === JSON.stringify(["--sdayu"])) return "exit";
      if (physical(script) === physical(join(cwd, "ПРОТОКОЛ_СТАНЦИИ/pribory/zhurnal.py")) && JSON.stringify(tokens) === JSON.stringify(["--sdat"])) return "archive";
    }
  } catch { /* Unknown or redirected stock executable. */ }
  return null;
}
export function свежестьСдачиOpenCode(work, receipt, profile, cwd, id) {
  if (!work || !receipt) return null;
  const commands = work.commands.map(c => ({ ...c, kind: командаСдачиOpenCode(c.command, profile, cwd, id) }));
  const exits = commands.filter(c => c.kind === "exit").sort((a,b) => b.at-a.at), latest = exits[0];
  if (!latest?.success || receipt.at < latest.start || receipt.at > latest.at) return null;
  if (["montage", "station"].includes(profile) && !commands.some(c => c.kind === "archive" && c.success && c.start >= latest.start && c.at >= latest.at)) return null;
  const extra = commands.filter(c => c.at > receipt.at && !(c.success && c.kind));
  return Math.max(work.lastWriteAt, ...extra.map(c => c.at));
}
export async function роднойСтартOpenCode(cwd,id) {
  try { const start=await moduleAt(cwd,"scripts/lib/vhod-posle-sobytiya.mjs"); return stamp(start.последнееСобытие(cwd,id)?.когда); }
  catch { return null; }
}
export async function свидетельстваOpenCode(cwd, id, { projectTrusted = false, epochAt = 0, now = Date.now(), home = homedir(), run = spawnSync, successorID = null, expectedTransfer = null, nativeStartAt = null } = {}) {
  if (!valid(id) || physical(cwd) !== cwd || !Number.isSafeInteger(epochAt) || epochAt <= 0) return null;
  const profile = профильOpenCode(cwd, { projectTrusted }); if (!profile) return null;
  try {
    if (profile === "portable") return { ...свидетельстваPortable(cwd,id), profile };
    if (["sonentis", "redaktum"].includes(profile)) {
      const exam = await moduleAt(cwd, profile === "sonentis" ? "scripts/vhod-ekzamen-sonentis.mjs" : "scripts/vhod-ekzamen.mjs");
      const result = exam.состояниеЭкзамена(cwd,id), at = stamp(result.когда); let entryAt = 0, ledger;
      if (profile === "sonentis") {
        const roots = exam.корниМеток(cwd);
        if (!Array.isArray(roots) || !roots.length) return null;
        const markers = roots.map(root => join(root, ".claude", "vhod-nuzhen-sonentis-"+id));
        const boundary = Math.max(epochAt, ...markers.map(marker => {
          try { return lstatSync(marker).mtimeMs; } catch (error) { if (error.code === "ENOENT") return 0; throw error; }
        })), skill = exam.скилВходаОткрыт(cwd,id);
        if (result.сдан && at >= boundary && skill.ок && skill.когда > boundary) entryAt = Math.max(at,skill.когда);
        ledger = join(home,".claude/uchyot-sonentis",id+".jsonl");
      } else {
        const skills = await moduleAt(cwd,"scripts/lib/skily-po-sobytiyu-redaktum.mjs"), start = await moduleAt(cwd,"scripts/lib/vhod-posle-sobytiya.mjs"), count = await moduleAt(cwd,"scripts/vhod-schet.mjs");
        const nativeStart = stamp(start.последнееСобытие(cwd,id)?.когда);
        if (!nativeStart || nativeStart > now || nativeStart !== nativeStartAt || nativeStart < epochAt) return null;
        const boundary = Math.max(epochAt, nativeStart);
        const agent = await moduleAt(cwd,"scripts/lib/zachet-agenta.mjs"), skillReader = await moduleAt(cwd,"scripts/lib/skily-po-sobytiyu.mjs");
        ledger = skills.журналСессии(cwd,id);
        const rows = jsonLines(ledger).filter(r => agent.засчитатьЗапись(r,r.класс??r.вид, "") && !("агентИд" in r));
        const fresh = rows.filter(r => stamp(r.когда) >= Math.max(boundary,now-12*3600000) && stamp(r.когда) <= now);
        const fullAt = Math.max(0,...fresh.filter(r => r.вход === "целиком" && start.ФОРМА_ВХОДА_НАЧАЛО.test(String(r.примета??""))).map(r => stamp(r.когда)));
        const scored = count.посчитать(fresh), names = skills.скилыВхода(cwd);
        const opened = names.map(name => skillReader.скилЗван(fresh,name,{после:boundary}));
        const freshSkills = names.length > 0 && opened.every(r => r.ок), skillAt = Math.max(0,...opened.map(r => r.когда??0));
        if (result.сдан && at >= boundary && fullAt >= boundary && scored.процент === 100 && !scored.бедаНастройки && freshSkills) entryAt = Math.max(at,fullAt,skillAt);
      }
      const rows = jsonLines(ledger), writes = rows.filter(r => (r.вид ?? r.класс) === "правка").map(r => stamp(r.когда));
      if (writes.some(t => !t || t > now)) return null;
      if(profile==="redaktum"){
        const live=await moduleAt(cwd,"scripts/lib/zhivoy-kod.mjs"),last=live.когдаПравилиКод(cwd);
        if(last?.когда===undefined||last.когда===null)return null;
        if(last.когда!==0){const t=stamp(last.когда);if(!t||t>now)return null;writes.push(t);}
      }
      const receipt = scopedReceipt(join(home,".claude",profile === "sonentis" ? "otmetki-sonentis" : "otmetki","vyhod-sdan-"+id+".json"),id,cwd,epochAt,now);
      return { profile, receipt, lastWriteAt: Math.max(0,...writes), entry: entryAt && entryAt <= now ? {id,cwd,at:entryAt,accepted:true,full:true} : null };
    }
    if (profile === "montage") {
      const sid="opencode-"+id, directory=join(cwd,".codex/montazh/state/sessions",sid), meta=обычныйJSON(join(directory,"session.json")),key=обычныйJSON(join(directory,"sled/klyuch.json"));
      if(meta?.session_id!==sid || !key?.klyuch || key.codex_epoch!==meta.epoch || existsSync(join(directory,"epoch-pending.json")))return null;
      const python=process.platform==="win32"?join(home,"AppData/Local/Programs/Python/Python313/python.exe"):"python3";
      const result=run(python,["-X","utf8",join(cwd,".codex/montazh/montazh.py"),"--client","opencode","--session",id,"status"],{cwd,encoding:"utf8",timeout:8000,maxBuffer:64*1024*1024,windowsHide:true});
      if(result.error||result.status!==0)return null;const status=JSON.parse(result.stdout),at=Math.floor(lstatSync(join(directory,"sled/klyuch.json")).mtimeMs);
      if(!status.automaticTransferClients?.includes("opencode"))return null;
      const full=status.session===sid&&status.agent==="opencode"&&status.keyIssued===true&&status.missingReadCount===0&&at>=Math.max(epochAt,stamp(meta.epoch));
      const closed=status.closedHandoff,mark=обычныйJSON(join(directory,"sled/metka_sdachi.json")),exitAt=stamp(mark?.kogda),target=successorID?"opencode-"+successorID:null;
      const claim=target ? closed?.target===target&&["reserved","committed"].includes(closed?.claimState) : !expectedTransfer&&closed?.target===null&&closed?.claimState===null;
      const published=full&&closed?.schema===1&&closed.id===sid&&closed.epoch===meta.epoch&&physical(closed.cwd)===cwd&&stamp(closed.at)===exitAt&&/^[a-f0-9]{64}$/.test(closed.transfer)&&(!expectedTransfer||expectedTransfer===closed.transfer)&&claim;
      return {profile,entry:full?{id,cwd,at,accepted:true,full:true}:null,receipt:published&&mark?.klyuch===key.klyuch&&exitAt>=epochAt&&exitAt<=now?{id,cwd,at:exitAt,transfer:closed.transfer}:null,lastWriteAt:0};
    }
    const directory=join(cwd,"ПРОТОКОЛ_СТАНЦИИ/sled"),chitka=обычныйJSON(join(directory,"chitka.json"),8*1024*1024),meta=обычныйJSON(join(directory,"metki",id+".json"));
    if(!Array.isArray(chitka))return null;const boundary=Math.max(epochAt,stamp(meta?.vremya)),own=[...chitka].reverse().find(r=>r.sessiya===id);
    const at=Math.max(stamp(own?.vremya),stamp(own?.otvety?.vremya));const full=own?.klyuch&&own.otvety?.verno===true&&stamp(own.vremya)>=boundary&&stamp(own.otvety.vremya)>=stamp(own.vremya)&&at<=now;
    const file=join(directory,"vyhod-sdan-"+id+".json"),receipt=scopedReceipt(file,id,cwd,epochAt,now),row=обычныйJSON(file);
    return {profile,entry:full?{id,cwd,at,accepted:true,full:true}:null,receipt:receipt&&row?.schema===1&&row.klyuch===own?.klyuch?receipt:null,lastWriteAt:0};
  } catch { return null; }
}

/** Same write classifier as the existing protocol state guard; project data permissions stay unchanged. */
export function пишетВСостояниеПерехода(input,cwd){
  if(!судить(input,cwd,{код:["."]}))return false;
  const norm=p=>resolve(cwd,p).replaceAll("\\","/").toLowerCase(),states=[norm(".protokol/sostoyanie"),...(existsSync(join(cwd,"ПРОТОКОЛ_СТАНЦИИ/pribory/obshchee.py"))?[norm("ПРОТОКОЛ_СТАНЦИИ/sled")]:[])];
  const paths=путиИнструмента(input?.tool_input??{});
  if(paths.length)return paths.some(p=>states.some(state=>norm(p)===state||norm(p).startsWith(state+"/")));
  const command=String(input?.tool_input?.command??"");
  return /sostoyanie/i.test(command)||/\.protokol/i.test(command)&&!/nastroyki\.json/i.test(command)||existsSync(join(cwd,"ПРОТОКОЛ_СТАНЦИИ/pribory/obshchee.py"))&&/chitka\.json|vyhod-sdan|[\\/]sled[\\/]/i.test(command);
}
