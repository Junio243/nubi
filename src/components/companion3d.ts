import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { AccessoryKind, MascotActivity, Species } from "./NubiMascot";

export interface Look3D {
  species: Species;
  color: string;
  eyes: string;
  mouth: string;
  accessory: AccessoryKind;
  activity: MascotActivity;
  animated: boolean;
}

export interface CompanionRig {
  root: T.Group;
  head: T.Group;
  body: T.Group;
  arms: T.Object3D[];
  ears: T.Object3D[];
  lids: T.Object3D[];
  feet: T.Object3D[];
  brows: T.Object3D[];
  mouths: T.Object3D[];
  tail?: T.Object3D;
  extras: T.Object3D[];
  dispose: () => void;
}

// A softly curved screen with a continuous rim. The shallow dome keeps the
// embroidered cheeks on its surface when Nubi tilts or turns its head.
function visorGeometry() {
  const shape = new T.Shape();
  shape.moveTo(-0.2, -0.26);
  shape.bezierCurveTo(-0.4, -0.26, -0.47, -0.18, -0.47, 0);
  shape.bezierCurveTo(-0.47, 0.23, -0.32, 0.27, 0, 0.27);
  shape.bezierCurveTo(0.32, 0.27, 0.47, 0.23, 0.47, 0);
  shape.bezierCurveTo(0.47, -0.18, 0.4, -0.26, 0.2, -0.26);
  shape.closePath();
  const shell = new T.ExtrudeGeometry(shape, {
    depth: 0.11, bevelThickness: 0.055, bevelSize: 0.052, bevelSegments: 6, curveSegments: 16,
  });
  shell.translate(0, 0, -0.055);
  return shell;
}

function charmGeometry() {
  const shape = new T.Shape();
  shape.moveTo(0, -0.86);
  shape.bezierCurveTo(-1.72, 0.28, -0.66, 1.34, 0, 0.58);
  shape.bezierCurveTo(0.66, 1.34, 1.72, 0.28, 0, -0.86);
  return new T.ExtrudeGeometry(shape, {
    depth: 0.25, bevelThickness: 0.19, bevelSize: 0.12, bevelSegments: 5, curveSegments: 14,
  }).center();
}

