import {existsSync,lstatSync,readFileSync,readdirSync,realpathSync} from "node:fs";
import {join,relative} from "node:path";
function read(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.isSymbolicLink() || stat.size > 16384 ||
      relative(path, realpathSync.native(path))) throw Error("Invalid local metadata");
  return JSON.parse(readFileSync(path, "utf8"));
}
export function lineage(cwd, id) {
  const dir = join(cwd, ".protokol", "sostoyanie");
  if (!existsSync(dir)) return false;
  if (relative(dir, realpathSync.native(dir))) throw Error("Redirected state");
  for (const name of readdirSync(dir)) {
    if (!/^perehod-[0-9a-f]{64}\.json$/.test(name)) continue;
    let r;
    try { r = read(join(dir, name)); }
    catch { return true; } // A torn write must never authorize a new create.
    if (!r || typeof r !== "object") return true;
    if (r.successorID === id || (r.sourceID === id && r.phase === "entered" && r.successorID)) return true;
  }
  return false;
}
