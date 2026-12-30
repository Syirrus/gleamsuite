// Snake in 3D. Change the numbers and tap Run.
const SIZE = 15;            // fields on each side
const SPEED = 7;            // fields a second
const SNAKE = 0x2f8f7a;
const APPLE = 0xe5484d;
const GROUND = 0xf1ede4;
const FIELDS = ["#f6efdf", "#e4d9c1"];

// ---- the stage ----
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(GROUND);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
scene.add(new THREE.HemisphereLight(0xffffff, 0xb9ae98, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(-7, 16, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
scene.add(sun);

const board = document.createElement("canvas");
board.width = board.height = SIZE * 16;
const pen = board.getContext("2d");
for (let i = 0; i < SIZE * SIZE; i++) {
  pen.fillStyle = FIELDS[i % 2];
  pen.fillRect((i % SIZE) * 16, Math.floor(i / SIZE) * 16, 16, 16);
}
const floor = new THREE.Mesh(
  new THREE.BoxGeometry(SIZE, 0.6, SIZE),
  new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(board), roughness: 1 }),
);
floor.position.y = -0.8;
floor.receiveShadow = true;
scene.add(floor);

// ---- the snake and the apple ----
const ball = (radius, color) => {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 28, 20),
    new THREE.MeshStandardMaterial({ color, roughness: 0.45 }),
  );
  mesh.castShadow = true;
  scene.add(mesh);
  return mesh;
};
const body = [];
const head = ball(0.52, SNAKE);
for (const side of [-1, 1]) {
  const eye = ball(0.13, 0xffffff);
  eye.position.set(0.36, 0.26, side * 0.23);
  const dot = ball(0.07, 0x111111);
  dot.position.set(0.45, 0.28, side * 0.24);
  head.add(eye, dot);
}
const apple = ball(0.42, APPLE);

document.body.insertAdjacentHTML("beforeend", `
  <style>
    body { margin: 0; overflow: hidden; touch-action: none; user-select: none }
    #score { position: fixed; top: 14px; left: 0; right: 0; text-align: center;
      font: 700 34px system-ui; color: #1d1c19; pointer-events: none }
    #hint { position: fixed; bottom: 20px; left: 0; right: 0; text-align: center;
      font: 600 16px system-ui; color: #1d1c19; pointer-events: none }
  </style>
  <div id="score">0</div><div id="hint"></div>`);
const say = (id, text) => (document.getElementById(id).textContent = text);

// ---- the rules ----
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const any = () => Math.floor(Math.random() * SIZE);
let snake, before, way, turns, score, playing, since;

function start(byHand) {
  snake = [[7, 7], [6, 7], [5, 7], [4, 7]];
  before = snake;
  way = [1, 0];
  turns = [];
  score = 0;
  since = 0;
  playing = byHand;
  say("score", 0);
  say("hint", byHand ? "" : "Swipe or press an arrow key to play");
  placeApple();
}

function placeApple() {
  do {
    apple.at = [any(), any()];
  } while (snake.some((part) => same(part, apple.at)));
}

const blocked = (p) => p.some((n) => n < 0 || n >= SIZE) || snake.some((part) => same(part, p));

// Nobody plays yet: it finds its own way.
function wander() {
  const far = ([x, y]) => Math.abs(x + snake[0][0] - apple.at[0]) + Math.abs(y + snake[0][1] - apple.at[1]);
  const free = [[1, 0], [-1, 0], [0, 1], [0, -1]]
    .filter(([x, y]) => !blocked([snake[0][0] + x, snake[0][1] + y]))
    .sort((a, b) => far(a) - far(b));
  if (free.length) way = free[0];
}

function step() {
  if (!playing) wander();
  else if (turns.length) way = turns.shift();
  const next = [snake[0][0] + way[0], snake[0][1] + way[1]];
  if (blocked(next)) {
    console.log(playing ? `Game over with ${score} points` : "It got stuck and begins again");
    return start(false);
  }
  before = snake;
  snake = [next, ...snake];
  if (same(next, apple.at)) {
    score += 1;
    say("score", score);
    placeApple();
  } else {
    snake.pop();
  }
}

function turn(x, y) {
  if (!playing) start(true);
  const last = turns[turns.length - 1] || way;
  if (last[0] !== -x || last[1] !== -y) turns.push([x, y]);
}

// ---- keys and swipes ----
const KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
addEventListener("keydown", (e) => {
  if (!KEYS[e.key]) return;
  e.preventDefault();
  if (!e.repeat) turn(...KEYS[e.key]);
});
let from = null;
addEventListener("pointerdown", (e) => (from = [e.clientX, e.clientY]));
addEventListener("pointermove", (e) => {
  if (!from) return;
  const [x, y] = [e.clientX - from[0], e.clientY - from[1]];
  if (Math.max(Math.abs(x), Math.abs(y)) < 24) return;
  from = [e.clientX, e.clientY];
  if (Math.abs(x) > Math.abs(y)) turn(Math.sign(x), 0);
  else turn(0, Math.sign(y));
});
addEventListener("pointerup", () => (from = null));

// ---- drawing ----
function fit() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  const far = (SIZE * 0.62) / Math.tan((20 * Math.PI) / 180) / Math.min(1, camera.aspect * 1.12);
  camera.position.set(0, far * 0.86, far * 0.56);
  camera.lookAt(0, 0, 0.5);
  camera.updateProjectionMatrix();
}
addEventListener("resize", fit);

const put = (mesh, [x, y], high) => mesh.position.set(x - SIZE / 2 + 0.5, high, y - SIZE / 2 + 0.5);
const between = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

let last = performance.now();
function draw(now) {
  since += Math.min(0.1, (now - last) / 1000) * SPEED;
  last = now;
  if (since >= 1) {
    since %= 1;
    step();
  }
  const at = snake.map((part, i) => between(before[i] || part, part, since));
  put(head, at[0], 0.02);
  const facing = Math.atan2(-way[1], way[0]);
  head.rotation.y += Math.atan2(Math.sin(facing - head.rotation.y), Math.cos(facing - head.rotation.y)) * 0.3;
  // Two balls for each field make a smooth body.
  for (let i = 0; i < at.length * 2 - 2 || i < body.length; i++) {
    body[i] = body[i] || ball(0.44, SNAKE);
    body[i].visible = i < at.length * 2 - 2;
    if (!body[i].visible) continue;
    const k = Math.floor(i / 2);
    put(body[i], i % 2 ? at[k + 1] : between(at[k], at[k + 1], 0.5), -0.04);
    body[i].scale.setScalar(1 - (i / (at.length * 2)) * 0.35);
  }
  put(apple, apple.at, 0.02 + Math.sin(now / 260) * 0.09);
  renderer.render(scene, camera);
  requestAnimationFrame(draw);
}

fit();
start(false);
requestAnimationFrame(draw);
