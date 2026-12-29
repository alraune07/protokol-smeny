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

import {execFileSync as fixtureGit} from 'node:child_process';
for(const args of [['init','-q','-b','main'],['config','user.name','Local fixture'],
 ['config','user.email','fixture@example.invalid'],['commit','--allow-empty','-qm','seed']])
 fixtureGit('git',args,{cwd:temp,windowsHide:true,stdio:'pipe'});

process.env.HOME=process.env.USERPROFILE=home;
assert.equal(homedir(),home);
for(const k of ['PROTOKOL_DISPATCH_PARENT','CODEX_THREAD_ID','CLAUDE_PROJECT_DIR','CLAUDE_SESSION_ID','CODEX_HOME','PLUGIN_DATA'])delete process.env[k];
const codex=join(repo,'codex-marketplace/plugins/protokol-smeny');
const load=p=>import(pathToFileURL(p));
const {budgetHook,lineId,reviewStatus}=await load(join(core,'scripts/lib/review-budget.mjs'));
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
function submit(c,d,s,text,id){
 const e=envelope(c,d,s,text,id);
 if(c==='opencode')return budgetHook(e,'opencode');
 const bin=c==='codex'?join(codex,'hooks/hook-codex.mjs'):join(core,'scripts/hook.mjs');
 assert.ok(existsSync(bin),bin);
 const result=spawnSync(process.execPath,['--no-warnings',bin,...(c==='claude'?['UserPromptSubmit']:[])],{input:JSON.stringify(e),cwd:d,encoding:'utf8',timeout:20000,windowsHide:true,env:{...process.env,PLUGIN_DATA:join(home,'plugin-data'),CLAUDE_PROJECT_DIR:d}});
 assert.equal(result.status,0,result.stderr?.slice(-540));
 return result.stdout;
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
function peek(d){
 const db=new DatabaseSync(dbfile,{readOnly:true});try{return db.prepare('select event,session,generation,outcome from owner_receipts where line=? order by rowid').all(lineId(d))}finally{db.close()}
}
for(const client of ['codex','claude','opencode']){
 test(client+' identity permits conscious repeat and suppresses replay',()=>{
  const d=root(),s=sid(client),word='Подготовь отчёт',first=randomUUID();
  submit(client,d,s,word,first);chooseNew(d,s,client);const a=status(d);assert.ok(a.package);
  submit(client,d,s,'Принимаю');assert.ok(status(d).closed);
  submit(client,d,s,word,first);assert.equal(status(d).package,a.package);
  submit(client,d,s,word);chooseNew(d,s,client);assert.equal(status(d).previous,a.package);assert.equal(status(d).closed,false);
 });
}
for(const c of ['codex','opencode']){
 test(c+' ordinary proof from native store and first result',async()=>{
  const d=root(),a=sid(c),b=sid(c);
  submit(c,d,a,'А-1. Подготовь отчёт');chooseNew(d,a,c);const id=status(d).package;assert.ok(id);
  await receipt(c,d,a,b);submit(c,d,b,'Результат принимаю');
  assert.equal(status(d).package,id);assert.equal(status(d).closed,true);
 });
 test(c+' genuine repeated bare acceptance after proven handoff',async()=>{
  const d=root(),a=sid(c),b=sid(c);
  submit(c,d,a,'А-1. Подготовь отчёт');chooseNew(d,a,c);const first=randomUUID();submit(c,d,a,'Принимаю',first);
  submit(c,d,a,'А-3. Составь договор');chooseNew(d,a,c);const id=status(d).package;
  await receipt(c,d,a,b);
  submit(c,d,b,'Принимаю',first);assert.equal(status(d).closed,false);
  submit(c,d,b,'Принимаю');assert.equal(status(d).closed,true);assert.equal(status(d).package,id);
 });
}
test('real OpenCode setup: session.prompt reaches research with the same prompt_id even without shell hooks',async()=>{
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
  const askNew=()=>{
   const r=budgetHook({cwd:d,session_id:id,tool_name:'Agent',tool_input:{name:'challenge'},
    hook_event_name:'PreToolUse',tool_use_id:randomUUID()},'opencode');
   return r.hookSpecificOutput.permissionDecisionReason.match(/2-[0-9a-f]{16}/u)[0];
  };
  const post=prompt=>bindings['session.prompt']({sessionID:id,prompt});
  await post('А-1. Подготовь отчёт');await post(askNew());const old=status(d).package;assert.ok(old);
  await post('Принимаю');assert.ok(status(d).closed);
  await post('А-2. Подготовь отчёт');await post(askNew());assert.equal(status(d).previous,old);
  const rows=peek(d);assert.equal(rows.length,5);assert.ok(rows.every(x=>x.event.startsWith('prompt_')));
  assert.equal(new Set(rows.map(x=>x.event)).size,5);
  assert.equal(rows.at(-1).event,memory.get('ход')?.[id]?.id);
  await post('Принимаю');
  assert.equal(status(d).boundary,'ambiguous');
  const context={sessionID:id,messages:[],system:[]};await bindings['session.context'](context);
  assert.ok(context.system.some(t=>t.text.includes('Уточни только границу поручения')));
  await post('Принимаю текущий результат');assert.equal(status(d).closed,true);
  await post('А-3. Составь договор');await post(askNew());const generation=status(d).package;
  const receiver=sid('opencode');await receipt('opencode',d,id,receiver);
  await bindings['session.prompt']({sessionID:receiver,prompt:'Принимаю'});
  assert.equal(status(d).package,generation);assert.equal(status(d).closed,true);
 }finally{if(typeof teardown==='function')await teardown()}
});

