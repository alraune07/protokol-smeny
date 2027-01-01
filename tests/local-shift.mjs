import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(process.argv[2]||join(here,'../claude-marketplace/plugins/protokol-smeny'));
const lib=file=>import(pathToFileURL(join(root,'scripts/lib',file+'.mjs')));
const {rank,packageRisk}=await lib('review-budget');
const {записатьДействие}=await lib('uchet');
const libEntry=await lib('sostoyanie');
const {запомнитьСтартСессии}=await lib('start');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_|^CLAUDE_PROJECT_DIR$|^CLAUDE_CODE_SESSION_ID$/i.test(k)));
const repo=()=>{
 const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'shift-docs-')));
 const put=(name,data)=>{const file=join(dir,name);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,data)};
 const git=(...args)=>execFileSync('git',['-C',dir,...args],{env,stdio:'pipe',encoding:'utf8',windowsHide:true}).trim();
 const commit=()=>git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture');
 git('init','-q','-b','main');put('base','base');git('add','base');commit();git('switch','-qc','work');
 return {dir,put,git,commit};
};
test('nested docs retain protection for sensitive and executable paths',()=>{
 for(const путь of ['docs/governance/HANDOFF.md','docs/governance/DECISIONS_SONENTIS.md','docs/governance/REKLAMA_REDAKTUMA.md','notes/a/b/c.md'])assert.equal(rank([{путь}]),0,путь);
 for(const путь of ['docs/a/AGENTS.md','docs/hooks/c.md','docs/keys/secret.md','docs/../x.md','docs/a/SKILL.md','docs/.github/a.md','docs/governance/x.js'])assert.equal(rank([{путь}]),2,путь);
 assert.equal(rank([{путь:'docs/governance/x.md',удалён:true}]),2);
});
test('release uses the submitted tree while draft review includes local changes',()=>{
 const {dir,put,git,commit}=repo();
 try{
  put('docs/governance/HANDOFF.md','work');git('add','docs/governance/HANDOFF.md');commit();
  const head=git('rev-parse','HEAD');put('scripts/draft.js','draft');git('add','scripts/draft.js');
  assert.equal(packageRisk(dir,head),0);assert.equal(packageRisk(dir),2);
  commit();assert.equal(packageRisk(dir,git('rev-parse','HEAD')),2);
  assert.equal(packageRisk(dir,'bad'),2);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('local handoff keeps the index and archives the journal without approving a release',()=>{
 const {dir,put,git}=repo();
 try{
  const id='test-session-104';
  const cfg={проект:'new project',передача:'docs/HANDOFF.md',журнал:'log.md',проверки:'node --test'};
  put('.protokol/nastroyki.json',JSON.stringify(cfg));put('docs/HANDOFF.md','old');put('log.md','unfinished work\n');
  запомнитьСтартСессии(dir,id,cfg);
  // A local handoff also requires an exam for this session.
  const gate=libEntry;
  gate.поставитьМетку(dir,id,'startup');
  gate.снятьМетку(dir,id,{вопросов:1});
  const run=(...extra)=>spawnSync(process.execPath,[join(root,'scripts/vyhod.mjs'),'--сессия',id,'--сдаю',...extra],{cwd:dir,env,encoding:'utf8',windowsHide:true});
  const state=join(dir,'.protokol/sostoyanie'), receipt=join(state,'smena-sdana-'+id+'.json');
  assert.notEqual(run().status,0);assert.equal(existsSync(receipt),false);
  put('docs/HANDOFF.md','   ');записатьДействие(dir,id,'правка','docs/HANDOFF.md',{код:false});
  assert.notEqual(run().status,0);assert.equal(existsSync(receipt),false);
  assert.equal(readFileSync(join(dir,'log.md'),'utf8'),'unfinished work\n');
  put('docs/HANDOFF.md','Current mission and next action');записатьДействие(dir,id,'правка','docs/HANDOFF.md',{код:false});
  put('code.js','staged');git('add','code.js');put('code.js','pending');записатьДействие(dir,id,'правка','code.js',{код:true});
  const index=()=>readFileSync(join(dir,'.git/index'));const before=index();
  assert.notEqual(run('--с-выпуском').status,0);assert.equal(existsSync(receipt),false);
  assert.equal(readFileSync(join(dir,'log.md'),'utf8'),'unfinished work\n');
  const actual=run();assert.equal(actual.status,0,actual.stdout+actual.stderr);
  const row=JSON.parse(readFileSync(receipt));assert.equal(row.местная,true);assert.equal(row.release,false);
  assert.ok(row.остаток.some(x=>x.startsWith('git:')));assert.ok(row.остаток.some(x=>x.startsWith('проверки:')));
  assert.deepEqual(index(),before);assert.equal(readFileSync(join(dir,'code.js'),'utf8'),'pending');
  assert.ok(readdirSync(state,{recursive:true}).some(x=>x.endsWith('.md')&&readFileSync(join(state,x),'utf8').includes('unfinished work')));
 }finally{rmSync(dir,{recursive:true,force:true})}
});
