import { followStep, turnTo, wrapDeg } from './liveSources';

/**
 * Draws one glTF model with three.js (MIT) for the 3D source. three.js is
 * loaded here with a dynamic import, so it reaches a browser only when a 3D
 * source is drawn (a separate chunk: no studio, stream or editor page pays for
 * it otherwise). The camera orbits the model's centre; each frame it glides
 * toward the view `target()` names (critically damped, so updates a fifth of
 * a second apart still look smooth, Figma's follow-the-presenter does the
 * same). Frames are drawn only while something moves.
 */

export interface View { yaw: number; pitch: number; zoom: number }
export interface ModelHandle { dispose: () => void; resize: () => void }

const FOV = 35;

/** Camera position on a sphere around the origin, degrees in, three.js axes out (y up). */
export function orbit(v: View, distance: number): [number, number, number] {
  const yaw = (v.yaw * Math.PI) / 180, pitch = (v.pitch * Math.PI) / 180;
  return [distance * Math.cos(pitch) * Math.sin(yaw), distance * Math.sin(pitch), distance * Math.cos(pitch) * Math.cos(yaw)];
}

/** Distance that fits a sphere of `radius` in a view of this aspect (width / height). */
export function fitDistance(radius: number, aspect: number): number {
  const v = (FOV * Math.PI) / 360;
  const h = Math.atan(Math.tan(v) * Math.max(0.1, aspect));
  return (radius * 1.15) / Math.sin(Math.min(v, h));
}

/** The view moved `dtMs` toward the target; true when it is there. */
export function glide(cur: View, to: View, dtMs: number): boolean {
  const f = followStep(dtMs);
  const dy = turnTo(cur.yaw, to.yaw), dp = to.pitch - cur.pitch, dz = to.zoom - cur.zoom;
  const done = Math.abs(dy) < 0.05 && Math.abs(dp) < 0.05 && Math.abs(dz) < 0.001;
  cur.yaw = done ? to.yaw : wrapDeg(cur.yaw + dy * f);
  cur.pitch = done ? to.pitch : cur.pitch + dp * f;
  cur.zoom = done ? to.zoom : cur.zoom + dz * f;
  return done;
}

type Three = typeof import('three');

async function loadThree() {
  const [three, { GLTFLoader }, { RoomEnvironment }] = await Promise.all([
    import('three'), import('three/addons/loaders/GLTFLoader.js'), import('three/addons/environments/RoomEnvironment.js'),
  ]);
  return { three, GLTFLoader, RoomEnvironment };
}

function makeRenderer(T: Three, host: HTMLElement) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.toneMapping = T.NeutralToneMapping; // Khronos PBR Neutral (model-viewer's default): base colours stay true
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  host.appendChild(renderer.domElement);
  return renderer;
}

/** Everything the model holds on the graphics card, let go. */
function disposeTree(T: Three, root: import('three').Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    o.geometry.dispose();
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      for (const v of Object.values(m)) if (v instanceof T.Texture) v.dispose();
      m.dispose();
    }
  });
}

/** Loads `url` into `host` and keeps drawing it from `target()` until disposed. Rejects when the file cannot be read. */
export async function mountModel(host: HTMLElement, url: string, target: () => View): Promise<ModelHandle> {
  const { three: T, GLTFLoader, RoomEnvironment } = await loadThree();
  const gltf = await new GLTFLoader().loadAsync(url);
  const renderer = makeRenderer(T, host);
  const scene = new T.Scene();
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const model = gltf.scene;
  const box = new T.Box3().setFromObject(model);
  const centre = box.getCenter(new T.Vector3());
  model.position.sub(centre);
  scene.add(model);
  const radius = Math.max(1e-3, box.getBoundingSphere(new T.Sphere()).radius);
  const camera = new T.PerspectiveCamera(FOV, 1, radius / 100, radius * 100);
  const cur: View = { ...target() };
  let base = fitDistance(radius, 1);
  let last = performance.now(), frame = 0, dirty = true;
  const resize = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    base = fitDistance(radius, w / h);
    dirty = true;
  };
  const tick = (now: number) => {
    const arrived = glide(cur, target(), now - last);
    last = now;
    if (!arrived || dirty) {
      camera.position.set(...orbit(cur, base / cur.zoom));
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
      dirty = false;
    }
    // timer-ok: the draw loop; cancelled by dispose(), which ModelView calls in its effect cleanup.
    frame = requestAnimationFrame(tick);
  };
  resize();
  // timer-ok: the draw loop; cancelled by dispose(), which ModelView calls in its effect cleanup.
  frame = requestAnimationFrame(tick);
  return {
    resize,
    dispose: () => {
      cancelAnimationFrame(frame);
      disposeTree(T, model);
      scene.environment?.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
