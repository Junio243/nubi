import * as T from "three";

/** Short tufts for large portraits. Unit-space geometry is shared across
 * characters and poses. The room and thumbnail rigs use the woven base. */
const samples = new Map<T.BufferGeometry, T.BufferGeometry>();

export function coatFibres(surface: T.BufferGeometry) {
  const cached = samples.get(surface);
  if (cached) return cached;
  const p = surface.getAttribute("position");
  const normal = surface.getAttribute("normal");
  const indices = surface.getIndex()!;
  const count = surface.type === "SphereGeometry" && p.count > 3000 ? 76000 : 10000;
  const triangles = new Uint32Array(count * 6);
  const positions = new Float32Array(count * 9);
  const normals = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  let state = 13891;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const point = new T.Vector3(), n = new T.Vector3(), edge = new T.Vector3();
  const root = new T.Vector3(), tip = new T.Vector3(), tangent = new T.Vector3();
  for (let i = 0; i < count; i++) {
    const tri = Math.floor(random() * indices.count / 3) * 3;
    const u = Math.sqrt(random()), v = random();
    root.set(0, 0, 0);
    n.set(0, 0, 0);
    // Sample actual triangles so the nap follows the sculpted cheek contour.
    for (let j = 0; j < 3; j++) {
      const at = indices.getX(tri + j);
      const weight = j === 0 ? 1 - u : j === 1 ? u * (1 - v) : u * v;
      root.addScaledVector(point.fromBufferAttribute(p, at), weight);
      n.addScaledVector(point.fromBufferAttribute(normal, at), weight);
    }
    n.normalize();
    tangent.set(random() - 0.5, random() - 0.5, random() - 0.5);
    edge.crossVectors(n, tangent).normalize().multiplyScalar(0.003 + random() * 0.005);
    const length = 0.024 + random() * 0.05;
    tip.copy(root).addScaledVector(n, length).addScaledVector(tangent, 0.044);
    tip.y -= length * 0.39;
    const k = i * 9;
    point.copy(root).sub(edge).toArray(positions, k);
    point.copy(root).add(edge).toArray(positions, k + 3);
    tip.toArray(positions, k + 6);
    n.addScaledVector(tangent, 0.2).normalize();
    // Keep the soft surface normal on both sides of each hair.
    const a = i * 3;
    triangles.set([a, a + 1, a + 2, a, a + 2, a + 1], i * 6);
    for (let j = 0; j < 9; j += 3) n.toArray(normals, k + j);
    const tone = 0.73 + random() * 0.31;
    colors.fill(tone, k, k + 6);
    colors.fill(tone + 0.12, k + 6, k + 9);
  }
  const result = new T.BufferGeometry();
  result.setIndex(new T.BufferAttribute(triangles, 1));
  result.setAttribute("position", new T.BufferAttribute(positions, 3));
  result.setAttribute("normal", new T.BufferAttribute(normals, 3));
  result.setAttribute("color", new T.BufferAttribute(colors, 3));
  samples.set(surface, result);
  return result;
}
