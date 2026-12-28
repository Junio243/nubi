import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { sculptCompanion, type CompanionRig, type Look3D } from "./companion3d";
import type { AccessoryKind, MascotActivity, Species } from "./NubiMascot";

export type Companion3DState =
  | "idle"
  | "researching"
  | "coding"
  | "thinking"
  | "approval"
  | "done"
  | "error"
  | "sleeping"
  | "collaborating";

export type SanctuaryMood =
  | Companion3DState
  | "listening"
  | "working"
  | "celebrating"
  | "alert";

export type SanctuaryDomain =
  | "general"
  | "research"
  | "files"
  | "writing"
  | "coding"
  | "routines"
  | "planning"
  | "communication";

export type RoomThemeId = "cloud-room" | "wood-studio" | "star-garden";
export type TimeOfDayMode = "auto" | "morning" | "day" | "sunset" | "night";

export interface CompanionLookConfig {
  species: Species;
  color: string;
  accessory: AccessoryKind;
  eyes: "round" | "sparkle" | "sleepy" | "happy";
}

export interface SanctuaryHelper {
  id: string;
  name: string;
  species: Species;
  accessory: AccessoryKind;
  accentColor: string;
}

export interface SanctuaryState {
  mood: SanctuaryMood;
  domain: SanctuaryDomain;
  accentColor: string;
  dark: boolean;
  helpers: SanctuaryHelper[];
  variant?: "home" | "workspace" | "showcase" | "hero" | "dock" | "strip";
  roomTheme?: RoomThemeId;
  timeOfDay?: TimeOfDayMode;
  look?: Partial<CompanionLookConfig>;
}

