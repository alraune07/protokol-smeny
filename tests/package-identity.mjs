// K-124. All sessions, roots, receipt files and the ledger are private fixtures.
import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync,writeFileSync,mkdtempSync,realpathSync,rmSync,utimesSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const host=resolve(process.argv[2]??'codex-marketplace/plugins/protokol-smeny');
const home=realpathSync.native(mkdtempSync(join(tmpdir(),'receipt-')));
process.env.USERPROFILE=process.env.HOME=home;
assert.equal(homedir(),home);
after(()=>rmSync(home,{recursive:true,force:true,maxRetries:3}));
const url=pathToFileURL(join(host,'scripts/lib/review-budget.mjs')).href;
const {budgetHook,lineId,reviewStatus}=await import(url);
const hash=x=>createHash('sha256').update(x).digest('hex');
const owner=randomUUID(),stamp=Date.now()-100000;
const put=(path,data)=>writeFileSync(path,JSON.stringify(data));
const cwd=name=>join(home,name);
const git=(root,...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],{cwd:root,windowsHide:true,stdio:'pipe'}).toString().trim();
function setup(name){
  const root=cwd(name);
  mkdirSync(join(root,'.protokol','sostoyanie'),{recursive:true});
  mkdirSync(join(root,'.claude'));
  writeFileSync(join(root,'.claude','liniya'),name);
  git(root,'init','-q','-b','main');
  git(root,'commit','-qm','base','--allow-empty');
  git(root,'switch','-qc','release');
  mkdirSync(join(root,'hooks'));
  writeFileSync(join(root,'hooks/entry.mjs'),'export default 1;\n');
  git(root,'add','hooks/entry.mjs');git(root,'commit','-qm','package');
  return root;
}
const call=(root,role,text='risk: missing receipt after restart',session=owner)=>({
  hook_event_name:'PreToolUse',session_id:session,cwd:root,tool_name:'spawn_agent',
  tool_use_id:randomUUID(),tool_input:{task_name:role,message:text,fork_turns:'none'}});
