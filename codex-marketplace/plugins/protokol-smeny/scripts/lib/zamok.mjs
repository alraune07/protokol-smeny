/**
 * ЗАМОК ПРАВОК ДО ВХОДА (С-128, шаг 4; роль эталона «замок правок до входа»). Судит один вызов инструмента, пока
 * у сессии стоит метка входа. Возвращает причину отказа или null (пропустить).
 *
 * Что держим: правку файлов ВНУТРИ проекта инструментами (Edit, Write, MultiEdit, NotebookEdit, пишущие
 * инструменты MCP) и командами оболочки (Bash, PowerShell), которые пишут, удаляют, двигают, ставят пакеты, меняют
 * git, исполняют код из строки, запускают скрипты проекта или чинят файлы (--fix, --write). Что пускаем: чтение,
 * поиск, проверки (npm test и скрипты test/lint/check без --fix), сам вход и экзамен, запись вне проекта (временная
 * папка — ответы экзамена) и журнал смены, названный в настройках.
 *
 * Мир 28.09: сторож записи обходится оболочкой, если судит только Edit/Write (claude-code #29709); fresh-read-guard
 * ловит sed -i, awk -i inplace, tee и перенаправления; no-nuke и cmdguard режут команду на звенья и снимают обёртки
 * (sudo, timeout, env, nice …); значения ключей обёртки нельзя принимать за имя команды (beaconfolio #217); краткие
 * имена Remove-Item — del, erase, rd, ri, rm, rmdir (справка Microsoft; agent-os #2100 — пропуск ri был дырой).
 *
 * ⚠️ ПРЕДЕЛ, СКАЗАННЫЙ ВСЛУХ. Это узнавание команды по признакам, а не песочница. Против невнимательного агента
 * работает; нарочный обход собранной строкой найдётся всегда — «блоклист команд, пишущих файлы, равносилен запрету
 * всех полных по Тьюрингу интерпретаторов» (claude-code #40408, Р-223 соседей). Настоящий заслон — песочница ОС
 * (их Р-222); разбор деревом tree-sitter-bash — следующий шаг плагина. Сомнение решаем в сторону отказа: ложный
 * отказ до экзамена стоит минуты, пропуск — правки мимо протокола.
 */
import { isAbsolute, resolve } from "node:path";
import { tmpdir } from "node:os";
import { путьВнутриПроекта } from "./chistka.mjs";
import { путьЖурнала as путьЖурналаДокумента } from "./zhurnal.mjs";

const ИНСТРУМЕНТЫ_ФАЙЛОВ = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const ИНСТРУМЕНТЫ_ОБОЛОЧКИ = new Set(["Bash", "PowerShell"]);
/** Инструменты MCP с пишущим словом в имени (mcp__filesystem__write_file и т. п.; ревизор 28.09). */
const MCP_ПИШЕТ = /^mcp__.*(?:write|edit|create|delete|remove|move|rename|mkdir|patch|append|update|put|upload|save)/i;
/** Внутренние инструменты приложения (список задач, итог хода, сессии, окна): файлов проекта не пишут, без пути пропускаются. Остальные MCP без пути — строгая сторона, как прежде (ревизоры 21.10: «не файловое слово» держало бы дыру). */
const MCP_ВНУТРЕННИЙ_ПРИЛОЖЕНИЯ = /^mcp__ccd_(?:turn|session|session_mgmt|view|sidebar|window|settings|pr|host|connectors|directory)__/;
const ПОЛЯ_ПУТИ = ["file_path", "notebook_path", "path", "paths", "destination", "source", "target", "filename", "file", "dir", "directory"];

const норм = (п) => resolve(п).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

function внутри(путь, корень) {
  const п = норм(путь);
  const к = норм(корень);
  return п === к || п.startsWith(к + "/");
}

