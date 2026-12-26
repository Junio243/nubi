import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Static furnishings. Batch the pieces by finish so the whole garland costs two draws. */
export function furnishRoom(scene: T.Scene) {
  const batches = new Map<string, T.BufferGeometry[]>();
  const ball = new T.SphereGeometry(1, 14, 10);
  const box = new RoundedBoxGeometry(1, 1, 1, 2, 0.1);
  const gold = "#ffe18a", oak = "#d58f68", cream = "#ffedce";
  function piece(base: T.BufferGeometry, color: string, x: number, y: number, z: number,
    w: number, h = w, d = w, tilt = 0) {
    const g = base.index ? base.toNonIndexed() : base.clone();
    g.scale(w, h, d).rotateZ(tilt).translate(x, y, z);
    if (!batches.has(color)) batches.set(color, []);
    batches.get(color)!.push(g);
  }
  const star = new T.Shape();
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5;
    const r = i % 2 ? 0.51 : 1;
    const x = r * Math.sin(angle), y = r * Math.cos(angle);
    if (i === 0) star.moveTo(x, y);
    else star.lineTo(x, y);
  }
  star.closePath();
  const cookie = new T.ExtrudeGeometry(star, {
    depth: 0.18, bevelSize: 0.1, bevelThickness: 0.12, bevelSegments: 3,
  }).center();
  for (const side of [-1, 1]) {
    const cord = new T.QuadraticBezierCurve3(
      new T.Vector3(side * 1.05, 3.46, -4.4),
      new T.Vector3(side * 4.4, 0.98, -3.8),
      new T.Vector3(side * 7.3, 3.32, -2.5),
    );
    const wire = new T.TubeGeometry(cord, 36, 0.014, 6);
    piece(wire, oak, 0, 0, 0, 1);
    wire.dispose();
    for (let i = 1; i < 16; i++) {
      const { x, y, z } = cord.getPoint(i / 16);
      const charm = i % 4 === 0;
      piece(charm ? cookie : ball, gold, x, y - (charm ? 0.116 : 0.026), z,
        charm ? 0.149 : 0.053, undefined, undefined, Math.sin(i) * 0.26);
    }
  }

  // Low, two-tier bookcase and a sleepy cat-shaped cushion.
  for (const y of [0.14, 0.73, 1.32]) piece(box, oak, -4.95, y, -1.85, 2.38, 0.12, 0.9);
  for (const x of [-6.03, -4.95, -3.87]) piece(box, oak, x, 0.66, -1.85, 0.1, 1.29, 0.86);
  const sorbet = ["#f3949c", "#ac9ae5", cream, "#77c7ba"];
  for (const row of [0, 1]) {
    const center = row === 0 ? -5.5 : -4.4;
    const y = 0.2 + row * 0.59;
    piece(box, sorbet[1 + row * 2], center, y + 0.19, -1.73, 0.86, 0.38, 0.72);
    piece(box, cream, center, y + 0.23, -1.36, 0.26, 0.09, 0.04);
    for (let i = 0; i < 5; i++) {
      const h = 0.32 + 0.13 * ((i + row) % 3) / 2;
      piece(box, sorbet[(i + row) % 4], -9.9 - center + i * 0.155 - 0.34,
        y + h / 2, -1.73, 0.14, h, 0.52, i === 4 ? -0.29 : 0);
    }
  }
  const cat = "#ffc790";
  piece(ball, cat, -5.1, 1.62, -1.78, 0.57, 0.32, 0.34);
  for (const side of [-1, 1]) {
    piece(ball, cat, -5.1 + side * 0.34, 1.87, -1.79, 0.123, 0.19, 0.1, -side * 0.43);
    piece(ball, "#693f4a", -5.1 + side * 0.17, 1.62, -1.452, 0.065, 0.017, 0.02);
    piece(ball, cream, -5.1 + side * 0.21, 1.418, -1.47, 0.125, 0.074, 0.098);
  }
  piece(ball, "#f3949c", -5.1, 1.57, -1.43, 0.048, 0.031, 0.022);

  // Reading nook with scalloped upholstery, a star pillow and a footstool.
  piece(box, "#f3949c", 4.84, 0.43, -1.68, 2.31, 0.62, 1.36);
  for (const offset of [-1, 0, 1]) {
    piece(ball, "#f3949c", 4.84 + offset * 0.54, 0.96, -2.17, 0.58, 0.81 - Math.abs(offset) * 0.18, 0.34);
  }
  piece(box, "#ffc7ca", 4.84, 0.71, -1.6, 1.92, 0.24, 1.21);
  for (const x of [3.84, 5.84]) {
    piece(ball, "#ffc7ca", x, 0.7, -1.6, 0.24, 0.43, 0.73);
    piece(box, oak, x, 0.14, -1.2, 0.18, 0.28, 0.18);
  }
  piece(cookie, cream, 5.1, 1.12, -1.58, 0.39, 0.39, 0.61, -0.18);
  piece(ball, "#ac9ae5", 3.94, 0.24, -0.39, 0.55, 0.26, 0.47);
  piece(ball, "#dbbcf8", 3.94, 0.41, -0.39, 0.57, 0.17, 0.49);
  for (const g of [box, ball, cookie]) g.dispose();
  const lights = new T.MeshStandardMaterial({ color: gold, emissive: "#ffad43" });
  for (const [color, parts] of batches) {
    const mat = color === gold ? lights : new T.MeshStandardMaterial({ color, roughness: 0.86 });
    const mesh = new T.Mesh(mergeGeometries(parts), mat);
    mesh.castShadow = mesh.receiveShadow = color !== gold;
    scene.add(mesh);
    for (const part of parts) part.dispose();
  }
  return (dark: boolean) => { lights.emissiveIntensity = dark ? 2.2 : 0.62; };
}
