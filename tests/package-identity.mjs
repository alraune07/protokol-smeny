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

const {DatabaseSync:RegistryDb}=await import('node:sqlite');
const {packageRisk,expectMerge}=await import(url);
const packages=await import(pathToFileURL(join(host,'scripts/lib/paket.mjs')).href);
function low(name,filename){
 const root=setup(name);
 git(root,'rm','-q','hooks/entry.mjs');
 mkdirSync(join(root,filename.split('/')[0]),{recursive:true});
 writeFileSync(join(root,filename),'Revision\n');
 git(root,'add',filename);git(root,'commit','-qm','single change');
 return root;
}
for(const [profile,path,level,client] of [['green','docs/notes.md',0,'codex'],['yellow','src/code.js',1,'opencode'],['amber','src/case.ts',1,'claude']]){
 test(profile+' supports independent roles after a recorded result, without magic words',()=>{
  const root=low(profile,path),line=lineId(root);
  assert.equal(packageRisk(root,git(root,'rev-parse','HEAD')),level);
  assert.equal(packages.открытьПакет(root,'release','review',stamp).ок,true);
  assert.equal(packages.записатьИтог(root,'release',0,1,'fixed').ок,true);
  const x=call(root,'blind','Копирование данных из архива в очередь');
  const run=ev=>budgetHook(ev,client);
  admit(run(x));
  held(run(x));
  held(run({...x,tool_input:{...x.tool_input,message:'Другая задача'}}));
  held(run(call(root,'blind','КОПИРОВАНИЕ данных из архива в очередь!!!')));
  admit(run(call(root,'blind','Копирование данных из очереди в архив')));
  admit(run(call(root,'challenge','Отмена во время сохранения')));
  admit(run(call(root,'blind','Изоляция чужой рабочей копии')));
  admit(run(call(root,'challenge','Граница таймаута')));
  held(run({...call(root,'challenge','Отмена'),cancelled:true}));
  held(run({...call(root,'blind','Доставка'),assignment_id:'another'}));
  held(run({...call(root,'blind','Загрузка'),target_line:'other'}));
  assert.equal(reviewStatus(line).reviews.length,5);
  assert.equal(packageRisk(root,git(root,'rev-parse','HEAD')),level);
 });
}
test('direction survives normalisation, spelling and delivery retries do not',()=>{
 const root=setup('direction');
 const ask=message=>budgetHook(call(root,'blind',message),'codex');
 admit(ask('Risk of copying production data to staging'));
 admit(ask('Risk of copying staging data to production'));
 admit(ask('Копирование из A в B'));
 admit(ask('Копирование в A из B'));
 held(ask('REVIEW: copying production DATA to staging!'));
 held(ask('Copying staging data to production, after correction'));
});
test('native branch and common lifecycle agree through result, closure and reopen',()=>{
 const root=setup('native-lifecycle');
 native(root,stamp);
 const other=join(root,'.protokol/sostoyanie/pakety.json');
 put(other,{release:{открыт:true,когда:stamp-20,что:'stale'}});
 const ask=()=>budgetHook(call(root,'blind','Граница транзакции'),'codex');
 assert.equal(packages.прочестьПакет(root,'release').когда,stamp);
 assert.equal(packages.записатьИтог(root,'release',2,3,'v1').ок,true);
 assert.equal(packages.прочестьПакет(root,'release').итог.число,2);
 assert.equal(packages.открытьПакет(root,'release','reset').ок,undefined);
 assert.equal(packages.закрытьПакет(root,'release').ок,true);
 held(ask());
 assert.equal(packages.открытьПакет(root,'release','next').ок,true);
 assert.equal(packages.прочестьПакет(root,'release').итог,null);
 assert.equal(packages.записатьНеНужна(root,'release','v2').ок,true);
 assert.equal(packages.прочестьПакет(root,'release').неНужна.отпечаток,'v2');
 admit(ask());
 const row=JSON.parse(readFileSync(join(root,'.claude/pakety.json'))).release;
 assert.equal(row.открыт,true);assert.equal(row.итоги.at(-1).неНужна,true);
 assert.equal(JSON.parse(readFileSync(other)).release.что,'stale');
});
test('a successful merge also closes pre-registry review identities',()=>{
 const root=setup('merge-migration'),line=lineId(root);
 admit(budgetHook(call(root,'challenge','Архив после сбоя'),'codex'));
 native(root,stamp);
 const make=()=>({cwd:root,session_id:owner,tool_use_id:randomUUID(),tool_name:'Bash',
   tool_input:{command:'git merge --ff-only '+git(root,'rev-parse','HEAD')}});
 for(const result of [{exit_code:1},{stdout:'Exit code: 0'},{running:true,exit_code:0},{cancelled:true,exit_code:0}]){
  const ev=make();expectMerge(ev,line);
  budgetHook({...ev,hook_event_name:'PostToolUse',tool_response:result},'codex');
 }
 const log=new RegistryDb(join(home,'.config/protokol-smeny/review-budget.sqlite'));
 assert.equal(log.prepare('SELECT count(*) AS n FROM review_merges WHERE line=? AND completed IS NOT NULL').get(line).n,0);
 const fake=make();expectMerge(fake,line);
 budgetHook({...fake,tool_input:{command:'git merge --ff-only '+'0'.repeat(40)},hook_event_name:'PostToolUse',tool_response:{exit_code:0}},'codex');
 assert.equal(log.prepare('SELECT count(*) AS n FROM review_merges WHERE line=? AND completed IS NOT NULL').get(line).n,0);
 const ev=make();expectMerge(ev,line);
 budgetHook({...ev,hook_event_name:'PostToolUse',tool_response:{exit_code:0}},'codex');
 assert.equal(log.prepare('SELECT count(*) AS n FROM review_merges WHERE line=? AND completed IS NOT NULL').get(line).n,1);
 log.close();
 held(budgetHook(call(root,'blind','Иной вопрос после слияния'),'codex'));
});