function путьЖурнала(корень, н) {
  /* Тот же путь, что пишет журнал: внутри проекта (иначе замок разрешал бы «журналом» запись в любой файл диска). */
  const п = н ? путьЖурналаДокумента(корень, н) : ""; /* тот же путь и то же расширение, что у записи журнала */
  return п ? норм(п) : "";
}

/** Тела heredoc — данные, а не команды: «rm» в тексте ответа экзамена не повод держать. */
export function безТелHeredoc(команда) {
  const итог = [];
  let конец = null;
  for (const с of String(команда).split("\n")) {
    if (конец !== null) {
      if (с.replace(/^\t+/, "").trim() === конец) {
        конец = null;
        итог.push(с);
      }
      continue;
    }
    итог.push(с);
    /*
     * Ограничитель heredoc — ИМЯ (буква или «_» первой), а не число: `$((1<<2))` — арифметика, и следующая строка (`git push`)
     * выбрасывалась как «тело» (находка ревизоров 19.10). «<<<» — here-string, не heredoc. «<<» внутри кавычек — текст.
     */
    const м = /(?<!<)<<(?!<)-?\s*(["']?)([A-Za-z_][^\s"'<>;&|()]*)\1/.exec(с);
    if (м) {
      const до = с.slice(0, м.index);
      const вКавычках = (до.match(/'/g) || []).length % 2 === 1 || (до.match(/"/g) || []).length % 2 === 1;
      if (!вКавычках) конец = м[2];
    }
  }
  /* Тело here-string PowerShell (@' … '@, @" … "@) — тоже данные (ревизор 28.09, как в образце линий). */
  return итог.join("\n").replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, "@$1$1@");
}

/*
 * 🔴 ГЛАГОЛ СУДИТСЯ ПО ЗВЕНУ, А НЕ ПО СТРОКЕ (28.09.2026, ревизор-опровергатель). Первая редакция искала «rm» и соседей
 * в строке целиком и пропускала: «'rm' -rf …», «\rm …» (кавычка и обратный слэш — не граница слова), «Rm», «del»,
 * «rd», «ri», «Tee-Object» (регистр и краткие имена PowerShell), и запирала законную дозапись журнала «tee -a» и
 * «Add-Content». Класс: признак в строке не знает, где начинается команда. Теперь команда режется на звенья, у звена
 * снимаются обёртки, кавычки и путь, и ПЕРВОЕ слово сверяется со списками. Звено, начатое обёрткой, судится по ВСЕМ
 * словам: значение ключа обёртки («timeout -s KILL 5 rm») иначе встаёт на место имени команды.
 */
const РАЗДЕЛИТЕЛИ_ЗВЕНЬЕВ = /\|\||&&|[;|&\n(){}`]|\$\(/;
const ОБЁРТКИ = new Set(["sudo", "doas", "nohup", "command", "exec", "builtin", "time", "nice", "ionice", "stdbuf", "timeout", "env", "setsid", "busybox", "call", "start"]);
const ГЛАГОЛЫ_ПРАВКИ = new Set([
  "rm", "rmdir", "mv", "cp", "ln", "mkdir", "touch", "chmod", "chown", "truncate", "dd", "install", "patch", "unlink", "shred", "rsync",
  "remove-item", "ri", "rd", "del", "erase", "move-item", "mi", "move", "copy-item", "cpi", "copy", "rename-item", "ren", "rni",
  "new-item", "ni", "md", "clear-content", "clc", "set-itemproperty", "sp", "invoke-expression", "iex", "icacls", "attrib", "robocopy", "xcopy",
]);
const ГЛАГОЛЫ_ЗАПИСИ_В_ФАЙЛ = new Set(["tee", "tee-object", "set-content", "sc", "add-content", "ac", "out-file"]);
const ФЛАГИ_ПУТИ = new Set(["-path", "-filepath", "-literalpath", "-pspath"]);
const ИМЯ = (сырое) => String(сырое || "").split(/[\\/]/).pop().replace(/\.exe$/i, "").toLowerCase();

function слова(звено) {
  const итог = [];
  const р = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let м;
  while ((м = р.exec(звено))) итог.push(м[1] ?? м[2] ?? м[3]);
  return итог;
}

/** Имя команды звена: без обёрток, кавычек, обратного слэша, пути и «.exe», в нижнем регистре. */
function разобратьЗвено(звено) {
  const сл = слова(звено);
  let и = 0;
  let былаОбёртка = false;
  while (и < сл.length) {
    const с = сл[и].replace(/^\\/, "").toLowerCase();
    if (ОБЁРТКИ.has(ИМЯ(с))) былаОбёртка = true;
    if (ОБЁРТКИ.has(ИМЯ(с)) || /^-/.test(с) || /^\d+(?:\.\d+)?[smhd]?$/.test(с) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(сл[и])) {
      и += 1;
      continue;
    }
    break;
  }
  return { глагол: ИМЯ(сл[и]), аргументы: сл.slice(и + 1), былаОбёртка, все: сл.map(ИМЯ) };
}

/**
 * Звенья команды для других ролей плагина (учёт прогонов, громкие действия до доклада) — ОДИН разборщик на всех:
 * урок двух линий «приборы противоречат друг другу». Тела heredoc — данные, в звенья не идут.
 * @returns {{ глагол: string, аргументы: string[] }[]}
 */
export function звеньяКоманды(команда) {
  return безТелHeredoc(String(команда || ""))
    .split(РАЗДЕЛИТЕЛИ_ЗВЕНЬЕВ)
    .map(разобратьЗвено)
    .filter((з) => з.глагол)
    .map(({ глагол, аргументы }) => ({ глагол, аргументы }));
}

/** Подкоманда git за его ключами: «git -C папка --git-dir=… push» → «push». */
export function подкомандаGit(аргументы) {
  const СО_ЗНАЧЕНИЕМ = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);
  for (let и = 0; и < аргументы.length; и++) {
    const а = аргументы[и];
    if (СО_ЗНАЧЕНИЕМ.has(а)) {
      и += 1;
      continue;
    }
    if (/^-/.test(а)) continue;
    return а.toLowerCase();
  }
  return "";
}

/** Цели глагола, пишущего в названный файл. Пусто — значит, не поняли, куда пишет. */
function целиЗаписи(глагол, аргументы) {
  const цели = [];
  if (глагол === "tee") {
    for (const а of аргументы) if (!/^-/.test(а)) цели.push(а);
    return цели;
  }
  let позиционная = true;
  for (let и = 0; и < аргументы.length; и++) {
    const а = аргументы[и];
    if (/^-/.test(а)) {
      if (ФЛАГИ_ПУТИ.has(а.toLowerCase())) {
        if (аргументы[и + 1]) цели.push(аргументы[и + 1]);
        и += 1;
        позиционная = false;
      } else if (аргументы[и + 1] && !/^-/.test(аргументы[и + 1])) {
        и += 1;
      }
      continue;
    }
    if (позиционная) {
      цели.push(а);
      позиционная = false;
    }
  }
  return цели;
}

/**
 * Загрузчики пишут не перенаправлением, а своим ключом (ревизор 28.09: «curl -o src/a.ts», «wget -O …» проходили).
 * @returns {string[] | null} цели записи; [] — пишет в текущую папку (внутрь проекта); null — пишет только в вывод
 */
function целиЗагрузки(глагол, аргументы) {
  const цели = [];
  if (глагол === "curl") {
    let вПапку = false;
    for (let и = 0; и < аргументы.length; и++) {
      const а = аргументы[и];
      if (а === "-o" || а === "--output" || а === "--output-dir") цели.push(аргументы[и + 1] || "");
      else if (/^--output=/.test(а)) цели.push(а.slice(9));
      else if (а === "-O" || а === "--remote-name" || а === "--remote-name-all" || /^-[A-Za-z]*O[A-Za-z]*$/.test(а)) вПапку = true;
    }
    if (вПапку) return [];
    return цели.length ? цели : null;
  }
  if (глагол === "wget") {
    for (let и = 0; и < аргументы.length; и++) {
      const а = аргументы[и];
      if (а === "-O" || а === "--output-document" || а === "-P" || а === "--directory-prefix") {
        const ц = аргументы[и + 1] || "";
        if (ц === "-") return null;
        цели.push(ц);
      } else if (/^-[A-Za-z]*O-$/.test(а)) return null;
      else if (/^--output-document=/.test(а)) цели.push(а.slice(18));
    }
    return цели;
  }
  if (глагол === "invoke-webrequest" || глагол === "iwr" || глагол === "invoke-restmethod" || глагол === "irm") {
    for (let и = 0; и < аргументы.length; и++) if (/^-outfile$/i.test(аргументы[и])) цели.push(аргументы[и + 1] || "");
    return цели.length ? цели : null;
  }
  return null;
}

/*
 * 🔴 СКРИПТЫ ПРОЕКТА И ПОЧИНКА ФАЙЛОВ (28.09.2026, слепой ревизор): «npm run build», «./node_modules/.bin/eslint --fix»
 * проходили. Скрипт проекта может писать что угодно — до экзамена держим; пускаем проверки: npm test и скрипты
 * test / lint / check / typecheck / types / verify без ключей починки. Ключ починки держим у ЛЮБОЙ команды.
 */
const ЗАПУСКАТЕЛИ = new Set(["npm", "pnpm", "yarn", "bun"]);
const ПРОВЕРОЧНЫЙ_СКРИПТ = /^(?:test|lint|check|typecheck|types|verify|storozha)(?::|$)/i;
const КЛЮЧ_ПОЧИНКИ = /^(?:--fix|--write|--fix-dry-run=false|--update-snapshots?|--updateSnapshot|--apply|--apply-unsafe)$/i;

function запускСкрипта(глагол, аргументы) {
  if (!ЗАПУСКАТЕЛИ.has(глагол)) return null;
  const а = аргументы.filter((х) => !/^-/.test(х));
  const первое = (а[0] || "").toLowerCase();
  if (["test", "t", "tst"].includes(первое)) return null;
  if (["run", "run-script", "rum", "urn"].includes(первое)) {
    const скрипт = а[1] || "";
    return ПРОВЕРОЧНЫЙ_СКРИПТ.test(скрипт) ? null : `${глагол} run ${скрипт || "?"} — скрипт проекта может писать файлы`;
  }
  if (["install", "i", "ci", "add", "remove", "rm", "uninstall", "un", "update", "up", "upgrade", "link", "publish", "version", "exec", "x", "dlx", "create", "init"].includes(первое)) {
    return `${глагол} ${первое} меняет пакеты или файлы`;
  }
  /* «yarn build» и «bun build» — тоже скрипты проекта. Справка и списки — чтение. */
  if (глагол !== "npm" && первое && !["info", "view", "list", "ls", "why", "outdated", "audit", "help", "--version", "config", "bin", "cache"].includes(первое)) {
    return ПРОВЕРОЧНЫЙ_СКРИПТ.test(первое) ? null : `${глагол} ${первое} — скрипт проекта может писать файлы`;
  }
  return null;
}

/* Признаки ниже судят НАЧАЛО звена (после обёрток): «grep "git reset" docs» — поиск, а не сброс. */
const ПРИЗНАКИ_ЗВЕНА = [
  /^sed\s+(?:.*\s)?(?:-[A-Za-z]*i|--in-place)/,
  /^g?awk\s+(?:.*\s)?-i\s*inplace/,
  /^perl\s+(?:.*\s)?-[A-Za-z]*i/,
  /^git\s+(?:-C\s+\S+\s+|-c\s+\S+\s+)*(?:commit|push|reset|checkout|merge|rebase|stash|apply|am|restore|clean|rm|mv|switch|pull|cherry-pick|revert|tag|init|worktree|update-index|update-ref|config)\b/,
  /^git\s+(?:-C\s+\S+\s+)*branch\s+-[A-Za-z]*[dDmMcCf]/,
  /^(?:node|nodejs|python3?|py|deno|ruby|perl|php|pwsh|powershell)\s+(?:.*\s)?(?:-e|-c|-p|--eval|--print|-Command|-EncodedCommand|-ec)\b/,
  /^(?:bash|sh|zsh|dash|ksh|fish)\s+(?:.*\s)?-c\b/,
  /^(?:eval|source|\.)\s/,
  /^find\s(?:.*\s)?-(?:delete|exec|execdir|ok|fprint)\b/,
  /^xargs\b/,
].map((р) => new RegExp(р.source, "i"));
const ПРИЗНАК_NET = /\[(?:System\.)?IO\.(?:File|Directory)\]::(?:Write|Append|Delete|Move|Copy|Create|Replace)/i;

/** Цели перенаправления вывода («> файл», «>> файл», «>| файл»). «2>&1», «>&2» и /dev/null — не запись. */
function целиПеренаправления(команда) {
  const цели = [];
  const р = /(?:^|[^<>&])(?:[0-9]|&)?>>?\|?\s*(?!&)("([^"]*)"|'([^']*)'|[^\s;&|<>()]+)/g;
  let м;
  while ((м = р.exec(команда))) {
    const ц = м[2] ?? м[3] ?? м[1];
    if (/^\/dev\/(?:null|stdout|stderr)$/i.test(ц) || /^\$null$/i.test(ц) || /^nul$/i.test(ц)) continue;
    цели.push(ц);
  }
  return цели;
}

/*
 * 🔴 ВРЕМЕННАЯ ПАПКА — ПО РАСКРЫТОМУ ПУТИ, А НЕ ПО ПРИСТАВКЕ (28.09.2026, слепой ревизор). «$TEMP/../../проект/файл»
 * и «TEMP=. echo x > "$TEMP/файл"» проходили как запись во временную папку. Теперь приставка раскрывается настоящей
 * временной папкой и путь судится целиком; команда, переназначающая TEMP/TMP/TMPDIR, временной папки не имеет.
 */
function цельСнаружи(цель, корень, переназначенаВременная) {
  let ц = String(цель).replace(/^["']|["']$/g, "");
  const м = /^(?:\$\{?(?:TEMP|TMP|TMPDIR)\}?|%TEMP%|%TMP%|\$env:(?:TEMP|TMP))(?=[\\/])/i.exec(ц);
  if (м) {
    if (переназначенаВременная) return false;
    ц = (process.env.TEMP || process.env.TMP || tmpdir()) + ц.slice(м[0].length);
  } else if (/\$|`|%/.test(ц)) {
    return false;
  }
  let п = ц.replace(/^\/([a-z])\//i, "$1:/");
  if (/^\/tmp(?=\/)/.test(п)) п = tmpdir() + п.slice(4);
  if (!/^(?:[a-z]:)?[\\/]/i.test(п)) return false;
  return !внутри(п, корень);
}

function судитьКоманду(команда, корень, журнал) {
  const переназначена = /(?:^|[\s;&|(])(?:export\s+)?(?:TEMP|TMP|TMPDIR)=|\$env:(?:TEMP|TMP)\s*=/i.test(команда);
  const можно = (ц) => {
    if (цельСнаружи(ц, корень, переназначена)) return true;
    const голый = String(ц).replace(/^["']|["']$/g, "");
    if (!голый || /\$|`|%/.test(голый)) return false;
    return Boolean(журнал && норм(isAbsolute(голый) ? голый : resolve(корень, голый)) === журнал);
  };
  for (const звено of команда.split(РАЗДЕЛИТЕЛИ_ЗВЕНЬЕВ)) {
    const { глагол, аргументы, былаОбёртка, все } = разобратьЗвено(звено);
    if (!глагол) continue;
    if (ГЛАГОЛЫ_ПРАВКИ.has(глагол)) return `команда меняет файлы: ${глагол}`;
    if (былаОбёртка) {
      const спрятан = все.find((с) => ГЛАГОЛЫ_ПРАВКИ.has(с));
      if (спрятан) return `команда меняет файлы: ${спрятан} (за обёрткой)`;
    }
    if (ГЛАГОЛЫ_ЗАПИСИ_В_ФАЙЛ.has(глагол)) {
      const цели = целиЗаписи(глагол, аргументы);
      if (!цели.length) return `${глагол} пишет в файл, а куда — не понял`;
      const внутрь = цели.find((ц) => !можно(ц));
      if (внутрь) return `${глагол} пишет в файл внутри проекта: ${внутрь}`;
    }
    const загрузка = целиЗагрузки(глагол, аргументы);
    if (загрузка) {
      if (!загрузка.length) return `${глагол} сохраняет файл в текущую папку — внутрь проекта`;
      const внутрь = загрузка.find((ц) => !можно(ц));
      if (внутрь !== undefined) return `${глагол} сохраняет файл внутрь проекта: ${внутрь || "?"}`;
    }
    const скрипт = запускСкрипта(глагол, аргументы);
    if (скрипт) return скрипт;
    const починка = аргументы.find((а) => КЛЮЧ_ПОЧИНКИ.test(а));
    if (починка) return `${глагол} ${починка} правит файлы`;
    const текстЗвена = [глагол, ...аргументы].join(" ");
    const признак = ПРИЗНАКИ_ЗВЕНА.find((р) => р.test(текстЗвена));
    if (признак) return `команда меняет файлы или git: ${(текстЗвена.match(признак) || [""])[0].trim()}`;
  }
  if (ПРИЗНАК_NET.test(команда)) return "команда пишет файл через [IO.File]";
  for (const ц of целиПеренаправления(команда)) {
    if (можно(ц)) continue;
    return `команда пишет в файл внутри проекта: ${ц}`;
  }
  return null;
}

/*
 * 🔴 ЦЕЛИ ЗАПИСИ КОМАНДЫ — ДЛЯ ДРУГИХ РОЛЕЙ (28.09.2026, слепой ревизор роли мира): «правкой кода» считалась команда,
 * где файл кода УПОМЯНУТ («vitest run x.test.ts > out.txt» пишет только out.txt), и откат git. Здесь — один разборщик:
 * настоящие цели записи по звеньям; история git — отдельно (не правка «из головы»); неясно — когда цель не узнать
 * (код из строки, bash -c, find -exec, git apply): тогда зовущий решает по упоминанию, как запасной путь образца.
 * @returns {{ цели: string[], история: boolean, неясно: boolean }}
 */
const ГЛАГОЛЫ_КОПИИ = new Set(["cp", "copy", "copy-item", "cpi", "install", "rsync", "ln", "robocopy", "xcopy"]);
export function разобратьЗапись(команда) {
  const текст = безТелHeredoc(String(команда || ""));
  const цели = [...целиПеренаправления(текст)];
  let история = false;
  let неясно = false;
  for (const звено of текст.split(РАЗДЕЛИТЕЛИ_ЗВЕНЬЕВ)) {
    const { глагол, аргументы } = разобратьЗвено(звено);
    if (!глагол) continue;
    const доводы = аргументы.filter((а) => !/^-/.test(а));
    if (ГЛАГОЛЫ_ПРАВКИ.has(глагол)) {
      if (ГЛАГОЛЫ_КОПИИ.has(глагол)) {
        if (доводы.length) цели.push(доводы[доводы.length - 1]);
      } else if (["iex", "invoke-expression"].includes(глагол)) неясно = true;
      else цели.push(...доводы);
      continue;
    }
    if (ГЛАГОЛЫ_ЗАПИСИ_В_ФАЙЛ.has(глагол)) {
      цели.push(...целиЗаписи(глагол, аргументы));
      continue;
    }
    const загрузка = целиЗагрузки(глагол, аргументы);
    if (загрузка) {
      цели.push(...(загрузка.length ? загрузка : ["."]));
      continue;
    }
    if (глагол === "git") {
      const под = подкомандаGit(аргументы);
      if (["apply", "am"].includes(под)) неясно = true;
      else история = true;
      continue;
    }
    const текстЗвена = [глагол, ...аргументы].join(" ");
    /* Правка на месте: sed -i / perl -i / awk -i inplace — цели все доводы, кроме первого (выражение). Без -i — чтение. */
    if (/^(?:sed|perl)\s/i.test(текстЗвена) && аргументы.some((а) => /^-[A-Za-z]*i|^--in-place/.test(а))) {
      цели.push(...доводы.slice(1));
      continue;
    }
    if (/^g?awk\s/i.test(текстЗвена) && /-i\s*inplace/i.test(текстЗвена)) {
      цели.push(...доводы.filter((а) => а.toLowerCase() !== "inplace").slice(1));
      continue;
    }
    if (ПРИЗНАКИ_ЗВЕНА.some((р) => р.test(текстЗвена))) неясно = true;
  }
  return { цели: цели.filter(Boolean), история, неясно };
}

export function путиИнструмента(арг) {
  const пути = [];
  for (const поле of ПОЛЯ_ПУТИ) {
    const в = арг[поле];
    if (typeof в === "string" && в) пути.push(в);
    else if (Array.isArray(в)) for (const х of в) if (typeof х === "string" && х) пути.push(х);
  }
  if (Array.isArray(арг.edits)) for (const п of арг.edits) if (п && typeof п.path === "string") пути.push(п.path);
  return пути;
}

/**
 * @param {{ tool_name?: string, tool_input?: any }} вход — вход хука PreToolUse
 * @param {string} корень — корень проекта (папка с .protokol)
 * @param {object} [настройки] — .protokol/nastroyki.json (сломан — без исключения для журнала)
 * @returns {string | null} причина отказа или null
 */
export function судить(вход, корень, настройки) {
  const имя = String(вход?.tool_name || "");
  const арг = вход?.tool_input || {};
  const журнал = путьЖурнала(корень, настройки);

  if (ИНСТРУМЕНТЫ_ФАЙЛОВ.has(имя) || MCP_ПИШЕТ.test(имя)) {
    const пути = путиИнструмента(арг);
    /*
     * 🔴 БЕЗ ПУТИ: ДЕРЖИМ ТОЛЬКО ФАЙЛОВОЕ ПО ИМЕНИ (экзамен тестового агента 21.10: список задач приложения `mcp__ccd_turn__update_plan` содержит
     * «update» и отклонялся как запись в файл, хотя пути у него нет и файлов он не пишет — первое же действие агента). Пропускаются только внутренние
     * инструменты приложения (`mcp__ccd_*`); родные Edit/Write и все прочие MCP без пути держатся по-прежнему. Мир: ворота по тому, ЧТО и КУДА пишет вызов, а не по слову в имени. Текст отказа — словами.
     */
    if (!пути.length) {
      if (MCP_ВНУТРЕННИЙ_ПРИЛОЖЕНИЯ.test(имя)) return null;
      return `${имя} без пути (не указан файл) — не могу проверить, не пишет ли он в проект`;
    }
    for (const путь of пути) {
      const полный = isAbsolute(путь) ? путь : resolve(корень, путь);
      if (!внутри(полный, корень)) continue;
      if (журнал && норм(полный) === журнал) continue;
      return `${имя} меняет файл проекта: ${путь}`;
    }
    return null;
  }

  if (ИНСТРУМЕНТЫ_ОБОЛОЧКИ.has(имя)) return судитьКоманду(безТелHeredoc(String(арг.command || "")), корень, журнал);

  return null;
}
