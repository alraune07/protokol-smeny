import { включитьЧистыйВывод } from "./lib/chistka.mjs";
включитьЧистыйВывод();
import {list} from './lib/background-work.mjs';
try{
 const rows=list(process.cwd());
 if(!rows.length)console.log("За последние 12 часов фоновых команд нет.");
 for(const row of rows)console.log(new Date(row.at).toISOString(),row.client,row.kind,"№"+row.number,row.state);
}catch(e){console.error("Проверь регистрацию проекта и доступ к местному журналу фоновых задач.");process.exitCode=1}
