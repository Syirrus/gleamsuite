import { parse, type Node } from "acorn";
import { transform } from "sucrase";
import { CODE_KIT, type CodeKit, type CodeLang } from "./code";
import { pythonPage } from "./code-python";

/*
 * Makes the page that a program runs in. It goes into a frame with an origin of its own (`sandbox="allow-scripts"`),
 * with a policy as its first line that lets nothing in or out, so what a model wrote can reach neither the person's
 * account nor any other server. Lines stay where they are, so an error names the line of the program.
 *
 * Loaded only when something runs: the parsers are large.
 */

export interface CodeProblem {
  text: string;
  line?: number;
}

export type Built = { doc: string; problem?: undefined } | { doc?: undefined; problem: CodeProblem };

const escapeScript = (js: string) => js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const newlines = (text: string) => "\n".repeat(text.split("\n").length - 1);
const linesTo = (text: string, at: number) => text.slice(0, at).split("\n").length;

/* ---------------- libraries ---------------- */

/** The built-in library that an address of someone else's server stands for; "" is one that is part of another. */
function kitOf(src: string): CodeKit | "" | null {
  const own = /(?:^|\/)kit\/(\w+)\.js$/.exec(src)?.[1];
  if (own) return CODE_KIT.some((k) => k.id === own) ? (own as CodeKit) : null;
  const s = src.toLowerCase();
  if (/babel|es-module-shims|importmap/.test(s)) return "";
  if (/tailwind/.test(s)) return "tailwind";
  if (/react/.test(s)) return "react";
  if (/orbitcontrols|pointerlockcontrols|roundedboxgeometry|effectcomposer|renderpass|unrealbloompass|outputpass|shaderpass/.test(s)) return "three";
  if (/three(?:[@/.]|js|$)/.test(s)) return "three";
  if (/chart\.?js|\/chart(?:\.umd)?(?:\.min)?\.js|^chart/.test(s)) return "chart";
  if (/(?:^|[/@])d3(?:[@/.v]|$)/.test(s)) return "d3";
  if (/matter/.test(s)) return "matter";
  return null;
}
/** What the code speaks of without having asked for it. */
const USES: [CodeKit, RegExp][] = [
  ["three", /\bTHREE\b/],
  ["chart", /\bnew Chart\(/],
  ["d3", /\bd3\.\w+\(|=\s*d3\b/],
  ["matter", /\bMatter\.\w+|=\s*Matter\b/],
  ["react", /\bReactDOM\b|\bReact\.(?:useState|createElement|useEffect)\b|=\s*React\b/],
];
const TAILWIND = /class(?:Name)?=["'`{][^"'`]*\b(?:(?:flex|grid|hidden)\b[^"'`]*\b(?:items-|justify-|gap-|p-?\w?-\d|w-|h-)|(?:bg|text|border|from|to)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}|min-h-screen|max-w-(?:sm|md|lg|xl|\dxl)|rounded-(?:lg|xl|2xl|3xl|full))/;

/* ---------------- scripts ---------------- */

const LOOP = /^(?:For|While|DoWhile|ForIn|ForOf)Statement$/;

/** Puts a look at the clock into every loop, so one without an end can be stopped, and reports what does not parse. */
export function guardLoops(js: string, module = false, /** So many lines of the program stand before it. */ before = 0): string {
  const tree = parse(js, { ecmaVersion: "latest", locations: true, sourceType: module ? "module" : "script", allowReturnOutsideFunction: true, allowAwaitOutsideFunction: module, allowHashBang: true });
  const put: [number, string, number][] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    const node = n as Node & { body?: Node };
    if (typeof node.type !== "string") return;
    if (LOOP.test(node.type)) {
      const call = `if(!(++__n&511))__turn(${node.loc!.start.line + before});`;
      const body = node.body!;
      if (body.type === "BlockStatement") put.push([body.start + 1, call, 0]);
      else put.push([body.start, `{${call}`, 0], [body.end, "}", 1]);
    }
    for (const key in node) if (key !== "loc") walk((node as unknown as Record<string, unknown>)[key]);
  };
  walk(tree.body);
  // Of two at one place, the one that closes an inner loop comes before the one that closes the outer; both are the same.
  put.sort((a, b) => a[0] - b[0] || b[2] - a[2]);
  let out = "";
  let at = 0;
  for (const [where, text] of put) {
    out += js.slice(at, where) + text;
    at = where;
  }
  return out + js.slice(at);
}

/** Turns modules, JSX and TypeScript into a plain script; all three keep their lines. */
function plainScript(js: string, jsx: boolean): string {
  return transform(js, { transforms: jsx ? ["typescript", "jsx", "imports"] : ["imports"], jsxRuntime: "classic", production: true, disableESTransforms: true }).code;
}
const WAITS = (js: string) => {
  try {
    parse(js, { ecmaVersion: "latest", sourceType: "script" });
    return false;
  } catch {
    return /(?:^|[^.\w])await\b/.test(js);
  }
};

/** A module, or JSX: runs when the page stands, with names of its own. */
function asModule(js: string, jsx: boolean, guard: boolean, before = 0): string {
  const code = plainScript(js, jsx);
  const inner = guard ? guardLoops(code, true, before) : code;
  const mounts = jsx && !/\bcreateRoot\b|ReactDOM\s*\.\s*render/.test(js);
  // A comment at the end would take what follows with it.
  const end = inner.slice(inner.lastIndexOf("\n") + 1).includes("//") ? "\n" : "";
  return `__ready(${WAITS(code) ? "async " : ""}function(exports){${inner}${end}${mounts ? ';__mount(exports,typeof App==="function"?App:null)' : ""}});`;
}

/** Reads the error of a parser: what is wrong, and in which line of the program. */
function problemOf(err: unknown, before: number): CodeProblem {
  const e = err as { message?: string; loc?: { line: number } };
  const text = String(e.message ?? err).replace(/^Error transforming [^:]*: /, "").replace(/\s*\(\d+:\d+\)\s*$/, "").split("\n")[0]!;
  return { text: `SyntaxError: ${text}`, ...(e.loc ? { line: e.loc.line + before } : {}) };
}

/* ---------------- the page ---------------- */

/**
 * Nothing comes in and nothing goes out but the libraries of this GleamSuite. Where scripts come as addresses, none
 * may be `written` into the page. That leaves out addresses with "javascript:", which can put a page in the place of
 * this one that has not gone through COMMON. Never a nonce: a script that has one may import from anywhere.
 */
export const policyOf = (kit: string, written = true): string =>
  [
    "default-src 'none'",
    `script-src ${written ? "'unsafe-inline' " : ""}${kit ? `${kit} ` : ""}blob: data:`,
    "script-src-attr 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "worker-src blob:",
    "connect-src data: blob:",
    "form-action 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join("; ");

/**
 * What runs before the program, wherever it runs: storage that lasts as long as the page, dialogs that do not stop
 * everything, modules by name, and no way to talk to another computer that a policy does not know of: Safari connects
 * for <link rel=preconnect> whatever the policy says, and a frame would be a window without these rules. So neither tag
 * comes into being, however it is written. What this uses is taken before the program could put something else there.
 */
const COMMON = `
var __kit={three:"THREE",chart:"Chart",d3:"d3",matter:"Matter",react:"React"};
window.tailwind={set config(c){var t=(c&&c.theme)||{},x=t.extend||{},o=[],put=function(p,v){for(var k in v||{}){var w=v[k],n=p+(k==="DEFAULT"?"":"-"+k);if(w&&typeof w==="object"&&!Array.isArray(w))put(n,w);else o.push(n+":"+(Array.isArray(w)?w.join(","):w))}};
  [t,x].forEach(function(s){put("--color",s.colors);put("--font",s.fontFamily);put("--radius",s.borderRadius);put("--shadow",s.boxShadow)});
  var s=document.createElement("style");s.type="text/tailwindcss";s.textContent='@custom-variant dark (&:where(.dark,.dark *));@theme{'+o.join(";")+"}";(document.head||document.documentElement).appendChild(s)}};
window.require=function(n){
  var l=/react-dom/.test(n)?"ReactDOM":/^react/.test(n)?"React":/three/.test(n)?"THREE":/chart/.test(n)?"Chart":/^d3/.test(n)?"d3":/matter/.test(n)?"Matter":"";
  var m=l&&window[l];
  if(!m)throw new Error("“"+n+"” is not one of the built-in libraries");
  if(l==="Chart"&&!m.Chart)try{m.Chart=m;m.default=m}catch(e){}
  return m};
window.__ready=function(f){var e={},go=function(){f(e)};document.readyState==="loading"?addEventListener("DOMContentLoaded",go,{once:true}):go()};
window.__mount=function(e,app){var A=e.default||app;if(typeof A!=="function")return;var r=document.getElementById("root")||document.body.appendChild(document.createElement("div"));ReactDOM.createRoot(r).render(React.createElement(A))};
for(const n of["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","WebTransport"])try{Object.defineProperty(window,n,{value:undefined,configurable:false,writable:false})}catch(e){}
(function(){var ap=Reflect.apply,S=String,rep=S.prototype.replace,
  tags=/<(?:link|iframe|frame|object|embed|portal|fencedframe)(?![\\w-])(?:"[^"]*"|'[^']*'|[^'">])*>?/gi,name=/^(?:[^:]*:)?(link|iframe|frame|object|embed|portal|fencedframe)$/i,
  clean=function(s){return ap(rep,S(s),[tags,"<!---->"])},
  first=function(o,k,f){var was=o&&o[k];if(typeof was==="function")Object.defineProperty(o,k,{configurable:false,writable:false,value:function(){return ap(was,this,f(arguments))}})},
  at=function(i){return function(a){var b=[],n;for(n=0;n<a.length;n++)b[n]=n===i?clean(a[n]):a[n];return b}},
  E=Element.prototype,D=Document.prototype,R=window.ShadowRoot&&ShadowRoot.prototype,tail="",
  put=function(end){return function(a){var s=tail,n,m;for(n=0;n<a.length;n++)s+=S(a[n]);s+=end;m="";
    for(n=s.length-1;n>=0&&s.length-n<14;n--){if(s[n]===">")break;if(s[n]==="<"){if(ap(rep,ap(cut,s,[n]),[/^<[a-z]*$/i,""])==="")m=ap(cut,s,[n]),s=ap(cut,s,[0,n]);break}}
    tail=m;return[clean(s)]}},cut=S.prototype.slice;
  Object.freeze(RegExp.prototype);
  [E,R].forEach(function(o){["innerHTML","outerHTML"].forEach(function(k){var d=o&&Object.getOwnPropertyDescriptor(o,k);if(d&&d.set)Object.defineProperty(o,k,{configurable:false,enumerable:true,get:d.get,set:function(v){ap(d.set,this,[v===null?"":clean(v)])}})});first(o,"setHTMLUnsafe",at(0));first(o,"setHTML",at(0))});
  first(E,"insertAdjacentHTML",at(1));first(D,"write",put(""));first(D,"writeln",put("\\n"));first(D,"execCommand",at(2));first(Range.prototype,"createContextualFragment",at(0));first(DOMParser.prototype,"parseFromString",at(0));first(Document,"parseHTMLUnsafe",at(0));first(Document,"parseHTML",at(0));
  first(D,"createElement",function(a){return[ap(rep,S(a[0]),[name,"x-$1"]),a[1]]});first(D,"createElementNS",function(a){return[a[0],ap(rep,S(a[1]),[name,"x-$1"]),a[2]]});
  Object.defineProperty(window,"XSLTProcessor",{value:undefined,configurable:false,writable:false});
  Object.defineProperty(XMLHttpRequest.prototype,"responseXML",{configurable:false,get:function(){return null}});
  var x=Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype,"responseType");if(x&&x.set)Object.defineProperty(XMLHttpRequest.prototype,"responseType",{configurable:false,get:x.get,set:function(v){v=S(v);if(v!=="document")ap(x.set,this,[v])}});
  var bad="iframe,frame,object,embed,portal,fencedframe,link",
  drop=function(n){if(n.nodeType!==1)return;if(n.matches(bad))return n.remove();n.querySelectorAll(bad).forEach(function(x){x.remove()})},
  watch=function(r){new MutationObserver(function(l){for(var i=0;i<l.length;i++)l[i].addedNodes.forEach(drop)}).observe(r,{childList:true,subtree:true})},
  shadow=Element.prototype.attachShadow;
  watch(document);if(shadow)Element.prototype.attachShadow=function(o){var r=ap(shadow,this,[o]);watch(r);return r}})();
window.alert=function(m){var d=document.createElement("div");d.setAttribute("role","alert");d.textContent=String(m===undefined?"":m);d.style.cssText="position:fixed;z-index:2147483647;left:50%;top:18px;transform:translateX(-50%);max-width:min(88vw,460px);padding:12px 18px;border-radius:14px;background:#16181d;color:#fff;font:500 16px/1.4 system-ui,sans-serif;box-shadow:0 12px 34px rgb(0 0 0/.35);white-space:pre-wrap;transition:opacity .3s";(document.body||document.documentElement).appendChild(d);setTimeout(function(){d.style.opacity="0";setTimeout(function(){d.remove()},320)},3200)};
window.confirm=function(){return true};window.prompt=function(m,d){return d===undefined?null:d};
`;
const STORE = `
(function(){var make=function(start,tell){var m=new Map(Object.entries(start||{})),s={getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v));tell&&tell(m)},removeItem:function(k){m.delete(String(k));tell&&tell(m)},clear:function(){m.clear();tell&&tell(m)},key:function(i){return[...m.keys()][i]??null}};
  return new Proxy(s,{get:function(t,k){return k==="length"?m.size:k in t?t[k]:typeof k==="string"&&m.has(k)?m.get(k):undefined},set:function(t,k,v){s.setItem(k,v);return true},deleteProperty:function(t,k){s.removeItem(k);return true},ownKeys:function(){return[...m.keys()]},getOwnPropertyDescriptor:function(t,k){return m.has(k)?{value:m.get(k),enumerable:true,configurable:true}:undefined}})};
  var works=false;try{works=!!window.localStorage}catch(e){}
  if(works&&!window.__kept)return;
  Object.defineProperty(window,"localStorage",{configurable:true,value:make(window.__kept,window.__keep)});
  Object.defineProperty(window,"sessionStorage",{configurable:true,value:make()})})();
