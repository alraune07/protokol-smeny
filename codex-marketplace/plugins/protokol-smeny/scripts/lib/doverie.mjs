/**
 * ДОВЕРИЕ К НАСТРОЙКАМ ПРОЕКТА (С-128, шаг 4к; защита «модулей проекта»: команд, которые хук запускает САМ).
 *
 * УГРОЗА. Файл `.protokol/nastroyki.json` лежит в репозитории. Плагин ставится на машину целиком, и клон чужого проекта с таким файлом получил бы
 * в нём команды модулей (`модули.на_входе`, `перед_отправкой`, `на_выходе`), а хук запустил бы их автоматически — удалённое исполнение кода по клону.
 *
 * МИР 19.10 (direnv allow, mise trust): конфиг репозитория не исполняется, пока человек явно не доверил ЭТОТ файл; правка файла — доверие слетает;
 * и урок обхода mise (CVE-2026-35533): отметка доверия НЕ читается из самого файла репозитория. Поэтому здесь: отметка лежит в домашней папке
 * пользователя (`~/.protokol-smeny/doverie.json`), вне репозитория, как пара «путь корня проекта → отпечаток содержимого файла настроек».
 *
 * Модули без доверия НЕ запускаются (хук молчит о них и говорит один раз, как дать доверие). Команда `проверки` хуком не запускается вовсе:
 * её зовёт агент явно (protokol-proverki). Дать доверие — `protokol-doverie --дай` (человек посмотрел файл настроек глазами).
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { очиститьДерево } from "./chistka.mjs";
import { ПУТЬ_НАСТРОЕК } from "./nastroyki.mjs";

export const файлДоверия = (дом = homedir()) => join(дом, ".protokol-smeny", "doverie.json");

const ключКорня = (корень) => resolve(корень).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** Команды, которые хук или прибор запустит по доверию: «проверки» и команды модулей всех точек. */
function командыИзНастроек(н) {
  const к = [];
  if (н && typeof н.проверки === "string") к.push(н.проверки);
  const м = н && н.модули;
  if (м && typeof м === "object") for (const точка of Object.values(м)) if (Array.isArray(точка)) for (const з of точка) if (з && typeof з.команда === "string") к.push(з.команда);
  return к;
}

const РАСШИРЕНИЕ_СКРИПТА = /\.(?:mjs|cjs|js|ts|sh|bash|ps1|py|rb|bat|cmd)$/i;
const ПАКЕТНЫЙ_ЗАПУСК = /(?:^|[\s;&|(])(?:npm|pnpm|yarn|bun|npx|make|just)(?=$|[\s;&|)])/i;
const ПРЕДЕЛ_ХЕША = 8 * 1024 * 1024;

/**
 * Файлы проекта, чей код исполнят команды из настроек (5-й круг ревизоров, 24.10): скрипт, названный в команде («node scripts/x.mjs»), и файлы сборки, когда
 * команда идёт через менеджер пакетов или make (package.json, Makefile). Доверие к ОДНОМУ файлу настроек оставляло дыру: после выдачи доверия скрипт подменялся
 * (git pull, чужая ветка) и исполнялся без повторного доверия. Теперь правка любого такого файла снимает доверие, как и правка настроек (direnv/mise хешируют
 * только сам файл — это шаг дальше). Команды берутся из ОЧИЩЕННОГО дерева настроек: то, что исполнится, а не сырые байты. Возвращает относительные пути с «/».
 */
