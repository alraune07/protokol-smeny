/**
 * ОТПЕЧАТОК СОДЕРЖИМОГО КОДА ПРОЕКТА (С-128, шаг 4е, 19.10.2026; общая мерка линий protokol-smeny-public — lib/zhivoy-kod.mjs, С-129 / Р-226).
 *
 * Свежесть прогона проверок судится по ОТПЕЧАТКУ СОДЕРЖИМОГО кода, а не по времени файлов: `git checkout` переписывает время
 * при том же содержимом, и прогон «старел» зря (28.09: два лишних прогона по десять минут). Так делают Bazel, Turborepo и Nx;
 * так же в мире привязывают одобрение к конкретной голове и сбрасывают его новыми правками (bors, OpenSSF dismiss stale reviews).
 *
 * НАБОР. Всё, что ведёт git (`ls-files -co --exclude-standard`) — файлы КОДА по расширениям (РАСШИРЕНИЯ_КОДА из lib/mir.mjs: тот
 * же перечень, что у замка мира) в папках `код` из настроек (пусто — весь проект). Документы и данные прогон не обесценивают.
 * git не ответил (нет репозитория) — запасной обход папок `код` без служебных и тяжёлых (node_modules, .git, .protokol).
 * Отпечаток — sha256 по (путь, содержимое) в стабильном порядке; пути со слэшем «/» на любой ОС.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { РАСШИРЕНИЯ_КОДА } from "./mir.mjs";

const ТЯЖЁЛЫЕ = new Set(["node_modules", ".git", ".protokol", ".next", "dist", "build", "target", "__pycache__", ".venv", "venv"]);
/** Больше этого не читаем целиком: бинарный или сгенерированный файл кода отпечаток раздувает (хэшируем размер и время не берём). */
const ПРЕДЕЛ_ФАЙЛА = 8 * 1024 * 1024;

const слэши = (п) => String(п).replace(/\\/g, "/");
/** Выходы сборки отсекаются только на ВЕРХНЕМ уровне: `src/build/gen.ts` — исходник, а не `build/` (находка ревизоров 19.10). */
const ВЫХОДЫ_СБОРКИ = new Set([".next", "dist", "build", "target"]);
const служебныйПуть = (п) => {
  const части = слэши(п).split("/");
  return части.some((с) => ТЯЖЁЛЫЕ.has(с) && !ВЫХОДЫ_СБОРКИ.has(с)) || ВЫХОДЫ_СБОРКИ.has(части[0]);
};
/**
 * Файлы зависимостей и сборки: их правка обесценивает прогон так же, как правка кода (мир 19.10: в хэш задачи Turborepo всегда входят
 * package.json и замок зависимостей). По ИМЕНИ в любой папке: у вложенных пакетов свои.
 */
export const ИМЕНА_ВХОДОВ = new Set([
  "package.json", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock",
  "tsconfig.json", "jsconfig.json", "turbo.json", "nx.json", ".nvmrc", ".node-version", ".python-version",
  "pyproject.toml", "requirements.txt", "poetry.lock", "pipfile", "pipfile.lock", "setup.py", "setup.cfg", "tox.ini",
  "go.mod", "go.sum", "cargo.toml", "cargo.lock", "gemfile", "gemfile.lock", "composer.json", "composer.lock",
  "pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "makefile",
]);
/**
 * Сборка, развёртывание и оформление: правка меняет, что именно запускается, но расширения «кода» (мир, lib/mir.mjs) не носит.
 * Находка ревизоров 19.10: deploy.sh, Dockerfile, .woodpecker/ci.yml, vercel.json, style.css не меняли отпечаток — прогон оставался
 * «свежим», а пакет закрывался «ревизией не нужна». Эти файлы входят в отпечаток и в «есть ли код в диффе», но НЕ в счёт правок мира.
 */
export const РАСШИРЕНИЯ_СБОРКИ = new Set([".sh", ".bash", ".zsh", ".ps1", ".cmd", ".bat", ".yml", ".yaml", ".css", ".scss", ".sass", ".less", ".sql", ".toml", ".html", ".vue", ".svelte", ".tf", ".proto", ".graphql", ".gql"]);
export const ИМЕНА_СБОРКИ = new Set(["dockerfile", "vercel.json", "netlify.toml", "docker-compose.json", "nginx.conf", "procfile", "justfile", "jenkinsfile", "caddyfile"]);
/** Входит ли файл в отпечаток (код, сборка или зависимости): та же мерка судит и «есть ли код в диффе пакета». */
export const этоКод = (п) => {
  const имя = слэши(п).split("/").pop().toLowerCase();
  return (
    РАСШИРЕНИЯ_КОДА.has(extname(п).toLowerCase()) ||
    РАСШИРЕНИЯ_СБОРКИ.has(extname(п).toLowerCase()) ||
    ИМЕНА_ВХОДОВ.has(имя) ||
    ИМЕНА_СБОРКИ.has(имя) ||
    /^dockerfile\..+/.test(имя) ||
    /^tsconfig\..+\.json$/.test(имя)
  );
};

