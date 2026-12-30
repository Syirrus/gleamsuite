import { BANDS, clamp, mix, type Paint, type Sound } from "./brush";

/*
 * The tunnel: every ring is the sound of one moment, and flies towards you. The graphics chip draws it. The rings lie
 * in a small picture, one line for each moment, of which a new line is written 25 times a second; where they stand and
 * how they glow is worked out on the chip.
 */

const RINGS = 84;
const POINTS = 300;
const WIDE = 96;
const STEP = 0.04;

const HEAD = `#version 300 es
precision highp float;precision highp int;
`;
const RING = `${HEAD}
uniform sampler2D D;uniform int slot;uniform float ph,t;uniform vec2 half_,ctr;uniform float unit,dpr;
out float side,age,lift,loud,seed,along;
const float TAU=6.2831853;const int R=${RINGS},TX=${WIDE};
float hash(float n){return fract(sin(n*12.9898)*43758.5453);}
vec2 path(float T){return vec2(sin(T*.43)*.55+sin(T*.91)*.18,cos(T*.37)*.40);}
vec4 at(float u,int row){
  float p=fract(u)*float(TX);int i=int(p)+TX;float f=p-floor(p),g=1.-f;
  vec4 w=vec4(g*g*g,3.*f*f*f-6.*f*f+4.,3.*g*g*g-6.*g*g+4.,f*f*f)/6.;
  return texelFetch(D,ivec2((i-1)%TX,row),0)*w.x+texelFetch(D,ivec2(i%TX,row),0)*w.y+texelFetch(D,ivec2((i+1)%TX,row),0)*w.z+texelFetch(D,ivec2((i+2)%TX,row),0)*w.w;
}
vec2 place(float u,int row,float a,float T,float s,float s2){
  float th=u*TAU;vec4 h=at(u,row);
  float r=1.+h.x*2.1+h.y*.13+.05*sin(2.*th+T*.9)+.03*sin(3.*th-T*1.4)+a*a*(.09*sin(4.*th+s*6.3+T*1.6)+.05*sin(9.*th+s2*6.3))+a*h.x*.35*(s-.5);
  float z=9.*pow(.105,a)*(1.+a*.06*sin(4.*th+s2*6.3)+.03*a*sin(7.*th+s*9.));
  vec2 q=vec2(sin(th),cos(th))*r+(path(T)-path(t-float(R)*${STEP}))*(1.-a);
  return ctr+q*unit*3.7/z;
}
void main(){
  int i=gl_VertexID>>1;float sd=float(gl_VertexID&1)*2.-1.,k=float(gl_InstanceID),u=float(i)/${POINTS}.,a=(k+ph)/float(R),T=t-(k+ph)*${STEP};
  int n=slot-gl_InstanceID,row=((n%R)+R)%R;
  float s=hash(float(((n%997)+997)%997)),s2=hash(s*91.7+3.);
  vec2 p=place(u,row,a,T,s,s2),d=place(u+.0022,row,a,T,s,s2)-place(u-.0022,row,a,T,s,s2);
  float l=length(d);vec2 nn=l>1e-4?vec2(-d.y,d.x)/l:vec2(0.);
  p+=nn*sd*max(1.15*dpr,unit*.0165*3.7/(9.*pow(.105,a))*(.8+.5*s));
  vec4 h=at(u,row);side=sd;age=a;lift=h.x;loud=h.y;seed=s;along=u;
  gl_Position=vec4(p/half_*vec2(1.,-1.)-vec2(1.,-1.),0.,1.);
}`;
const GLOW = `${HEAD}
in float side,age,lift,loud,seed,along;uniform vec3 hot,mid,cool;out vec4 o;
void main(){
  float v=abs(side),core=pow(1.-v,1.5),skin=smoothstep(1.,.72,v);
  vec3 c=mix(hot,mid,smoothstep(.06,.42,age+seed*.1-.05));c=mix(c,cool,smoothstep(.42,.86,age+lift*.35));
  float glint=.55+.45*sin(along*6.2831853*(5.+floor(seed*7.))+seed*40.)*sin(along*6.2831853*11.+seed*17.);
  float b=mix(1.5,.50,smoothstep(0.,.42,age))*(.30+loud*1.15)*mix(1.,glint*1.25,smoothstep(.25,.7,age))*(1.+lift*.9);
  float edge=smoothstep(1.,.80,age);
  vec3 e=c*b*core+vec3(1.)*pow(core,3.)*(smoothstep(.16,0.,age)*(.35+loud*.9)+lift*.18)*b;
  o=vec4(e*edge,skin*edge);
}`;
const FULL = `${HEAD}
out vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}`;
const BLUR = `${HEAD}
in vec2 uv;uniform sampler2D I;uniform vec2 d;out vec4 o;
void main(){vec3 c=texture(I,uv).rgb*.1964;
  c+=(texture(I,uv+d*1.4118).rgb+texture(I,uv-d*1.4118).rgb)*.2969;
  c+=(texture(I,uv+d*3.2941).rgb+texture(I,uv-d*3.2941).rgb)*.0945;
  c+=(texture(I,uv+d*5.1765).rgb+texture(I,uv-d*5.1765).rgb)*.0104;o=vec4(c,1.);}`;