for(const client of ['claude','codex','opencode']){
 test(client+' repeated bare action requests clarification; direct natural answer resolves only that package',()=>{
  const d=root(),s=sid(client);
  submit(client,d,s,'А-1. Подготовь отчёт');chooseNew(d,s,client);submit(client,d,s,'Принимаю');
  submit(client,d,s,'А-2. Подготовь договор');chooseNew(d,s,client);const id=status(d).package;
  const output=submit(client,d,s,'Принимаю');
  assert.equal(status(d).closed,false);assert.equal(status(d).boundary,'ambiguous');
  if(client!=='opencode')assert.match(output,/Уточни только границу поручения/);
  submit(client,d,s,'Я принимаю текущую работу');
  assert.equal(status(d).package,id);assert.equal(status(d).closed,true);assert.equal(status(d).total,0);
 });
}
for(const client of ['codex','opencode']){
 test(client+' refuses incomplete, foreign and stale proofs',async()=>{
  for(const key of ['read','time','foreign','future','pending','missing','before','origin','generation','mixed']){
   const d=root(),a=sid(client),b=sid(client);
   budgetHook(envelope(client,d,a,'А-1. Подготовь отчёт'),client);chooseNew(d,a,client);
   const id=status(d).package;
   const t=await receipt(client,d,a,b);
   if(key==='read')delete t.readHandoff;
   if(key==='time')t.firstResultAt=t.firstToolClaimedAt-1;
   if(key==='future')t.firstResultAt=Date.now()+60000;
   if(key==='foreign')t.client=client==='opencode'?'codex':'opencode';
   if(key==='pending')t.pendingAdmission=true;
   if(key==='missing')delete t[client==='opencode'?'ordinaryReadAt':'firstResultID'];
   if(key==='before')t.exitAt=1;
   if(key==='origin')t.sourceID=sid(client);
   if(key==='generation')t.readHandoff='unknown';
   if(key==='mixed'){
    if(client==='opencode'){t.readCall=t.readComplete='artificial';delete t.ordinaryReadAt}
    else{t.ordinaryReadAt=t.enteredAt;delete t.readComplete}
   }
   writeFileSync(join(d,'.protokol/sostoyanie','perehod-'+t.key+'.json'),JSON.stringify(t));
   budgetHook(envelope(client,d,b,'Принимаю. Составь новый договор'),client);
   assert.equal(status(d).package,id,key);assert.equal(status(d).closed,false,key);
  }
 });
}
test('injected fields cannot substitute for origin, native identity or current confirmation',()=>{
 for(const client of ['codex','claude','opencode']){
  const d=root(),s=sid(client);
  const post=txt=>budgetHook(envelope(client,d,s,txt),client);
  post('А-1. Подготовь отчёт');chooseNew(d,s,client);post('Принимаю');post('А-3. Составь договор');chooseNew(d,s,client);
  const id=status(d).package;
  const forged={...envelope(client,d,s,'Принимаю'),target_package_id:id,task_generation:id};
  budgetHook(forged,client);assert.equal(status(d).closed,false);
  post('Расскажи о работе');post('Принимаю текущий результат');
  assert.equal(status(d).closed,false);
  const incomplete=envelope(client,d,s,'Принимаю');
  delete incomplete[client==='codex'?'turn_id':'prompt_id'];
  budgetHook({...incomplete,message_id:randomUUID(),target_package_id:id},client);
  assert.equal(status(d).closed,false);
  post('Принимаю');
  budgetHook(envelope(client,d,sid(client),'Текущую работу принимаю'),client);
  assert.equal(status(d).closed,false);
  post('Принимаю');post('Я принимаю текущую задачу');
  assert.equal(status(d).closed,true);assert.equal(status(d).package,id);
 }
});
test('receipts from another client never give a budget or a new identity',async()=>{
 const d=root(),a=sid('codex'),b=sid('codex');
 budgetHook(envelope('codex',d,a,'А-4. Собери отчёт'),'codex');chooseNew(d,a,'codex');
 const id=status(d).package;
 await receipt('codex',d,a,b);
 for(const cl of ['claude','opencode']){
  budgetHook(envelope(cl,d,b,'Принимаю. Подготовь отчёт'),cl);
  assert.equal(status(d).package,id);assert.equal(status(d).closed,false);
 }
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