test('explicit role, delivery key and metadata cannot be substituted',()=>{
 const root=setup('delivery'),line=lineId(root);
 const ev=call(root,'blind','Возврат кадра');
 admit(budgetHook(ev,'codex'));
 const renamed={...ev,tool_input:{...ev.tool_input,task_name:'probe'}};
 held(budgetHook(renamed,'codex'));
 held(budgetHook({...renamed,is_replay:true,review_role:'blind'},'codex'));
 admit(budgetHook({...renamed,tool_use_id:randomUUID()},'codex'));
 const other=call(root,'blind','Пропавший звук');
 held(budgetHook({...other,tool_input:{...other.tool_input,target_generation:'other'}},'codex'));
 const post=meta=>budgetHook({...ev,hook_event_name:'PostToolUse',tool_response:{agent_id:randomUUID(),metadata:meta}},'codex');
 for(const meta of [{target_line:'other'},{assignment_id:'other'},{version:'other'},{target_generation:'other'}]){
  post(meta);
  assert.equal(reviewStatus(line).reviews[0].phase,'unknown');
 }
 post({});
 assert.equal(reviewStatus(line).reviews[0].phase,'sent');
 assert.equal(reviewStatus(line).reviews.length,1);
});
test('directional arrows, short assignments and retry decoration',()=>{
 const root=setup('arrow');
 const ask=message=>budgetHook(call(root,'blind',message),'codex');
 admit(ask('Копирование из A в B'));
 held(ask('Перепроверь копирование из A в B'));
 held(ask('Копирование из A в B заново'));
 admit(ask('Проверка A → B'));
 admit(ask('Проверка A ← B'));
 held(ask('Проверка A -> B'));
 admit(ask('Граница тракта'));
 assert.equal(reviewStatus(lineId(root)).reviews.length,4);
});
test('first opening retains an existing debit and reopening starts a distinct lifecycle',()=>{
 const root=setup('first-open'),name='release';
 const ask=()=>budgetHook(call(root,'blind','Обрыв субтитров'),'codex');
 admit(ask());
 assert.equal(packages.открытьПакет(root,name,'first').ок,true);
 held(ask());
 assert.equal(packages.закрытьПакет(root,name).ок,true);
 assert.equal(packages.открытьПакет(root,name,'next').ок,true);
 admit(ask());
 assert.equal(reviewStatus(lineId(root)).reviews.length,2);
});
test('a later corrected merge can use a verified source, never an unrelated one',()=>{
 const root=setup('reviewed-fix');native(root,stamp);
 const line=lineId(root),source=git(root,'rev-parse','HEAD');
 admit(budgetHook(call(root,'blind','Разрыв звука'),'codex'));change(root);
 const make=()=>({cwd:root,session_id:owner,tool_use_id:randomUUID(),tool_name:'Bash',
   tool_input:{command:'gh pr merge 1 --match-head-commit '+git(root,'rev-parse','HEAD')+' --merge'}});
 const db=new RegistryDb(join(home,'.config/protokol-smeny/review-budget.sqlite'));
 const rows=()=>db.prepare('SELECT count(*) AS n FROM review_merges WHERE line=? AND completed IS NOT NULL').get(line).n;
 try{
  for(const id of [undefined,'0'.repeat(40),source]){
   const event=make();
   expectMerge(event,line,id);
   budgetHook({...event,hook_event_name:'PostToolUse',tool_response:{exit_code:0}},'codex');
   assert.equal(rows(),id===source?1:0);
  }
  held(budgetHook(call(root,'challenge','Отложенная проверка'),'codex'));
 }finally{db.close()}
});
test('native close records the current interval only',()=>{
 const root=setup('native-clock'),file=join(root,'.claude/pakety.json');
 put(file,{release:{открыт:false,открытКогда:new Date(stamp).toISOString(),закрытКогда:new Date(stamp+1).toISOString(),итоги:[]}});
 assert.equal(packages.открытьПакет(root,'release','new').ок,true);
 const read=()=>JSON.parse(readFileSync(file)).release;
 assert.equal(read().закрытКогда,undefined);
 assert.equal(packages.закрытьПакет(root,'release').ок,true);
 assert.ok(Date.parse(read().закрытКогда)>=Date.parse(read().открытКогда));
});

