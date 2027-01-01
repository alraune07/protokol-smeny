/**
 * ПАКЕТ РАБОТЫ И СВИДЕТЕЛЬСТВО ПРОВЕРОК (С-128, шаг 4е, 19.10.2026; форма линий protokol-smeny-public — scripts/lib/paket.mjs, Р-218, С-138).
 *
 * 🔴 РЕВИЗИЯ — РАЗ НА ПАКЕТ, А НЕ НА КАЖДУЮ МЕЛОЧЬ (Р-218; слово владельца в окне соседей: «давай ты сначала все сделаешь, а слепой уже
 * после, это невозможно под каждый так делать»). Пакет — один смысл, одна ветка, один запрос. Порядок ровно такой:
 *     protokol-paket --открыть "что входит"      → вся работа
 *     → круг проверяющих (на опровержение и слепой по диффу)
 *     protokol-paket --итог N --ревизоров M      → правки по находкам нового итога не требуют
 *     → прогон проверок: protokol-proverki       → свидетельство по ОТПЕЧАТКУ содержимого кода (lib/otpechatok.mjs)
 *     → отправка и слияние (их держит замок отправки, если проект включил его строкой настроек)
 *     protokol-paket --закрыть
 * Пакет без кода — `--итог-не-нужна` (замок сверит с диффом: код в нём — «не нужна» не годится).
 *
 * 🔴 ЗАПИСЬ — КОМАНДОЙ, А НЕ ЖУРНАЛОМ (С-138, линии protokol-smeny-public: каждый круг ревизоров находил в свободном тексте журнала новую форму
 * обхода). Состояние — в `.protokol/sostoyanie/` проекта (его пишут только приборы плагина; хук запрещает агенту писать туда руками).
 * Пакеты — по ветке git; закрыт и открыт снова — итог прошлого круга не в счёт.
 */
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { ПАПКА_СОСТОЯНИЯ, папкаСостояния } from "./sostoyanie.mjs";
import { этоКод } from "./otpechatok.mjs";

const файлПакетов = (корень) => join(корень, ПАПКА_СОСТОЯНИЯ, "pakety.json");
const файлПроверок = (корень) => join(корень, ПАПКА_СОСТОЯНИЯ, "proverki.json");

function читать(файл) {
  try {
    const о = JSON.parse(readFileSync(файл, "utf8").replace(/^﻿/, ""));
    /* объект без прототипа: ветка «__proto__» (git её допускает) становится обычным ключом, а не подменой прототипа */
    return Object.assign(Object.create(null), о && typeof о === "object" && !Array.isArray(о) ? о : {});
  } catch {
    return Object.create(null);
  }
}

