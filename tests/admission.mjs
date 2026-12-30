import {fileURLToPath} from "node:url";
import test from 'node:test';
import {strict as assert} from 'node:assert';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,realpathSync} from 'node:fs';
delete process.env.CODEX_HOME;
const lib=fileURLToPath(new URL('../codex-marketplace/plugins/protokol-smeny/scripts/lib/',import.meta.url));
const load=n=>import(pathToFileURL(join(lib,n+'.mjs')));
const {началоПродолженияCodex:take,researchRoot}=await load('research-events');
const {началоХода:read,начатьХод:prompt}=await load('uchet');
const {прочестьОкноПереходаCodex:reader}=await load('perehod-codex-native');
const {штатнаяПередача:handoff}=await load('perehod-konteksta');
const hash=s=>createHash("sha256").update(s).digest("hex");
function fixture(t) {
 const base=realpathSync.native(mkdtempSync(join(tmpdir(),"entry-test-")));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const root=join(base,'project'),home=join(base,'home');
 const put=(name,data)=>{mkdirSync(join(name,'..'),{recursive:true});writeFileSync(name,typeof data==='string'?data:JSON.stringify(data))};
 const a='018f0000-0000-7000-8000-000000000001',id='018f0000-0000-7000-8000-000000000002',now=Date.now()-40000;
 const path=join(home,".codex/sessions","rollout-"+id+".jsonl");
 const input={session_id:id,cwd:root,hook_event_name:"PreToolUse",tool_name:"PowerShell",transcript_path:path};
 const host=join(root,'.codex/montazh'),dir=join(host,"state/sessions",id),source=join(host,"state/sessions",a);
 put(join(host,"montazh.py"),"# fixture");put(join(home,'.config/protokol-smeny/perehod.json'),{schema:1,enabled:true,clients:["codex"],registeredProjects:true});
 const state=researchRoot(root,home);
 const event=(type,n,payload)=>({type,timestamp:new Date(now+n).toISOString(),payload});
 const start=event('session_meta',20,{id,cwd:root,model_provider:'openai',source:'vscode',runtime_workspace_roots:[root]});
 const delivery=event('response_item',40,{type:'function_call_output',namespace:'codex_app',name:'create_thread',output:'<codex_delegation>\n<source_thread_id>'+a+'</source_thread_id>\n<input>Войди в смену.</input>\n</codex_delegation>'});
 const rows=[start,event('turn_context',30,{model:'fixture',effort:'high',permission_profile:{type:'disabled'},approval_policy:'never',approvals_reviewer:'user',sandbox_policy:{type:'danger-full-access'}}),delivery];
 const save=()=>put(path,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
 save();
 const n=reader(input,{home:join(home,'.codex')});assert.ok(n);
 const txt="## Transfer\nWork saved. Next step: verify.",initial="fixture request",journal="fixture journal";
 const intent=JSON.stringify({initial});
 const receipt={client:'codex',handoff:hash(txt),home:root.toLowerCase(),intent:hash(intent),journal:hash(journal),schema:1,source:a};
 const seal="{"+Object.keys(receipt).sort().map(k=>JSON.stringify(k)+": "+JSON.stringify(receipt[k])).join(", ")+"}";
 const transfer=hash(seal.replace(/[^\x20-\x7e]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")));
 const folder=join(host,'state/closed-handoffs',transfer),link={source:a,target:id,transfer};
 const epoch=new Date(now+31).toISOString();
 put(join(folder,"intent.json"),intent);put(join(folder,"receipt.json"),receipt);
 put(join(folder,"claim.json"),{...link,state:"committed"});put(join(folder,"journal.md"),journal);put(join(folder,"handoff.md"),txt);
 put(join(dir,"inherited-handoff.json"),link);put(join(dir,"ПРЕДЫДУЩИЙ_ЖУРНАЛ.md"),journal);
 for(const d of [dir,source])put(join(d,"ПЕРЕДАЧА.md"),txt);
 put(join(dir,"session.json"),{session_id:id,epoch});
 put(join(dir,"sled/klyuch.json"),{klyuch:'test-only',codex_epoch:epoch});
 put(join(dir,"status.json"),{agent:"codex",session:id,keyIssued:true,missingReadCount:0,staleKeyPresent:false,at:new Date(now+120).toISOString(),receivedHandoff:{...link,state:"read",initial:hash(initial),initialPresent:true,handoffIntact:true,journalIntact:true}});
 const doc=handoff(root,'codex',a),key=hash('ticket');
 const record={key,sourceID:a,successorID:id,client:"codex",cwd:root,mode:"context",phase:"entered",action:"done",ordinaryExit:true,
   model:n.model,agent:n.agent,effort:n.effort,successorPermissionsFingerprint:n.permissionsFingerprint,pendingAdmission:false,
   firstToolPending:false,requiresRead:true,knowledgeTransfer:transfer,readHandoff:doc.hash,ordinaryHandoff:doc.hash,readCall:"exec-read",readComplete:"exec-read",
   exitAt:now,createdAtVerified:now+33,receiverThrough:now+40,enteredAt:now+80,firstToolClaimedAt:now+130,
   projectID:"018f0000-0000-7000-8000-000000000003",callID:"call-create",prompt:"Войди в смену."};
 const ticket=join(root,'.protokol/sostoyanie','perehod-'+key+'.json');put(ticket,record);
 const run=async(extra={},trust=true)=>{save();return take({...input,...extra},trust,home)};
 return {state,run,id,ticket,record,put,rows,delivery,event,folder,dir};
}
test('admission once from committed transfer, with no owner prompt',async t=>{
 const x=fixture(t);
 assert.equal(await x.run(),true);
 const a=read(x.state,x.id);assert.ok(a);
 assert.equal(await x.run(),false);assert.equal(read(x.state,x.id),a);
});
test('untrusted, returned, foreign, unread and superseded transfers stay held',async t=>{
 const x=fixture(t);
 assert.equal(await x.run({},false),false);
 for(const bad of [{agent_id:'worker'},{permission_mode:'plan'},{hook_event_name:'SessionStart'},{hook_event_name:'UserPromptSubmit'},{cancelled:true}])assert.equal(await x.run(bad),false);
 for(const change of [{phase:'returned'},{phase:'unknown'},{phase:'created'},{pendingAdmission:true},{firstToolPending:true},{readComplete:null},{successorID:x.record.sourceID},{sourceID:x.id},{knowledgeTransfer:hash('wrong')},{enteredAt:1},{successorPermissionsFingerprint:hash('other')}]){
   x.put(x.ticket,{...x.record,...change});assert.equal(await x.run(),false);
 }
 x.put(x.ticket,x.record);
 x.rows.push(x.delivery);assert.equal(await x.run(),false);x.rows.pop();
 x.rows.push(x.event('event_msg',160,{type:'turn_cancelled'}));assert.equal(await x.run(),false);x.rows.pop();
 x.rows.push(x.event('compacted',160,{}));assert.equal(await x.run(),false);x.rows.pop();
 x.rows.pop();assert.equal(await x.run(),false);
 assert.equal(read(x.state,x.id),0);
});
test('different journal and uncommitted claim are not admission',async t=>{
 const x=fixture(t);
 x.put(join(x.dir,"ПРЕДЫДУЩИЙ_ЖУРНАЛ.md"),'different');assert.equal(await x.run(),false);
 x.put(join(x.dir,"ПРЕДЫДУЩИЙ_ЖУРНАЛ.md"),'fixture journal');
 const claim=join(x.folder,"claim.json");x.put(claim,{...JSON.parse(readFileSync(claim)),state:'reserved'});
 assert.equal(await x.run(),false);assert.equal(read(x.state,x.id),0);
});
test('same words in a new direct task keep its independent boundary',async t=>{
 const x=fixture(t);
 prompt(x.state,x.id);
 const a=read(x.state,x.id);
 assert.equal(await x.run(),false);assert.equal(read(x.state,x.id),a);
 const y=fixture(t);
 y.rows.push(y.event('event_msg',140,{type:'item_completed',thread_id:y.id,item:{type:'UserMessage',content:[{text:y.record.prompt}]}}));
 assert.equal(await y.run(),false);assert.equal(read(y.state,y.id),0);
});
