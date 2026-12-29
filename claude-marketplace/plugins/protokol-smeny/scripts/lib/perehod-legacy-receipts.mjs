/** Read-only compatibility seam for Redaktum/Sonentis. The clients retain their
 * existing evidence requirements; the common transition judge remains final. */
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { обычныйJSON } from "./perehod-portable.mjs";

export function legacyEntry(id,cwd,at,accepted) {
  return accepted ? {id,cwd,at,accepted:true,full:true} : null;
}

export function legacyExit(row,{id,cwd,client,epochAt,now}) {
  try {
    if(client === "codex") {
      // Preserve Codex's original format and later common freshness checks.
      const n=Date.parse(row?.когда ?? ""),at=Number.isSafeInteger(n)&&n>0?n:0;
      return row?.сессия===id && realpathSync.native(row.корень)===cwd && at ? {id,cwd,at} : null;
    }
    if(client === "opencode") {
      // Preserve OpenCode aliases, numeric stamps and its existing epoch bound.
      const raw=row?.когда??row?.kogda;
      const at=typeof raw==="number"?(Number.isSafeInteger(raw)?raw:0):(Date.parse(raw??"")||0);
      if((row?.сессия??row?.sessiya)!==id || realpathSync.native(row.корень??row.koren)!==cwd || at<epochAt || at>now)return null;
      return {id,cwd,at};
    }
    return null;
  }catch{return null;}
}

export function readLegacyExit(home,line,args) {
  if(!["redaktum","sonentis"].includes(line))return null;
  const file=join(home,".claude",line==="sonentis"?"otmetki-sonentis":"otmetki","vyhod-sdan-"+args.id+".json");
  return legacyExit(обычныйJSON(file),args);
}