/** Атомарная запись: временный файл рядом, потом rename (читатель никогда не видит половину файла). */
function писать(корень, файл, объект) {
  папкаСостояния(корень);
  const временный = `${файл}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(временный, JSON.stringify(объект, null, 1), { encoding: "utf8", flag: "wx" });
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
}

function гит(корень, ...аргументы) {
  try {
    return execFileSync("git", аргументы, { windowsHide: true, cwd: корень, encoding: "utf8", timeout: 20_000, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** Ветка проекта; пусто для отвязанной головы и проекта без git (пакетом не бывает: нечем назвать). */
export function веткаПроекта(корень) {
  const в = гит(корень, "rev-parse", "--abbrev-ref", "HEAD");
  return в && в !== "HEAD" ? в : "";
}

// Read and mutate the same branch registry. No code from the project is imported.
function registry(root, branch) {
  const local = join(root, ".claude", "pakety.json");
  const common = файлПакетов(root);
  for (const file of [local, common]) {
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if(!stat)continue;
    if(!stat.isFile()||stat.nlink!==1||stat.size>16777216||relative(realpathSync.native(file),file))
      throw Error("unsafe package registry");
    const bytes=readFileSync(file);
    const all=JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/u,""));
    if(!all||typeof all!=="object"||Array.isArray(all))throw Error("invalid package registry");
    const exists=Object.hasOwn(all,branch);
    if(file===local && (!exists || !branch || branch==="HEAD" || Object.hasOwn(Object.prototype,branch)))continue;
    const row=exists?all[branch]:null;
    const native=file===local;
    if(exists){
      const opened=native?Date.parse(typeof row?.открытКогда==="string"?row.открытКогда:""):row?.когда;
      if(!row||typeof row!=="object"||Array.isArray(row)||typeof row.открыт!=="boolean"||
         !Number.isSafeInteger(opened)||opened<1||opened>Date.now()+300000||
         (native && row.итоги!==undefined && !Array.isArray(row.итоги)))throw Error("invalid package");
    }
    return {file,all:Object.assign(Object.create(null),all),row,native,bytes};
  }
  return {file:common,all:Object.create(null),row:null,native:false};
}

function projectRecord({row,native}) {
  if(!row||!native)return row;
  const когда=Date.parse(row.открытКогда);
  const count=x=>Number.isSafeInteger(x)&&x>=0;
  const last=(row.итоги??[]).filter(x=>{
    const time=typeof x?.когда==="string"?Date.parse(x.когда):NaN;
    return time>=когда&&time<=Date.now()+300000&&
      (x.неНужна===true||count(x.находок)&&count(x.ревизоров));
  }).at(-1);
  const result=last?{когда:Date.parse(last.когда),отпечаток:last.отпечаток??null}:null;
  return {открыт:row.открыт,что:row.что,когда,предшественник:row.предшественник,
    итог:last&&!last.неНужна?{...result,число:last.находок,ревизоров:last.ревизоров}:null,
    неНужна:last?.неНужна?result:null};
}

export function источникПакета(root,branch){
  const r=registry(root,branch);
  return {package:projectRecord(r),native:r.native};
}
export const прочестьПакет=(root,branch)=>источникПакета(root,branch).package;

function change(root,branch,op,patch,now=Date.now()){
  const r=registry(root,branch);
  const old=projectRecord(r);
  if(op==="open" && old?.открыт)return {ошибка:"Пакет уже открыт. Не сбрасывай результаты этой ветки."};
  if(op!=="open" && !old?.открыт)return {ошибка:"Пакет ветки не открыт."};
  if(op==="open" && old && now<=old.когда)return {ошибка:"Новое открытие должно быть позже предыдущего."};
  if(op!=="close" && (!Number.isSafeInteger(now)||now<1||now>Date.now()+300000||
      (old && now<old.когда)))return {ошибка:"Неверное время записи пакета."};
  if(op==="close"){
    r.row.открыт=false;
    if(r.native)r.row.закрытКогда=new Date(Math.max(now,old.когда)).toISOString();
  }
  else if(op==="open"){
    r.all[branch]=r.native?
      {...r.row,открыт:true,что:patch.что,открытКогда:new Date(now).toISOString(),итоги:[]}:
      {открыт:true,что:patch.что,когда:now,итог:null,неНужна:null};
    delete r.all[branch].закрытКогда;
    delete r.all[branch].предшественник;
    if(!old){
      const initial=гит(root,"--no-replace-objects","rev-parse","HEAD");
      if(/^[a-f0-9]{40}$/.test(initial))r.all[branch].предшественник=initial;
    }
  }else if(r.native){
    const value=patch.итог??patch.неНужна;
    const item={когда:new Date(now).toISOString(),отпечаток:value.отпечаток};
    (r.row.итоги??=[]).push(patch.итог?{...item,находок:value.число,ревизоров:value.ревизоров}:{...item,неНужна:true});
  }else Object.assign(r.row,patch);
  if(r.bytes?!readFileSync(r.file).equals(r.bytes):existsSync(r.file))throw Error("registry changed");
  писать(root,r.file,r.all);
  return {ок:true};
}

export function открытьПакет(root,branch,что,now=Date.now()){
  if(!branch||branch==="HEAD")return {ошибка:"Не определена ветка пакета."};
  return change(root,branch,"open",{что:String(что||"").slice(0,300)},now);
}
export function записатьИтог(root,branch,число,ревизоров,отпечаток,когда=Date.now()){
  if(!Number.isSafeInteger(число)||число<0||!Number.isSafeInteger(ревизоров)||ревизоров<1)
    return {ошибка:"Укажи число находок и проверяющих."};
  return change(root,branch,"result",{итог:{число,ревизоров,когда,отпечаток:отпечаток||null},неНужна:null},когда);
}
export function записатьНеНужна(root,branch,отпечаток,когда=Date.now()){
  return change(root,branch,"result",{неНужна:{когда,отпечаток:отпечаток||null},итог:null},когда);
}
export function закрытьПакет(root,branch){return change(root,branch,"close",{});}

/** Основная ветка проекта: из настроек (`основная_ветка`), иначе origin/main, main, origin/master, master. */
export function основнаяВетка(корень, н) {
  const явная = typeof н?.основная_ветка === "string" && н.основная_ветка.trim() ? [н.основная_ветка.trim()] : [];
  /* Удалённая основная — раньше локальной: на ветке main локальный `main...HEAD` пуст, и «ревизия не нужна» принималась при
     закоммиченном коде (находка ревизоров 19.10). */
  for (const в of [...явная, "origin/main", "origin/master", "main", "master"]) {
    if (гит(корень, "rev-parse", "--verify", "--quiet", `${в}^{commit}`)) return в;
  }
  return null;
}

/**
 * Есть ли КОД в изменениях пакета: коммиты ветки сверх основной, несохранённое и новые файлы.
 * null — не узнать (нет основной ветки или git): «не нужна» тогда не принимается (строгая сторона).
 */
export function естьКодВДиффе(корень, н) {
  const основная = основнаяВетка(корень, н);
  if (!основная) return null;
  /* Мы НА основной ветке (и удалённой нет): `основная...HEAD` пуст всегда — не узнать, что в пакете; «не нужна» тогда не принимается. */
  if (веткаПроекта(корень) === основная.replace(/^origin\//, "") && основная === основная.replace(/^origin\//, "")) return null;
  const файлы = new Set();
  const добавить = (вывод) => String(вывод || "").split("\n").map((с) => с.trim()).filter(Boolean).forEach((ф) => файлы.add(ф));
  const сКоммитов = гит(корень, "-c", "core.quotepath=false", "diff", "--name-only", "--no-renames", `${основная}...HEAD`);
  const несохранённое = гит(корень, "-c", "core.quotepath=false", "diff", "--name-only", "--no-renames", "HEAD");
  const новые = гит(корень, "-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard");
  if (сКоммитов === null || несохранённое === null) return null;
  добавить(сКоммитов);
  добавить(несохранённое);
  добавить(новые);
  return [...файлы].some((ф) => этоКод(ф));
}

/** Свидетельство зелёного прогона проверок: кладёт ТОЛЬКО protokol-proverki, по отпечатку содержимого кода. */
export function положитьСвидетельство(корень, { отпечаток, файлов, команда, секунд, режим = "полные" }, сейчас = Date.now()) {
  /* режим «быстрые» (С-208): замок принимает его только жёлтому пакету */
  let commit;
  try {
    commit=execFileSync("git",["--no-replace-objects","-C",корень,"rev-parse","HEAD"],{
      windowsHide:true,encoding:"utf8",stdio:["ignore","pipe","ignore"],timeout:3000
    }).trim();
  } catch { /* Projects without a commit retain their usual local check. */ }
  писать(корень, файлПроверок(корень), { commit, отпечаток, файлов, команда: String(команда || "").slice(0, 300), секунд, когда: сейчас, режим: режим === "быстрые" ? "быстрые" : "полные" });
}

export function прочестьСвидетельство(корень) {
  const с = читать(файлПроверок(корень));
  return с && typeof с.отпечаток === "string" ? с : null;
}

export const естьХранилище = (корень) => existsSync(файлПакетов(корень)) || existsSync(файлПроверок(корень));
