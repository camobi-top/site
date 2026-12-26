import * as THREE from "three";

/* ============================================================================
 * UFSM 3D — sandbox em vista de cima do campus da UFSM (Camobi, Santa Maria/RS)
 * Prédios e ruas reais vindos do OpenStreetMap (jogo/ufsm.json).
 * ========================================================================== */

// ---------- projeção lat/lng -> mundo local (metros) ----------
let LAT0 = 0;
let LNG0 = 0;
let K1 = 0; // metros por grau de longitude
let K2 = 111132; // metros por grau de latitude

function prepararProjecao(origem) {
  LAT0 = (origem.sul + origem.norte) / 2;
  LNG0 = (origem.oeste + origem.leste) / 2;
  K1 = 111320 * Math.cos((LAT0 * Math.PI) / 180);
}

function paraMundo(lat, lng) {
  return { x: (lng - LNG0) * K1, z: (lat - LAT0) * K2 }; // norte = +z
}

// ---------- utilitários ----------
function hashInt(n) {
  n = (n ^ 61) ^ (n >>> 16);
  n = n + (n << 3);
  n = n ^ (n >>> 4);
  n = Math.imul(n, 0x27d4eb2d);
  n = n ^ (n >>> 15);
  return (n >>> 0);
}

function areaAssinada(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.z - a.z * b.x;
  }
  return s / 2;
}

function orientarCCW(poly) {
  if (areaAssinada(poly) < 0) poly.reverse();
  return poly;
}

function aabbDe(poly) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const p of poly) {
    if (p.x < minx) minx = p.x;
    if (p.x > maxx) maxx = p.x;
    if (p.z < minz) minz = p.z;
    if (p.z > maxz) maxz = p.z;
  }
  return { minx, maxx, minz, maxz };
}

// Remove o ponto final duplicado (anéis do OSM fecham com o 1º ponto) e pontos inválidos.
function limparPoligono(poly) {
  const pts = poly.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.z));
  if (pts.length > 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (a.x === b.x && a.z === b.z) pts.pop();
  }
  return pts;
}

// Triangula um polígono; devolve array de triângulos [[a,b,c], ...] ou null.
// (triangulateShape do three retorna faces, não uma lista plana de índices.)
function triangula(poly) {
  const contour = poly.map((p) => new THREE.Vector2(p.x, p.z));
  try {
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    if (!faces || !faces.length) return null;
    return faces;
  } catch (e) {
    return null;
  }
}

