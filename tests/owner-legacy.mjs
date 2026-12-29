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
 assert.equal(launch(d,src,second?'blind':'challenge'),null);
 if(second)assert.equal(launch(d,src,'challenge'),null);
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
   say(c,d,dst,'Подготовь договор');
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
   say(c,d,src,'Разрешаю одну дополнительную ревизию '+before.pkg.id+' blind');
   assert.equal(launch(d,src,'blind'),null);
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
