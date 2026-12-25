import * as T from "three";
import { sculptCompanion, type CompanionRig, type Look3D } from "./companion3d";
import type { RoomMood, RoomMoodState } from "../hooks/useRoomLife";

/** One companion of the house, as the 3D scene needs to draw it. */
export interface StageCompanion {
  id: string;
  name: string;
  look: Look3D;
}

/** What the room exposes to its React host. */
export interface RoomStage {
  setCompanions(list: StageCompanion[]): void;
  setMoods(moods: Record<string, RoomMoodState>): void;
  dispose(): void;
}

interface Spot {
  x: number;
  z: number;
}

/** Workstations: where a companion goes when its agent is actually working. */
const DESKS: Spot[] = [
  { x: -2.05, z: -2.05 },
  { x: 0, z: -2.35 },
  { x: 2.05, z: -2.05 },
];
/** Cushions in front of the window: where the house dozes off. */
const CUSHIONS: Spot[] = [
  { x: -1.75, z: 0.55 },
  { x: -0.6, z: 0.85 },
  { x: 0.6, z: 0.85 },
  { x: 1.75, z: 0.55 },
];
/** Standing spots, used when companions are just being together. */
const HOMES: Spot[] = [
  { x: -1.15, z: -0.35 },
  { x: 1.15, z: -0.35 },
  { x: -2.15, z: 0.25 },
  { x: 2.15, z: 0.25 },
  { x: 0, z: 0.15 },
  { x: 0.3, z: -1.05 },
];

const WALK_SPEED = 1.15;
const ARRIVE = 0.06;

interface Actor {
  id: string;
  name: string;
  look: string;
  rig: CompanionRig;
  group: T.Group;
  holder: T.Group;
  slot: number;
  mood: RoomMood;
  targetId?: string;
  moodSince: number;
  goal: Spot;
  yaw: number;
  sit: number;
  effects: T.Object3D[];
  blinkAt: number;
}

interface Vec {
  x: number;
  z: number;
}