// Shared, repeatable fibre relief, independent of the display resolution.
function makeFleece() {
  const pixels = new Uint8Array(128 * 128 * 4);
  let seed = 42;
  for (let i = 0; i < pixels.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels.fill(seed >>> 24, i, i + 3);
    pixels[i + 3] = 255;
  }
  const map = new T.DataTexture(pixels, 128, 128);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(3, 1.5);
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
const fibreMap = makeFleece();
const geo = {
  sphere: new T.SphereGeometry(1, 36, 28),
  sphereHi: new T.SphereGeometry(1, 48, 36),
  hemi: new T.SphereGeometry(1, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.62),
  cone: new T.ConeGeometry(1, 1, 18),
  cyl: new T.CylinderGeometry(1, 1, 1, 20),
  torus: new T.TorusGeometry(1, 0.18, 14, 36),
  arc: new T.TorusGeometry(1, 0.16, 10, 28, Math.PI),
  visor: visorGeometry(),
  heart: charmGeometry(),
  box: new RoundedBoxGeometry(1, 1, 1, 4, 0.18),
  capsule: new T.CapsuleGeometry(0.5, 0.8, 8, 16),
};

const palette = {
  ink: "#2a1b33",
  cream: "#fff6ee",
  blush: "#ff8eae",
  gold: "#ffc14d",
  ice: "#8ef0ff",
  white: "#ffffff",
  leaf: "#7dca6a",
  wood: "#c9845a",
};

function mat(color: string, extras: Partial<T.MeshPhysicalMaterialParameters> = {}) {
  return new T.MeshPhysicalMaterial({
    color,
    roughness: 0.82,
    metalness: 0,
    clearcoat: 0.05,
    clearcoatRoughness: 0.48,
    sheen: 0.68,
    sheenColor: new T.Color("#fff4fb"),
    ...extras,
  });
}

function mesh(
  geometry: T.BufferGeometry,
  material: T.Material,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = sx,
  sz = sx,
) {
  const item = new T.Mesh(geometry, material);
  item.position.set(x, y, z);
  item.scale.set(sx, sy, sz);
  item.castShadow = false;
  return item;
}

function tint(color: string, toward: string, amount: number) {
  return "#" + new T.Color(color).lerp(new T.Color(toward), amount).getHexString();
}

function addFace(
  head: T.Group,
  look: Look3D,
  z: number,
  eyeColor: string,
  mouthColor: string,
) {
  const lids: T.Object3D[] = [];
  const cloud = look.species === "cloud";
  const glass = { roughness: 0.14, clearcoat: 0.65, sheen: 0 };
  const light = (color: string) => mat(color, { ...glass, emissive: color, emissiveIntensity: 0.48 });
  const brows: T.Object3D[] = [];
  const mouths: T.Object3D[] = [];
  const sleepy = look.activity === "resting" || look.eyes.startsWith("sleepy");
  const joy =
    look.activity === "done" ||
    look.activity === "birth" ||
    look.eyes.includes("happy") ||
    look.mouth === "joy";
  for (const side of [-1, 1]) {
    const x = side * 0.22;
    const eye = new T.Group();
    eye.position.set(x, 0.095, z);
    head.add(eye);
    const closed = sleepy || (look.eyes.includes("wink") && side === 1);
    if (closed || joy) {
      const lid = mesh(geo.arc, cloud ? light(eyeColor) : mat(eyeColor), 0, 0, 0, 0.084, 0.064, 0.065);
      if (closed) lid.rotation.z = Math.PI;
      eye.add(lid);
    } else {
      if (cloud) {
        const iris = mesh(geo.sphereHi, light("#60dfea"), 0, 0, 0, 0.095, 0.124, 0.037);
        const pupil = mesh(geo.sphereHi, mat("#21204d", glass), 0, 0.022, 0.02, 0.082, 0.095, 0.034);
        eye.add(iris, pupil);
        eye.add(mesh(geo.sphere, light("#b3fffc"), 0, -0.078, 0.034, 0.052, 0.022, 0.008));
      } else {
        eye.add(mesh(geo.sphereHi, mat("#271831", glass), 0, 0, 0, 0.082, 0.115, 0.04));
      }
      if (!cloud) eye.add(mesh(geo.sphere, mat("#814867", glass), 0, -0.055, 0.026, 0.05, 0.032, 0.008));
      eye.add(mesh(geo.sphere, light("#ffffff"), -0.029, 0.058, cloud ? 0.053 : 0.038, 0.032));
      eye.add(mesh(geo.sphere, light("#fff9ed"), 0.033, -0.017, cloud ? 0.052 : 0.038, 0.014));
      if (look.eyes.includes("sparkle") || look.eyes.includes("starry")) {
        eye.add(mesh(geo.sphere, light(palette.gold), 0.034, 0.015, 0.04, 0.018));
      }
      lids.push(eye);
    }
    const brow = mesh(geo.arc, mat(eyeColor), x, 0.25, z, 0.052, 0.02, 0.044);
    brow.visible = !cloud || look.activity === "alert" || look.activity === "thinking";
    brow.rotation.z = side * (look.activity === "alert" ? -0.45 : look.activity === "thinking" ? 0.28 : 0.08);
    head.add(brow);
    brows.push(brow);
    const cheek = mesh(geo.sphere, mat("#ff87a7", { emissive: "#ff5788", emissiveIntensity: 0.22 }), side * 0.343, -0.03, z, 0.085, 0.047, 0.015);
    cheek.rotation.z = side * 0.12;
    head.add(cheek);
    if (cloud) for (const k of [-1, 1]) {
      const stitch = mesh(geo.sphere, light("#ffd6d7"), side * 0.343 + k * 0.021, -0.03, z + 0.015, 0.007, 0.018, 0.004);
      stitch.rotation.z = -0.36;
      head.add(stitch);
    }
  }
  if (look.activity === "thinking" || look.mouth === "wonder") {
    const o = mesh(geo.sphere, mat(mouthColor), 0, -0.08, z + 0.04, 0.05, 0.06, 0.03);
    head.add(o);
    mouths.push(o);
  } else if (joy) {
    const smile = mesh(geo.sphere, mat(cloud ? "#fe779d" : "#6b2744"), 0, -0.072, z + 0.03, 0.09, 0.075, 0.04);
    const tongue = mesh(geo.sphere, mat("#ffbec8"), 0, -0.106, z + 0.06, 0.055, 0.031, 0.02);
    head.add(smile, tongue);
    mouths.push(smile);
  } else if (look.mouth === "pout") {
    const pout = mesh(geo.arc, mat(mouthColor), 0, -0.1, z + 0.03, 0.08, 0.05, 0.04);
    head.add(pout);
    mouths.push(pout);
  } else {
    const smile = mesh(geo.arc, cloud ? light(mouthColor) : mat(mouthColor), 0, -0.025, z + 0.03, 0.064, 0.048, 0.06);
    smile.rotation.z = Math.PI;
    head.add(smile);
    mouths.push(smile);
  }
  return { lids, brows, mouths };
}

function addArms(body: T.Group, color: string, y: number, spread: number) {
  const arms: T.Object3D[] = [];
  for (const side of [-1, 1]) {
    const arm = new T.Group();
    arm.position.set(side * spread, y, 0.12);
    arm.add(mesh(geo.capsule, mat(color), 0, -0.08, 0, 0.16, 0.22, 0.16));
    arm.add(mesh(geo.sphere, mat(tint(color, "#ffffff", 0.2)), 0, -0.22, 0.02, 0.1));
    body.add(arm);
    arms.push(arm);
  }
  return arms;
}

function addAccessory(head: T.Group, look: Look3D, top: number) {
  const worn = look.accessory;
  const accent = look.color;
  if (worn === "antenna" || worn === "antenna-twin") {
    for (const side of worn === "antenna" ? [0] : [-1, 1]) {
      head.add(mesh(geo.cyl, mat(accent), side * 0.18, top + 0.16, 0.04, 0.03, 0.22, 0.03));
      const charm = look.species === "cloud" && worn === "antenna";
      const tip = mesh(charm ? geo.heart : geo.sphere,
        mat(charm ? "#ff749e" : palette.gold, { emissive: charm ? "#ff487a" : palette.gold, emissiveIntensity: 0.24, clearcoat: 0.45 }),
        side * 0.18, top + 0.265, 0.04, charm ? 0.103 : 0.07);
      if (charm) tip.rotation.z = -0.16;
      head.add(tip);
    }
  }
  if (worn === "headphones") {
    const band = mesh(geo.torus, mat(accent), 0, 0.08, -0.02, 0.62, 0.62, 0.28);
    band.rotation.x = 1.2;
    head.add(band);
    for (const side of [-1, 1]) head.add(mesh(geo.sphere, mat(accent), side * 0.58, 0.02, 0.02, 0.14, 0.18, 0.1));
  }
  if (worn === "halo") {
    const halo = mesh(geo.torus, mat(palette.gold, { metalness: 0.45, emissive: palette.gold, emissiveIntensity: 0.25 }), 0, top + 0.22, 0, 0.34, 0.34, 0.34);
    halo.rotation.x = 1.25;
    head.add(halo);
  }
  if (worn === "glasses") {
    for (const side of [-1, 1]) {
      const lens = mesh(geo.torus, mat(accent), side * 0.22, 0.09, 0.62, 0.16, 0.16, 0.16);
      head.add(lens);
    }
    head.add(mesh(geo.box, mat(accent), 0, 0.1, 0.62, 0.1, 0.03, 0.03));
  }
  if (worn === "bow") {
    for (const side of [-1, 1]) head.add(mesh(geo.sphere, mat(accent), side * 0.12, -0.42, 0.42, 0.12, 0.1, 0.06));
    head.add(mesh(geo.sphere, mat(palette.gold), 0, -0.42, 0.48, 0.05));
  }
  if (worn === "scarf") {
    const wrap = mesh(geo.torus, mat(accent), 0, -0.38, 0.08, 0.48, 0.42, 0.42);
    wrap.rotation.x = 1.35;
    head.add(wrap);
    head.add(mesh(geo.box, mat(accent), 0.22, -0.58, 0.28, 0.12, 0.28, 0.05));
  }
  if (worn === "flower") {
    for (let i = 0; i < 5; i++) {
      head.add(mesh(geo.sphere, mat(palette.blush), -0.38 + Math.cos(i * 1.25) * 0.1, top - 0.08 + Math.sin(i * 1.25) * 0.1, 0.28, 0.07));
    }
    head.add(mesh(geo.sphere, mat(palette.gold), -0.38, top - 0.08, 0.34, 0.05));
  }
  if (worn === "crown") {
    head.add(mesh(geo.box, mat(palette.gold, { metalness: 0.4 }), 0, top + 0.02, 0.12, 0.42, 0.08, 0.22));
    for (const side of [-1, 0, 1]) head.add(mesh(geo.cone, mat(palette.gold), side * 0.16, top + 0.14, 0.12, 0.07, 0.14, 0.07));
  }
  if (worn === "beret" || worn === "chef-hat" || worn === "wizard-hat") {
    const cloth = worn === "chef-hat" ? palette.cream : accent;
    head.add(mesh(geo.sphere, mat(cloth), 0.04, top + 0.02, 0.02, 0.42, 0.16, 0.36));
    if (worn === "wizard-hat") head.add(mesh(geo.cone, mat(cloth), 0, top + 0.28, 0.02, 0.22, 0.42, 0.22));
    if (worn === "chef-hat") for (const side of [-1, 0, 1]) head.add(mesh(geo.sphere, mat(cloth), side * 0.16, top + 0.16, 0.02, 0.16));
  }
  if (worn === "leaf") head.add(mesh(geo.sphere, mat(palette.leaf), 0.16, top + 0.08, 0.08, 0.22, 0.08, 0.1));
  if (worn === "star-clip") head.add(mesh(geo.sphere, mat(palette.gold), -0.36, top - 0.06, 0.28, 0.1));
  if (worn === "shield") {
    head.add(mesh(geo.box, mat(accent), 0, top - 0.12, 0.42, 0.18, 0.2, 0.05));
    head.add(mesh(geo.sphere, mat(palette.cream), 0, top - 0.12, 0.46, 0.06));
  }
}

export function sculptCompanion(look: Look3D): CompanionRig {
  const root = new T.Group();
  const body = new T.Group();
  const head = new T.Group();
  root.add(body);
  body.add(head);
  const extras: T.Object3D[] = [];
  const feet: T.Object3D[] = [];
  const ears: T.Object3D[] = [];
  const coat = look.species === "cloud" ? palette.cream : tint(look.color, "#fff8fa", 0.28);
  const soft = tint(look.color, "#ffffff", 0.18);
  const deep = tint(look.color, "#3a2048", 0.18);
  let tail: T.Object3D | undefined;
  let faceZ = 0.58;
  let top = 0.62;

  if (look.species === "cloud") {
    const fleece = mat("#fff8f4", { bumpMap: fibreMap, bumpScale: 0.095, sheen: 0.97, roughness: 0.96, clearcoat: 0 });
    body.add(mesh(geo.sphereHi, mat(soft, { bumpMap: fibreMap, bumpScale: 0.12 }), 0, -0.33, 0, 0.436, 0.345, 0.36));
    body.add(mesh(geo.heart, mat("#ffd158", { clearcoat: 0.33 }), 0, -0.44, 0.352, 0.077));
    head.add(mesh(geo.sphereHi, fleece, 0, 0.11, 0, 0.69, 0.51, 0.485));
    head.add(mesh(geo.sphereHi, fleece, -0.026, 0.388, 0, 0.379, 0.34, 0.412));
    for (const side of [-1, 1]) {
      head.add(mesh(geo.sphere, fleece, side * 0.547, 0.002, 0.04, 0.335, 0.308, 0.37));
      head.add(mesh(geo.sphere, fleece, side * 0.416, 0.292, 0.014, 0.294, 0.286, 0.36));
      head.add(mesh(geo.sphere, fleece, side * 0.263, -0.115, 0.095, 0.34, 0.28, 0.34));
      const foot = mesh(geo.sphere, fleece, side * 0.229, -0.565, 0.15, 0.174, 0.155, 0.205);
      foot.rotation.z = side * 0.21;
      const bean = mat("#ffa0b6");
      foot.add(mesh(geo.sphere, bean, 0, -0.23, 0.93, 0.39, 0.285, 0.083));
      for (const toe of [-1, 0, 1]) {
        foot.add(mesh(geo.sphere, bean, toe * 0.305, toe ? 0.22 : 0.32, 0.939, 0.119, 0.135, 0.061));
      }
      feet.push(foot);
      body.add(foot);
    }
    head.add(mesh(geo.visor, mat(soft), 0, 0.083, 0.385, 1.074, 1.112, 1.06));
    head.add(mesh(geo.visor, mat("#231c40", { roughness: 0.28, sheen: 0, clearcoat: 0.18 }), 0, 0.083, 0.411));
    faceZ = 0.534;
    top = 0.68;
  } else if (look.species === "star") {
    const star = mesh(geo.sphereHi, mat(coat), 0, 0.08, 0, 0.62, 0.62, 0.5);
    head.add(star);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
      head.add(mesh(geo.cone, mat(coat), Math.cos(a) * 0.42, 0.08 + Math.sin(a) * 0.42, 0, 0.2, 0.38, 0.16));
    }
    const ring = mesh(geo.torus, mat(palette.gold, { metalness: 0.35 }), 0, -0.28, 0.02, 0.55, 0.55, 0.55);
    ring.rotation.x = 1.2;
    body.add(ring);
    faceZ = 0.48;
    top = 0.7;
  } else if (look.species === "ghost") {
    head.add(mesh(geo.sphereHi, mat(coat, { transparent: true, opacity: 0.92 }), 0, 0.16, 0, 0.62, 0.7, 0.52));
    for (let i = -2; i <= 2; i++) {
      body.add(mesh(geo.sphere, mat(coat), i * 0.2, -0.42, 0.04, 0.18, 0.22, 0.2));
    }
    faceZ = 0.5;
    top = 0.78;
  } else if (look.species === "jelly") {
    head.add(mesh(geo.hemi, mat(coat, { transmission: 0.18, transparent: true, opacity: 0.88, roughness: 0.12 }), 0, 0.18, 0, 0.7, 0.62, 0.62));
    for (let i = -2; i <= 2; i++) {
      const tentacle = mesh(geo.capsule, mat(soft, { transparent: true, opacity: 0.8 }), i * 0.16, -0.42, 0, 0.1, 0.42 - Math.abs(i) * 0.04, 0.1);
      tentacle.rotation.z = i * 0.12;
      body.add(tentacle);
      extras.push(tentacle);
    }
    faceZ = 0.5;
    top = 0.62;
  } else if (look.species === "sprout") {
    body.add(mesh(geo.sphereHi, mat(coat), 0, -0.16, 0, 0.58, 0.5, 0.5));
    head.add(mesh(geo.sphereHi, mat(coat), 0, 0.16, 0, 0.6, 0.55, 0.52));
    head.add(mesh(geo.cyl, mat(palette.leaf), 0, 0.72, 0, 0.04, 0.22, 0.04));
    for (const side of [-1, 1]) {
      const leaf = mesh(geo.sphere, mat(palette.leaf), side * 0.2, 0.86, 0, 0.24, 0.1, 0.12);
      leaf.rotation.z = side * 0.5;
      head.add(leaf);
      ears.push(leaf);
    }
    faceZ = 0.5;
    top = 0.7;
  } else if (look.species === "pebble") {
    body.add(mesh(geo.sphereHi, mat(coat), 0, -0.2, 0, 0.55, 0.48, 0.46));
    head.add(mesh(geo.sphereHi, mat(coat), 0, 0.16, 0, 0.64, 0.58, 0.54));
    for (const side of [-1, 1]) {
      head.add(mesh(geo.sphere, mat(palette.cream), side * 0.22, 0.12, 0.4, 0.24, 0.24, 0.12));
      const tuft = mesh(geo.cone, mat(deep), side * 0.28, 0.68, -0.02, 0.12, 0.28, 0.1);
      tuft.rotation.z = side * 0.35;
      head.add(tuft);
      ears.push(tuft);
    }
    head.add(mesh(geo.cone, mat(palette.gold), 0, -0.02, 0.58, 0.08, 0.14, 0.08));
    faceZ = 0.52;
    top = 0.7;
  } else {
    // cat, bunny, bear, fox — distinct pet silhouettes
    body.add(mesh(geo.sphereHi, mat(coat), 0, -0.28, 0, 0.5, 0.42, 0.42));
    body.add(mesh(geo.sphere, mat(palette.cream), 0, -0.32, 0.28, 0.32, 0.26, 0.16));
    head.add(mesh(geo.sphereHi, mat(coat), 0, 0.16, 0, 0.62, 0.56, 0.54));
    if (look.species === "bunny") {
      for (const side of [-1, 1]) {
        const ear = new T.Group();
        ear.position.set(side * 0.22, 0.62, -0.02);
        ear.add(mesh(geo.capsule, mat(coat), 0, 0.28, 0, 0.16, 0.55, 0.12));
        ear.add(mesh(geo.capsule, mat(palette.blush), 0, 0.28, 0.05, 0.08, 0.4, 0.05));
        ear.rotation.z = side * 0.18;
        head.add(ear);
        ears.push(ear);
      }
      body.add(mesh(geo.sphere, mat(palette.cream), 0, -0.28, -0.38, 0.16));
      top = 1.05;
    } else if (look.species === "bear") {
      for (const side of [-1, 1]) {
        const ear = mesh(geo.sphere, mat(coat), side * 0.42, 0.58, -0.02, 0.2);
        head.add(ear);
        head.add(mesh(geo.sphere, mat(palette.blush), side * 0.42, 0.58, 0.12, 0.1));
        ears.push(ear);
      }
      head.add(mesh(geo.sphere, mat(palette.cream), 0, -0.02, 0.42, 0.28, 0.2, 0.16));
      head.add(mesh(geo.sphere, mat(palette.ink), 0, 0.02, 0.56, 0.07, 0.05, 0.04));
      top = 0.74;
    } else {
      for (const side of [-1, 1]) {
        const ear = new T.Group();
        ear.position.set(side * 0.34, 0.58, -0.02);
        ear.add(mesh(geo.cone, mat(coat), 0, 0.12, 0, 0.2, 0.38, 0.12));
        ear.add(mesh(geo.cone, mat(palette.blush), 0, 0.1, 0.04, 0.1, 0.22, 0.06));
        ear.rotation.z = side * 0.2;
        head.add(ear);
        ears.push(ear);
      }
      if (look.species === "fox") {
        head.add(mesh(geo.sphere, mat(palette.cream), 0, -0.04, 0.4, 0.3, 0.2, 0.18));
        head.add(mesh(geo.sphere, mat(palette.ink), 0, -0.02, 0.56, 0.06));
      } else {
        for (const side of [-1, 1]) {
          for (const y of [-0.02, 0.06]) {
            const whisker = mesh(geo.cyl, mat(deep), side * 0.42, y, 0.4, 0.012, 0.22, 0.012);
            whisker.rotation.z = side * 1.2;
            head.add(whisker);
          }
        }
      }
      const tailGroup = new T.Group();
      tailGroup.position.set(0.08, -0.28, -0.38);
      const segs = look.species === "fox" ? 7 : 5;
      for (let i = 0; i < segs; i++) {
        tailGroup.add(
          mesh(
            geo.sphere,
            mat(i > segs - 3 ? palette.cream : coat),
            0.02 * i,
            0.04 * i,
            -0.12 * i,
            0.14 - i * 0.01,
          ),
        );
      }
      body.add(tailGroup);
      tail = tailGroup;
      top = 0.78;
    }
    faceZ = 0.52;
  }

  const face = addFace(head, look, faceZ, look.species === "cloud" ? palette.ice : palette.ink, look.species === "cloud" ? "#d9c8ff" : palette.ink);
  const cloud = look.species === "cloud";
  const arms = addArms(body, coat, cloud ? -0.16 : -0.08, cloud ? 0.43 : look.species === "star" ? 0.58 : 0.5);
  if (cloud) {
    for (const arm of arms) {
      arm.position.z = 0.35;
      arm.scale.setScalar(1.14);
    }
  }
  // Cute collectible plush feet for every walking species that doesn't already define its own.
  if (feet.length === 0 && !["ghost", "jelly"].includes(look.species)) {
    for (const side of [-1, 1]) {
      const foot = mesh(
        geo.sphere,
        mat(tint(coat, "#ffffff", 0.12), { sheen: 0.8 }),
        side * 0.21,
        -0.565,
        0.14,
        0.165,
        0.125,
        0.19,
      );
      feet.push(foot);
      body.add(foot);
    }
  }
  addAccessory(head, look, top);
  if (look.activity === "working") {
    const laptop = mesh(geo.box, mat("#8d79e0"), 0, -0.42, 0.62, 0.55, 0.08, 0.36);
    laptop.rotation.x = -0.4;
    body.add(laptop);
    extras.push(laptop);
  }
  if (look.activity === "thinking") {
    for (let i = 0; i < 3; i++) extras.push(mesh(geo.sphere, mat(soft), 0.52 + i * 0.1, 0.62 + i * 0.08, 0.1, 0.04 + i * 0.015));
    extras.forEach((item) => body.add(item));
  }
  if (["done", "birth", "collaborating"].includes(look.activity)) {
    for (const side of [-1, 1]) {
      const spark = mesh(geo.heart, mat("#ff89ac", { emissive: "#ff5485", emissiveIntensity: 0.3 }), side * 0.7, 0.55, 0.2, 0.078);
      spark.rotation.z = side * -0.24;
      body.add(spark);
      extras.push(spark);
    }
  }

  return {
    root,
    head,
    body,
    arms,
    feet,
    ears,
    lids: face.lids,
    brows: face.brows,
    mouths: face.mouths,
    tail,
    extras,
    dispose() {
      root.traverse((obj) => {
        if (obj instanceof T.Mesh) {
          const material = obj.material;
          if (Array.isArray(material)) material.forEach((item) => item.dispose());
          else material.dispose();
        }
      });
    },
  };
}

