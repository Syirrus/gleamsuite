/*
 * What keeps a page that anyone may have written from talking to other computers, wherever it is shown: beside the chat
 * (code-run.ts), opened from Drive, or as a file of its own. A policy does most of it. This does what policies do not:
 * see docs/design/programs.md.
 */

export const newlines = (text: string) => "\n".repeat(text.split("\n").length - 1);
export const escapeScript = (js: string) => js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
/** Comments, in which a tag is only text, emptied. Their length and their lines stay, so places do. */
export function hushed(html: string): string {
  let out = "";
  let at = 0;
  for (let from = html.indexOf("<!--"); from >= 0; from = html.indexOf("<!--", at)) {
    const end = html.indexOf("-->", from + 4);
    if (end < 0) break;
    out += html.slice(at, from) + html.slice(from, end + 3).replace(/[^\n]/g, " ");
    at = end + 3;
  }
  return out + html.slice(at);
}

/** The scripts in a page: where, all of it, its attributes and its text. Goes through once, however the page is made. */
export function* scriptsIn(html: string): Generator<{ index: number; 0: string; 1: string; 2: string }> {
  const start = /<script(?=[\s/>])/gi;
  const close = /<\/script(?=[\s/>])/gi;
  for (let m = start.exec(html); m; m = start.exec(html)) {
    const open = html.indexOf(">", m.index);
    if (open < 0) return;
    close.lastIndex = open + 1;
    const last = close.exec(html);
    const end = last ? html.indexOf(">", last.index) + 1 : 0;
    if (!last || !end) return;
    yield { index: m.index, 0: html.slice(m.index, end), 1: html.slice(m.index + 7, open), 2: html.slice(open + 1, last.index) };
    start.lastIndex = end;
  }
}

/**
 * Runs before anything of the page. Safari connects for <link rel=preconnect> whatever the policy says, no browser asks
 * the policy about calls between browsers (WebRTC), and a frame would be a window without these rules. So neither comes
 * into being, however it is written. What this uses is taken before the page could put something else there. A page that
 * was saved here brings all of this along, so it may come twice.
 */
export const GUARD = `
for(const n of["RTCPeerConnection","webkitRTCPeerConnection","RTCDataChannel","WebTransport"])try{Object.defineProperty(window,n,{value:undefined,configurable:false,writable:false})}catch(e){}
(function(){if(!Object.getOwnPropertyDescriptor(Element.prototype,"innerHTML").configurable)return;var ap=Reflect.apply,S=String,rep=S.prototype.replace,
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
`;

/** A link to a new window opens none in a frame, but Safari connects before it finds out. */
export const linkGuard = (instead: "stay" | "here"): string => LINKS.replace("__NEW__", instead === "here" ? 'n.removeAttribute("target")' : "e.preventDefault()");
const LINKS = `
(function(){var ap=Reflect.apply,own=function(e){e.composedPath().forEach(function(n){if((n.localName==="a"||n.localName==="area")&&n.hasAttribute("target"))__NEW__})},
  out=function(n){n=n instanceof Element&&n.closest("a,area");return!!n&&!n.isConnected},shadow=Element.prototype.attachShadow,click=HTMLElement.prototype.click,go=EventTarget.prototype.dispatchEvent;
  addEventListener("click",own,true);
  if(shadow)Element.prototype.attachShadow=function(o){var r=ap(shadow,this,[o]);r.addEventListener("click",own,true);return r};
  HTMLElement.prototype.click=function(){if(!out(this))ap(click,this,[])};EventTarget.prototype.dispatchEvent=function(e){return out(this)?false:ap(go,this,[e])}})();
`;

/** No links and frames in what the program is written as either: see GUARD. */
export const tidy = (html: string) => html.replace(/<(?:link|iframe|frame|object|embed|portal|fencedframe)(?![\w-])(?:"[^"]*"|'[^']*'|[^'">])*>?/gi, (tag) => `<!--${newlines(tag)}-->`);

export const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? null;

/** Tells the page around it what goes wrong, and runs the links that are written as scripts, as the policy lets none. */
const PAGE_REPORT = `
(function(){var up=parent;function s(m){try{up.postMessage({gsPageError:String(m).slice(0,500)},"*")}catch(e){}}
addEventListener("error",function(e){s(e.message||(e.target&&e.target.src?"Could not load "+e.target.src:"Error"))},true);
addEventListener("unhandledrejection",function(e){s(e.reason&&e.reason.message||e.reason)});
addEventListener("securitypolicyviolation",function(e){s(e.blockedURI==="inline"?"A script that the page added while it ran was left out. Its code has to be part of the file.":"Blocked: "+(e.blockedURI||e.violatedDirective)+" (pages cannot load from or send to other servers)")});
addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]"),m=a&&/^\\s*javascript:([^]*)/i.exec(a.getAttribute("href")),b;if(!m)return;
  if(!e.defaultPrevented){b=document.createElement("b");b.setAttribute("onclick",m[1]);b.onclick&&b.onclick()}e.preventDefault()});
})();`;

/**
 * The policy an uploaded page is served with. `sandbox` gives it an origin of its own, also when it is opened by its
 * address. Its scripts come as addresses, and none may be written into it later.
 */
export const pagePolicy = (kit: string): string =>
  [
    "sandbox allow-scripts",
    "default-src 'none'",
    `script-src 'self' ${kit} data:`,
    "script-src-attr 'unsafe-inline'",
    "worker-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join("; ");

const scriptAt = (js: string, tag = "") => `<script${tag} crossorigin src="data:text/javascript;charset=utf-8,${encodeURIComponent(js)}"></script>`;

/**
 * An uploaded page with all of this in front of what it brings. Its scripts become addresses, so that nothing can stand
 * in them that a browser might read as a tag after all.
 */
export function lockPage(html: string): string {
  const page = html.replaceAll("\0", "\ufffd");
  let out = "";
  let at = 0;
  for (const m of scriptsIn(hushed(page))) {
    const end = m.index + m[0].length;
    const open = m.index + 7 + m[1].length + 1;
    const tag = /<|\0/.test(m[1]) ? "" : m[1];
    const type = (attr(tag, "type") ?? "").toLowerCase().trim();
    out += tidy(page.slice(at, m.index));
    if (type && type !== "module" && !/javascript|ecmascript/.test(type)) out += tidy(page.slice(m.index, end));
    else if (attr(tag, "src") !== null) out += `<script${tag}></script>`;
    else out += scriptAt(page.slice(open, open + m[2].length), tag.replace(/\s(?:async|defer|nomodule|charset|integrity|crossorigin)\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, "").replace(/\/\s*$/, ""));
    at = end;
  }
  out += tidy(page.slice(at));
  const type = /^\s*<!doctype[^>]*>/i.exec(out)?.[0] ?? "";
  return `${type || "<!doctype html>"}${scriptAt(PAGE_REPORT + GUARD + linkGuard("stay"))}${out.slice(type.length)}`;
}
