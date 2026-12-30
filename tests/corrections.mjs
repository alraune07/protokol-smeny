import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,writeFileSync,mkdirSync,rmSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
const lib=fileURLToPath(new URL('../codex-marketplace/plugins/protokol-smeny/scripts/lib/',import.meta.url));
const {checkCorrections,checkInventoryCorrection,reports}=await import(pathToFileURL(join(lib,'review-pair.mjs')));
const {packageRisk}=await import(pathToFileURL(join(lib,'review-budget.mjs')));
const hash=v=>createHash("sha256").update(v).digest("hex");
const put=(file,b)=>{mkdirSync(dirname(file),{recursive:true});writeFileSync(file,b)};
const suite='node --test --test-reporter=tap tests/feature.mjs';
const first="import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/value.mjs';\ntest('original',()=>assert.ok(value));\n";
const extra="test('regression',()=>assert.equal(value,2));\n";
const code='src/value.mjs',spec='tests/feature.mjs';
function fixture(t){
 const base=realpathSync.native(mkdtempSync(join(tmpdir(),'review-case-')));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const root=join(base,'work'),dir=join(base,'reports');
 const write=(p,b)=>put(join(root,p),b);
 const stage=(p,b)=>put(join(dir,p),b);
 const data=new Map([[code,'export const value=1;\n'],[spec,first]]);
 for(const [p,b] of data)write(p,b);
 const manifest=map=>{
  const text=[...map].map(([p,b])=>p+' '+hash(b)+'\n').join(''),key=hash(text);
  stage(key+'.manifest.txt',text);return key;
 };
 const source=manifest(data);
 stage(source+'.files/'+spec,first);
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const run=()=>execFileSync(process.execPath,['--test','--test-reporter=tap',spec],{env,cwd:root,encoding:'utf8',stdio:'pipe',windowsHide:true}).replace(/\r\n/g,'\n');
 function correct(){
  data.set(code,'export const value=2;\n');write(code,data.get(code));
  const control=run();
  data.set(spec,first+extra);write(spec,data.get(spec));
  const final=run();
  function save(from,to){
   const rec={schema:1,source:from,target:to,command:suite};
   for(const [stageName,log] of Object.entries({control,final})){
    stage(to+'.'+stageName+'.tap',log);
    rec[stageName]={code:0,codeVersion:to,testVersion:stageName==='final'?to:from,sha256:hash(log)};
   }
   stage(to+'.checks.json',JSON.stringify(rec));return rec;
  }
  return save;
 }
 return {root,dir,write,stage,source,data,manifest,correct};
}
test('local inventory binds bytes and both test suites',t=>{
 const x=fixture(t),save=x.correct(),target=x.manifest(x.data);
 const rec=save(x.source,target),allow=new Set([code,spec,'src/optional.mjs']),checks=new Set([suite]);
 const check=(v=target,a=allow)=>checkInventoryCorrection(x.dir,x.source,v,a,x.root,checks);
 assert.ok(check());
 assert.throws(()=>check(target,new Set([code])),/границами/);
 x.write(code,'swapped');assert.throws(()=>check(),/Байты/);x.write(code,x.data.get(code));
 x.write('extra','unexpected');assert.throws(()=>check(),/Лишний/);rmSync(join(x.root,'extra'));
 x.stage(target+'.checks.json',JSON.stringify({...rec,source:target}));assert.throws(()=>check(),/версии/);
 save(x.source,target);x.stage(target+'.final.tap','stale');assert.throws(()=>check(),/прогон/);
 save(x.source,target);
 const rewritten=readFileSync(join(x.dir,target+'.final.tap'),'utf8').replace(' - original',' - renamed');
 x.stage(target+'.final.tap',rewritten);x.stage(target+'.checks.json',JSON.stringify({...rec,final:{...rec.final,sha256:hash(rewritten)}}));
 assert.throws(()=>check(),/Пропала/);
 save(x.source,target);
 const added='tests/added.mjs',more=new Map(x.data);
 more.set(spec,first);x.write(spec,first);
 // Require a genuine run of both test files when a new one is introduced.
 const command='node --test --test-reporter=tap tests';
 const env={...process.env};delete env.NODE_TEST_CONTEXT;
 const addedBody="import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {value} from '../src/value.mjs';\n"+extra;
 x.write(added,addedBody);more.set(added,addedBody);
 const v3=x.manifest(more),runAll=()=>execFileSync(process.execPath,['--test','--test-reporter=tap','tests/*.mjs'],{cwd:x.root,encoding:'utf8',env,stdio:'pipe',windowsHide:true}).replace(/\r\n/g,'\n');
 const final=runAll();rmSync(join(x.root,added));const control=runAll();x.write(added,addedBody);
 const both={schema:1,command:command+'/*.mjs',source:x.source,target:v3};
 for(const [k,log] of Object.entries({control,final})){
   x.stage(v3+'.'+k+'.tap',log);both[k]={code:0,codeVersion:v3,testVersion:k==='final'?v3:x.source,sha256:hash(log)};
 }
 x.stage(v3+'.checks.json',JSON.stringify(both));
 assert.ok(checkInventoryCorrection(x.dir,x.source,v3,new Set([code,added]),x.root,new Set([both.command])));
 rmSync(join(x.root,added));x.write(spec,x.data.get(spec));
 save(x.source,target);assert.ok(check());
 for(const content of [extra,first.replace('ok(value)','ok(false)')+extra,first+"test.only('x',()=>{});\n"]){
   const bad=new Map(x.data);bad.set(spec,content);x.write(spec,content);
   const v=x.manifest(bad);save(x.source,v);assert.throws(()=>check(v),/Старые тесты|отключена/);
 }
 x.write(spec,x.data.get(spec));
 const cut=new Map(x.data);cut.delete(spec);
 assert.throws(()=>check(x.manifest(cut)),/Удалён/);
 x.stage(target+'.manifest.txt','bad');assert.throws(()=>check(),/опись/);
});
test('git correction accepts added coverage and rejects removed assertions',t=>{
 const x=fixture(t);
 const git=(...args)=>execFileSync('git',['-c','user.name=fixture','-c','user.email=fixture@example.invalid','-c','core.autocrlf=false',...args],{cwd:x.root,encoding:'utf8',stdio:'pipe',windowsHide:true}).trim();
 git('init','-q','-b','main');
 const commit=()=>{git('add','--',code,spec);git('commit','-qm','fixture');return git('rev-parse','HEAD')};
 commit();git('switch','-qc','feature');x.write(code,'export const value=3;\n');
 const from=commit(),save=x.correct(),to=commit();
 const risk=packageRisk(x.root,from),scope=new Set([code,spec]);
 const check=(v=to)=>checkCorrections(x.root,from,v,scope,risk,x.dir,new Set([suite]));
 save(from,to);assert.ok(check());
 x.write(spec,first);assert.throws(()=>check(),/чистой/);
 const removed=commit();save(from,removed);
 assert.throws(()=>checkCorrections(x.root,to,removed,scope,packageRisk(x.root,to),x.dir,new Set([suite])),/Старые тесты/);
});
test('an unsigned correction cannot reuse a pass or block',t=>{
 const x=fixture(t);x.correct();const target=x.manifest(x.data);
 x.stage(target+'.corrects',x.source);
 const submit=()=>reports(target,'sender-id',x.dir,undefined,'fixture',x.root);
 assert.throws(submit,/Нет отчёта/);
 x.stage(x.source+'.challenge.md','Reviewer: fixture-user\nFinding\nREVIEW CHALLENGE BLOCK '+x.source);
 assert.throws(submit,/заключение/);
 x.stage(x.source+'.challenge.md','Reviewer: fixture-user\nFinding\nREVIEW CHALLENGE FIX '+x.source);
 assert.throws(submit,/scope.json/);
 x.stage(x.source+'.challenge.scope.json',JSON.stringify({reviewer:'different',source:x.source,paths:[code]}));
 assert.throws(submit,/уточнение/);
});
