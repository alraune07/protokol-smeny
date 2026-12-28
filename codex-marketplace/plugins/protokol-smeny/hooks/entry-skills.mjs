// The shared rule applies at an existing Codex exam. It never sets an entry mark.
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { найдиЗаписьCodex, читательСкилаCodex } from "./codex-zapis.mjs";
import { прочестьЭпохуВхода } from "../scripts/lib/sostoyanie.mjs";
import { звеньяКоманды } from "../scripts/lib/zamok.mjs";

const common = fileURLToPath(new URL("../skills/vhod/SKILL.md",import.meta.url));
// Use only existing local project instructions. A package by itself does not enrol a project.
export function entryDocuments(cwd, projects) {
  if (!cwd || !existsSync(cwd)) return [];
  const root=realpathSync.native(cwd);
  if(projects) {
    const own=projects.find(([dir])=>existsSync(dir)&&relative(root,realpathSync.native(dir))==="");
    return own ? [common,join(root,own[1])] : [];
  }
  const inProject = name => existsSync(join(root,name));
  const portable = inProject(".protokol/nastroyki.json");
  let line="";
  if (inProject(".claude/liniya")) {
    try { line=readFileSync(join(root,".claude/liniya"),"utf8").trim(); }
    catch { return []; }
  }
  const knownLine=line==="redaktum" || line==="sonentis";
  if (!portable && !knownLine && !inProject(".codex/montazh/montazh.py")) return [];
  const preferred=knownLine ? `.claude/skills/${line}-shift-entry/SKILL.md` : ".claude/skills/stanciya-vhod/SKILL.md";
  const own=[preferred,"AGENTS.md"].find(inProject);
  return own && existsSync(common) ? [common,join(root,own)] : [];
}

export function examCommand(input) {
  if (!["Bash","PowerShell"].includes(input.tool_name)) return false;
  const command=String(input.tool_input?.command ?? "").trim();
  return звеньяКоманды(command).some(({глагол,аргументы}) => {
    if (аргументы.includes("--состояние") || аргументы.includes("--вопросы") || аргументы.includes("--эталон")) return false;
    if (глагол==="protokol-ekzamen") return true;
    if (/^node(?:[.]exe)?$/i.test(глагол)) {
      const script = аргументы.find(arg => !/^--(?:no-warnings|disable-warning=\S+|enable-source-maps|trace-warnings|no-deprecation|use-strict)?$/.test(arg));
      return /(?:^|[\\/])(?:ekzamen|vhod-ekzamen(?:-sonentis)?)[.]mjs$/i.test(script ?? "");
    }
    if (!/^(?:python(?:[0-9.]*)?|py)(?:[.]exe)?$/i.test(глагол)) return false;
    const index=аргументы.findIndex(arg=>/(?:^|[\\/])(?:smena|montazh|vhod)[.]py$/i.test(arg));
    return index>=0 && аргументы.slice(index+1).some(arg=>["ekzamen","answer","--otvet"].includes(arg));
  });
}

function recentRows(transcript) {
  const descriptor=openSync(transcript,"r");
  try {
    const size=fstatSync(descriptor).size;
    const length=Math.min(size,16*1024*1024);
    const raw=Buffer.alloc(length);
    const lengthRead=readSync(descriptor,raw,0,length,size-length);
    const rows=raw.subarray(0,lengthRead).toString("utf8").split("\n");
    if (size>length) rows.shift();
    return rows.filter(line=>/"(?:item_completed|compacted|context_compacted)"/.test(line)).flatMap(line=>{
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  } finally { closeSync(descriptor); }
}

export function unreadEntryDocuments(rows,cwd,session,documents,after=0) {
  for (const row of rows)
    if (row.type==="compacted" || row.type==="event_msg" && row.payload?.type==="context_compacted")
      after=Math.max(after,Date.parse(row.timestamp)||0);
  return documents.filter(file=>{
    const reader=читательСкилаCodex(cwd,session,{после:after,точныйФайл:resolve(file)});
    return !rows.some(row=>{
      const when=Date.parse(row.timestamp), start=row.payload?.started_at_ms ?? when;
      return start>after && when>after && reader(row,"entry");
    });
  });
}

function advice(files) {
  return [
    "До экзамена покажи оба источника входа целиком. Используй отдельную команду для каждого:",
    ...files.map(file=>"Get-Content -LiteralPath '"+file.replaceAll("'","''")+"' -Raw -Encoding UTF8"),
    "Если вывод обрезан, читай тот же файл последовательными порциями по 20 строк, без пропусков. Пример команды без -Raw:",
    "Get-Content -LiteralPath '<путь>' -Encoding UTF8 | Select-Object -Skip 0 -First 20",
    "Сверь результат и продолжи штатный экзамен этой линии.",
  ].join("\n");
}

export function entryAdvice(input) {
  const files=entryDocuments(input.cwd);
  if (!files.length) return "";
  if (process.platform !== "win32") return "До экзамена прочти полностью оба файла входа\n"+files.join("\n");
  return advice(files);
}

export function entryExamHold(input) {
  if (process.platform !== "win32" || !examCommand(input)) return "";
  const files=entryDocuments(input.cwd);
  if (!files.length) return "";
  const cwd=realpathSync.native(input.cwd), session=input.session_id;
  try {
    const transcript=найдиЗаписьCodex({сессия:session,cwd});
    const epoch=Date.parse(прочестьЭпохуВхода(cwd,session)?.когда ?? "")||0;
    const unread=transcript ? unreadEntryDocuments(recentRows(transcript),cwd,session,files,epoch) : files;
    return unread.length ? advice(unread) : "";
  } catch {
    return "Пока нет подтверждения полного вывода навыков в стенограмме этого окна.\n"+advice(files);
  }
}
