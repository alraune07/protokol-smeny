// Independent isolated fixture. Uses the real public budgetHook on a disposable disk DB.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,existsSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
const base=resolve(process.argv[2]??'codex-marketplace/plugins/protokol-smeny');
const temp=realpathSync.native(mkdtempSync(join(tmpdir(),'owner-event-proof-')));
after(()=>rmSync(temp,{force:true,recursive:true,maxRetries:3}));

import {execFileSync as fixtureGit} from 'node:child_process';
for(const args of [['init','-q','-b','main'],['config','user.name','Local fixture'],
 ['config','user.email','fixture@example.invalid'],['commit','--allow-empty','-qm','seed']])
 fixtureGit('git',args,{cwd:temp,windowsHide:true,stdio:'pipe'});

process.env.HOME=process.env.USERPROFILE=temp;
const mod=await import(pathToFileURL(join(base,'scripts/lib/review-budget.mjs')));
const {lineId,budgetHook,reviewStatus}=mod;
const file=join(temp,'.config/protokol-smeny/review-budget.sqlite');
function db(fn){
 const d=new DatabaseSync(file);try{return fn(d)}finally{d.close()}
}
function fixture(){
 const cwd=join(temp,randomUUID());
 mkdirSync(join(cwd,'.protokol'),{recursive:true});
 writeFileSync(join(cwd,'.protokol/nastroyki.json'),JSON.stringify({проект:'temporary'}));
 return cwd;
}
const send=(d,text,extras={})=>budgetHook({cwd:d,session_id:'owner',turn_id:randomUUID(),hook_event_name:'UserPromptSubmit',prompt:text,...extras});
const status=d=>reviewStatus(lineId(d));
const count=d=>db(q=>q.prepare('SELECT count(*) n FROM packages WHERE line=?').get(lineId(d)).n);
const baseTask='Новое поручение: К-100. Собери отчёт';
const open=(d,text=baseTask)=>{send(d,text);chooseNew(d,'owner');const id=status(d).package;assert.ok(id);return id};
function unchanged(d,id,n=1){
 const s=status(d);
 assert.equal(s.package,id,'recipient changed');
 assert.equal(s.closed,false,'unrelated event closed active task');
 assert.equal(count(d),n,'wrong number of generations');
}
for(const [title,words] of [
 ['scope prefix','Да, принимаю К-098'],
 ['scope cancel','Отмени К-098'],
 ['scope stop','Стоп К-098'],
 ['foreign combined','Да, принимаю К-098. Подготовь отчёт'],
 ['correction after prefix','Принимаю. Теперь исправь замечания'],
 ['stacked prefixes','Принимаю. А теперь, пожалуйста, исправь замечания'],
 ['two conflicting ids','К-100 принимаю К-098. Подготовь отчёт'],
 ['compact spelling','Да, принимаю К098. Подготовь отчёт']
]){
 test(title,()=>{const d=fixture(),id=open(d);send(d,words);unchanged(d,id)});
}
test('missing task tag never matches a scoped command',()=>{
 const d=fixture(),id=open(d,'Подготовь договор');
 send(d,'К-098 принимаю. Подготовь отчёт');unchanged(d,id);
});
test('identical request after acceptance and explicit owner choice',()=>{
 const d=fixture(),words='Подготовь отчёт';
 const original=randomUUID();send(d,words,{turn_id:original});chooseNew(d,'owner');
 const id=status(d).package;
 send(d,'Принимаю');assert.ok(status(d).closed);
 send(d,words,{turn_id:original});assert.equal(status(d).package,id);
 send(d,words,{turn_id:randomUUID()});chooseNew(d,'owner');
 assert.notEqual(status(d).package,id);assert.equal(status(d).previous,id);assert.equal(count(d),2);
});
test('old bare acceptance replayed by another session and another envelope id',()=>{
 const d=fixture();open(d);send(d,'Принимаю');assert.ok(status(d).closed);
 send(d,'Подготовь договор');chooseNew(d,'owner');const id=status(d).package;
 send(d,'Принимаю',{session_id:'forwarding-window',turn_id:randomUUID()});
 unchanged(d,id,2);
});
test('event alias preserved across new turn',()=>{
 const d=fixture();open(d);
 const message_id=randomUUID();send(d,'Принимаю',{message_id});
 send(d,'Подготовь договор');chooseNew(d,'owner');const id=status(d).package;
 send(d,'Принимаю',{message_id});unchanged(d,id,2);
});
test('wrong generation cannot close current even for matching task number',()=>{
 const d=fixture();const first=open(d);send(d,'К-100 принимаю');assert.ok(status(d).closed);
 send(d,'Новое поручение: К-101. Подготовь договор');chooseNew(d,'owner');
 const id=status(d).package;
 send(d,'Принимаю К-101',{target_package_id:first});unchanged(d,id,2);
});
test('reject unproven session for bare command before any handoff',()=>{
 const d=fixture(),id=open(d);send(d,'Принимаю',{session_id:'other'});unchanged(d,id);
});
test('matched tag plus separate next instruction',()=>{
 const d=fixture();const id=open(d);
 send(d,'Да, принимаю К-100. К-101. Подготовь отчёт');chooseNew(d,'owner');
 assert.equal(status(d).previous,id);assert.equal(count(d),2);
});
test('old nested or synthetic prompts do not grant any authority',()=>{
 const d=fixture(),id=open(d);
 for(const extra of [{is_synthetic:true},{role:'assistant'},{agent_id:'nested'},{metadata:{source:'automation'}},{is_replay:true}]){
  send(d,'Принимаю. Подготовь отчёт',extra);unchanged(d,id);
 }
});
test('a late acceptance is not approval for the next task',()=>{
 const d=fixture();open(d);
 const event=randomUUID();send(d,'Принимаю',{turn_id:event});
 send(d,'Подготовь договор');chooseNew(d,'owner');const id=status(d).package;
 send(d,'Принимаю',{turn_id:event});unchanged(d,id,2);
});
test('same message may not be recycled by changing its body',()=>{
 const d=fixture(),id=open(d),event=randomUUID();
 send(d,'Измени оформление',{turn_id:event});
 send(d,'Принимаю. Подготовь отчёт',{turn_id:event});unchanged(d,id);
});
test('ordinary acceptance and confirmed cancellation address active scope',()=>{
 for(const words of ['Да, принимаю К-100','Стоп К-100','Отмени К-100','К-100 принимаю','Принимаю К100']){
  const d=fixture();open(d);send(d,words);assert.equal(status(d).closed,true,words)
 }
});
function transfer(d,source,receiver,custom={}){
 const key=randomUUID().replaceAll('-','').repeat(2);
 const dir=join(d,'.protokol/sostoyanie');mkdirSync(dir,{recursive:true});
 const row={key,cwd:d,sourceID:source,successorID:receiver,client:'codex',mode:'context',phase:'entered',action:'done',pendingAdmission:false,
 firstToolPending:false,readCall:'read',readComplete:'read',ordinaryExit:true,firstResultID:'first',
 exitAt:Date.now(),createdAtVerified:Date.now(),enteredAt:Date.now(),readHandoff:'a'.repeat(64),firstToolClaimedAt:Date.now(),firstResultAt:Date.now(),...custom};
 writeFileSync(join(dir,'perehod-'+key+'.json'),JSON.stringify(row));
}
test('only the confirmed receiver can address the current generation',()=>{
 const d=fixture(),id=open(d);
 transfer(d,'owner','receiver');
 send(d,'Войди в смену.',{session_id:'receiver'});unchanged(d,id);
 send(d,'К-100 принимаю');unchanged(d,id);
 send(d,'К-100 принимаю',{session_id:'receiver'});assert.equal(status(d).closed,true);
});
test('unknown, cancelled, incomplete or duplicated transfer cannot authorize a different sender',()=>{
 for(const bad of [{phase:'unknown'},{phase:'returned'},{action:'cancelled'},{readComplete:'other'},{firstResultID:null},{duplicate:true}]){
  const d=fixture(),id=open(d);
  transfer(d,'owner','receiver',bad);
  if(bad.duplicate)transfer(d,'owner','receiver2');
  send(d,'Да, принимаю К-100. К-101. Подготовь отчёт',{session_id:'receiver'});unchanged(d,id);
 }
});
test('old bare acknowledgement replayed inside a new owner window',()=>{
 const d=fixture();open(d);send(d,'Принимаю');
 send(d,'Собери новую таблицу',{session_id:'other'});assert.equal(count(d),1);
 send(d,'К-102. Собери новую таблицу');chooseNew(d,'owner');
 const id=status(d).package;assert.equal(count(d),2);
 send(d,'Принимаю',{session_id:'other'});unchanged(d,id,2);
});
test('same intent with new native IDs can repeat after every separate acceptance',()=>{
 const d=fixture(),words='Подготовь отчёт';let prev='';
 for(let i=1;i<=4;i++){
  const id=open(d,words);assert.notEqual(id,prev);
  send(d,words);unchanged(d,id,i);
  send(d,'Принимаю');
  if(i>1){
   unchanged(d,id,i);assert.equal(status(d).boundary,'ambiguous');
   send(d,'Текущий результат принимаю');
  }
  assert.ok(status(d).closed);
  prev=id;
 }
});
test('no native identity, conflicting source or stale line means hold',()=>{
 const d=fixture(),id=open(d);
 for(const extras of [{turn_id:undefined},{turn_id:' '},{target_line:'other'},{metadata:{session_id:'alien'}},{metadata:{target_generation:'missing'}}]){
  send(d,'Принимаю. Создай таблицу',extras);unchanged(d,id);
 }
});
test('a later envelope cannot launder an old event by changing its alias',()=>{
 const d=fixture(),id=open(d),old=randomUUID(),late=randomUUID();
 send(d,'Измени оформление',{turn_id:old});
 send(d,'Стоп К-100',{original_turn_id:old,turn_id:late});unchanged(d,id);
 send(d,'Принимаю',{source_event_id:late});unchanged(d,id);
});
test('terminal action and pending proposal roll back together on SQL failure',()=>{
 const d=fixture(),id=open(d);
 db(q=>q.exec("CREATE TRIGGER reject_test BEFORE INSERT ON pending_work BEGIN SELECT RAISE(ABORT,'test');END"));
 const turn=randomUUID();
 try{send(d,'Принимаю. К-101. Подготовь договор',{turn_id:turn});unchanged(d,id);}
 finally{db(q=>q.exec('DROP TRIGGER reject_test'))}
 send(d,'Принимаю. К-101. Подготовь договор',{turn_id:turn});chooseNew(d,'owner');
 assert.equal(status(d).previous,id);assert.equal(count(d),2);
});
test('scope is separate for each clause and legacy untagged packages have no implicit target',()=>{
 const d=fixture(),id=open(d,'К100. Подготовь отчёт');
 send(d,'Принимаю К-098. Подготовь новую задачу К-100');unchanged(d,id);
 send(d,'Да, принимаю К100. Новая задача — К-101. Подготовь отчёт');chooseNew(d,'owner');
 const next=status(d).package;assert.equal(status(d).previous,id);
 send(d,'Отмени К100');unchanged(d,next,2);
 send(d,'Отмени К-101');assert.ok(status(d).closed);
});
test('same turn ID is independent between project lines',()=>{
 const e=randomUUID(),d=fixture(),b=fixture();open(d);open(b);
 for(const root of [d,b]){send(root,'Стоп К-100',{turn_id:e});assert.ok(status(root).closed)}
});
test('an accepted cancellation is not a second opening of the same turn',()=>{
 const d=fixture(),id=open(d),e=randomUUID();
 send(d,'Стоп К-100',{turn_id:e});assert.equal(status(d).boundary,'cancel');
 send(d,'Подготовь другой проект',{turn_id:e});assert.equal(status(d).package,id);assert.equal(count(d),1);
});
test('a previously spent role cannot be bought again by prefix or rerouting',()=>{
 const d=fixture(),id=open(d);
 const launch=()=>budgetHook({cwd:d,session_id:'owner',hook_event_name:'PreToolUse',tool_name:'Agent',tool_input:{name:'challenge'},tool_use_id:randomUUID()});
 assert.equal(launch(),null);
 for(const text of ['Да, принимаю К-098. Подготовь отчёт','Принимаю. Теперь исправь замечания','Новая задача — повтор']){
  send(d,text);unchanged(d,id);
  assert.equal(launch()?.hookSpecificOutput?.permissionDecision,'deny');
 }
 assert.equal(status(d).total,1);
});
test('a recycled bare control with a new transport ID alone is not proof of intent',()=>{
 const d=fixture();open(d);send(d,'Принимаю');
 send(d,'Подготовь договор');chooseNew(d,'owner');const id=status(d).package;
 send(d,'Принимаю',{turn_id:randomUUID()});unchanged(d,id,2);
 send(d,'Принимаю',{target_package_id:id});unchanged(d,id,2);
 send(d,'Принимаю текущий результат');assert.ok(status(d).closed);
});

// Simulate a real decision only after a metered operation requested it.
function chooseNew(cwd,session_id,client='codex'){
 const result=budgetHook({cwd,session_id,tool_name:'Agent',tool_input:{name:'challenge'},
  hook_event_name:'PreToolUse',tool_use_id:randomUUID()},client);
 const reason=result?.hookSpecificOutput?.permissionDecisionReason??'';
 const option=reason.match(/2-[0-9a-f]{16}/u)?.[0];
 assert.ok(option,reason);
 const id=client==='codex'?{turn_id:randomUUID()}:{prompt_id:randomUUID()};
 budgetHook({cwd,session_id,hook_event_name:'UserPromptSubmit',prompt:option,...id},client);
}
