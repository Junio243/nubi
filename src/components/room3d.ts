import * as T from "three";

export function mountRoomEnvironment(canvas: HTMLCanvasElement) {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext("webgl2", { alpha: true, antialias: true });
  } catch {
    return () => undefined;
  }
  if (!gl) return () => undefined;

  const renderer = new T.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(38, 1, 0.1, 40);
  camera.position.set(0, 1.55, 6.4);
  camera.lookAt(0, 0.55, 0);

  scene.add(new T.HemisphereLight("#fff7fb", "#c9b48a", 1.15));
  const sun = new T.DirectionalLight("#ffe7c2", 1.7);
  sun.position.set(-3.2, 4.4, 3.2);
  scene.add(sun);
  const lampLight = new T.PointLight("#ffd9a0", 1.3, 8);
  lampLight.position.set(-2.4, 1.7, -0.6);
  scene.add(lampLight);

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

  const paint = () => {
    const dark = document.documentElement.dataset.theme === "dark";
    (wall.material as T.MeshPhysicalMaterial).color.set(dark ? "#3b3158" : "#f3e6ff");
    (floor.material as T.MeshPhysicalMaterial).color.set(dark ? "#6a5344" : "#e8c9a4");
    (rug.material as T.MeshPhysicalMaterial).color.set(dark ? "#6d4d68" : "#efc4d6");
    const width = canvas.clientWidth || 900;
    const height = canvas.clientHeight || 280;
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(height, 1);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  };
  paint();
  window.addEventListener("resize", paint);
  const themeWatch = new MutationObserver(paint);
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    window.removeEventListener("resize", paint);
    themeWatch.disconnect();
    renderer.dispose();
  };
}