// Junta geometrias não-indexadas (sopa de triângulos) concatenando os atributos.
function juntarGeometrias(geos) {
  if (!geos.length) return null;
  const pos = [];
  const nor = [];
  const col = [];
  let temNormal = true;
  let temCor = true;
  for (const g of geos) {
    const p = g.getAttribute("position");
    if (!p) return null;
    pos.push(...p.array);
    const n = g.getAttribute("normal");
    if (n) nor.push(...n.array); else temNormal = false;
    const c = g.getAttribute("color");
    if (c) col.push(...c.array); else temCor = false;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  if (temNormal) out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  if (temCor) out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return out;
}

// Triangula um polígono (em XZ) e devolve triângulos como posições planas em y.
function geometriaPlana(poly, y) {
  const faces = triangula(poly);
  if (!faces) return null;
  const pos = [];
  for (const face of faces) {
    for (const idx of face) {
      const p = poly[idx];
      pos.push(p.x, y, p.z);
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

// Prédio extrudado (paredes + teto) com cor por vértice e normais explícitas.
function geometriaPredio(poly, h, corHex) {
  poly = orientarCCW(limparPoligono(poly));
  const cor = new THREE.Color(corHex);
  const corParede = cor.clone().multiplyScalar(0.8); // paredes levemente mais escuras
  const pos = [];
  const nor = [];
  const col = [];

  const push = (x, y, z, nx, ny, nz, c) => {
    pos.push(x, y, z);
    nor.push(nx, ny, nz);
    col.push(c.r, c.g, c.b);
  };

  // teto (y = h)
  const faces = triangula(poly);
  if (faces) {
    for (const face of faces) {
      for (const idx of face) {
        const p = poly[idx];
        push(p.x, h, p.z, 0, 1, 0, cor);
      }
    }
  } else {
    // fallback: leque a partir do centroide (polígono degenerado)
    let cx = 0, cz = 0;
    for (const p of poly) { cx += p.x; cz += p.z; }
    cx /= poly.length; cz /= poly.length;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      push(cx, h, cz, 0, 1, 0, cor);
      push(a.x, h, a.z, 0, 1, 0, cor);
      push(b.x, h, b.z, 0, 1, 0, cor);
    }
  }

  // paredes
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    if (dx === 0 && dz === 0) continue; // aresta degenerada
    let nx = dz;
    let nz = -dx; // normal externa (polígono CCW visto de cima)
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;

    push(a.x, 0, a.z, nx, 0, nz, corParede);
    push(b.x, 0, b.z, nx, 0, nz, corParede);
    push(a.x, h, a.z, nx, 0, nz, corParede);

    push(b.x, 0, b.z, nx, 0, nz, corParede);
    push(b.x, h, b.z, nx, 0, nz, corParede);
    push(a.x, h, a.z, nx, 0, nz, corParede);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// Fita (rua) a partir de uma polilinha, com largura.
function geometriaRua(points, largura, corHex) {
  const cor = new THREE.Color(corHex);
  const pos = [];
  const nor = [];
  const col = [];
  const y = 0.08;

  const push = (x, z) => {
    pos.push(x, y, z);
    nor.push(0, 1, 0);
    col.push(cor.r, cor.g, cor.b);
  };

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const px = -dz;
    const pz = dx;
    const w = largura / 2;

    const a1 = { x: a.x + px * w, z: a.z + pz * w };
    const a2 = { x: a.x - px * w, z: a.z - pz * w };
    const b1 = { x: b.x + px * w, z: b.z + pz * w };
    const b2 = { x: b.x - px * w, z: b.z - pz * w };

    push(a1.x, a1.z); push(b1.x, b1.z); push(a2.x, a2.z);
    push(b1.x, b1.z); push(b2.x, b2.z); push(a2.x, a2.z);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// ---------- paletas ----------
const CORES_PREDIO = [
  0xd8c9ac, 0xc7b596, 0xbfae8f, 0xd3c3a7, 0xe0d2b8,
  0xb5a284, 0xcfc0a3, 0xdccdb2, 0xc9b69a, 0xa99a80,
];

const LARGURA_RUA = {
  motorway: 13, trunk: 13, primary: 11, secondary: 9, tertiary: 8,
  residential: 7, unclassified: 6, living_street: 6, service: 5,
  footway: 2.5, path: 2, cycleway: 2.5, steps: 2, pedestrian: 4,
  track: 4, road: 6,
};

const COR_RUA = {
  motorway: "#4a4a4a", trunk: "#4a4a4a", primary: "#555555",
  secondary: "#5a5a5a", tertiary: "#606060", residential: "#6a6a6a",
  unclassified: "#666666", living_street: "#6a6a6a", service: "#7a7a7a",
  footway: "#8b8b8b", path: "#9a9a9a", cycleway: "#8b8b8b", steps: "#8b8b8b",
  pedestrian: "#7a7a7a", track: "#7a7a7a", road: "#666666",
};

// ---------- estado global ----------
const estado = {
  pos: new THREE.Vector3(0, 0, 0),
  rot: 0,
  correndo: false,
  zoom: 300,
  movendo: false,
  tempo: 0,
};

const RAIO = 0.8;
const VEL = 14; // m/s andando
const VEL_CORRIDA = 24;

const teclas = { w: false, a: false, s: false, d: false, shift: false };

let prediosAABB = [];
let grid = new Map();
const CEL = 50;

function chaveCel(cx, cz) { return cx + ":" + cz; }

function construirGrid() {
  grid = new Map();
  prediosAABB.forEach((b) => {
    const cx0 = Math.floor(b.minx / CEL);
    const cx1 = Math.floor(b.maxx / CEL);
    const cz0 = Math.floor(b.minz / CEL);
    const cz1 = Math.floor(b.maxz / CEL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const k = chaveCel(cx, cz);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(b);
      }
    }
  });
}

function prediosProximos(x, z) {
  const cx = Math.floor(x / CEL);
  const cz = Math.floor(z / CEL);
  const res = [];
  for (let ix = cx - 1; ix <= cx + 1; ix++) {
    for (let iz = cz - 1; iz <= cz + 1; iz++) {
      const g = grid.get(chaveCel(ix, iz));
      if (g) res.push(...g);
    }
  }
  return res;
}

function colide(x, z) {
  for (const b of prediosProximos(x, z)) {
    if (x + RAIO > b.minx && x - RAIO < b.maxx && z + RAIO > b.minz && z - RAIO < b.maxz) {
      return true;
    }
  }
  return false;
}

function resolverColisao(px, pz, nx, nz) {
  let x = nx, z = nz;
  if (colide(x, pz)) x = px; // bloqueia movimento em X
  if (colide(x, z)) z = pz;  // bloqueia movimento em Z
  if (colide(x, z)) { x = px; z = pz; }
  return { x, z };
}

function pontoInicial() {
  for (let r = 0; r < 14; r++) {
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      const dist = r * 14;
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;
      if (!colide(x, z)) return { x, z };
    }
  }
  return { x: 0, z: 0 };
}

// ---------- cena ----------
const canvas = document.getElementById("jogo");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcddde3);
scene.fog = new THREE.Fog(0xcddde3, 900, 3200);

const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 5000);

scene.add(new THREE.HemisphereLight(0xffffff, 0x8fa0a0, 1.0));
const sol = new THREE.DirectionalLight(0xffffff, 0.85);
sol.position.set(300, 500, 200);
scene.add(sol);

const grupoPersonagem = new THREE.Group();
const sombra = new THREE.Mesh(
  new THREE.CircleGeometry(0.62, 24),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 })
);
sombra.rotation.x = -Math.PI / 2;

