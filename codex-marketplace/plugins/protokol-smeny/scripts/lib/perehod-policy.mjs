/** Только чтение личной политики. Проект не даёт разрешение сам себе; реестр доверия не меняется. */
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { доверен } from "./doverie.mjs";
import { обычныйJSON } from "./perehod-portable.mjs";

/** Включение перехода — отдельная пользовательская настройка, не отметка доверия командам. */
export const файлПолитикиПерехода = (home = homedir()) => join(home, ".config", "protokol-smeny", "perehod.json");
export function политикаПерехода(cwd, client, home = homedir()) {
  try {
    const physical = realpathSync.native(cwd), file = файлПолитикиПерехода(home), directory = dirname(file);
    const rel = relative(physical, resolve(file));
    if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) return null;
    if (lstatSync(directory).isSymbolicLink()) return null;
    const p = обычныйJSON(file, 16384);
    if (p?.schema !== 1 || p.enabled !== true || !Array.isArray(p.clients) || !p.clients.includes(client)) return null;
    const roots = Array.isArray(p.roots) ? p.roots.filter(r => typeof r === "string").flatMap(r => { try { return [realpathSync.native(r)]; } catch { return []; } }) : [];
    const count = roots.filter(r => r === physical).length;
    // Codex всё равно требует настоящего list_projects и единственного local-корня перед create.
    // Это отдельное явное разрешение будущих зарегистрированных проектов, не доверие командам модулей.
    const registeredCodex = client === "codex" && p.registeredProjects === true;
    if (count > 1 || (count !== 1 && !registeredCodex && !(p.trustedProjects === true && доверен(physical, home)))) return null;
    return { approved: true, cwd: physical, clients: [...p.clients] };
  } catch { return null; }
}
