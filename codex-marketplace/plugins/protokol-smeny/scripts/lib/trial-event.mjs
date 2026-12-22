// The hook observes only an explicit test command. It never runs project code.
import {createHash} from 'node:crypto';
import {записатьДействие} from './uchet.mjs';
import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {isAbsolute,relative,resolve,join} from 'node:path';
export const probeTemplate="import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {readFileSync} from 'node:fs';\nimport {createHash} from 'node:crypto';\nimport {fileURLToPath} from 'node:url';\nconst file=fileURLToPath(import.meta.url);\nconst base=file.slice(0,-10);\nconst stamp=data=>createHash('sha256').update(data).digest('hex');\ntest('compare two inputs on a copy',async()=>{\n const code=readFileSync(base+'.model.mjs');\n const cases=readFileSync(base+'.cases.json');\n const pair=JSON.parse(cases);assert.ok(Array.isArray(pair));assert.equal(pair.length,2);const [original,changed]=pair;\n assert.notDeepStrictEqual(original,changed);\n const url=new URL('./'+file.split(/[\\\\/]/).at(-1).slice(0,-10)+'.model.mjs',import.meta.url);\n const {default:probe}=await import(url);\n const a=await probe(original),b=await probe(changed);\n assert.equal(typeof a,'string');\n assert.equal(typeof b,'string');\n assert.notEqual(a,b);\n url.search='reverse';\n const {default:repeat}=await import(url);\n const [first,second]=JSON.parse(cases);\n assert.equal(await repeat(second),b);\n assert.equal(await repeat(first),a);\n assert.ok(a.trim()&&b.trim()&&!/[\\r\\n]/.test(a+b));\n assert.equal(stamp(readFileSync(base+'.model.mjs')),stamp(code));\n assert.equal(stamp(readFileSync(base+'.cases.json')),stamp(cases));\n console.log('COPY '+stamp(code)+' '+stamp(cases));\n console.log('CONTROL '+a);\n console.log('OBSERVED '+b);\n});";
function sample(path){
 if(!isAbsolute(path)||path.startsWith('//')||path.startsWith('\\'))throw Error('local test required');
 const st=lstatSync(path);
 if(!st.isFile()||st.nlink!==1||st.size>262144||relative(realpathSync.native(path),path))throw Error('bad test input');
 return readFileSync(path);
}
export const transcript=text=>text.replaceAll('\r\n','\n').trim();
export const digest=text=>createHash("sha256").update(transcript(text)).digest("hex");
export function observedTrial(input){
 const {tool_name:tool,tool_input:t,tool_response:r}=input;
 if(!['Bash','PowerShell'].includes(tool)||input.error||!r||r.error||r.isError||r.interrupted||
    r.session_id!=null||r.ok===false||[r.exit_code,r.exitCode,r.code].some(c=>c!=null&&c!==0))return;
 if(![r.exit_code,r.exitCode,r.code].includes(0)&&r.ok!==true&&!(typeof r.stdout==='string'&&r.interrupted===false&&r.stderr===''))return;
 const m=/^node(?:\.exe)? --test --test-reporter=tap (?:"([^"\r\n$]+)"|'([^'\r\n]+)'|([^\s"'`$]+))$/i.exec(t?.command?.trim());
 if(!m)return;
 const path=m[1]??m[2]??m[3];
 if(/[;&|<>`]/.test(path)||path.startsWith('-'))return;
 const id=/(?:^|[\\/])([a-f0-9]{64})\.probe\.mjs$/.exec(path)?.[1];
 const text=r.stdout??r.output;
 if(!id||typeof text!=='string'||text.length>220000)return;
 const out=transcript(text);
 if(!out.startsWith("TAP version 13\n")||!/^ok \d+ - /m.test(out)||/^not ok /m.test(out)||
   !/^# pass [1-9]\d*$/m.test(out)||!/^# fail 0$/m.test(out)||!/^# cancelled 0$/m.test(out))return;
 try{
  if(transcript(sample(path).toString('utf8'))!==probeTemplate)return;
  const stamp=bytes=>createHash('sha256').update(bytes).digest('hex');
  const model=sample(path.slice(0,-10)+'.model.mjs');
  const cases=sample(path.slice(0,-10)+'.cases.json');
  const lines=out.split('\n'),take=p=>lines.filter(x=>x.startsWith(p));
  const result=take('# OBSERVED '),control=take('# CONTROL ');
  if(take('# COPY ').length!==1||!lines.includes('# COPY '+stamp(model)+' '+stamp(cases))||
    result.length!==1||control.length!==1||result[0].slice(11)===control[0].slice(10)||
    !lines.includes('# tests 1')||!lines.includes('# pass 1')||!lines.includes('ok 1 - compare two inputs on a copy'))return;
  return {plan:id,outputHash:digest(out)};
 }catch{return}
}
export function recordTrial(input,root,session){
 const trial=observedTrial(input);
 if(trial)записатьДействие(root,session,'испытание','node --test',trial);
}

// Native PostToolUse is emitted after completion. For Codex require the
// exit status. Claude/OpenCode also expose the completed stdout envelope.
export function completedSearch(input,root){
 const r=input.tool_response;
 if(!r||input.error||r.isError||r.error||r.ok===false||r.interrupted||r.session_id!=null||
    [r.exit_code,r.exitCode,r.code].some(c=>c!=null&&c!==0))return false;
 const out=r.stdout??r.output;
 if(typeof out!=='string'||!out.trim()||(![r.exit_code,r.exitCode,r.code].includes(0)&&
    r.ok!==true&&!(typeof r.stdout==='string'&&r.interrupted===false&&r.stderr==='')))return false;
 const c=String(input.tool_input?.command??'').trim();
 const m=/^node(?:\.exe)?[ \t]+(?:"([^"\r\n$]+)"|'([^'\r\n]+)'|([^\s"'`$]+))[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"']+))$/iu.exec(c);
 if(!m||!isAbsolute(root??'')||(m[6]&&!/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(m[6])))return false;
 const query=(m[4]??m[5]??m[6]).trim();
 if(!/[\p{L}\p{N}]/u.test(query)||query.startsWith('-')||/[;&|<>`$]/u.test(query))return false;
 try{
  const cwd=input.tool_input?.workdir??input.tool_input?.cwd??input.cwd;
  if(!isAbsolute(cwd??'')||relative(realpathSync.native(cwd),realpathSync.native(root)))return false;
  const path=resolve(cwd,m[1]??m[2]??m[3]);
  const portable=fileURLToPath(new URL('../znaem.mjs',import.meta.url));
  const candidates=[portable,join(root,'scripts','znaem.mjs'),join(root,'scripts','znaem-sonentis.mjs')];
  return candidates.some(p=>!relative(path,p))&&!relative(path,realpathSync.native(path))&&lstatSync(path).isFile();
 }catch{return false}
}