const LAY = `${HEAD}
in vec2 uv;uniform sampler2D I,G,H;uniform vec3 bg;uniform float gain;out vec4 o;
void main(){vec3 r=texture(I,uv).rgb*1.1+texture(G,uv).rgb*.75+texture(H,uv).rgb*.85;
  r=1.-exp(-r*1.35);r=max(mix(vec3(dot(r,vec3(.3,.5,.2))),r,1.18),0.);o=vec4(bg*(1.-gain*.7)+r*gain,1.);}`;

type Names = Record<string, WebGLUniformLocation | null>;
interface Program {
  p: WebGLProgram;
  u: Names;
}
interface Layer {
  x: WebGLTexture;
  f: WebGLFramebuffer;
  w: number;
  h: number;
}
export interface Look {
  t: number;
  /** In pixels of the page, with how many of the screen each has. */
  w: number;
  h: number;
  dpr: number;
  /** The height it flies to. */
  y: number;
  /** 1 as a picture of its own, less behind another. */
  gain: number;
  sound: Sound;
  paint: Paint;
}

export class Tunnel {
  private readonly gl: WebGL2RenderingContext;
  private readonly el: HTMLCanvasElement;
  private ring!: Program;
  private blur!: Program;
  private lay!: Program;
  private data!: WebGLTexture;
  private vao!: WebGLVertexArrayObject;
  private layers: Layer[] = [];
  private size = [0, 0];
  private have: number | null = null;
  private lost = false;
  private readonly line = new Uint8Array(WIDE * 4);

