/*
 * Python in the room that programs of Re:Search run in: see code-run.ts and apps/web/kit. Python itself is Pyodide, a
 * build of it for browsers. It runs in a worker of the frame, so the page around it never stands still, and taking the
 * frame away ends whatever it was doing.
 *
 * The room lets nothing in from outside. What Python consists of is therefore handed in by the page around the frame,
 * which reads it from /kit/python of this GleamSuite, file by file and only by name.
 */

/** The folder its files are in, so that a browser can keep them for good. The version of the package "pyodide". */
export const PYTHON_VERSION = "314.0.8";
/** What can be imported besides what Python brings. Their files come from the list in the package. */
export const PYTHON_PACKAGES = ["numpy", "pandas", "matplotlib", "sympy"] as const;
/** A file of that folder, and nothing that leads out of it. */
export const isPythonFile = (name: unknown): name is string => typeof name === "string" && /^[\w-][\w.+-]{0,120}\.(?:whl|zip|wasm|json)$/.test(name);

const PRINTED = 200_000;
const PICTURES = 30;

/** Before the program: pictures instead of windows, and plain words where something cannot work here. */
const BEFORE = `
import builtins, sys
sys.stdout.reconfigure(line_buffering=True)
sys.stderr.reconfigure(line_buffering=True)
def _no_input(*_):
    raise RuntimeError("input() does not work here. Put the values at the top of the program instead")
builtins.input = _no_input
def _gs_pictures(show):
    import logging
    logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)
    import matplotlib
    matplotlib.use("agg")
    import matplotlib.pyplot as plt, io, base64, warnings
    plt.rcParams.update({"figure.dpi": 100, "savefig.dpi": 200, "font.size": 11})
    def out(*_, **__):
        sys.stdout.flush()
        for n in plt.get_fignums():
            f = io.BytesIO()
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                plt.figure(n).savefig(f, format="png", bbox_inches="tight", pad_inches=0.15)
            show(base64.b64encode(f.getvalue()).decode())
        plt.close("all")
    plt.show = out
    return out
`;

/**
 * In the worker. `__KIT__` is where the files are, for the two that are scripts. It is a worker of the plain kind, since
 * Chrome starts no other in a frame without an origin; Pyodide takes it for the other one when it has no importScripts.
 */
const WORKER = `
self.importScripts=()=>{throw new Error("not here")};
(async()=>{
const wants=new Map(),post=self.postMessage.bind(self);let n=0,start;
const begin=new Promise(r=>{start=r});
addEventListener("message",e=>{const m=e.data,w=wants.get(m.n);if(m.text!==undefined)start(m.text);else if(w){wants.delete(m.n);m.data?w[0](m.data):w[1](new Error("missing"))}});
self.fetch=async u=>{const file=new URL(u.url||u,"__KIT__").pathname.split("/").pop();const data=await new Promise((a,b)=>{wants.set(++n,[a,b]);post({t:"want",n,file})});
  return new Response(data,{headers:{"content-type":file.endsWith(".wasm")?"application/wasm":file.endsWith(".json")?"application/json":"application/octet-stream"}})};
const tell=(kind)=>{const d=new TextDecoder();return{write:b=>{post({t:kind,text:d.decode(b,{stream:true})});return b.length},isatty:false}};
let py,pictures;
try{
  const {loadPyodide}=await import("__KIT__pyodide.mjs");
  py=await loadPyodide({indexURL:"__KIT__"});
  py.setStdout(tell("text"));py.setStderr(tell("warn"));
  py.runPython(__BEFORE__);
}catch(e){post({t:"end",text:"Python could not be started. Check your connection and run it again.",why:String(e)});return}
const text=await begin;
try{
  const got=[];
  await py.loadPackagesFromImports(text,{messageCallback(){},errorCallback(m){got.push(m)}});
  if(got.length){post({t:"end",text:"A library could not be loaded. Check your connection and run it again.",why:got.join(" ")});throw 0}
  if(py.loadedPackages.matplotlib)pictures=py.globals.get("_gs_pictures")(d=>post({t:"picture",data:d}));
  post({t:"runs"});
  await py.runPythonAsync(text,{filename:"program.py"});
  if(pictures)pictures();
  py.runPython("sys.stdout.flush();sys.stderr.flush()");
  post({t:"end"});
}catch(e){
  if(e!==0){
    try{if(pictures)pictures();py.runPython("import sys;sys.stdout.flush();sys.stderr.flush()")}catch(x){}
    const all=String(e&&e.message||e).trimEnd(),lines=all.split("\\n"),at=[...all.matchAll(/File "program\\.py", line (\\d+)/g)].pop();
    let i=lines.length-1;while(i>0&&!/^[A-Za-z_][\\w.]*(?:: |$)/.test(lines[i]))i--;
    if(/^SystemExit(?:: (?:0|None))?$/.test(lines[i]))post({t:"end"});
    else post({t:"end",text:lines.slice(i).join("\\n").slice(0,900),line:at?+at[1]:0});
  }
}
})();
`;