export function файлыКоманд(корень, настройки) {
  const корень_ = resolve(корень);
  const набор = new Set();
  for (const команда of командыИзНастроек(очиститьДерево(настройки))) {
    for (const т of команда.split(/[\s"'`;&|<>(),=]+/)) {
      if (!т || т.startsWith("-") || !РАСШИРЕНИЕ_СКРИПТА.test(т)) continue;
      const полный = resolve(корень_, т.replace(/^\.[\\/]/, ""));
      const о = relative(корень_, полный);
      if (!о || о === ".." || о.startsWith(".." + "/") || о.startsWith(".." + "\\") || isAbsolute(о)) continue;
      набор.add(о.replace(/\\/g, "/"));
    }
    if (ПАКЕТНЫЙ_ЗАПУСК.test(команда)) for (const ф of ["package.json", "Makefile", "makefile", "GNUmakefile", "justfile"]) набор.add(ф);
  }
  return [...набор].sort();
}

function хешФайла(корень, относительный) {
  try {
    const п = join(корень, относительный);
    const св = statSync(п);
    if (!св.isFile()) return "не файл";
    if (св.size > ПРЕДЕЛ_ХЕША) return `размер ${св.size}`;
    return createHash("sha256").update(readFileSync(п)).digest("hex");
  } catch {
    return "нет файла";
  }
}

/** Файлы, вошедшие в отпечаток помимо самого файла настроек (для показа человеку перед доверием). */
export function файлыОтпечатка(корень) {
  try {
    const н = JSON.parse(readFileSync(join(корень, ПУТЬ_НАСТРОЕК), "utf8").replace(/^\uFEFF/, ""));
    return файлыКоманд(корень, н);
  } catch {
    return [];
  }
}

/** Отпечаток: байты файла настроек И содержимое файлов, которые исполнят его команды (файл настроек не читается как JSON — только он сам). */
export function отпечатокНастроек(корень) {
  try {
    const байты = readFileSync(join(корень, ПУТЬ_НАСТРОЕК));
    const х = createHash("sha256").update(байты);
    let н = null;
    try {
      н = JSON.parse(байты.toString("utf8").replace(/^\uFEFF/, ""));
    } catch {
      /* не JSON — доверять нечему, отпечаток только по байтам */
    }
    if (н) for (const ф of файлыКоманд(корень, н)) х.update(`\0${ф}\0${хешФайла(корень, ф)}`);
    return х.digest("hex");
  } catch {
    return "";
  }
}

function прочесть(дом) {
  try {
    const о = JSON.parse(readFileSync(файлДоверия(дом), "utf8").replace(/^﻿/, ""));
    return о && typeof о === "object" && !Array.isArray(о) ? о : {};
  } catch {
    return {};
  }
}

/** Доверен ли файл настроек этого проекта В ТОМ ВИДЕ, в каком лежит сейчас. */
export function доверен(корень, дом = homedir()) {
  const отпечаток = отпечатокНастроек(корень);
  return Boolean(отпечаток) && прочесть(дом)[ключКорня(корень)]?.отпечаток === отпечаток;
}

/** Даёт доверие текущему содержимому файла настроек. Запись — атомарная, в домашней папке пользователя. */
export function датьДоверие(корень, дом = homedir(), сейчас = Date.now()) {
  const отпечаток = отпечатокНастроек(корень);
  if (!отпечаток) return { ошибка: `нет файла настроек ${ПУТЬ_НАСТРОЕК} в проекте` };
  const все = прочесть(дом);
  все[ключКорня(корень)] = { отпечаток, когда: сейчас };
  const файл = файлДоверия(дом);
  mkdirSync(dirname(файл), { recursive: true });
  const временный = `${файл}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(временный, JSON.stringify(все, null, 1), { encoding: "utf8", flag: "wx" });
  try {
    renameSync(временный, файл);
  } catch (е) {
    /* rename не вышел (занято, антивирус): временный файл не оставляем (находка ревизоров 19.10) */
    try {
      unlinkSync(временный);
    } catch {
      /* его уже нет */
    }
    throw е;
  }
  return { ок: true, отпечаток };
}

/** Забирает доверие у проекта. */
export function снятьДоверие(корень, дом = homedir()) {
  const все = прочесть(дом);
  if (!все[ключКорня(корень)]) return { ок: true, было: false };
  delete все[ключКорня(корень)];
  const файл = файлДоверия(дом);
  const временный = `${файл}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(временный, JSON.stringify(все, null, 1), { encoding: "utf8", flag: "wx" });
  try {
    renameSync(временный, файл);
  } catch (е) {
    /* rename не вышел (занято, антивирус): временный файл не оставляем (находка ревизоров 19.10) */
    try {
      unlinkSync(временный);
    } catch {
      /* его уже нет */
    }
    throw е;
  }
  return { ок: true, было: true };
}

export const естьФайлДоверия = (дом = homedir()) => existsSync(файлДоверия(дом));
