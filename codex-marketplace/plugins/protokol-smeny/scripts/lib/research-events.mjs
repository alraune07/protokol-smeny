// Event adapter for enrolled clients whose native hooks replace scripts/hook.
import {completedSearch,recordTrial} from './trial-event.mjs';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {realpathSync} from 'node:fs';
import {найтиНастройки} from './nastroyki.mjs';
import {видДействия,началоХода,начатьХод,записатьДействие} from './uchet.mjs';
import {судить} from './zamok.mjs';
import {целиКода,судитьМир} from './mir.mjs';
import {researchProfile} from './review-pair.mjs';
import {docsLibrary} from './python-reference.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
export function researchRoot(root,home=homedir()){
 const p=realpathSync.native(root);
 const n=найтиНастройки(p);
 if(n.есть)return n.корень;
 return join(home,'.config/protokol-smeny/research',hash(process.platform==='win32'?p.toLowerCase():p));
}
export function eventForLine(input,register,home=homedir()){
 const {cwd,session_id:id,hook_event_name:event}=input;
 if(researchProfile(cwd)!=='external')return;
 const root=realpathSync.native(cwd),state=researchRoot(root,home);
 const tool=input.tool_name,t=input.tool_input??{},r=input.tool_response;
 const write=event==='PreToolUse'&&целиКода(input).length&&судить(input,root,{});
 if(!/^[a-z0-9_-]{8,80}$/i.test(id??''))return write?'Не определён сеанс проверки опыта':null;
 if(event==='UserPromptSubmit'){if(!началоХода(state,id)||!statusOnly(input.prompt)||input.attachments?.length||input.images?.length)начатьХод(state,id);return}
 if(event==='PostToolUse'&&!input.error&&!r?.isError&&!r?.error&&!r?.interrupted&&(r?.exit_code==null||r.exit_code===0)){
   const docs=/^mcp__context7__/i.test(tool)?docsLibrary(tool,t,r):'';
   if(docs)записатьДействие(state,id,'справочник',docs,{docs});
   recordTrial(input,state,id);
   const kind=видДействия(input,root,{});
   if(kind==='поиск'&&completedSearch(input,root))записатьДействие(state,id,'поиск','local', {verified:true,...(/^(?:exec-[a-f0-9-]{36}|(?:call_|toolu_|tool_)[a-z0-9_-]{6,160})$/i.test(input.tool_use_id??"")?{nativeCall:input.tool_use_id}:{}),queryHash:hash(String(t.command??''))});
   if(kind==='правка'&&целиКода(input).length)записатьДействие(state,id,'правка','code',{код:true});
   if(tool==='WebFetch'&&r?.ok===true&&typeof r.content==='string'&&r.content.trim()&&!r.redirected&&
     [r.status,r.statusCode,r.code].every(x=>x==null||/^2\d\d$/.test(String(x)))){
     try{
       const u=new URL(t.url);
       if(u.protocol==='https:'&&!u.username&&!u.password&&[r.url,r.finalUrl].every(x=>x==null||new URL(x).href===u.href))
        записатьДействие(state,id,'мир','WebFetch',{sourceHash:hash(u.href)});
     }catch{}
   }
 }
 if(register&&event==='PreToolUse'&&началоХода(state,id))register(input,state);
 if(!write)return;
 if(!началоХода(state,id))return 'ДО ПРАВКИ: сначала начни поручение в этом сеансе и сверь источники.';

 return судитьМир(input,root,{context7:false,pythonContext7:true},id,true,state);
}


export function statusOnly(value){
 return typeof value==="string" && /^(?:как дела|как ид[её]т работа|что по статусу|как продвигается работа|на каком этапе|что с прогрессом|какой статус|как успехи|где мы|что происходит|статус)\s*\?+$/iu.test(value.trim());
}