/**
 * Входит в отпечаток ВСЕГДА, даже вне папок «код»: файлы зависимостей и сборки по имени, образы и описания CI/развёртывания
 * (находка ревизоров 19.10: Dockerfile, deploy.sh, .woodpecker/ci.yml не меняли отпечаток).
 */
const входитВсегда = (п) => {
  const имя = слэши(п).split("/").pop().toLowerCase();
  return ИМЕНА_ВХОДОВ.has(имя) || ИМЕНА_СБОРКИ.has(имя) || /^dockerfile\..+/.test(имя) || /^(?:\.github\/workflows|\.woodpecker|\.circleci|\.gitlab)\//i.test(слэши(п)) || имя === ".gitlab-ci.yml" || имя === ".woodpecker.yml";
};

/** Папки кода из настроек: список непустых строк без «..» и абсолютных путей; пусто — весь проект. */
export function папкиКода(н) {
  const сырые = Array.isArray(н?.код) ? н.код : [];
  return сырые
    .filter((п) => typeof п === "string" && п.trim() && !/^([a-z]:)?[\\/]/i.test(п.trim()) && !слэши(п).split("/").includes(".."))
    .map((п) => слэши(п.trim()).replace(/^\.\//, "").replace(/\/+$/, ""));
}

function изGit(корень) {
  try {
    const вывод = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { windowsHide: true,
      cwd: корень,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30_000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return вывод.split("\0").filter(Boolean).map(слэши);
  } catch {
    return null;
  }
}

function обход(корень, папка, итог, глубина = 0) {
  if (глубина > 12) return;
  let имена;
  try {
    имена = readdirSync(папка);
  } catch {
    return;
  }
  for (const имя of имена) {
    if (ТЯЖЁЛЫЕ.has(имя)) continue;
    const полный = join(папка, имя);
    let с;
    try {
      с = statSync(полный);
    } catch {
      continue;
    }
    if (с.isDirectory()) обход(корень, полный, итог, глубина + 1);
    else итог.push(слэши(relative(корень, полный)));
  }
}

/** Файлы кода проекта (пути от корня, «/»), отсортированные. */
export function файлыКода(корень, н) {
  const папки = папкиКода(н);
  let все = изGit(корень);
  if (!все) {
    все = [];
    if (папки.length) for (const п of папки) обход(корень, join(корень, п), все);
    else обход(корень, корень, все);
  }
  return все
    .filter((п) => этоКод(п) && !служебныйПуть(п))
    /* Файлы зависимостей и сборки входят ВСЕГДА (как в Turborepo), остальной код — только из папок «код». */
    .filter((п) => !папки.length || входитВсегда(п) || папки.some((к) => п === к || п.startsWith(`${к}/`)))
    .sort();
}

/** Большой файл: размер + первые и последние 64 КБ (правка того же размера в начале или конце видна; раньше был один размер). */
function большойФайл(полный, размер) {
  const кусок = 64 * 1024;
  const fd = openSync(полный, "r");
  try {
    const голова = Buffer.alloc(кусок);
    const хвост = Buffer.alloc(кусок);
    readSync(fd, голова, 0, кусок, 0);
    readSync(fd, хвост, 0, кусок, Math.max(0, размер - кусок));
    return Buffer.concat([Buffer.from(`большой файл ${размер}\0`), голова, хвост]);
  } finally {
    closeSync(fd);
  }
}

/**
 * Отпечаток кода: { отпечаток, файлов } или null, если набор не прочитать вовсе.
 * Удалённый и отсутствующий на диске файл в отпечаток не входит (его исчезновение меняет отпечаток).
 */
export function отпечатокКода(корень, н) {
  let файлы;
  try {
    файлы = файлыКода(корень, н);
  } catch {
    return null;
  }
  const х = createHash("sha256");
  let есть = 0;
  for (const п of файлы) {
    const полный = join(корень, п);
    if (!existsSync(полный)) continue;
    let тело;
    try {
      const с = statSync(полный);
      if (!с.isFile()) continue;
      тело = с.size > ПРЕДЕЛ_ФАЙЛА ? большойФайл(полный, с.size) : readFileSync(полный);
    } catch {
      continue;
    }
    х.update(п).update("\0").update(тело).update("\0");
    есть += 1;
  }
  return { отпечаток: х.digest("hex").slice(0, 16), файлов: есть };
}