let renderer: T.WebGLRenderer | undefined;
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(28, 1, 0.1, 20);
camera.position.set(0, 0.15, 4.4);
const key = new T.DirectionalLight("#fff3ea", 2.4);
key.position.set(-2.4, 3.6, 3.2);
const rim = new T.DirectionalLight("#d7c4ff", 1.8);
rim.position.set(2.6, 1.4, -2);
scene.add(key, rim, new T.HemisphereLight("#fff8ff", "#e7c8f2", 1.5));
const thumbnails = new Map<string, HTMLCanvasElement>();
const frames = new Set<(time: number) => void>();
let timer: number | undefined;

function screenshotsPaused() {
  return [...document.querySelectorAll("style")].some((style) =>
    (style.textContent ?? "").includes("animation-play-state: paused"),
  );
}
let softwareSlow = false;
function tick() {
  timer = undefined;
  if (document.hidden || !frames.size || softwareSlow) return;
  if (screenshotsPaused()) {
    timer = window.setTimeout(() => {
      timer = undefined;
      wake();
    }, 160);
    return;
  }
  const start = performance.now();
  const time = start / 1000;
  frames.forEach((draw) => draw(time));
  if (performance.now() - start > 90) {
    softwareSlow = true;
    return;
  }
  timer = window.setTimeout(tick, 48);
}
function wake() {
  if (timer === undefined && !document.hidden) timer = window.setTimeout(tick, 48);
}
document.addEventListener("visibilitychange", wake);