test('long numbers are not revisions, labelled commit references still collapse',()=>{
 const root=setup('numeric-parameters');
 const ask=text=>budgetHook(call(root,'blind',text),'codex');
 admit(ask('Check timeout handling at 1000000 milliseconds'));
 admit(ask('Check timeout handling at 2000000 milliseconds'));
 held(ask('Check timeout handling at 1000000 milliseconds, after correction'));
 admit(ask('Граница целого 2147483647'));
 admit(ask('Граница целого 2147483648'));
 held(ask('Граница целого 2147483648, commit 12345678'));
 held(ask('Граница целого 2147483648, SHA: 1cc8aa86'));
 admit(ask('Перенос файла из A в B'));
 held(ask('Перенос файла из A в B после исправления 1cc8aa86'));
 assert.equal(reviewStatus(lineId(root)).reviews.length,5);
});

test('native registry can be read but only lifecycle commands change its epoch',()=>{
 const root=setup('protect-registry');
 native(root,stamp);
 const path=join(root,'.claude/pakety.json');
 const previous=readFileSync(path,'utf8');
 for(const client of ['codex','opencode','claude']){
  const ask=(tool_name,tool_input)=>budgetHook({cwd:root,session_id:owner,hook_event_name:'PreToolUse',tool_name,tool_input},client);
  held(ask('Write',{file_path:path}));
  held(ask('Edit',{file_path:'.claude/pakety.json'}));
  held(ask('apply_patch',{input:'*** Begin Patch\n*** Update File: .claude/pakety.json\n*** End Patch'}));
  held(ask('Bash',{command:'echo edited > .claude/pakety.json'}));
  held(ask('exec_command',{cmd:'Set-Content -LiteralPath .claude/pakety.json edited'}));
  admit(ask('Read',{file_path:path}));
  admit(ask('Bash',{command:'cat .claude/pakety.json'}));
  admit(ask('PowerShell',{command:'Get-Content .claude/pakety.json'}));
  admit(ask('Write',{file_path:'docs/pakety.json'}));
  admit(ask('Bash',{command:'node scripts/paket.mjs --показать'}));
 }
 assert.equal(readFileSync(path,'utf8'),previous);
 assert.equal(packages.закрытьПакет(root,'release').ок,true);
 assert.equal(packages.открытьПакет(root,'release','new').ок,true);
 assert.notEqual(readFileSync(path,'utf8'),previous);
});

