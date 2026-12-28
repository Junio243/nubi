import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { sculptCompanion, type CompanionRig, type Look3D } from "./companion3d";
import type { AccessoryKind, MascotActivity, Species } from "./NubiMascot";

export type SanctuaryMood =
  | "idle"
  | "listening"
  | "thinking"
  | "working"
  | "approval"
  | "celebrating"
  | "alert"
  | "sleeping";

export type SanctuaryDomain =
  | "general"
  | "research"
  | "files"
  | "writing"
  | "coding"
  | "routines"
  | "planning"
  | "communication";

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
  variant?: "hero" | "dock" | "strip";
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
  cloud: T.Group;
  sparks: T.Mesh[];
  scale: number;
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

function makeShadowTexture(): T.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 58);
    grad.addColorStop(0, "rgba(74, 52, 92, 0.28)");
    grad.addColorStop(0.55, "rgba(96, 70, 114, 0.11)");
    grad.addColorStop(1, "rgba(96, 70, 114, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new T.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function moodToActivity(mood: SanctuaryMood): MascotActivity {
  switch (mood) {
    case "listening":
      return "listening";
    case "thinking":
      return "thinking";
    case "working":
      return "working";
    case "approval":
      return "curious";
    case "celebrating":
      return "done";
    case "alert":
      return "alert";
    case "sleeping":
      return "resting";
    default:
      return "idle";
  }
}

