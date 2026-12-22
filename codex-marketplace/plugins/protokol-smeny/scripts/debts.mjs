import {включитьЧистыйВывод} from "./lib/chistka.mjs";
включитьЧистыйВывод();
import {inspectDebts} from "./lib/debt-host.mjs";
import {acceptCurrent,currentOffer} from "./lib/debt-current.mjs";
const args=process.argv.slice(2);
if(args.includes("--accept-current")){
 try{
  if(args.length!==2||args[0]!=="--accept-current")throw Error("Укажите одно действие и отпечаток заключения");
  console.log(JSON.stringify(acceptCurrent(process.cwd(),args[1])));
 }catch(e){console.error(e.message);process.exitCode=1}
}else{
 const result=inspectDebts(process.cwd());
 if(args.includes("--offer-current")){
  try{console.log(JSON.stringify({proposalOnly:true,approval:{...currentOffer(result),review:"",reviewers:[]}}))}
  catch(e){console.error(e.message)}
  process.exitCode=1;
 }else{
  if(args.includes("--json"))console.log(JSON.stringify(result));
  else if(!result.active)console.log("Проект не зарегистрирован. Проверка не выполнялась.");
  else{
   const rows=result.snapshot?.rows??[];
   console.log("Долги · "+(result.ok?"сверка пройдена":"сверка НЕ принята")+" · "+rows.length+" записей, открытых "+rows.filter(x=>!x.closed).length);
   console.log("Код проекта "+(result.project||"недоступен"));
   console.log("Текущая опись для выпуска · "+(result.currentReady?"прошла":"нужна проверка"));
   const counts=new Map();
   for(const item of result.issues)counts.set(item.code,(counts.get(item.code)||0)+1);
   for(const [code,n] of counts)console.log(code+" · "+n);
   for(const x of result.issues.filter(i=>i.code!=="review-source").slice(0,30))
    console.log("  "+[x.code,x.name,x.key,x.line].filter(Boolean).join(" · ").replace(/[\p{C}]/gu," "));
   if(result.issues.length)console.log("Проверь полный список с --json. Адреса и отпечатки не доказывают выполнение. См. scripts/lib/DEBTS.md.");
  }
  process.exitCode=result.active?(result.ok?0:1):2;
 }
}
