import * as THREE from 'three';
import {
  CLASSES,
  CORE_R,
  DISH_R,
  MAX_RINGS,
  OBSTACLES,
  RING_HP,
  RING_SPACING,
  TEAM_COLORS,
  WALL_THICK,
  type ClassId,
  type CoreSnap,
  type MinionSnap,
  type PlayerSnap,
  type Team,
  type WallSnap,
  type ZoneSnap,
} from '@petri/shared';
import type { ClientWorld } from './world';

export type CamMode = 'third' | 'first';

const TAU = Math.PI * 2;
const AIM_H = 22; // height of projectiles; the crosshair ray is intersected with this plane
const MAX_AIM = 900;

/** sim (x, y) on the floor -> three (x, height, y) */
const V = (x: number, h: number, y: number) => new THREE.Vector3(x, h, y);

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

let dot: THREE.Texture | null = null;
/** Soft round sprite for point particles (the default is a hard square). */
function dotTexture(): THREE.Texture {
  if (dot) return dot;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  dot = new THREE.CanvasTexture(c);
  return dot;
}

function std(color: number, opts: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.05, ...opts });
}

/** A thin cylinder from a to b. */
function stick(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material): THREE.Mesh {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 6), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

interface Label {
  el: HTMLDivElement;
  name: HTMLDivElement;
  bar: HTMLDivElement;
  bar2: HTMLDivElement;
  used: boolean;
}

interface CellObj {
  group: THREE.Group;
  /** rotates with facing */
  body: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  ring: THREE.Mesh;
  shell: THREE.Mesh;
  tagRing: THREE.Mesh;
  slowRing: THREE.Mesh;
  wobble?: { geo: THREE.BufferGeometry; base: Float32Array };
  seed: number;
  used: boolean;
}

interface CoreObj {
  group: THREE.Group;
  shells: THREE.Mesh[];
  body: THREE.Mesh;
}