test('signed numbers, fractions and boundary comparisons retain their meaning',()=>{
 const root=setup('signed-timeouts');
 const ask=text=>budgetHook(call(root,'blind',text),'codex');
 admit(ask('Check timeout handling at -1 milliseconds'));
 admit(ask('Check timeout handling at 1 milliseconds'));
 held(ask('Check timeout handling at −1 milliseconds'));
 held(ask('Check timeout handling at +1 milliseconds'));
 admit(ask('Порог 1.5 секунды'));
 held(ask('Порог 1,5 секунды'));
 admit(ask('Порог -1.5 секунды'));
 admit(ask('Размер блока < 64'));
 admit(ask('Размер блока <= 64'));
 held(ask('Размер блока ≤ 64'));
 assert.equal(reviewStatus(lineId(root)).reviews.length,6);
});

test('paths and compound identifiers retain separators and order',()=>{
 const root=setup('paths');
 const ask=text=>budgetHook(call(root,'blind',text),'codex');
 admit(ask('Risk of deleting src/cache.json'));
 admit(ask('Risk of deleting src/cache/json'));
 held(ask('Please check: risk of deleting "src/cache.json"!!!'));
 held(ask('Risk of deleting src\\cache.json'));
 admit(ask('Risk of deleting src/Cache.json'));
 admit(ask('Risk of deleting /src/cache.json'));
 admit(ask('Подмена user_name'));
 admit(ask('Подмена user-name'));
 admit(ask('Подмена user.name'));
 admit(ask('Подмена user/name'));
 admit(ask('Смена мест src/first.ts и src/last.ts'));
 admit(ask('Смена мест src/last.ts и src/first.ts'));
 assert.equal(reviewStatus(lineId(root)).reviews.length,10);
});

test('internal calls work with client defaults and preserve boolean predicates',()=>{

 for(const client of ['codex','opencode','claude']){
  const root=setup('boolean-'+client);
  const ask=(t,fork)=>{const a=call(root,'blind',client+' accepting requests when '+t);
   if(fork) a.tool_input.fork_turns=fork;else delete a.tool_input.fork_turns;
   a.tool_input.task_name='flow_blind';return a};
  const first=ask('!isAdmin');
  admit(budgetHook(first,client));held(budgetHook(first,client));
  held(budgetHook(ask('!isAdmin!!!','none'),client));
  admit(budgetHook(ask('isAdmin','all'),client));
  admit(budgetHook(ask('isAdmin && isOwner'),client));
  admit(budgetHook(ask('isAdmin || isOwner'),client));
  held(budgetHook(ask('isAdmin||isOwner','none'),client));
  assert.equal(reviewStatus(lineId(root)).reviews.length,4);
 }
});
test('a fresh examined local session can ask a distinct question without inheriting the release',()=>{
 const root=setup('local-owner'),next=randomUUID(),dir=join(root,'.protokol','sostoyanie');
 const run=(text)=>budgetHook(call(root,'blind',text,next),'codex');
 admit(budgetHook(call(root,'blind','отмена задания'),'codex'));
 held(run('утрата черновика'));
 const epoch=randomUUID(), body='private fixture '+next;
 const entry={id:next,cwd:root,epoch,sha256:hash(body)};
 writeFileSync(join(dir,'vhod-'+next+'.txt'),body);
 put(join(dir,'epoch-vhoda-'+next+'.json'),{эпоха:epoch});
 const save=()=>put(join(dir,'sdano-'+next+'.json'),{вход:entry,эпоха:epoch,вопросов:7});
 save();held(run('отмена задания'));admit(run('утрата черновика'));held(run('утрата черновика'));
 entry.cwd=home;save();held(run('проверка чужого пути'));
 assert.equal(reviewStatus(lineId(root)).reviews.length,2);
});

