/*
 * The game that is playable on the page: what the build clip ends with, as the one file that GleamSuite's own
 * Download button gives, locked the same way. Run it after changing bee.html or bee-night.txt:
 *
 *   npx tsx site/record/make-game.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { oneFile } from "../../packages/core/src/code-run";

const here = (name: string) => new URL(name, import.meta.url);
let text = readFileSync(here("bee.html"), "utf8");
const night = readFileSync(here("bee-night.txt"), "utf8");
for (const [, from, to] of night.matchAll(/<<<<<<< SEARCH\n([\s\S]*?)\n=======\n([\s\S]*?)\n>>>>>>> REPLACE/g)) {
  if (text.split(from!).length !== 2) throw new Error(`Not there exactly once: ${from!.slice(0, 60)}`);
  text = text.replace(from!, () => to!);
}
const built = oneFile({ lang: "html", text, name: "Bee Garden", inline: () => "" });
if (!built.doc) throw new Error(built.problem!.text);
writeFileSync(here("../media/bee-garden.html"), built.doc);