  /** Null where the browser has no WebGL 2. */
  static on(el: HTMLCanvasElement): Tunnel | null {
    const gl = el.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "high-performance" });
    if (!gl) return null;
    try {
      return new Tunnel(el, gl);
    } catch (err) {
      console.warn("The tunnel cannot be drawn here.", err);
      return null;
    }
  }
  private constructor(el: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    [this.el, this.gl] = [el, gl];
    this.make();
    el.addEventListener("webglcontextlost", this.gone);
    el.addEventListener("webglcontextrestored", this.back);
  }
  private readonly gone = (e: Event) => {
    e.preventDefault();
    this.lost = true;
  };
  private readonly back = () => {
    this.make();
    this.lost = false;
  };
  close() {
    this.el.removeEventListener("webglcontextlost", this.gone);
    this.el.removeEventListener("webglcontextrestored", this.back);
    this.lost = true;
    // Otherwise the browser keeps it until it cleans up by itself, and only has room for a few.
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
  /** Another song, or another place in it: all rings are written anew. */
  forget() {
    this.have = null;
  }

  private program(vertex: string, fragment: string): Program {
    const { gl } = this;
    const p = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(kind)!;
      gl.shaderSource(s, text);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    const u: Names = {};
    for (let i = 0; i < (gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number); i++) {
      const { name } = gl.getActiveUniform(p, i)!;
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }
  private texture(w: number, h: number, sharp = false): WebGLTexture {
    const { gl } = this;
    const x = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, x);
    const near = sharp ? gl.NEAREST : gl.LINEAR;
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, near], [gl.TEXTURE_MAG_FILTER, near], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return x;
  }
  private make() {
    this.ring = this.program(RING, GLOW);
    this.blur = this.program(FULL, BLUR);
    this.lay = this.program(FULL, LAY);
    this.data = this.texture(WIDE, RINGS, true);
    this.vao = this.gl.createVertexArray();
    this.layers = [];
    this.have = null;
    this.size = [0, 0];
  }
  private fit(w: number, h: number) {
    if (this.size[0] === w && this.size[1] === h) return;
    const { gl } = this;
    for (const l of this.layers) {
      gl.deleteTexture(l.x);
      gl.deleteFramebuffer(l.f);
    }
    this.size = [(this.el.width = w), (this.el.height = h)];
    this.layers = [1, 4, 4, 12, 12].map((by) => {
      const [a, b] = [Math.max(2, (w / by) | 0), Math.max(2, (h / by) | 0)];
      const x = this.texture(a, b);
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0);
      return { x, f, w: a, h: b };
    });
  }
  /** The ring of one moment: low tones above, high ones below, and only what stands out of the rest reaches outwards. */
  private write(sound: Sound, n: number) {
    const { gl, line } = this;
    const T = n * STEP;
    line.fill(0);
    if (T >= 0) {
      const w = Array.from({ length: BANDS }, (_, b) => sound.raw(T, b) * 0.6 + sound.raw(T + 0.05, b) * 0.4);
      const all = w.reduce((a, b) => a + b, 0) / BANDS;
      const low = w.slice(0, 12).reduce((a, b) => a + b, 0) / 12;
      const last = BANDS - 1;
      const v = w.map((_, b) => (w[Math.max(0, b - 2)]! + w[Math.max(0, b - 1)]! * 2 + w[b]! * 3 + w[Math.min(last, b + 1)]! * 2 + w[Math.min(last, b + 2)]!) / 9);
      const top = Math.max(...v) + 0.001;
      const loud = clamp(low * 0.75 + all * 0.55) * 255;
      for (let i = 0; i < WIDE; i++) {
        const m = Math.abs(((((i / WIDE + 0.5 + Math.sin(T * 0.21) * 0.09) % 1) + 1) % 1) - 0.5) * 2;
        const b = clamp(m ** 0.92) * last;
        const j = b | 0;
        const z = mix(v[j]!, v[Math.min(last, j + 1)]!, b - j);
        line[i * 4] = clamp((z / top - 0.6) / 0.4) ** 1.5 * clamp(top * 1.25 - 0.12) * 255;
        line[i * 4 + 1] = loud;
        line[i * 4 + 3] = 255;
      }
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, ((n % RINGS) + RINGS) % RINGS, WIDE, 1, gl.RGBA, gl.UNSIGNED_BYTE, line);
  }
  private full(to: Layer | null, { p, u }: Program, set: (u: Names) => void) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null);
    gl.viewport(0, 0, to ? to.w : this.size[0]!, to ? to.h : this.size[1]!);
    gl.useProgram(p);
    set(u);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  private bind(n: number, x: WebGLTexture) {
    this.gl.activeTexture(this.gl.TEXTURE0 + n);
    this.gl.bindTexture(this.gl.TEXTURE_2D, x);
  }

  draw({ t, w, h, dpr, y, gain, sound, paint }: Look) {
    if (this.lost) return;
    const { gl } = this;
    this.fit(Math.max(2, Math.round(w * dpr)), Math.max(2, Math.round(h * dpr)));
    gl.bindVertexArray(this.vao);
    this.bind(0, this.data);
    const slot = Math.floor(t / STEP);
    const { have } = this;
    for (let n = have === null || slot < have || slot - have >= RINGS ? slot - RINGS + 1 : have + 1; n <= slot; n++) this.write(sound, n);
    this.have = slot;

    const [sharp, small, small2, wide, wide2] = this.layers as [Layer, Layer, Layer, Layer, Layer];
    gl.bindFramebuffer(gl.FRAMEBUFFER, sharp.f);
    gl.viewport(0, 0, sharp.w, sharp.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const { p, u } = this.ring;
    gl.useProgram(p);
    gl.uniform1i(u.D!, 0);
    gl.uniform1i(u.slot!, slot);
    gl.uniform1f(u.ph!, t / STEP - slot);
    gl.uniform1f(u.t!, t);
    gl.uniform2f(u.half_!, sharp.w / 2, sharp.h / 2);
    gl.uniform2f(u.ctr!, (w / 2) * dpr, y * dpr);
    gl.uniform1f(u.unit!, Math.min(w * 0.5, h * 0.36, 430) * dpr);
    gl.uniform1f(u.dpr!, dpr * 0.62);
    (["hot", "mid", "cool"] as const).forEach((name, i) => gl.uniform3f(u[name]!, paint.tun[i]![0] / 255, paint.tun[i]![1] / 255, paint.tun[i]![2] / 255));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (POINTS + 1) * 2, RINGS);
    gl.disable(gl.BLEND);

    const blur = (from: Layer, a: Layer, b: Layer, by: number) => {
      this.full(a, this.blur, (q) => (this.bind(0, from.x), gl.uniform1i(q.I!, 0), gl.uniform2f(q.d!, by / a.w, 0)));
      this.full(b, this.blur, (q) => (this.bind(0, a.x), gl.uniform1i(q.I!, 0), gl.uniform2f(q.d!, 0, by / a.h)));
    };
    blur(sharp, small, small2, 1);
    blur(small2, wide, wide2, 1.15);
    this.full(null, this.lay, (q) => {
      [sharp, small2, wide2].forEach((l, i) => this.bind(i, l.x));
      gl.uniform1i(q.I!, 0);
      gl.uniform1i(q.G!, 1);
      gl.uniform1i(q.H!, 2);
      gl.uniform3f(q.bg!, paint.g[0] / 255, paint.g[1] / 255, paint.g[2] / 255);
      gl.uniform1f(q.gain!, gain);
    });
    gl.activeTexture(gl.TEXTURE0);
  }
}
