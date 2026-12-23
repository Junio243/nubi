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

const ball = new T.SphereGeometry(1, 28, 20);
const ring = new T.TorusGeometry(1, 0.15, 12, 36);
const box = new RoundedBoxGeometry(2, 2, 2, 5, 0.62);
const starShape = new T.Shape();
for (let i = 0; i < 10; i++) {
  const r = i % 2 ? 0.61 : 1,
    a = (i * Math.PI) / 5;
  if (i === 0) starShape.moveTo(0, 1);
  else starShape.lineTo(Math.sin(a) * r, Math.cos(a) * r);
}
starShape.closePath();
const star = new T.ExtrudeGeometry(starShape, {
  depth: 0.35,
  bevelThickness: 0.23,
  bevelSize: 0.16,
  bevelSegments: 6,
});
star.center();
const ink = "#362039",
  cream = "#fff7ef",
  pink = "#ff91ae",
  gold = "#ffc04c",
  ice = "#91f5ff";

function sculpt({
  species: k,
  color,
  eyes,
  mouth,
  accessory,
  activity,
}: Look3D) {
  const root = new T.Group(),
    head = new T.Group();
  root.add(head);
  const materials = new Map<string, T.MeshPhysicalMaterial>();
  const skin =
    "#" + new T.Color(color).lerp(new T.Color("#fff8fa"), 0.52).getHexString();
  const soft =
    "#" + new T.Color(color).lerp(new T.Color("#fff8fa"), 0.24).getHexString();
  const cloud = k === "cloud",
    pet = ["cat", "bunny", "bear", "fox"].includes(k);
  const coat = cloud ? cream : skin;
  const sides = [-1, 1];
  function part(
    c: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h = w,
    d = w,
    shape: T.BufferGeometry = ball,
    parent: T.Object3D = head,
  ) {
    let mat = materials.get(c);
    if (!mat) {
      mat = new T.MeshPhysicalMaterial({
        color: c,
        roughness: c === ink ? 0.18 : 0.42,
        metalness: c === gold ? 0.35 : 0.04,
        clearcoat: 0.55,
        clearcoatRoughness: 0.28,
        sheen: 0.7,
        sheenColor: new T.Color("#fff4fb"),
        emissive: c === ice ? ice : "#000000",
        emissiveIntensity: 0.38,
      });
      materials.set(c, mat);
    }
    const mesh = new T.Mesh(shape, mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    parent.add(mesh);
    return mesh;
  }
  const arms: T.Mesh[] = [],
    lids: T.Mesh[] = [],
    extras: T.Object3D[] = [];
  function stroke(
    c: string,
    x: number,
    y: number,
    z: number,
    up: number,
    width = 0.12,
  ) {
    const path = new T.QuadraticBezierCurve3(
      new T.Vector3(-width, 0, 0),
      new T.Vector3(0, up, 0),
      new T.Vector3(width, 0, 0),
    );
    const tube = new T.TubeGeometry(path, 10, 0.023, 8, false);
    part(c, x, y, z, 1, 1, 1, tube);
    for (const side of sides) part(c, x + side * width, y, z, 0.023);
  }
  if (cloud) {
    part(cream, 0, 0.03, 0, 0.81, 0.73, 0.64);
    for (const s of sides) {
      part(cream, 0.47 * s, 0.04, 0, 0.46, 0.48, 0.46);
      part(cream, 0.33 * s, 0.31, 0, 0.37, 0.34, 0.42);
      part(cream, 0.34 * s, -0.29, 0.1, 0.41, 0.34, 0.45);
    }
    part("#342948", 0, 0.03, 0.55, 0.65, 0.344, 0.155, box);
    part(cream, 0, 0.52, 0.18, 0.39, 0.27, 0.37);
    for (const s of sides)
      part(cream, s * 0.415, 0.345, 0.161, 0.325, 0.299, 0.32);
  } else if (k === "star") {
    part(skin, 0, 0.01, 0, 0.86, 0.86, 0.95, star);
    part("#ccb4ff", 0, -0.29, 0.03, 0.79, 0.55, 0.76, ring).rotation.x = 1.42;
    part(ice, 0, -0.36, 0.85, 0.098);
  } else if (k === "ghost" || k === "jelly") {
    part(coat, 0, 0.12, 0, 0.79, 0.71, 0.65);
    for (let i = -2; i <= 2; i++) {
      part(
        skin,
        i * 0.29,
        -0.29 + 0.02 * Math.abs(i),
        0.08,
        0.245,
        0.225,
        0.43,
      );
      if (k === "jelly")
        part(
          soft,
          i * 0.295,
          -0.54,
          0,
          0.095,
          0.36 - 0.04 * Math.abs(i),
          0.105,
        ).rotation.z = i * 0.24;
    }
    if (k === "jelly")
      part("#fffaff", -0.33, 0.54, 0.45, 0.12, 0.054, 0.045).rotation.z = 0.6;
  } else {
    part(coat, 0, 0.06, 0, 0.777, 0.666, 0.62);
    part(soft, 0, -0.18, 0.02, 0.52, 0.28, 0.42);
    if (pet) {
      part(soft, 0, -0.46, -0.02, 0.608, 0.44, 0.48, ball, root);
      part(cream, 0, -0.51, 0.33, 0.4, 0.3, 0.17, ball, root);
      const tail = new T.Group();
      tail.position.set(0.08, -0.42, -0.42);
      root.add(tail);
      extras.push(tail);
      for (let i = 0; i < 6; i++)
        part(i > 3 ? cream : coat, 0.04 * i, 0.05 * i, -0.12 * i, 0.16 - i * 0.015, 0.16 - i * 0.012, 0.18, ball, tail);
      for (const s of sides) {
        if (k === "cat" || k === "fox") {
          for (let j = 0; j < 5; j++)
            part(
              j === 4 ? soft : skin,
              s * (0.434 + j * 0.044),
              0.42 + j * 0.09,
              0,
              0.27 - j * 0.045,
              0.22 - j * 0.031,
              0.22 - j * 0.03,
            );
          part(
            "#ffacb6",
            s * 0.55,
            0.556,
            0.183,
            0.097,
            0.205,
            0.064,
          ).rotation.z = -s * 0.42;
        }
        if (k === "bear") {
          part(skin, s * 0.51, 0.548, 0, 0.265);
          part("#e7a6ad", s * 0.515, 0.557, 0.182, 0.139, 0.139, 0.067);
        }
        if (k === "bunny") {
          part(skin, s * 0.776, 0.245, -0.04, 0.246, 0.655, 0.214).rotation.z =
            s * 0.47;
          part(
            "#ffb5cb",
            s * 0.795,
            0.226,
            0.127,
            0.142,
            0.492,
            0.074,
          ).rotation.z = s * 0.47;
        }
        part(skin, s * 0.4, -0.712, 0.334, 0.205, 0.227, 0.178, ball, root);
        part(pink, s * 0.4, -0.767, 0.501, 0.084, 0.062, 0.027, ball, root);
        for (const n of [-1, 0, 1])
          part(
            pink,
            s * 0.4 + n * 0.082,
            -0.66 - Math.abs(n) * 0.033,
            0.51,
            0.032,
            0.036,
            0.018,
            ball,
            root,
          );
      }
      if (k === "fox" || k === "cat") {
        part(soft, 0.65, -0.5, -0.16, 0.235, 0.451, 0.21).rotation.z = -0.65;
        part(cream, 0.867, -0.23, -0.16, 0.168, 0.209, 0.17).rotation.z = -0.65;
      }
    }
    if (k === "sprout") {
      part(cream, 0, 0.04, 0.42, 0.58, 0.364, 0.235);
      part("#7ba758", 0, 0.74, 0, 0.056, 0.2, 0.056);
      for (const s of sides)
        part("#a3d873", s * 0.244, 0.87, 0, 0.3, 0.132, 0.15).rotation.z =
          s * 0.44;
      part("#d8fff6", 0.323, 0.99, 0.092, 0.07);
    }
    if (k === "owl") {
      for (const s of sides) {
        part(soft, s * 0.45, 0.56, 0, 0.32, 0.119, 0.22).rotation.z = s * 0.4;
        part(cream, s * 0.266, 0.105, 0.427, 0.32, 0.32, 0.201);
      }
      part(cream, 0, -0.45, 0.2, 0.46, 0.31, 0.32);
      part(gold, 0, -0.033, 0.674, 0.094, 0.122, 0.089);
    }
  }
  for (const s of sides) {
    if (!pet && !["star", "jelly", "ghost"].includes(k))
      part(
        cloud ? soft : coat,
        s * 0.32,
        -0.636,
        0.058,
        0.179,
        0.166,
        0.19,
        ball,
        root,
      );
    if (k !== "star") {
      const px = cloud ? 0.89 : 0.742;
      part(color, s * px, 0.024, 0.138, 0.135, 0.218, 0.178);
      part(ice, s * (px + 0.051), 0.043, 0.279, 0.06, 0.145, 0.04);
    }
    arms.push(
      part(
        cloud ? soft : coat,
        s * (pet ? 0.434 : 0.656),
        pet ? -0.399 : -0.328,
        0.465,
        0.151,
        0.189,
        0.15,
      ),
    );
    if (k === "fox") part(cream, s * 0.31, -0.108, 0.525, 0.31, 0.165, 0.106);
    if (k === "cat")
      for (const y of [-0.13, -0.06])
        part("#945666", s * 0.568, y, 0.475, 0.085, 0.015, 0.024).rotation.z =
          s * (y + 0.095) * 4;
  }
  const z = cloud
    ? 0.726
    : k === "star"
      ? 0.427
      : k === "sprout"
        ? 0.665
        : 0.615;
  const eye = cloud ? ice : ink;
  for (const s of sides) {
    const x = 0.255 * s;
    if (activity === "resting" || eyes === "sleepy")
      stroke(eye, x, 0.095, z, -0.144, 0.09);
    else if (
      activity === "birth" ||
      activity === "done" ||
      eyes === "happy" ||
      (eyes === "wink" && s === 1)
    )
      stroke(eye, x, 0.046, z, 0.181, 0.09);
    else {
      lids.push(
        part(
          eye,
          x,
          0.09,
          z,
          0.102,
          0.128,
          0.072,
          eyes === "starry" ? star : ball,
        ),
      );
      lids.push(part("#ffffff", x - 0.023, 0.137, z + 0.059, 0.029));
      if (eyes === "sparkle")
        lids.push(part("#fff", x + 0.032, 0.053, z + 0.058, 0.02));
    }
    part(pink, s * 0.407, -0.047, z - 0.019, 0.128, 0.068, 0.052);
    part("#ffd0dc", s * 0.39, -0.09, z - 0.01, 0.07, 0.03, 0.03);
    if (activity === "working")
      part(eye, x, 0.26, z, 0.095, 0.021, 0.029).rotation.z = s * 0.32;
  }
  const lip = cloud ? "#ffedff" : ink;
  if (activity === "thinking" || activity === "resting" || mouth === "wonder")
    part(lip, 0, -0.058, z + 0.065, 0.049, 0.056, 0.034);
  else if (activity === "done" || activity === "birth" || mouth === "joy") {
    part("#612543", 0, -0.06, z + 0.064, 0.106, 0.08, 0.042);
    part(pink, 0, -0.099, z + 0.098, 0.063, 0.037, 0.017);
  } else if (k !== "owl")
    stroke(lip, 0, -0.039, z + 0.064, mouth === "pout" ? 0.115 : -0.113, 0.087);
  if (k !== "star") part(gold, 0, -0.454, 0.598, 0.119, 0.119, 0.105, star);
  if (accessory === "antenna" || accessory === "antenna-twin") {
    for (const s of accessory === "antenna" ? [0] : sides) {
      part(color, s * 0.265, 0.805, 0.18, 0.041, 0.169, 0.041);
      part(color, s * 0.265, 0.965, 0.18, 0.095, 0.095, 0.095, ring);
    }
  }
  if (accessory === "headphones")
    part(color, 0, 0.052, -0.17, 0.773, 0.702, 0.38, ring);
  if (accessory === "halo")
    part(gold, 0, 0.91, 0, 0.434, 0.436, 0.359, ring).rotation.x = 1.34;
  if (accessory === "glasses") {
    for (const s of sides)
      part(color, s * 0.277, 0.087, z + 0.083, 0.236, 0.222, 0.259, ring);
    part(color, 0, 0.107, z + 0.086, 0.056, 0.026, 0.03);
  }
  if (accessory === "bow") {
    for (const s of sides)
      part(color, s * 0.118, -0.404, 0.649, 0.122, 0.11, 0.075);
    part(gold, 0, -0.405, 0.714, 0.059);
  }
  if (accessory === "scarf") {
    part(color, 0, -0.391, 0.14, 0.644, 0.48, 0.626, ring).rotation.x = 1.57;
    part(color, 0.273, -0.57, 0.546, 0.114, 0.215, 0.048, box).rotation.z =
      0.18;
  }
  if (accessory === "shield") {
    part(color, 0, 0.548, 0.436, 0.151, 0.176, 0.065, box);
    part(cream, 0, 0.553, 0.507, 0.076, 0.08, 0.034, star);
  }
  if (accessory === "star-clip")
    part(gold, -0.44, 0.49, 0.46, 0.166, 0.166, 0.148, star);
  if (accessory === "leaf")
    part("#93c55c", 0.137, 0.747, 0.149, 0.26, 0.105, 0.13).rotation.z = 0.56;
  if (accessory === "flower") {
    for (let i = 0; i < 5; i++)
      part(
        pink,
        -0.448 + 0.119 * Math.cos(i * 1.257),
        0.49 + 0.119 * Math.sin(i * 1.257),
        0.49,
        0.094,
      );
    part(gold, -0.448, 0.49, 0.542, 0.089);
  }
  if (accessory === "crown") {
    part(gold, 0, 0.709, 0.24, 0.294, 0.08, 0.198, box);
    for (const s of [-1, 0, 1])
      part(gold, s * 0.218, 0.817, 0.249, 0.081, 0.125, 0.08);
  }
  if (
    accessory === "beret" ||
    accessory === "chef-hat" ||
    accessory === "wizard-hat"
  ) {
    const c = accessory === "chef-hat" ? cream : color;
    part(c, 0, 0.657, 0.081, 0.435, 0.144, 0.373).rotation.z = 0.13;
    if (accessory === "chef-hat")
      for (const s of [-1, 0, 1]) part(c, s * 0.205, 0.8, 0.09, 0.215);
    if (accessory === "wizard-hat")
      part(
        c,
        0,
        0.829,
        0.107,
        0.241,
        0.433,
        0.241,
        new T.ConeGeometry(1, 1, 24),
      );
    if (accessory === "beret") part(gold, 0, 0.808, 0.1, 0.064);
  }
  if (activity === "working") {
    part("#9c86ea", 0, -0.545, 0.793, 0.405, 0.24, 0.048, box).rotation.x =
      -0.23;
    part(cream, 0, -0.542, 0.853, 0.096, 0.096, 0.048, star);
    part("#7360bc", 0, -0.772, 0.698, 0.459, 0.028, 0.16, box);
  }
  if (activity === "thinking")
    for (let i = 0; i < 3; i++)
      part(soft, 0.574 + i * 0.121, 0.723 + i * 0.056, 0.22, 0.04 + i * 0.01);
  if (["done", "birth", "collaborating"].includes(activity))
    for (const s of sides)
      part(gold, s * 0.862, 0.623, 0.351, 0.128, 0.128, 0.07, star);
  return {
    root,
    head,
    arms,
    lids,
    extras,
    dispose() {
      materials.forEach((mat) => mat.dispose());
      root.traverse((obj) => {
        if (
          obj instanceof T.Mesh &&
          ![ball, ring, box, star].includes(obj.geometry)
        )
          obj.geometry.dispose();
      });
    },
  };
}

// One offscreen context for all portraits. Keep the last rendered frame in each canvas.
let renderer: T.WebGLRenderer | undefined;
const scene = new T.Scene();
const camera = new T.OrthographicCamera(-1.145, 1.145, 1.145, -1.145, 0.1, 20);
camera.position.z = 5;
const key = new T.DirectionalLight("#fff4f0", 2.35);
key.position.set(-3, 5, 4);
const rim = new T.DirectionalLight("#dfcbff", 2.7);
rim.position.set(3, 2, -2);
const fill = new T.PointLight("#ffd6ea", 1.4, 12);
fill.position.set(0, -1.2, 2.4);
scene.add(key, rim, fill, new T.HemisphereLight("#fffaff", "#d7b8f0", 1.85));
const thumbnails = new Map<string, HTMLCanvasElement>();
const frames = new Set<(time: number) => void>();
let timer: number | undefined;
function tick() {
  timer = undefined;
  if (document.hidden || !frames.size) return;
  const time = performance.now() / 1000;
  frames.forEach((draw) => draw(time));
  timer = window.requestAnimationFrame(tick);
}
function wake() {
  if (timer === undefined && !document.hidden)
    timer = window.requestAnimationFrame(tick);
}
document.addEventListener("visibilitychange", wake);
export function mountPortrait(canvas: HTMLCanvasElement, look: Look3D) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (!renderer) {
    const surface = document.createElement("canvas");
    const gl = surface.getContext("webgl2", { alpha: true, antialias: true });
    if (!gl) return;
    renderer = new T.WebGLRenderer({
      canvas: surface,
      context: gl,
      alpha: true,
      antialias: true,
    });
    renderer.setSize(320, 320, false);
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
  const model = sculpt(look);
  const { root, head, arms, lids, extras } = model;
  lids.forEach((l) => {
    l.userData.height = l.scale.y;
  });
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const phase = Math.random() * 6.28;
  let visible = false;
  let turn = 0;
  const a = look.activity;
  function draw(t: number) {
    const time = t ? t + phase : 0;
    const breath = Math.sin(time * 1.8);
    root.position.y = -0.047 + breath * 0.034;
    root.scale.y = 1 + breath * 0.022;
    root.rotation.z = 0.012 * Math.sin(time * 1.3);
    head.rotation.y = turn + 0.096 * Math.sin(time * 1.12);
    head.rotation.z = 0.035 * Math.sin(time * 1.57);
    if (a === "thinking") head.rotation.z += 0.165 + 0.045 * Math.sin(time * 2);
    if (a === "listening" || a === "curious") {
      head.rotation.x = -0.09 + 0.08 * Math.sin(time * 3);
      head.rotation.z += turn * 0.35;
    }
    if (a === "alert") head.rotation.y += 0.075 * Math.sin(time * 7);
    if (a === "resting") {
      root.position.y -= 0.146;
      root.scale.y *= 0.86;
      head.rotation.z -= 0.115;
    }
    if (a === "collaborating") head.rotation.y += 0.29 * Math.sin(time * 2.6);
    if (a === "working") head.rotation.x = 0.135;
    extras.forEach((tail, i) => {
      tail.rotation.y = Math.sin(time * (a === "working" ? 7 : 2.2) + i) * 0.45;
      tail.rotation.z = Math.cos(time * 1.7) * 0.12;
    });
    const joy = a === "done" || a === "birth";
    if (joy) root.position.y += 0.123 * Math.abs(Math.sin(time * 5));
    if (a === "listening") root.rotation.y = 0.08 * Math.sin(time * 4);
    arms.forEach((arm, i) => {
      arm.rotation.z = (i ? 1 : -1) * (joy ? -0.88 : a === "collaborating" && i === 1 ? -0.62 + Math.sin(time * 6) * 0.23 : 0.48);
      arm.position.y =
        (joy ? 0.08 : -0.359) +
        (a === "working" ? 0.06 * Math.sin(time * 12 + i * 3) : breath * 0.026);
    });
    const blink = time > 0 && time % 4.85 < 0.115;
    lids.forEach((l) => {
      l.scale.y = blink ? 0.014 : (l.userData.height ?? l.scale.y);
    });
    scene.add(root);
    const edge = Math.min(320, canvas.width);
    engine.setViewport(0, 0, edge, edge);
    engine.render(scene, camera);
    scene.remove(root);
    ctx!.clearRect(0, 0, canvas.width, canvas.height);
    ctx!.drawImage(
      engine.domElement,
      0,
      320 - edge,
      edge,
      edge,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    canvas.dataset.ready = "true";
  }
  function sync() {
    frames.delete(draw);
    if (!visible) return;
    draw(0);
    if (!look.animated && canvas.width <= 160) {
      const copy = document.createElement("canvas");
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext("2d")?.drawImage(canvas, 0, 0);
      if (thumbnails.size >= 64)
        thumbnails.delete(thumbnails.keys().next().value!);
      thumbnails.set(cacheKey, copy);
    }
    if (look.animated && canvas.width >= 108 && !reduce.matches) {
      frames.add(draw);
      wake();
    }
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(canvas);
  const button = canvas.closest(".room-friend");
  function facePointer(e: Event) {
    if (!button || reduce.matches) return;
    const bounds = button.getBoundingClientRect();
    turn =
      e.type === "pointerleave"
        ? 0
        : (((e as PointerEvent).clientX - bounds.left) / bounds.width - 0.5) *
          0.86;
    if (!frames.has(draw)) draw(0);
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
    model.dispose();
  };
}