// ---------- personagem ----------
function criarPersonagem() {
  const materialCamisa = new THREE.MeshLambertMaterial({ color: 0x2f855a });
  const materialPele = new THREE.MeshLambertMaterial({ color: 0xeab98a });
  const materialCalca = new THREE.MeshLambertMaterial({ color: 0x37424e });
  const materialSapato = new THREE.MeshLambertMaterial({ color: 0x222831 });

  const corpo = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.55, 4, 10), materialCamisa);
  corpo.position.y = 0.62;
  grupoPersonagem.add(corpo);

  const cinto = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.12, 12), materialCalca);
  cinto.position.y = 0.34;
  grupoPersonagem.add(cinto);

  const pernas = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.6, 12), materialCalca);
  pernas.position.y = 0.3;
  grupoPersonagem.add(pernas);

  const peL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.34), materialSapato);
  peL.position.set(-0.13, 0.06, 0.1);
  grupoPersonagem.add(peL);
  const peR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.34), materialSapato);
  peR.position.set(0.13, 0.06, 0.1);
  grupoPersonagem.add(peR);

  const cabeca = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 12), materialPele);
  cabeca.position.y = 1.52;
  grupoPersonagem.add(cabeca);

  // boné + aba (indica a direção: frente = +z)
  const bone = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), materialCamisa);
  bone.position.y = 1.55;
  grupoPersonagem.add(bone);
  const aba = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.3), materialCamisa);
  aba.position.set(0, 1.56, 0.28);
  grupoPersonagem.add(aba);
}

criarPersonagem();

// ---------- carregar dados e construir mundo ----------
async function carregarDados() {
  const resp = await fetch("ufsm.json");
  if (!resp.ok) throw new Error("Falha ao carregar ufsm.json");
  return resp.json();
}

function construirMundo(dados) {
  prepararProjecao(dados.origem);

  const geosPredios = [];
  const geosRuas = [];
  const geosGrama = [];
  const geosAgua = [];
  prediosAABB = [];

  // prédios
  dados.predios.forEach((b, i) => {
    const poly = b.p.map(([lat, lng]) => paraMundo(lat, lng));
    if (poly.length < 3) return;
    let h = b.h || 0;
    if (h <= 0) h = 8 + (hashInt(i) % 160) / 10; // 8..24 m determinístico
    h = Math.min(h, 55);
    const cor = CORES_PREDIO[hashInt(i) % CORES_PREDIO.length];
    geosPredios.push(geometriaPredio(poly, h, cor));
    prediosAABB.push(aabbDe(poly));
  });

  // ruas
  dados.ruas.forEach((r) => {
    const pts = r.p.map(([lat, lng]) => paraMundo(lat, lng));
    if (pts.length < 2) return;
    const largura = LARGURA_RUA[r.t] || 6;
    const cor = COR_RUA[r.t] || "#666666";
    geosRuas.push(geometriaRua(pts, largura, cor));
  });

  // grama
  dados.grama.forEach((poly) => {
    const pts = poly.map(([lat, lng]) => paraMundo(lat, lng));
    if (pts.length < 3) return;
    const g = geometriaPlana(orientarCCW(pts), 0.02);
    if (g) geosGrama.push(g);
  });

  // água
  dados.agua.forEach((poly) => {
    const pts = poly.map(([lat, lng]) => paraMundo(lat, lng));
    if (pts.length < 3) return;
    const g = geometriaPlana(orientarCCW(pts), 0.04);
    if (g) geosAgua.push(g);
  });

  // terreno base
  const terreno = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0x9cc27f })
  );
  terreno.rotation.x = -Math.PI / 2;
  terreno.scale.set(12000, 12000, 1);
  scene.add(terreno);

  const addMerged = (geos, material) => {
    if (!geos.length) return;
    const merged = juntarGeometrias(geos);
    if (merged) scene.add(new THREE.Mesh(merged, material));
  };

  addMerged(geosGrama, new THREE.MeshBasicMaterial({ color: 0x8fbf6e }));
  addMerged(geosAgua, new THREE.MeshBasicMaterial({ color: 0x6fb1d8 }));
  addMerged(geosRuas, new THREE.MeshBasicMaterial({ vertexColors: true }));
  addMerged(
    geosPredios,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })
  );

  construirGrid();
  scene.add(sombra);
  scene.add(grupoPersonagem);

  const inicio = pontoInicial();
  estado.pos.set(inicio.x, 0, inicio.z);
}