/** Around the worker: what was printed, the pictures, and how far it is. It hands on only what it can show as text or as a picture. */
const PAGE = `
(function(){
var up=parent,send=function(m,t){m.gsRun=1;up.postMessage(m,"*",t||[])},out=document.getElementById("out"),state=document.getElementById("state"),
  pre=null,printed=0,shots=0,shown=0,over=false,failed=false,
  worker=new Worker(URL.createObjectURL(new Blob([__WORKER__],{type:"text/javascript"}))),
  end=function(m){if(over)return;over=true;worker.terminate();state.remove();document.body.dataset.done="";
    if(m&&m.text)send({t:"error",text:m.text,line:m.line||0});else{if(!shown){out.appendChild(document.createElement("p")).textContent="It ran, and printed nothing."}send({t:"stands",empty:!shown})}},
  print=function(text,warn){text=String(text);if(!text)return;printed+=text.length;if(text.trim())shown++;
    if(!pre||pre.warn!==warn){pre=out.appendChild(document.createElement("pre"));pre.warn=warn;if(warn)pre.className="warn"}
    pre.appendChild(document.createTextNode(text));if(warn)send({t:"log",warn:true,text:text.trim().slice(0,2000)});
    if(printed>${PRINTED})end({text:"It printed more than fits here, so it was stopped"})},
  picture=function(data){if(typeof data!=="string"||!/^[\\w+/=]+$/.test(data)||++shots>${PICTURES})return;shown++;pre=null;
    var img=new Image(),mine=shots;img.alt="Chart "+shots;img.onload=function(){img.style.width=img.naturalWidth/2+"px";if(mine===1)small(img)};img.src="data:image/png;base64,"+data;out.appendChild(img)},
  small=function(img){var c=document.createElement("canvas"),x;c.width=560;c.height=Math.min(350,Math.round(560*img.naturalHeight/img.naturalWidth));x=c.getContext("2d");x.fillStyle="#fff";x.fillRect(0,0,c.width,c.height);
    var k=Math.min(c.width/img.naturalWidth,c.height/img.naturalHeight),w=img.naturalWidth*k,h=img.naturalHeight*k;x.drawImage(img,(c.width-w)/2,(c.height-h)/2,w,h);send({t:"picture",src:c.toDataURL("image/jpeg",.85)})};
worker.onmessage=function(e){var m=e.data||{};if(over)return;
  if(m.t==="want")send({t:"want",n:m.n,file:m.file});else if(m.t==="text")print(m.text,false);else if(m.t==="warn")print(m.text,true);else if(m.t==="picture")picture(m.data);
  else if(m.t==="runs")state.lastChild.textContent="Running";else if(m.t==="end"){if(m.why&&typeof m.why==="string")send({t:"log",warn:true,text:m.why.slice(0,2000)});end({text:typeof m.text==="string"?m.text:"",line:typeof m.line==="number"?m.line:0})}};
worker.onerror=function(e){end({text:"Python could not be started here"+(e.message?": "+e.message:"")})};
addEventListener("message",function(e){var m=e.data;if(e.source===up&&m&&typeof m.n==="number")worker.postMessage({n:m.n,data:m.data},m.data?[m.data]:[])});
addEventListener("pagehide",function(){send({t:"left"})});
addEventListener("keydown",function(e){if(e.key==="Escape")send({t:"escape"})});
worker.postMessage({text:__TEXT__});
setTimeout(function(){if(state.lastChild.textContent!=="Running")state.lastChild.textContent="Getting Python ready. The first time takes a little longer"},2500);
})();
`;
const STYLE = `*{box-sizing:border-box}body{margin:0;padding:clamp(16px,4vw,28px);background:#fff;color:#1c2024;font:16px/1.5 system-ui,sans-serif}main{max-width:900px}
pre{margin:0 0 16px;overflow-x:auto;font:14px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;tab-size:4}.warn{color:#8a5a00}img{display:block;max-width:100%;height:auto;margin:0 0 18px}p{margin:0;color:#5b636b}
#state{display:flex;align-items:center;gap:10px;color:#5b636b}#state i{width:10px;height:10px;border-radius:50%;background:#1f7a68;animation:b 1.1s ease-in-out infinite alternate}@keyframes b{to{opacity:.25;transform:scale(.7)}}@media(prefers-reduced-motion:reduce){#state i{animation:none}}`;

/** The two parts of the page: what stands in it, and its one script. */
export function pythonPage(text: string, kit: string): { body: string; script: string } {
  const at = `${kit}python/${PYTHON_VERSION}/`;
  const worker = WORKER.replaceAll("__KIT__", at).replace("__BEFORE__", () => JSON.stringify(BEFORE));
  return {
    body: `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Python</title><style>${STYLE}</style><main id="out"></main><div id="state" role="status"><i></i><span>Getting Python ready</span></div>`,
    script: PAGE.replace("__WORKER__", () => JSON.stringify(worker)).replace("__TEXT__", () => JSON.stringify(text)),
  };
}
