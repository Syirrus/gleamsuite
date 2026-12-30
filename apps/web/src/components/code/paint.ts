import type { CodeLang } from "@gleamsuite/core";

/* Colours for the lines of a program. Not a parser: a wrong colour here and there is worth not loading one. */

const JS =
  /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|<!--[\s\S]*?(?:-->|$))|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*(?:`|$))|(<\/?[a-zA-Z!][\w-]*|\/?>(?=\s*(?:<|$))|\b(?:const|let|var|function|return|if|else|for|while|do|of|in|new|true|false|null|undefined|continue|break|switch|case|default|class|extends|this|import|export|from|async|await|try|catch|finally|throw|typeof)\b)|\b(0x[\da-f]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)(?=\()/g;
const PY =
  /(#[^\n]*)|([frbu]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|\b(import|as|from|def|return|if|elif|else|for|while|in|not|and|or|is|True|False|None|class|with|try|except|finally|raise|lambda|pass|break|continue|yield|global|assert|del)\b|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)(?=\()/g;
const KIND = ["", "c", "s", "k", "n", "f"];
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** Beyond this, colours would hold up the typing. */
const MOST = 60_000;

/** Every line of it as HTML. */
export function paint(code: string, lang: CodeLang): string[] {
  if (code.length > MOST) return code.split("\n").map(escape);
  let out = "";
  let at = 0;
  for (const m of code.matchAll(lang === "py" ? PY : JS)) {
    out += escape(code.slice(at, m.index));
    const kind = KIND[m.slice(1).findIndex((g) => g !== undefined) + 1];
    out += m[0].split("\n").map((line) => `<i class="${kind}">${escape(line)}</i>`).join("\n");
    at = m.index + m[0].length;
  }
  return (out + escape(code.slice(at))).split("\n");
}