`;

/** Only beside the chat: tells of errors and printed text, stops loops without an end, and takes a small picture for the card. */
const REPORT = `
(function(){
var up=parent,send=function(m){m.gsRun=1;up.postMessage(m,"*")},
  str=function(v){try{return typeof v==="string"?v:v instanceof Error?String(v):typeof v==="function"?"function "+(v.name||""):JSON.stringify(v)??String(v)}catch(e){return String(v)}},
  count=0,dead=false,bad=false;
var told={},tell=function(m){if(m.warn&&/^Blocked/.test(m.text)){if(told[m.text])return;told[m.text]=1}if(++count<=300)send(m)};
addEventListener("pagehide",function(){send({t:"left"})});
var wrong=function(text,line){bad=true;tell({t:"error",text:String(text).slice(0,1000),line:line||0})};
["log","info","warn","error","debug"].forEach(function(k){var was=console[k];console[k]=function(){var a=[].map.call(arguments,str).join(" ").slice(0,2000);tell({t:"log",text:a,warn:k==="warn"||k==="error"});was&&was.apply(console,arguments)}});
console.table=function(v){console.log(v)};console.clear=function(){send({t:"clear"})};
addEventListener("error",function(e){if(/__stopped/.test(e.message)){e.stopImmediatePropagation();e.preventDefault();return}
  var t=e.target;if(t&&t!==window&&t.tagName)return tell({t:"log",warn:true,text:"Could not load "+(typeof t.src==="string"&&t.src||typeof t.href==="string"&&t.href||t.tagName.toLowerCase())});
  if(/ResizeObserver loop/.test(e.message))return;
  wrong(String(e.message).replace(/^Uncaught (?=\\w+:)/,""),e.lineno&&e.lineno-__SHIFT__)},true);
addEventListener("unhandledrejection",function(e){var r=e.reason,l=r&&r.stack&&/(?:data:text\\/javascript[^\\n]*?|frame\\.html|<anonymous>):(\\d+):\\d+\\)?(?:\\n|$)/.exec(r.stack);if(r&&/__stopped/.test(r.message))return;wrong(r&&r.name?r.name+": "+r.message:str(r),l?+l[1]-__SHIFT__:0)});
/* A link to a new window opens none here, but Safari connects before it finds out. */
(function(){var ap=Reflect.apply,own=function(e){e.composedPath().forEach(function(n){if((n.localName==="a"||n.localName==="area")&&n.hasAttribute("target"))n.removeAttribute("target")})},
  out=function(n){n=n instanceof Element&&n.closest("a,area");return!!n&&!n.isConnected},shadow=Element.prototype.attachShadow,click=HTMLElement.prototype.click,go=EventTarget.prototype.dispatchEvent;
  addEventListener("click",own,true);
  if(shadow)Element.prototype.attachShadow=function(o){var r=ap(shadow,this,[o]);r.addEventListener("click",own,true);return r};
  HTMLElement.prototype.click=function(){if(!out(this))ap(click,this,[])};EventTarget.prototype.dispatchEvent=function(e){return out(this)?false:ap(go,this,[e])}})();
addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]"),h=a&&a.getAttribute("href"),m=h&&/^\\s*javascript:([^]*)/i.exec(h),s;if(!m)return;
  if(!e.defaultPrevented&&!/^\\s*(?:void\\b[^;]*)?;?\\s*$/.test(m[1])){s=document.createElement("script");s.src="data:text/javascript;charset=utf-8,"+encodeURIComponent(m[1]);document.head.appendChild(s);s.remove()}e.preventDefault()});
