import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { furnishRoom } from "./roomDecor";
import { sculptCompanion, type CompanionRig, type Look3D } from "./companion3d";
import type { RoomMood, RoomMoodState } from "../hooks/useRoomLife";

/** One companion of the house, as the 3D scene needs to draw it. */
export interface StageCompanion {
  id: string;
  name: string;
  look: Look3D;
}

/** Optional callbacks when the user interacts with a companion inside the 3D house. */
export interface RoomCallbacks {
  onSelect?: (id: string) => void;
  onOpenChat?: (id: string) => void;
}

/** What the room exposes to its React host. */
export interface RoomStage {
  setCompanions(list: StageCompanion[]): void;
  setMoods(moods: Record<string, RoomMoodState>): void;
  setSelected(id: string): void;
  dispose(): void;
}

interface Spot {
  x: number;
  z: number;
}

/** Workstations: where a companion goes when its agent is actually working. */
const DESKS: Spot[] = [
  { x: -1.78, z: -1.95 },
  { x: 0, z: -2.18 },
  { x: 1.78, z: -1.95 },
];
/** Cushions in the cozy lounge: where the house dozes off. */
const CUSHIONS: Spot[] = [
  { x: -1.75, z: 0.72 },
  { x: -0.62, z: 0.96 },
  { x: 0.62, z: 0.96 },
  { x: 1.75, z: 0.72 },
];
/** Standing spots, used when companions are just being together. */
const HOMES: Spot[] = [
  { x: -1.18, z: -0.25 },
  { x: 1.18, z: -0.25 },
  { x: -2.18, z: 0.35 },
  { x: 2.18, z: 0.35 },
  { x: 0, z: 0.18 },
  { x: 0.35, z: -1.05 },
];

const WALK_SPEED = 1.2;
const ARRIVE = 0.06;

interface Actor {
  id: string;
  name: string;
  look: string;
  rig: CompanionRig;
  group: T.Group;
  holder: T.Group;
  shadowRing: T.Mesh;
  slot: number;
  mood: RoomMood;
  targetId?: string;
  moodSince: number;
  goal: Spot;
  yaw: number;
  sit: number;
  effects: T.Object3D[];
}

function distance(a: Spot, b: Spot) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function deskFor(slot: number): Spot {
  return DESKS[slot % DESKS.length];
}

function cushionFor(slot: number): Spot {
  return CUSHIONS[slot % CUSHIONS.length];
}

function homeFor(slot: number): Spot {
  return HOMES[slot % HOMES.length];
}

/** Where a companion should be standing, walking and looking for the mood it is in. */
function goalFor(actor: Actor, actors: Actor[]): Spot {
  const slot = actor.slot;
  const other = actor.targetId ? actors.find((item) => item.id === actor.targetId) : undefined;
  switch (actor.mood) {
    case "working":
    case "thinking": {
      const desk = deskFor(slot);
      return { x: desk.x - 0.16, z: desk.z - 0.42 };
    }
    case "sleeping":
      return cushionFor(slot);
    case "offering":
    case "receiving": {
      if (!other) return homeFor(slot);
      const dx = other.group.position.x - homeFor(slot).x;
      const dz = other.group.position.z - homeFor(slot).z;
      const length = Math.hypot(dx, dz) || 1;
      return {
        x: other.group.position.x - (dx / length) * 0.85,
        z: other.group.position.z - (dz / length) * 0.85,
      };
    }
    default:
      return homeFor(slot);
  }
}

