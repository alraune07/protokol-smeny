/** Только чтение личной политики. Проект не даёт разрешение сам себе; реестр доверия не меняется. */
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { доверен } from "./doverie.mjs";
import { обычныйJSON } from "./perehod-portable.mjs";

/** Включение перехода — отдельная пользовательская настройка, не отметка доверия командам. */
export const файлПолитикиПерехода = (home = homedir()) => join(home, ".config", "protokol-smeny", "perehod.json");
// Creating a window is always the owner's decision. Receipts stay on disk.
export function политикаПерехода(){return null;}