addEventListener("securitypolicyviolation",function(e){if(e.blockedURI==="inline")return tell({t:"log",warn:true,text:"A script that the program added while it ran was left out. Its code has to be part of the program."});tell({t:"log",warn:true,text:"Blocked: "+(e.blockedURI&&e.blockedURI!=="inline"&&e.blockedURI!=="eval"?e.blockedURI:e.violatedDirective)+". A program cannot load from or send to other servers."})});
var beat=performance.now();setInterval(function(){beat=performance.now()},150);
window.__n=0;
window.__turn=function(line){if(performance.now()-beat<2500)return;dead=true;wrong("This loop does not end, so it was stopped",line);beat=performance.now();throw new Error("__stopped")};
var later=function(k){var was=window[k].bind(window);window[k]=function(f){var a=[].slice.call(arguments);if(typeof f==="function")a[0]=function(){if(!dead)return f.apply(this,arguments)};return was.apply(null,a)}};
later("setTimeout");later("setInterval");
var raf=window.requestAnimationFrame.bind(window),seen=0,due=[50,400],shot=0;
var small=function(){var c=null;document.querySelectorAll("canvas").forEach(function(x){if(!c||x.width*x.height>c.width*c.height)c=x});if(!c||c.width<40||c.height<40)return;
  var b=c.getBoundingClientRect();if(b.width*b.height<innerWidth*innerHeight*.25)return;
  var p=document.createElement("canvas"),w=560,h=Math.round(w*c.height/c.width),H=Math.min(h,350),x;p.width=w;p.height=H;x=p.getContext("2d");x.fillStyle=getComputedStyle(document.body).backgroundColor;x.fillRect(0,0,w,H);x.drawImage(c,0,(H-h)/2,w,h);send({t:"picture",src:p.toDataURL("image/jpeg",.8)})};