const held=block=>assert.equal(block?.hookSpecificOutput?.permissionDecision,'deny');
const admit=result=>assert.equal(result,null);
function native(root,at,open=true){
  writeFileSync(join(root,'.claude/pakety.json'),'\uFEFF'+JSON.stringify({release:{открыт:open,
    открытКогда:new Date(at).toISOString(),что:'same subject',итоги:[]}}));
}
function change(root){
  writeFileSync(join(root,'hooks/entry.mjs'),'export default 2;\n');
  git(root,'commit','-qam','correction');
}
for(const [profile,client] of [['redaktum','codex'],['sonentis','opencode'],['common','claude']]){
  test(profile+' two roles, restart, correction, new package',()=>{
    const root=setup(profile),line=lineId(root);
    const open=(at,yes=true)=>profile==='common'?put(join(root,'.protokol','sostoyanie','pakety.json'),
      {release:{открыт:yes,когда:at,что:'same subject'}}):native(root,at,yes);
    const review=(role,msg)=>budgetHook(call(root,role,msg),client);
    open(stamp);admit(review('challenge'));admit(review('blind'));
    change(root);
    const event=call(root,'challenge','  RISK — missing    receipt AFTER restart!!!  ');
    const result=execFileSync(process.execPath,['--input-type=module','-e',
      "const {budgetHook}=await import(process.argv[1]); console.log(JSON.stringify(budgetHook(JSON.parse(process.argv[2]),process.argv[3])))",
      url,JSON.stringify(event),client],{cwd:root,env:{...process.env,HOME:home,USERPROFILE:home},windowsHide:true,stdio:'pipe'});
    held(JSON.parse(result));
    held(review('blind','Please check: RISK of missing receipt after restart.'));
    held(review('challenge','risk of missing receipt after restart v2'));
    held(review('challenge','Check the complete package'));
    assert.equal(reviewStatus(line).reviews.length,2);
    admit(review('challenge','Риск удаления файла при отмене'));
    held(review('challenge','Проверь, пожалуйста, РИСК: удаления  файла при отмене!!!'));
    admit(review('challenge','Риск потери звука при экспорте'));
    assert.equal(reviewStatus(line).reviews.length,4);
    open(stamp,false);held(review('challenge','Risk of concurrent signal'));
    open(Date.now());admit(review('challenge'));admit(review('blind'));
    assert.equal(reviewStatus(line).reviews.length,6);
  });
}
test('legacy branch debits remain visible when native registry becomes available',()=>{
  const root=setup('legacy');
  admit(budgetHook(call(root,'challenge'),'codex'));
  native(root,stamp);
  change(root);
  held(budgetHook(call(root,'challenge','second whole review'),'codex'));
  admit(budgetHook(call(root,'blind'),'codex'));
  assert.equal(reviewStatus(lineId(root)).reviews.length,2);
  writeFileSync(join(root,'.claude/pakety.json'),'{');
  held(budgetHook(call(root,'challenge','risk of stale delivery'),'codex'));
});
test('retired ordinary ticket, unknown creation, reservations and returned receiver',()=>{
  const root=setup('ordinary'),line=lineId(root);
  const dir=join(root,'.protokol','sostoyanie'),key=hash('retired'),t=stamp;
  const path=k=>join(dir,'perehod-'+k+'.json');
  const ticket={sourceID:owner,key,cwd:root,epoch:String(t-1000),exitAt:t,action:'cancelled',phase:'not-created',
    mode:'context',client:'codex',reason:'unused-request-before-compact',prompt:'Войди в смену.',agent:'codex',
    model:{id:'fixture',providerID:'fixture'},effort:'high',permissionsFingerprint:hash('scope'),
    ordinaryExit:true,ordinaryHandoff:hash('ordinary'),sourceTranscript:join(home,'rollout-'+owner+'.jsonl'),
    fresh:true,archive:false,rearmed:true};
  const save=x=>{put(path(key),x);utimesSync(path(key),(t+500)/1000,(t+500)/1000)};
  const second=()=>budgetHook(call(root,'blind'),'codex');
  save(ticket);admit(budgetHook(call(root,'challenge'),'codex'));
  for(const delta of [{ordinaryHandoff:''},{ordinaryExit:false},{knowledgeTransfer:null},
    {knowledgeTransfer:'bad'},{callID:'call'},{phase:'unknown'},{createdAtVerified:t+1},
    {phase:'returned',action:'create',successorID:randomUUID(),reason:'source-changed-before-use'}]){
    save({...ticket,...delta});held(second());
  }
  save(ticket);
  for(const phase of ['creating','unknown','failed','created','prompted']){
    const proof=path(hash('codex-desktop-create:'+key));
    put(proof,{key,phase,sourceID:owner});
    held(second());rmSync(proof);
  }
  assert.equal(reviewStatus(line).reviews.length,1);
  admit(second());held(second());assert.equal(reviewStatus(line).reviews.length,2);
});

test('legacy raw identity survives a correction and cosmetic resubmission',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const root=setup('legacy-digest'),line=lineId(root);
  native(root,stamp);
  const title='Риск удаления файла при отмене';
  admit(budgetHook(call(root,'challenge',title),'codex'));
  const db=new DatabaseSync(join(home,'.config/protokol-smeny/review-budget.sqlite'));
  try{
    assert.equal(db.prepare("UPDATE review_operations SET logical=? WHERE line=? AND role='challenge'").run(hash(title),line).changes,1);
  }finally{db.close()}
  change(root);
  const count=()=>reviewStatus(line).reviews.length;
  held(budgetHook(call(root,'challenge','РИСК: удаления  файла при отмене!!!'),'codex'));
  held(budgetHook(call(root,'challenge',title),'codex'));
  held(budgetHook(call(root,'challenge','Проверь риск удаления файла при отмене после исправления'),'codex'));
  assert.equal(count(),1);
  admit(budgetHook(call(root,'challenge','Риск потери звука при экспорте'),'codex'));
  assert.equal(count(),2);
});
test('HTTP outcomes differ, version padding and correction suffixes do not',()=>{
  const root=setup('status-codes');
  native(root,stamp);
  const check=text=>budgetHook(call(root,'challenge',text),'codex');
  admit(check('Риск повтора заявки при HTTP 401'));
  admit(check('Риск повтора заявки при HTTP 503'));
  held(check('РИСК повтора заявки при HTTP 503, after correction'));
  held(check('Риск повтора заявки при HTTP 401 1cc8aa86'));
  held(check('Риск повтора заявки при HTTP 401 v2'));
  assert.equal(reviewStatus(lineId(root)).reviews.length,2);
});