test('linked checkout is charged to its verified revision while keeping one line and call',()=>{
 const root=setup('worktrees'),line=lineId(root);
 const child=join(root,'work','one'),other=join(root,'work','two');
 git(root,'worktree','add','-qb','separate',child,'main');
 const sha=git(child,'rev-parse','HEAD');
 git(root,'worktree','add','-qb','view',other,sha);
 const run=req=>budgetHook(req,'codex');
 const make=(path)=>call(root,'blind','Проверить запись в '+path+' '+sha);
 const old=call(root,'blind','Проверить запись');
 admit(run(old));
 const first=make(child);delete first.tool_input.fork_turns;
 held(run({...first,tool_use_id:old.tool_use_id}));
 held(run({...first,version:git(root,'rev-parse','HEAD')}));
 admit(run(first));held(run(first));
 const rows=reviewStatus(line).reviews;
 assert.equal(rows.length,2);assert.equal(rows[1].version,sha);
 const registry=join(home,'.config','protokol-smeny','perehod.json');
 put(registry,{roots:[root]});
 try{
  held(run({...first,cwd:other,tool_use_id:randomUUID(),target_line:'other'}));
  held(run({...first,cwd:other,tool_use_id:randomUUID()}));
 }finally{rmSync(registry)}
});
test('a prior session raw digest cannot veto every new question after a fresh exam',async()=>{
 const root=setup('old-raw'),line=lineId(root),dir=join(root,'.protokol','sostoyanie');
 const title='Проверить уведомления',session=randomUUID();
 admit(budgetHook(call(root,'blind',title),'codex'));
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(join(home,'.config/protokol-smeny/review-budget.sqlite'));
 try{assert.equal(db.prepare('UPDATE review_operations SET logical=? WHERE line=?').run(hash(title),line).changes,1)}finally{db.close()}
 const run=t=>budgetHook(call(root,'blind',t,session),'codex');
 const epoch=randomUUID(),body='fixture '+session;
 writeFileSync(join(dir,'vhod-'+session+'.txt'),body);
 put(join(dir,'epoch-vhoda-'+session+'.json'),{эпоха:epoch});
 put(join(dir,'sdano-'+session+'.json'),{вход:{id:session,cwd:root,epoch,sha256:hash(body)},эпоха:epoch,вопросов:7});
 admit(run('Потеря черновика'));held(run('Потеря черновика!!!'));held(run(title));
 assert.equal(reviewStatus(line).reviews.length,2);
});

test('negation is retained before protecting dotted and underscored identifiers',()=>{
 const root=setup('compound-negation');
 const ask=text=>budgetHook(call(root,'blind','Check accepting requests when '+text),'codex');
 for(const pair of [['!user.isAdmin','user.isAdmin'],['is_admin','!is_admin'],['!auth.can.access','auth.can.access'],['!isAdmin','isAdmin']]){
  for(const name of pair)admit(ask(name));
  for(const name of pair)held(ask(name+'!!!'));
 }
 assert.equal(reviewStatus(lineId(root)).reviews.length,8);
});

