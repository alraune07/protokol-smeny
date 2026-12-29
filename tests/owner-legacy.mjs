// Real adapter entry points, disposable storage, no model or network.
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync,realpathSync,cpSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {randomUUID,randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const self=dirname(fileURLToPath(import.meta.url)),pub=true;
const repo=resolve(self,'..');
const core=join(repo,pub?'claude-marketplace/plugins/protokol-smeny':'plagin-protokola/protokol-smeny');
const temp=realpathSync.native(mkdtempSync(join(tmpdir(),'client-events-')));
after(()=>rmSync(temp,{recursive:true,force:true,maxRetries:4}));
const home=join(temp,'home');mkdirSync(home);
process.env.HOME=process.env.USERPROFILE=home;
assert.equal(homedir(),home);
for(const k of ['PROTOKOL_DISPATCH_PARENT','CODEX_THREAD_ID','CLAUDE_PROJECT_DIR','CLAUDE_SESSION_ID','CODEX_HOME','PLUGIN_DATA'])delete process.env[k];
const codex=join(repo,'codex-marketplace/plugins/protokol-smeny');
const load=p=>import(pathToFileURL(p));
const engine=pub&&process.argv[2]==='codex'?codex:core;
const {budgetHook,lineId,reviewStatus}=await load(join(engine,'scripts/lib/review-budget.mjs'));
const {хранилищеПереходов:store}=await load(join(core,'scripts/lib/perehod-store.mjs'));
const {принятьВход:admit}=await load(join(core,'scripts/lib/perehod-smeny.mjs'));
const dbfile=join(home,'.config/protokol-smeny/review-budget.sqlite');
function root(){
 const dir=join(temp,randomUUID());mkdirSync(join(dir,'.protokol'),{recursive:true});
 writeFileSync(join(dir,'.protokol/nastroyki.json'),JSON.stringify({проект:'sample',код:['src']}));
 return dir;
}
const status=d=>reviewStatus(lineId(d));
const hex=()=>randomBytes(32).toString('hex');
const sid=c=>c==='opencode'?'ses_'+randomBytes(12).toString('hex'):randomUUID();
function envelope(client,cwd,session_id,prompt,id=randomUUID()){
 const common={cwd,session_id,transcript_path:join(cwd,session_id+'.jsonl'),hook_event_name:'UserPromptSubmit',prompt};
 if(client==='codex')return {...common,turn_id:id};
 return {...common,permission_mode:'default',prompt_id:client==='opencode'?'prompt_'+id.replaceAll('-',''):id};
}
async function receipt(c,d,sourceID,successorID){
 const model={providerID:'sample',id:'local'},key=hex(),s=store(d),now=Date.now()+5;
 const plan={client:c,mode:'context',key,action:'create',phase:'prompted',cwd:d,sourceID,successorID,exitAt:now-5,
  model,effort:'high',agent:c,ordinaryExit:true,ordinaryHandoff:hex(),permissionsFingerprint:hex(),prompt:'Войди в смену.',fresh:true,archive:false,
  ...(c==='opencode'?{noPrompt:false,nativeProjectID:null}:{createdAtVerified:now-4,pendingAdmission:true,requiresRead:true})};
 const options={expectedExitAt:plan.exitAt};
 await new Promise(r=>setTimeout(r,10));
 const entry={id:successorID,cwd:d,full:true,accepted:true,at:now};
 const accepted=admit(plan,{id:successorID,cwd:d,createdAt:now-4,model,effort:'high',agent:c,transfer:{key,sourceID}},entry,successorID);
 assert.equal(accepted.action,'done',JSON.stringify(accepted));
 await s.reserve(key,plan);
 const value={...plan,...accepted,enteredAt:now,firstToolPending:true};
 let record;
 if(c==='opencode'){
  record=await s.write(key,value,{...options,acceptContext:true,expectedPhase:'prompted'});
  record=await s.write(key,record,{...options,ackFirstTool:true});
  record=await s.write(key,{...record,ordinaryReadAt:Date.now(),readHandoff:plan.ordinaryHandoff},{...options,confirmOpenCodeRead:true});
  record=await s.write(key,{...record,firstResultAt:Date.now()},{...options,firstResult:true});
  assert.equal(record.firstResultID,undefined);assert.equal(record.readCall,undefined);
 }else{
  record=await s.write(key,{...value,pendingAdmission:false},{...options,expectedPhase:'prompted'});
  record=await s.write(key,record,{...options,ackFirstTool:true});
  record=await s.write(key,{...record,readCall:'exec-'+randomUUID(),readHandoff:plan.ordinaryHandoff},{...options,recordRead:true});
  record=await s.write(key,record,{...options,confirmRead:true});
  const firstWorkCall='exec-'+randomUUID();
  record=await s.write(key,{...record,firstWorkCall},{...options,firstWork:true});
  record=await s.write(key,{...record,firstResultID:firstWorkCall,firstResultAt:Date.now()},{...options,firstResult:true});
  assert.equal(record.firstResultID,firstWorkCall);
 }
 assert.equal(record.phase,'entered');assert.equal(record.firstToolPending,false);assert.ok(record.firstResultAt>=record.firstToolClaimedAt);
 return record;
}

function db(fn){
 const q=new DatabaseSync(dbfile);
 try{return fn(q)}finally{q.close()}
}
function git(...args){
 const p=spawnSync("git",args,{cwd:temp,encoding:"utf8",windowsHide:true});
 assert.equal(p.status,0,p.stderr);return p.stdout.trim();
}
git("init","-q","-b","main");git("config","user.name","Fixture");git("config","user.email","sample@example.invalid");
writeFileSync(join(temp,'seed.txt'),'test\n');git('add','--','seed.txt');git('commit','-qm','fixture');
const rev=git('rev-parse','HEAD');
const launch=(d,s,role)=>budgetHook({cwd:d,session_id:s,hook_event_name:"PreToolUse",tool_name:"Agent",
 tool_input:{name:role},tool_use_id:"call_"+randomBytes(16).toString('hex')});
function inspect(d){
 return db(q=>{
   const line=lineId(d),pkg=q.prepare('select p.* from packages p join current c on c.line=p.line and c.package=p.id where p.line=?').get(line);
   const calls=q.prepare("select * from calls where line=? order by rowid").all(line);
   const history=q.prepare("select * from task_history where line=?").all(line);
   return {pkg,calls,history};
 });
}
async function charged(c,second=false){
 const d=root(),src=sid(c),dst=sid(c);
 // Restore the exact legacy row shape instead of letting an unbound
 // PreToolUse fabricate a new assignment.
 status(d);
 db(q=>{
  const id=randomBytes(12).toString('hex'),line=lineId(d);
  q.prepare('INSERT INTO packages(id,line,owner,risk,version) VALUES(?,?,?,?,?)').run(id,line,src,2,rev);
  q.prepare('INSERT INTO current VALUES(?,?)').run(line,id);
  for(const role of second?['blind','challenge']:['challenge'])
   q.prepare('INSERT INTO calls VALUES(?,?,?,?,?,?,?)').run(line,randomUUID(),id,role,0,rev,Date.now());
 });
 const before=inspect(d);
 assert.ok(before.pkg);assert.equal(before.pkg.owner,src);assert.equal(before.pkg.version,rev);
 assert.equal(before.history.length,0);assert.equal(before.calls.length,second?2:1);
 assert.equal(before.pkg.closed,0);assert.ok(before.calls[0].created>0);
 return {d,src,dst,before};
}
function say(c,d,id,text,turn=randomUUID()){
 return budgetHook(envelope(c,d,id,text,turn),c);
}
for(const c of ['codex','opencode']){
 test(c+' real charge => genuine ordinary transfer => acceptance and fresh direct work',async()=>{
   const {d,src,dst,before}=await charged(c,true);
   const r=await receipt(c,d,src,dst);assert.ok(before.calls[0].created<=r.exitAt);
   say(c,d,dst,'Результат принимаю');
   assert.equal(status(d).closed,true,'successor acceptance missing');
   assert.equal(status(d).package,before.pkg.id);
   assert.equal(status(d).total,2);
   assert.equal(launch(d,dst,'challenge')?.hookSpecificOutput?.permissionDecision,'deny');
   say(c,d,dst,'Подготовь договор');chooseNew(d,dst,c);
   const after=inspect(d);
   assert.notEqual(after.pkg.id,before.pkg.id);assert.equal(after.history[0].previous,before.pkg.id);
   assert.deepEqual(after.calls,before.calls);assert.equal(after.history.length,1);
   assert.equal(db(q=>q.prepare("select closed from packages where id=?").get(before.pkg.id)).closed,1);
 });
 test(c+' explicit current-result acceptance without synthetic fields',async()=>{
   const {d,src,dst,before}=await charged(c);
   await receipt(c,d,src,dst);
   say(c,d,dst,'Принимаю текущий результат');
   const after=inspect(d);
   assert.equal(after.pkg.closed,1,'ordinary current-result confirmation missing');
   assert.equal(after.pkg.id,before.pkg.id);assert.equal(after.history.length,0);
   assert.deepEqual(after.calls,before.calls);
   assert.equal(after.pkg.risk,before.pkg.risk);
 });
 test(c+' before transfer original owner keeps genuine acceptance',async()=>{
   const {d,src,before}=await charged(c);
   say(c,d,src,'Результат принимаю');
   assert.equal(status(d).closed,true);assert.deepEqual(inspect(d).calls,before.calls);
 });
 test(c+' spent and extra roles survive restart and transfer; no authority by replay',async()=>{
   const {d,src,dst,before}=await charged(c,true);
   approveBound(c,d,src,'blind');
   assert.equal(budgetHook(pre(d,src,'blind'),c),null);
   const spent=inspect(d);assert.equal(spent.calls.filter(x=>x.extra).length,1);
   const turn=randomUUID();
   say(c,d,src,'Уточни сроки',turn);
   await receipt(c,d,src,dst);
   for(const [sender,words,id] of [[src,'Принимаю'],[dst,'Принимаю',turn],[sid(c),'Результат принимаю'],[dst,'К-098 принимаю. Подготовь отчёт'],[dst,'Подготовь отчёт']]){
    say(c,d,sender,words,id);
    assert.equal(status(d).closed,false);assert.equal(status(d).package,before.pkg.id);
   }
   for(const role of ['blind','challenge'])assert.equal(launch(d,dst,role)?.hookSpecificOutput?.permissionDecision,'deny');
   assert.deepEqual(inspect(d).calls,spent.calls);
   say(c,d,dst,'Результат принимаю');
   assert.equal(status(d).closed,true);assert.deepEqual(inspect(d).calls,spent.calls);
 });
 test(c+' unrelated or unknown transfer cannot close an inherited package',async()=>{
   const {d,src,dst,before}=await charged(c);
   const r=await receipt(c,d,src,dst);
   const file=join(d,'.protokol/sostoyanie','perehod-'+r.key+'.json');
   for(const bad of [{phase:'unknown'},{action:'create'},{sourceID:sid(c)},{firstToolPending:true},{firstResultAt:null},{readHandoff:''},{client:'alien'},{exitAt:before.calls[0].created-1}]){
    writeFileSync(file,JSON.stringify({...r,...bad}));
    for(const text of ['Принимаю текущий результат','Принимаю. Подготовь отчёт','Подготовь отчёт']){
     say(c,d,dst,text);assert.equal(status(d).closed,false,JSON.stringify(bad));
     assert.equal(status(d).package,before.pkg.id);
    }
   }
   assert.deepEqual(inspect(d).calls,before.calls);
 });
 test(c+' missing or malformed first charge is not a timestamp',async()=>{
   const {d,src,dst,before}=await charged(c);
   const r=await receipt(c,d,src,dst);
   const call=before.calls[0];
   for(const bad of [{line:'unrelated'},{version:'other'},{id:''},{extra:1},{role:'other'},{created:0},{created:Date.now()+60000},{created:r.exitAt+1},{created:1.75},{created:'unknown'},null]){
    db(q=>{
      q.prepare('delete from calls where package=?').run(call.package);
      if(bad)q.prepare('insert into calls values(?,?,?,?,?,?,?)').run(...Object.values({...call,...bad}));
    });
    for(const text of ['Результат принимаю','Принимаю текущий результат','Подготовь отчёт']){
     say(c,d,dst,text);assert.equal(status(d).closed,false,JSON.stringify(bad));
     assert.equal(status(d).package,before.pkg.id);
    }
   }
 });
 test(c+' contradictory modern history blocks the legacy route',async()=>{
   const {d,src,dst,before}=await charged(c);
   await receipt(c,d,src,dst);
   const p=before.pkg;
   db(q=>q.prepare('insert into owner_clients values(?,?,?)').run(p.line,p.id,c));
   say(c,d,dst,'Принимаю');assert.equal(status(d).closed,false);
   db(q=>q.prepare('insert into task_history values(?,?,?,?,?,?,?)').run(p.line,p.id,'','x','event','',0));
   say(c,d,dst,'Результат принимаю');assert.equal(status(d).closed,false);
 });
}


// Separate messages must obey the same boundary as combined messages.
// These calls exercise the local ledger only. No reviewer is dispatched.
for(const c of ['codex','claude','opencode']){
 for(const end of ['accept','merge']){
  test(c+' '+end+' preserves the closed task and actual spend for later edits',async()=>{
   const d=root(),s=sid(c),other=root(),turn=randomUUID();
   const post=(text,extra={})=>budgetHook({...envelope(c,d,s,text),...extra},c);
   say(c,d,s,'К-100. Подготовь отчёт',turn);chooseNew(d,s,c);
   assert.equal(launch(d,s,'challenge'),null);assert.equal(launch(d,s,'blind'),null);
   const id=status(d).package;
   assert.equal(launch(d,s,'challenge')?.hookSpecificOutput?.permissionDecision,'deny');
   say(c,other,s,'К-101. Подготовь договор');chooseNew(other,s,c);
   const neighbor=inspect(other);
   post('К-101. Подготовь другой документ');
   post('К-100 принимаю. Исправь заголовок К-100');
   assert.equal(status(d).package,id);assert.equal(status(d).closed,false);
   if(end==='accept')post('К-100 принимаю');
   else{
    const {expectMerge}=await load(join(engine,'scripts/lib/review-budget.mjs'));
    const e={cwd:d,session_id:s,tool_use_id:randomUUID(),tool_input:{cmd:'git merge --ff-only '+rev}};
    expectMerge(e,lineId(d));
    budgetHook({...e,hook_event_name:'PostToolUse',tool_response:{exit_code:0}},c);
   }
   assert.equal(status(d).closed,true);
   const saved=inspect(d);assert.equal(saved.calls.length,2);
   for(const words of [
     'К-100. Исправь заголовок в том же отчёте. Это продолжение К-100.',
     'К100. Подготовь печатную версию','Сделай новый титул К‑100',
     'Исправь заголовок','Подготовь таблицу. Это продолжение прошлого задания.',
     'Подготовь отчёт ещё раз','К-101. Подготовь ответ по К-100',
     'Новая задача: К-100. Создай таблицу','К-100. Подготовь отчёт']){
     post(words);assert.deepEqual(inspect(d),saved,words);
   }
   say(c,d,s,'Подготовь договор',turn);
   post('Подготовь договор',{target_line:lineId(other)});
   post('Подготовь договор',{target_generation:randomUUID()});
   post('Подготовь договор',{is_replay:true});
   assert.deepEqual(inspect(d),saved);
   for(const role of ['challenge','blind'])
     assert.equal(launch(d,s,role)?.hookSpecificOutput?.permissionDecision,'deny');
   assert.deepEqual(inspect(d),saved);
   post('К-101. Подготовь другой документ');chooseNew(d,s,c);
   const next=status(d);assert.notEqual(next.package,id);assert.equal(next.previous,id);
   assert.equal(next.pending,true);assert.deepEqual(inspect(d).calls,saved.calls);
   post('К-101 принимаю');
   const done=inspect(d);assert.equal(done.pkg.closed,1);
   post('К-100. Подготовь приложение');
   assert.deepEqual(inspect(d),done);
   assert.deepEqual(inspect(other),neighbor);
   post('Создай каталог звуков');chooseNew(d,s,c);
   assert.equal(status(d).previous,next.package);
   assert.equal(launch(d,s,'challenge'),null);
   assert.deepEqual(inspect(d).calls.slice(0,2),saved.calls);
  });
 }
 test(c+' untagged old charges do not buy a correction',async()=>{
  const {d,src}=await charged(c,true);
  say(c,d,src,'Результат принимаю');
  const saved=inspect(d);assert.equal(saved.pkg.closed,1);
  for(const words of ['Исправь заголовок','К-100. Исправь заголовок','Подготовь снова тот же отчёт']){
   say(c,d,src,words);assert.deepEqual(inspect(d),saved,words);
  }
  say(c,d,src,'Составь план нового фильма');chooseNew(d,src,c);
  assert.equal(status(d).previous,saved.pkg.id);
  assert.deepEqual(inspect(d).calls,saved.calls);
 });
 if(c!=='claude')test(c+' confirmed receiver retains the closed task after transfer',async()=>{
  const d=root(),src=sid(c),dst=sid(c);
  say(c,d,src,'К-100. Подготовь отчёт');chooseNew(d,src,c);
  assert.equal(launch(d,src,'challenge'),null);
  say(c,d,src,'К-100 принимаю');
  const before=inspect(d);assert.equal(before.pkg.closed,1);
  await receipt(c,d,src,dst);
  say(c,d,dst,'К-100. Подготовь заголовок');
  say(c,d,src,'К-101. Создай каталог');
  assert.deepEqual(inspect(d),before);
  say(c,d,dst,'К-101. Создай каталог');chooseNew(d,dst,c);
  assert.equal(status(d).previous,before.pkg.id);
  assert.deepEqual(inspect(d).calls,before.calls);
 });
}


// Controlled submissions only. All three native ID formats, no model dispatch.
const firstTask='К-100. Подготовь отчёт';
const nextTask='Новое независимое поручение К-101. Подготовь презентацию по другому проекту.';
const correction='Добавь в отчёт строку с датой';
const blocked=r=>r?.hookSpecificOutput?.permissionDecision==='deny';
function finishA(c,d,s){
 say(c,d,s,firstTask);chooseNew(d,s,c);
 const id=status(d).package;assert.ok(id);
 assert.equal(launch(d,s,'challenge'),null);assert.equal(launch(d,s,'blind'),null);
 say(c,d,s,'К-100 принимаю');
 assert.equal(status(d).closed,true);assert.equal(status(d).total,2);
 return id;
}
for(const c of ['codex','claude','opencode']){
 test(c+' ordinary edit of the accepted report',()=>{
  const d=root(),s=sid(c),id=finishA(c,d,s);
  const old=inspect(d);
  say(c,d,s,correction);
  const denied=blocked(launch(d,s,'challenge'));
  console.log(c,'edit',status(d).package===id,denied,status(d).total);
  assert.equal(denied,true);assert.deepEqual(inspect(d),old);
 });
 test(c+' independent work in the original window',()=>{
  const d=root(),s=sid(c),id=finishA(c,d,s);
  say(c,d,s,nextTask);chooseNew(d,s,c);
  const b=status(d),ok=launch(d,s,'challenge')===null;
  console.log(c,'different',b.package!==id,ok,status(d).total);
  assert.equal(ok,true);assert.notEqual(b.package,id);assert.equal(b.previous,id);
  assert.equal(status(d).total,3);assert.ok(blocked(launch(d,s,'challenge')));
 });
}
// EXTENDED
import {Worker} from 'node:worker_threads';
import {once as onceEvent} from 'node:events';
const hookPath=join(engine,'scripts/lib/review-budget.mjs');
const childCode=`
 import {parentPort,workerData as data} from 'node:worker_threads';
 import {homedir} from 'node:os';
 if(homedir()!==data.home)throw Error('not a test home');
 const {budgetHook}=await import(data.module);
 parentPort.postMessage('ready');
 parentPort.once('message',()=>{
   const value=budgetHook(data.input,data.client);
   parentPort.postMessage(value?.hookSpecificOutput?.permissionDecision??'ok');
 });
`;
async function parallel(jobs){
 const list=jobs.map(([client,input])=>new Worker(new URL('data:text/javascript,'+encodeURIComponent(childCode)),
  {workerData:{home,module:pathToFileURL(hookPath).href,client,input}}));
 const exits=list.map(w=>onceEvent(w,'exit'));
 try{
  await Promise.all(list.map(w=>onceEvent(w,'message')));
  const replies=list.map(w=>onceEvent(w,'message'));
  for(const w of list)w.postMessage('go');
  const results=await Promise.all(replies);
  assert.ok((await Promise.all(exits)).every(([n])=>n===0));
  return results.flat();
 }finally{await Promise.all(list.map(w=>w.terminate()))}
}
const pre=(cwd,session_id,role,extra={})=>({cwd,session_id,hook_event_name:'PreToolUse',tool_name:'Agent',
 tool_use_id:randomUUID(),tool_input:{name:role},...extra});
const rows=(d,table)=>db(q=>q.prepare('SELECT * FROM '+table+' WHERE line=? ORDER BY rowid').all(lineId(d)));
for(const c of ['codex','claude','opencode']){
 test(c+' A in a new window, B in old, no stale debit',()=>{
  const d=root(),s=sid(c),foreign=sid(c),a=finishA(c,d,s);
  const old=inspect(d);
  for(const words of [correction,'Добавь подпись','Подготовь отчёт с подписью','К100. Создай ещё одну версию']){
   say(c,d,foreign,words);
   assert.ok(blocked(launch(d,foreign,'challenge')));
   assert.deepEqual(inspect(d),old);
  }
  say(c,d,s,nextTask);chooseNew(d,s,c);
  const b=status(d).package;
  assert.notEqual(a,b);
  assert.ok(blocked(launch(d,foreign,'blind')));
  assert.ok(blocked(budgetHook(pre(d,s,'challenge',{target_generation:a}),c)));
  say(c,d,s,correction);
  assert.ok(blocked(launch(d,s,'challenge')),'historical object charged B');
  assert.equal(launch(d,sid(c),'blind')?.hookSpecificOutput?.permissionDecision,'deny');
  say(c,d,s,'К-101. Подготовь презентацию');
  assert.equal(launch(d,s,'challenge'),null);
  const current=inspect(d);
  assert.equal(current.pkg.id,b);assert.equal(current.calls.length,3);
  assert.deepEqual(current.calls.slice(0,2),old.calls);
  assert.equal(current.calls[2].package,b);
  assert.equal(current.history.length,2);
  assert.equal(current.history.find(r=>r.id===b).previous,a);
  assert.equal(current.history.find(r=>r.id===b).tag,'к-101');
  assert.equal(rows(d,'owner_receipts').filter(x=>x.successor===b).length,1);
  assert.ok(!JSON.stringify(rows(d,'work_objects')).includes('отчёт'));
 });
 test(c+' ambiguous owner event and retry hold the meter only',()=>{
  const d=root(),s=sid(c),turn=randomUUID();
  say(c,d,s,firstTask);chooseNew(d,s,c);
  const id=status(d).package;
  say(c,d,s,'К-100. Подготовь материал для К-101',turn);
  assert.ok(blocked(launch(d,s,'challenge')));
  say(c,d,s,nextTask,turn);
  assert.ok(blocked(launch(d,s,'challenge')));
  assert.equal(budgetHook({...pre(d,s,'challenge'),tool_name:'Read'},c),null);
  assert.equal(budgetHook({...pre(d,s,'challenge'),tool_name:'exec_command',tool_input:{cmd:'git status'}},c),null);
  assert.equal(status(d).total,0);assert.equal(status(d).package,id);
  say(c,d,s,'К-100. Подготовь отчёт');
  assert.equal(status(d).package,id);assert.equal(launch(d,s,'challenge'),null);
  say(c,d,s,nextTask);assert.equal(status(d).package,id);
  assert.ok(blocked(launch(d,s,'blind')),'no implicit switch while open');
 });
 test(c+' concurrent replay is one durable B, duplicate retries are inert',async()=>{
  const d=root(),s=sid(c),a=finishA(c,d,s),x=envelope(c,d,s,nextTask);
  const old=inspect(d);
  assert.deepEqual(await parallel([[c,x],[c,x],[c,x]]),['ok','ok','ok']);
  assert.equal(status(d).package,a);chooseNew(d,s,c);
  const b=status(d).package;
  assert.notEqual(a,b);
  const history=inspect(d).history;
  assert.equal(history.length,2);
  assert.equal(history.find(r=>r.id===b).event,x.turn_id??x.prompt_id);
  const receipts=rows(d,'owner_receipts');
  const issuance=receipts.filter(t=>t.successor===b);
  assert.equal(issuance.length,1);assert.equal(issuance[0].generation,a);
  for(const action of ['SessionStart','PreCompact','PostCompact','Stop'])
   assert.equal(budgetHook({...x,hook_event_name:action,prompt:'К-101 принимаю'},c),null);
  const reloaded=await import(pathToFileURL(hookPath).href+'?reopen='+randomUUID());
  reloaded.budgetHook(x,c);
  assert.deepEqual(rows(d,'owner_receipts'),receipts);
  assert.equal(reloaded.reviewStatus(lineId(d)).package,b);
  const results=await parallel([[c,pre(d,s,'challenge')],[c,pre(d,s,'challenge')]]);
  assert.deepEqual(results.sort(),['deny','ok']);
  assert.equal(launch(d,s,'blind'),null);
  assert.ok(blocked(launch(d,s,'challenge')));
  assert.deepEqual(inspect(d).calls.slice(0,2),old.calls);
  assert.equal(status(d).total,4);assert.deepEqual(inspect(d).history,history);
  say(c,d,s,'К-101 принимаю');
  const closed=inspect(d);
  budgetHook(x,c);say(c,d,s,nextTask);
  assert.deepEqual(inspect(d),closed);
  assert.equal(rows(d,'owner_receipts').filter(x=>x.outcome==='ambiguous').length,0);
 });
 test(c+' separate receipts for independent lines C and M',async()=>{
  const C=root(),M=root(),s=sid(c);
  const a=finishA(c,C,s),m=finishA(c,M,s);
  assert.notEqual(a,m);
  const event=randomUUID();
  await parallel([C,M].map(d=>[c,envelope(c,d,s,nextTask,event)]));
  chooseNew(C,s,c);chooseNew(M,s,c);
  const b=status(C).package,n=status(M).package;
  assert.notEqual(b,n);assert.notEqual(b,a);assert.notEqual(n,m);
  assert.equal(status(C).previous,a);assert.equal(status(M).previous,m);
  const result=await parallel([C,M].map(d=>[c,pre(d,s,'challenge')]));
  assert.deepEqual(result,['ok','ok']);
  const saved=inspect(M);
  say(c,C,s,'К-101 принимаю');
  assert.equal(status(C).closed,true);assert.equal(status(M).closed,false);
  assert.deepEqual(inspect(M),saved);
  assert.equal(launch(M,s,'blind'),null);assert.equal(status(C).total,3);
 });
 if(c!=='claude')test(c+' confirmed transfer retains A and authorizes successor B only',async()=>{
  const d=root(),src=sid(c),dst=sid(c),a=finishA(c,d,src);
  await receipt(c,d,src,dst);
  say(c,d,dst,correction);
  assert.equal(status(d).package,a);assert.ok(blocked(launch(d,dst,'blind')));
  say(c,d,src,nextTask);assert.equal(status(d).package,a);
  say(c,d,dst,nextTask);chooseNew(d,dst,c);assert.equal(status(d).previous,a);
  assert.ok(blocked(launch(d,src,'challenge')));
  assert.equal(launch(d,dst,'challenge'),null);
 });
}
test('revision changes do not mint work, reset roles, or authorize release',async()=>{
 const d=root(),s=sid('codex');
 say('codex',d,s,firstTask);chooseNew(d,s,'codex');const a=status(d).package;
 assert.equal(launch(d,s,'challenge'),null);
 const before=inspect(d);
 writeFileSync(join(temp,'seed.txt'),'after');git('add','--','seed.txt');git('commit','-qm','revision');
 const updated=git('rev-parse','HEAD');assert.notEqual(rev,updated);
 assert.ok(blocked(launch(d,s,'challenge')));assert.ok(blocked(launch(d,s,'blind')));
 assert.deepEqual(inspect(d),before);
 const {reports,checkCorrections}=await load(join(engine,'scripts/lib/review-pair.mjs'));
 const empty=join(temp,'missing-reviews');mkdirSync(empty);
 assert.throws(()=>reports(updated,s,empty,temp));
 assert.throws(()=>checkCorrections(temp,rev,updated,new Set(),2));
 assert.deepEqual(inspect(d),before);
 say('codex',d,s,'К-100 принимаю');
 say('codex',d,s,nextTask);chooseNew(d,s,'codex');assert.equal(status(d).previous,a);
 assert.equal(launch(d,s,'challenge'),null);
 assert.equal(inspect(d).calls.at(-1).version,updated);
 assert.equal(inspect(d).calls[0].version,rev);
});

async function roundtrip(c,d,id,post){
 await post(firstTask);await post(options1842(d,id,c)[1]);
 const a=status(d).package;assert.ok(a);
 assert.equal(launch(d,id,'challenge'),null);assert.equal(launch(d,id,'blind'),null);
 await post('К-100 принимаю');assert.equal(status(d).closed,true);
 await post(correction);
 assert.equal(status(d).package,a);assert.ok(blocked(launch(d,id,'challenge')));
 await post(nextTask);await post(options1842(d,id,c)[1]);assert.equal(status(d).previous,a);
 assert.equal(launch(d,id,'challenge'),null);assert.equal(status(d).total,3);
}
for(const client of ['codex','claude'])test(client+' installed adapter in a disposable home distinguishes A from B',async()=>{
 const d=root(),id=sid(client);
 const desktop=pub?codex:join(temp,'built/plugins/protokol-smeny');
 if(!pub&&client==='codex'){
  const bundle=spawnSync(process.execPath,[join(repo,'plagin-protokola/codex/sobrat.mjs'),join(temp,'built')],
    {cwd:repo,windowsHide:true,encoding:'utf8'});
  assert.equal(bundle.status,0,bundle.stderr);
 }
 const bin=client==='codex'?join(desktop,'hooks/hook-codex.mjs'):join(core,'scripts/hook.mjs');
 await roundtrip(client,d,id,text=>{
  const result=spawnSync(process.execPath,['--no-warnings',bin,...(client==='claude'?['UserPromptSubmit']:[])],
    {input:JSON.stringify(envelope(client,d,id,text)),cwd:d,encoding:'utf8',timeout:20000,windowsHide:true,
     env:{...process.env,PLUGIN_DATA:join(home,'plugin-data'),CLAUDE_PROJECT_DIR:d}});
  assert.equal(result.status,0,result.stderr?.slice(-540));
 });
});
test('OpenCode native session.prompt distinguishes A from B',async()=>{
 const d=root(),id=sid('opencode'),key='protokol-smeny@sample';
 const plugin=join(temp,'plugin');
 cpSync(join(core,'scripts'),join(plugin,'scripts'),{recursive:true});
 const installed=join(home,'.claude/plugins');mkdirSync(installed,{recursive:true});
 writeFileSync(join(installed,'installed_plugins.json'),JSON.stringify({version:2,plugins:{[key]:[{scope:'user',installPath:plugin}]}}));
 writeFileSync(join(home,'.claude/settings.json'),JSON.stringify({enabledPlugins:{[key]:true}}));
 const bridge=await load(join(repo,'.opencode/plugins/huki-claude/index.js'));
 const bindings={},memory=new Map();
 const ctx={location:{directory:d},storage:{get:async k=>memory.get(k),set:async(k,v)=>memory.set(k,v)},session:{get:async()=>({id,cwd:d,directory:d}),context:async()=>[]},model:{list:async()=>({data:[]})},event:{async *subscribe(){}}};
 for(const k of ['session','permission','tool','shell']){ctx[k]??={};ctx[k].hook=async(n,fn)=>{bindings[k+'.'+n]=fn}}
 const teardown=await bridge.default.setup(ctx);
 try{
  const post=prompt=>bindings['session.prompt']({sessionID:id,prompt});
  await roundtrip('opencode',d,id,post);
 }finally{if(typeof teardown==='function')await teardown()}
});

test('persisted rows from before work projections preserve identity and costs',()=>{
 const d=root(),s=sid('codex'),a=finishA('codex',d,s);
 const old=inspect(d),line=lineId(d);
 // Only erase the new derived rows on this fixture line. The old ledger
 // already has immutable task_history, calls, native aliases and receipts.
 db(q=>{
  assert.equal(q.prepare('DELETE FROM assignments WHERE line=?').run(line).changes,1);
  assert.equal(q.prepare('DELETE FROM work_focus WHERE line=?').run(line).changes,1);
 });
 say('codex',d,s,correction);
 say('codex',d,s,'К100. Подготовь отчёт с датой');
 assert.ok(blocked(launch(d,s,'challenge')));assert.deepEqual(inspect(d),old);
 say('codex',d,s,nextTask);chooseNew(d,s,'codex');
 assert.equal(status(d).previous,a);
 assert.deepEqual(inspect(d).calls,old.calls);
 assert.deepEqual(inspect(d).history.find(row=>row.id===a),old.history[0]);
});
test('confirmed scope, not a quoted or fabricated target, controls allocation',()=>{
 const c='codex',d=root(),s=sid(c),a=finishA(c,d,s);
 const saved=inspect(d),x=envelope(c,d,s,nextTask);
 for(const extra of [{is_compaction:true},{metadata:{source:'automation'}},{role:'assistant'},
                     {target_generation:'invented'},{target_line:'other'},{session_id:''}]){
  budgetHook({...envelope(c,d,s,nextTask),...extra},c);
  assert.deepEqual(inspect(d),saved);
 }
 for(const words of ['К-101. Подготовь материал для К-100','«'+nextTask+'»',
  'Подготовь отчёт с итогами','К-100. Подготовь приложение','Создай новый титул для К-100']){
  say(c,d,s,words);assert.deepEqual(inspect(d),saved);
 }
 budgetHook(x,c);chooseNew(d,s,c);
 const b=status(d).package;assert.notEqual(b,a);
 const snapshot=inspect(d);
 budgetHook({...envelope(c,d,s,'К-101 принимаю'),source_event_id:x.turn_id},c);
 assert.deepEqual(inspect(d),snapshot);
 assert.equal(launch(d,s,'challenge'),null);
});

test('compound edit cannot both close the report and mint a new round',()=>{
 const c='codex',d=root(),id=sid(c);
 say(c,d,id,firstTask);chooseNew(d,id,c);const original=status(d).package;
 assert.equal(launch(d,id,'challenge'),null);assert.equal(launch(d,id,'blind'),null);
 say(c,d,id,'К-100 принимаю. '+correction);
 assert.equal(status(d).package,original);assert.equal(status(d).total,2);
 assert.ok(blocked(launch(d,id,'challenge')));
});
test('a late reference to A cannot silently acknowledge B',()=>{
 const c='codex',d=root(),id=sid(c);
 finishA(c,d,id);say(c,d,id,nextTask);chooseNew(d,id,c);
 const saved=inspect(d);
 say(c,d,id,'Продолжи К-100');
 say(c,d,id,'Результат принимаю');
 assert.deepEqual(inspect(d),saved);
 assert.ok(blocked(launch(d,id,'challenge')));
 say(c,d,id,'К-101 принимаю');
 assert.ok(status(d).closed);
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


const followups1842=['Подготовь приложение к отчёту','Составь краткое резюме отчёта','Подготовь приложение к нему','Подготовь исправленную версию'];
const requests1842=['Проверь состояние сервера','Настрой резервное копирование'];
for(const c of ['codex','claude','opencode']){
 for(const [i,words] of followups1842.entries())test(c+' carry '+i+' '+words,()=>{
  const d=root(),s=sid(c),a=finishA(c,d,s);
  const old=inspect(d);say(c,d,s,words);
  const denied=blocked(launch(d,s,'challenge'));
  console.log(c,'carry',i,status(d).package===a,denied,status(d).total);
  assert.ok(denied);assert.deepEqual(inspect(d),old);
 });
 for(const [i,words] of requests1842.entries())test(c+' independent '+i+' '+words,()=>{
  const d=root(),s=sid(c),a=finishA(c,d,s);
  say(c,d,s,'Новое независимое поручение К-101. '+words);chooseNew(d,s,c);
  const b=status(d),ok=launch(d,s,'challenge')===null;
  console.log(c,'separate',i,b.package!==a,ok,status(d).total);
  assert.ok(ok);assert.equal(b.previous,a);assert.notEqual(b.package,a);
  assert.equal(status(d).total,3);assert.ok(blocked(launch(d,s,'challenge')));
 });
}
// EXTENDED

// Acceptance pack 18:42. Race real independent Node processes against one
// disposable database. None of the simulated tool calls dispatches a model.
import {spawn as startNode,execFileSync as execTestGit} from 'node:child_process';
const reasonOf=x=>x?.hookSpecificOutput?.permissionDecisionReason??'';
function options1842(d,s,c,role='challenge'){
 const reply=budgetHook(pre(d,s,role),c);
 assert.ok(blocked(reply));
 const choices=reasonOf(reply).match(/[12]-[0-9a-f]{16}/gu);
 assert.equal(choices?.length,2,reasonOf(reply));return choices;
}
const workerCode=String.raw`
import {homedir} from 'node:os';
const [base,mod]=process.argv.slice(1);
if(homedir()!==base)throw Error('wrong fixture home');
const {budgetHook}=await import(mod);
process.on('message',({c,input})=>{
 const r=budgetHook(input,c);
 process.send({decision:r?.hookSpecificOutput?.permissionDecision??'ok',
   reason:r?.hookSpecificOutput?.permissionDecisionReason??''},()=>process.disconnect());
});
process.send('ready');`;
async function contend(inputs){
 const children=inputs.map(()=>startNode(process.execPath,['--no-warnings','--input-type=module','-e',workerCode,home,pathToFileURL(hookPath).href],
  {cwd:temp,env:{...process.env,HOME:home,USERPROFILE:home},windowsHide:true,stdio:['ignore','ignore','pipe','ipc']}));
 const interact=proc=>new Promise((res,rej)=>{
  let message='';
  proc.stderr.on('data',x=>message+=x);
  proc.once('error',rej);proc.once('exit',code=>rej(Error('worker '+code+' '+message)));
  proc.once('message',res);
 });
 const exits=children.map(p=>onceEvent(p,'exit'));
 try{
  const ready=await Promise.all(children.map(interact));
  assert.ok(ready.every(v=>v==='ready'));
  const replies=children.map(interact);
  children.forEach((p,i)=>p.send(inputs[i]));
  const result=await Promise.all(replies);
  assert.ok((await Promise.all(exits)).every(([code])=>code===0));return result;
 }finally{for(const p of children)if(p.connected)p.disconnect()}
}
for(const c of ['codex','claude','opencode']){
 test(c+' no allocation from free text or a new message ID',()=>{
  const d=root(),s=sid(c),a=finishA(c,d,s),saved=inspect(d);
  for(const words of [...followups1842,'Подготовь договор','Создай совершенно другой календарь','Что дальше?','Предлагаю совершенно новое дело','Составь заново',correction]){
    const e=envelope(c,d,s,words);
    assert.equal(budgetHook(e,c),null);
    assert.equal(budgetHook({...pre(d,s,'challenge'),tool_name:'Read'},c),null);
    assert.ok(rows(d,'pending_work').every(p=>p.asked===null));
    assert.deepEqual(inspect(d),saved);
  }
  const ops=options1842(d,s,c);
  assert.ok(!reasonOf(launch(d,s,'challenge')).includes(ops[1]));
  say(c,d,s,ops[0]);say(c,d,s,ops[1]);
  assert.equal(status(d).package,a);assert.deepEqual(inspect(d),saved);
  assert.ok(blocked(launch(d,s,'blind')));
  assert.equal(rows(d,'work_answers').length,2);
 });
 test(c+' identical independent jobs each have a direct confirmation',()=>{
  const d=root(),s=sid(c),words='Подготовь приложение к нему';
  assert.ok(blocked(launch(d,s,'challenge')));assert.equal(status(d).package,null);
  const x=envelope(c,d,s,words);budgetHook(x,c);
  assert.equal(status(d).package,null);
  const one=options1842(d,s,c);
  say(c,d,s,one[1]);const a=status(d).package;assert.ok(a);
  assert.equal(status(d).total,0);assert.equal(launch(d,s,'challenge'),null);
  say(c,d,s,'Работу принимаю');assert.ok(status(d).closed);
  budgetHook(x,c);assert.equal(rows(d,'pending_work').length,0);
  say(c,d,s,words);const two=options1842(d,s,c);assert.notDeepEqual(one,two);
  say(c,d,s,one[1]);assert.equal(status(d).package,a);
  say(c,d,s,two[1]);assert.equal(status(d).previous,a);
  const work=rows(d,'assignments');
  assert.equal(work.length,2);assert.notEqual(work[0].id,work[1].id);
  assert.ok(work.every(x=>x.proposal!==x.confirmation&&x.source==='choice'));
  assert.equal(launch(d,s,'challenge'),null);assert.equal(status(d).total,2);
 });
 test(c+' wrong line, forged input, later prompt and expired choice are inert',()=>{
  const d=root(),s=sid(c),other=root(),a=finishA(c,d,s);
  say(c,d,s,correction);const code=options1842(d,s,c)[1];
  for(const extra of [{is_replay:true},{metadata:{role:'assistant'}},{from_agent:true},{agent_id:'child'},
   {is_compaction:true},{target_generation:'missing'},{session_id:sid(c)}])
    budgetHook({...envelope(c,d,s,code),...extra},c);
  say(c,other,s,code);assert.equal(status(other).package,null);
  assert.equal(status(d).package,a);
  say(c,d,s,'Поменяй формат');say(c,d,s,code);
  assert.equal(status(d).package,a);
  const stale=options1842(d,s,c)[1];
  db(q=>q.prepare('UPDATE pending_work SET asked=asked-900001 WHERE line=?').run(lineId(d)));
  say(c,d,s,stale);assert.equal(status(d).package,a);
  assert.equal(rows(d,'work_answers').length,1);assert.ok(blocked(launch(d,s,'challenge')));
 });
 test(c+' real process race on one decision and one charge',async()=>{
  const d=root(),s=sid(c),a=finishA(c,d,s);
  const e=envelope(c,d,s,'Подготовь ещё один материал');
  await contend([1,2,3].map(()=>({c,input:e})));
  assert.equal(rows(d,'pending_work').length,1);
  const requests=await contend([1,2].map(()=>({c,input:pre(d,s,'challenge')})));
  const tickets=requests.flatMap(x=>x.reason.match(/2-[0-9a-f]{16}/gu)??[]);
  assert.equal(tickets.length,1);
  await contend([1,2].map(()=>({c,input:envelope(c,d,s,tickets[0])})));
  const b=status(d).package;assert.notEqual(a,b);assert.equal(status(d).previous,a);
  assert.equal(rows(d,'work_answers').length,2);assert.equal(rows(d,'assignments').length,2);
  const result=await contend([1,2].map(()=>({c,input:pre(d,s,'challenge')})));
  assert.deepEqual(result.map(x=>x.decision).sort(),['deny','ok']);
  assert.equal(inspect(d).calls.filter(x=>x.package===b).length,1);
 });
}
test('interrupted dispatch, late receipt and settlement replay stay scoped',()=>{
 const d=root(),c='codex',s=sid(c);
 say(c,d,s,firstTask);chooseNew(d,s,c);const a=status(d).package;
 const attempt=pre(d,s,'challenge');
 db(q=>q.exec("CREATE TRIGGER test_fail BEFORE INSERT ON dispatch_ledger BEGIN SELECT RAISE(ABORT,'before dispatch');END"));
 try{assert.ok(blocked(budgetHook(attempt,c)));assert.equal(inspect(d).calls.length,0)}
 finally{db(q=>q.exec('DROP TRIGGER test_fail'))}
 assert.equal(budgetHook(attempt,c),null);
 const pending=rows(d,'dispatch_ledger')[0];assert.equal(pending.phase,'unknown');
 const original=inspect(d).calls;
 assert.ok(blocked(budgetHook(attempt,c)));
 budgetHook({...attempt,hook_event_name:'PostToolUseFailure'},c);
 say(c,d,s,'К-100 принимаю');say(c,d,s,nextTask);chooseNew(d,s,c);const b=status(d).package;
 const event={...attempt,hook_event_name:'PostToolUse',tool_response:{agent_id:randomUUID()}};
 for(const extra of [{session_id:sid(c)},{tool_use_id:randomUUID()},{assignment_id:b},
   {review_role:'blind'},{tool_input:{name:'blind'}},{cancelled:true},{target_line:'other'},{nonce:randomUUID()},{version:'other'}])
  budgetHook({...event,...extra},c);
 assert.deepEqual(rows(d,'dispatch_ledger')[0],pending);
 budgetHook(event,'claude');assert.deepEqual(rows(d,'dispatch_ledger')[0],pending);
 assert.ok(blocked(budgetHook(pre(d,s,'challenge',{assignment_id:a}),c)));
 budgetHook(event,c);
 const settled=rows(d,'dispatch_ledger')[0];assert.equal(settled.phase,'sent');assert.equal(settled.package,a);
 budgetHook({...event,tool_response:{agent_id:randomUUID()}},c);
 assert.deepEqual(rows(d,'dispatch_ledger')[0],settled);assert.equal(status(d).package,b);
 assert.deepEqual(inspect(d).calls,original);
});
test('grant nonce, exact role and TTL survive restarts without refund',async()=>{
 const d=root(),c='codex',s=sid(c);say(c,d,s,firstTask);chooseNew(d,s,c);
 const id=status(d).package;
 assert.equal(launch(d,s,'challenge'),null);assert.equal(launch(d,s,'blind'),null);
 const first=approveBound(c,d,s,'challenge');
 assert.ok(blocked(launch(d,s,'blind')));
 const mod=await import(pathToFileURL(hookPath).href+'?restart='+randomUUID());
 const extra=pre(d,s,'challenge');assert.equal(mod.budgetHook(extra,c),null);
 const permit=rows(d,'extra_roles')[0],spent=rows(d,'dispatch_ledger').at(-1);
 assert.equal(permit.used,extra.tool_use_id);assert.equal(permit.nonce,spent.nonce);
 assert.equal(spent.phase,'unknown');assert.equal(spent.grant_event,permit.event);
 budgetHook(first,c);const retry=launch(d,s,'challenge');assert.ok(blocked(retry));
 say(c,d,s,approvalOption(reasonOf(retry)));
 db(q=>{
  q.prepare('UPDATE packages SET until_ms=until_ms-900001 WHERE id=?').run(id);
  q.prepare('UPDATE extra_roles SET issued=issued-900001 WHERE package=? AND used IS NULL').run(id);
 });
 const expired=launch(d,s,'challenge');assert.ok(blocked(expired));assert.equal(status(d).total,3);
 say(c,d,s,approvalOption(reasonOf(expired)));
 writeFileSync(join(temp,'seed.txt'),randomUUID());git('add','--','seed.txt');git('commit','-qm','next');
 assert.ok(blocked(launch(d,s,'challenge')));assert.equal(status(d).total,3);
});
test('actual 0/1/2 risk, wrong role, agent metadata and bulk restrictions',()=>{
 for(const [path,risk] of [['docs/guide.md',0],['src/page.js',1],['hooks/control.mjs',2]]){
  const d=root(),s=sid('codex'),g=(...args)=>execTestGit('git',args,{cwd:d,stdio:'pipe',windowsHide:true});
  g('init','-q','-b','main');g('config','user.name','Local');g('config','user.email','fixture@example.invalid');
  const seed=g('ls-files','--others','-z').toString().split('\0').filter(Boolean);assert.equal(seed.length,1);g('add','--',seed[0]);g('commit','-qm','base');g('switch','-qc','feature');
  mkdirSync(dirname(join(d,path)),{recursive:true});writeFileSync(join(d,path),'fixture');
  say('codex',d,s,firstTask);if(risk)chooseNew(d,s,'codex');
  const e=pre(d,s,'challenge');
  for(const fields of [{parent_id:'sub'},{tool_name:'spawn_agents_on_csv'},{tool_name:'spawn_agent',tool_input:{fork_turns:'all'}}])
   assert.ok(blocked(budgetHook({...e,...fields},'codex')));
  if(!risk||risk===1)assert.ok(blocked(launch(d,s,'blind')));
  assert.equal(blocked(launch(d,s,'challenge')),risk===0);
  if(risk===2)assert.equal(launch(d,s,'blind'),null);
  assert.equal(status(d).total,risk);
 }
});


async function transport(d,id,history=[]){
 const key='protokol-smeny@sample';
 const plugin=join(temp,'plugin'+randomUUID());
 cpSync(join(core,'scripts'),join(plugin,'scripts'),{recursive:true});
 const installed=join(home,'.claude/plugins');mkdirSync(installed,{recursive:true});
 writeFileSync(join(installed,'installed_plugins.json'),JSON.stringify({version:2,plugins:{[key]:[{scope:'user',installPath:plugin}]}}));
 writeFileSync(join(home,'.claude/settings.json'),JSON.stringify({enabledPlugins:{[key]:true}}));
 const bridge=await load(join(repo,'.opencode/plugins/huki-claude/index.js'));
 const bindings={},memory=new Map();
 const ctx={location:{directory:d},storage:{get:async k=>memory.get(k),set:async(k,v)=>memory.set(k,v)},session:{get:async()=>({id,cwd:d,directory:d}),context:async()=>history},model:{list:async()=>({data:[]})},event:{async *subscribe(){}}};
 for(const k of ['session','permission','tool','shell']){ctx[k]??={};ctx[k].hook=async(n,fn)=>{bindings[k+'.'+n]=fn}}
 const teardown=await bridge.default.setup(ctx);

 return {
  send:e=>bindings['session.prompt'](e),
  async call(role,call=randomUUID()){
   await bindings['tool.execute.before']({sessionID:id,id:call,tool:'subagent',input:{description:role,agent:role,prompt:'fixture'}});
   const result={source:{id:call},action:'subagent'};
   await bindings['permission.evaluate'](result);
   return {ok:result.effect!=='deny',reason:result.message??''};
  },
  async close(){if(typeof teardown==='function')await teardown()}
 };
}
test('OpenCode actual bridge replay of the same extra callback',async()=>{
 const d=root(),id=sid('opencode'),t=await transport(d,id);
 try{
  await t.send({sessionID:id,prompt:'К-100. Подготовь отчёт'});
  await t.send({sessionID:id,prompt:options1842(d,id,'opencode')[1]});
  const a=status(d).package;assert.ok(a);
  for(const role of ['challenge','blind']){
   const p=await t.call(role);assert.ok(p.ok,p.reason);
  }
  assert.equal(status(d).total,2);
  const e=Object.freeze({sessionID:id,prompt:'Разрешаю одну дополнительную ревизию '+a+' challenge',messageID:'msg_'+randomUUID()});
  await t.send(e);
  const first=await t.call('challenge');
  console.log('FIRST',first.ok,status(d).total);
  await t.send(e);
  const again=await t.call('challenge');
  console.log('REPLAY',again.ok,status(d).total);
  assert.equal(again.ok,false);assert.equal(status(d).total,2);
 }finally{await t.close()}
});
// EXTENDED

function approvalOption(reason,yes=true){
 const token=reason.match(yes?/extra\+[a-f0-9]{24}/u:/extra-[a-f0-9]{24}/u)?.[0];
 assert.ok(token,reason);return token;
}
function approveBound(c,d,s,role){
 const request=budgetHook(pre(d,s,role),c);
 assert.ok(blocked(request));
 const input=envelope(c,d,s,approvalOption(reasonOf(request)));
 budgetHook(input,c);
 return input;
}
function legacyPhrase(d,role='challenge'){
 return 'Разрешаю одну дополнительную ревизию '+status(d).package+' '+role;
}
function spent(d,c,s){
 say(c,d,s,firstTask);chooseNew(d,s,c);
 for(const role of ['challenge','blind'])assert.equal(budgetHook(pre(d,s,role),c),null);
 assert.equal(status(d).total,2);
}
function invariant(d,total){
 const extras=rows(d,'calls').filter(r=>r.extra===1);
 assert.equal(status(d).total,total);assert.equal(extras.length,total-2);
 const evidence=rows(d,'extra_requests').filter(r=>r.state==='spent');
 assert.equal(evidence.length,extras.length);
 for(const call of extras){
  const entry=evidence.find(r=>r.spent===call.id);
  const grant=rows(d,'extra_roles').find(g=>g.nonce===entry.nonce);
  const receipt=rows(d,'dispatch_ledger').find(r=>r.dispatch===call.id);
  assert.equal(grant.used,call.id);
  assert.equal(grant.event,entry.receipt);assert.equal(receipt.grant_event,entry.receipt);
  assert.equal(receipt.nonce,grant.nonce);assert.equal(receipt.session,entry.recipient);
  assert.equal(entry.package,call.package);assert.equal(entry.role,call.role);assert.equal(entry.version,call.version);
  assert.equal(entry.line,lineId(d));
 }
}
for(const native of [true,false])test('OpenCode whole bridge: bound choice and transport replay native='+native,async()=>{
 const d=root(),id=sid('opencode'),history=[];
 let t=await transport(d,id,history);
 const e=(prompt)=>({sessionID:id,prompt,...(native?{messageID:'msg_'+randomUUID()}:{})});
 function record(event){
  if(native)history.push({type:'user',id:event.messageID,text:event.prompt,sessionID:id,time:{created:Date.now()}});
 }
 try{
  await t.send(e(firstTask));
  await t.send({sessionID:id,prompt:options1842(d,id,'opencode')[1]});
  for(const role of ['challenge','blind'])assert.ok((await t.call(role)).ok);
  const raw=e(legacyPhrase(d));record(raw);
  await t.send(raw);
  const hold=await t.call('challenge');
  assert.equal(hold.ok,false);invariant(d,2);
  const one=e(approvalOption(hold.reason));record(one);
  await t.send(one);
  assert.ok((await t.call('challenge')).ok);
  invariant(d,3);
  assert.equal(rows(d,'extra_requests')[0].native_event,one.messageID??null);
  await t.close();t=await transport(d,id,history);
  await Promise.all([t.send(raw),t.send(one),t.send({...one}),t.send(e(raw.prompt))]);
  const replay=await t.call('challenge');
  console.log('BOUND REPLAY',replay.ok,status(d).total,'native',native);
  assert.equal(replay.ok,false);invariant(d,3);
  const second=e(approvalOption(replay.reason));record(second);
  await t.send({...second,synthetic:true});
  assert.equal(rows(d,'extra_roles').length,1);
  if(native){
   history[history.length-1].sessionID='wrong';await t.send(second);
   assert.equal(rows(d,'extra_roles').length,1);
   history[history.length-1].sessionID=id;
  }
  await t.send(second);
  assert.ok((await t.call('challenge')).ok);invariant(d,4);
  assert.notEqual(rows(d,'extra_requests')[0].nonce,rows(d,'extra_requests')[1].nonce);
 }finally{await t.close()}
});
function cliTransport(client,d,id){
 const desktop=pub?codex:join(temp,'extra-desktop/plugins/protokol-smeny');
 if(!pub&&client==='codex'&&!existsSync(desktop)){
  const p=spawnSync(process.execPath,[join(repo,'plagin-protokola/codex/sobrat.mjs'),join(temp,'extra-desktop')],
   {cwd:repo,windowsHide:true,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
 }
 const bin=client==='codex'?join(desktop,'hooks/hook-codex.mjs'):join(core,'scripts/hook.mjs');
 return input=>{
  const result=spawnSync(process.execPath,['--no-warnings',bin,...(client==='claude'?[input.hook_event_name]:[])],
   {input:JSON.stringify(input),cwd:d,encoding:'utf8',timeout:30000,windowsHide:true,
    env:{...process.env,PLUGIN_DATA:join(home,'plugin-data'),CLAUDE_PROJECT_DIR:d}});
  assert.equal(result.status,0,result.stderr?.slice(-450));
  return result.stdout;
 };
}
for(const c of ['codex','claude'])test(c+' actual hooks: repeated and ID-less extra deliveries',()=>{
 const d=root(),s=sid(c),send=cliTransport(c,d,s);
 send(envelope(c,d,s,firstTask));send(envelope(c,d,s,options1842(d,s,c)[1]));
 for(const role of ['challenge','blind'])send(pre(d,s,role));
 invariant(d,2);
 const raw=envelope(c,d,s,legacyPhrase(d));send(raw);
 const one=envelope(c,d,s,approvalOption(send(pre(d,s,'challenge'))));
 send(one);send(pre(d,s,'challenge'));invariant(d,3);
 assert.equal(rows(d,'extra_requests')[0].native_event,one.turn_id??one.prompt_id);
 send(raw);send(one);send(envelope(c,d,s,raw.prompt));
 const again=send(pre(d,s,'challenge'));invariant(d,3);
 const second=envelope(c,d,s,approvalOption(again));
 send({...second,original_event_id:one.turn_id??one.prompt_id});
 assert.equal(rows(d,'extra_roles').length,1);
 const noId=envelope(c,d,s,second.prompt);delete noId.turn_id;delete noId.prompt_id;
 send(noId);send(noId);send(pre(d,s,'challenge'));
 invariant(d,4);assert.equal(rows(d,'extra_requests').at(-1).native_event,null);
 send(noId);send(pre(d,s,'challenge'));invariant(d,4);
});
for(const c of ['codex','claude','opencode']){
 test(c+' one extra decision concurrent across OS processes',async()=>{
  const d=root(),s=sid(c);spent(d,c,s);
  const offers=await contend([1,2].map(()=>({c,input:pre(d,s,'challenge')})));
  const tickets=offers.flatMap(x=>x.reason.match(/extra\+[a-f0-9]{24}/gu)??[]);
  assert.equal(tickets.length,1);
  const e=envelope(c,d,s,tickets[0]);
  await contend([e,e,envelope(c,d,s,e.prompt)].map(input=>({c,input})));
  assert.equal(rows(d,'extra_roles').length,1);
  const attempts=[pre(d,s,'challenge'),pre(d,s,'challenge')];
  const result=await contend(attempts.map(input=>({c,input})));
  assert.deepEqual(result.map(x=>x.decision).sort(),['deny','ok']);invariant(d,3);
  for(const input of attempts)assert.ok(blocked(budgetHook(input,c)));
  budgetHook(e,c);assert.ok(blocked(launch(d,s,'challenge')));invariant(d,3);
 });
 test(c+' stale, declined, foreign and expired extra decisions',()=>{
  const d=root(),s=sid(c),other=root();spent(d,c,s);spent(other,c,s);
  const hold=budgetHook(pre(d,s,'challenge'),c),ticket=approvalOption(reasonOf(hold));
  say(c,other,s,ticket);say(c,d,sid(c),ticket);
  budgetHook({...envelope(c,d,s,ticket),is_compaction:true},c);
  say(c,d,s,approvalOption(reasonOf(hold),false));
  say(c,d,s,ticket);
  assert.equal(rows(d,'extra_requests')[0].state,'declined');
  const next=approvalOption(reasonOf(budgetHook(pre(d,s,'challenge'),c)));
  db(q=>q.prepare("UPDATE extra_requests SET created=created-900001 WHERE line=? AND state='pending'").run(lineId(d)));
  say(c,d,s,next);
  assert.equal(rows(d,'extra_roles').length,0);invariant(d,2);invariant(other,2);
  assert.equal(budgetHook({...pre(d,s,'challenge'),tool_name:'Read'},c),null);
 });
 if(c!=='claude')test(c+' unconsumed authorization cannot cross recipient generation',async()=>{
  const d=root(),s=sid(c),dst=sid(c);spent(d,c,s);
  const answer=approveBound(c,d,s,'challenge');
  assert.equal(rows(d,'extra_roles').length,1);
  await receipt(c,d,s,dst);
  assert.ok(blocked(budgetHook(pre(d,s,'challenge'),c)));
  assert.ok(blocked(budgetHook(pre(d,dst,'challenge'),c)));
  say(c,d,dst,answer.prompt);
  assert.ok(blocked(budgetHook(pre(d,dst,'challenge'),c)));invariant(d,2);
  const issued=rows(d,'extra_requests').find(r=>r.recipient===dst);
  assert.ok(issued.route);assert.equal(issued.state,'pending');
  say(c,d,dst,'extra+'+issued.nonce);
  assert.equal(budgetHook(pre(d,dst,'challenge'),c),null);invariant(d,3);
 });
}
test('legacy grant without a bound request is not a new authorization',()=>{
 const d=root(),s=sid('codex');spent(d,'codex',s);
 const a=inspect(d).pkg,at=Date.now();
 db(q=>{
  q.prepare('INSERT INTO extra_roles VALUES(?,?,?,?,?,?,?,NULL)').run(a.line,a.id,'challenge',a.version,randomUUID(),randomUUID(),at);
  q.prepare('UPDATE packages SET approval=?,approval_version=?,until_ms=? WHERE id=?').run('challenge',a.version,at+900000,a.id);
 });
 assert.ok(blocked(launch(d,s,'challenge')));invariant(d,2);
 assert.equal(rows(d,'extra_roles').length,1);assert.equal(rows(d,'extra_roles')[0].used,null);
});


async function payloadBridge(d,id,history=[]){
 const key='protokol-smeny@sample';
 const plugin=join(temp,'plugin'+randomUUID());
 cpSync(join(core,'scripts'),join(plugin,'scripts'),{recursive:true});
 const installed=join(home,'.claude/plugins');mkdirSync(installed,{recursive:true});
 writeFileSync(join(installed,'installed_plugins.json'),JSON.stringify({version:2,plugins:{[key]:[{scope:'user',installPath:plugin}]}}));
 writeFileSync(join(home,'.claude/settings.json'),JSON.stringify({enabledPlugins:{[key]:true}}));
 const bridge=await load(join(repo,'.opencode/plugins/huki-claude/index.js'));
 const bindings={},memory=new Map();
 const ctx={location:{directory:d},storage:{get:async k=>memory.get(k),set:async(k,v)=>memory.set(k,v)},session:{get:async()=>({id,cwd:d,directory:d}),context:async()=>history},model:{list:async()=>({data:[]})},event:{async *subscribe(){}}};
 for(const k of ['session','permission','tool','shell']){ctx[k]??={};ctx[k].hook=async(n,fn)=>{bindings[k+'.'+n]=fn}}
 const teardown=await bridge.default.setup(ctx);

 return {
  send:e=>bindings['session.prompt'](e),
  async call(role,prompt,call=randomUUID(),fields={}){
   await bindings['tool.execute.before']({sessionID:id,id:call,tool:'subagent',input:{description:role,agent:role,prompt,...fields}});
   const result={source:{id:call},action:'subagent'};
   await bindings['permission.evaluate'](result);
   return {ok:result.effect!=='deny',reason:result.message??''};
  },
  async close(){if(typeof teardown==='function')await teardown()}
 };
}

const originalRequest='Проверить исходный diff, только риск A';
const changedRequest='Совершенно иной запрос, новый объект B';
test('OpenCode changed content cannot consume the permission for A',async()=>{
 const d=root(),id=sid('opencode'),t=await payloadBridge(d,id);
 try{
  await t.send({sessionID:id,prompt:'К-100. Подготовь отчёт'});
  await t.send({sessionID:id,prompt:options1842(d,id,'opencode')[1]});
  for(const role of ['challenge','blind'])assert.ok((await t.call(role,'fixture')).ok);
  const a=await t.call('challenge',originalRequest);
  assert.equal(a.ok,false);const allow=a.reason.match(/extra\+[0-9a-f]{24}/u)[0];
  await t.send({sessionID:id,prompt:allow,messageID:'msg_'+randomUUID()});
  const b=await t.call('challenge',changedRequest);
  console.log('CHANGED-PAYLOAD',b.ok,status(d).total);
  assert.equal(b.ok,false);assert.equal(status(d).total,2);
  assert.ok(a.reason.includes('SHA-256'));
  const next=b.reason.match(/extra\+[0-9a-f]{24}/u)[0];assert.notEqual(next,allow);
  assert.ok((await t.call('challenge',originalRequest)).ok);
  console.log('HONEST-RETRY',status(d).total);
  assert.equal(status(d).total,3);
  assert.equal((await t.call('challenge',changedRequest)).ok,false);
  await t.send({sessionID:id,prompt:next});
  assert.ok((await t.call('challenge',changedRequest)).ok);
  assert.equal(status(d).total,4);
 }finally{await t.close()}
});
// EXTENDED

// REPLAY-1922 / PAYLOAD-1953. No network, reviewer or actual tool
// dispatch. Use real adapter entrypoints and the ledger of this fixture only.
function payloadRequest(d,s,params){
 return {...pre(d,s,'challenge'),tool_input:params};
}
function payloadEvidence(d,index=0){
 const request=rows(d,'extra_requests')[index];
 return db(q=>q.prepare('SELECT * FROM extra_payloads WHERE nonce=?').get(request.nonce));
}
const paramsA={name:'challenge',prompt:originalRequest,spec:{flags:[1,2],detail:{object:'A',limit:7}}};
const reorderedA={spec:{detail:{limit:7,object:'A'},flags:[1,2]},prompt:originalRequest,name:'challenge'};
for(const c of ['codex','claude'])test(c+' actual hooks protect operation, permit honest retry',()=>{
 const d=root(),s=sid(c),send=cliTransport(c,d,s);
 send(envelope(c,d,s,firstTask));send(envelope(c,d,s,options1842(d,s,c)[1]));
 for(const role of ['challenge','blind'])send(pre(d,s,role));
 const issue=send(payloadRequest(d,s,paramsA)),allow=approvalOption(issue);
 const granted=payloadEvidence(d);
 assert.ok(issue.includes(granted.payload));
 send(envelope(c,d,s,allow));
 assert.equal(payloadEvidence(d).approved,granted.payload);
 const mismatch=send(payloadRequest(d,s,{...paramsA,prompt:changedRequest}));
 assert.notEqual(approvalOption(mismatch),allow);invariant(d,2);
 assert.equal(payloadEvidence(d).spent,null);
 send(payloadRequest(d,s,reorderedA));invariant(d,3);
 assert.equal(payloadEvidence(d).spent,granted.payload);
 send(envelope(c,d,s,allow));send(payloadRequest(d,s,paramsA));invariant(d,3);
});
test('OpenCode raw operation retains nonprojected input and array ordering',async()=>{
 const d=root(),s=sid('opencode'),t=await payloadBridge(d,s);
 try{
  await t.send({sessionID:s,prompt:firstTask});
  await t.send({sessionID:s,prompt:options1842(d,s,'opencode')[1]});
  for(const role of ['challenge','blind'])assert.ok((await t.call(role,'fixture')).ok);
  const a=await t.call('challenge',originalRequest,randomUUID(),{spec:paramsA.spec});
  const approval=approvalOption(a.reason);
  await t.send({sessionID:s,prompt:approval});
  const before=payloadEvidence(d);
  for(const spec of [{...paramsA.spec,flags:[2,1]},{...paramsA.spec,detail:{object:'A',limit:9}}]){
   const b=await t.call('challenge',originalRequest,randomUUID(),{spec});
   assert.equal(b.ok,false);invariant(d,2);assert.deepEqual(payloadEvidence(d),before);
  }
  assert.ok((await t.call('challenge',originalRequest,randomUUID(),{spec:reorderedA.spec})).ok);
  invariant(d,3);
 }finally{await t.close()}
});
for(const c of ['codex','claude','opencode']){
 test(c+' payload integrity and concurrent honest retries',async()=>{
  const d=root(),s=sid(c);spent(d,c,s);
  const one=payloadRequest(d,s,paramsA);
  const reason=reasonOf(budgetHook(one,c)),ticket=approvalOption(reason);
  const pending=payloadEvidence(d);assert.ok(reason.includes(pending.payload));
  assert.equal(pending.approved,null);
  say(c,d,s,ticket);const saved=payloadEvidence(d);
  assert.equal(saved.approved,saved.payload);
  const bad={...paramsA,prompt:changedRequest};
  const requests=[bad,paramsA,reorderedA].map(params=>({c,input:payloadRequest(d,s,params)}));
  const result=await contend(requests);
  assert.equal(result[0].decision,'deny');
  assert.deepEqual(result.slice(1).map(x=>x.decision).sort(),['deny','ok']);
  invariant(d,3);
  assert.equal(payloadEvidence(d).spent,pending.payload);
  const all=rows(d,'extra_requests');
  assert.notEqual(all[0].spent,requests[0].input.tool_use_id);
  assert.ok(!JSON.stringify(all).includes(originalRequest));
  assert.ok(!JSON.stringify(saved).includes(originalRequest));
 });
 test(c+' open A and two identical independent owner choices versus redelivery',()=>{
  const d=root(),s=sid(c);spent(d,c,s);
  const a=inspect(d),text='Сверь содержимое поставки';
  const event=envelope(c,d,s,text);
  budgetHook(event,c);budgetHook(event,c);
  assert.equal(rows(d,'pending_work').length,1);
  assert.equal(rows(d,'pending_work')[0].asked,null);
  assert.equal(budgetHook({...pre(d,s,'challenge'),tool_name:'Read'},c),null);
  const first=options1842(d,s,c);
  assert.deepEqual(inspect(d),a);
  say(c,d,s,first[1]);
  const b=status(d).package;assert.notEqual(b,a.pkg.id);
  assert.equal(status(d).previous,a.pkg.id);assert.equal(status(d).total,2);
  assert.equal(db(q=>q.prepare('SELECT closed FROM packages WHERE id=?').get(a.pkg.id)).closed,0);
  assert.equal(launch(d,s,'challenge'),null);assert.equal(launch(d,s,'blind'),null);
  const before=inspect(d);
  budgetHook(event,c);say(c,d,s,first[1]);assert.deepEqual(inspect(d),before);
  say(c,d,s,text);const second=options1842(d,s,c);
  assert.notDeepEqual(first,second);
  say(c,d,s,second[1]);
  assert.equal(status(d).previous,b);assert.equal(launch(d,s,'challenge'),null);
  assert.equal(status(d).total,5);assert.equal(rows(d,'assignments').length,3);
  assert.equal(rows(d,'work_answers').length,3);
 });
 test(c+' open A continuation does not reopen a role',()=>{
  const d=root(),s=sid(c);spent(d,c,s);
  const a=inspect(d);
  say(c,d,s,'Сверь ещё одно изменение');const pick=options1842(d,s,c);
  say(c,d,s,pick[0]);say(c,d,s,pick[1]);
  assert.ok(blocked(launch(d,s,'challenge')));assert.deepEqual(inspect(d),a);
 });
}
test('missing or altered digest never authorizes a pre-upgrade request',()=>{
 for(const fault of ['missing','payload','approved']){
  const d=root(),s=sid('codex');spent(d,'codex',s);
  const t=approvalOption(reasonOf(budgetHook(payloadRequest(d,s,paramsA),'codex')));
  const proof=payloadEvidence(d);
  if(fault==='approved')say('codex',d,s,t);
  db(q=>q.prepare(fault==='missing'?'DELETE FROM extra_payloads WHERE nonce=?':
    'UPDATE extra_payloads SET '+fault+"='stale' WHERE nonce=?").run(proof.nonce));
  say('codex',d,s,t);
  assert.ok(blocked(budgetHook(payloadRequest(d,s,paramsA),'codex')));
  invariant(d,2);
 }
});
test('failure writing the dispatch rolls back payload consumption',()=>{
 const d=root(),s=sid('claude');spent(d,'claude',s);
 const call=()=>budgetHook(payloadRequest(d,s,paramsA),'claude');
 say('claude',d,s,approvalOption(reasonOf(call())));
 db(q=>q.exec("CREATE TRIGGER stop_extra BEFORE INSERT ON dispatch_ledger BEGIN SELECT RAISE(ABORT,'before dispatch');END"));
 try{assert.ok(blocked(call()));assert.equal(payloadEvidence(d).spent,null);invariant(d,2)}
 finally{db(q=>q.exec('DROP TRIGGER stop_extra'))}
 assert.equal(call(),null);invariant(d,3);
});


// A heading identifies text, not an authorization. All decisions use the
// actual pending-choice protocol with disposable ledgers and no dispatcher.
for(const c of ['codex','claude','opencode']){
 test(c+' metadata alone cannot bootstrap a paid assignment',()=>{
  const d=root(),s=sid(c);
  say(c,d,s,firstTask);
  assert.equal(status(d).package,null);
  assert.equal(rows(d,'pending_work')[0].asked,null);
  const choices=options1842(d,s,c);
  assert.equal(status(d).total,0);
  say(c,d,s,choices[1]);
  const a=rows(d,'assignments')[0];
  assert.equal(a.object,'к-100');assert.equal(a.source,'choice');
  assert.notEqual(a.proposal,a.confirmation);
  assert.equal(launch(d,s,'challenge'),null);
 });
 for(const end of ['accept','merge','open'])test(c+' metadata cannot renew spend after '+end,async()=>{
  const d=root(),s=sid(c);
  say(c,d,s,firstTask);
  chooseNew(d,s,c);
  assert.equal(launch(d,s,'challenge'),null);
  assert.equal(launch(d,s,'blind'),null);
  const a=status(d).package;
  if(end==='accept')say(c,d,s,'К-100 принимаю');
  if(end==='merge'){
   const {expectMerge}=await load(hookPath);
   const item=pre(d,s,'challenge',{tool_name:'exec_command',tool_input:{cmd:'git merge --ff-only '+git('rev-parse','HEAD')}});
   expectMerge(item,lineId(d));
   budgetHook({...item,hook_event_name:'PostToolUse',tool_response:{exit_code:0}},c);
  }
  assert.equal(status(d).closed,end!=='open');
  const saved=inspect(d);
  for(const heading of ['V2.','v00045:','Итог7 —','R-104.','Doc8:','K101.','К-101.']){
   const e=envelope(c,d,s,heading+' Исправь одну опечатку в том же отчёте. Это продолжение предыдущего поручения.');
   budgetHook(e,c);
   assert.deepEqual(inspect(d),saved,heading);
   assert.equal(budgetHook({...pre(d,s,'challenge'),tool_name:'Read'},c),null);
   assert.equal(budgetHook({...pre(d,s,'challenge'),tool_name:'exec_command',tool_input:{cmd:'git status'}},c),null);
   assert.equal(rows(d,'pending_work')[0].asked,null);
   const pair=options1842(d,s,c);
   budgetHook(e,c);
   say(c,d,s,pair[0]);say(c,d,s,pair[1]);
   assert.deepEqual(inspect(d),saved);
   assert.ok(blocked(launch(d,s,'challenge')));
   assert.equal(status(d).total,2);
  }
  const b=envelope(c,d,s,'K101. Подготовь независимое расписание.');
  budgetHook(b,c);const [same,yes]=options1842(d,s,c);
  say(c,d,sid(c),yes);assert.deepEqual(inspect(d),saved);
  const approval=envelope(c,d,s,yes);
  budgetHook(approval,c);
  const id=status(d).package;
  assert.notEqual(id,a);assert.equal(status(d).previous,a);
  assert.equal(status(d).total,2);
  assert.equal(rows(d,'assignments').at(-1).object,'k-101');
  assert.equal(rows(d,'assignments').at(-1).source,'choice');
  assert.equal(launch(d,s,'challenge'),null);
  const paid=inspect(d);
  budgetHook(b,c);budgetHook(approval,c);say(c,d,s,yes);say(c,d,s,same);
  assert.deepEqual(inspect(d),paid);
  assert.equal(status(d).total,3);
  assert.ok(blocked(launch(d,s,'challenge')));
  say(c,d,s,'К-100. Вернись к первому отчёту');
  assert.ok(blocked(launch(d,s,'blind')));
  assert.deepEqual(inspect(d),paid);
  say(c,d,s,'K101. Дополни календарь.');
  assert.equal(launch(d,s,'blind'),null);
  assert.equal(status(d).package,id);
 });
 test(c+' combined acceptance keeps successor unconfirmed until spend',()=>{
  const d=root(),s=sid(c);
  say(c,d,s,firstTask);chooseNew(d,s,c);
  assert.equal(launch(d,s,'challenge'),null);
  const a=status(d).package;
  say(c,d,s,'К-100 принимаю. V2. Исправь текст.');
  assert.equal(status(d).package,a);assert.equal(status(d).closed,true);
  assert.equal(rows(d,'pending_work')[0].asked,null);
  const pair=options1842(d,s,c);
  say(c,d,s,pair[0]);assert.equal(status(d).package,a);
  assert.ok(blocked(launch(d,s,'challenge')));assert.equal(status(d).total,1);
 });
}