interface FxObj {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

export class Renderer3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 2, 6000);
  yaw = 0;
  pitch = -0.12;
  camMode: CamMode = 'third';
  private cells = new Map<string, CellObj>();
  private minions = new Map<string, CellObj>();
  private projs = new Map<string, { mesh: THREE.Mesh; used: boolean }>();
  private walls = new Map<string, { obj: THREE.Object3D; mat: THREE.MeshStandardMaterial; used: boolean }>();
  private zones = new Map<string, { obj: THREE.Object3D; mats: THREE.Material[]; used: boolean }>();
  private cores: CoreObj[] = [];
  private nutrients!: THREE.InstancedMesh;
  private murk!: THREE.Points;
  private fxPool: FxObj[] = [];
  private labels = new Map<string, Label>();
  private camPos = new THREE.Vector3(0, 300, 0);
  private dummy = new THREE.Object3D();

  constructor(private labelLayer: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.scene.background = new THREE.Color(0x06141b);
    this.scene.fog = new THREE.FogExp2(0x06141b, 0.00065);
    this.buildStatic();
    const fit = () => {
      this.renderer.setSize(innerWidth, innerHeight);
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
    };
    fit();
    addEventListener('resize', fit);
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  look(dx: number, dy: number): void {
    this.yaw += dx * 0.0024;
    this.pitch = Math.max(-1.1, Math.min(0.45, this.pitch - dy * 0.0024));
  }

  faceTeam(team: Team): void {
    this.yaw = team === 0 ? 0 : Math.PI;
    this.pitch = -0.12;
  }

  toggleCamera(): void {
    this.camMode = this.camMode === 'third' ? 'first' : 'third';
  }

  // ------------------------------------------------------------ static scene

  private buildStatic(): void {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x9fe7ff, 0x0a1a20, 1.3));
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.8);
    sun.position.set(500, 1100, 350);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -1300;
    sc.right = sc.top = 1300;
    sc.near = 100;
    sc.far = 3000;
    sun.shadow.bias = -0.0005;
    s.add(sun);

    // lab bench below and around the dish
    const bench = new THREE.Mesh(new THREE.CircleGeometry(5000, 32), std(0x05090c, { roughness: 1 }));
    bench.rotation.x = -Math.PI / 2;
    bench.position.y = -3;
    s.add(bench);

    // agar floor with a hemocytometer grid
    const floor = new THREE.Mesh(new THREE.CircleGeometry(DISH_R, 128), std(0xffffff, { map: this.agarTexture(), roughness: 0.75 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    s.add(floor);

    // glass wall + rim
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(DISH_R + 8, DISH_R + 8, 150, 160, 1, true),
      new THREE.MeshPhysicalMaterial({ color: 0xbfefff, transparent: true, opacity: 0.13, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false }),
    );
    wall.position.y = 75;
    s.add(wall);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(DISH_R + 8, 4, 8, 160), std(0xd8f4fb, { transparent: true, opacity: 0.5 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 150;
    s.add(rim);

    for (const o of OBSTACLES) s.add(this.obstacleMesh(o));

    // cores
    for (const team of [0, 1] as Team[]) this.cores.push(this.buildCore(team));

    // nutrients (instanced)
    this.nutrients = new THREE.InstancedMesh(new THREE.SphereGeometry(5, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffd479 }), 256);
    this.nutrients.count = 0;
    this.nutrients.frustumCulled = false;
    s.add(this.nutrients);

    // floating murk in the medium
    const n = 900;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const d = Math.sqrt(Math.random()) * DISH_R;
      pos[i * 3] = Math.cos(a) * d;
      pos[i * 3 + 1] = 5 + Math.random() * 170;
      pos[i * 3 + 2] = Math.sin(a) * d;
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.murk = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0x9fd3e0, size: 2.5, map: dotTexture(), transparent: true, opacity: 0.4, depthWrite: false }));
    s.add(this.murk);

    for (let i = 0; i < 48; i++) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      s.add(mesh);
      this.fxPool.push({ mesh, mat });
    }
  }

  private agarTexture(): THREE.Texture {
    const size = 2048;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d')!;
    const grd = ctx.createRadialGradient(size / 2, size / 2, 100, size / 2, size / 2, size / 2);
    grd.addColorStop(0, '#2c5862');
    grd.addColorStop(0.85, '#22474f');
    grd.addColorStop(1, '#3a6a74');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, size, size);
    const px = size / (DISH_R * 2);
    ctx.strokeStyle = 'rgba(170, 230, 240, 0.13)';
    ctx.lineWidth = 2;
    for (let v = -DISH_R; v <= DISH_R; v += 120) {
      const p = (v + DISH_R) * px;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }
    for (let i = 0; i < 2500; i++) {
      ctx.fillStyle = `rgba(200, 240, 245, ${0.03 + Math.random() * 0.07})`;
      ctx.beginPath();
      ctx.arc(Math.random() * size, Math.random() * size, 1 + Math.random() * 3, 0, TAU);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private obstacleMesh(o: (typeof OBSTACLES)[number]): THREE.Object3D {
    if (o.shape === 'ridge') {
      const len = Math.hypot(o.x2 - o.x1, o.y2 - o.y1);
      const g = new THREE.Group();
      const mat = std(0x3f7a6c, { roughness: 0.6, flatShading: true });
      const box = new THREE.Mesh(new THREE.BoxGeometry(len, o.h, o.t), mat);
      box.position.y = o.h / 2;
      const capA = new THREE.Mesh(new THREE.CylinderGeometry(o.t / 2, o.t / 2, o.h, 12), mat);
      capA.position.set(-len / 2, o.h / 2, 0);
      const capB = capA.clone();
      capB.position.x = len / 2;
      for (const m of [box, capA, capB]) {
        m.castShadow = m.receiveShadow = true;
        g.add(m);
      }
      g.position.set((o.x1 + o.x2) / 2, 0, (o.y1 + o.y2) / 2);
      g.rotation.y = -Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
      return g;
    }
    if (o.kind === 'bubble') {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(o.r, 40, 20, 0, TAU, 0, Math.PI / 2),
        new THREE.MeshPhysicalMaterial({ color: 0xd8f6ff, transparent: true, opacity: 0.28, roughness: 0.02, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false }),
      );
      m.position.set(o.x, 0, o.y);
      m.scale.y = o.h / o.r;
      return m;
    }
    if (o.kind === 'crystal') {
      const g = new THREE.Group();
      const mat = new THREE.MeshPhysicalMaterial({ color: 0xa8dcff, roughness: 0.1, transmission: 0.4, transparent: true, opacity: 0.85, flatShading: true, emissive: 0x1a3550 });
      const main = new THREE.Mesh(new THREE.CylinderGeometry(o.r * 0.7, o.r, o.h, 6), mat);
      main.position.y = o.h / 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(o.r * 0.7, o.r * 1.2, 6), mat);
      tip.position.y = o.h + o.r * 0.6;
      const side = new THREE.Mesh(new THREE.CylinderGeometry(o.r * 0.3, o.r * 0.45, o.h * 0.55, 6), mat);
      side.position.set(o.r * 0.8, o.h * 0.25, o.r * 0.3);
      side.rotation.z = -0.35;
      for (const m of [main, tip, side]) {
        m.castShadow = true;
        g.add(m);
      }
      g.position.set(o.x, 0, o.y);
      g.rotation.y = o.x * 0.01;
      return g;
    }
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(o.r, 1), std(0x6a5440, { roughness: 0.95, flatShading: true }));
    m.position.set(o.x, o.h * 0.35, o.y);
    m.scale.set(1, o.h / o.r, 1);
    m.rotation.y = o.y * 0.01;
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  private buildCore(team: Team): CoreObj {
    const color = TEAM_COLORS[team];
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.SphereGeometry(CORE_R, 48, 24), std(color, { emissive: color, emissiveIntensity: 0.35, transparent: true, opacity: 0.8, roughness: 0.25 }));
    body.scale.y = 0.75;
    body.position.y = CORE_R * 0.55;
    body.castShadow = true;
    group.add(body);
    const nucleus = new THREE.Mesh(new THREE.SphereGeometry(CORE_R * 0.38, 24, 16), std(0xffffff, { emissive: color, emissiveIntensity: 0.8 }));
    nucleus.position.y = CORE_R * 0.55;
    group.add(nucleus);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      const org = new THREE.Mesh(new THREE.SphereGeometry(9, 12, 8), std(color, { emissive: color, emissiveIntensity: 0.5 }));
      org.position.set(Math.cos(a) * CORE_R * 0.6, CORE_R * 0.5, Math.sin(a) * CORE_R * 0.6);
      group.add(org);
    }
    const shells: THREE.Mesh[] = [];
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = CORE_R + (i + 1) * RING_SPACING;
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(r, 48, 16, 0, TAU, 0, Math.PI / 2),
        std(0x6fcf7f, { transparent: true, opacity: 0.15, depthWrite: false, side: THREE.DoubleSide, roughness: 0.3 }),
      );
      m.scale.y = 0.8;
      group.add(m);
      shells.push(m);
    }
    const light = new THREE.PointLight(color, 3, 420, 0);
    light.position.y = 90;
    group.add(light);
    this.scene.add(group);
    return { group, shells, body };
  }

  // ------------------------------------------------------------ dynamic objects

  private buildCell(cls: ClassId, team: Team, r: number, seed: number): CellObj {
    const color = CLASSES[cls].color;
    const teamColor = TEAM_COLORS[team];
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);
    const bodyMat = std(color, { transparent: true, opacity: 0.85, emissive: color, emissiveIntensity: 0.15, roughness: 0.3 });
    let wobble: CellObj['wobble'];

    if (cls === 'bacterium') {
      const cap = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.62, r * 1.15, 8, 20), bodyMat);
      cap.rotation.z = Math.PI / 2;
      cap.position.y = r * 0.62;
      cap.castShadow = true;
      body.add(cap);
      const core = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.28, r * 0.9, 4, 10), std(0x2f7a2a, { emissive: 0x2f7a2a, emissiveIntensity: 0.3 }));
      core.rotation.z = Math.PI / 2;
      core.position.y = r * 0.62;
      body.add(core);
      // flagella
      const fm = std(color, { transparent: true, opacity: 0.6 });
      for (const side of [-1, 1]) {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 10; i++) pts.push(V(-r * 1.2 - i * 5, r * 0.5, side * (4 + i * 1.5) + Math.sin(i * 0.9) * 4));
        const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, 1.2, 4), fm);
        body.add(tube);
      }
    } else if (cls === 'phage') {
      const headMat = std(color, { flatShading: true, transparent: true, opacity: 0.9, emissive: color, emissiveIntensity: 0.25, roughness: 0.2 });
      const head = new THREE.Mesh(new THREE.IcosahedronGeometry(r * 0.8, 0), headMat);
      head.position.y = r * 2.4;
      head.castShadow = true;
      body.add(head);
      const dark = std(0x8a5cc0, { roughness: 0.5 });
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.16, r * 0.16, r * 1.5, 8), dark);
      tail.position.y = r * 1.15;
      tail.castShadow = true;
      body.add(tail);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.35, r * 0.35, r * 0.15, 8), dark);
      collar.position.y = r * 1.85;
      body.add(collar);
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.32, r * 0.32, r * 0.12, 6), dark);
      plate.position.y = r * 0.4;
      body.add(plate);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        const knee = V(Math.cos(a) * r * 0.9, r * 0.75, Math.sin(a) * r * 0.9);
        body.add(stick(V(0, r * 0.4, 0), knee, 1.4, dark));
        body.add(stick(knee, V(Math.cos(a) * r * 1.25, 0, Math.sin(a) * r * 1.25), 1.2, dark));
      }
    } else {
      const geo = new THREE.IcosahedronGeometry(r, 3);
      const m = new THREE.Mesh(geo, std(color, { transparent: true, opacity: 0.55, emissive: color, emissiveIntensity: 0.12, roughness: 0.25 }));
      m.position.y = r * 0.8;
      m.scale.y = 0.82;
      m.castShadow = true;
      body.add(m);
      wobble = { geo, base: Float32Array.from(geo.attributes.position.array as Float32Array) };
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU;
        const nuc = new THREE.Mesh(new THREE.SphereGeometry(r * 0.26, 14, 10), std(0x5f8fc8, { emissive: 0x24456b, emissiveIntensity: 0.4 }));
        nuc.position.set(Math.cos(a) * r * 0.22, r * 0.8, Math.sin(a) * r * 0.22);
        body.add(nuc);
      }
    }

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r + 5, r + 10, 48),
      new THREE.MeshBasicMaterial({ color: teamColor, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 1.5;
    group.add(ring);

    const shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(r * 1.6, 0),
      new THREE.MeshBasicMaterial({ color: 0xe7ccff, wireframe: true, transparent: true, opacity: 0.8 }),
    );
    shell.position.y = r;
    shell.visible = false;
    group.add(shell);

    const tagRing = new THREE.Mesh(new THREE.TorusGeometry(r * 0.8, 2, 6, 24), new THREE.MeshBasicMaterial({ color: 0xff4d6d }));
    tagRing.rotation.x = Math.PI / 2;
    tagRing.visible = false;
    group.add(tagRing);

    const slowRing = new THREE.Mesh(
      new THREE.TorusGeometry(r * 1.1, 1.5, 4, 10),
      new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.7 }),
    );
    slowRing.rotation.x = Math.PI / 2;
    slowRing.position.y = 6;
    slowRing.visible = false;
    group.add(slowRing);

    this.scene.add(group);
    return { group, body, bodyMat, ring, shell, tagRing, slowRing, wobble, seed, used: true };
  }

  private label(id: string): Label {
    let l = this.labels.get(id);
    if (!l) {
      const el = document.createElement('div');
      el.className = 'lbl';
      el.innerHTML = '<div class="nm"></div><div class="hp"><div></div></div><div class="hp sh"><div></div></div>';
      this.labelLayer.appendChild(el);
      l = {
        el,
        name: el.querySelector('.nm') as HTMLDivElement,
        bar: el.querySelector('.hp > div') as HTMLDivElement,
        bar2: el.querySelector('.sh > div') as HTMLDivElement,
        used: true,
      };
      this.labels.set(id, l);
    }
    l.used = true;
    return l;
  }

  private placeLabel(l: Label, pos: THREE.Vector3, name: string, color: number, hp: number, shield = -1): void {
    const p = pos.clone().project(this.camera);
    const dist = pos.distanceTo(this.camera.position);
    const visible = p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1 && dist < 1600;
    l.el.style.display = visible ? '' : 'none';
    if (!visible) return;
    const x = (p.x * 0.5 + 0.5) * innerWidth;
    const y = (-p.y * 0.5 + 0.5) * innerHeight;
    l.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%) scale(${Math.max(0.6, Math.min(1.2, 500 / dist)).toFixed(2)})`;
    if (l.name.textContent !== name) l.name.textContent = name;
    l.name.style.color = '#' + color.toString(16).padStart(6, '0');
    l.bar.style.width = `${Math.max(0, hp) * 100}%`;
    l.bar.style.background = l.name.style.color;
    l.bar2.parentElement!.style.display = shield >= 0 ? '' : 'none';
    if (shield >= 0) l.bar2.style.width = `${shield * 100}%`;
  }

  // ------------------------------------------------------------ frame

  /** Update camera and scene; returns the aim point on the floor (sim coordinates). */
  frame(w: ClientWorld, dt: number): { x: number; y: number } {
    const s = w.latest;
    const t = performance.now() / 1000;
    for (const l of this.labels.values()) l.used = false;

    const me = w.me();
    const pose = w.myPose();
    const r = me ? CLASSES[me.cls].radius : 30;
    const alive = !!me?.alive && !!pose;
    const fx = Math.cos(this.yaw);
    const fy = Math.sin(this.yaw);
    const dir = V(Math.cos(this.pitch) * fx, Math.sin(this.pitch), Math.cos(this.pitch) * fy);

    // ---- camera
    let target: THREE.Vector3;
    let mode: CamMode = this.camMode;
    if (me && (me.fx.held || me.fx.latched)) mode = 'third'; // disorienting in first person
    if (alive && pose) {
      const eye = me!.cls === 'phage' ? r * 2.6 : r * 1.25;
      target = V(pose.x, eye, pose.y);
    } else {
      const c = me ? s!.cores[me.team] : { x: 0, y: 0 };
      target = V(c.x, 60, c.y);
      mode = 'third';
    }
    let desired: THREE.Vector3;
    if (mode === 'first' && alive) {
      desired = target.clone();
    } else {
      const dist = alive ? 115 + r * 2.2 : 420;
      const right = V(-fy, 0, fx);
      desired = target.clone().addScaledVector(dir, -dist).addScaledVector(right, alive ? r * 0.8 : 0).add(V(0, alive ? 40 + r * 0.6 : 60, 0));
      desired.y = Math.max(12, desired.y);
      const rad = Math.hypot(desired.x, desired.z);
      if (rad > DISH_R - 15) desired.multiplyScalar((DISH_R - 15) / rad).setY(desired.y);
    }
    const k = mode === 'first' ? 1 : 1 - Math.pow(0.0001, dt);
    this.camPos.lerp(desired, k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camPos.clone().add(dir));
    this.camera.fov = mode === 'first' ? 80 : 70;
    this.camera.updateProjectionMatrix();

    // ---- aim: where the crosshair ray meets the projectile plane
    let aim = { x: (pose?.x ?? 0) + fx * 700, y: (pose?.y ?? 0) + fy * 700 };
    if (pose && dir.y < -0.01) {
      const tt = (AIM_H - this.camPos.y) / dir.y;
      if (tt > 0) {
        const hx = this.camPos.x + dir.x * tt;
        const hy = this.camPos.z + dir.z * tt;
        const along = (hx - pose.x) * fx + (hy - pose.y) * fy;
        if (along < 80) aim = { x: pose.x + fx * 80, y: pose.y + fy * 80 };
        else if (Math.hypot(hx - pose.x, hy - pose.y) > MAX_AIM) aim = { x: pose.x + fx * MAX_AIM, y: pose.y + fy * MAX_AIM };
        else aim = { x: hx, y: hy };
      }
    }

    if (!s) {
      this.renderer.render(this.scene, this.camera);
      return aim;
    }
    const poses = w.interpolated();

    // ---- cores
    for (const c of s.cores) this.updateCore(this.cores[c.team], c, t);

    // ---- players
    for (const o of this.cells.values()) o.used = false;
    for (const p of s.players) {
      if (!p.alive) continue;
      const mine = p.id === w.myId;
      const ps = mine && pose ? { x: pose.x, y: pose.y, angle: this.yaw } : poses.get(p.id) ?? p;
      let o = this.cells.get(p.id);
      if (!o) {
        o = this.buildCell(p.cls, p.team, CLASSES[p.cls].radius, hash(p.id));
        this.cells.set(p.id, o);
      }
      o.used = true;
      this.updateCell(o, p, ps.x, ps.y, ps.angle, t);
      o.group.visible = !(mine && mode === 'first');
      if (!mine) {
        const head = CLASSES[p.cls].radius * (p.cls === 'phage' ? 3.4 : 2) + 14;
        this.placeLabel(this.label(p.id), V(ps.x, head, ps.y), p.name, TEAM_COLORS[p.team], p.hp / p.maxHp);
      }
    }
    this.prune(this.cells);

    // ---- minions
    for (const o of this.minions.values()) o.used = false;
    for (const m of s.minions) {
      const ps = poses.get(m.id) ?? m;
      let o = this.minions.get(m.id);
      if (!o) {
        o = this.buildCell(m.kind === 'clone' ? 'bacterium' : 'phage', m.team, m.kind === 'clone' ? 16 : 8, hash(m.id));
        this.minions.set(m.id, o);
      }
      o.used = true;
      this.updateMinion(o, m, ps.x, ps.y, ps.angle ?? m.angle, t);
    }
    this.prune(this.minions);

    // ---- projectiles
    for (const o of this.projs.values()) o.used = false;
    for (const pr of s.projs) {
      const ps = poses.get(pr.id) ?? pr;
      let o = this.projs.get(pr.id);
      if (!o) {
        const color = pr.kind === 'toxin' ? 0xc8f25a : pr.kind === 'lysozyme' ? 0xbfefff : 0xff4d6d;
        const size = pr.kind === 'lysozyme' ? 9 : 6;
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 8), new THREE.MeshBasicMaterial({ color }));
        const glow = new THREE.Mesh(
          new THREE.SphereGeometry(size * 2.2, 12, 8),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }),
        );
        mesh.add(glow);
        this.scene.add(mesh);
        o = { mesh, used: true };
        this.projs.set(pr.id, o);
      }
      o.used = true;
      o.mesh.position.set(ps.x, AIM_H, ps.y);
    }
    for (const [id, o] of this.projs) {
      if (!o.used) {
        this.scene.remove(o.mesh);
        this.projs.delete(id);
      }
    }

    // ---- bacterium walls
    for (const o of this.walls.values()) o.used = false;
    for (const wl of s.walls) this.updateWall(wl);
    for (const [id, o] of this.walls) {
      if (!o.used) {
        this.scene.remove(o.obj);
        this.walls.delete(id);
      }
    }

    // ---- zones
    for (const o of this.zones.values()) o.used = false;
    for (const z of s.zones) this.updateZone(z, t);
    for (const [id, o] of this.zones) {
      if (!o.used) {
        this.scene.remove(o.obj);
        this.zones.delete(id);
      }
    }

    // ---- nutrients
    const nut = w.nutrients;
    this.nutrients.count = Math.min(nut.length, 256);
    for (let i = 0; i < this.nutrients.count; i++) {
      const n = nut[i];
      this.dummy.position.set(n.x, 8 + Math.sin(t * 2 + n.id) * 3, n.y);
      const sc = 0.8 + 0.25 * Math.sin(t * 3 + n.id);
      this.dummy.scale.set(sc, sc, sc);
      this.dummy.updateMatrix();
      this.nutrients.setMatrixAt(i, this.dummy.matrix);
    }
    this.nutrients.instanceMatrix.needsUpdate = true;

    this.murk.rotation.y = t * 0.004;
    this.updateEffects(w);

    for (const [id, l] of this.labels) {
      if (!l.used) {
        l.el.remove();
        this.labels.delete(id);
      }
    }
    this.renderer.render(this.scene, this.camera);
    return aim;
  }

  private prune(map: Map<string, CellObj>): void {
    for (const [id, o] of map) {
      if (!o.used) {
        this.scene.remove(o.group);
        map.delete(id);
      }
    }
  }

  private updateCell(o: CellObj, p: PlayerSnap, x: number, y: number, angle: number, t: number): void {
    const r = CLASSES[p.cls].radius;
    o.group.position.set(x, 0, y);
    o.body.rotation.y = -angle;
    if (p.cls === 'phage') o.body.position.y = Math.sin(t * 5 + o.seed * 10) * 1.5;
    if (o.wobble) {
      const pos = o.wobble.geo.attributes.position as THREE.BufferAttribute;
      const b = o.wobble.base;
      for (let i = 0; i < pos.count; i++) {
        const bx = b[i * 3];
        const by = b[i * 3 + 1];
        const bz = b[i * 3 + 2];
        const w = 1 + 0.09 * Math.sin((bx / r) * 3 + t * 1.8 + o.seed * 9) * Math.cos((bz / r) * 3 - t * 1.3) + 0.05 * Math.sin((by / r) * 4 + t * 2.4);
        pos.setXYZ(i, bx * w, by * w, bz * w);
      }
      pos.needsUpdate = true;
      o.wobble.geo.computeVertexNormals();
    }
    o.shell.visible = p.fx.invuln;
    o.shell.rotation.y = t * 1.5;
    o.tagRing.visible = p.fx.tagged;
    o.tagRing.position.y = r * (p.cls === 'phage' ? 3.4 : 1.9) + Math.sin(t * 4) * 3;
    o.slowRing.visible = p.fx.slowed;
    o.slowRing.rotation.z = t;
    o.bodyMat.emissive.setHex(p.fx.infected ? 0xc58cff : CLASSES[p.cls].color);
    o.bodyMat.emissiveIntensity = p.fx.infected ? 0.35 + 0.25 * Math.sin(t * 8) : 0.15;
  }

  private updateMinion(o: CellObj, m: MinionSnap, x: number, y: number, angle: number, t: number): void {
    o.group.position.set(x, 0, y);
    o.body.rotation.y = -angle;
    if (m.kind === 'miniphage') o.body.position.y = Math.sin(t * 8 + o.seed * 10) * 1;
  }

  private updateCore(o: CoreObj, c: CoreSnap, t: number): void {
    // fade the core out when the camera is inside or right next to it
    const camD = Math.hypot(this.camPos.x - c.x, this.camPos.z - c.y);
    const see = camD < CORE_R + MAX_RINGS * RING_SPACING + 90 ? 0.25 : 1;
    (o.body.material as THREE.MeshStandardMaterial).opacity = 0.8 * see;
    o.group.position.set(c.x, 0, c.y);
    const pulse = 1 + 0.03 * Math.sin(t * 2 + c.team);
    o.body.scale.set(pulse, 0.75 * pulse, pulse);
    const rings = Math.round(c.shieldMax / RING_HP);
    const alive = c.shield / RING_HP;
    o.shells.forEach((m, i) => {
      m.visible = i < rings;
      const fill = Math.max(0, Math.min(1, alive - i));
      (m.material as THREE.MeshStandardMaterial).opacity = (0.03 + 0.17 * fill) * see;
    });
    const top = CORE_R + rings * RING_SPACING + 40;
    const label = this.label('core' + c.team);
    this.placeLabel(label, V(c.x, top, c.y), c.team === 0 ? 'Cyan core' : 'Amber core', TEAM_COLORS[c.team], c.hp / c.maxHp, c.shieldMax ? c.shield / c.shieldMax : 0);
  }

  private updateWall(wl: WallSnap): void {
    let o = this.walls.get(wl.id);
    if (!o) {
      const len = Math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1);
      const mat = std(0x6fcf7f, { transparent: true, opacity: 0.6, emissive: TEAM_COLORS[wl.team], emissiveIntensity: 0.15, roughness: 0.4 });
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(WALL_THICK / 2, len, 6, 12), mat);
      mesh.rotation.z = Math.PI / 2;
      const holder = new THREE.Group();
      holder.add(mesh);
      holder.position.set((wl.x1 + wl.x2) / 2, WALL_THICK / 2, (wl.y1 + wl.y2) / 2);
      holder.rotation.y = -Math.atan2(wl.y2 - wl.y1, wl.x2 - wl.x1);
      holder.scale.y = 1.8;
      mesh.castShadow = true;
      this.scene.add(holder);
      o = { obj: holder, mat, used: true };
      this.walls.set(wl.id, o);
    }
    o.used = true;
    o.mat.opacity = 0.25 + 0.5 * (wl.hp / wl.maxHp);
  }

  private updateZone(z: ZoneSnap, t: number): void {
    let o = this.zones.get(z.id);
    if (!o) {
      let obj: THREE.Object3D;
      const mats: THREE.Material[] = [];
      if (z.kind === 'cloud') {
        const mat = new THREE.MeshBasicMaterial({ color: 0xb8e04a, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
        const dome = new THREE.Mesh(new THREE.SphereGeometry(z.r, 32, 12, 0, TAU, 0, Math.PI / 2), mat);
        dome.scale.y = 0.45;
        obj = dome;
        mats.push(mat);
        const pm = new THREE.PointsMaterial({ color: 0xd8ff6a, size: 6, map: dotTexture(), transparent: true, opacity: 0.6, depthWrite: false });
        const pos = new Float32Array(60 * 3);
        for (let i = 0; i < 60; i++) {
          const a = Math.random() * TAU;
          const d = Math.sqrt(Math.random()) * z.r * 0.9;
          pos.set([Math.cos(a) * d, Math.random() * z.r * 0.4, Math.sin(a) * d], i * 3);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const pts = new THREE.Points(g, pm);
        pts.scale.y = 1 / 0.45;
        dome.add(pts);
        mats.push(pm);
      } else {
        const verts: number[] = [];
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * TAU;
          verts.push(0, 0, 0, Math.cos(a) * z.r, 0, Math.sin(a) * z.r);
        }
        for (const k of [0.35, 0.65, 1]) {
          for (let i = 0; i < 24; i++) {
            const a1 = (i / 24) * TAU;
            const a2 = ((i + 1) / 24) * TAU;
            verts.push(Math.cos(a1) * z.r * k, 0, Math.sin(a1) * z.r * k, Math.cos(a2) * z.r * k, 0, Math.sin(a2) * z.r * k);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
        const mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 });
        obj = new THREE.LineSegments(g, mat);
        obj.position.y = 4;
        mats.push(mat);
      }
      obj.position.x = z.x;
      obj.position.z = z.y;
      this.scene.add(obj);
      o = { obj, mats, used: true };
      this.zones.set(z.id, o);
    }
    o.used = true;
    const fade = Math.min(1, z.left / 0.5);
    o.obj.rotation.y = t * (z.kind === 'cloud' ? 0.4 : 0.1);
    o.mats.forEach((m, i) => (m.opacity = (z.kind === 'cloud' ? (i === 0 ? 0.18 : 0.6) : 0.6) * fade));
  }

  private updateEffects(w: ClientWorld): void {
    const now = performance.now();
    w.effects = w.effects.filter((f) => now - f.start < 600);
    let i = 0;
    for (const f of w.effects) {
      if (i >= this.fxPool.length) break;
      const ev = f.ev;
      if (ev.k === 'pickup') continue;
      const k = (now - f.start) / 600;
      const fx = this.fxPool[i++];
      const base = ev.k === 'hit' ? 10 : ev.k === 'stab' ? 40 : ev.k === 'grab' ? 45 : ev.k === 'spawn' ? 30 : ev.r ?? 60;
      const size = ev.k === 'grab' ? base * (1.5 - k) : base * (0.3 + k);
      const color = ev.k === 'lysis' ? 0xc58cff : ev.k === 'buy' ? 0x8fe39a : ev.k === 'hit' || ev.k === 'stab' ? 0xffffff : ev.team !== undefined ? TEAM_COLORS[ev.team] : 0xffffff;
      let x = ev.x;
      let y = ev.y;
      if (ev.k === 'stab' && ev.ang !== undefined) {
        x += Math.cos(ev.ang) * 50;
        y += Math.sin(ev.ang) * 50;
      }
      fx.mesh.visible = true;
      fx.mesh.position.set(x, ev.k === 'hit' || ev.k === 'stab' ? AIM_H : 3, y);
      fx.mesh.rotation.x = ev.k === 'hit' || ev.k === 'stab' ? 0 : -Math.PI / 2;
      if (ev.k === 'hit' || ev.k === 'stab') fx.mesh.lookAt(this.camera.position);
      fx.mesh.scale.set(size, size, size);
      fx.mat.color.setHex(color);
      fx.mat.opacity = 1 - k;
    }
    for (; i < this.fxPool.length; i++) this.fxPool[i].mesh.visible = false;
  }
}
