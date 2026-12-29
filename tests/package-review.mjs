import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,realpathSync,rmSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir,homedir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const temp=realpathSync.native(mkdtempSync(join(tmpdir(),'package-review-')));
process.env.USERPROFILE=process.env.HOME=temp;
assert.equal(homedir(),temp);
const base=resolve(process.argv[2]??'claude-marketplace/plugins/protokol-smeny');
const load=name=>import(pathToFileURL(join(base,'scripts/lib',name+'.mjs')));
const {budgetHook,reviewRoot,lineId,reviewStatus,rank,expectMerge}=await load('review-budget');
const {открытьПакет,записатьИтог,закрытьПакет}=await load('paket');
const {reports}=await load('review-pair');
const git=(cwd,...args)=>execFileSync('git',args,{cwd,windowsHide:true,stdio:'pipe'}).toString().trim();
const projects=['coordinator','sales','station','montage','redaktum','sonentis','future'];
const roots=projects.map(p=>join(temp,p));
const config=join(temp,'.config/protokol-smeny');
mkdirSync(config,{recursive:true});
writeFileSync(join(config,'perehod.json'),JSON.stringify({roots:roots.slice(0,6)}));
function setup(i){
 const cwd=roots[i];
 mkdirSync(join(cwd,'.protokol'),{recursive:true});
 writeFileSync(join(cwd,'.protokol/nastroyki.json'),JSON.stringify({проект:projects[i],код:['src']}));
 git(cwd,'init','-q','-b','main');
 git(cwd,'config','user.name','Local fixture');
 git(cwd,'config','user.email','fixture@example.invalid');
 git(cwd,'commit','--allow-empty','-qm','base');
 git(cwd,'switch','-qc','release');
 mkdirSync(join(cwd,'hooks'));
 writeFileSync(join(cwd,'hooks/check.mjs'),'export default true;\n');
 git(cwd,'add','hooks/check.mjs');git(cwd,'commit','-qm','change');
 assert.equal(reviewRoot(cwd),cwd);
 return cwd;
}
const denied=r=>r?.hookSpecificOutput?.permissionDecision==='deny';
const launch=(cwd,role,message,id=randomUUID())=>({
 cwd,session_id:'fixture-owner',hook_event_name:'PreToolUse',tool_name:'spawn_agent',tool_use_id:id,
 tool_input:{task_name:role,message,fork_turns:'none'}
});
const note=(cwd,prompt)=>({cwd,session_id:'fixture-owner',turn_id:randomUUID(),hook_event_name:'UserPromptSubmit',prompt});
for(const [i,name] of projects.entries()){
 test('line '+name+' package and historic ledger',()=>{
  const d=setup(i),line=lineId(d);
  reviewStatus(line);
  const db=new DatabaseSync(join(config,'review-budget.sqlite'));
  const old=randomUUID();
  db.prepare("INSERT INTO packages(id,line,owner,risk,version,closed) VALUES(?,?,?,2,'past',1)").run(old,line,'older-window');
  db.prepare('INSERT INTO current VALUES(?,?)').run(line,old);
  for(const role of ['challenge','blind'])
   db.prepare("INSERT INTO calls VALUES(?,?,?,?,0,'past',1)").run(line,randomUUID(),old,role);
  db.close();
  assert.equal(reviewStatus(line).total,2);
  for(const client of ['codex','claude','opencode']){
   assert.ok(открытьПакет(d,'release','fixture '+client).ок);
   const from=reviewStatus(line).reviews.length;
   const call=launch(d,'challenge','Check the complete package');
   assert.equal(budgetHook(call,client),null);
   assert.ok(denied(budgetHook(call,client)));
   for(const words of ['V2. Исправь текст','К-101. Новый заголовок','принимаю','extra+0123456789abcdef01234567']){
     assert.equal(budgetHook(note(d,words),client),null);
     assert.ok(denied(budgetHook({...call,tool_use_id:randomUUID()},client)));
   }
   assert.equal(budgetHook(launch(d,'blind','Examine only clean diff'),client),null);
   assert.ok(denied(budgetHook(launch(d,'challenge',''),client)));
   assert.equal(budgetHook(launch(d,'challenge','Specific risk of concurrent edits in correction'),client),null);
   assert.ok(denied(budgetHook({...launch(d,'blind','Another scope of work'),session_id:'wrong-window'},client)));
   assert.ok(denied(budgetHook({...launch(d,'blind','Another scope of work'),agent_id:'nested'},client)));
   assert.ok(denied(budgetHook({...launch(d,'blind','Another scope of work'),target_line:'other'},client)));
   assert.equal(budgetHook({...call,hook_event_name:'PostToolUse',tool_response:{agent_id:'checked-agent'}},client),null);
   const state=reviewStatus(line);
   assert.equal(state.reviews.length,from+3);
   assert.equal(state.reviews[from].phase,'sent');
   assert.equal(state.total,2);assert.equal(state.package,old);
   const merge={cwd:d,session_id:'fixture-owner',tool_name:'Bash',tool_use_id:randomUUID(),
     hook_event_name:'PostToolUse',tool_input:{cmd:'git merge --ff-only '+git(d,'rev-parse','HEAD')}};
   expectMerge(merge,line);
   budgetHook({...merge,tool_response:{exit_code:1}},client);
   assert.equal(budgetHook(launch(d,'challenge','Specific risk of updated metadata after failed merge'),client),null);
   const next={...merge,tool_use_id:randomUUID()};
   expectMerge(next,line);
   budgetHook({...next,tool_response:{exit_code:0}},client);
   assert.ok(denied(budgetHook(launch(d,'challenge','Duplicate after confirmed merge'),client)));
   assert.ok(записатьИтог(d,'release',1,2,'test').ок);
   assert.ok(denied(budgetHook(launch(d,'challenge','Repeat after the final result'),client)));
   assert.ok(закрытьПакет(d,'release').ок);
   assert.ok(denied(budgetHook(launch(d,'challenge','A novel risk after closure'),client)));
  }
  assert.throws(()=>reports(git(d,'rev-parse','HEAD'),'fixture-owner',join(temp,'missing'),d));
 });
}
test('risk classes retained',()=>{
 assert.deepEqual(['docs/file.md','src/view.ts','hooks/pre.mjs'].map(путь=>rank([{путь}])),[0,1,2]);
});
test('duplicate, independent roles and attributed correction',()=>{
 const d=join(temp,'operation');
 mkdirSync(join(d,'.protokol'),{recursive:true});
 writeFileSync(join(d,'.protokol/nastroyki.json'),'{"проект":"fixture"}');
 const call=launch(d,'challenge','Check the complete package');
 assert.equal(budgetHook(call,'codex'),null);
 assert.ok(denied(budgetHook({...call,tool_input:{...call.tool_input,message:'Risk of different operation under the same ID'}},'codex')));
 assert.ok(denied(budgetHook({...call,tool_use_id:randomUUID()},'codex')));
 assert.equal(budgetHook(launch(d,'blind','Assess clean diff only'),'codex'),null);
 assert.ok(denied(budgetHook(launch(d,'challenge',''),'codex')));
 assert.equal(budgetHook(launch(d,'challenge','Risk of stale state after cancellation'),'codex'),null);
 assert.ok(denied(budgetHook({...launch(d,'challenge','A wrong generation risk'),target_line:'other'},'codex')));
 assert.ok(denied(budgetHook({...launch(d,'blind','Risk from retry after cancellation'),cancelled:true},'codex')));
 const first=reviewStatus(lineId(d)).reviews;
 assert.equal(first.length,3);
 assert.ok(denied(budgetHook(launch(d,'challenge2','Risk of stale state after cancellation'),'codex')));
 const success={...call,hook_event_name:'PostToolUse',tool_response:{agent_id:'agent1'}};
 for(const fields of [{canceled:true},{tool_input:{...call.tool_input,message:'Risk of different operation under the same ID'}},
    ...['canceled','interrupted','is_error','isError','aborted','running'].map(key=>({tool_response:{agent_id:'agent1',[key]:true}}))]){
   budgetHook({...success,...fields},'codex');
   assert.equal(reviewStatus(lineId(d)).reviews[0].phase,'unknown');
 }
 budgetHook(success,'codex');
 assert.equal(reviewStatus(lineId(d)).reviews[0].phase,'sent');
});
test('merge belongs to its branch even when another was reviewed later',()=>{
 const d=join(temp,'cross');
 mkdirSync(join(d,'.protokol'),{recursive:true});
 writeFileSync(join(d,'.protokol/nastroyki.json'),'{"проект":"cross"}');
 git(d,'init','-q','-b','main');
 git(d,'-c','user.name=Local','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','seed');
 for(const branch of ['A','B']){
  git(d,'switch','-qc',branch);
  assert.ok(открытьПакет(d,branch,'review '+branch).ок);
  assert.equal(budgetHook(launch(d,'challenge','Check the complete package'),'codex'),null);
 }
 git(d,'switch','-q','A');
 const merge={cwd:d,session_id:'fixture-owner',tool_name:'Bash',tool_use_id:randomUUID(),
  hook_event_name:'PostToolUse',tool_input:{cmd:'git merge --ff-only '+git(d,'rev-parse','HEAD')}};
 expectMerge(merge,lineId(d));
 budgetHook({...merge,tool_response:{exit_code:0}},'codex');
 assert.ok(denied(budgetHook(launch(d,'blind','Assess clean diff only'),'codex')));
 git(d,'switch','-q','B');
 assert.equal(budgetHook(launch(d,'blind','Assess clean diff only'),'codex'),null);
});
test.after(()=>rmSync(temp,{recursive:true,force:true,maxRetries:3}));