export function mountPortrait(canvas: HTMLCanvasElement, look: Look3D) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (renderer && renderer.getContext().isContextLost()) {
    renderer.dispose();
    renderer = undefined;
    thumbnails.clear();
  }
  if (!renderer) {
    const surface = document.createElement("canvas");
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = surface.getContext("webgl2", { alpha: true, antialias: true });
    } catch {
      return;
    }
    if (!gl) return;
    renderer = new T.WebGLRenderer({ canvas: surface, context: gl, alpha: true, antialias: true });
    renderer.setSize(384, 384, false);
  }
  const engine = renderer;
  const cacheKey = JSON.stringify([look, canvas.width]);
  if (!look.animated && thumbnails.has(cacheKey)) {
    ctx.drawImage(thumbnails.get(cacheKey)!, 0, 0);
    canvas.dataset.ready = "true";
    return () => {
      delete canvas.dataset.ready;
    };
  }
  const rig = sculptCompanion(look);
  rig.lids.forEach((lid) => {
    lid.userData.height = lid.scale.y;
  });
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const phase = Math.random() * 6.28;
  let visible = false;
  let turn = 0;
  const activity = look.activity;

  function draw(t: number) {
    const time = t ? t + phase : 0;
    const breath = Math.sin(time * 1.7);
    rig.root.position.y = -0.08 + breath * 0.03;
    rig.body.scale.y = 1 + breath * 0.02;
    if (activity === "working") {
      rig.root.position.x = Math.sin(time * 7) * 0.045;
      rig.root.rotation.z = Math.sin(time * 7) * 0.03;
    } else {
      rig.root.position.x = 0;
      rig.root.rotation.z = 0;
    }
    rig.head.rotation.y = turn + Math.sin(time * 1.05) * 0.08;
    rig.head.rotation.z = Math.sin(time * 1.4) * 0.03;
    if (activity === "thinking") {
      rig.head.rotation.z += 0.16 + Math.sin(time * 2.1) * 0.04;
      rig.head.rotation.x = 0.08;
    }
    if (activity === "listening" || activity === "curious") {
      rig.head.rotation.x = -0.12 + Math.sin(time * 3) * 0.05;
      rig.ears.forEach((ear, i) => {
        ear.rotation.x = -0.12 + Math.sin(time * 3 + i) * 0.08;
      });
    }
    if (activity === "alert") {
      rig.head.rotation.y += Math.sin(time * 8) * 0.08;
      rig.brows.forEach((brow, i) => {
        brow.rotation.z = (i ? 1 : -1) * -0.5;
      });
    }
    if (activity === "working") {
      rig.head.rotation.x = 0.18;
      rig.arms.forEach((arm, i) => {
        arm.rotation.x = -0.7 + Math.sin(time * 10 + i * 2) * 0.18;
      });
    } else if (activity === "collaborating") {
      rig.head.rotation.y += Math.sin(time * 2.4) * 0.22;
      if (rig.arms[1]) rig.arms[1].rotation.z = -0.9 + Math.sin(time * 6) * 0.25;
    } else if (activity === "done" || activity === "birth") {
      rig.root.position.y += Math.abs(Math.sin(time * 5.2)) * 0.12;
      rig.arms.forEach((arm, i) => {
        arm.rotation.z = (i ? 1 : -1) * (activity === "birth" ? -0.73 : 1.85);
        arm.rotation.x = -0.36;
      });
    } else if (activity === "resting") {
      rig.root.position.y -= 0.12;
      rig.body.scale.y *= 0.9;
      rig.head.rotation.z -= 0.12;
    } else {
      rig.arms.forEach((arm, i) => {
        arm.rotation.z = (i ? 1 : -1) * 0.35;
        arm.rotation.x = 0;
      });
    }
    if (rig.tail) {
      rig.tail.rotation.y = Math.sin(time * (activity === "working" ? 6 : 2)) * 0.5;
      rig.tail.rotation.z = Math.cos(time * 1.6) * 0.15;
    }
    rig.extras.forEach((item, i) => {
      if (activity === "thinking") item.position.y += Math.sin(time * 2 + i) * 0.002;
    });
    const blink = Math.max(0, 1 - Math.abs((time % 4.6) - 2.3) / 0.115);
    rig.lids.forEach((lid) => {
      lid.scale.y = 1 - blink * 0.94;
    });
    scene.add(rig.root);
    engine.setViewport(0, 0, 384, 384);
    engine.render(scene, camera);
    scene.remove(rig.root);
    ctx!.clearRect(0, 0, canvas.width, canvas.height);
    ctx!.drawImage(engine.domElement, 0, 0, canvas.width, canvas.height);
    canvas.dataset.ready = "true";
  }

  function sync() {
    frames.delete(draw);
    draw(0);
    if (!visible) return;
    if (!look.animated && canvas.width <= 160) {
      const copy = document.createElement("canvas");
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext("2d")?.drawImage(canvas, 0, 0);
      if (thumbnails.size >= 64) thumbnails.delete(thumbnails.keys().next().value!);
      thumbnails.set(cacheKey, copy);
    }
    if (look.animated && canvas.width >= 108 && !reduce.matches) {
      frames.add(draw);
      wake();
    }
  }

  // Paint immediately so portraits (like SidebarBrand) are never blank on mount.
  draw(0);
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(canvas);
  const button = canvas.closest(".room-friend, .first-run-nubi, .mascot-stage");
  function facePointer(e: Event) {
    if (!button || reduce.matches) return;
    const bounds = button.getBoundingClientRect();
    turn =
      e.type === "pointerleave"
        ? 0
        : (((e as PointerEvent).clientX - bounds.left) / bounds.width - 0.5) * 0.7;
    if (!frames.has(draw) || softwareSlow) draw(0);
  }
  button?.addEventListener("pointermove", facePointer);
  button?.addEventListener("pointerleave", facePointer);
  reduce.addEventListener("change", sync);
  return () => {
    frames.delete(draw);
    observer.disconnect();
    reduce.removeEventListener("change", sync);
    button?.removeEventListener("pointermove", facePointer);
    button?.removeEventListener("pointerleave", facePointer);
    delete canvas.dataset.ready;
    rig.dispose();
  };
}
