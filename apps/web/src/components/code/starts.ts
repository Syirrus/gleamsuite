import { researchTitle, sourceOf, type CodeLang, type FileMeta } from "@gleamsuite/core";
import { newKey, type Turn } from "@gleamsuite/core/agent";
import { api } from "@/lib/api";

/*
 * Programs to begin with. They are here as they are, so they run at once and no model is asked: what a person wants
 * changed is the first thing that goes to one. The programs are in kit/starts, their pictures in public/starts.
 */

export interface Start {
  id: string;
  file: string;
  lang: CodeLang;
  name: string;
  about: string;
  /** What someone would have asked for to get it. */
  ask: string;
  said: string;
  /** What could be asked next. */
  next: string[];
}

export const STARTS: readonly Start[] = [
  { id: "snake", file: "snake.js", lang: "js", name: "3D snake", about: "Game", ask: "Make a 3D snake game", said: "Here is a snake game in 3D. Steer with the arrow keys or by swiping. Until you do, it plays by itself.", next: ["Make it faster the longer the snake is", "Put some walls on the field", "Let it take place at night, with lights"] },
  { id: "quiz", file: "quiz.html", lang: "html", name: "Quiz", about: "Five questions", ask: "Make a quiz with five questions", said: "Here is a quiz with five questions. It explains every answer and keeps your best result.", next: ["Make it about the 1980s", "Ten questions, and harder ones", "Give me 15 seconds for each question"] },
  { id: "dashboard", file: "dashboard.html", lang: "html", name: "Dashboard", about: "Charts and numbers", ask: "Make a sales dashboard", said: "Here is a dashboard with example numbers. Send me yours, or attach a spreadsheet, and I put them in.", next: ["Add a chart of orders for each month", "Make it dark", "Use euros, and show the profit too"] },
  { id: "timer", file: "timer.html", lang: "html", name: "Focus timer", about: "Tool", ask: "Make a focus timer", said: "Here is a timer: 25 minutes to focus, then a break. It plays a sound when the time is up.", next: ["Let me set the minutes", "Add a list of what I work on", "Give it a calmer look, in blue"] },
  { id: "shapes", file: "shapes.js", lang: "js", name: "Falling shapes", about: "Something to play with", ask: "Make shapes that fall and bounce", said: "Here is a box full of shapes. Tap to drop another one, or drag one and throw it.", next: ["Turn gravity off", "Make them bounce higher", "Add a seesaw in the middle"] },
  { id: "invitation", file: "invitation.html", lang: "html", name: "Invitation", about: "Web page", ask: "Make an invitation to a garden party", said: "Here is an invitation with a countdown. Tell me the day, the place and what it is for. Share it as a link or as one file.", next: ["It is for a birthday, on 3 May at 6 pm", "Make it fit for a wedding", "Add what there is to eat"] },
  { id: "savings", file: "savings.py", lang: "py", name: "Savings", about: "Python", ask: "Show in Python what 200 a month becomes in 20 years", said: "Here is what 200 a month becomes in 20 years, at 5% interest. The numbers to change are at the top.", next: ["What if I pay in 350?", "Compare 3%, 5% and 7%", "Take 2% inflation into account"] },
  { id: "dice", file: "dice.py", lang: "py", name: "Dice", about: "Python", ask: "Throw two dice 10,000 times in Python", said: "Here are 10,000 throws of two dice, and how often each sum came up. Run it again for new throws.", next: ["Now with three dice", "Put the exact odds next to it", "How often do I throw a double six in 24 tries?"] },
];

/** An answer may be 200,000 characters long, with everything in it. */
const MOST = 150_000;
const OPEN_KEY = "gleamsuite.code.open";
/** The conversation that opens with its program running, once. */
export function takeOpening(research: string): boolean {
  try {
    if (sessionStorage.getItem(OPEN_KEY) !== research) return false;
    sessionStorage.removeItem(OPEN_KEY);
    return true;
  } catch {
    return false;
  }
}

/** A conversation that begins with a program there is already. */
export async function beginWith(o: { lang: CodeLang; text: string; ask: string; said: string; next?: string[]; title?: string; /** On the phone it is a chat, in the web version a topic. */ chat: boolean }): Promise<{ id: string; title: string }> {
  // A fence longer than any in the program itself.
  const fence = "`".repeat(Math.max(3, ...[...o.text.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
  const turn: Turn = { ask: o.ask, said: `${o.said}\n\n${fence}${o.lang}\n${o.text.replace(/\s+$/, "")}\n${fence}`, proposed: [], outcome: "none", ...(o.next ? { offered: o.next } : {}) };
  const made = await api<{ id: string; title: string }>("/research", { method: "POST", body: { ask: o.title ?? o.ask, chat: o.chat } });
  try {
    await api(`/research/${made.id}/turns/${newKey()}`, { method: "PUT", body: { turn } });
  } catch (err) {
    // Without its program there is nothing in it.
    void api(`/research/${made.id}`, { method: "DELETE" }).catch(() => {});
    throw err;
  }
  try {
    sessionStorage.setItem(OPEN_KEY, made.id);
  } catch {
    /* it opens with a tap on its card */
  }
  return { id: made.id, title: made.title || researchTitle(o.ask) };
}

export async function beginStart(s: Start, chat: boolean): Promise<{ id: string; title: string }> {
  const res = await fetch(`/kit/starts/${s.file}`);
  if (!res.ok) throw new Error("It could not be loaded. Check your connection and try again.");
  return beginWith({ ...s, text: await res.text(), chat });
}

export const isScript = (file: Pick<FileMeta, "name">) => /\.py$/i.test(file.name);

/** A page or a Python program from Drive to go on with. One that was made here comes back as it was written, without what was put around it. */
export async function changeHere(file: Pick<FileMeta, "id" | "name">, chat: boolean): Promise<{ id: string; title: string }> {
  const res = await fetch(`/api/files/${file.id}/download`);
  if (!res.ok) throw new Error("The file could not be read. Check your connection and try again.");
  const text = await res.text();
  const made = isScript(file) ? { lang: "py" as const, text } : (sourceOf(text) ?? { lang: "html" as const, text });
  if (made.text.length > MOST) throw new Error("This file is too long to be changed in a chat. Up to 150,000 characters work.");
  const name = file.name.replace(/\.(?:html?|py)$/i, "");
  return beginWith({ ...made, ask: `Open ${name} so I can change it`, title: name, said: `Here is **${name}** from your Drive. What I change is a copy: the file stays as it is until you save.`, chat });
}
