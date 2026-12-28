import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const libraryNames = { PIL: "Pillow", cv2: "OpenCV", yaml: "PyYAML", bs4: "beautifulsoup4",
  sklearn: "scikit-learn", dateutil: "python-dateutil", dotenv: "python-dotenv",
  pydub: "pydub", Crypto: "pycryptodome", skimage: "scikit-image", fitz: "PyMuPDF",
  docx: "python-docx", serial: "pyserial", win32com: "pywin32" };
const inside = (parent, path) => {
  const part = relative(parent, path);
  return !isAbsolute(part) && part !== ".." && !part.startsWith(".." + sep);
};
const cleanPath = path => String(path).replace(/^["']|["']$/g, "");
const same = (left, right) => relative(left, right) === "";
const local = (name, file, root, proposed) => {
  let folder = dirname(file);
  while (inside(root, folder)) {
    for (const base of [folder, join(folder, "src"), join(folder, "lib")]) {
      const file = join(base, name + ".py");
      const directory = join(base, name);
      if (proposed.some(p => same(p, file) || inside(directory, p))) return true;
      if ([file,join(directory,"__init__.py"),directory].some(path => existsSync(path))) return true;
    }
    if (same(root,folder)) break;
    folder = dirname(folder);
  }
  return false;
};

function patchText(command, file, cwd) {
  let action = "", anchor = "", hunks = [], hunk = [];
  const pending = () => { if(hunk.length) hunks.push({anchor, lines:hunk}); hunk=[]; };
  for (const line of command.split(/\r?\n/)) {
    const header = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/.exec(line);
    if (header && header[1]!=="Move to" || line==="*** End Patch") {
      if(action)break;
      if(header && same(resolve(cwd,header[2]),file))action=header[1];
    }else if(action && line.startsWith("@@")){
      pending();
      anchor=line.slice(2).trim();
    }else if(action && line==="")hunk.push(" ");
    else if(action && /^[ +\-]/.test(line))hunk.push(line);
  }
  pending();
  if(action==="Add File") return [hunks.flatMap(h=>h.lines.filter(l=>l[0]==="+").map(l=>l.slice(1))).join("\n")];
  if(action!=="Update File")return [];
  try{
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>512*1024||!same(file,realpathSync(file)))return [];
    const before=readFileSync(file,"utf8").replace(/\r\n/g,"\n");
    const updated=before.split("\n");
    let cursor=0;
    for (const {anchor,lines} of hunks) {
      const old=lines.filter(line=>line[0]!=="+").map(line=>line.slice(1));
      const fresh=lines.filter(line=>line[0]!=="-").map(line=>line.slice(1));
      if(anchor){
        const marked=updated.findIndex((line,i)=>i>=cursor && line.trim()===anchor);
        if(marked>=0)cursor=marked+1;
      }
      const findContext = normalize => updated.findIndex((_,i) =>
        i>=cursor && i+old.length<=updated.length &&
        old.every((line,j)=>normalize(line)===normalize(updated[i+j])));
      let index=old.length ? findContext(line=>line) : cursor;
      if(index<0)index=findContext(line=>line.trimEnd());
      if(index<0)index=findContext(line=>line.trim());
      if(index<0)return [];
      updated.splice(index,old.length,...fresh);
      cursor=index+fresh.length;
    }
    return [updated.join("\n"),before];
  }catch{return [];}
}

function notebook(source){
  try{
    const data=JSON.parse(source);
    if(Array.isArray(data.cells))return data.cells.filter(cell=>cell.cell_type==="code")
      .map(cell=>Array.isArray(cell.source)?cell.source.join(""):cell.source).join("\n\n");
  }catch{ /* Not a notebook document. A cell edit can contain raw Python. */ }
  return source;
}

function literalWrites(code,file,cwd){
  const texts = [];
  const heredocs = [];
  const masked = code.replace(/@(['"])\r?\n([\s\S]*?)\r?\n\1@(?=\s|$)/g,(_match,_quote,text)=>{
    const index=heredocs.push(text)-1;
    return "\u0001"+index+"\u0002";
  });
  const target = raw => typeof raw==="string" && same(resolve(cwd,raw),file);
  const literal = token => {
    if (!token) return;
    const here = /^\u0001(\d+)\u0002$/.exec(token);
    if (here) return heredocs[Number(here[1])];
    if (token.startsWith("'")) return token.slice(1,-1).replaceAll("''","'");
    if (token.startsWith('"') && !/[$`]/.test(token)) return token.slice(1,-1);
    if (!/[$@"'`]/.test(token)) return token;
  };
  const writer = /(?:^|[;\r\n])\s*(?:('(?:''|[^'])*'|"[^"\r\n]*"|\u0001\d+\u0002)\s*\|\s*)?(?:Set|Add)-Content\s+((?:'(?:''|[^'])*'|"[^"\r\n]*"|[^;\r\n|'"])+)/gi;
  for (const match of masked.matchAll(writer)) {
    const tokens = match[2].match(/'(?:''|[^'])*'|"[^"]*"|[^\s]+/g) ?? [];
    const positional = [];
    let path, value = match[1];
    for (let i=0; i<tokens.length; i++) {
      const arg = tokens[i];
      if (/^-(?:Path|LiteralPath)$/i.test(arg)) path = tokens[++i];
      else if (/^-Value$/i.test(arg)) value = tokens[++i];
      else if (/^-(?:Encoding|Filter|Include|Exclude|Stream|ErrorAction|WarningAction)$/i.test(arg)) i++;
      else if (!arg.startsWith("-")) positional.push(arg);
    }
    if (!target(literal(path ?? positional.shift()))) continue;
    const body = literal(value ?? positional.shift());
    if (typeof body === "string") texts.push(body);
  }
  for (const match of code.matchAll(/(?:^|[;\n])\s*(?:echo|printf)\s+('([^'\n]*)'|"([^"$`\n]*)")\s*>{1,2}\s*("[^"]+"|'[^']+'|[^;\s|&]+)/g))
    if(target(cleanPath(match[4])))texts.push((match[2]??match[3]).replaceAll("\\n","\n").replaceAll("\\t","\t"));
  for (const match of code.matchAll(/(?:^|[;\n])[^\r\n]*?(?:>{1,2}\s*("[^"]+"|'[^']+'|[^;\s|&]+))\s*<<-?\s*['"]?([A-Za-z_]\w*)['"]?[^\r\n]*\r?\n([\s\S]*?)\r?\n\s*\2(?=\s|$)/g))
    if(target(cleanPath(match[1])))texts.push(match[3]);
  for (const match of code.matchAll(/(?:^|[;\n])[^\r\n]*?<<-?\s*['"]?([A-Za-z_]\w*)['"]?\s*>{1,2}\s*("[^"]+"|'[^']+'|[^;\s|&]+)[^\r\n]*\r?\n([\s\S]*?)\r?\n\s*\1(?=\s|$)/g))
    if(target(cleanPath(match[2])))texts.push(match[3]);
  return texts;
}

function snippets(input,file,cwd) {
  const args = input.tool_input ?? {};
  const code = String(args.command ?? "");
  const book=extname(file).toLowerCase()===".ipynb";
  function previousSource() {
    try {
      const stat=lstatSync(file);
      if (stat.isFile() && stat.size<=512*1024 && same(file,realpathSync(file))) {
        const previous=readFileSync(file,"utf8");
        return book ? notebook(previous) : previous;
      }
    } catch { /* The destination can be a new file. */ }
  }
  if (code.startsWith("*** Begin Patch")) {
    const [after,before]=patchText(code,file,cwd).map(s=>book?notebook(s):s);
    return {text:[after],before};
  }
  if (/^(Bash|PowerShell)$/.test(input.tool_name)) {
    return {text:literalWrites(code,file,cwd).map(s=>book?notebook(s):s),before:previousSource()};
  }
  const edits=Array.isArray(args.edits)?args.edits:[args];
  if(input.tool_name==="Edit" && edits.every(edit=>typeof edit?.old_string==="string" &&
      edit.old_string.length && typeof edit.new_string==="string")){
    try{
      const st=lstatSync(file);
      if(st.isFile() && st.size<=512*1024 && same(file,realpathSync(file))){
        const before=readFileSync(file,"utf8");
        let next=before;
        for(const edit of edits){
          const index=next.indexOf(edit.old_string);
          if(index<0)return {text:[]};
          next=edit.replace_all===true ? next.replaceAll(edit.old_string,()=>edit.new_string) :
            next.slice(0,index)+edit.new_string+next.slice(index+edit.old_string.length);
        }
        return {text:[book?notebook(next):next],before:book?notebook(before):before};
      }
    }catch{ /* The operation itself will decide whether this edit can be applied. */ }
  }
  const sources = [args.content,args.new_string,args.new_source,
    ...(Array.isArray(args.edits) ? args.edits.map(edit=>edit?.new_string ?? edit?.newText) : [])];
  return {text:sources.map(s=>book&&typeof s==="string"?notebook(s):s),before:previousSource()};
}

function imports(sources) {
  const programs = process.platform === "win32" ?
    [[join(homedir(),"AppData/Local/Programs/Python/Python313/python.exe")], ["py","-3"]] : [["python3"]];
  const helper = fileURLToPath(new URL("./python-imports.py",import.meta.url));
  for (const [command,...args] of programs) {
    const result = spawnSync(command,[...args,"-I","-S","-B","-X","utf8",helper],{
      input:JSON.stringify(sources),encoding:"utf8",windowsHide:true,timeout:1400,maxBuffer:16384});
    if (result.status !== 0) continue;
    try {
      const names = JSON.parse(result.stdout);
      if (Array.isArray(names)) return names;
    } catch { /* If the host has no compatible interpreter, do not stop unrelated work. */ }
  }
  return [];
}

export function pythonPackages(input,root,targets) {
  const cwd = resolve(input.tool_input?.workdir ?? input.cwd ?? root);
  const files = targets.map(path=>resolve(cwd,cleanPath(path)));
  const patch = String(input.tool_input?.command ?? "");
  const planned = patch.startsWith("*** Begin Patch") ?
    files.concat([...patch.matchAll(/^\*\*\* (?:Add File|Update File|Move to): (.+)$/gm)].map(m=>resolve(cwd,m[1]))) : files;
  const groups = new Map();
  const roots = sources => {
    const valid=sources.filter(text=>typeof text==="string" && /\b(?:import|__import__|import_module)\b/.test(text));
    if(!valid.length || valid.reduce((n,s)=>n+s.length,0)>512*1024)return [];
    const key=JSON.stringify(valid);
    if(!groups.has(key))groups.set(key,imports(valid));
    return groups.get(key);
  };
  const packages = new Set();
  for (const file of files) {
    if (!inside(root,file) || ![".py",".pyw",".ipynb"].includes(extname(file).toLowerCase())) continue;
    const source = snippets(input,file,cwd);
    const already=new Set(roots([source.before]));
    for (const name of roots(source.text)) {
      if (!already.has(name)&&!local(name,file,root,planned)) packages.add(Object.hasOwn(libraryNames,name)?libraryNames[name]:name);
    }
  }
  return [...packages];
}

export function docsLibrary(tool,args,result) {
  if (!/^(?:mcp__context7__)?query[-_]docs$/i.test(tool ?? "") || !args || !result ||
      result.isError || result.error || result.ok === false) return "";
  const chunks = typeof result === "string" ? [result] :
    Array.isArray(result.content) ? result.content.filter(row=>row?.type==="text").map(row=>row.text) :
    typeof result.content === "string" ? [result.content] : [result.text];
  if (!chunks.some(text=>typeof text==="string" && /(?:\bSource:\s*https?:\/\/|(?:^|\n)```[a-z0-9_-]*\r?\n)/i.test(text) &&
      !/^(?:[\[#!* >-]*\s*)?(?:error\b|an error\b|failed\b|rate limit\b|invalid\b|no documentation\b|library not found\b|unauthori[sz]ed\b|quota\b)/i.test(text.trim()))) return "";
  const library = args.libraryId;
  return typeof library === "string" && /^\/[a-z0-9._-]+\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/i.test(library) ? library : "";
}

export function pythonReferenceMissing(input,root,targets,records) {
  const normalize = name=>name.toLowerCase().replace(/[-_.]+/g,"-");
  const docs = new Set(records.filter(row=>row.вид==="справочник" && row.docs)
    .map(row=>normalize(row.docs.split("/")[2] ?? "")));
  return pythonPackages(input,root,targets).filter(name=>!docs.has(normalize(name)));
}