export interface SanctuaryStage {
  update(state: SanctuaryState): void;
  triggerPet(): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

interface BurstParticle {
  mesh: T.Mesh;
  vx: number;
  vy: number;
  vz: number;
  vrx: number;
  vrz: number;
  life: number;
  maxLife: number;
  baseScale: number;
}

interface HelperActor {
  id: string;
  group: T.Group;
  rig: CompanionRig;
  side: -1 | 1;
  sparks: T.Mesh[];
  scale: number;
}

export function resolveTimeOfDay(
  mode: TimeOfDayMode = "auto",
  now: Date = new Date(),
): "morning" | "day" | "sunset" | "night" {
  if (mode !== "auto") return mode;
  const h = now.getHours();
  if (h >= 6 && h < 11) return "morning";
  if (h >= 11 && h < 17) return "day";
  if (h >= 17 && h < 20) return "sunset";
  return "night";
}

export function normalizeCompanionState(
  mood: SanctuaryMood,
  domain: SanctuaryDomain = "general",
): Companion3DState {
  switch (mood) {
    case "researching":
    case "coding":
    case "thinking":
    case "approval":
    case "done":
    case "error":
    case "sleeping":
    case "collaborating":
      return mood;
    case "working":
      return domain === "research" ? "researching" : "coding";
    case "celebrating":
      return "done";
    case "alert":
      return "error";
    case "listening":
    case "idle":
    default:
      return "idle";
  }
}

function makeHeartGeometry(): T.ExtrudeGeometry {
  const shape = new T.Shape();
  shape.moveTo(0, -0.78);
  shape.bezierCurveTo(-1.55, 0.22, -0.62, 1.24, 0, 0.5);
  shape.bezierCurveTo(0.62, 1.24, 1.55, 0.22, 0, -0.78);
  return new T.ExtrudeGeometry(shape, {
    depth: 0.22,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 4,
    curveSegments: 12,
  }).center();
}

function makeStarGeometry(): T.ExtrudeGeometry {
  const shape = new T.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 === 0 ? 1 : 0.46;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new T.ExtrudeGeometry(shape, {
    depth: 0.2,
    bevelThickness: 0.12,
    bevelSize: 0.08,
    bevelSegments: 3,
  }).center();
}

function makeCrescentGeometry(): T.ExtrudeGeometry {
  const shape = new T.Shape();
  shape.absarc(0, 0, 0.34, 0.35 * Math.PI, 1.65 * Math.PI, false);
  shape.bezierCurveTo(-0.02, -0.18, -0.02, 0.18, 0.15, 0.3);
  shape.closePath();
  return new T.ExtrudeGeometry(shape, {
    depth: 0.08,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 4,
    curveSegments: 20,
  }).center();
}

function makeShieldGeometry(): T.ExtrudeGeometry {
  const s = new T.Shape();
  s.moveTo(0, 0.56);
  s.bezierCurveTo(0.24, 0.52, 0.46, 0.42, 0.48, 0.34);
  s.lineTo(0.42, -0.14);
  s.bezierCurveTo(0.36, -0.4, 0.14, -0.56, 0, -0.62);
  s.bezierCurveTo(-0.14, -0.56, -0.36, -0.4, -0.42, -0.14);
  s.lineTo(-0.48, 0.34);
  s.bezierCurveTo(-0.46, 0.42, -0.24, 0.52, 0, 0.56);
  return new T.ExtrudeGeometry(s, {
    depth: 0.12,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 5,
    curveSegments: 16,
  }).center();
}

function makeCheckGeometry(): T.ExtrudeGeometry {
  const s = new T.Shape();
  s.moveTo(-0.42, 0.02);
  s.quadraticCurveTo(-0.5, -0.08, -0.4, -0.18);
  s.lineTo(-0.1, -0.44);
  s.quadraticCurveTo(0, -0.52, 0.1, -0.42);
  s.lineTo(0.56, 0.28);
  s.quadraticCurveTo(0.62, 0.4, 0.5, 0.48);
  s.quadraticCurveTo(0.38, 0.54, 0.3, 0.42);
  s.lineTo(-0.04, -0.08);
  s.lineTo(-0.24, 0.08);
  s.quadraticCurveTo(-0.34, 0.14, -0.42, 0.02);
  return new T.ExtrudeGeometry(s, {
    depth: 0.14,
    bevelThickness: 0.09,
    bevelSize: 0.07,
    bevelSegments: 5,
    curveSegments: 12,
  }).center();
}

function makeDropGeometry(): T.ExtrudeGeometry {
  const s = new T.Shape();
  s.moveTo(0, 0.38);
  s.bezierCurveTo(0.24, 0.08, 0.26, -0.28, 0, -0.34);
  s.bezierCurveTo(-0.26, -0.28, -0.24, 0.08, 0, 0.38);
  return new T.ExtrudeGeometry(s, {
    depth: 0.08,
    bevelThickness: 0.06,
    bevelSize: 0.04,
    bevelSegments: 4,
    curveSegments: 12,
  }).center();
}

function makeShadowTexture(): T.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
    grad.addColorStop(0, "rgba(74, 48, 96, 0.28)");
    grad.addColorStop(0.55, "rgba(96, 68, 120, 0.11)");
    grad.addColorStop(1, "rgba(96, 68, 120, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new T.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function drawSkyTexture(
  canvas: HTMLCanvasElement,
  tod: "morning" | "day" | "sunset" | "night",
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (tod === "morning") {
    grad.addColorStop(0, "#9ec8ff");
    grad.addColorStop(0.55, "#d8e9ff");
    grad.addColorStop(1, "#ffebd6");
  } else if (tod === "day") {
    grad.addColorStop(0, "#7ec4ff");
    grad.addColorStop(0.6, "#c9e7ff");
    grad.addColorStop(1, "#fff6ec");
  } else if (tod === "sunset") {
    grad.addColorStop(0, "#9b9dff");
    grad.addColorStop(0.45, "#f2b8df");
    grad.addColorStop(0.78, "#ffd4b8");
    grad.addColorStop(1, "#ffe8b8");
  } else {
    grad.addColorStop(0, "#1d1a40");
    grad.addColorStop(0.55, "#3b2f6c");
    grad.addColorStop(1, "#6c5296");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (tod === "night") {
    ctx.fillStyle = "#fff5cc";
    ctx.beginPath();
    ctx.arc(w * 0.68, h * 0.3, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2b2354";
    ctx.beginPath();
    ctx.arc(w * 0.72, h * 0.27, 26, 0, Math.PI * 2);
    ctx.fill();
    const stars = [
      [0.2, 0.24, 2.5], [0.34, 0.16, 1.8], [0.5, 0.26, 2.2],
      [0.26, 0.44, 1.9], [0.54, 0.48, 1.5], [0.82, 0.52, 2.4],
      [0.42, 0.64, 1.6], [0.72, 0.68, 1.8],
    ];
    ctx.fillStyle = "rgba(255, 250, 224, 0.92)";
    for (const [sx, sy, r] of stars) {
      ctx.beginPath();
      ctx.arc(w * sx, h * sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    const cloudFill =
      tod === "sunset"
        ? "rgba(255, 232, 224, 0.88)"
        : "rgba(255, 255, 255, 0.88)";
    const drawCloud = (cx: number, cy: number, s: number) => {
      ctx.fillStyle = cloudFill;
      ctx.beginPath();
      ctx.arc(cx, cy, 28 * s, 0, Math.PI * 2);
      ctx.arc(cx - 26 * s, cy + 10 * s, 20 * s, 0, Math.PI * 2);
      ctx.arc(cx + 26 * s, cy + 8 * s, 22 * s, 0, Math.PI * 2);
      ctx.arc(cx - 8 * s, cy + 14 * s, 18 * s, 0, Math.PI * 2);
      ctx.fill();
    };
    drawCloud(w * 0.28, h * 0.64, 1.05);
    drawCloud(w * 0.72, h * 0.5, 0.92);
    drawCloud(w * 0.52, h * 0.78, 1.15);
    if (tod === "sunset") {
      const sunGrad = ctx.createRadialGradient(w * 0.48, h * 0.74, 8, w * 0.48, h * 0.74, 68);
      sunGrad.addColorStop(0, "rgba(255, 244, 198, 0.85)");
      sunGrad.addColorStop(1, "rgba(255, 200, 160, 0)");
      ctx.fillStyle = sunGrad;
      ctx.fillRect(0, 0, w, h);
    }
  }
}

function makeRoomBackdropTex(dark: boolean): T.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 256, 256);
    if (dark) {
      g.addColorStop(0, "#241d35");
      g.addColorStop(0.5, "#2d2542");
      g.addColorStop(1, "#1e1a2f");
    } else {
      g.addColorStop(0, "#f9effb");
      g.addColorStop(0.5, "#fff4ea");
      g.addColorStop(1, "#f2eaff");
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function stateToActivity(state: Companion3DState): MascotActivity {
  switch (state) {
    case "researching":
      return "thinking";
    case "coding":
      return "working";
    case "thinking":
      return "thinking";
    case "approval":
      return "curious";
    case "done":
      return "done";
    case "error":
      return "alert";
    case "sleeping":
      return "resting";
    case "collaborating":
      return "collaborating";
    default:
      return "idle";
  }
}

function buildMiniCloud(
  sphereGeo: T.BufferGeometry,
  cloudMat: T.Material,
  scale = 1,
): T.Group {
  const g = new T.Group();
  const lobes: Array<[number, number, number, number, number, number]> = [
    [0, 0, 0, 0.42, 0.2, 0.34],
    [-0.28, -0.02, 0.04, 0.26, 0.17, 0.25],
    [0.28, -0.02, 0.03, 0.27, 0.16, 0.25],
    [0, 0.06, -0.1, 0.24, 0.15, 0.2],
  ];
  for (const [x, y, z, sx, sy, sz] of lobes) {
    const m = new T.Mesh(sphereGeo, cloudMat);
    m.position.set(x * scale, y * scale, z * scale);
    m.scale.set(sx * scale, sy * scale, sz * scale);
    g.add(m);
  }
  return g;
}

function buildCloudLamp(
  sphereGeo: T.BufferGeometry,
  cylGeo: T.BufferGeometry,
  goldMat: T.Material,
  lampGlowMat: T.Material,
): T.Group {
  const g = new T.Group();
  const base = new T.Mesh(cylGeo, goldMat);
  base.scale.set(0.16, 0.05, 0.16);
  const stem = new T.Mesh(cylGeo, goldMat);
  stem.scale.set(0.032, 0.16, 0.032);
  stem.position.y = 0.09;
  const puff = buildMiniCloud(sphereGeo, lampGlowMat, 0.56);
  puff.position.y = 0.24;
  g.add(base, stem, puff);
  return g;
}

function buildCloudMug(
  cylGeo: T.BufferGeometry,
  torusGeo: T.BufferGeometry,
  sphereGeo: T.BufferGeometry,
  mugMat: T.Material,
  accentMat: T.Material,
): T.Group {
  const g = new T.Group();
  const cup = new T.Mesh(cylGeo, mugMat);
  cup.scale.set(0.14, 0.24, 0.14);
  const handle = new T.Mesh(torusGeo, mugMat);
  handle.scale.set(0.09, 0.1, 0.07);
  handle.position.set(0.14, 0, 0);
  const coaster = new T.Mesh(cylGeo, accentMat);
  coaster.scale.set(0.22, 0.03, 0.22);
  coaster.position.y = -0.13;
  const cloudDot = new T.Mesh(sphereGeo, accentMat);
  cloudDot.scale.set(0.055, 0.04, 0.02);
  cloudDot.position.set(0, 0.01, 0.135);
  g.add(cup, handle, coaster, cloudDot);
  return g;
}

function buildLavenderPot(
  cylGeo: T.BufferGeometry,
  sphereGeo: T.BufferGeometry,
  potMat: T.Material,
  stemMat: T.Material,
  bloomMat: T.Material,
): T.Group {
  const g = new T.Group();
  const pot = new T.Mesh(cylGeo, potMat);
  pot.scale.set(0.18, 0.24, 0.18);
  g.add(pot);
  for (let i = -2; i <= 2; i++) {
    const stem = new T.Mesh(cylGeo, stemMat);
    stem.scale.set(0.012, 0.36, 0.012);
    stem.position.set(i * 0.042, 0.24, (i % 2) * 0.03);
    stem.rotation.z = -i * 0.11;
    g.add(stem);
    for (let j = 0; j < 3; j++) {
      const petal = new T.Mesh(sphereGeo, bloomMat);
      petal.scale.set(0.036, 0.044, 0.036);
      petal.position.set(i * 0.058, 0.34 + j * 0.05, (i % 2) * 0.03);
      g.add(petal);
    }
  }
  return g;
}

function buildTelescope(
  cylGeo: T.BufferGeometry,
  sphereGeo: T.BufferGeometry,
  lavenderMat: T.Material,
  goldMat: T.Material,
  woodMat: T.Material,
): T.Group {
  const g = new T.Group();
  // Tripod legs
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2;
    const leg = new T.Mesh(cylGeo, woodMat);
    leg.scale.set(0.018, 0.44, 0.018);
    leg.position.set(Math.cos(angle) * 0.11, 0.16, Math.sin(angle) * 0.11);
    leg.rotation.z = Math.cos(angle) * 0.36;
    leg.rotation.x = -Math.sin(angle) * 0.36;
    g.add(leg);
  }
  const tube = new T.Group();
  tube.position.set(0, 0.42, 0);
  tube.rotation.z = 0.45;
  tube.rotation.y = 0.35;
  const barrel = new T.Mesh(cylGeo, lavenderMat);
  barrel.scale.set(0.068, 0.56, 0.068);
  barrel.rotation.z = Math.PI / 2;
  const cuffA = new T.Mesh(cylGeo, goldMat);
  cuffA.scale.set(0.078, 0.05, 0.078);
  cuffA.rotation.z = Math.PI / 2;
  cuffA.position.x = -0.26;
  const cuffB = new T.Mesh(cylGeo, goldMat);
  cuffB.scale.set(0.062, 0.06, 0.062);
  cuffB.rotation.z = Math.PI / 2;
  cuffB.position.x = 0.28;
  const joint = new T.Mesh(sphereGeo, goldMat);
  joint.scale.setScalar(0.046);
  joint.position.y = -0.05;
  tube.add(barrel, cuffA, cuffB, joint);
  g.add(tube);
  return g;
}

function buildPastelLaptop(
  boxGeo: T.BufferGeometry,
  sphereGeo: T.BufferGeometry,
  laptopMat: T.Material,
  screenMat: T.Material,
  whiteMat: T.Material,
): T.Group {
  const g = new T.Group();
  const base = new T.Mesh(boxGeo, laptopMat);
  base.scale.set(0.76, 0.045, 0.48);
  base.position.set(0, -0.02, 0.14);
  const lid = new T.Mesh(boxGeo, laptopMat);
  lid.scale.set(0.76, 0.5, 0.04);
  lid.position.set(0, 0.21, -0.09);
  lid.rotation.x = -0.18;
  const screen = new T.Mesh(boxGeo, screenMat);
  screen.scale.set(0.68, 0.42, 0.015);
  screen.position.set(0, 0.21, -0.068);
  screen.rotation.x = -0.18;
  // Adorable mini white cloud sticker on the back lid (facing the viewer!)
  const emblem = buildMiniCloud(sphereGeo, whiteMat, 0.26);
  emblem.position.set(0, 0.22, -0.125);
  emblem.rotation.x = -0.18;
  g.add(base, lid, screen, emblem);
  return g;
}

function disposeObject(obj: T.Object3D) {
  obj.traverse((child) => {
    if (child instanceof T.Mesh) {
      const mat = child.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    }
  });
}

/**
 * Mounts Nubi 2.0's interactive 3D Sanctuary & Cozy Room diorama using Three.js WebGL2.
 * Supports 3 customizable environments, dynamic time-of-day skies, and all 9 expressive
 * companion states. Returns null cleanly when WebGL2 is unavailable.
 */
export function mountSanctuary3D(
  host: HTMLElement,
  callbacks: { onPet?: () => void } = {},
): SanctuaryStage | null {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%;cursor:grab;touch-action:pan-y";
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  } catch {
    return null;
  }
  if (!gl) return null;

  host.append(canvas);

  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = T.SRGBColorSpace;

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(34, 1, 0.1, 40);
  camera.position.set(0, 0.42, 5.2);
  camera.lookAt(0, -0.02, 0);

  let envRT: T.WebGLRenderTarget | null = null;
  try {
    const pmrem = new T.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.24;
    roomEnv.dispose();
    pmrem.dispose();
  } catch {
    // Graceful fallback without PMREM
  }

  // Theme & time-of-day lighting rig
  const hemi = new T.HemisphereLight("#fff8f4", "#e4d0f0", 1.35);
  const key = new T.DirectionalLight("#fff0dd", 2.05);
  key.position.set(-2.6, 3.8, 3.4);
  const fill = new T.DirectionalLight("#ffe0ec", 0.95);
  fill.position.set(2.5, 0.5, 2.5);
  const rim = new T.DirectionalLight("#c8dfff", 1.35);
  rim.position.set(2.8, 2.1, -2.5);
  const lampLight = new T.PointLight("#ffe4b0", 0.65, 6, 1.8);
  lampLight.position.set(-1.55, 0.12, -0.55);
  const moonGlow = new T.PointLight("#ffdfa6", 0, 8, 1.8);
  moonGlow.position.set(1.55, 0.95, -0.75);
  scene.add(hemi, key, fill, rim, lampLight, moonGlow);

  // Owned shared geometries
  const sphereGeo = new T.SphereGeometry(1, 32, 24);
  const discGeo = new T.PlaneGeometry(1.75, 1.25);
  const wallGeo = new T.PlaneGeometry(12, 6);
  const circleGeo = new T.CircleGeometry(1.22, 48);
  const torusGeo = new T.TorusGeometry(1, 0.08, 16, 56);
  const haloGeo = new T.TorusGeometry(1, 0.032, 16, 64);
  const cylGeo = new T.CylinderGeometry(1, 1, 1, 20);
  const boxGeo = new RoundedBoxGeometry(1, 1, 1, 4, 0.16);
  const coneGeo = new T.ConeGeometry(1, 1, 20);
  const heartGeo = makeHeartGeometry();
  const starGeo = makeStarGeometry();
  const crescentGeo = makeCrescentGeometry();
  const shieldGeo = makeShieldGeometry();
  const checkGeo = makeCheckGeometry();
  const dropGeo = makeDropGeometry();
  const shadowTex = makeShadowTexture();
  const skyCanvas = document.createElement("canvas");
  skyCanvas.width = 512;
  skyCanvas.height = 512;
  drawSkyTexture(skyCanvas, "sunset");
  const skyTex = new T.CanvasTexture(skyCanvas);
  skyTex.colorSpace = T.SRGBColorSpace;
  const backdropTexLight = makeRoomBackdropTex(false);
  const backdropTexDark = makeRoomBackdropTex(true);

  const ownedGeos = [
    sphereGeo, discGeo, wallGeo, circleGeo, torusGeo, haloGeo,
    cylGeo, boxGeo, coneGeo, heartGeo, starGeo, crescentGeo,
    shieldGeo, checkGeo, dropGeo,
  ];

  // Shared materials
  const cloudMat = new T.MeshPhysicalMaterial({
    color: "#fffdf9",
    roughness: 0.85,
    sheen: 0.9,
    sheenColor: new T.Color("#fff5f9"),
    clearcoat: 0.04,
  });
  const woodMat = new T.MeshPhysicalMaterial({
    color: "#e6c39c",
    roughness: 0.65,
    sheen: 0.25,
  });
  const woodDarkMat = new T.MeshPhysicalMaterial({
    color: "#cfa078",
    roughness: 0.7,
  });
  const lilacPlushMat = new T.MeshPhysicalMaterial({
    color: "#c7aef7",
    roughness: 0.94,
    sheen: 0.95,
    sheenColor: new T.Color("#f3ecff"),
  });
  const lilacSolidMat = new T.MeshPhysicalMaterial({
    color: "#b89cf2",
    roughness: 0.42,
    clearcoat: 0.2,
  });
  const creamCeramicMat = new T.MeshPhysicalMaterial({
    color: "#fff6ec",
    roughness: 0.34,
    clearcoat: 0.38,
  });
  const goldMat = new T.MeshPhysicalMaterial({
    color: "#ffd66b",
    metalness: 0.38,
    roughness: 0.24,
    emissive: "#ffba4d",
    emissiveIntensity: 0.18,
  });
  const lampGlowMat = new T.MeshStandardMaterial({
    color: "#fff8e0",
    emissive: "#ffdfa0",
    emissiveIntensity: 0.65,
    roughness: 0.45,
  });
  const mintCheckMat = new T.MeshPhysicalMaterial({
    color: "#7ae2a6",
    roughness: 0.48,
    sheen: 0.7,
    sheenColor: new T.Color("#dcffe9"),
    emissive: "#48c782",
    emissiveIntensity: 0.12,
  });
  const glassMat = new T.MeshPhysicalMaterial({
    color: "#dff4ff",
    roughness: 0.08,
    metalness: 0.05,
    transparent: true,
    opacity: 0.56,
    clearcoat: 0.9,
  });
  const leafMat = new T.MeshPhysicalMaterial({ color: "#8cc470", roughness: 0.62 });
  const blossomMat = new T.MeshPhysicalMaterial({ color: "#b68cf0", roughness: 0.55 });
  const cocoaMat = new T.MeshStandardMaterial({ color: "#442636", roughness: 0.45 });
  const laptopScreenMat = new T.MeshStandardMaterial({
    color: "#38285c",
    emissive: "#7c68cc",
    emissiveIntensity: 0.28,
    roughness: 0.25,
  });
  const dropMat = new T.MeshPhysicalMaterial({
    color: "#85cbff",
    transparent: true,
    opacity: 0.85,
    roughness: 0.15,
    clearcoat: 0.8,
  });
  const zzzMat = new T.MeshStandardMaterial({
    color: "#c2aef8",
    emissive: "#9f84f2",
    emissiveIntensity: 0.28,
    roughness: 0.35,
  });

  // Diorama root
  const world = new T.Group();
  scene.add(world);

  // Soft contact shadow directly under Nubi
  const shadowMat = new T.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
  });
  const contactShadow = new T.Mesh(discGeo, shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, -0.52, 0.08);
  world.add(contactShadow);

  // ========== ENVIRONMENT 1: COZY CLOUD ROOM (Image 1) ==========
  const envCloudRoom = new T.Group();
  const roomWallMat = new T.MeshBasicMaterial({ map: backdropTexLight });
  const roomWall = new T.Mesh(wallGeo, roomWallMat);
  roomWall.position.set(0, 0.45, -2.15);
  roomWall.scale.set(1.85, 1.15, 1);
  envCloudRoom.add(roomWall);

  // Round wooden porthole window showing live time-of-day sky!
  const skyPlaneMat = new T.MeshBasicMaterial({ map: skyTex });
  const skyDisc = new T.Mesh(circleGeo, skyPlaneMat);
  skyDisc.position.set(0.32, 0.52, -2.02);
  const windowFrame = new T.Mesh(torusGeo, woodDarkMat);
  windowFrame.scale.set(1.26, 1.26, 1.35);
  windowFrame.position.set(0.32, 0.52, -1.96);
  envCloudRoom.add(skyDisc, windowFrame);

  // Cozy floor/tabletop base
  const roomFloor = new T.Mesh(boxGeo, woodMat);
  roomFloor.scale.set(16, 0.28, 5.4);
  roomFloor.position.set(0, -0.96, -0.2);
  envCloudRoom.add(roomFloor);

  // Plump tufted lavender cushion under Nubi
  const cushion = new T.Mesh(sphereGeo, lilacPlushMat);
  cushion.scale.set(1.06, 0.34, 0.88);
  cushion.position.set(0, -0.66, 0.04);
  const cushionButton = new T.Mesh(sphereGeo, lilacSolidMat);
  cushionButton.scale.set(0.24, 0.1, 0.2);
  cushionButton.position.set(0, -0.42, 0.04);
  envCloudRoom.add(cushion, cushionButton);

  // Left cozy arched wooden bookshelf + pastel books + cloud lamp + trailing ivy
  const shelfGroup = new T.Group();
  shelfGroup.position.set(-1.92, -0.02, -1.42);
  const shelfBack = new T.Mesh(boxGeo, woodDarkMat);
  shelfBack.scale.set(1.42, 1.82, 0.18);
  const shelfTop = new T.Mesh(sphereGeo, woodMat);
  shelfTop.scale.set(0.72, 0.34, 0.18);
  shelfTop.position.y = 0.88;
  shelfGroup.add(shelfBack, shelfTop);
  const plankYs = [-0.42, 0.15, 0.62];
  for (const py of plankYs) {
    const plank = new T.Mesh(boxGeo, woodMat);
    plank.scale.set(1.36, 0.07, 0.42);
    plank.position.set(0, py, 0.12);
    shelfGroup.add(plank);
  }
  const bookPalette = ["#c4b0f6", "#f8bfd0", "#b8e6d5", "#ffe4b5", "#bcd9ff", "#dcc6fa"];
  bookPalette.forEach((col, i) => {
    const bk = new T.Mesh(boxGeo, new T.MeshPhysicalMaterial({ color: col, roughness: 0.65 }));
    bk.scale.set(0.11, 0.3 + (i % 3) * 0.06, 0.24);
    bk.position.set(-0.46 + i * 0.17, 0.36, 0.14);
    shelfGroup.add(bk);
  });
  const shelfLamp = buildCloudLamp(sphereGeo, cylGeo, goldMat, lampGlowMat);
  shelfLamp.position.set(0.28, -0.35, 0.2);
  shelfGroup.add(shelfLamp);
  // Trailing ivy leaves
  for (let i = 0; i < 6; i++) {
    const leaf = new T.Mesh(sphereGeo, leafMat);
    leaf.scale.set(0.085, 0.06, 0.03);
    leaf.position.set(0.45 + Math.sin(i * 1.1) * 0.12, 0.92 - i * 0.2, 0.3);
    leaf.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.4;
    shelfGroup.add(leaf);
  }
  envCloudRoom.add(shelfGroup);

  // Soft folded lavender-and-cream cloud blanket draped on left
  const blanket = new T.Mesh(boxGeo, lilacPlushMat);
  blanket.scale.set(0.95, 0.26, 0.72);
  blanket.position.set(-1.35, -0.7, 0.38);
  blanket.rotation.set(0.08, 0.3, -0.18);
  envCloudRoom.add(blanket);

  // Right cozy wooden side desk with cloud notebook, cloud mug, lavender pot & mini telescope
  const deskGroup = new T.Group();
  deskGroup.position.set(1.9, -0.45, -0.58);
  const deskTop = new T.Mesh(cylGeo, woodMat);
  deskTop.scale.set(0.92, 0.09, 0.78);
  const notebook = new T.Mesh(boxGeo, lilacSolidMat);
  notebook.scale.set(0.56, 0.065, 0.44);
  notebook.position.set(-0.34, 0.08, 0.26);
  notebook.rotation.y = 0.25;
  const noteCloud = buildMiniCloud(sphereGeo, cloudMat, 0.18);
  noteCloud.position.set(-0.34, 0.12, 0.26);
  const mug = buildCloudMug(cylGeo, torusGeo, sphereGeo, creamCeramicMat, lilacSolidMat);
  mug.position.set(0.24, 0.17, 0.26);
  const pot = buildLavenderPot(cylGeo, sphereGeo, creamCeramicMat, leafMat, blossomMat);
  pot.position.set(-0.18, 0.16, -0.32);
  const telescope = buildTelescope(cylGeo, sphereGeo, lilacSolidMat, goldMat, woodDarkMat);
  telescope.position.set(0.45, 0.1, -0.25);
  deskGroup.add(deskTop, notebook, noteCloud, mug, pot, telescope);
  envCloudRoom.add(deskGroup);

  // Hanging plush golden stars swaying overhead
  const hangingStars: Array<{ group: T.Group; phase: number; baseZ: number }> = [];
  const starPositions: Array<[number, number, number, number]> = [
    [-1.22, 1.05, -0.6, 0.14],
    [1.36, 1.12, -0.75, 0.16],
    [1.82, 0.88, -0.9, 0.12],
  ];
  starPositions.forEach(([x, y, z, s], i) => {
    const hg = new T.Group();
    hg.position.set(x, y + 0.5, z);
    const cord = new T.Mesh(cylGeo, goldMat);
    cord.scale.set(0.008, 0.55, 0.008);
    cord.position.y = -0.25;
    const star = new T.Mesh(starGeo, goldMat);
    star.scale.setScalar(s);
    star.position.y = -0.52;
    hg.add(cord, star);
    envCloudRoom.add(hg);
    hangingStars.push({ group: hg, phase: i * 1.3, baseZ: (i % 2 === 0 ? 1 : -1) * 0.04 });
  });
  world.add(envCloudRoom);

  // ========== ENVIRONMENT 2: WOOD STUDY STUDIO (Image 2 Workspace) ==========
  const envWoodStudio = new T.Group();
  const studioWallMat = new T.MeshBasicMaterial({ map: backdropTexLight });
  const studioWall = new T.Mesh(wallGeo, studioWallMat);
  studioWall.position.set(0, 0.5, -2.15);
  studioWall.scale.set(1.85, 1.15, 1);
  const studioSky = new T.Mesh(circleGeo, skyPlaneMat);
  studioSky.scale.setScalar(0.86);
  studioSky.position.set(0.85, 0.72, -2.02);
  const studioFrame = new T.Mesh(torusGeo, woodDarkMat);
  studioFrame.scale.set(1.08, 1.08, 1.1);
  studioFrame.position.set(0.85, 0.72, -1.96);
  const studioDesk = new T.Mesh(boxGeo, woodMat);
  studioDesk.scale.set(14, 0.24, 5.0);
  studioDesk.position.set(0, -0.86, 0.05);
  const deskMat = new T.Mesh(boxGeo, lilacPlushMat);
  deskMat.scale.set(2.4, 0.035, 1.25);
  deskMat.position.set(0, -0.73, 0.22);
  const studioPot = buildLavenderPot(cylGeo, sphereGeo, creamCeramicMat, leafMat, blossomMat);
  studioPot.position.set(-1.62, -0.62, -0.45);
  const studioMug = buildCloudMug(cylGeo, torusGeo, sphereGeo, creamCeramicMat, blossomMat);
  studioMug.position.set(-1.12, -0.62, 0.35);
  const studioBooks = new T.Group();
  studioBooks.position.set(1.58, -0.65, -0.55);
  ["#c7b0f6", "#f8c6d8", "#d7c8fa"].forEach((col, i) => {
    const b = new T.Mesh(boxGeo, new T.MeshPhysicalMaterial({ color: col, roughness: 0.6 }));
    b.scale.set(0.68, 0.12, 0.48);
    b.position.y = i * 0.12;
    studioBooks.add(b);
  });
  envWoodStudio.add(studioWall, studioSky, studioFrame, studioDesk, deskMat, studioPot, studioMug, studioBooks);
  envWoodStudio.visible = false;
  world.add(envWoodStudio);

  // ========== ENVIRONMENT 3: STAR GARDEN (Floating Cloud Island) ==========
  const envStarGarden = new T.Group();
  const island = new T.Group();
  island.position.set(0, -0.82, 0);
  const islandLobes: Array<[number, number, number, number, number, number]> = [
    [0, 0.04, 0, 1.12, 0.4, 0.8],
    [-0.78, 0.02, 0.08, 0.56, 0.35, 0.52],
    [0.78, 0.03, 0.06, 0.58, 0.36, 0.54],
    [-0.42, -0.14, -0.18, 0.58, 0.34, 0.52],
    [0.44, -0.14, -0.16, 0.54, 0.32, 0.5],
    [-0.22, 0.08, 0.34, 0.54, 0.26, 0.4],
    [0.24, 0.07, 0.32, 0.5, 0.25, 0.38],
  ];
  for (const [x, y, z, sx, sy, sz] of islandLobes) {
    const lobe = new T.Mesh(sphereGeo, cloudMat);
    lobe.position.set(x, y, z);
    lobe.scale.set(sx, sy, sz);
    island.add(lobe);
  }
  const haloMat = new T.MeshPhysicalMaterial({
    color: "#8b76f6",
    roughness: 0.32,
    metalness: 0.12,
    transparent: true,
    opacity: 0.3,
    emissive: "#8b76f6",
    emissiveIntensity: 0.14,
  });
  const haloRing = new T.Mesh(haloGeo, haloMat);
  haloRing.position.set(0, -0.78, 0);
  haloRing.rotation.x = Math.PI / 2 + 0.06;
  haloRing.scale.set(1.5, 1.5, 0.6);
  const bgCloudLeft = buildMiniCloud(sphereGeo, cloudMat, 0.58);
  bgCloudLeft.position.set(-1.95, 0.62, -1.25);
  const bgCloudRight = buildMiniCloud(sphereGeo, cloudMat, 0.48);
  bgCloudRight.position.set(1.88, -0.12, -1.35);
  const moonMat = new T.MeshStandardMaterial({
    color: "#fff3cc",
    emissive: "#ffd57d",
    emissiveIntensity: 0.75,
    roughness: 0.35,
  });
  const moon = new T.Mesh(crescentGeo, moonMat);
  moon.position.set(1.55, 0.92, -0.95);
  moon.rotation.z = -0.25;
  moon.scale.setScalar(0.95);
  moon.visible = false;
  envStarGarden.add(island, haloRing, bgCloudLeft, bgCloudRight, moon);
  envStarGarden.visible = false;
  world.add(envStarGarden);

  // Ambient sparkles / twilight fireflies
  const sparkleColors = ["#ffe18a", "#ffb7cb", "#b8e6ff", "#c8f4e2", "#ffe8bf", "#dccfff"];
  const sparkles: Array<{ mesh: T.Mesh; angle: number; radius: number; y: number; speed: number }> = [];
  for (let i = 0; i < 6; i++) {
    const col = sparkleColors[i % sparkleColors.length];
    const sm = new T.MeshPhysicalMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 0.38,
      roughness: 0.25,
      clearcoat: 0.5,
    });
    const sp = new T.Mesh(i % 2 === 0 ? starGeo : sphereGeo, sm);
    sp.scale.setScalar(i % 2 === 0 ? 0.062 : 0.042);
    const angle = (i / 6) * Math.PI * 2 + 0.35;
    const radius = 1.48 + (i % 2) * 0.22;
    const y = -0.05 + (i % 3) * 0.36;
    sp.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * 0.62 - 0.1);
    world.add(sp);
    sparkles.push({ mesh: sp, angle, radius, y, speed: 0.3 + (i % 3) * 0.08 });
  }

  // Hero Nubi plush (full fleece coat fibres via detailed=true)
  const heroHolder = new T.Group();
  heroHolder.position.set(0, 0.08, 0.06);
  heroHolder.scale.setScalar(0.9);
  world.add(heroHolder);

  let heroRig: CompanionRig | null = null;
  let heroKey = "";
  const mountHero = (
    accentColor: string,
    cState: Companion3DState,
    lookPref?: Partial<CompanionLookConfig>,
  ) => {
    const species = lookPref?.species ?? "cloud";
    const color = lookPref?.color ?? accentColor;
    const accessory = lookPref?.accessory ?? "antenna";
    const eyes =
      cState === "sleeping"
        ? "sleepy"
        : cState === "done"
          ? "happy"
          : cState === "researching" || cState === "approval"
            ? "sparkle"
            : (lookPref?.eyes ?? "round");
    const activity = stateToActivity(cState);
    const nextKey = `${species}|${color}|${accessory}|${eyes}|${activity}`;
    if (nextKey === heroKey && heroRig) return;
    heroKey = nextKey;
    if (heroRig) {
      heroHolder.remove(heroRig.root);
      heroRig.dispose();
    }
    const look: Look3D = {
      species,
      color,
      eyes,
      mouth:
        cState === "approval" || cState === "researching"
          ? "wonder"
          : cState === "done"
            ? "joy"
            : cState === "error"
              ? "pout"
              : "smile",
      accessory,
      activity,
      animated: true,
    };
    heroRig = sculptCompanion(look, true);
    heroRig.lids.forEach((lid) => {
      lid.userData.baseY = lid.scale.y || 1;
    });
    // Hide companion3d's tiny builtin flat laptop/thought bubbles — sanctuary3d renders full deluxe sculpted props!
    heroRig.extras.forEach((extra) => {
      extra.visible = false;
    });
    heroHolder.add(heroRig.root);
  };

  // ========== ALL 9-STATE DELUXE 3D PROPS (Reference Image 3) ==========
  const propsRoot = new T.Group();
  world.add(propsRoot);

  // 1. RESEARCHING: Golden Magnifying Glass held right in front of Nubi's eye
  const propMag = new T.Group();
  const magRing = new T.Mesh(torusGeo, goldMat);
  magRing.scale.setScalar(0.24);
  const magLens = new T.Mesh(sphereGeo, glassMat);
  magLens.scale.set(0.22, 0.22, 0.045);
  const magHandle = new T.Mesh(cylGeo, woodDarkMat);
  magHandle.scale.set(0.042, 0.3, 0.042);
  magHandle.position.set(-0.18, -0.22, 0);
  magHandle.rotation.z = -0.68;
  propMag.add(magRing, magLens, magHandle);
  propMag.position.set(-0.22, 0.26, 0.66);
  propMag.scale.setScalar(0.001);
  propsRoot.add(propMag);

  // 2. CODING (and collaborating during coding): Pastel-lavender laptop with white cloud emblem
  const propLaptop = buildPastelLaptop(boxGeo, sphereGeo, lilacSolidMat, laptopScreenMat, cloudMat);
  propLaptop.position.set(0, -0.44, 0.56);
  propLaptop.scale.setScalar(0.001);
  propsRoot.add(propLaptop);

  // 3. THINKING: 3 rising pastel thought bubbles
  const propThoughts = new T.Group();
  const thoughtBubbles: T.Mesh[] = [];
  [
    [0.54, 0.54, 0.25, 0.06],
    [0.68, 0.72, 0.25, 0.09],
    [0.84, 0.94, 0.22, 0.13],
  ].forEach(([x, y, z, s]) => {
    const b = new T.Mesh(sphereGeo, cloudMat);
    b.position.set(x, y, z);
    b.scale.setScalar(s);
    propThoughts.add(b);
    thoughtBubbles.push(b);
  });
  propThoughts.scale.setScalar(0.001);
  propsRoot.add(propThoughts);

  // 4. APPROVAL: Golden Heraldic Keyhole Shield held across chest (Image 3!)
  const propShield = new T.Group();
  const shieldBody = new T.Mesh(shieldGeo, goldMat);
  shieldBody.scale.set(0.58, 0.58, 0.6);
  const keyholeCircle = new T.Mesh(sphereGeo, cocoaMat);
  keyholeCircle.scale.set(0.065, 0.065, 0.04);
  keyholeCircle.position.set(0, 0.055, 0.088);
  const keyholeSlot = new T.Mesh(coneGeo, cocoaMat);
  keyholeSlot.scale.set(0.055, 0.16, 0.04);
  keyholeSlot.position.set(0, -0.04, 0.085);
  propShield.add(shieldBody, keyholeCircle, keyholeSlot);
  propShield.position.set(0, -0.18, 0.64);
  propShield.scale.setScalar(0.001);
  propsRoot.add(propShield);

  // 5. DONE: Puffy Mint-Green 3D Checkmark hugged happily (Image 3!)
  const propCheck = new T.Group();
  const checkMesh = new T.Mesh(checkGeo, mintCheckMat);
  checkMesh.scale.setScalar(0.62);
  checkMesh.rotation.z = -0.08;
  propCheck.add(checkMesh);
  propCheck.position.set(0.24, -0.16, 0.58);
  propCheck.scale.setScalar(0.001);
  propsRoot.add(propCheck);

  // 6. ERROR: Worried pastel sweatdrop floating beside temple
  const propError = new T.Group();
  const drop = new T.Mesh(dropGeo, dropMat);
  drop.scale.setScalar(0.24);
  drop.rotation.z = -0.25;
  propError.add(drop);
  propError.position.set(0.54, 0.42, 0.42);
  propError.scale.setScalar(0.001);
  propsRoot.add(propError);

  // 7. SLEEPING: Floating pastel Z-z sleep beads
  const propSleep = new T.Group();
  const sleepBeads: T.Group[] = [];
  for (let i = 0; i < 3; i++) {
    const zg = new T.Group();
    const s = 0.09 + i * 0.025;
    const topBar = new T.Mesh(boxGeo, zzzMat);
    topBar.scale.set(s * 1.4, s * 0.34, s * 0.32);
    topBar.position.y = s * 0.6;
    const diag = new T.Mesh(boxGeo, zzzMat);
    diag.scale.set(s * 1.5, s * 0.3, s * 0.32);
    diag.rotation.z = 0.72;
    const botBar = new T.Mesh(boxGeo, zzzMat);
    botBar.scale.set(s * 1.4, s * 0.34, s * 0.32);
    botBar.position.y = -s * 0.6;
    zg.add(topBar, diag, botBar);
    zg.position.set(0.42 + i * 0.22, 0.38 + i * 0.2, 0.24);
    propSleep.add(zg);
    sleepBeads.push(zg);
  }
  propSleep.scale.setScalar(0.001);
  propsRoot.add(propSleep);

  const propEntries: Array<{
    group: T.Group;
    matches: (s: Companion3DState) => boolean;
    current: number;
  }> = [
    { group: propMag, matches: (s) => s === "researching", current: 0 },
    { group: propLaptop, matches: (s) => s === "coding" || s === "collaborating", current: 0 },
    { group: propThoughts, matches: (s) => s === "thinking", current: 0 },
    { group: propShield, matches: (s) => s === "approval", current: 0 },
    { group: propCheck, matches: (s) => s === "done", current: 0 },
    { group: propError, matches: (s) => s === "error", current: 0 },
    { group: propSleep, matches: (s) => s === "sleeping", current: 0 },
  ];

  // Dynamic Collaborating Companions (pink fluffy bunny beside Nubi like Image 2!)
  const helperRoot = new T.Group();
  world.add(helperRoot);
  const helperActors = new Map<string, HelperActor>();

  const syncHelpers = (cState: Companion3DState, helpers: SanctuaryHelper[]) => {
    const show = cState === "collaborating";
    const list: SanctuaryHelper[] = show
      ? helpers.length > 0 && helpers.some((h) => h.species !== "cloud")
        ? helpers.filter((h) => h.species !== "cloud").slice(0, 2)
        : [
            {
              id: "default-bunny",
              name: "Mia",
              species: "bunny",
              accessory: "none",
              accentColor: "#ffb8cf",
            },
          ]
      : [];
    const desiredIds = new Set(list.map((h) => h.id));

    for (const [id, actor] of helperActors) {
      if (!desiredIds.has(id) && actor.scale <= 0.02) {
        helperRoot.remove(actor.group);
        actor.rig.dispose();
        actor.sparks.forEach((s) => (s.material as T.Material).dispose());
        helperActors.delete(id);
      }
    }

    list.forEach((h, index) => {
      if (helperActors.has(h.id)) return;
      const group = new T.Group();
      const rig = sculptCompanion(
        {
          species: h.species,
          color: h.accentColor,
          eyes: "round",
          mouth: "smile",
          accessory: h.accessory,
          activity: "collaborating",
          animated: true,
        },
        false,
      );
      rig.extras.forEach((extra) => {
        extra.visible = false;
      });
      rig.root.scale.setScalar(0.68);
      rig.root.position.y = -0.14;
      const sparks: T.Mesh[] = [];
      for (let i = 0; i < 3; i++) {
        const beadMat = new T.MeshBasicMaterial({ color: i % 2 === 0 ? "#ffe18a" : h.accentColor });
        const bead = new T.Mesh(sphereGeo, beadMat);
        bead.scale.setScalar(0.032);
        group.add(bead);
        sparks.push(bead);
      }
      group.add(rig.root);
      const side: -1 | 1 = index === 0 ? 1 : -1;
      group.position.set(side * 0.96, -0.02, -0.06);
      group.scale.setScalar(0.001);
      helperRoot.add(group);
      helperActors.set(h.id, { id: h.id, group, rig, side, sparks, scale: 0.001 });
    });
  };

  // Particle bursts (hearts, stars & pastel confetti ribbons!)
  const particles: BurstParticle[] = [];
  const spawnBurst = (mode: "hearts" | "confetti") => {
    const count = mode === "confetti" ? 14 : 9;
    const confettiColors = ["#ffd66e", "#ff99bc", "#8de6b6", "#b9a6ff", "#9ad9ff", "#ffba8a"];
    for (let i = 0; i < count; i++) {
      const col =
        mode === "confetti"
          ? confettiColors[i % confettiColors.length]
          : i % 2 === 0
            ? "#ff7fa8"
            : "#ffd66e";
      const m = new T.MeshPhysicalMaterial({
        color: col,
        emissive: col,
        emissiveIntensity: 0.35,
        roughness: 0.25,
        clearcoat: 0.5,
      });
      const geo =
        mode === "confetti"
          ? i % 3 === 0
            ? starGeo
            : boxGeo
          : i % 2 === 0
            ? heartGeo
            : starGeo;
      const mesh = new T.Mesh(geo, m);
      const baseScale = mode === "confetti" ? 0.075 : 0.066;
      mesh.scale.set(
        geo === boxGeo ? baseScale * 1.45 : baseScale,
        geo === boxGeo ? baseScale * 0.45 : baseScale,
        geo === boxGeo ? baseScale * 0.25 : baseScale,
      );
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const speed = 0.8 + Math.random() * 0.8;
      mesh.position.set(Math.cos(angle) * 0.3, 0.44 + Math.random() * 0.14, 0.26);
      world.add(mesh);
      particles.push({
        mesh,
        vx: Math.cos(angle) * speed * 0.72,
        vy: 1.55 + Math.random() * 0.85,
        vz: Math.sin(angle) * speed * 0.25,
        vrx: (Math.random() - 0.5) * 5,
        vrz: (Math.random() - 0.5) * 6,
        life: 0,
        maxLife: 1.1 + Math.random() * 0.4,
        baseScale,
      });
    }
  };

  let state: SanctuaryState = {
    mood: "idle",
    domain: "general",
    accentColor: "#8B76F6",
    dark: false,
    helpers: [],
    variant: "home",
    roomTheme: "cloud-room",
    timeOfDay: "sunset",
  };
  let paused = false;
  let visible = true;
  let disposed = false;
  let petTimer = 0;
  let prevState: Companion3DState = "idle";
  let pointerX = 0;
  let pointerY = 0;
  let dragSpinY = 0;
  let targetSpinY = 0;
  let dragStart: { x: number; y: number; moved: boolean } | null = null;
  let appliedThemeKey = "";

  const applyEnvironmentAndLights = (
    roomTheme: RoomThemeId,
    timeOfDay: TimeOfDayMode,
    dark: boolean,
    accent: string,
  ) => {
    envCloudRoom.visible = roomTheme === "cloud-room";
    envWoodStudio.visible = roomTheme === "wood-studio";
    envStarGarden.visible = roomTheme === "star-garden";
    haloMat.color.set(accent);
    haloMat.emissive.set(accent);

    const tod = dark && timeOfDay === "auto" ? "night" : resolveTimeOfDay(timeOfDay);
    const keyStr = `${roomTheme}|${tod}|${dark}`;
    if (keyStr === appliedThemeKey) return;
    appliedThemeKey = keyStr;

    drawSkyTexture(skyCanvas, tod);
    skyTex.needsUpdate = true;

    const wallTex = dark || tod === "night" ? backdropTexDark : backdropTexLight;
    roomWallMat.map = wallTex;
    roomWallMat.needsUpdate = true;
    studioWallMat.map = wallTex;
    studioWallMat.needsUpdate = true;

    if (tod === "night" || dark) {
      hemi.color.set("#b9b3e8");
      hemi.groundColor.set("#4c374c");
      hemi.intensity = 0.96;
      key.color.set("#ffd9a8");
      key.intensity = 1.65;
      fill.color.set("#9a85d4");
      fill.intensity = 0.9;
      rim.color.set("#b5c7ff");
      rim.intensity = 1.25;
      lampLight.intensity = roomTheme === "cloud-room" ? 2.4 : 0.6;
      lampGlowMat.emissiveIntensity = 1.35;
      moon.visible = true;
      moonGlow.intensity = 1.2;
      cloudMat.color.set("#e2dcf2");
      renderer.toneMappingExposure = 0.98;
    } else if (tod === "sunset") {
      hemi.color.set("#fff2ed");
      hemi.groundColor.set("#e8c8ea");
      hemi.intensity = 1.38;
      key.color.set("#ffdfc2");
      key.intensity = 2.05;
      fill.color.set("#ffd4e8");
      fill.intensity = 1.05;
      rim.color.set("#c8d6ff");
      rim.intensity = 1.35;
      lampLight.intensity = 1.15;
      lampGlowMat.emissiveIntensity = 0.85;
      moon.visible = false;
      moonGlow.intensity = 0;
      cloudMat.color.set("#fffdf9");
      renderer.toneMappingExposure = 1.06;
    } else {
      hemi.color.set("#fffaf8");
      hemi.groundColor.set("#e6d8f2");
      hemi.intensity = 1.45;
      key.color.set("#fff6e8");
      key.intensity = 2.15;
      fill.color.set("#ffe4f0");
      fill.intensity = 0.95;
      rim.color.set("#c2e2ff");
      rim.intensity = 1.35;
      lampLight.intensity = 0.45;
      lampGlowMat.emissiveIntensity = 0.4;
      moon.visible = false;
      moonGlow.intensity = 0;
      cloudMat.color.set("#fffdf9");
      renderer.toneMappingExposure = 1.04;
    }
  };

  let width = 0;
  let height = 0;
  const resize = () => {
    const w = canvas.clientWidth || host.clientWidth || 320;
    const h = canvas.clientHeight || host.clientHeight || 260;
    if (w === width && h === height) return;
    width = w;
    height = h;
    renderer.setSize(w, h, false);
    const aspect = w / Math.max(h, 1);
    camera.aspect = aspect;
    const isHome = state.variant === "home";
    const baseZ = isHome ? 4.45 : state.variant === "workspace" ? 4.65 : state.variant === "showcase" ? 4.5 : 5.25;
    const pullBack = aspect < 1.25 ? (1.25 - aspect) * 1.9 : 0;
    camera.position.z = baseZ + pullBack;
    camera.position.y = isHome ? 0.34 : 0.28;
    camera.lookAt(0, isHome ? 0.04 : -0.02, 0);
    camera.updateProjectionMatrix();
  };

  const reduceQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const onPointerMove = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointerX = T.MathUtils.clamp(((e.clientX - rect.left) / rect.width - 0.5) * 2, -1, 1);
    pointerY = T.MathUtils.clamp(((e.clientY - rect.top) / rect.height - 0.5) * 2, -1, 1);
    if (dragStart) {
      const dx = e.clientX - dragStart.x;
      if (Math.abs(dx) > 5) dragStart.moved = true;
      if (dragStart.moved) {
        targetSpinY = T.MathUtils.clamp(dx * 0.01, -0.45, 0.45);
      }
    }
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    dragStart = { x: e.clientX, y: e.clientY, moved: false };
    canvas.style.cursor = "grabbing";
  };
  const onPointerUp = () => {
    if (dragStart && !dragStart.moved) {
      triggerPet();
      callbacks.onPet?.();
    }
    dragStart = null;
    targetSpinY = 0;
    canvas.style.cursor = "grab";
  };
  const onPointerLeave = () => {
    pointerX = 0;
    pointerY = 0;
    dragStart = null;
    targetSpinY = 0;
    canvas.style.cursor = "grab";
  };

  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointerleave", onPointerLeave);

  let raf = 0;
  let lastTs = performance.now();
  let clock = 0;

  const renderFrame = (dt: number) => {
    const reduced = Boolean(reduceQuery?.matches) || paused;
    if (!reduced) clock += dt;
    const t = clock;
    const cState = normalizeCompanionState(state.mood, state.domain);

    resize();

    dragSpinY = T.MathUtils.lerp(dragSpinY, targetSpinY, Math.min(1, dt * 8));
    world.rotation.y = dragSpinY + (reduced ? 0 : Math.sin(t * 0.4) * 0.028);

    // Gentle environment sway
    hangingStars.forEach((hs) => {
      hs.group.rotation.z = hs.baseZ + (reduced ? 0 : Math.sin(t * 1.1 + hs.phase) * 0.08);
    });
    if (envStarGarden.visible) {
      island.position.y = -0.82 + (reduced ? 0 : Math.sin(t * 1.4) * 0.04);
      haloRing.rotation.z = t * 0.22;
      bgCloudLeft.position.y = 0.62 + (reduced ? 0 : Math.sin(t * 0.7) * 0.05);
      bgCloudRight.position.y = -0.12 + (reduced ? 0 : Math.cos(t * 0.85) * 0.04);
    }

    // Orbiting ambient sparkles
    for (const sp of sparkles) {
      const a = sp.angle + (reduced ? 0 : t * sp.speed);
      sp.mesh.position.x = Math.cos(a) * sp.radius;
      sp.mesh.position.z = Math.sin(a) * 0.55 - 0.1;
      sp.mesh.position.y = sp.y + (reduced ? 0 : Math.sin(t * 1.8 + sp.angle) * 0.08);
      sp.mesh.rotation.y = t * 0.85 + sp.angle;
    }

    // Pet hop animation
    if (petTimer > 0) petTimer = Math.max(0, petTimer - dt);
    const petProgress = petTimer > 0 ? 1 - petTimer / 0.85 : 0;
    const petHop = petTimer > 0 ? Math.sin(petProgress * Math.PI) * 0.34 : 0;
    const petSquash = petTimer > 0 ? Math.sin(petProgress * Math.PI * 2) * 0.08 : 0;

    // 9 exact companion poses!
    if (heroRig) {
      const rig = heroRig;
      const breath = reduced ? 0 : Math.sin(t * (cState === "sleeping" ? 0.95 : 1.7));
      const doneHop = cState === "done" && !reduced ? Math.abs(Math.sin(t * 5.0)) * 0.2 : 0;
      const sleepDrop = cState === "sleeping" ? -0.12 : 0;
      const xShift = cState === "collaborating" ? -0.26 : 0;
      heroHolder.position.x = T.MathUtils.lerp(heroHolder.position.x, xShift, Math.min(1, dt * 6));
      heroHolder.position.y = 0.08 + breath * 0.025 + petHop + doneHop + sleepDrop;
      heroHolder.scale.set(
        0.9 * (1 + petSquash * 0.6 + (cState === "sleeping" ? breath * 0.02 : 0)),
        0.9 * (1 - petSquash + breath * 0.018),
        0.9 * (1 + petSquash * 0.6),
      );
      contactShadow.position.x = heroHolder.position.x;
      contactShadow.scale.setScalar(1 - (petHop + doneHop) * 0.42);

      // Head tracking + state tilt
      const headTiltZ =
        cState === "thinking"
          ? 0.24
          : cState === "error"
            ? -0.16
            : cState === "sleeping"
              ? -0.1
              : cState === "researching"
                ? 0.08
                : 0;
      const headTiltX =
        cState === "coding"
          ? 0.14
          : cState === "researching"
            ? 0.08
            : cState === "sleeping"
              ? 0.16
              : pointerY * 0.16;
      const headYaw =
        cState === "collaborating"
          ? 0.22 + pointerX * 0.16
          : cState === "sleeping"
            ? 0.06
            : pointerX * 0.34;
      rig.head.rotation.y = T.MathUtils.lerp(rig.head.rotation.y, headYaw, Math.min(1, dt * 8));
      rig.head.rotation.x = T.MathUtils.lerp(rig.head.rotation.x, headTiltX, Math.min(1, dt * 8));
      rig.head.rotation.z = T.MathUtils.lerp(
        rig.head.rotation.z,
        headTiltZ + (reduced ? 0 : Math.sin(t * 1.2) * 0.025),
        Math.min(1, dt * 8),
      );

      // Ears
      rig.ears.forEach((ear, i) => {
        const s = i ? 1 : -1;
        const wiggle =
          petTimer > 0
            ? Math.sin(petProgress * Math.PI * 5 + i * 0.6) * 0.25
            : cState === "thinking" && !reduced
              ? Math.sin(t * 2.5 + i) * 0.1
              : 0;
        ear.rotation.x = (cState === "error" ? 0.32 : 0) + wiggle;
        ear.rotation.z = s * (cState === "error" ? 0.56 : 0.32);
      });

      // Arms (all 9 behaviors!)
      rig.arms.forEach((arm, i) => {
        const s = i ? 1 : -1;
        if (cState === "idle" && i === 1) {
          // Friendly waving right paw displaying pink paw pads!
          arm.rotation.z = -2.05 + (reduced ? 0 : Math.sin(t * 4.2) * 0.24);
          arm.rotation.x = -0.35;
        } else if (cState === "researching") {
          arm.rotation.x = i === 0 ? -0.95 : -0.2;
          arm.rotation.z = i === 0 ? -0.22 : -0.2;
        } else if (cState === "coding" || cState === "collaborating") {
          arm.rotation.x = -0.78 + (reduced ? 0 : Math.sin(t * 11 + i * 2.3) * 0.16);
          arm.rotation.z = s * -0.14;
        } else if (cState === "approval") {
          arm.rotation.x = -0.82;
          arm.rotation.z = s * -0.45;
        } else if (cState === "done" || petTimer > 0) {
          arm.rotation.z = s * 1.15;
          arm.rotation.x = -0.42;
        } else if (cState === "error") {
          arm.rotation.x = -0.5;
          arm.rotation.z = s * 0.25;
        } else {
          arm.rotation.z = s * -0.22;
          arm.rotation.x = 0;
        }
      });

      if (rig.tail) {
        rig.tail.rotation.y = reduced
          ? 0
          : Math.sin(t * (cState === "done" || petTimer > 0 ? 7.5 : cState === "coding" ? 5 : 2.1)) * 0.42;
      }

      // Natural blinking
      const blink =
        reduced || cState === "sleeping"
          ? 0
          : Math.max(0, 1 - Math.abs((t % 4.3) - 2.15) / 0.11);
      rig.lids.forEach((lid) => {
        const baseY = (lid.userData.baseY as number) || 1;
        lid.scale.y = baseY * (1 - blink * 0.94);
      });
    }

    // Deluxe 9-State Props spring in/out
    for (const entry of propEntries) {
      const target = entry.matches(cState) ? 1 : 0;
      entry.current = T.MathUtils.lerp(entry.current, target, Math.min(1, dt * 8));
      entry.group.visible = entry.current > 0.02;
      if (entry.group.visible) {
        entry.group.scale.setScalar(entry.current);
        if (entry.group === propLaptop) {
          entry.group.position.x = cState === "collaborating" ? -0.18 : 0;
        }
        if (entry.group === propMag) {
          entry.group.rotation.z = reduced ? 0 : Math.sin(t * 2.1) * 0.08;
        }
        if (entry.group === propCheck) {
          entry.group.position.y = -0.14 + (reduced ? 0 : Math.sin(t * 4.5) * 0.08);
        }
        if (entry.group === propSleep) {
          sleepBeads.forEach((zg, i) => {
            const p = ((t * 0.45 + i * 0.33) % 1 + 1) % 1;
            zg.position.y = 0.25 + p * 0.85;
            zg.position.x = 0.36 + p * 0.35 + Math.sin(t * 2 + i) * 0.05;
            zg.scale.setScalar(0.6 + p * 0.55);
          });
        }
        if (entry.group === propThoughts) {
          thoughtBubbles.forEach((b, i) => {
            b.position.y = 0.54 + i * 0.19 + (reduced ? 0 : Math.sin(t * 2.2 + i) * 0.035);
          });
        }
        if (entry.group === propError) {
          propError.position.y = 0.42 + (reduced ? 0 : Math.sin(t * 2.8) * 0.04);
        }
      }
    }

    // Collaborating bunny/helper animations
    for (const actor of helperActors.values()) {
      const target = cState === "collaborating" ? 1 : 0;
      actor.scale = T.MathUtils.lerp(actor.scale, target, Math.min(1, dt * 7));
      actor.group.scale.setScalar(actor.scale);
      actor.group.position.y = -0.02 + (reduced ? 0 : Math.sin(t * 2.3 + actor.side) * 0.04);
      actor.group.rotation.y = -actor.side * 0.42;
      actor.rig.arms.forEach((arm, i) => {
        arm.rotation.x = -0.45 + (reduced ? 0 : Math.sin(t * 6 + i) * 0.15);
      });
      actor.sparks.forEach((bead, i) => {
        const u = ((t * 0.9 + i * 0.33) % 1 + 1) % 1;
        bead.position.set(
          -actor.side * u * 0.95,
          0.36 + Math.sin(u * Math.PI) * 0.36,
          0.25,
        );
        bead.scale.setScalar(0.032 * Math.sin(u * Math.PI));
      });
    }

    // Burst particles (hearts, stars, confetti)
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        world.remove(p.mesh);
        (p.mesh.material as T.Material).dispose();
        particles.splice(i, 1);
        continue;
      }
      p.vy -= 3.1 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.vrx * dt;
      p.mesh.rotation.z += p.vrz * dt;
      const ratio = Math.max(0.001, 1 - p.life / p.maxLife);
      p.mesh.scale.multiplyScalar(0.992);
      if (ratio < 0.35) p.mesh.scale.setScalar(p.baseScale * (ratio / 0.35));
    }

    renderer.render(scene, camera);
  };

  const loop = (ts: number) => {
    raf = 0;
    if (disposed || document.hidden || !visible) return;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    renderFrame(dt);
    raf = window.requestAnimationFrame(loop);
  };

  const ensureLoop = () => {
    if (!disposed && visible && !document.hidden && !raf) {
      lastTs = performance.now();
      raf = window.requestAnimationFrame(loop);
    }
  };

  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) ensureLoop();
  });
  observer.observe(canvas);
  const onVis = () => {
    if (!document.hidden) ensureLoop();
  };
  document.addEventListener("visibilitychange", onVis);

  const triggerPet = () => {
    petTimer = 0.85;
    spawnBurst("hearts");
    ensureLoop();
  };

  const update = (next: SanctuaryState) => {
    const cState = normalizeCompanionState(next.mood, next.domain);
    const enteredDone = cState === "done" && prevState !== "done";
    prevState = cState;
    state = next;
    applyEnvironmentAndLights(
      next.roomTheme ?? "cloud-room",
      next.timeOfDay ?? "sunset",
      next.dark,
      next.accentColor,
    );
    mountHero(next.accentColor, cState, next.look);
    syncHelpers(cState, next.helpers);
    if (enteredDone) spawnBurst("confetti");
    renderFrame(0.016);
    ensureLoop();
  };

  update(state);
  ensureLoop();

  return {
    update,
    triggerPet,
    setPaused(nextPaused: boolean) {
      paused = nextPaused;
      renderFrame(0.016);
      ensureLoop();
    },
    dispose() {
      disposed = true;
      if (raf) window.cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      if (heroRig) {
        heroHolder.remove(heroRig.root);
        heroRig.dispose();
        heroRig = null;
      }
      for (const actor of helperActors.values()) {
        helperRoot.remove(actor.group);
        actor.rig.dispose();
        actor.sparks.forEach((s) => (s.material as T.Material).dispose());
      }
      helperActors.clear();
      for (const p of particles) {
        world.remove(p.mesh);
        (p.mesh.material as T.Material).dispose();
      }
      particles.length = 0;
      disposeObject(world);
      ownedGeos.forEach((g) => g.dispose());
      shadowTex.dispose();
      skyTex.dispose();
      backdropTexLight.dispose();
      backdropTexDark.dispose();
      if (envRT) envRT.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
