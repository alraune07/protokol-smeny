// Observe one local Codex turn. No command strings, outputs, prompts or tokens on disk.
import * as fs from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {nativeJobs,publish,project,readTurn} from './background-work.mjs';

const here=fileURLToPath(import.meta.url);
const dir=join(homedir(),'.config/protokol-smeny');
const valid=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s);
function args(input){
 const {cwd,session_id:sid,turn_id:turn}=input;
 if(!valid(sid)||!valid(turn)||!project(cwd)||input.agent_id||input.permission_mode==='plan')return;
 if(resolve(dir).toLowerCase()!==fs.realpathSync.native(dir).toLowerCase())return;
 const key=createHash('sha256').update(sid+turn).digest('hex');
 return join(dir,'watch-'+key+'.pid');
}
export function arm(input) {
 if(input.hook_event_name!=='PreToolUse'||!['Bash','exec_command'].includes(input.tool_name))return;
 const flag=args(input);
 if(!flag||fs.existsSync(flag))return;
 const child=spawn(process.execPath,[here,input.session_id,input.turn_id],{
   cwd:input.cwd,windowsHide:true,detached:true,stdio:'ignore',shell:false,
   env:{SYSTEMROOT:process.env.SYSTEMROOT,USERPROFILE:homedir(),HOME:homedir(),CODEX_HOME:process.env.CODEX_HOME||join(homedir(),'.codex')}
 });
 child.on('error',()=>{});
 child.unref();
}
async function run(){
 const [sid,turn]=process.argv.slice(2),cwd=process.cwd();
 const input={cwd,session_id:sid,turn_id:turn},p=project(cwd);
 const flag=args(input);
 if(!flag)return;
 const {строкиСвоегоОкна:own}=await import('../../hooks/codex-huk.mjs');
 const first=own(input);if(!first)return;
 const fd=fs.openSync(flag,'wx',0o600);
 fs.writeFileSync(fd,String(process.pid));fs.closeSync(fd);
 let timer,watch,guard,stopped=false,prev='',retries=0,last=Date.now();
 function close(){
   if(stopped)return;
   stopped=true;clearTimeout(timer);clearInterval(guard);watch?.close();
   try{fs.unlinkSync(flag)}catch{}
 }
 function observe(){
  if(stopped)return;
  try{
   if(project(cwd)!==p)return close();
   const log=own({...input,transcript_path:first.путь});
   if(!log)return close();
   const lines=readTurn(log,turn);
   if(log.строки.some(l=>/^.{0,110}"type":"turn_context"/.test(l))&&!lines.length)return close();
   const live=nativeJobs(lines,sid,turn);
   let done=live.stop;
   for(const line of lines.slice(-60)){
    if(!/turn_context|task_complete|turn_cancelled|turn_aborted/.test(line))continue;
    let r;try{r=JSON.parse(line)}catch{continue}
    const q=r.payload??{};
    if(r.type==='turn_context')done=q.turn_id!==turn;
    if(r.type==='event_msg'&&q.turn_id===turn&&['task_complete','turn_aborted','turn_cancelled'].includes(q.type))done=true;
   }
   const key=JSON.stringify(live.events);
   if(key!==prev){
    if(publish(p,'Codex',sid,live.events)===false){
     if(++retries<=16&&!timer)timer=setTimeout(()=>{timer=null;observe()},500);
     if(retries<=16)return;
    }else{prev=key;retries=0}
   }
   if(done)close();
  }catch{close()}
 }
 try{
  watch=fs.watch(first.путь,()=>{
    last=Date.now();
    if(!timer)timer=setTimeout(()=>{timer=null;observe()},700);
  });
  watch.on('error',close);
  const started=Date.now();
  guard=setInterval(()=>{if(project(cwd)!==p||Date.now()-last>7200000||Date.now()-started>43200000)close()},60000);
  observe();
 }catch{close()}
}
if(process.argv[1]&&resolve(process.argv[1])===here)run().catch(()=>{});