test('standalone configured project without Git accepts each role and rejects redelivery',()=>{
 const root=cwd('standalone');
 mkdirSync(join(root,'.protokol','sostoyanie'),{recursive:true});
 put(join(root,'.protokol/nastroyki.json'),{проект:'standalone'});
 for(const role of ['blind','challenge']){
  const event=call(root,role,'Check /tmp/folder/file.txt without a Git worktree');
  admit(budgetHook(event,'codex'));
  held(budgetHook(event,'codex'));
 }
 assert.equal(reviewStatus(lineId(root)).reviews.length,2);
});
test('operator length, order and strictness distinguish independent questions',()=>{
 const root=setup('strict-equality');
 const ask=text=>budgetHook(call(root,'blind','Check accepting values when '+text),'codex');
 for(const op of ['==','===','!=','!==','<','<=','>','>=']){
  admit(ask('user '+op+' null')); held(ask('user'+op+'null!!!'));
 }
 assert.equal(reviewStatus(lineId(root)).reviews.length,8);
});
test('fast forward validates the incoming tree and keeps receiver policy separate',async()=>{
 const {reviewedCheckout}=await import(pathToFileURL(join(host,'scripts/lib/review-pair.mjs')));
 const root=setup('two-copies'), dir=join(home,'approved-copy');
 git(root,'add','.claude/liniya');git(root,'commit','-qm','register fixture');
 git(root,'worktree','add','-qb','checked',dir,'release');
 git(root,'update-ref','refs/remotes/origin/release','HEAD');
 git(dir,'commit','-qm','incoming','--allow-empty');
 const sha=git(dir,'rev-parse','HEAD');
 assert.throws(()=>reviewedCheckout(root,sha));
 git(root,'update-ref','refs/remotes/origin/checked',sha);
 assert.equal(reviewedCheckout(root,sha),realpathSync.native(dir));
 for(const folder of [dir,root]){
  const file=join(folder,'other');writeFileSync(file,'changed');
  assert.throws(()=>reviewedCheckout(root,sha));rmSync(file);
 }
 git(root,'update-ref','refs/remotes/origin/release',sha);
 assert.throws(()=>reviewedCheckout(root,sha));
});

test('ordinary follow-up reaches its worker without admitting reviewer replays',()=>{
 const root=setup('follow-up');
 const worker=call(root,'implementation');
 const next=(target,fields={})=>({...call(root,'implementation'),tool_name:'collaboration.followup_task',
   tool_input:{target,message:'finish implementation'},...fields});
 admit(budgetHook(worker,'codex'));
 admit(budgetHook(next('implementation'),'codex'));
 admit(budgetHook(next('/root/implementation'),'codex'));
 const review=call(root,'blind','separate review of stale validation');
 admit(budgetHook(review,'codex'));
 const agent=randomUUID();
 admit(budgetHook({...review,hook_event_name:'PostToolUse',tool_response:{agent_id:agent}},'codex'));
 held(budgetHook(next('implementation',{tool_use_id:review.tool_use_id}),'codex'));
 held(budgetHook(next('implementation',{review_role:'blind'}),'codex'));
 held(budgetHook(next('/root/blind'),'codex'));
 held(budgetHook(next(agent),'codex'));
 held(budgetHook(next('implementation',{cancelled:true}),'codex'));
 admit(budgetHook(next('implementation'),'codex'));
 assert.equal(reviewStatus(lineId(root)).reviews.length,1);
});

