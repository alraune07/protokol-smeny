import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,writeFileSync,mkdirSync,rmSync,utimesSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {tmpdir,homedir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const base=new URL('../codex-marketplace/plugins/protokol-smeny/scripts/lib/',import.meta.url);
const load=name=>import(new URL(name+'.mjs',base));
const hash=x=>createHash('sha256').update(x).digest('hex');
test('retired before first role keeps the same owner without repeating the first role',async t=>{
 const temp=realpathSync.native(mkdtempSync(join(tmpdir(),'retired-review-')));
 t.after(()=>rmSync(temp,{recursive:true,force:true}));
 process.env.USERPROFILE=process.env.HOME=temp;
 assert.equal(homedir(),temp);
 const {budgetHook,reviewStatus,lineId}=await load('review-budget');
 const root=join(temp,'work'),dir=join(root,'.protokol/sostoyanie');
 mkdirSync(dir,{recursive:true});
 writeFileSync(join(root,'.protokol/nastroyki.json'),JSON.stringify({проект:'sample',код:['src']}));
 const git=(...args)=>execFileSync('git',['-c','user.name=fixture','-c','user.email=fixture@example.invalid',...args],{cwd:root,windowsHide:true,stdio:'pipe'});
 git('init','-q','-b','main');
 git('commit','--allow-empty','-qm','base');git('switch','-qc','release');
 mkdirSync(join(root,'hooks'));writeFileSync(join(root,'hooks/entry.mjs'),'export default true;\n');
 git('add','--','hooks/entry.mjs');git('commit','-qm','change');
 const owner=randomUUID(),key=hash('retired'),now=Date.now()-120000;
 const ticket={sourceID:owner,key,cwd:root,epoch:String(now-1000),exitAt:now,action:'cancelled',phase:'not-created',
  mode:'context',client:'codex',reason:'unused-request-before-compact',prompt:'Войди в смену.',agent:'codex',
  projectID:randomUUID(),model:{id:'fixture',providerID:'fixture'},effort:'high',permissionsFingerprint:hash('scope'),
  knowledgeTransfer:hash('handoff'),sourceTranscript:join(temp,'rollout-'+owner+'.jsonl'),fresh:true,archive:false};
 const file=k=>join(dir,'perehod-'+k+'.json');
 const put=(k,x,when=now+1000)=>{writeFileSync(file(k),JSON.stringify(x));utimesSync(file(k),when/1000,when/1000)};
 const other=hash('withdrawn');
 put(other,{...ticket,key:other,exitAt:now+2000,cancelledAt:now+3000,reason:'owner-withdrawn-undispatched-after-compact',ownerRequestDigest:hash('owner')},now+4000);
 put(key,ticket);
 const call=(role,id=owner,client='codex')=>budgetHook({session_id:id,cwd:root,tool_use_id:randomUUID(),
  hook_event_name:'PreToolUse',tool_name:'spawn_agent',tool_input:{task_name:role,message:'Review the selected changes',fork_turns:'none'}},client);
 const held=r=>assert.equal(r?.hookSpecificOutput?.permissionDecision,'deny');
 const roles=()=>reviewStatus(lineId(root)).reviews.map(row=>row.role);
 assert.equal(call('blind'),null);
 for(const invalid of [{callID:randomUUID()},{successorID:randomUUID()},{phase:'unknown'},{reason:'unused-request-before-cancel'},
  {ordinaryExit:true},{ordinaryHandoff:hash('wrong')},{reason:'unverified'},{continuedEpoch:String(now+10)},{permissionsFingerprint:''},{client:'opencode'},{exitAt:Date.now()+60000}]){
  put(key,{...ticket,...invalid});held(call('challenge'));
 }
 put(key,ticket,Date.now()+60000);held(call('challenge'));put(key,ticket);
 for(const k of [hash('codex-desktop-create:'+key),hash(JSON.stringify(['source','codex',root,owner]))]){
  put(k,{phase:'creating',sourceID:owner,key,callID:'attempt'});held(call('challenge'));rmSync(file(k));
 }
 put(key,{...ticket,ordinaryExit:true,ordinaryHandoff:hash('ordinary'),rearmed:true});
 held(call('challenge',randomUUID()));
 assert.deepEqual(roles(),['blind']);
 assert.equal(call('challenge'),null);
 put(key,ticket);
 held(call('blind'));held(call('challenge'));
 assert.deepEqual(roles(),['blind','challenge']);
});
test('handoff instructions require local exit only after accepted entry',async()=>{
 const {инструкцияШтатнойСдачи:guide}=await load('perehod-smeny');
 const s={id:randomUUID(),client:'codex',cwd:tmpdir(),epochAt:Date.now()-2000,thresholdAt:Date.now()-100};
 const entry={id:s.id,cwd:s.cwd,accepted:true,full:true,at:Date.now()-1000};
 assert.equal(guide({...s,thresholdAt:0},entry,false),null);
 assert.equal(guide(s,{...entry,accepted:false},false),null);
 assert.match(guide(s,entry,false),/Личная точка не заменяет местную сдачу/);
 assert.match(guide(s,entry,true),/--сдаю/);
});