// ---------- loop ----------
let relogio = new THREE.Clock();

function atualizar(dt) {
  const dx = (teclas.d ? 1 : 0) - (teclas.a ? 1 : 0);
  const dz = (teclas.w ? 1 : 0) - (teclas.s ? 1 : 0);
  estado.correndo = teclas.shift;

  const movendo = dx !== 0 || dz !== 0;
  estado.movendo = movendo;

  if (movendo) {
    const len = Math.hypot(dx, dz);
    const vx = (dx / len) * (estado.correndo ? VEL_CORRIDA : VEL);
    const vz = (dz / len) * (estado.correndo ? VEL_CORRIDA : VEL);

    const alvoX = estado.pos.x + vx * dt;
    const alvoZ = estado.pos.z + vz * dt;
    const novo = resolverColisao(estado.pos.x, estado.pos.z, alvoX, alvoZ);
    estado.pos.x = novo.x;
    estado.pos.z = novo.z;

    // direção (frente = +z)
    estado.rot = Math.atan2(dx, dz);
  }

  // personagem
  grupoPersonagem.position.set(estado.pos.x, 0, estado.pos.z);
  grupoPersonagem.rotation.y = estado.rot;
  if (movendo) {
    const balanco = Math.sin(estado.tempo * 12) * 0.06;
    grupoPersonagem.position.y = Math.abs(balanco);
  } else {
    grupoPersonagem.position.y = 0;
  }

  // sombra
  sombra.position.set(estado.pos.x, 0.12, estado.pos.z);

  // câmera (vista de cima, seguindo o personagem)
  const altura = estado.zoom;
  const recuo = altura * 0.45;
  camera.position.set(estado.pos.x, altura, estado.pos.z + recuo);
  camera.lookAt(estado.pos.x, 0, estado.pos.z);
}

function render() {
  const dt = Math.min(relogio.getDelta(), 0.05);
  estado.tempo += dt;
  atualizar(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(render);
}

// ---------- entrada ----------
function atualizarTecla(e, down) {
  switch (e.code) {
    case "KeyW": case "ArrowUp": teclas.w = down; break;
    case "KeyA": case "ArrowLeft": teclas.a = down; break;
    case "KeyS": case "ArrowDown": teclas.s = down; break;
    case "KeyD": case "ArrowRight": teclas.d = down; break;
    case "ShiftLeft": case "ShiftRight": teclas.shift = down; break;
  }
}

window.addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
    e.preventDefault();
  }
  atualizarTecla(e, true);
});
window.addEventListener("keyup", (e) => atualizarTecla(e, false));
window.addEventListener("blur", () => { for (const k in teclas) teclas[k] = false; });

window.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    estado.zoom = Math.min(900, Math.max(60, estado.zoom + e.deltaY * 0.2));
  },
  { passive: false }
);

function redimensionar() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", redimensionar);
redimensionar();

// ---------- início ----------
carregarDados()
  .then((dados) => {
    construirMundo(dados);
    const carregando = document.getElementById("carregando");
    carregando.classList.add("escondido");
    setTimeout(() => carregando.remove(), 500);
    relogio = new THREE.Clock();
    render();
  })
  .catch((erro) => {
    const el = document.getElementById("carregando");
    el.querySelector("p").textContent =
      "Não foi possível carregar o campus: " + (erro && erro.message ? erro.message : erro);
    console.error(erro);
  });
