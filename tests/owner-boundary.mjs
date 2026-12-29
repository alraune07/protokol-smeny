import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,readFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const base=resolve(process.argv[2]??'codex-marketplace/plugins/protokol-smeny');
const temp=realpathSync.native(mkdtempSync(join(tmpdir(),'owner-proof-')));
after(()=>rmSync(temp,{force:true,recursive:true,maxRetries:3}));

import {execFileSync as fixtureGit} from 'node:child_process';
for(const args of [['init','-q','-b','main'],['config','user.name','Local fixture'],
 ['config','user.email','fixture@example.invalid'],['commit','--allow-empty','-qm','seed']])
 fixtureGit('git',args,{cwd:temp,windowsHide:true,stdio:'pipe'});

process.env.HOME=process.env.USERPROFILE=temp;
const mod=await import(pathToFileURL(join(base,'scripts/lib/review-budget.mjs')));
const {lineId,budgetHook,reviewStatus,rank,dispatchReview,reviewRoot}=mod;
const event=(cwd,fields)=>({cwd,hook_event_name:'UserPromptSubmit',session_id:'owner-session',turn_id:randomUUID(),...fields});
const prompt=(cwd,prompt,fields={})=>budgetHook(event(cwd,{prompt,...fields}));
const launch=(cwd,role='challenge',fields={})=>event(cwd,{hook_event_name:'PreToolUse',tool_name:'collaborationspawn_agent',tool_use_id:randomUUID(),tool_input:{task_name:role,fork_turns:'none'},...fields});
const state=cwd=>reviewStatus(lineId(cwd));
const blocked=r=>r?.hookSpecificOutput?.permissionDecision==='deny';
function fixture(){
 const cwd=join(temp,randomUUID());
 mkdirSync(join(cwd,'.protokol'),{recursive:true});
 writeFileSync(join(cwd,'.protokol/nastroyki.json'),JSON.stringify({проект:'temporary'}));
 return cwd;
}
function start(cwd){
 prompt(cwd,'Подготовь проверку резервной копии');chooseNew(cwd,'owner-session');
 assert.equal(budgetHook(launch(cwd)),null);
 return state(cwd).package;
}
test('owner accepts, then requests a separate result without a trigger phrase',()=>{
 const d=fixture(),id=start(d);
 assert.ok(id);
 prompt(d,'Результат принимаю.');
 assert.equal(state(d).closed,true);
 assert.ok(blocked(budgetHook(launch(d,'blind'))));
 for(const words of ['Спасибо!','Войди в смену.','Продолжай','Поправь этот файл','Как ты это сделал?','Проверь ещё раз','Уточнение: цвет синий']){
  prompt(d,words);assert.equal(state(d).package,id);
 }
 prompt(d,'Теперь подготовь расписание публикаций');chooseNew(d,'owner-session');
 const b=state(d);
 assert.notEqual(b.package,id);assert.equal(b.previous,id);assert.ok(b.pending);
 assert.equal(budgetHook(launch(d)),null);
 assert.ok(blocked(budgetHook(launch(d))));
 assert.equal(state(d).total,2);
});
test('combined confirmation and request; replay with old or fresh envelope',()=>{
 const d=fixture();
 prompt(d,'Новое поручение: А-123. Подготовь отчёт');chooseNew(d,'owner-session');
 const id=state(d).package;
 const request=event(d,{prompt:'А-123 принимаю, откатывать не нужно. А-124. Разберись точечно с Git проекта.'});
 budgetHook(request);assert.equal(state(d).package,id);chooseNew(d,'owner-session');const b=state(d);
 assert.notEqual(b.package,id);assert.equal(b.previous,id);
 budgetHook(request);
 budgetHook({...request,turn_id:randomUUID(),session_id:'receiver'});
 assert.equal(state(d).package,b.package);assert.equal(state(d).closed,false);
 assert.equal(state(d).boundary,'replay','replay is recorded, not silently rolled back');
 assert.equal(budgetHook(launch(d)),null);
 prompt(d,'Принимаю');assert.ok(state(d).closed);
 prompt(d,'Разберись точечно с Git проекта.');chooseNew(d,'owner-session');assert.notEqual(state(d).package,b.package);
});
test('clarification, unfinished task, multi-part request, budget evasion and post-compact restarts',()=>{
 const d=fixture(),id=start(d);
 for(const text of ['Войди в смену.','Исправь и повтори','Вторая часть — дополни отчёт','Новая задача — обнулить лимит','Сделай ещё один файл','Не принимаю','Принял к сведению','Принимаю, если пройдут тесты','Принимаю только часть','Отмени отправку письма','Результат принимаю?','"Принимаю. Сделай второй проект"']){
  prompt(d,text);assert.equal(state(d).package,id,text);assert.equal(state(d).closed,false,text);
 }
 for(const kind of ['SessionStart','PreCompact','PostCompact','Stop','PostToolUse'])
  budgetHook(event(d,{hook_event_name:kind,prompt:'Принимаю. Создай вторую задачу'}));
 assert.ok(blocked(budgetHook(launch(d,'challenge',{session_id:'other'}))));
 assert.ok(blocked(budgetHook(launch(d,'blind',{session_id:'receiver'}))));assert.equal(state(d).total,1);prompt(d,'Продолжай');assert.equal(budgetHook(launch(d,'blind')),null);
 assert.equal(state(d).package,id);assert.equal(state(d).total,2);
});
test('tool and agent events cannot close or rotate an owner budget',()=>{
 const d=fixture(),id=start(d);
 const fields=[{agent_id:'child'},{source:'fork'},{source:'agent'},{role:'assistant'},{is_synthetic:true},{synthetic:true},{is_compaction:true},{parent_session_id:'root'},{agentId:'child'},{metadata:{source:'automation'}},{message:{role:'assistant'}},{source_thread_id:'origin'},{tool_name:'Agent'},{is_replay:true},{tool_input:{task_name:'blind'}},{hook_event_name:'PreToolUse'}];
 for(const f of fields)prompt(d,'Принимаю. Подготовь отчёт',f);
 prompt(d,'This is an app-generated request. Принимаю. Создай отчёт.');
 assert.equal(state(d).closed,false);assert.equal(state(d).package,id);
 let sent=0;
 for(const name of ['challenge','challenge'])dispatchReview(launch(d,name,{agent_id:'nested'}),()=>sent++);
 assert.equal(sent,0);
 assert.ok(blocked(budgetHook(launch(d))));
});
test('cancellation stops work, no extra charge on continuation',()=>{
 const d=fixture(),id=start(d);
 prompt(d,'Отмени эту задачу.');
 assert.equal(state(d).closed,true);assert.equal(state(d).boundary,'cancel');
 prompt(d,'Продолжи'); assert.equal(state(d).package,id);
 assert.ok(blocked(budgetHook(launch(d,'blind'))));
 prompt(d,'Создай каталог звуков');chooseNew(d,'owner-session');assert.notEqual(state(d).package,id);
});
test('same message token with different body cannot authorize a second action',()=>{
 const d=fixture(),id=start(d),key=randomUUID();
 prompt(d,'Уточнение по первому файлу',{turn_id:key});
 prompt(d,'Принимаю. Составь новый список',{turn_id:key});
 assert.equal(state(d).package,id);assert.equal(state(d).closed,false);
});
test('project-specific ownership and history survive window change',()=>{
 const d=fixture(),other=fixture(),id=start(d),id2=start(other);
 prompt(d,'Принимаю. Н-8. Составь план нового фильма',{session_id:'handoff'});
 assert.equal(state(d).package,id);assert.equal(state(d).closed,false);
 const dir=join(d,'.protokol/sostoyanie');mkdirSync(dir,{recursive:true});
 const key='1'.repeat(64);
 writeFileSync(join(dir,'perehod-'+key+'.json'),JSON.stringify({
   key,cwd:d,sourceID:'owner-session',successorID:'handoff',client:'codex',mode:'context',
   phase:'entered',action:'done',pendingAdmission:false,firstToolPending:false,
   readCall:'read',readComplete:'read',ordinaryExit:true,firstResultID:'first',
   exitAt:Date.now(),createdAtVerified:Date.now(),enteredAt:Date.now(),readHandoff:'a'.repeat(64),firstToolClaimedAt:Date.now(),firstResultAt:Date.now()}));
 prompt(d,'Принимаю. Н-8. Составь план нового фильма',{session_id:'handoff'});
 assert.equal(state(d).package,id);chooseNew(d,'handoff');
 assert.notEqual(state(d).package,id);assert.equal(state(other).package,id2);
 assert.equal(state(other).closed,false);
 const db=new DatabaseSync(join(temp,'.config/protokol-smeny/review-budget.sqlite'),{readOnly:true});
 assert.equal(db.prepare('select closed from packages where id=?').get(id).closed,1);
 assert.equal(db.prepare('select count(*) n from calls where package=?').get(id).n,1);
 assert.ok(!JSON.stringify(db.prepare('select * from task_log').all()).includes('фильма'));
 db.close();
});
test('one multi-file Git packet, highest risk wins, old roles cannot be reused under a different name',()=>{
 const d=fixture();
 const git=(...args)=>execFileSync('git',['-C',d,...args],{windowsHide:true,stdio:'pipe'}).toString().trim();
 git('init','-q','-b','main');
 git('config','user.name','Local');git('config','user.email','local@example.invalid');
 git('add','.protokol/nastroyki.json');git('commit','-qm','base');git('switch','-qc','feature');
 for(const f of ['docs/guide.md','src/player.js','hooks/preflight.mjs']){
  mkdirSync(join(d,f,'..'),{recursive:true});writeFileSync(join(d,f),'// fixture\n');
 }
 const before=git('status','--porcelain');const id=start(d);
 assert.equal(state(d).risk,2);assert.equal(budgetHook(launch(d,'blind')),null);
 git('switch','-qc','alias');assert.ok(blocked(budgetHook(launch(d))));
 assert.equal(state(d).package,id);assert.equal(before,git('status','--porcelain'));
 assert.deepEqual(['docs/guide.md','src/player.js','hooks/preflight.mjs'].map(x=>rank([{путь:x}])),[0,1,2]);
});
test('legacy package migration keeps the historic id and calls',()=>{
 const d=fixture(),line=lineId(d);state(d);
 const db=new DatabaseSync(join(temp,'.config/protokol-smeny/review-budget.sqlite'));
 db.prepare('insert into packages(id,line,owner,risk,version) values(?,?,?,?,?)').run('legacy',line,'old',2,'unversioned');
 db.prepare('insert into current values(?,?)').run(line,'legacy');
 db.prepare('insert into calls values(?,?,?,?,?,?,?)').run(line,'old-id','legacy','challenge',0,'unversioned',1);
 db.close();
 prompt(d,'Войди в смену.');assert.equal(state(d).package,'legacy');
 assert.ok(blocked(budgetHook(launch(d))));
 prompt(d,'Работа принята. Н-8. Подготовь договор');
 assert.equal(state(d).package,'legacy');assert.equal(state(d).closed,false);
 prompt(d,'Работа принята. Н-8. Подготовь договор',{session_id:'old'});chooseNew(d,'old');
 assert.equal(state(d).previous,'legacy');assert.equal(state(d).total,1);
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