function disposeObject(obj: T.Object3D, sharedGeos: Set<T.BufferGeometry>) {
  obj.traverse((child) => {
    if (child instanceof T.Mesh) {
      if (!sharedGeos.has(child.geometry)) {
        // Keep shared geometries from companion3d untouched; only dispose sanctuary-created ones when unshared.
      }
      const mat = child.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    }
  });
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

/**
 * Mounts Nubi's interactive 3D Cloud Sanctuary diorama using Three.js WebGL2.
 * Returns null cleanly when WebGL2 is unavailable so the host can display its SVG mascot.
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
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = T.SRGBColorSpace;

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(34, 1, 0.1, 40);
  camera.position.set(0, 0.36, 5.45);
  camera.lookAt(0, -0.02, 0);

  let envRT: T.WebGLRenderTarget | null = null;
  try {
    const pmrem = new T.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.28;
    roomEnv.dispose();
    pmrem.dispose();
  } catch {
    // Graceful fallback without PMREM reflections
  }

  // Lighting rig (theme-reactive)
  const hemi = new T.HemisphereLight("#fffaf6", "#e8d5e8", 1.3);
  const key = new T.DirectionalLight("#fff2df", 2.0);
  key.position.set(-2.8, 3.8, 3.4);
  const fill = new T.DirectionalLight("#ffdce8", 0.95);
  fill.position.set(2.4, 0.4, 2.2);
  const rim = new T.DirectionalLight("#c7ddff", 1.35);
  rim.position.set(2.6, 2.2, -2.6);
  const moonGlow = new T.PointLight("#ffdfa6", 0, 8, 1.8);
  moonGlow.position.set(1.55, 0.95, -0.75);
  scene.add(hemi, key, fill, rim, moonGlow);

  // Shared sanctuary geometries
  const sphereGeo = new T.SphereGeometry(1, 32, 24);
  const discGeo = new T.PlaneGeometry(1.55, 1.15);
  const torusGeo = new T.TorusGeometry(1, 0.08, 14, 48);
  const haloGeo = new T.TorusGeometry(1, 0.032, 16, 64);
  const cylGeo = new T.CylinderGeometry(1, 1, 1, 16);
  const boxGeo = new RoundedBoxGeometry(1, 1, 1, 4, 0.14);
  const coneGeo = new T.ConeGeometry(1, 1, 20);
  const heartGeo = makeHeartGeometry();
  const starGeo = makeStarGeometry();
  const crescentGeo = makeCrescentGeometry();
  const shadowTex = makeShadowTexture();
  const ownedGeos = new Set<T.BufferGeometry>([
    sphereGeo,
    discGeo,
    torusGeo,
    haloGeo,
    cylGeo,
    boxGeo,
    coneGeo,
    heartGeo,
    starGeo,
    crescentGeo,
  ]);

  // Diorama root that tilts gently with drag & cursor
  const world = new T.Group();
  scene.add(world);

  // Sculpted Floating Cloud Island (7 smooth puffy lobes)
  const cloudMat = new T.MeshPhysicalMaterial({
    color: "#fffdf9",
    roughness: 0.85,
    metalness: 0,
    sheen: 0.9,
    sheenColor: new T.Color("#fff5f9"),
    clearcoat: 0.05,
    clearcoatRoughness: 0.65,
  });
  const island = new T.Group();
  island.position.set(0, -0.84, 0);
  const islandLobes: Array<[number, number, number, number, number, number]> = [
    [0, 0.04, 0, 1.08, 0.4, 0.78],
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
  world.add(island);

  // Soft contact shadow directly underneath Nubi
  const shadowMat = new T.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
  });
  const contactShadow = new T.Mesh(discGeo, shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, -0.45, 0.08);
  world.add(contactShadow);

  // Subtle decorative cloud halo ring & ceramic sparkles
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
  haloRing.scale.set(1.48, 1.48, 0.6);
  world.add(haloRing);

  const sparkleColors = ["#ffe18a", "#ffb7cb", "#b8e6ff", "#c8f4e2", "#ffe8bf", "#dccfff"];
  const sparkles: Array<{ mesh: T.Mesh; angle: number; radius: number; y: number; speed: number }> = [];
  for (let i = 0; i < 6; i++) {
    const col = sparkleColors[i % sparkleColors.length];
    const sm = new T.MeshPhysicalMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: 0.35,
      roughness: 0.25,
      clearcoat: 0.5,
    });
    const sp = new T.Mesh(i % 2 === 0 ? starGeo : sphereGeo, sm);
    const s = i % 2 === 0 ? 0.068 : 0.048;
    sp.scale.setScalar(s);
    const angle = (i / 6) * Math.PI * 2 + 0.3;
    const radius = 1.38 + (i % 2) * 0.26;
    const y = -0.15 + (i % 3) * 0.36;
    sp.position.set(Math.cos(angle) * radius, y, Math.sin(angle) * 0.75 - 0.15);
    world.add(sp);
    sparkles.push({ mesh: sp, angle, radius, y, speed: 0.32 + (i % 3) * 0.09 });
  }

  // Soft distant floating puffs for layered depth
  const backCloudMat = new T.MeshPhysicalMaterial({
    color: "#fff8f6",
    roughness: 0.92,
    transparent: true,
    opacity: 0.65,
    sheen: 0.7,
  });
  const bgCloudLeft = buildMiniCloud(sphereGeo, backCloudMat, 0.65);
  bgCloudLeft.position.set(-1.95, 0.62, -1.25);
  const bgCloudRight = buildMiniCloud(sphereGeo, backCloudMat, 0.52);
  bgCloudRight.position.set(1.88, -0.12, -1.35);
  world.add(bgCloudLeft, bgCloudRight);

  // Dark-mode sculpted glowing 3D crescent moon & fireflies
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
  world.add(moon);

  const fireflyGroup = new T.Group();
  const fireflyMat = new T.MeshBasicMaterial({ color: "#ffe7a3", transparent: true, opacity: 0.85 });
  const fireflies: Array<{ mesh: T.Mesh; x: number; y: number; z: number; phase: number }> = [];
  for (let i = 0; i < 6; i++) {
    const f = new T.Mesh(sphereGeo, fireflyMat);
    f.scale.setScalar(0.026 + (i % 2) * 0.012);
    const fx = Math.cos(i * 1.1) * 1.65;
    const fy = -0.15 + (i % 3) * 0.48;
    const fz = Math.sin(i * 1.3) * 0.75 - 0.15;
    f.position.set(fx, fy, fz);
    fireflyGroup.add(f);
    fireflies.push({ mesh: f, x: fx, y: fy, z: fz, phase: i * 1.4 });
  }
  fireflyGroup.visible = false;
  world.add(fireflyGroup);

  // Hero Nubi plush (full fleece fibres via detailed=true)
  const heroHolder = new T.Group();
  heroHolder.position.set(0, 0.04, 0.06);
  heroHolder.scale.setScalar(0.88);
  world.add(heroHolder);

  let heroRig: CompanionRig | null = null;
  let heroKey = "";
  const mountHero = (accentColor: string, activity: MascotActivity) => {
    const nextKey = `${accentColor}|${activity}`;
    if (nextKey === heroKey && heroRig) return;
    heroKey = nextKey;
    if (heroRig) {
      heroHolder.remove(heroRig.root);
      heroRig.dispose();
    }
    const look: Look3D = {
      species: "cloud",
      color: accentColor,
      eyes: activity === "resting" ? "sleepy" : activity === "done" ? "happy" : "round",
      mouth: activity === "curious" ? "wonder" : activity === "done" ? "joy" : "smile",
      accessory: "antenna",
      activity,
      animated: true,
    };
    heroRig = sculptCompanion(look, true);
    heroRig.lids.forEach((lid) => {
      lid.userData.baseY = lid.scale.y || 1;
    });
    heroHolder.add(heroRig.root);
  };

  // --- Live Domain 3D Props ---
  const propsGroup = new T.Group();
  world.add(propsGroup);

  const goldMat = new T.MeshPhysicalMaterial({
    color: "#ffd670",
    metalness: 0.35,
    roughness: 0.25,
    emissive: "#ffb347",
    emissiveIntensity: 0.22,
  });
  const glassMat = new T.MeshPhysicalMaterial({
    color: "#dff6ff",
    roughness: 0.1,
    metalness: 0.05,
    transparent: true,
    opacity: 0.62,
    clearcoat: 0.85,
  });
  const creamPaperMat = new T.MeshPhysicalMaterial({ color: "#fffaf2", roughness: 0.72, sheen: 0.4 });
  const coralMat = new T.MeshPhysicalMaterial({ color: "#f59376", roughness: 0.4, clearcoat: 0.35 });
  const mintMat = new T.MeshPhysicalMaterial({ color: "#68d3b2", roughness: 0.38, clearcoat: 0.3 });
  const roseSealMat = new T.MeshPhysicalMaterial({
    color: "#f26b9a",
    emissive: "#ec5386",
    emissiveIntensity: 0.25,
    roughness: 0.3,
    clearcoat: 0.5,
  });

  // 1. Research prop: magnifying glass + mini pastel globe
  const propResearch = new T.Group();
  const magRing = new T.Mesh(torusGeo, goldMat);
  magRing.scale.setScalar(0.18);
  const magLens = new T.Mesh(sphereGeo, glassMat);
  magLens.scale.set(0.16, 0.16, 0.04);
  const magHandle = new T.Mesh(cylGeo, coralMat);
  magHandle.scale.set(0.032, 0.24, 0.032);
  magHandle.position.set(0.16, -0.18, 0);
  magHandle.rotation.z = 0.75;
  const miniGlobe = new T.Mesh(sphereGeo, new T.MeshPhysicalMaterial({ color: "#93d9ff", roughness: 0.35, clearcoat: 0.4 }));
  miniGlobe.scale.setScalar(0.14);
  miniGlobe.position.set(-0.32, 0.16, -0.08);
  const globeRing = new T.Mesh(torusGeo, goldMat);
  globeRing.scale.setScalar(0.2);
  globeRing.rotation.x = 1.2;
  globeRing.position.copy(miniGlobe.position);
  propResearch.add(magRing, magLens, magHandle, miniGlobe, globeRing);
  propResearch.position.set(1.06, 0.26, 0.35);
  propResearch.scale.setScalar(0.001);
  propsGroup.add(propResearch);

  // 2. Files / Writing prop: floating folded cream page + pastel pen
  const propFiles = new T.Group();
  const page = new T.Mesh(boxGeo, creamPaperMat);
  page.scale.set(0.32, 0.4, 0.035);
  page.rotation.z = -0.12;
  for (let i = 0; i < 3; i++) {
    const line = new T.Mesh(boxGeo, i === 0 ? coralMat : mintMat);
    line.scale.set(i === 2 ? 0.14 : 0.2, 0.025, 0.015);
    line.position.set(0, 0.09 - i * 0.075, 0.02);
    page.add(line);
  }
  const pen = new T.Mesh(cylGeo, coralMat);
  pen.scale.set(0.025, 0.34, 0.025);
  pen.position.set(0.18, 0.04, 0.09);
  pen.rotation.z = -0.5;
  const nib = new T.Mesh(coneGeo, goldMat);
  nib.scale.set(0.026, 0.07, 0.026);
  nib.position.set(0.1, -0.11, 0.09);
  nib.rotation.z = 2.64;
  propFiles.add(page, pen, nib);
  propFiles.position.set(1.08, 0.22, 0.32);
  propFiles.scale.setScalar(0.001);
  propsGroup.add(propFiles);

  // 3. Coding prop: floating crystal cube + mini pastel laptop
  const propCoding = new T.Group();
  const crystal = new T.Mesh(boxGeo, glassMat);
  crystal.scale.setScalar(0.24);
  const coreCube = new T.Mesh(boxGeo, new T.MeshStandardMaterial({ color: "#7cc4ff", emissive: "#5caeff", emissiveIntensity: 0.45, roughness: 0.2 }));
  coreCube.scale.setScalar(0.11);
  const laptopBase = new T.Mesh(boxGeo, new T.MeshPhysicalMaterial({ color: "#f3eefc", roughness: 0.35 }));
  laptopBase.scale.set(0.32, 0.028, 0.22);
  laptopBase.position.set(-0.22, -0.22, 0.14);
  const laptopLid = new T.Mesh(boxGeo, new T.MeshPhysicalMaterial({ color: "#c9befa", roughness: 0.35 }));
  laptopLid.scale.set(0.32, 0.22, 0.02);
  laptopLid.position.set(-0.22, -0.12, 0.04);
  laptopLid.rotation.x = -0.22;
  propCoding.add(crystal, coreCube, laptopBase, laptopLid);
  propCoding.position.set(1.04, 0.26, 0.3);
  propCoding.scale.setScalar(0.001);
  propsGroup.add(propCoding);

  // 4. Routines / Planning prop: golden chime bell + orbiting star ring
  const propRoutines = new T.Group();
  const bell = new T.Mesh(coneGeo, goldMat);
  bell.scale.set(0.16, 0.22, 0.16);
  const clapper = new T.Mesh(sphereGeo, coralMat);
  clapper.scale.setScalar(0.048);
  clapper.position.y = -0.12;
  const bellRing = new T.Mesh(torusGeo, mintMat);
  bellRing.scale.setScalar(0.26);
  bellRing.rotation.x = 1.15;
  propRoutines.add(bell, clapper, bellRing);
  propRoutines.position.set(1.06, 0.32, 0.3);
  propRoutines.scale.setScalar(0.001);
  propsGroup.add(propRoutines);

  // 5. Approval prop: floating golden envelope with rosy heart seal
  const propApproval = new T.Group();
  const envBody = new T.Mesh(boxGeo, new T.MeshPhysicalMaterial({ color: "#fff1c7", roughness: 0.45, sheen: 0.5 }));
  envBody.scale.set(0.42, 0.28, 0.05);
  const envFlap = new T.Mesh(boxGeo, goldMat);
  envFlap.scale.set(0.4, 0.06, 0.056);
  envFlap.position.set(0, 0.1, 0.01);
  const seal = new T.Mesh(heartGeo, roseSealMat);
  seal.scale.setScalar(0.072);
  seal.position.set(0, -0.01, 0.046);
  propApproval.add(envBody, envFlap, seal);
  propApproval.position.set(-0.84, 0.38, 0.58);
  propApproval.scale.setScalar(0.001);
  propsGroup.add(propApproval);

  const propEntries: Array<{ group: T.Group; matches: (d: SanctuaryDomain, m: SanctuaryMood) => boolean; current: number }> = [
    { group: propResearch, matches: (d) => d === "research", current: 0 },
    { group: propFiles, matches: (d) => d === "files" || d === "writing" || d === "communication", current: 0 },
    { group: propCoding, matches: (d) => d === "coding", current: 0 },
    { group: propRoutines, matches: (d) => d === "routines" || d === "planning", current: 0 },
    { group: propApproval, matches: (_d, m) => m === "approval", current: 0 },
  ];

  // Dynamic orbiting mini-helpers ("Nubinhos")
  const helperRoot = new T.Group();
  world.add(helperRoot);
  const helperActors = new Map<string, HelperActor>();

  const syncHelpers = (state: SanctuaryState) => {
    const show = state.mood === "thinking" || state.mood === "working";
    const desired = show
      ? state.helpers.filter((h) => h.species !== "cloud").slice(0, 2)
      : [];
    const desiredIds = new Set(desired.map((h) => h.id));

    for (const [id, actor] of helperActors) {
      if (!desiredIds.has(id)) {
        // Keep shrinking out unless completely vanished
        if (actor.scale <= 0.02) {
          helperRoot.remove(actor.group);
          actor.rig.dispose();
          actor.sparks.forEach((s) => (s.material as T.Material).dispose());
          helperActors.delete(id);
        }
      }
    }

    desired.forEach((h, index) => {
      if (helperActors.has(h.id)) return;
      const group = new T.Group();
      const rig = sculptCompanion(
        {
          species: h.species,
          color: h.accentColor,
          eyes: "sparkle",
          mouth: "smile",
          accessory: h.accessory,
          activity: "collaborating",
          animated: true,
        },
        false,
      );
      rig.root.scale.setScalar(0.44);
      rig.root.position.y = 0.24;
      const miniCloud = buildMiniCloud(sphereGeo, cloudMat, 0.56);
      miniCloud.position.y = -0.14;
      const sparks: T.Mesh[] = [];
      for (let i = 0; i < 3; i++) {
        const beadMat = new T.MeshBasicMaterial({ color: i % 2 === 0 ? "#ffe18a" : h.accentColor });
        const bead = new T.Mesh(sphereGeo, beadMat);
        bead.scale.setScalar(0.036);
        group.add(bead);
        sparks.push(bead);
      }
      group.add(miniCloud, rig.root);
      const side: -1 | 1 = index === 0 ? -1 : 1;
      group.position.set(side * 1.48, 0.16, 0.22);
      group.scale.setScalar(0.001);
      helperRoot.add(group);
      helperActors.set(h.id, { id: h.id, group, rig, side, cloud: miniCloud, sparks, scale: 0.001 });
    });
  };

  // Particle bursts (3D hearts & golden stars)
  const particles: BurstParticle[] = [];
  const spawnBurst = (count = 8, heartsRatio = 0.55) => {
    for (let i = 0; i < count; i++) {
      const isHeart = Math.random() < heartsRatio;
      const col = isHeart
        ? ["#ff7fa8", "#ff9ec0", "#f45c90"][i % 3]
        : ["#ffd66e", "#ffe8a3", "#b8e4ff"][i % 3];
      const m = new T.MeshPhysicalMaterial({
        color: col,
        emissive: col,
        emissiveIntensity: 0.35,
        roughness: 0.24,
        clearcoat: 0.55,
      });
      const mesh = new T.Mesh(isHeart ? heartGeo : starGeo, m);
      const baseScale = isHeart ? 0.068 + Math.random() * 0.03 : 0.058 + Math.random() * 0.025;
      mesh.scale.setScalar(baseScale);
      const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const speed = 0.75 + Math.random() * 0.85;
      mesh.position.set(Math.cos(angle) * 0.35, 0.52 + Math.random() * 0.18, 0.22 + (Math.random() - 0.5) * 0.2);
      world.add(mesh);
      particles.push({
        mesh,
        vx: Math.cos(angle) * speed * 0.75,
        vy: 1.55 + Math.random() * 0.9,
        vz: Math.sin(angle) * speed * 0.35,
        vrx: (Math.random() - 0.5) * 4,
        vrz: (Math.random() - 0.5) * 5,
        life: 0,
        maxLife: 1.05 + Math.random() * 0.45,
        baseScale,
      });
    }
  };

  // Current state & animation springs
  let state: SanctuaryState = {
    mood: "idle",
    domain: "general",
    accentColor: "#8B76F6",
    dark: false,
    helpers: [],
    variant: "hero",
  };
  let paused = false;
  let visible = true;
  let disposed = false;
  let petTimer = 0;
  let prevMood: SanctuaryMood = "idle";
  let pointerX = 0;
  let pointerY = 0;
  let dragSpinY = 0;
  let targetSpinY = 0;
  let dragStart: { x: number; y: number; moved: boolean } | null = null;
  let appliedDark: boolean | null = null;

  const applyTheme = (dark: boolean, accent: string) => {
    haloMat.color.set(accent);
    haloMat.emissive.set(accent);
    if (appliedDark === dark) return;
    appliedDark = dark;
    if (dark) {
      hemi.color.set("#b9b3e8");
      hemi.groundColor.set("#443548");
      hemi.intensity = 0.92;
      key.color.set("#ffdca8");
      key.intensity = 1.95;
      fill.color.set("#7a78b8");
      fill.intensity = 0.85;
      rim.color.set("#b5c7ff");
      rim.intensity = 1.15;
      cloudMat.color.set("#ddd6ee");
      cloudMat.sheenColor.set("#f2ecff");
      backCloudMat.color.set("#5c5280");
      backCloudMat.opacity = 0.45;
      moon.visible = true;
      fireflyGroup.visible = true;
      moonGlow.intensity = 1.35;
      renderer.toneMappingExposure = 0.98;
    } else {
      hemi.color.set("#fffaf6");
      hemi.groundColor.set("#e8d5e8");
      hemi.intensity = 1.3;
      key.color.set("#fff2df");
      key.intensity = 2.0;
      fill.color.set("#ffdce8");
      fill.intensity = 0.95;
      rim.color.set("#c7ddff");
      rim.intensity = 1.35;
      cloudMat.color.set("#fffdf9");
      cloudMat.sheenColor.set("#fff5f9");
      backCloudMat.color.set("#fff8f6");
      backCloudMat.opacity = 0.65;
      moon.visible = false;
      fireflyGroup.visible = false;
      moonGlow.intensity = 0;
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
    const pullBack = aspect < 1.25 ? (1.25 - aspect) * 2.2 : 0;
    camera.position.z = (state.variant === "dock" ? 5.55 : 5.38) + pullBack;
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
        targetSpinY = T.MathUtils.clamp(dx * 0.012, -0.9, 0.9);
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

    resize();

    // Spring-back diorama spin + gentle breathing float
    dragSpinY = T.MathUtils.lerp(dragSpinY, targetSpinY, Math.min(1, dt * 8));
    world.rotation.y = dragSpinY + (reduced ? 0 : Math.sin(t * 0.55) * 0.06);
    island.position.y = -0.84 + (reduced ? 0 : Math.sin(t * 1.45) * 0.045);

    // Subtle background cloud parallax
    bgCloudLeft.position.y = 0.62 + (reduced ? 0 : Math.sin(t * 0.7) * 0.06);
    bgCloudRight.position.y = -0.12 + (reduced ? 0 : Math.cos(t * 0.85) * 0.05);

    // Halo rotation & subtle sparkle orbit
    haloRing.rotation.z = t * 0.25;
    for (const sp of sparkles) {
      const a = sp.angle + (reduced ? 0 : t * sp.speed);
      sp.mesh.position.x = Math.cos(a) * sp.radius;
      sp.mesh.position.z = Math.sin(a) * 0.75 - 0.12;
      sp.mesh.position.y = sp.y + (reduced ? 0 : Math.sin(t * 1.8 + sp.angle) * 0.09);
      sp.mesh.rotation.y = t * 0.9 + sp.angle;
      sp.mesh.rotation.z = Math.sin(t * 1.2 + sp.angle) * 0.35;
    }

    // Twilight moon & fireflies
    if (moon.visible) {
      moon.position.y = 0.92 + (reduced ? 0 : Math.sin(t * 0.9) * 0.05);
      for (const ff of fireflies) {
        ff.mesh.position.x = ff.x + (reduced ? 0 : Math.sin(t * 1.2 + ff.phase) * 0.14);
        ff.mesh.position.y = ff.y + (reduced ? 0 : Math.cos(t * 1.5 + ff.phase) * 0.12);
      }
    }

    // Pet hop animation (squash & stretch!)
    if (petTimer > 0) {
      petTimer = Math.max(0, petTimer - dt);
    }
    const petProgress = petTimer > 0 ? 1 - petTimer / 0.85 : 0;
    const petHop = petTimer > 0 ? Math.sin(petProgress * Math.PI) * 0.36 : 0;
    const petSquash = petTimer > 0 ? Math.sin(petProgress * Math.PI * 2) * 0.09 : 0;

    // Hero plush pose & tracking
    if (heroRig) {
      const rig = heroRig;
      const breath = reduced ? 0 : Math.sin(t * 1.7);
      const baseHop =
        state.mood === "celebrating" && !reduced ? Math.abs(Math.sin(t * 5.2)) * 0.16 : 0;
      const sleepDrop = state.mood === "sleeping" ? -0.09 : 0;
      heroHolder.position.y = 0.04 + breath * 0.032 + petHop + baseHop + sleepDrop;
      heroHolder.scale.set(
        0.88 * (1 + petSquash * 0.7),
        0.88 * (1 - petSquash + breath * 0.015),
        0.88 * (1 + petSquash * 0.7),
      );
      contactShadow.scale.setScalar(1 - (petHop + baseHop) * 0.45);
      rig.head.rotation.y = T.MathUtils.lerp(
        rig.head.rotation.y,
        pointerX * 0.34 + (reduced ? 0 : Math.sin(t * 1.05) * 0.06),
        Math.min(1, dt * 8),
      );
      rig.head.rotation.x = T.MathUtils.lerp(
        rig.head.rotation.x,
        pointerY * 0.18 + (state.mood === "listening" ? -0.1 : state.mood === "working" ? 0.14 : 0),
        Math.min(1, dt * 8),
      );
      rig.head.rotation.z =
        (state.mood === "thinking" ? 0.16 : state.mood === "sleeping" ? -0.12 : 0) +
        (reduced ? 0 : Math.sin(t * 1.35) * 0.03);
      rig.ears.forEach((ear, i) => {
        const wiggle = petTimer > 0 ? Math.sin(petProgress * Math.PI * 5 + i * 0.6) * 0.28 : 0;
        ear.rotation.x = (reduced ? 0 : Math.sin(t * 1.8 + i) * 0.05) + wiggle;
      });
      rig.arms.forEach((arm, i) => {
        const s = i ? 1 : -1;
        if (state.mood === "working" && !reduced) {
          arm.rotation.x = -0.65 + Math.sin(t * 10 + i * 2) * 0.16;
          arm.rotation.z = s * -0.18;
        } else if (state.mood === "celebrating" || petTimer > 0) {
          arm.rotation.z = s * 1.15;
          arm.rotation.x = -0.35;
        } else {
          arm.rotation.z = s * -0.22;
          arm.rotation.x = 0;
        }
      });
      if (rig.tail) {
        rig.tail.rotation.y = reduced
          ? 0
          : Math.sin(t * (state.mood === "working" || petTimer > 0 ? 7 : 2.2)) * 0.45;
      }
      const blink = reduced ? 0 : Math.max(0, 1 - Math.abs((t % 4.5) - 2.25) / 0.11);
      rig.lids.forEach((lid) => {
        const baseY = (lid.userData.baseY as number) || 1;
        lid.scale.y = baseY * (1 - blink * 0.94);
      });
    }

    // Domain 3D Props smooth spring in/out
    for (const entry of propEntries) {
      const target = entry.matches(state.domain, state.mood) ? 1 : 0;
      entry.current = T.MathUtils.lerp(entry.current, target, Math.min(1, dt * 7));
      entry.group.visible = entry.current > 0.02;
      if (entry.group.visible) {
        entry.group.scale.setScalar(entry.current);
        entry.group.rotation.y = reduced ? 0.18 : Math.sin(t * 1.2) * 0.25 + 0.18;
        entry.group.position.y =
          (entry.group === propApproval ? 0.42 : 0.26) + (reduced ? 0 : Math.sin(t * 2.1) * 0.06);
      }
    }

    // Orbiting mini-helpers ("Nubinhos")
    const showHelpers = state.mood === "thinking" || state.mood === "working";
    const desiredIds = new Set(
      showHelpers
        ? state.helpers
            .filter((h) => h.species !== "cloud")
            .slice(0, 2)
            .map((h) => h.id)
        : [],
    );
    for (const [id, actor] of helperActors) {
      const target = desiredIds.has(id) ? 1 : 0;
      actor.scale = T.MathUtils.lerp(actor.scale, target, Math.min(1, dt * 6));
      if (target === 0 && actor.scale <= 0.02) {
        helperRoot.remove(actor.group);
        actor.rig.dispose();
        actor.sparks.forEach((s) => (s.material as T.Material).dispose());
        helperActors.delete(id);
        continue;
      }
      actor.group.scale.setScalar(actor.scale);
      actor.group.position.x = actor.side * 1.48;
      actor.group.position.y = 0.14 + (reduced ? 0 : Math.sin(t * 2.1 + actor.side) * 0.09);
      actor.group.rotation.y = -actor.side * 0.35;
      actor.rig.head.rotation.y = reduced ? 0 : Math.sin(t * 2.6) * 0.18;
      actor.rig.arms.forEach((arm, i) => {
        arm.rotation.z = (i ? 1 : -1) * (reduced ? -0.2 : -0.45 + Math.sin(t * 7 + i) * 0.2);
      });
      // Golden coordination sparks arcing toward Nubi
      actor.sparks.forEach((bead, i) => {
        const u = ((t * 0.85 + i * 0.33) % 1 + 1) % 1;
        const startX = 0;
        const endX = -actor.side * 1.48;
        const ctrlX = endX * 0.5;
        const x = (1 - u) * (1 - u) * startX + 2 * (1 - u) * u * ctrlX + u * u * endX;
        const y = 0.18 + Math.sin(u * Math.PI) * 0.52;
        const z = 0.15 + Math.sin(u * Math.PI) * 0.15;
        bead.position.set(x, y, z);
        bead.scale.setScalar(0.035 * Math.sin(u * Math.PI));
      });
    }

    // Burst particles (hearts & stars)
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        world.remove(p.mesh);
        (p.mesh.material as T.Material).dispose();
        particles.splice(i, 1);
        continue;
      }
      p.vy -= 3.2 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.vrx * dt;
      p.mesh.rotation.z += p.vrz * dt;
      const ratio = 1 - p.life / p.maxLife;
      const fadeScale = p.baseScale * Math.min(1, ratio * 1.7);
      p.mesh.scale.setScalar(Math.max(0.001, fadeScale));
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
    spawnBurst(8, 0.58);
    ensureLoop();
  };

  const update = (next: SanctuaryState) => {
    const enteredCelebrate = next.mood === "celebrating" && prevMood !== "celebrating";
    prevMood = next.mood;
    state = next;
    applyTheme(next.dark, next.accentColor);
    mountHero(next.accentColor, moodToActivity(next.mood));
    syncHelpers(next);
    if (enteredCelebrate) spawnBurst(10, 0.35);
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
      disposeObject(world, ownedGeos);
      ownedGeos.forEach((g) => g.dispose());
      shadowTex.dispose();
      if (envRT) envRT.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
