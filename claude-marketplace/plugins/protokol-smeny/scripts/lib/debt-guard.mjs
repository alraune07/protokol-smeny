// Read-only. The host supplies the last accepted snapshot independently of
// the changed checkout. Do not advance it on an error, a warning or a dry run.
// The host verifies evidence (including semantic table statuses), completeness
// of the manifest and display titles. This comparison checks transitions and
// visible keys, not natural-language truth. An initial baseline or a changed
// document inventory requires separate host review. Supply only applicable
// decisions, never the entire approval history.
// Prior work: GitHub Projects "Adding items automatically" excludes unchanged
// history. Compare the union of historical IDs, not the two latest counts.
import {createHash} from 'node:crypto';
const hash=s=>createHash('sha256').update(s).digest('hex');
const norm=s=>s.normalize('NFC').replace(/\s+/gu,' ').trim();
const valid=s=>typeof s==='string' && s===norm(s) && s.length>0 && s.length<=250 && !/[\p{C}]/u.test(s);
const digest=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const id=/^[\p{L}]{1,12}-?\d{1,9}[\p{L}]?$/u;
const item=/^\s*[-+*]\s+\[([ xX~])\]\s*(?:[🟠✅⚪🔴🟡🟢❔⏳]\s*)*([\p{L}]{1,12}-?\d{1,9}[\p{L}]?)(?=[\s·)]|[.:](?:\s|$)|$)/u;
const evidence=/\(улика:\s*([^)]+)\)/iu;
const hint=/(?:^|[^\p{L}])(?:долг(?:и|ом)?|остал(?:ось|ись|ся|ась)|оста[её]тся|отложен[оаы]?|не (?:сделан[оаы]?|закрыт[оаы]?|готов[оаы]?|проверен[оаы]?|заверш[её]н[оаы]?|принят[оаы]?|получен[оаы]?|работает)|требуется|доделать|предстоит|первым делом|следующий шаг|TODO|FIXME)(?!\p{L})|^\s*[-+*]\s+\[[ ~]\]/iu;
const sig=(...parts)=>hash(JSON.stringify(parts));
export function auditDebts(input){
  try{return audit(input)}catch{return {ok:false,issues:[{code:'invalid-input'}],snapshot:null}}
}
function audit({project,registers,previous,panel,sources,decisions=[],initial=false}){
  const issues=[], rows=new Map(), docs=new Map(), signals=new Map(), resolved=new Set();
  const occurrences=new Map(), attested=new Set(), residual=new Map();
  const prior=new Map(previous?.active??[]),active=new Map();
  const priorRows=new Map((previous?.rows??[]).map(r=>[JSON.stringify([r.name,r.key]),r]));
  const generation=previous?.checksum??'initial';
  const issue=(code,fields={})=>issues.push({code,...fields});
  function requireValue(ok){if(!ok)throw Error('invalid-input')}
  requireValue(valid(project)&&Array.isArray(registers)&&registers.length&&Array.isArray(sources)&&sources.length&&Array.isArray(decisions));
  const names=new Set();
  function add(doc,role){
    const {name,text}=doc;
    requireValue(valid(name)&&!names.has(name)&&typeof text==='string'&&!text.includes('\0'));
    names.add(name);
    if(!text.trim())issue('empty-source',{name});
    const lines=text.replace(/^\uFEFF/,'').split(/\r\n?|\n/);
    // Appends preserve earlier context. Inserting a record in the middle
    // deliberately rechecks later records, since their context can change.
    let prefix=sig(project,name,role),parent='',section='';
    let structure=sig('structure',project,name,role);
    const parents=[];
    const contexts=lines.map(raw=>{
      if(/^\s*#+\s/u.test(raw))parent='';
      const owner=raw.match(item)?.[2]??raw.match(/^\s*\|\s*([\p{L}]+-?\d+[\p{L}]?)\s*\|/u)?.[1];
      // Include order, indentation, all enclosing headings and intervening
      // prose. Edits to one sibling's state should not change other tickets.
      if(raw.trim())structure=sig(structure,owner?[owner,raw.match(/^\s*/u)[0]]:raw);
      const depth=raw.match(/^[\t ]*/u)[0].replace(/\t/g,'    ').length;
      if(raw.trim())while(parents.length&&parents.at(-1).depth>=depth)parents.pop();
      section=sig(structure,parents.at(-1)?.path??'');
      if(raw.trim())parents.push({depth,path:sig(section,raw)});
      if(owner)parent=owner;
      prefix=sig(prefix,raw);
      return {prefix,section,parent};
    });
    docs.set(name,{role,lines,contexts});
    residual.set(name,[]);
  }
  for(const doc of registers)add(doc,'register');
  for(const doc of sources)add(doc,'source');
  // An approval for a proposed transition belongs to the exact pair
  // (accepted manifest, proposed documents), including free-form conditions.
  const proposal=sig(generation,registers.map(({name,text,entries,scope})=>[name,hash(text.replace(/\r\n?/g,"\n")),entries,scope]),
    sources.map(({name,text})=>[name,hash(text.replace(/\r\n?/g,"\n"))]));
  function addRow(name,line,key,label,closed,proof,scope='debt'){
    const comparable=s=>norm(s).toLowerCase().replace(/[\p{P}\p{S}\p{C}\s]+/gu,'');
    label=label.replace(/^[.:\s·)]+/u,'');
    requireValue(['debt','defect','internal'].includes(scope));
    const k=JSON.stringify([name,key]);
    if(!valid(key)||!id.test(key)||!/[\p{L}\d]/u.test(label)||comparable(label)===comparable(key))issue('bad-entry',{name,line});
    if(rows.has(k)){issue('duplicate',{name,line,key});return}
    if(closed&&(!proof||/^(?:нет|todo|потом|tbd|null|none|n\/a|false|нет данных|#?0+)$/iu.test(norm(proof))||
      /^(?:нет|открыт|не |ожида|без |n a(?: |$)|todo|tbd)/iu.test(norm(proof.replace(/[^\p{L}\d]+/gu,' ')))||
      /^(?:нет|todo|потом|tbd|null|none|na|false|нетданных|0+)$/u.test(comparable(proof))||
      comparable(proof)===comparable(key)||comparable(proof)===comparable(label)||
      !/[\p{L}1-9]/u.test(proof)||norm(proof).length<2))issue('missing-proof',{name,line,key});
    const raw=docs.get(name).lines[line-1];
    const old=priorRows.get(k);
    const identity=sig(project,name,key,norm(label),scope,raw,docs.get(name).contexts[line-1].section,closed,proof??null);
    let revision=old?.revision??1;
    if(old&&sig(identity,revision)!==old.fingerprint)revision++;
    rows.set(k,{name,key,scope,line,closed,revision,fingerprint:sig(identity,revision),proof:closed&&proof?hash(norm(proof)):null});
  }
  function signal(name,line,raw){
    const textId=sig(project,name,norm(raw));
    const count=(occurrences.get(textId)??0)+1;
    occurrences.set(textId,count);
    const identity=sig(textId,count,docs.get(name).contexts[line-1].prefix,line);
    const key=prior.get(identity)??sig('appeared',generation,identity);
    active.set(identity,key);
    if(!signals.has(key))signals.set(key,{name,line,signal:key});
  }
  function other(name,line,raw){
    if(!raw.trim())return;
    if(hint.test(raw)||/(?:^|\s)[\p{L}]{1,6}-\d+(?:\s|$)|(?:проверить|не испытан|восстановить|сверить|нужно|исправить|починить|необходимо)/iu.test(raw))
      signal(name,line,raw);
    else {
      const {section,parent}=docs.get(name).contexts[line-1];
      residual.get(name).push([line,raw,section,parent]);
    }
  }
  for(const doc of registers){
    const {name,entries}=doc;
    const before=rows.size;
    if(entries!==undefined){
      // A project-specific parser may supply the meaning of table columns.
      requireValue(Array.isArray(entries));
      for(const row of entries){
        requireValue(Number.isInteger(row.line)&&row.line>0&&row.line<=docs.get(name).lines.length&&
          typeof row.closed==='boolean'&&typeof row.label==='string'&&(!row.closed||typeof row.proof==='string'));
        const original=docs.get(name).lines[row.line-1];
        const first=original.split('|')[1]?.trim();
        const content=norm(original.split('|').slice(2).join('|'));
        if(!original.trimStart().startsWith('|')||first!==row.key||row.key===norm(row.label)||!content.includes(norm(row.label))||
          (row.closed&&!content.includes(norm(row.proof))))issue('adapter-mismatch',{name,line:row.line});
        addRow(name,row.line,row.key,row.label,row.closed,row.proof,row.scope??doc.scope);
      }
    }
    const covered=new Set((entries??[]).map(x=>x.line));
    if(covered.size!==(entries??[]).length)issue('duplicate-line',{name});
    for(const [idx,raw] of docs.get(name).lines.entries()){
      const line=idx+1;
      // GFM 5.3: [] in prose is not a task marker. Keep malformed
      // list starts and adjacent ticket identifiers visible to the audit.
      const syntax=raw.replace(/\[\](?!\s*(?:[*_~`🟠✅⚪🔴🟡🟢❔⏳]\s*)*[\p{L}]+-?\d)/gu,(token,index)=>{
        const left=raw.slice(0,index).trimEnd();
        if(!left||/(?:[-+*•]|\d+[.)])$/u.test(left))return token;
        const tail=raw.slice(index+2);
        // Keep malformed list entries. In plain prose, an empty property
        // followed by another array identifier is a pair of examples.
        if(!covered.has(line)&&!item.test(raw)&&/[=:]$/u.test(left)&&/^\s+(?:и|and)\s+[\p{L}_][\p{L}\d_]*\[\]\s*$/iu.test(tail))return '';
        if(!covered.has(line)&&!item.test(raw)&&/[\p{L}\d_]$/u.test(raw[index-1])&&/^[,.;]/u.test(tail))return '';
        if(/[=:,(«]$/u.test(left)&&/^\s*(?:$|[|.,;)}»])/u.test(tail))return '';
        if(/[\p{L}\d_]$/u.test(raw[index-1])&&/^\s*(?:$|[|.,;)}»])/u.test(tail))return '';
        // GFM §6.3. Two *different* inline examples do not enclose a
        // task between them. Only an actual paired code span can hide [].
        return covered.has(line)&&inCodeSpan(raw,index)?'':token;
      });
      const scan=/^\s*Правила:\s/iu.test(raw)
        ?syntax.replace(/`- \[[ x]\] (?:[🟠🟡] [\p{L}]+-N …|… \(улика: коммит или №\))`/gu,'')
        :syntax;
      const markers=scan.match(/\[\s*(?:[x\u0445~✓✔+-]\s*)?\]/giu)??[];
      const multiple=(raw.match(/\(\s*улика\s*:/giu)??[]).length>1;
      const historical=multiple&&entries?.find(r=>r.line===line&&r.closed&&!r.proof);
      const ref=historical&&JSON.stringify([name,historical.key]);
      const unchanged=ref&&digest(priorRows.get(ref)?.fingerprint)&&priorRows.get(ref).fingerprint===rows.get(ref)?.fingerprint;
      if(unchanged)issue('review-evidence',{name,line});
      if(markers.length>1||(markers.length&&!item.test(raw))||
         (multiple&&!unchanged)||
         (item.test(raw)&&/\[[^\]\n]*\]\s*[*_~\x60\s]*[\p{L}]+-?\d/iu.test(raw.slice(raw.match(item)[0].length)))||
         (item.test(raw)&&/\[[^\]]{0,3}\]\s*(?:[🟠✅⚪🔴🟡🟢❔⏳]\s*)*[\p{L}]+-?\d/iu.test(raw.slice(raw.match(item)[0].length))))
        issue('ambiguous-entry',{name,line});
      if(covered.has(line))continue;
      const m=raw.match(item);
      if(m){
        const body=raw.slice(m[0].length).trim(), proof=body.match(evidence)?.[1];
        if(/\(\s*улика\s*:/iu.test(body)&&!proof)issue('ambiguous-entry',{name,line});
        addRow(name,line,m[2],body.replace(evidence,''),m[1].toLowerCase()==='x',proof,doc.scope);
      }else if(/^\s*[-+*]\s+\[[^\]]?\]|^\s*\|\s*[\p{L}]+-?\d/iu.test(raw)){
        issue('unparsed-entry',{name,line});
      }else other(name,line,raw);
    }
    if(rows.size===before&&doc.allowEmpty!==true)issue('no-entries',{name});
  }
  for(const {name} of sources){
    for(const [idx,raw] of docs.get(name).lines.entries())other(name,idx+1,raw);
  }
  const documents=[...docs].map(([n,d])=>[n,d.role,sig(project,n,residual.get(n))]);
  // An attestation is an explicit, externally reviewed mapping. Never infer
  // a cancellation or a completion from absence or from a close-looking title.
  for(const d of decisions){
    const {signal:key,kind,source,line,quote}=d;
    requireValue(digest(key)&&!attested.has(key)&&valid(source)&&Number.isInteger(line)&&line>0&&
      typeof quote==='string'&&norm(quote).length>=12&&['linked','cancelled','closed','not-debt','amended'].includes(kind));
    attested.add(key);
    if(!docs.get(source)?.lines[line-1]?.includes(quote)){issue('unverified-reference',{signal:key});continue}
    const target=rows.get(JSON.stringify([d.register,d.key]));
    if((kind==='linked'||kind==='amended')&&(!target||target.fingerprint!==d.target||(kind==='linked'&&(target.closed||target.scope==='internal')))){
      issue('unverified-target',{signal:key});continue
    }
    if(kind==='closed'&&(!target?.closed||!target.proof||target.fingerprint!==d.target)){issue('unverified-closure',{signal:key});continue}
    if(kind==='linked'||kind==='closed'||kind==='not-debt'||kind==='cancelled')resolved.add(key);
    else resolved.add(sig(key,kind,d.target));
  }
  const retired=new Set();
  if(initial===true&&previous==null)issue('baseline-required');
  else{
    requireValue(previous?.schema===1&&previous.project===project&&Array.isArray(previous.documents)&&previous.documents.length&&
      Array.isArray(previous.rows)&&Array.isArray(previous.retired)&&Array.isArray(previous.signals)&&Array.isArray(previous.active));
    const {checksum,...unsigned}=previous;
    if(!digest(checksum)||sig(unsigned)!==checksum)issue('corrupt-baseline');
    const seen=new Set();
    const next=new Map(documents.map(([name,,stamp])=>[name,stamp]));
    for(const [name,role,stamp] of previous.documents){
      requireValue(valid(name)&&!seen.has(name)&&digest(stamp)&&['register','source'].includes(role));seen.add(name);
      if(docs.get(name)?.role!==role)issue('source-lost',{name});
      else if(next.get(name)!==stamp){
        const token=sig('text-change',proposal,name,stamp,next.get(name));
        if(!resolved.has(token))issue('unreviewed-text',{name,signal:token});
      }
    }
    for(const name of names)if(!seen.has(name))issue('new-document',{name});
    for(const k of previous.retired){requireValue(typeof k==='string');retired.add(k)}
    const oldKeys=new Set();
    for(const old of previous.rows){
      const {name,key,fingerprint}=old,k=JSON.stringify([name,key]),current=rows.get(k);
      requireValue(seen.has(name)&&valid(key)&&digest(fingerprint)&&typeof old.closed==='boolean'&&!oldKeys.has(k));
      oldKeys.add(k);
      requireValue(Number.isSafeInteger(old.revision)&&old.revision>=1&&old.revision<Number.MAX_SAFE_INTEGER);
      if(!current){
        const token=sig(project,'removed',proposal,name,key,old.revision,fingerprint);
        if(!decisions.some(d=>d.kind==='cancelled'&&d.signal===token&&resolved.has(token)))issue('lost',{name,key,signal:token});
        retired.add(k);
      }else if((fingerprint!==current.fingerprint||old.closed!==current.closed||old.proof!==current.proof)){
        const token=sig(project,'changed',proposal,name,key,old.revision,fingerprint,old.closed,old.proof,current.fingerprint,current.closed,current.proof);
        if(!resolved.has(sig(token,'amended',current.fingerprint)))issue('changed',{name,key,signal:token,target:current.fingerprint});
      }
    }
    for(const [k,r] of rows)if(!oldKeys.has(k)){
      const reason=r.closed||r.scope==='internal'?'new-hidden':'new-entry';
      const token=sig(project,reason,proposal,r.name,r.key,r.fingerprint,r.closed,r.proof);
      if(!resolved.has(sig(token,'amended',r.fingerprint)))issue(reason,{name:r.name,key:r.key,signal:token,target:r.fingerprint});
    }
    requireValue(previous.active.length===prior.size&&previous.signals.length===prior.size);
    for(const [identity,s] of prior){
      requireValue(digest(identity)&&digest(s));
      if(!signals.has(s)){
        const token=sig('disappeared',proposal,s);
        if(!resolved.has(token))issue('signal-lost',{signal:token,previous:s});
      }
    }
  }
  for(const k of retired)if(rows.has(k))issue('reused',{name:rows.get(k).name,key:rows.get(k).key});
  for(const s of signals.values())if(!resolved.has(s.signal))issue('review-source',s);
  const open=[...rows.values()].filter(r=>!r.closed&&r.scope!=='internal');
  if(panel!==undefined){
    requireValue(panel.project===project&&Array.isArray(panel.open)&&Number.isSafeInteger(panel.total));
    const closedKeys=new Set();
    const allKeys=new Set([...rows.values()].map(r=>r.key));
    for(const x of panel.additional??[])if(allKeys.has(x.key))issue('panel-key-conflict',{name:x.name,key:x.key});
    for(const {name,key,scope='debt'} of panel.shownClosed??[]){
      const k=JSON.stringify([name,key]),item=rows.get(k);
      if(closedKeys.has(k)||!item?.closed||item.scope!==scope)issue('panel-wrong-closure',{name,key});
      closedKeys.add(k);
    }
    if(panel.partial!==undefined&&panel.partial!==false)issue('panel-partial');
    const expected=new Set(open.map(r=>JSON.stringify([r.name,r.key,r.scope])));
    if(panel.total!==expected.size||panel.open.length!==expected.size)issue('count-mismatch');
    for(const {name,key,scope='debt'} of panel.open)if(!expected.delete(JSON.stringify([name,key,scope])))issue('panel-extra',{name,key});
    for(const k of expected){const [name,key]=JSON.parse(k);issue('panel-missing',{name,key})}
  }else issue('panel-unchecked');
  const snapshot={schema:1,project,generation,documents,rows:[...rows.values()],retired:[...retired],signals:[...signals.keys()],active:[...active]};
  snapshot.checksum=sig(snapshot);
  return {ok:issues.length===0,issues,snapshot};
}
function inCodeSpan(raw,index){
 const start=raw.lastIndexOf('|',index)+1,end=raw.indexOf('|',index);
 raw=raw.slice(start,end<0?undefined:end);index-=start;
 if(/\\\x60/u.test(raw))return false;
 let open=0;
 for(const mark of raw.matchAll(/\x60+/gu)){
   if(mark.index+mark[0].length<=index){
     if(!open)open=mark[0].length;
     else if(open===mark[0].length)open=0;
   }else if(!open)return false;
   else if(mark[0].length===open)return true;
 }
 return false;
}