test('native GitHub binds the PR, recipient, version and checkout before any network call',async()=>{
 const {release}=await import(pathToFileURL(join(host,'scripts/lib/review-pair.mjs')));
 const root=setup('github-scope');
 put(join(root,'.protokol/nastroyki.json'),{проект:'sample',основная_ветка:'main'});
 const head=git(root,'rev-parse','HEAD');
 const t={repository_full_name:'sample/example',pr_number:2,expected_head_sha:head,merge_method:'merge'};
 const input={tool_name:'mcp__codex_apps__github__merge_pull_request',tool_input:t,hook_event_name:'PreToolUse',
   session_id:owner,cwd:root};
 const vault=join(home,'.config/protokol-smeny/reviews');
 mkdirSync(vault,{recursive:true});
 put(join(vault,head+'.github.json'),{schema:1,head,number:2,repository:t.repository_full_name,
   owner,base:git(root,'rev-parse','main'),tree:git(root,'rev-parse','HEAD^{tree}'),root,caller:root,branch:'main'});
 for(const diff of [{pr_number:9},{expected_head_sha:null},{repository_full_name:'wrong/repo'},{merge_method:'rebase'},{cmd:'other'}])
   held(release({...input,tool_input:{...t,...diff}}));
 for(const diff of [{session_id:randomUUID()},{cancelled:true},{agent_id:randomUUID()}])held(release({...input,...diff}));
 git(root,'remote','add','origin','https://github.com/wrong/repo.git');
 held(release(input));
 assert.equal(release({...input,tool_name:'Bash',tool_input:{command:'git status'}}),undefined);
});

test('explicit review role preserves the worker name before and after the UUID arrives',()=>{
 const root=setup('review-alias');
 const ev={...call(root,'audit','Check stale data'),review_role:'blind'};
 const next=target=>({...call(root,'implementation'),tool_name:'collaboration.followup_task',tool_input:{target,message:'finish implementation'}});
 admit(budgetHook(ev,'codex'));
 held(budgetHook(next('audit'),'codex'));
 const agent=randomUUID();
 admit(budgetHook({...ev,hook_event_name:'PostToolUse',tool_response:{agent_id:agent}},'codex'));
 held(budgetHook(next('/root/audit'),'codex'));
 held(budgetHook(next(agent),'codex'));
 admit(budgetHook(next('implementation'),'codex'));
});
test('retargeting a request with an unchanged head does not match the reviewed destination',async()=>{
 const {matchesGithubPull}=await import(pathToFileURL(join(host,'scripts/lib/review-pair.mjs')));
 const r={repository:'team/project',branch:'main',number:9,head:'a'.repeat(40)};
 const p={number:9,state:'open',merged:false,draft:false,base:{ref:'main',repo:{full_name:r.repository}},head:{sha:r.head}};
 assert.equal(matchesGithubPull(p,r),true);
 assert.equal(matchesGithubPull({...p,base:{...p.base,ref:'other'}},r),false);
 assert.equal(matchesGithubPull({...p,number:8},r),false);
 assert.equal(matchesGithubPull({...p,state:'closed'},r),false);
 assert.equal(matchesGithubPull({...p,head:{sha:'b'.repeat(40)}},r),false);
});
test('native observations use the actual target and cannot be replaced by tool prose',async()=>{
 const {observeGithubPull,lastGithubPull}=await import(url);
 const repo='sample/release',head='a'.repeat(40),base='b'.repeat(40);
 const ev={hook_event_name:'PostToolUse',tool_name:'mcp__codex_apps__github__fetch_pr',session_id:owner,
   tool_input:{repo_full_name:repo,pr_number:7},tool_response:{structuredContent:{pull_request:{
     url:'https://github.com/'+repo+'/pull/7',number:7,state:'open',merged:false,draft:false,base:'main',base_sha:base,head_sha:head}}}};
 observeGithubPull(ev);
 assert.equal(lastGithubPull(owner,repo,7).branch,'main');
 assert.equal(lastGithubPull(randomUUID(),repo,7),undefined);
 observeGithubPull({...ev,tool_response:{text:JSON.stringify(ev.tool_response)}});
 assert.equal(lastGithubPull(owner,repo,7),undefined);
});