function distance(a: Vec, b: Vec) {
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
      // Just behind the desk, so the little screen faces the person and the face stays visible.
      const desk = deskFor(slot);
      return { x: desk.x - 0.22, z: desk.z - 0.34 };
    }
    case "sleeping":
      return cushionFor(slot);
    case "offering":
    case "receiving": {
      if (!other) return homeFor(slot);
      // Stop an arm's length away, on the line between the two companions.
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

/** Shared geometry for the little props the reactions show. */
const propGeo = {
  sphere: new T.SphereGeometry(1, 18, 14),
  star: new T.OctahedronGeometry(1, 0),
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

/**
 * Draws the house and everything that lives in it. React tells it who is here and what each
 * companion is doing; the scene only animates towards that — it never decides on its own that
 * something is happening.
 */
export function mountRoomEnvironment(host: HTMLElement): RoomStage {
  // The scene owns its canvas: a React remount (React runs every effect twice in development)
  // must get a fresh WebGL context instead of inheriting one that was just disposed.
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "display:block;width:100%;height:100%";
  canvas.setAttribute("aria-hidden", "true");
  host.append(canvas);
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  } catch {
    canvas.remove();
    return emptyStage();
  }
  if (!gl) {
    canvas.remove();
    return emptyStage();
  }

  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(38, 1, 0.1, 40);
  camera.position.set(0, 1.65, 6.5);
  camera.lookAt(0, 0.6, 0);

  scene.add(new T.HemisphereLight("#fff7fb", "#c9b48a", 1.15));
  const sun = new T.DirectionalLight("#ffe7c2", 1.7);
  sun.position.set(-3.2, 4.4, 3.2);
  scene.add(sun);
  const lampLight = new T.PointLight("#ffd9a0", 1.3, 8);
  lampLight.position.set(-2.4, 1.7, -0.6);
  scene.add(lampLight);

  const walkable = (spot: Spot): Spot => ({ x: spot.x, z: spot.z });

  const floor = new T.Mesh(
    new T.CircleGeometry(5.2, 64),
    new T.MeshPhysicalMaterial({ color: "#e8c9a4", roughness: 0.62, clearcoat: 0.12 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  const wall = new T.Mesh(
    new T.CylinderGeometry(5.4, 5.4, 3.6, 48, 1, true),
    new T.MeshPhysicalMaterial({ color: "#f3e6ff", roughness: 0.78, side: T.BackSide }),
  );
  wall.position.y = 1.6;
  scene.add(wall);

  const windowFrame = new T.Mesh(
    new T.TorusGeometry(1.15, 0.08, 12, 36),
    new T.MeshPhysicalMaterial({ color: "#d7b48a", roughness: 0.4 }),
  );
  windowFrame.position.set(0, 1.85, -4.6);
  scene.add(windowFrame);
  const glass = new T.Mesh(
    new T.CircleGeometry(1.08, 36),
    new T.MeshPhysicalMaterial({
      color: "#cfe9ff",
      roughness: 0.08,
      transmission: 0.35,
      transparent: true,
      opacity: 0.7,
    }),
  );
  glass.position.set(0, 1.85, -4.55);
  scene.add(glass);

  const rug = new T.Mesh(
    new T.CircleGeometry(2.15, 48),
    new T.MeshPhysicalMaterial({ color: "#efc4d6", roughness: 0.86 }),
  );
  rug.rotation.x = -Math.PI / 2;
  rug.position.y = 0.015;
  scene.add(rug);

  const shelf = new T.Mesh(
    new T.BoxGeometry(1.6, 0.08, 0.32),
    new T.MeshPhysicalMaterial({ color: "#c9956c", roughness: 0.5 }),
  );
  shelf.position.set(2.5, 1.35, -3.6);
  scene.add(shelf);
  for (let i = 0; i < 4; i++) {
    const book = new T.Mesh(
      new T.BoxGeometry(0.12, 0.38, 0.22),
      new T.MeshPhysicalMaterial({ color: ["#f0a0b8", "#9ec4f0", "#f0d48a", "#b7a0ef"][i], roughness: 0.55 }),
    );
    book.position.set(1.95 + i * 0.18, 1.58, -3.6);
    scene.add(book);
  }

  for (let i = 0; i < 5; i++) {
    const cushion = new T.Mesh(
      new T.SphereGeometry(0.34, 24, 16),
      new T.MeshPhysicalMaterial({
        color: ["#ffd0dc", "#d9ccff", "#c9f3e4", "#ffe3b0", "#cfe4ff"][i],
        roughness: 0.48,
        sheen: 0.8,
      }),
    );
    cushion.scale.set(1.25, 0.42, 1);
    cushion.position.set(-2.1 + i * 1.05, 0.16, 1.55);
    scene.add(cushion);
  }

  const plant = new T.Group();
  plant.position.set(-2.7, 0, -1.5);
  const pot = new T.Mesh(
    new T.CylinderGeometry(0.2, 0.26, 0.3, 16),
    new T.MeshPhysicalMaterial({ color: "#d08a62", roughness: 0.5 }),
  );
  pot.position.y = 0.15;
  plant.add(pot);
  for (let i = 0; i < 8; i++) {
    const leaf = new T.Mesh(
      new T.SphereGeometry(0.16, 16, 12),
      new T.MeshPhysicalMaterial({ color: i % 2 ? "#86cf7e" : "#67b56e", roughness: 0.42 }),
    );
    leaf.scale.set(0.65, 1.45, 0.32);
    leaf.position.set(Math.sin(i) * 0.16, 0.48 + i * 0.07, Math.cos(i) * 0.1);
    plant.add(leaf);
  }
  scene.add(plant);

  const lamp = new T.Group();
  lamp.position.set(2.55, 0, -1.2);
  const stem = new T.Mesh(
    new T.CylinderGeometry(0.04, 0.05, 1.15, 12),
    new T.MeshPhysicalMaterial({ color: "#c9b08a", roughness: 0.4 }),
  );
  stem.position.y = 0.58;
  lamp.add(stem);
  const shade = new T.Mesh(
    new T.SphereGeometry(0.2, 20, 16),
    new T.MeshPhysicalMaterial({
      color: "#fff1c4",
      emissive: "#ffe2a0",
      emissiveIntensity: 0.7,
      roughness: 0.22,
    }),
  );
  shade.position.y = 1.22;
  lamp.add(shade);
  scene.add(lamp);

  // Workstations. A companion only walks to one when its agent is really working or thinking.
  const screens: T.Mesh[] = [];
  for (const desk of DESKS) {
    const bench = new T.Group();
    bench.position.set(desk.x, 0, desk.z);
    const top = new T.Mesh(
      new T.BoxGeometry(1.15, 0.06, 0.56),
      new T.MeshPhysicalMaterial({ color: "#d9ab7c", roughness: 0.52 }),
    );
    top.position.y = 0.34;
    bench.add(top);
    for (const [dx, dz] of [
      [-0.48, -0.2],
      [0.48, -0.2],
      [-0.48, 0.2],
      [0.48, 0.2],
    ]) {
      const leg = new T.Mesh(
        new T.CylinderGeometry(0.035, 0.035, 0.34, 10),
        new T.MeshPhysicalMaterial({ color: "#b98a5f", roughness: 0.5 }),
      );
      leg.position.set(dx, 0.17, dz);
      bench.add(leg);
    }
    const monitor = new T.Mesh(
      new T.BoxGeometry(0.4, 0.24, 0.04),
      new T.MeshPhysicalMaterial({ color: "#3a2f57", roughness: 0.35 }),
    );
    monitor.position.set(0, 0.54, 0.16);
    bench.add(monitor);
    const screen = new T.Mesh(
      new T.PlaneGeometry(0.33, 0.18),
      new T.MeshStandardMaterial({
        color: "#9fe4ff",
        emissive: new T.Color("#9fe4ff"),
        emissiveIntensity: 0.55,
        roughness: 0.2,
      }),
    );
    screen.position.set(0, 0.54, 0.185);
    bench.add(screen);
    screens.push(screen);
    const foot = new T.Mesh(
      new T.BoxGeometry(0.14, 0.05, 0.14),
      new T.MeshPhysicalMaterial({ color: "#3a2f57", roughness: 0.4 }),
    );
    foot.position.set(0, 0.4, 0.16);
    bench.add(foot);
    scene.add(bench);
  }

  const paint = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    (wall.material as T.MeshPhysicalMaterial).color.set(dark ? "#3b3158" : "#f3e6ff");
    (floor.material as T.MeshPhysicalMaterial).color.set(dark ? "#6a5344" : "#e8c9a4");
    (rug.material as T.MeshPhysicalMaterial).color.set(dark ? "#6d4d68" : "#efc4d6");
  };

  const resize = () => {
    const nextWidth = canvas.clientWidth || 900;
    const nextHeight = canvas.clientHeight || 280;
    if (nextWidth === width && nextHeight === height) return;
    width = nextWidth;
    height = nextHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(height, 1);
    camera.updateProjectionMatrix();
  };

  const actors = new Map<string, Actor>();

  function effectsFor(actor: Actor, mood: RoomMood) {
    for (const item of actor.effects) actor.group.remove(item);
    actor.effects = [];
    if (mood === "celebrating") {
      for (let i = 0; i < 6; i++) {
        const spark = new T.Mesh(propGeo.star, sparkMat);
        const phase = (i / 6) * Math.PI * 2;
        spark.userData.phase = phase;
        spark.scale.setScalar(0.11);
        // Placed here as well as in pose(): on the way to the celebration spot the actor is
        // walking, and a walk frame never poses it — without this the sparks hide inside its feet.
        spark.position.set(Math.cos(phase) * 0.82, 1.3, Math.sin(phase) * 0.42);
        actor.group.add(spark);
        actor.effects.push(spark);
      }
    }
    if (mood === "offering") {
      const gift = new T.Mesh(propGeo.star, giftMat);
      gift.scale.setScalar(0.08);
      gift.position.set(0.42, 0.55, 0.66);
      actor.group.add(gift);
      actor.effects.push(gift);
    }
    if (mood === "sleeping") {
      for (let i = 0; i < 3; i++) {
        const bubble = new T.Mesh(propGeo.sphere, zzzMat);
        bubble.scale.setScalar(0.045 + i * 0.012);
        bubble.position.set(-0.2 - i * 0.06, 1, 0.1);
        actor.group.add(bubble);
        actor.effects.push(bubble);
      }
    }
  }

  function makeActor(companion: StageCompanion, slot: number): Actor {
    const group = new T.Group();
    group.scale.setScalar(0.75);
    const holder = new T.Group();
    holder.position.y = 0.72;
    const rig = sculptCompanion(companion.look);
    holder.add(rig.root);
    group.add(holder);
    const home = walkable(homeFor(slot));
    group.position.set(home.x, 0, home.z);
    scene.add(group);
    return {
      id: companion.id,
      name: companion.name,
      look: JSON.stringify(companion.look),
      rig,
      group,
      holder,
      slot,
      mood: "idle",
      moodSince: 0,
      goal: home,
      yaw: 0,
      sit: 0,
      effects: [],
      blinkAt: 0,
    };
  }

  function dropActor(actor: Actor) {
    for (const item of actor.effects) actor.group.remove(item);
    scene.remove(actor.group);
    actor.rig.dispose();
  }

  let frame = 0;
  let last = 0;
  let width = 0;
  let height = 0;

  let pausedUntil = 0;
  let pausedValue = false;
  function paused() {
    // A hidden tab is the only reason to stop: the house must never be left with a blank canvas
    // because of a size or visibility event it cannot see coming.
    if (document.hidden) return true;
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
    rig.root.position.y = breath * 0.02;
    rig.body.scale.y = 1 + breath * 0.02;
    rig.head.rotation.set(0, 0, 0);
    rig.brows.forEach((brow, i) => {
      brow.rotation.z = (i ? 1 : -1) * 0.08;
    });
    rig.arms.forEach((arm, i) => {
      arm.rotation.z = (i ? 1 : -1) * 0.32;
      arm.rotation.x = 0;
    });

    // Sitting down at a desk, or sinking into a cushion.
    const wantSit = mood === "working" || mood === "thinking" ? 1 : mood === "sleeping" ? 0.7 : 0;
    actor.sit += (wantSit - actor.sit) * Math.min(1, dt * 6);
    actor.holder.position.y = 0.72 - actor.sit * 0.2;
    actor.holder.rotation.set(actor.sit * 0.08, 0, 0);

    // Face whoever is being looked at; the working desk faces the person watching the house.
    const target = actor.targetId ? actorsInRoom.find((item) => item.id === actor.targetId) : undefined;
    let wantYaw = actor.yaw;
    if (target) {
      wantYaw = Math.atan2(
        target.group.position.x - actor.group.position.x,
        target.group.position.z - actor.group.position.z,
      );
    } else if (mood !== "sleeping") {
      wantYaw = Math.atan2(camera.position.x - actor.group.position.x, camera.position.z - actor.group.position.z);
    }
    const delta = ((wantYaw - actor.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    actor.yaw += delta * Math.min(1, dt * 4);
    actor.group.rotation.y = actor.yaw;

    if (mood === "working") {
      rig.head.rotation.x = 0.26;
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
      // The sparks circle and twinkle around the head; a celebration nobody can see is not one.
      const age = time - actor.moodSince;
      actor.effects.forEach((spark, i) => {
        const phase = (spark.userData.phase as number | undefined) ?? (i / 6) * Math.PI * 2;
        const angle = phase + age * 1.5;
        spark.position.set(Math.cos(angle) * 0.82, 1.3 + Math.sin(age * 3 + phase) * 0.12, Math.sin(angle) * 0.42);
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
        gift.position.set(0.42, 0.55 + Math.sin(age * 3) * 0.04, 0.66);
        gift.rotation.y = age * 2;
        gift.scale.setScalar(0.07 + Math.sin(age * 4) * 0.008);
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
        bubble.position.set(-0.2 - i * 0.06, 1 + rise * 0.5, 0.1);
        bubble.scale.setScalar(0.03 + rise * 0.03);
      });
    } else {
      actor.holder.rotation.z = 0;
      rig.arms.forEach((arm, i) => {
        arm.rotation.z = (i ? 1 : -1) * (0.3 + Math.sin(time * 1.4 + i) * 0.04);
      });
      if (rig.tail) rig.tail.rotation.y = Math.sin(time * 1.8) * 0.35;
    }

    // Eyes: everyone blinks, sleepers keep them shut.
    const blink = mood === "sleeping" || (time + actor.slot * 0.7) % 4.4 < 0.12;
    rig.lids.forEach((lid) => {
      if (lid.userData.height === undefined) lid.userData.height = lid.scale.y;
      lid.scale.y = blink ? 0.02 : (lid.userData.height as number);
    });
  }

  function step(dt: number, time: number) {
    const actorsInRoom = [...actors.values()];
    for (const actor of actorsInRoom) {
      const goal = goalFor(actor, actorsInRoom);
      actor.goal = goal;
      const here = { x: actor.group.position.x, z: actor.group.position.z };
      const gap = distance(here, goal);
      if (gap > ARRIVE) {
        const speed = WALK_SPEED * dt;
        const move = Math.min(gap, speed);
        const nextX = here.x + ((goal.x - here.x) / gap) * move;
        const nextZ = here.z + ((goal.z - here.z) / gap) * move;
        actor.group.position.x = nextX;
        actor.group.position.z = nextZ;
        actor.yaw = Math.atan2(goal.x - here.x, goal.z - here.z);
        actor.group.rotation.y = actor.yaw;
        // Walking bob, and arms swinging with it.
        actor.holder.position.y = 0.72 + Math.abs(Math.sin(time * 7)) * 0.05;
        actor.holder.rotation.set(0, 0, 0);
        actor.rig.arms.forEach((arm, i) => {
          arm.rotation.x = Math.sin(time * 7 + i * Math.PI) * 0.5;
        });
        actor.rig.lids.forEach((lid) => {
          if (lid.userData.height === undefined) lid.userData.height = lid.scale.y;
          lid.scale.y = lid.userData.height as number;
        });
        continue;
      }
      pose(actor, time, dt, actorsInRoom);
    }
    // The monitors only glow while somebody is actually using them.
    screens.forEach((screen, index) => {
      const used = actorsInRoom.some(
        (actor) =>
          actor.slot % DESKS.length === index &&
          (actor.mood === "working" || actor.mood === "thinking"),
      );
      const material = screen.material as T.MeshStandardMaterial;
      material.emissiveIntensity = used ? 0.9 : 0.28;
    });
  }

  function draw(time: number, dt: number) {
    step(dt, time);
    resize();
    paint();
    renderer.render(scene, camera);
  }

  function loop() {
    frame = requestAnimationFrame(loop);
    if (paused()) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - last < 32) return;
    const dt = Math.min(0.12, (last ? (now - last) / 1000 : 0.03));
    last = now;
    try {
      draw(now / 1000, dt);
    } catch {
      // One bad frame must never blank the house: the next frame simply tries again.
    }
  }

  paint();
  resize();
  frame = requestAnimationFrame(loop);

  const themeWatch = new MutationObserver(paint);
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.addEventListener("resize", resize);

  // A lost WebGL context (the webview can drop it under memory pressure) must not leave the
  // house empty: keep the canvas alive and repaint the current pose as soon as it comes back.
  const keepContext = (event: Event) => event.preventDefault();
  const repaint = () => {
    last = 0;
    try {
      draw(performance.now() / 1000, 0.03);
    } catch {
      /* the loop above keeps trying */
    }
  };
  canvas.addEventListener("webglcontextlost", keepContext);
  canvas.addEventListener("webglcontextrestored", repaint);
  document.addEventListener("visibilitychange", repaint);
  window.addEventListener("focus", repaint);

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
        if (existing && existing.look === look) return;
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
    },
    dispose() {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("webglcontextlost", keepContext);
      canvas.removeEventListener("webglcontextrestored", repaint);
      document.removeEventListener("visibilitychange", repaint);
      window.removeEventListener("focus", repaint);
      themeWatch.disconnect();
      for (const actor of actors.values()) dropActor(actor);
      actors.clear();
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
    dispose: () => undefined,
  };
}
