#!/usr/bin/env node
import {включитьЧистыйВывод} from "./lib/chistka.mjs";
включитьЧистыйВывод();
// Print the expected name and binding. A successful --check validates the
// supplied plan, never the truth of an author's assertion or a later release.
import {researchRoot} from './lib/research-events.mjs';
import {enrolled} from './lib/review-pair.mjs';
import {probeTemplate} from './lib/trial-event.mjs';
import {probeKey,beforeKey,checkBeforeEdit,trialHeader} from './lib/before-edit.mjs';
import {readFileSync} from 'node:fs';
import {началоХода,прочестьУчёт} from './lib/uchet.mjs';
import {найтиНастройки} from './lib/nastroyki.mjs';
import {join} from 'node:path';
try{
 const n=найтиНастройки(process.cwd());
 if(!enrolled(process.cwd())||n.ошибка)throw Error('Нужен зарегистрированный проект.');
 const root=n.корень??process.cwd(),state=researchRoot(root);
 const [session,...args]=process.argv.slice(2);
 const flags=args.filter(x=>x.startsWith('--'));
 if(flags.length>1||flags.some(x=>!['--header','--check','--template','--probe-key'].includes(x)))throw Error('Укажите один режим работы');
 if(args.includes('--template')){process.stdout.write(probeTemplate+'\n');process.exit(0)}
 const files=args.filter(x=>!['--check','--header','--probe-key'].includes(x));
 const start=началоХода(state,session),events=прочестьУчёт(state,session);
 const input={root,session,start,events,files};
 const {project,research,dir,files:targets}=beforeKey(input);
 if(args.includes('--header')||args.includes('--probe-key')){
   const record=JSON.parse(readFileSync(0,'utf8'));
   if(record.research!==research)throw Error('Нужна актуальная карточка опыта.');
   console.log(args.includes('--probe-key')?probeKey(record):trialHeader(record));
 }else if(args.includes('--check')){
   const error=checkBeforeEdit(input);if(error)throw Error(error);
   console.log('Материалы пробы соответствуют указанным файлам и текущему поручению.');
 }else{
   console.log(JSON.stringify({receipt:join(dir,research+'.json'),trial:join(dir,research+'.trial.txt'),
     header:'--header < plan.json',
     binding:{schema:1,project,session,start,research,files:targets}},null,2));
 }
}catch(e){console.error(e.message);process.exitCode=1}
