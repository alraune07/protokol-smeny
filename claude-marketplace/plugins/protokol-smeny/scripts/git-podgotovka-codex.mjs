/** Git preparation for a compound Codex exit. No hooks are disabled.
 * Windows Start-Process -Wait waits for the entire process tree; Trace2 also
 * checks hook exit codes which git commit itself may intentionally ignore.
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { безНевидимых } from "./lib/chistka.mjs";

export function доводыПодготовкиGit(args) {
  if (!Array.isArray(args) || args.some(a => typeof a !== "string" || /[\x00-\x1f]/.test(a))) return false;
  return (args[0] === "add" && args[1] === "--" && args.length > 2 && args.slice(2).every(a => a && !a.startsWith("-"))) ||
    (args[0] === "commit" && args.length === 3 && args[1] === "-m" && !!args[2]);
}

export function проверитьGitTrace(text, processCode) {
  try {
    if (typeof text !== "string" || Buffer.byteLength(text) > 8 * 1024 * 1024 || !Number.isInteger(processCode)) return { ok: false, reason: "unknown-git-result" };
    const rows = text.trim().split("\n").map(line => JSON.parse(line));
    const start = rows.find(row => row.event === "start" && typeof row.sid === "string");
    const exits = start && rows.filter(row => row.event === "exit" && row.sid === start.sid);
    if (!start || exits.length !== 1 || exits[0].code !== processCode) return { ok: false, reason: "unknown-git-exit" };
    const children = new Map();
    for (const row of rows) {
      const key = row.sid + ":" + row.child_id;
      if (row.event === "child_start" && row.child_class === "hook") {
        if (typeof row.hook_name !== "string" || children.has(key)) return { ok: false, reason: "unknown-hook-start" };
        children.set(key, { name: row.hook_name, code: null });
      }
      if (row.event === "child_exit" && children.has(key)) {
        const hook = children.get(key);
        if (!Number.isInteger(row.code) || hook.code !== null) return { ok: false, reason: "unknown-hook-exit" };
        hook.code = row.code;
      }
    }
    if ([...children.values()].some(h => h.code === null)) return { ok: false, reason: "unfinished-hook" };
    if (processCode !== 0 || [...children.values()].some(h => h.code !== 0)) return { ok: false, reason: "git-or-hook-failed" };
    return { ok: true, hooks: children.size };
  } catch { return { ok: false, reason: "unreadable-git-trace" }; }
}

// ArgumentList in Start-Process is a Windows command-line string. Quote using
// the CRT escaping rules; the encoded JSON below is data, never PowerShell code.
const quoteWindows = value => '"' + value.replace(/(\\*)"/g, "$1$1\\\"").replace(/(\\+)$/, "$1$1") + '"';

export function подготовитьGit(args, { cwd = process.cwd() } = {}) {
  if (!доводыПодготовкиGit(args) || process.platform !== "win32") return { ok: false, reason: "unsupported-preparation" };
  const system = process.env.SystemRoot || "C:\\Windows";
  const found = spawnSync(join(system, "System32/where.exe"), ["git.exe"], { encoding: "utf8", windowsHide: true });
  if (found.status !== 0) return { ok: false, reason: "git-unavailable" };
  const git = found.stdout.trim().split(/\r?\n/)[0];
  if (!git || !existsSync(git)) return { ok: false, reason: "git-unavailable" };
  const temporary = mkdtempSync(join(tmpdir(), "codex-git-preparation-"));
  const physical = realpathSync.native(temporary), parent = realpathSync.native(tmpdir());
  const trace = join(temporary, "trace.jsonl"), result = join(temporary, "result.json");
  const output = join(temporary, "stdout.txt"), error = join(temporary, "stderr.txt");
  let completed = false;
  try {
    const data = Buffer.from(JSON.stringify({ git, args: args.map(quoteWindows).join(" "), cwd, output, error, result }), "utf8").toString("base64");
    const script = `$ErrorActionPreference = 'Stop'
$d = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
$p = Start-Process -FilePath $d.git -ArgumentList $d.args -WorkingDirectory $d.cwd -RedirectStandardOutput $d.output -RedirectStandardError $d.error -WindowStyle Hidden -PassThru -Wait
$p.WaitForExit()
$p.Refresh()
$r = @{ waitCompleted = $p.HasExited; exitCode = $p.ExitCode } | ConvertTo-Json -Compress
[IO.File]::WriteAllText($d.result, $r, (New-Object Text.UTF8Encoding($false)))`;
    const run = spawnSync(join(system, "System32/WindowsPowerShell/v1.0/powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], {
      cwd, env: { ...process.env, GIT_TRACE2_EVENT: trace }, encoding: "utf8", windowsHide: true, maxBuffer: 1024 * 1024,
    });
    if (run.error || run.signal || run.status !== 0) return { ok: false, reason: "process-tree-unverified" };
    const proof = JSON.parse(readFileSync(result, "utf8"));
    if (proof.waitCompleted !== true || !Number.isInteger(proof.exitCode)) return { ok: false, reason: "process-tree-unverified" };
    completed = true;
    for (const [file, stream] of [[output, process.stdout], [error, process.stderr]]) {
      if (lstatSync(file).size > 4 * 1024 * 1024) return { ok: false, reason: "output-exceeds-bound" };
      stream.write(безНевидимых(readFileSync(file, "utf8")));
    }
    return проверитьGitTrace(readFileSync(trace, "utf8"), proof.exitCode);
  } catch { return { ok: false, reason: "preparation-unverified" }; }
  finally {
    // Unknown/cancelled work retains its files; never erase a live operation.
    if (completed && !lstatSync(temporary).isSymbolicLink() && realpathSync.native(temporary) === physical &&
        dirname(physical) === parent && basename(physical).startsWith("codex-git-preparation-")) rmSync(physical, { recursive: true });
  }
}

let main = false;
try { main = !!process.argv[1] && realpathSync.native(resolve(process.argv[1])) === realpathSync.native(fileURLToPath(import.meta.url)); } catch { /* imported by a non-file command */ }
if (main) {
  const result = подготовитьGit(process.argv.slice(2));
  if (!result.ok) process.stderr.write("Git preparation held: " + result.reason + "\n");
  process.exitCode = result.ok ? 0 : 1;
}
