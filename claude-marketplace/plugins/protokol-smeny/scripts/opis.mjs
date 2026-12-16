/**
 * ОПИСЬ ПРОДУКТА — КОМАНДА `protokol-opis` (С-128; устройство — lib/opis.mjs).
 *
 *   protokol-opis              — свежая ли опись проекта (ничего не пишет; код 1 — устарела)
 *   protokol-opis --записать   — пересобрать файл описи из кода (единственная команда, которая пишет)
 *
 * Опись составляет ядро плагина (scripts/lib/opis-yadro.mjs) по блоку «опись» файла настроек проекта. Конфликт описи при слиянии
 * не правят руками: после слияния её пересобирают этой командой.
 */
import { найтиНастройки } from "./lib/nastroyki.mjs";
import { записатьОпись, состояниеОписи, сводкаОписи } from "./lib/opis.mjs";
import { включитьЧистыйВывод } from "./lib/chistka.mjs";
import { одноСтрока } from "./lib/chistka.mjs";
включитьЧистыйВывод();

const н = найтиНастройки(process.env.CLAUDE_PROJECT_DIR || process.cwd());
if (!н.есть) {
  console.log("Протокола смены в этом проекте нет: не найден .protokol/nastroyki.json (до ближайшего .git).");
  process.exitCode = 3;
} else if (н.ошибка) {
  console.log(`🔴 Файл настроек протокола сломан: ${одноСтрока(н.файл, 200)}\n   ${н.ошибка}`);
  process.exitCode = 2;
} else {
  const с = состояниеОписи(н.корень, н.настройки);
  const св = сводкаОписи(с);
  if (!св) {
    console.log("Опись в этом проекте не подключена: в .protokol/nastroyki.json нет блока «опись» ({ \"файл\": \"OPIS.md\" }).");
    process.exitCode = 3;
  } else if (process.argv.includes("--записать")) {
    if (с.ошибка || !с.ядро || с.сбой || typeof с.текст !== "string") {
      console.log(`🔴 Опись не записана: ${св.что}`);
      process.exitCode = 2;
    } else {
      const з = записатьОпись(н.корень, с);
      if (з.ошибка) {
        console.log(`🔴 Опись не записана: ${з.ошибка}`);
        process.exitCode = 2;
      } else console.log(`✅ Опись записана: ${с.файл}. Закоммить её поимённо.`);
    }
  } else {
    console.log(`${св.итог === true ? "✅" : св.итог === false ? "🔴" : "💡"} ${св.что}${св.итог !== true && св.как ? `\n   → ${св.как}` : ""}`);
    process.exitCode = св.итог === false ? 1 : 0;
  }
}
