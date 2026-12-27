// Offline regression: production OpenCode result conversion and receipt verifier.
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import test from 'node:test'
const here=dirname(fileURLToPath(import.meta.url))
const base=resolve(process.argv[2]||join(here,'../codex-marketplace/plugins/protokol-smeny'))
const bridge=resolve(process.argv[3]||join(here,'../.opencode/plugins/huki-claude/index.js'))
const code=readFileSync(bridge,'utf8').replaceAll('\r','')
const parent=realpathSync.native(mkdtempSync(join(tmpdir(),'znaem-status-')))
test.after(()=>rmSync(parent,{recursive:true,force:true}))
const root=join(parent,'проект с пробелами')
mkdirSync(join(root,'.protokol'),{recursive:true})
writeFileSync(join(root,'.protokol/nastroyki.json'),JSON.stringify({проект:'Проба',план:'PLAN.md',context7:false}))
writeFileSync(join(root,'PLAN.md'),'# Тест\n- ▶️ Проверить сводку\n')
const extract=(start,end)=>{let a=code.indexOf(start),b=code.indexOf(end,a);assert.ok(a>=0&&b>a);return code.slice(a,b+end.length)}
const shell=vm.runInNewContext([extract('const абсПуть =','\n};'),extract('function текстИз(','\n}'),extract('function ответClaude(','\n}'),
 '(event,папка)=>'+extract('let ответИнструмента = ответClaude(',');').split(' = ')[1].slice(0,-1)].join('\n;'),{resolve,process:{platform:process.platform}})
const lib=k=>import(pathToFileURL(join(base,'scripts/lib',k+'.mjs')))
const {completedSearch}=await lib('trial-event')
const cli=join(base,'scripts/znaem.mjs')
const env={...process.env,HOME:parent,USERPROFILE:parent,CLAUDE_PROJECT_DIR:root,PLUGIN_DATA:join(parent,'data'),CODEX_HOME:join(parent,'.codex')}
delete env.PROTOKOL_ZNAEM_BIN
const run=spawnSync(process.execPath,[cli,'сводку'],{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:15000})
assert.equal(run.status,0,run.stderr)
const stdout=run.stdout
const command='node "'+cli.replaceAll('\\','/')+'" "сводку"'
const search=response=>completedSearch({tool_name:'Bash',cwd:root,tool_input:{command},tool_response:response},root)
const event=(result,envelope={})=>shell({tool:'shell',input:{command},status:'completed',result,...envelope},root)
test('successful shell search retains the original receipt',()=>{
 assert.equal(search({stdout,exit_code:0}),true)
 assert.equal(search({stdout,exit_code:7}),false)
 assert.equal(search(event(stdout)),true)
 assert.equal(search(event({output:stdout,metadata:{status:'completed',exit:0}})),true)
 assert.equal(search(event({output:'',exit_code:0})),false)
 assert.equal(search(event({output:stdout,exit_code:0})),true)
 assert.equal(search(event({output:stdout,running:true})),false)
 assert.equal(search(event(stdout,{running:true})),false)
 assert.equal(event({output:stdout,metadata:{exit:7}}).exit_code,7)
 assert.equal(search(event(stdout,{sessionID:'ses_123',status:'completed'})),true)
 assert.equal(search(event({output:stdout,exitCode:0,signal:null})),true)
 for(const flag of [{exitCode:null,signal:'SIGTERM'},{exitCode:null,signalCode:'SIGKILL'},
   {metadata:{exit:null,signal:'SIGINT'}},{exitCode:null},{signal:'SIGINT'},{signalCode:'SIGTERM'},
   {metadata:{aborted:true}},{killed:true},{exit_code:0,signal:'SIGTERM'}]){
   assert.equal(search(event({output:stdout,...flag})),false,JSON.stringify(flag))
   assert.equal(search(event(stdout,flag)),false,JSON.stringify(flag))
 }
})
const errors=[{exit_code:7},{exitCode:1},{code:2},{exit:3},{error:'failed'},{success:false},{ok:false},{interrupted:true},{cancelled:true},{timed_out:true},{status:'running'},{metadata:{exit:1}},{metadata:{status:'running'}},{metadata:{exitCode:1}},{pending:true},{session_id:1},{sessionId:1},{isError:true},{timedOut:true},{metadata:{state:'failed'}},{metadata:{state:'running'}},{metadata:{exit:1},exitCode:0}]
for(const flag of errors)test('reject shell outcome '+JSON.stringify(flag),()=>{
 assert.equal(search(event({output:stdout,...flag})),false)
 if(!('sessionId' in flag||'session_id' in flag))assert.equal(search(event(stdout,flag)),false)
})
test('same id counted once and independent ids retained',async()=>{
 const log=await lib('uchet'),id='search-test-1'
 for(const kind of ['поиск','испытание']){
   const add=n=>log.записатьДействие(root,id,kind,'local',{nativeCall:'exec-00000000-0000-0000-0000-00000000000'+n,verified:true})
   add(1);add(1);add(2)
   assert.equal(log.прочестьУчёт(root,id).filter(x=>x.вид===kind).length,2)
 }
})