window.requestAnimationFrame=function(f){return raf(function(t){if(dead)return;f(t);if(!bad&&shot<due.length&&++seen>=due[shot]){shot++;try{small()}catch(e){}}})};
addEventListener("keydown",function(e){if(e.key==="Escape")send({t:"escape"})});
window.__kept=__KEPT__;window.__keep=function(m){var s=JSON.stringify(Object.fromEntries(m));if(s.length<100000)send({t:"keep",data:s})};
addEventListener("load",function(){
  setTimeout(function(){if(!bad&&shot===0)try{small()}catch(e){}},900);
  setTimeout(function(){if(bad)return;var b=document.body,empty=!b||(!b.innerText.trim()&&!b.querySelector("canvas,svg,img,video,input,button,select,textarea")&&![].some.call(b.querySelectorAll("*"),function(x){var s=getComputedStyle(x);return x.offsetWidth*x.offsetHeight>400&&(s.backgroundImage!=="none"||s.backgroundColor!=="rgba(0, 0, 0, 0)")}));
    send({t:"stands",empty:empty})},1200)});
try{Object.defineProperty(window,"parent",{value:window});Object.defineProperty(window,"top",{value:window})}catch(e){}
})();
`;
/** No links and frames in what the program is written as either: see COMMON. */
const tidy = (html: string) => html.replace(/<(?:link|iframe|frame|object|embed|portal|fencedframe)(?![\w-])(?:"[^"]*"|'[^']*'|[^'">])*>?/gi, (tag) => `<!--${newlines(tag)}-->`);
const oneLine = (js: string) => js.replace(/\n\s*/g, "");

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? null;
/** Comments and the like, in which a tag is only text. Their length stays, so places do. */
const hushed = (html: string) => html.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, " "));

/** A program of another kind as a page, with its first line on the first line. */
function asPage(lang: CodeLang, text: string, name: string): string {
  if (lang === "html") {
    if (/<(?:!doctype|html)\b/i.test(text)) return text;
    const svg = /^\s*(?:<\?xml[^>]*>\s*)?<svg\b/i.test(text);
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name.replace(/[<&]/g, " ")}</title>${svg ? "<style>body{margin:0;min-height:100vh;display:grid;place-items:center}svg{max-width:100%;max-height:100vh}</style>" : ""}<body>${text}`;
  }
  const js = text.replace(/<\/(script)/gi, "<\\/$1");
  const module = /^\s*(?:import|export)\b/m.test(js);
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name.replace(/[<&]/g, " ")}</title><body style="margin:0">${lang === "jsx" ? '<div id="root"></div>' : ""}<script${lang === "jsx" ? ' type="text/babel"' : module ? ' type="module"' : ""}>${js}</script>`;
}

export interface BuildOptions {
  lang: CodeLang;
  text: string;
  name: string;
  /** Where the libraries are, ending in "/kit/". With `inline` they are put into the page instead. */
  kit: string;
  inline?: (id: CodeKit) => string;
  /** Beside the chat, with its reports. Without, a page that stands by itself. */
  report?: boolean;
  /**
   * How this browser tells of an error, as kit/frame.html found out: the line it gives for a mistake in the fourth line
   * of a page. 0 where scripts come as addresses instead, whose lines are always counted from their own start.
   */
  at?: number;
  /** What the program put into its storage before. */
  kept?: Record<string, string>;
}

/** The libraries a program needs, in the order they have to come. */
export function kitsOf(o: Pick<BuildOptions, "lang" | "text" | "name">): CodeKit[] {
  const kits: CodeKit[] = [];
  buildPage({ ...o, kit: "", inline: (id) => (kits.push(id), "") });
  return kits;
}

export function buildPage(o: BuildOptions): Built {
  if (o.lang === "py") {
    const written = !!o.at;
    const { body, script } = pythonPage(o.text, o.kit);
    // It asks the page around it for its files, so there is no address that it may connect to.
    const policy = policyOf(o.kit, written).replace("blob: data:;", "blob: data: 'wasm-unsafe-eval';").replace("connect-src data: blob:", "connect-src 'none'");
    return { doc: `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">${body}${written ? `<script>${escapeScript(script)}</script>` : `<script src="data:text/javascript;charset=utf-8,${encodeURIComponent(script)}"></script>`}` };
  }
  const page = asPage(o.lang, o.text, o.name);
  const kits: CodeKit[] = [];
  const want = (id: CodeKit | "") => void (id && !kits.includes(id) && kits.push(id));
  const quiet = hushed(page);
  let out = "";
  let at = 0;
  const missing: CodeProblem[] = [];
  /** How a script gets into the page, as text or as an address, and whether its lines are counted from its own start. */
  const at4 = o.report ? (o.at ?? 0) : 4;
  const written = at4 > 0;
  const afresh = at4 < 4;
  /** A script of the program. The lines before it go along where the browser would not count them. */
  const run = (js: string, before: number, tag = "") => (written ? `<script${tag}>${afresh ? "\n".repeat(before) : ""}${escapeScript(js)}</script>` : `<script${tag.replace(/\s(?:async|defer|nomodule|charset|integrity|crossorigin)\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, "")} src="data:text/javascript;charset=utf-8,${encodeURIComponent("\n".repeat(before) + js)}"></script>`);
  try {
    for (const m of quiet.matchAll(SCRIPT)) {
      const body = page.slice(m.index + m[0].indexOf(">", 7) + 1, m.index + m[0].lastIndexOf("</"));
      const tag = m[1]!;
      const src = attr(tag, "src");
      const type = (attr(tag, "type") ?? "").toLowerCase();
      const before = linesTo(page, m.index + m[0].length - m[0].slice(m[0].indexOf(">") + 1).length) - 1;
      let put: string;
      if (src !== null) {
        const id = kitOf(src);
        if (id === null) missing.push({ text: `“${src.split("/").pop() || src}” is not one of the built-in libraries, and nothing can be loaded from the internet`, line: before + 1 });
        if (id !== null) want(id);
        put = newlines(m[0]);
      } else if (type === "importmap" || type === "speculationrules") put = newlines(m[0]);
      else if (type === "text/babel" || type === "text/jsx" || type === "text/typescript" || type === "module") {
        const jsx = type !== "module" || /<\/?[A-Z]\w*|return\s*\(\s*</.test(body);
        if (jsx && type !== "text/typescript") want("react");
        for (const i of body.matchAll(/\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']/gm)) {
          const id = kitOf(i[1] ?? i[2]!);
          if (id === null) missing.push({ text: `“${i[1] ?? i[2]}” is not one of the built-in libraries`, line: before + linesTo(body, i.index) });
          else want(id);
        }
        try {
          put = run(asModule(body, jsx, !!o.report, before), before);
        } catch (err) {
          return { problem: problemOf(err, before) };
        }
      } else if (type && !/javascript|ecmascript/.test(type)) put = tidy(page.slice(m.index, m.index + m[0].length));
      else {
        try {
          const code = guardLoops(body, false, before);
          put = run(o.report ? code : body, before, tag);
        } catch (err) {
          // Written as a module without saying so.
          if (/^\s*import\b/m.test(body)) {
            for (const i of body.matchAll(/\bfrom\s*["']([^"']+)["']/g)) want(kitOf(i[1]!) ?? "");
            put = run(asModule(body, false, !!o.report, before), before);
          } else return { problem: problemOf(err, before) };
        }
      }
      out += tidy(page.slice(at, m.index)) + put;
      at = m.index + m[0].length;
    }
  } catch (err) {
    return { problem: problemOf(err, 0) };
  }
  if (missing[0]) return { problem: missing[0] };
  out += tidy(page.slice(at));
  for (const [id, uses] of USES) if (uses.test(page)) want(id);
  if (o.lang === "jsx") want("react");
  if (!kits.includes("tailwind") && TAILWIND.test(page) && !/\.(?:flex|grid|hidden|rounded-\w+)\s*\{/.test(page)) want("tailwind");
  const scripts = kits.map((id) => (o.inline ? `<script data-kit="${id}">${escapeScript(o.inline(id))}</script>` : `<script src="${o.kit}${id}.js"></script>`)).join("");
  const setup = o.report ? REPORT.replaceAll("__SHIFT__", String(written ? at4 - (afresh ? 1 : 4) : 0)).replace("__KEPT__", () => JSON.stringify(o.kept ?? {}).replace(/</g, "\\u003c")) : "";
  const head = `<meta http-equiv="Content-Security-Policy" content="${policyOf(o.inline ? "" : o.kit, written)}">${run(oneLine(setup + COMMON + STORE), 0)}${scripts}`;
  // In front of everything the program brings, so that nothing of it runs or loads before.
  const type = /^\s*<!doctype[^>]*>/i.exec(out)?.[0] ?? "";
  return { doc: `${type || "<!doctype html>"}${head}${out.slice(type.length)}` };
}

/* ---------------- one file ---------------- */

const SOURCE = "gleamsuite/source";

/** What a page made here was written as; null for any other page. */
export function sourceOf(html: string): { lang: CodeLang; text: string } | null {
  const m = new RegExp(`<script type="${SOURCE}" data-lang="(html|js|jsx)">([^<]*)</script>\\s*$`).exec(html);
  try {
    return m && { lang: m[1] as CodeLang, text: decodeURIComponent(m[2]!) };
  } catch {
    return null;
  }
}

/**
 * The program as one file that opens in any browser: everything it needs is in it, and it still cannot reach the
 * internet. What was written stays in it as it was, so it can be gone on with.
 */
export function oneFile(o: Omit<BuildOptions, "report" | "kept" | "kit" | "inline"> & { inline: (id: CodeKit) => string }): Built {
  const built = buildPage({ ...o, kit: "" });
  if (!built.doc) return built;
  const source = `<script type="${SOURCE}" data-lang="${o.lang}">${encodeURIComponent(o.text)}</script>`;
  return { doc: `${built.doc}\n${source}\n` };
}