function makeWoodTexture(dark: boolean): T.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = dark ? "#5b4439" : "#ebd0b3";
    ctx.fillRect(0, 0, 512, 512);
    const plankH = 64;
    for (let row = 0; row < 8; row++) {
      const shade = (row % 2 === 0 ? 1 : -1) * 5;
      ctx.fillStyle = dark
        ? `rgb(${91 + shade}, ${68 + shade}, ${57 + shade})`
        : `rgb(${235 + shade}, ${208 + shade}, ${179 + shade})`;
      ctx.fillRect(0, row * plankH, 512, plankH - 2);
      ctx.fillStyle = dark ? "#402f27" : "#d8b896";
      ctx.fillRect(0, row * plankH + plankH - 2, 512, 2);
      const offset = (row * 137) % 512;
      ctx.fillRect(offset, row * plankH, 2, plankH);
      // Soft grain streaks
      ctx.fillStyle = dark ? "rgba(255,235,220,0.035)" : "rgba(160,115,75,0.055)";
      for (let g = 0; g < 6; g++) {
        ctx.fillRect(0, row * plankH + 8 + g * 9, 512, 2);
      }
    }
  }
  const tex = new T.CanvasTexture(canvas);
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function makeSkyTexture(dark: boolean): T.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    if (dark) {
      grad.addColorStop(0, "#1d1a40");
      grad.addColorStop(0.65, "#3b2f6c");
      grad.addColorStop(1, "#664c8f");
    } else {
      grad.addColorStop(0, "#a8d8ff");
      grad.addColorStop(0.6, "#dceeff");
      grad.addColorStop(1, "#fff0e2");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    if (dark) {
      // Twinkling stars & crescent moon
      ctx.fillStyle = "#fff7cf";
      ctx.beginPath();
      ctx.arc(178, 72, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#292352";
      ctx.beginPath();
      ctx.arc(189, 64, 24, 0, Math.PI * 2);
      ctx.fill();
      const stars = [
        [42, 48, 2.2], [78, 34, 1.4], [116, 62, 2], [62, 108, 1.6],
        [136, 126, 1.4], [212, 120, 2], [94, 148, 1.5], [164, 152, 1.2],
      ];
      for (const [x, y, r] of stars) {
        ctx.fillStyle = "rgba(255,250,230,0.9)";
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Fluffy pastel clouds
      const drawCloud = (cx: number, cy: number, s: number) => {
        ctx.fillStyle = "rgba(255,255,255,0.88)";
        ctx.beginPath();
        ctx.arc(cx, cy, 22 * s, 0, Math.PI * 2);
        ctx.arc(cx - 20 * s, cy + 6 * s, 16 * s, 0, Math.PI * 2);
        ctx.arc(cx + 22 * s, cy + 6 * s, 18 * s, 0, Math.PI * 2);
        ctx.fill();
      };
      drawCloud(84, 88, 1.05);
      drawCloud(182, 124, 0.85);
      drawCloud(112, 178, 0.72);
    }
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function makeScreenTexture(active: boolean): T.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = active ? "#1b2442" : "#2d2848";
    ctx.fillRect(0, 0, 160, 96);
    if (active) {
      const bars = [
        [14, 18, 66, "#86f0ff"],
        [14, 32, 108, "#cbb2ff"],
        [24, 46, 82, "#ffd586"],
        [24, 60, 56, "#89e8c3"],
        [14, 74, 92, "#ff9dc0"],
      ] as const;
      for (const [x, y, w, c] of bars) {
        ctx.fillStyle = c;
        ctx.fillRect(x, y, w, 6);
      }
    } else {
      ctx.fillStyle = "rgba(185, 168, 255, 0.45)";
      ctx.beginPath();
      ctx.arc(80, 48, 16, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function makeRugTexture(dark: boolean): T.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = dark ? "#5f4162" : "#f6cde0";
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = dark ? "#8e6c96" : "#fff1f7";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(128, 128, 110, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = dark ? "#795681" : "#e5a6c7";
    ctx.lineWidth = 4;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.arc(128, 128, 92, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

/** Shared geometry for the little props the reactions show. */
const propGeo = {
  sphere: new T.SphereGeometry(1, 18, 14),
  star: new T.OctahedronGeometry(1, 0),
  ring: new T.RingGeometry(0.46, 0.58, 36),
};

function propMaterial(color: string, emissive = 0.35) {
  return new T.MeshStandardMaterial({
    color,
    emissive: new T.Color(color),
    emissiveIntensity: emissive,
    roughness: 0.3,
  });
}

const giftMat = propMaterial("#ffd166", 0.6);
const zzzMat = propMaterial("#cdbcff", 0.5);
const sparkMat = propMaterial("#ffe08a", 1.1);
const deskGeo = new RoundedBoxGeometry(1.22, 0.07, 0.58, 4, 0.03);
const monitorGeo = new RoundedBoxGeometry(0.46, 0.28, 0.04, 4, 0.025);

/**
 * Draws the enclosed cozy 3D house and every companion inside it. React supplies
 * companions, real agent moods, and selection; raycasting lets the user hover,
 * select, and double-click to chat directly inside the room.
 */
export function mountRoomEnvironment(
  host: HTMLElement,
  callbacks: RoomCallbacks = {},
): RoomStage {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y";
  host.append(canvas);

  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", { alpha: false, antialias: true });
  } catch {
    canvas.remove();
    return emptyStage();
  }
  if (!gl) {
    canvas.remove();
    return emptyStage();
  }

  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: false, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(40, 1, 0.1, 45);
  camera.position.set(0, 1.85, 5.45);
  camera.lookAt(0, 0.81, -0.8);
  const setDecorLighting = furnishRoom(scene);

  // Subtle soft studio reflection environment (safe fallback if unsupported).
  let envRT: T.WebGLRenderTarget | null = null;
  try {
    const pmrem = new T.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.22;
    roomEnv.dispose();
    pmrem.dispose();
  } catch {
    // Graceful fallback without PMREM
  }

  // Dynamic lighting rig
  const hemiLight = new T.HemisphereLight("#fff7fb", "#cbb092", 0.85);
  scene.add(hemiLight);

  const sun = new T.DirectionalLight("#ffe7c2", 1.18);
  sun.position.set(-3.4, 5.2, 3.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(512, 512);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 16;
  const d = 4.6;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  const rim = new T.DirectionalLight("#d5c6ff", 0.55);
  rim.position.set(3.5, 2.8, -2.6);
  scene.add(rim);

  const lampLight = new T.PointLight("#ffd699", 1.35, 9, 1.5);
  lampLight.position.set(2.85, 1.45, -1.3);
  scene.add(lampLight);

  // Textures swapped cleanly when the theme toggles
  const lightWood = makeWoodTexture(false);
  const darkWood = makeWoodTexture(true);
  const lightSky = makeSkyTexture(false);
  const darkSky = makeSkyTexture(true);
  const lightRug = makeRugTexture(false);
  const darkRug = makeRugTexture(true);
  const screenActiveTex = makeScreenTexture(true);
  const screenIdleTex = makeScreenTexture(false);

  // Wide full-enclosure floor and curved wall (eliminates clipped trapezoid edges at all sizes)
  const floorMat = new T.MeshStandardMaterial({
    map: lightWood,
    roughness: 0.72,
    metalness: 0.02,
  });
  const floor = new T.Mesh(new T.CircleGeometry(9.2, 64), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const wallMat = new T.MeshStandardMaterial({
    color: "#f4ebff",
    roughness: 0.9,
    side: T.BackSide,
  });
  const wall = new T.Mesh(new T.CylinderGeometry(8.2, 8.2, 6.2, 64, 1, true), wallMat);
  wall.position.y = 3.0;
  scene.add(wall);

  const baseboardMat = new T.MeshStandardMaterial({
    color: "#d9b791",
    roughness: 0.65,
    side: T.BackSide,
  });
  const baseboard = new T.Mesh(new T.CylinderGeometry(8.16, 8.16, 0.24, 64, 1, true), baseboardMat);
  baseboard.position.y = 0.12;
  scene.add(baseboard);

  // Cozy central plush rug
  const rugMat = new T.MeshStandardMaterial({
    map: lightRug,
    roughness: 0.95,
  });
  const rug = new T.Mesh(new T.CircleGeometry(2.3, 56), rugMat);
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0, 0.012, 0.05);
  rug.receiveShadow = true;
  scene.add(rug);

  // Large arched window with dynamic sky, frame, mullions, and soft curtains
  const windowGroup = new T.Group();
  windowGroup.position.set(0, 1.92, -4.75);
  const frameMat = new T.MeshStandardMaterial({ color: "#d5ae84", roughness: 0.55 });
  const windowFrame = new T.Mesh(new T.TorusGeometry(1.18, 0.085, 14, 48), frameMat);
  windowGroup.add(windowFrame);
  const skyMat = new T.MeshBasicMaterial({ map: lightSky });
  const skyDisc = new T.Mesh(new T.CircleGeometry(1.12, 48), skyMat);
  skyDisc.position.z = -0.04;
  windowGroup.add(skyDisc);
  const mullionV = new T.Mesh(new T.BoxGeometry(0.055, 2.24, 0.06), frameMat);
  const mullionH = new T.Mesh(new T.BoxGeometry(2.24, 0.055, 0.06), frameMat);
  windowGroup.add(mullionV, mullionH);
  const curtainMat = new T.MeshPhysicalMaterial({
    color: "#fff5f9",
    roughness: 0.85,
    sheen: 0.85,
  });
  for (const side of [-1, 1]) {
    const curtain = new T.Mesh(new RoundedBoxGeometry(0.46, 2.45, 0.14, 4, 0.06), curtainMat);
    curtain.position.set(side * 1.18, -0.04, 0.06);
    curtain.rotation.z = side * 0.06;
    windowGroup.add(curtain);
  }
  scene.add(windowGroup);

  // Framed pastel wall art on the left wall
  const artFrame = new T.Mesh(new RoundedBoxGeometry(0.86, 1.02, 0.06, 3, 0.03), frameMat);
  artFrame.position.set(-2.95, 1.85, -3.5);
  artFrame.rotation.y = 0.55;
  const artCanvas = new T.Mesh(
    new T.PlaneGeometry(0.7, 0.86),
    new T.MeshStandardMaterial({ color: "#ffd8e4", roughness: 0.8 }),
  );
  artCanvas.position.set(0, 0, 0.035);
  artFrame.add(artCanvas);
  const artHill = new T.Mesh(
    new T.CircleGeometry(0.24, 24),
    new T.MeshStandardMaterial({ color: "#bca7ff", roughness: 0.8 }),
  );
  artHill.position.set(0, -0.14, 0.04);
  artFrame.add(artHill);
  const artSun = new T.Mesh(
    new T.CircleGeometry(0.11, 20),
    new T.MeshStandardMaterial({ color: "#ffe09a", roughness: 0.6 }),
  );
  artSun.position.set(0.14, 0.18, 0.042);
  artFrame.add(artSun);
  scene.add(artFrame);

  // Floating bookshelf with colorful books and a tiny golden trinket
  const shelfGroup = new T.Group();
  shelfGroup.position.set(2.85, 1.52, -3.65);
  shelfGroup.rotation.y = -0.45;
  const shelfBoard = new T.Mesh(
    new RoundedBoxGeometry(1.65, 0.09, 0.34, 3, 0.03),
    new T.MeshStandardMaterial({ color: "#c9966b", roughness: 0.6 }),
  );
  shelfGroup.add(shelfBoard);
  const bookColors = ["#f4a5be", "#9ac4f8", "#f7d484", "#b8a2f2", "#8fdcc5"];
  bookColors.forEach((col, i) => {
    const h = 0.34 + (i % 2) * 0.09;
    const book = new T.Mesh(
      new RoundedBoxGeometry(0.12, h, 0.24, 2, 0.02),
      new T.MeshStandardMaterial({ color: col, roughness: 0.62 }),
    );
    book.position.set(-0.56 + i * 0.17, 0.045 + h / 2, 0);
    if (i === 4) book.rotation.z = -0.2;
    shelfGroup.add(book);
  });
  const shelfStar = new T.Mesh(
    propGeo.star,
    new T.MeshStandardMaterial({ color: "#ffd166", emissive: "#ffb703", emissiveIntensity: 0.35, roughness: 0.3 }),
  );
  shelfStar.scale.setScalar(0.12);
  shelfStar.position.set(0.56, 0.19, 0);
  shelfGroup.add(shelfStar);
  scene.add(shelfGroup);

  // Cozy floor cushions
  const cushionColors = ["#ffd0df", "#dcd0ff", "#c7f2e3", "#ffe4b5"];
  CUSHIONS.forEach((spot, i) => {
    const cushion = new T.Mesh(
      new T.SphereGeometry(0.36, 28, 18),
      new T.MeshPhysicalMaterial({
        color: cushionColors[i % cushionColors.length],
        roughness: 0.72,
        sheen: 0.9,
      }),
    );
    cushion.scale.set(1.22, 0.38, 1.04);
    cushion.position.set(spot.x, 0.13, spot.z + 0.18);
    cushion.receiveShadow = true;
    cushion.castShadow = true;
    scene.add(cushion);
  });

  // Lush potted plant on the left
  const plant = new T.Group();
  plant.position.set(-2.62, 0, -2.05);
  const pot = new T.Mesh(
    new T.CylinderGeometry(0.24, 0.29, 0.38, 22),
    new T.MeshStandardMaterial({ color: "#d68d68", roughness: 0.58 }),
  );
  pot.position.y = 0.19;
  pot.castShadow = true;
  pot.receiveShadow = true;
  plant.add(pot);
  const soil = new T.Mesh(
    new T.CircleGeometry(0.22, 18),
    new T.MeshStandardMaterial({ color: "#5e4336", roughness: 0.95 }),
  );
  soil.rotation.x = -Math.PI / 2;
  soil.position.y = 0.37;
  plant.add(soil);
  for (let i = 0; i < 9; i++) {
    const angle = (i / 9) * Math.PI * 2;
    const leaf = new T.Mesh(
      new T.SphereGeometry(0.18, 16, 12),
      new T.MeshStandardMaterial({ color: i % 2 ? "#7fd180" : "#5cb46a", roughness: 0.55 }),
    );
    leaf.scale.set(0.68, 1.5, 0.26);
    leaf.position.set(Math.cos(angle) * 0.16, 0.56 + (i % 3) * 0.12, Math.sin(angle) * 0.14);
    leaf.rotation.set(Math.sin(angle) * 0.35, angle, Math.cos(angle) * 0.32);
    leaf.castShadow = true;
    plant.add(leaf);
  }
  scene.add(plant);

  // Warm glowing globe floor lamp on the right
  const lamp = new T.Group();
  lamp.position.set(2.58, 0, -1.95);
  const lampBase = new T.Mesh(
    new T.CylinderGeometry(0.22, 0.24, 0.06, 20),
    new T.MeshStandardMaterial({ color: "#c9ae88", roughness: 0.45 }),
  );
  lampBase.position.y = 0.03;
  lampBase.castShadow = true;
  const stem = new T.Mesh(
    new T.CylinderGeometry(0.038, 0.045, 1.24, 14),
    new T.MeshStandardMaterial({ color: "#c9ae88", roughness: 0.42 }),
  );
  stem.position.y = 0.65;
  stem.castShadow = true;
  const shadeMat = new T.MeshStandardMaterial({
    color: "#fff3c8",
    emissive: "#ffda8c",
    emissiveIntensity: 0.85,
    roughness: 0.28,
  });
  const shade = new T.Mesh(new T.SphereGeometry(0.24, 24, 18), shadeMat);
  shade.position.y = 1.32;
  lamp.add(lampBase, stem, shade);
  scene.add(lamp);

  // Workstations: oak desks, glowing monitors, keyboards, tiny mugs, and stools
  const screens: T.Mesh[] = [];
  const screenMats: T.MeshStandardMaterial[] = [];
  for (const desk of DESKS) {
    const bench = new T.Group();
    bench.position.set(desk.x, 0, desk.z);
    const topMat = new T.MeshStandardMaterial({ color: "#ddaf80", roughness: 0.56 });
    const top = new T.Mesh(deskGeo, topMat);
    top.position.y = 0.36;
    top.castShadow = true;
    top.receiveShadow = true;
    bench.add(top);

    const legMat = new T.MeshStandardMaterial({ color: "#b9895d", roughness: 0.6 });
    for (const [dx, dz] of [
      [-0.5, -0.21],
      [0.5, -0.21],
      [-0.5, 0.21],
      [0.5, 0.21],
    ]) {
      const leg = new T.Mesh(new T.CylinderGeometry(0.036, 0.03, 0.36, 12), legMat);
      leg.position.set(dx, 0.18, dz);
      leg.castShadow = true;
      bench.add(leg);
    }

    const monitor = new T.Mesh(
      monitorGeo,
      new T.MeshStandardMaterial({ color: "#3d335c", roughness: 0.36 }),
    );
    monitor.position.set(-0.04, 0.57, 0.15);
    monitor.castShadow = true;
    bench.add(monitor);

    const sMat = new T.MeshStandardMaterial({
      map: screenIdleTex,
      emissive: new T.Color("#8fd8ff"),
      emissiveMap: screenIdleTex,
      emissiveIntensity: 0.35,
      roughness: 0.2,
    });
    const screen = new T.Mesh(new T.PlaneGeometry(0.39, 0.22), sMat);
    screen.position.set(-0.04, 0.57, 0.175);
    bench.add(screen);
    screens.push(screen);
    screenMats.push(sMat);

    const stand = new T.Mesh(
      new RoundedBoxGeometry(0.14, 0.04, 0.14, 2, 0.015),
      new T.MeshStandardMaterial({ color: "#3d335c", roughness: 0.4 }),
    );
    stand.position.set(-0.04, 0.41, 0.14);
    bench.add(stand);

    const keyboard = new T.Mesh(
      new RoundedBoxGeometry(0.34, 0.024, 0.12, 2, 0.01),
      new T.MeshStandardMaterial({ color: "#f8f4ff", roughness: 0.45 }),
    );
    keyboard.position.set(-0.04, 0.405, -0.05);
    bench.add(keyboard);

    // Tiny ceramic coffee mug
    const mug = new T.Mesh(
      new T.CylinderGeometry(0.042, 0.038, 0.08, 12),
      new T.MeshStandardMaterial({ color: "#ff9ebb", roughness: 0.35 }),
    );
    mug.position.set(0.38, 0.435, -0.02);
    mug.castShadow = true;
    bench.add(mug);

    scene.add(bench);
  }

  let appliedDark: boolean | null = null;
  const paint = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    if (dark === appliedDark) return;
    appliedDark = dark;
    setDecorLighting(dark);
    scene.background = new T.Color(dark ? "#221b38" : "#e8dcf7");
    wallMat.color.set(dark ? "#352c54" : "#ebe0fa");
    baseboardMat.color.set(dark ? "#4b3831" : "#cca67e");
    floorMat.map = dark ? darkWood : lightWood;
    floorMat.needsUpdate = true;
    rugMat.map = dark ? darkRug : lightRug;
    rugMat.needsUpdate = true;
    skyMat.map = dark ? darkSky : lightSky;
    skyMat.needsUpdate = true;
    curtainMat.color.set(dark ? "#6d5f8d" : "#ffedf5");
    hemiLight.color.set(dark ? "#9a8ed0" : "#fff7fb");
    hemiLight.groundColor.set(dark ? "#403134" : "#cbb092");
    hemiLight.intensity = dark ? 0.68 : 0.85;
    sun.color.set(dark ? "#b7c5ff" : "#ffe7c2");
    sun.intensity = dark ? 0.58 : 1.18;
    lampLight.intensity = dark ? 2.4 : 1.05;
    shadeMat.emissiveIntensity = dark ? 1.25 : 0.72;
    renderer.toneMappingExposure = dark ? 0.94 : 0.98;
  };

  let width = 0;
  let height = 0;
  const resize = () => {
    const nextWidth = canvas.clientWidth || host.clientWidth || 900;
    const nextHeight = canvas.clientHeight || host.clientHeight || 300;
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(height, 1);
    camera.fov = T.MathUtils.clamp(46 - camera.aspect * 3.2, 33, 44);
    camera.updateProjectionMatrix();
  };

  const actors = new Map<string, Actor>();
  let selectedId = "";
  let hoveredId = "";

  function effectsFor(actor: Actor, mood: RoomMood) {
    for (const item of actor.effects) actor.group.remove(item);
    actor.effects = [];
    if (mood === "celebrating") {
      for (let i = 0; i < 6; i++) {
        const spark = new T.Mesh(propGeo.star, sparkMat);
        const phase = (i / 6) * Math.PI * 2;
        spark.userData.phase = phase;
        spark.scale.setScalar(0.11);
        spark.position.set(Math.cos(phase) * 0.82, 1.32, Math.sin(phase) * 0.42);
        actor.group.add(spark);
        actor.effects.push(spark);
      }
    }
    if (mood === "offering") {
      const gift = new T.Mesh(propGeo.star, giftMat);
      gift.scale.setScalar(0.085);
      gift.position.set(0.42, 0.56, 0.68);
      actor.group.add(gift);
      actor.effects.push(gift);
    }
    if (mood === "sleeping") {
      for (let i = 0; i < 3; i++) {
        const bubble = new T.Mesh(propGeo.sphere, zzzMat);
        bubble.scale.setScalar(0.045 + i * 0.012);
        bubble.position.set(-0.2 - i * 0.06, 1.02, 0.1);
        actor.group.add(bubble);
        actor.effects.push(bubble);
      }
    }
  }

  function makeActor(companion: StageCompanion, slot: number): Actor {
    const group = new T.Group();
    group.scale.setScalar(0.76);
    const holder = new T.Group();
    holder.position.y = 0.72;
    const rig = sculptCompanion(companion.look);
    rig.root.traverse((obj) => {
      if (obj instanceof T.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = false;
        obj.userData.companionId = companion.id;
      }
    });
    holder.add(rig.root);
    group.add(holder);

    // Subtle soft ground shadow / selection ring
    const shadowRing = new T.Mesh(
      propGeo.ring,
      new T.MeshBasicMaterial({
        color: "#8b76f6",
        transparent: true,
        opacity: 0,
        side: T.DoubleSide,
      }),
    );
    shadowRing.rotation.x = -Math.PI / 2;
    shadowRing.position.y = 0.024;
    shadowRing.userData.companionId = companion.id;
    group.add(shadowRing);

    const home = homeFor(slot);
    group.position.set(home.x, 0, home.z);
    scene.add(group);
    return {
      id: companion.id,
      name: companion.name,
      look: JSON.stringify(companion.look),
      rig,
      group,
      holder,
      shadowRing,
      slot,
      mood: "idle",
      moodSince: 0,
      goal: home,
      yaw: 0,
      sit: 0,
      effects: [],
    };
  }

  function dropActor(actor: Actor) {
    for (const item of actor.effects) actor.group.remove(item);
    scene.remove(actor.group);
    (actor.shadowRing.material as T.Material).dispose();
    actor.rig.dispose();
  }

  // Interactive raycasting
  const raycaster = new T.Raycaster();
  const pointer = new T.Vector2();
  const pickCompanion = (event: PointerEvent | MouseEvent): string => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return "";
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const roots = [...actors.values()].map((actor) => actor.group);
    const hits = raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      const id = hit.object.userData.companionId as string | undefined;
      if (id) return id;
    }
    return "";
  };

  const onPointerMove = (event: PointerEvent) => {
    const found = pickCompanion(event);
    hoveredId = found;
    canvas.style.cursor = found ? "pointer" : "default";
  };
  const onPointerLeave = () => {
    hoveredId = "";
    canvas.style.cursor = "default";
  };
  const onClick = (event: MouseEvent) => {
    const found = pickCompanion(event);
    if (found) callbacks.onSelect?.(found);
  };
  const onDblClick = (event: MouseEvent) => {
    const found = pickCompanion(event);
    if (found) callbacks.onOpenChat?.(found);
  };

  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerleave", onPointerLeave);
  canvas.addEventListener("click", onClick);
  canvas.addEventListener("dblclick", onDblClick);

  let frame = 0;
  let last = 0;
  let softwareSlow = false;
  let pausedUntil = 0;
  let pausedValue = false;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

  function paused() {
    if (document.hidden || reduceMotion.matches || softwareSlow) return true;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now < pausedUntil) return pausedValue;
    pausedUntil = now + 500;
    pausedValue = [...document.querySelectorAll("style")].some((style) =>
      (style.textContent ?? "").includes("animation-play-state: paused"),
    );
    return pausedValue;
  }

  function pose(actor: Actor, time: number, dt: number, actorsInRoom: Actor[]) {
    const rig = actor.rig;
    const mood = actor.mood;
    const breath = Math.sin(time * 1.6 + actor.slot);
    rig.root.position.y = breath * 0.022;
    rig.body.scale.y = 1 + breath * 0.02;
    rig.head.rotation.set(0, 0, 0);
    rig.brows.forEach((brow, i) => {
      brow.rotation.z = (i ? 1 : -1) * 0.08;
    });
    rig.arms.forEach((arm, i) => {
      arm.rotation.z = (i ? 1 : -1) * 0.32;
      arm.rotation.x = 0;
    });

    const wantSit = mood === "working" || mood === "thinking" ? 1 : mood === "sleeping" ? 0.72 : 0;
    actor.sit += (wantSit - actor.sit) * Math.min(1, dt * 6);
    actor.holder.position.y = 0.72 - actor.sit * 0.2;
    actor.holder.rotation.set(actor.sit * 0.08, 0, 0);
    rig.feet.forEach((foot) => {
      foot.position.z = 0.14 + actor.sit * 0.16;
      foot.position.y = -0.56 + actor.sit * 0.08;
      foot.rotation.x = -actor.sit * 0.45;
    });

    const target = actor.targetId ? actorsInRoom.find((item) => item.id === actor.targetId) : undefined;
    let wantYaw = actor.yaw;
    if (target) {
      wantYaw = Math.atan2(
        target.group.position.x - actor.group.position.x,
        target.group.position.z - actor.group.position.z,
      );
    } else if (mood !== "sleeping") {
      wantYaw = Math.atan2(
        camera.position.x - actor.group.position.x,
        camera.position.z - actor.group.position.z,
      );
    }
    const delta = ((wantYaw - actor.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    actor.yaw += delta * Math.min(1, dt * 4);
    actor.group.rotation.y = actor.yaw;

    if (mood === "working") {
      rig.head.rotation.x = 0.24;
      rig.arms.forEach((arm, i) => {
        arm.rotation.x = -0.95 + Math.sin(time * 9 + i * 1.7) * 0.14;
        arm.rotation.z = (i ? 1 : -1) * 0.18;
      });
    } else if (mood === "thinking") {
      rig.head.rotation.x = 0.05;
      rig.head.rotation.z = 0.16 + Math.sin(time * 1.9) * 0.05;
      if (rig.arms[0]) rig.arms[0].rotation.x = -1.5;
    } else if (mood === "talking") {
      rig.head.rotation.x = -0.05 + Math.sin(time * 5) * 0.05;
      rig.arms.forEach((arm, i) => {
        arm.rotation.z = (i ? 1 : -1) * (0.55 + Math.sin(time * 4.4 + i) * 0.28);
        arm.rotation.x = -0.35 + Math.sin(time * 3.1 + i) * 0.2;
      });
    } else if (mood === "listening") {
      rig.head.rotation.x = -0.08 + Math.sin(time * 1.6) * 0.03;
      rig.head.rotation.y = Math.sin(time * 1.1) * 0.05;
      rig.ears.forEach((ear, i) => {
        ear.rotation.x = -0.1 + Math.sin(time * 2 + i) * 0.06;
      });
    } else if (mood === "celebrating") {
      rig.root.position.y += Math.abs(Math.sin(time * 5.4)) * 0.16;
      rig.arms.forEach((arm, i) => {
        arm.rotation.z = (i ? 1 : -1) * -1.1;
      });
      rig.head.rotation.z = Math.sin(time * 5.4) * 0.1;
      const age = time - actor.moodSince;
      actor.effects.forEach((spark, i) => {
        const phase = (spark.userData.phase as number | undefined) ?? (i / 6) * Math.PI * 2;
        const angle = phase + age * 1.5;
        spark.position.set(
          Math.cos(angle) * 0.82,
          1.32 + Math.sin(age * 3 + phase) * 0.12,
          Math.sin(angle) * 0.42,
        );
        spark.rotation.y = age * 3 + phase;
        spark.scale.setScalar(0.09 + Math.abs(Math.sin(age * 4 + phase)) * 0.04);
      });
      if (rig.tail) rig.tail.rotation.y = Math.sin(time * 8) * 0.6;
    } else if (mood === "alert") {
      rig.head.rotation.x = -0.16;
      rig.head.rotation.y = Math.sin(time * 8) * 0.1;
      rig.brows.forEach((brow, i) => {
        brow.rotation.z = (i ? 1 : -1) * -0.5;
      });
      rig.arms.forEach((arm, i) => {
        arm.rotation.z = (i ? 1 : -1) * 0.85;
        arm.rotation.x = -0.5;
      });
    } else if (mood === "offering") {
      if (rig.arms[1]) rig.arms[1].rotation.x = -1.45 + Math.sin(time * 3) * 0.05;
      rig.head.rotation.x = -0.1;
      const gift = actor.effects[0];
      if (gift) {
        const age = time - actor.moodSince;
        gift.position.set(0.42, 0.56 + Math.sin(age * 3) * 0.04, 0.68);
        gift.rotation.y = age * 2;
        gift.scale.setScalar(0.075 + Math.sin(age * 4) * 0.008);
      }
    } else if (mood === "receiving") {
      rig.arms.forEach((arm, i) => {
        arm.rotation.x = -1.1;
        arm.rotation.z = (i ? 1 : -1) * 0.5;
      });
      rig.head.rotation.x = -0.05;
    } else if (mood === "sleeping") {
      actor.holder.rotation.z = Math.sin(time * 0.6) * 0.03;
      rig.head.rotation.z = -0.28;
      rig.head.rotation.x = 0.24;
      rig.root.position.y += Math.sin(time * 0.9) * 0.012;
      actor.effects.forEach((bubble, i) => {
        const rise = (time * 0.32 + i * 0.33) % 1;
        bubble.position.set(-0.2 - i * 0.06, 1.02 + rise * 0.5, 0.1);
        bubble.scale.setScalar(0.03 + rise * 0.03);
      });
    } else {
      actor.holder.rotation.z = 0;
      rig.arms.forEach((arm, i) => {
        arm.rotation.z = (i ? 1 : -1) * (0.3 + Math.sin(time * 1.4 + i) * 0.04);
      });
      if (rig.tail) rig.tail.rotation.y = Math.sin(time * 1.8) * 0.35;
    }

    const blink = mood === "sleeping" || (time + actor.slot * 0.7) % 4.4 < 0.12;
    rig.lids.forEach((lid) => {
      if (lid.userData.height === undefined) lid.userData.height = lid.scale.y;
      lid.scale.y = blink ? 0.04 : (lid.userData.height as number);
    });
  }

  function step(dt: number, time: number) {
    const actorsInRoom = [...actors.values()];
    for (const actor of actorsInRoom) {
      const ringMat = actor.shadowRing.material as T.MeshBasicMaterial;
      const isSelected = actor.id === selectedId;
      const isHovered = actor.id === hoveredId;
      ringMat.opacity = isSelected ? 0.78 : isHovered ? 0.42 : 0;
      ringMat.color.set(isSelected ? "#8b76f6" : "#b9a8ff");

      const goal = goalFor(actor, actorsInRoom);
      actor.goal = goal;
      const here = { x: actor.group.position.x, z: actor.group.position.z };
      const gap = distance(here, goal);
      if (gap > ARRIVE) {
        const speed = WALK_SPEED * dt;
        const move = Math.min(gap, speed);
        actor.group.position.x = here.x + ((goal.x - here.x) / gap) * move;
        actor.group.position.z = here.z + ((goal.z - here.z) / gap) * move;
        actor.yaw = Math.atan2(goal.x - here.x, goal.z - here.z);
        actor.group.rotation.y = actor.yaw;
        actor.holder.position.y = 0.72 + Math.abs(Math.sin(time * 7)) * 0.05;
        actor.holder.rotation.set(0, 0, 0);
        actor.rig.arms.forEach((arm, i) => {
          arm.rotation.x = Math.sin(time * 7 + i * Math.PI) * 0.5;
        });
        actor.rig.feet.forEach((foot, i) => {
          const walkStep = time * 7 + i * Math.PI;
          foot.position.z = 0.14 - Math.sin(walkStep) * 0.13;
          foot.position.y = -0.56 + Math.max(0, Math.cos(walkStep)) * 0.1;
          foot.rotation.x = Math.cos(walkStep) * 0.34;
        });
        actor.rig.lids.forEach((lid) => {
          if (lid.userData.height === undefined) lid.userData.height = lid.scale.y;
          lid.scale.y = lid.userData.height as number;
        });
        continue;
      }
      pose(actor, time, dt, actorsInRoom);
    }

    // Monitor screens display crisp code activity only while occupied
    screens.forEach((_, index) => {
      const used = actorsInRoom.some(
        (actor) =>
          actor.slot % DESKS.length === index &&
          (actor.mood === "working" || actor.mood === "thinking"),
      );
      const sMat = screenMats[index];
      const targetTex = used ? screenActiveTex : screenIdleTex;
      if (sMat.map !== targetTex) {
        sMat.map = targetTex;
        sMat.emissiveMap = targetTex;
        sMat.needsUpdate = true;
      }
      sMat.emissiveIntensity = used ? 0.95 : 0.32;
    });
  }

  function draw(time: number, dt: number) {
    const start = typeof performance !== "undefined" ? performance.now() : 0;
    step(dt, time);
    resize();
    paint();
    renderer.render(scene, camera);
    // On software WebGL (e.g. SwiftShader / headless VMs), switch to event-driven rendering
    // so the main thread stays responsive instead of burning 100% CPU on continuous rAF.
    if (start > 0 && performance.now() - start > 55) {
      softwareSlow = true;
    }
  }

  function renderOnce() {
    last = 0;
    try {
      draw(performance.now() / 1000, 0.03);
    } catch {
      /* next frame tries again */
    }
  }

  function loop() {
    if (softwareSlow) {
      frame = 0;
      return;
    }
    frame = requestAnimationFrame(loop);
    if (paused()) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - last < 45) return;
    const dt = Math.min(0.12, last ? (now - last) / 1000 : 0.045);
    last = now;
    try {
      draw(now / 1000, dt);
    } catch {
      // One bad frame must never blank the house.
    }
  }

  paint();
  resize();
  renderOnce();
  frame = requestAnimationFrame(loop);

  const themeWatch = new MutationObserver(() => {
    paint();
    renderOnce();
  });
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.addEventListener("resize", renderOnce);

  const keepContext = (event: Event) => event.preventDefault();
  canvas.addEventListener("webglcontextlost", keepContext);
  canvas.addEventListener("webglcontextrestored", renderOnce);
  document.addEventListener("visibilitychange", renderOnce);
  window.addEventListener("focus", renderOnce);

  return {
    setCompanions(list: StageCompanion[]) {
      const keep = new Set(list.map((item) => item.id));
      for (const [id, actor] of actors) {
        if (!keep.has(id)) {
          dropActor(actor);
          actors.delete(id);
        }
      }
      list.forEach((companion, index) => {
        const look = JSON.stringify(companion.look);
        const existing = actors.get(companion.id);
        if (existing && existing.look === look && existing.slot === index) return;
        if (existing) {
          dropActor(existing);
          actors.delete(companion.id);
        }
        const actor = makeActor(companion, index);
        actor.yaw = Math.atan2(
          camera.position.x - actor.group.position.x,
          camera.position.z - actor.group.position.z,
        );
        actor.group.rotation.y = actor.yaw;
        actors.set(companion.id, actor);
      });
      renderOnce();
    },
    setMoods(moods: Record<string, RoomMoodState>) {
      const time = performance.now() / 1000;
      for (const [id, state] of Object.entries(moods)) {
        const actor = actors.get(id);
        if (!actor) continue;
        const changed = actor.mood !== state.mood;
        actor.mood = state.mood;
        actor.targetId = state.targetId;
        if (changed) {
          actor.moodSince = time;
          effectsFor(actor, state.mood);
        }
      }
      canvas.dataset.living = Object.entries(moods)
        .map(([id, state]) => `${id}:${state.mood}`)
        .join(" ");
      renderOnce();
    },
    setSelected(id: string) {
      selectedId = id;
      renderOnce();
    },
    dispose() {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", renderOnce);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("click", onClick);
      canvas.removeEventListener("dblclick", onDblClick);
      canvas.removeEventListener("webglcontextlost", keepContext);
      canvas.removeEventListener("webglcontextrestored", renderOnce);
      document.removeEventListener("visibilitychange", renderOnce);
      window.removeEventListener("focus", renderOnce);
      themeWatch.disconnect();
      for (const actor of actors.values()) dropActor(actor);
      actors.clear();
      [lightWood, darkWood, lightSky, darkSky, lightRug, darkRug, screenActiveTex, screenIdleTex].forEach((tex) => tex.dispose());
      if (envRT) envRT.dispose();
      delete canvas.dataset.living;
      renderer.dispose();
      canvas.remove();
    },
  };
}

/** Used when WebGL is unavailable, so callers never have to check. */
function emptyStage(): RoomStage {
  return {
    setCompanions: () => undefined,
    setMoods: () => undefined,
    setSelected: () => undefined,
    dispose: () => undefined,
  };
}
