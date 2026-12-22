// An independent reviewer places approval.json in the external project
// directory after examining an offer. The checker never writes that file.
import {createHash} from "node:crypto";
import {join,relative} from "node:path";
import {readFileSync,lstatSync,realpathSync,writeFileSync,renameSync,existsSync} from "node:fs";
import {homedir} from "node:os";
import {inspectDebts,debtHome} from "./debt-host.mjs";

const hash=b=>createHash("sha256").update(b).digest("hex");
const check=(x,msg)=>{if(!x)throw Error(msg)};
export function currentOffer(result){
 const snapshot=result.snapshot;
 const candidates=result.observed?result.offerBlockers:result.issues;
 const allowed=result.observed?[]:["baseline-required","review-source","review-evidence","missing-proof","history-pending"];
 check(snapshot&&Array.isArray(candidates),"Нет полного снимка");
 const blocked=candidates.filter(i=>!allowed.includes(i.code));
 check(!blocked.length,"Сначала устранить расхождения: "+[...new Set(blocked.map(i=>i.code))].join(", "));
 const signals=result.issues.filter(x=>x.code==="review-source").map(x=>x.signal);
 const evidence=[...new Map(result.issues.filter(x=>["missing-proof","review-evidence"].includes(x.code)).map(x=>{
   const row=snapshot.rows.find(r=>r.name===x.name&&r.line===x.line&&(!x.key||r.key===x.key));
   check(row?.closed,"Не определена старая запись");
   return [JSON.stringify([row.name,row.key]),{name:row.name,key:row.key,fingerprint:row.fingerprint}];
 })).values()];
 check(!(signals.length||evidence.length)||result.issues.some(x=>x.code==="history-pending"),
    "Разберите старые пункты или объявите незавершённое историческое расследование");
 return {schema:1,project:result.project,baseline:snapshot.checksum,presentation:result.presentation,signals,evidence};
}
function verified(dir,name){
 const path=join(dir,name);
 const st=lstatSync(path);
 check(!relative(realpathSync.native(path),path)&&st.nlink===1&&st.isFile()&&st.size<=8*1024*1024,"Не принят внешний файл");
 return readFileSync(path);
}
export function acceptCurrent(root,expected,{home=homedir()}={}){
 const dir=debtHome(root,home);
 check(/^[0-9a-f]{64}$/.test(expected),"Укажите отпечаток проверенного approval.json");
 const raw=verified(dir,"approval.json");
 check(hash(raw)===expected,"Изменилось независимое заключение");
 const approval=JSON.parse(raw);
 const {review,reviewers,...statement}=approval;
 check(typeof review==="string"&&review.trim().length>=12&&Array.isArray(reviewers)&&reviewers.length===2&&
    reviewers.every(x=>typeof x==="string"&&/^[a-z0-9_-]{8,128}$/i.test(x))&&reviewers[0].toLowerCase()!==reviewers[1].toLowerCase(),
    "Нужны два независимых заключения и ссылка на проверку");
 const temp=join(dir,"candidate-"+expected+".json");
 const resumeApproval=existsSync(temp)?expected:undefined;
 const report=inspectDebts(root,{home,resumeApproval});
 check(JSON.stringify(statement)===JSON.stringify(currentOffer(report)),"Заключение не соответствует текущей описи");
 const file=join(dir,"current.json");
 const data=JSON.stringify({schema:1,project:report.project,previous:report.snapshot,review:approval});
 check(Buffer.byteLength(data)<=8*1024*1024,"Снимок слишком большой");
 const existing=existsSync(file)?verified(dir,"current.json"):null;
 if(resumeApproval)check(verified(dir,"candidate-"+expected+".json").equals(Buffer.from(data)),"Не совпадает незавершённый снимок");
 else writeFileSync(temp,data,{flag:"wx",mode:0o600});
 // Keep a receipt for each promotion. The same transition cannot race
 // another writer from this starting point or overwrite a previous backup.
 const again=inspectDebts(root,{home,resumeApproval});
 check(JSON.stringify(currentOffer(again))===JSON.stringify(statement),"Во время проверки изменился проект");
 check(verified(dir,"approval.json").equals(raw),"Заключение изменилось при регистрации");
 check(existing?verified(dir,"current.json").equals(existing):!existsSync(file),"Опись уже изменилась");
 const archive=join(dir,"history-"+report.snapshot.generation+".json");
 const saved=existing??Buffer.from(JSON.stringify({initial:true,project:report.project}));
 const bytes=Buffer.from(JSON.stringify({expected,backup:JSON.parse(saved)}));
 if(existsSync(archive)){
   check(resumeApproval&&verified(dir,"history-"+report.snapshot.generation+".json").equals(bytes),"Требуется исходное заключение незавершённой операции");
 }else writeFileSync(archive,bytes,{flag:"wx",mode:0o600});
 check(verified(dir,"candidate-"+expected+".json").equals(Buffer.from(data)),"Снимок подменён");
 check(existing?verified(dir,"current.json").equals(existing):!existsSync(file),"Опись уже изменилась");
 renameSync(temp,file);
 const after=inspectDebts(root,{home});
 check(after.known&&after.currentReady,"После установки нужна повторная проверка текущей описи");
 return {currentReady:true,historyAccepted:after.ok,project:report.project,accepted:statement.baseline};
}
