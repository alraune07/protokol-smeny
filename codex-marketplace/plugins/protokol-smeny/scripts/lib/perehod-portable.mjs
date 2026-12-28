/** Только артефакты штатных команд переносимого ядра из своего защищённого state. */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative, resolve } from "node:path";
import { найтиНастройки } from "./nastroyki.mjs";
import { прочестьУчёт } from "./uchet.mjs";
import { меткаСтоит } from "./sostoyanie.mjs";

/** Судим уже принятый защищённый вход, а не изменившийся после экзамена каталог проекта. */
function полныйПринятыйВход(file, exam, id, cwd, acceptedAt) {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1024 * 1024 ||
        relative(resolve(file), realpathSync.native(file)) !== "" || stat.mtimeMs > acceptedAt || stat.birthtimeMs > acceptedAt) return false;
    const bytes = readFileSync(file), text = bytes.toString("utf8");
    const header = text.split("\n", 1)[0].match(/^ВХОД В СМЕНУ — проект «[^\r\n]*» · (\S+) · сессия ([A-Za-z0-9_-]+)\r?$/);
    const createdAt = Date.parse(header?.[1] ?? "");
    if (header?.[2] !== id || !Number.isFinite(createdAt) || createdAt > acceptedAt) return false;
    // У старых квитанций нет полного SHA. Штатный вход уже содержит контрольную сумму
    // своего тела; вместе с временем защищённого файла это позволяет читать прежний формат.
    const suffix = text.match(/\n\n🔑 КЛЮЧ ВХОДА: ([0-9A-F]{5})\n$/);
    if (!suffix || createHash("sha256").update(text.slice(0, suffix.index)).digest("hex").slice(0, 5).toUpperCase() !== suffix[1]) return false;
    const section = text.split("\n  ЭКЗАМЕН\n");
    if (section.length !== 2) return false;
    const printedQuestions = [...section[1].matchAll(/^  · ([^:\r\n]+):[^\r\n]*$/gm)].map(m => m[1]);
    const excluded = exam?.вход?.письма_пропущены;
    if (excluded !== undefined && (!["недоступно", "нет писем"].includes(excluded) ||
        printedQuestions.filter(question => question === "письма").length !== 1)) return false;
    const added = exam?.вход?.письма_добавлены;
    if (added !== undefined && (added !== true || excluded !== undefined || printedQuestions.includes("письма"))) return false;
    const questions = added ? ["письма", ...printedQuestions] :
      excluded ? printedQuestions.filter(question => question !== "письма") : printedQuestions;
    const epochs = text.split("\n").filter(line => line.startsWith("ЭПОХА ВХОДА:"));
    const allowed = ["стрелка", "передача", "решение", "корень", "заглавие", "письма", "ключ"];
    if (!Number.isSafeInteger(exam?.вопросов) || exam.вопросов !== questions.length ||
        new Set(questions).size !== questions.length || questions.some(q => !allowed.includes(q)) ||
        !["стрелка", "передача", "решение", "ключ"].every(q => questions.includes(q))) return false;
    if (Object.hasOwn(exam, "вход")) {
      const snapshot = exam.вход;
      return snapshot?.schema === 1 && snapshot.id === id && snapshot.cwd === cwd &&
        snapshot.sha256 === createHash("sha256").update(bytes).digest("hex") &&
        (snapshot.epoch == null ? epochs.length === 0 : (typeof snapshot.epoch === "string" && /^[0-9a-f]{32}$/.test(snapshot.epoch) &&
          epochs.length === 1 && epochs[0] === "ЭПОХА ВХОДА: " + snapshot.epoch)) &&
        JSON.stringify(snapshot.questions) === JSON.stringify(questions);
    }
    return epochs.length === 0;
  } catch { return false; }
}

export function обычныйJSON(file, maxBytes = 65536) {
  try {
    const s = lstatSync(file);
    if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || s.size > maxBytes || relative(resolve(file), realpathSync.native(file)) !== "") return null;
    return JSON.parse(readFileSync(file, "utf8"));
  } catch { return null; }
}
const idOkay = id => typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id);
function state(root) {
  const physical = realpathSync.native(root), dir = join(physical, ".protokol/sostoyanie");
  if ([join(physical, ".protokol"), dir].some(p => lstatSync(p).isSymbolicLink()) || relative(dir, realpathSync.native(dir)) !== "") throw new Error("Unsafe protocol state");
  return dir;
}
export function свидетельстваPortable(root, id) {
  if (!idOkay(id)) return null;
  try {
    const physical = realpathSync.native(root), dir = state(physical), cfg = найтиНастройки(physical);
    if (!cfg.есть || cfg.ошибка || realpathSync.native(cfg.корень) !== physical) return null;
    const edits = прочестьУчёт(physical,id).filter(r=>r.вид==="правка" && Number.isSafeInteger(r.когда));
    const lastWriteAt = Math.max(0,...edits.map(r=>r.когда));
    const latest = edits.filter(r=>r.когда===lastWriteAt);
    const handed = обычныйJSON(join(dir, "smena-sdana-" + id + ".json"));
    const exam = обычныйJSON(join(dir, "sdano-" + id + ".json"));
    const acceptedAt = Date.parse(exam?.когда ?? "");
    const full = Number.isFinite(acceptedAt) && acceptedAt <= Date.now() &&
      !меткаСтоит(physical, id) &&
      полныйПринятыйВход(join(dir, "vhod-" + id + ".txt"), exam, id, physical, acceptedAt);
    return {
      receipt: handed && Number.isSafeInteger(handed.когда) ? { id, cwd: physical, at: handed.когда } : null,
      entry: full && Number.isFinite(acceptedAt) && acceptedAt <= Date.now() ? { id, cwd: physical, at: acceptedAt, accepted: true, full: true } : null,
      lastWriteAt,
      lastWritePath: latest.length===1 ? latest[0].файл : null,
    };
  } catch { return null; }
}
