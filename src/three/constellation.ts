import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * The Pool Constellation — an immersive 3D map of Cardano Preview stake
 * pools, driven entirely by live chain data:
 *
 *   - one glowing orb per pool (top pools by live stake)
 *   - orb size      = live stake (log scale)
 *   - orb colour    = live saturation (cyan → blue → violet → magenta → amber)
 *   - spiral layout = stake rank (largest pools near the core)
 *   - core ring arc = current epoch progress
 *   - on every new block: a shockwave pulse from the core, the slot-leader
 *     pool flares, and one particle per transaction streams to it
 *
 * Decorative only: starfield, spiral dust, filament arcs, core glow.
 *
 * Performance: instanced orbs (one draw call), Points-based glows/dust,
 * capped pixel ratio, rendering paused while the tab is hidden.
 */

export interface ConstellationPool {
  poolId: string;
  ticker: string | null;
  name: string | null;
  /** Live stake in ADA. */
  liveStakeAda: number;
  /** Live saturation, 1 = fully saturated. */
  saturation: number;
  blocksMinted: number;
}

export interface HoverEvent {
  pool: ConstellationPool;
  /** Pointer position relative to the container, CSS pixels. */
  x: number;
  y: number;
}

interface ConstellationOptions {
  reducedMotion: boolean;
  onHover: (event: HoverEvent | null) => void;
  onSelect: (pool: ConstellationPool) => void;
}

const GALAXY_RADIUS = 165;
const CORE_RADIUS = 8;

/** Deterministic pseudo-random in [0,1) from a string seed. */
function seeded(seed: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const SATURATION_STOPS: [number, THREE.Color][] = [
  [0.0, new THREE.Color('#22d3ee')], // cyan — barely saturated
  [0.3, new THREE.Color('#4f8cff')], // blue
  [0.55, new THREE.Color('#7c5cff')], // violet
  [0.78, new THREE.Color('#e879f9')], // magenta
  [1.0, new THREE.Color('#fbbf24')], // amber — fully saturated
];

export function saturationColor(saturation: number): THREE.Color {
  // Preview saturations skew low with a few >1 outliers; a root curve
  // spreads the visible range without hiding the oversaturated pools.
  const t = Math.min(1, Math.pow(Math.max(0, saturation), 0.32));
  for (let i = 1; i < SATURATION_STOPS.length; i++) {
    const [t1, c1] = SATURATION_STOPS[i];
    if (t <= t1) {
      const [t0, c0] = SATURATION_STOPS[i - 1];
      return c0.clone().lerp(c1, (t - t0) / (t1 - t0));
    }
  }
  return SATURATION_STOPS[SATURATION_STOPS.length - 1][1].clone();
}

interface PoolNode {
  pool: ConstellationPool;
  position: THREE.Vector3;
  radius: number;
  color: THREE.Color;
  phase: number;
}

interface Burst {
  curve: THREE.QuadraticBezierCurve3;
  points: THREE.Points;
  seeds: Float32Array;
  startedAt: number;
  duration: number;
}

interface Pulse {
  shell: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  startedAt: number;
}

const ORB_VERTEX = /* glsl */ `
  // instanceMatrix is declared by three.js for InstancedMesh.
  attribute vec3 aColor;
  attribute float aPhase;
  attribute float aIndex;
  uniform float uTime;
  uniform float uBobAmp;
  uniform float uHoverIndex;
  uniform float uLeaderIndex;
  uniform float uLeaderBoost;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vGlow;
  void main() {
    vColor = aColor;
    float boost = 0.0;
    if (abs(aIndex - uHoverIndex) < 0.5) boost += 0.45;
    if (abs(aIndex - uLeaderIndex) < 0.5) boost += uLeaderBoost;
    vGlow = boost;
    vec3 transformed = position * (1.0 + boost * 0.55);
    vec4 world = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
    world.y += sin(uTime * 0.7 + aPhase) * uBobAmp;
    vec4 mv = viewMatrix * world;
    vViewDir = normalize(-mv.xyz);
    // Normal in view space for a stable fresnel rim.
    vNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * mv;
  }
`;

const ORB_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vGlow;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vViewDir);
    float fresnel = pow(1.0 - abs(dot(n, v)), 2.2);
    vec3 lightDir = normalize(vec3(0.55, 0.75, 0.65));
    float diffuse = 0.22 + 0.62 * max(dot(n, lightDir), 0.0);
    vec3 col = vColor * diffuse;
    col += vColor * fresnel * 2.5;
    col += vec3(1.0) * pow(max(dot(n, v), 0.0), 6.0) * 0.35;
    col *= 1.0 + vGlow * 1.1;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const HALO_VERTEX = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  attribute float aIndex;
  uniform float uTime;
  uniform float uBobAmp;
  uniform float uPixelRatio;
  uniform float uHoverIndex;
  uniform float uLeaderIndex;
  uniform float uLeaderBoost;
  varying vec3 vColor;
  varying float vBoost;
  void main() {
    vColor = aColor;
    float boost = 0.0;
    if (abs(aIndex - uHoverIndex) < 0.5) boost += 0.8;
    if (abs(aIndex - uLeaderIndex) < 0.5) boost += uLeaderBoost * 1.6;
    vBoost = boost;
    vec3 pos = position;
    pos.y += sin(uTime * 0.7 + aPhase) * uBobAmp;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = aSize * (1.0 + boost) * uPixelRatio * (240.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

const HALO_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vBoost;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float alpha = pow(max(0.0, 1.0 - d), 1.9);
    gl_FragColor = vec4(vColor * (1.05 + vBoost), alpha * 0.8);
  }
`;

const DUST_VERTEX = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  uniform float uPixelRatio;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio * (200.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

const DUST_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float alpha = pow(max(0.0, 1.0 - d), 2.0);
    gl_FragColor = vec4(vColor, alpha * 0.68);
  }
`;

const CORE_FRAGMENT = /* glsl */ `
  uniform float uTime;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vPos;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vViewDir);
    float fresnel = pow(1.0 - abs(dot(n, v)), 1.6);
    float bands = 0.5 + 0.5 * sin(vPos.y * 2.4 - uTime * 1.4 + sin(vPos.x * 1.7));
    vec3 deep = vec3(0.10, 0.25, 0.85);
    vec3 bright = vec3(0.45, 0.85, 1.0);
    vec3 violet = vec3(0.55, 0.36, 1.0);
    vec3 col = mix(deep, bright, bands * 0.55);
    col = mix(col, violet, fresnel * 0.8);
    col += bright * fresnel * 1.6;
    col += vec3(1.0) * pow(max(dot(n, v), 0.0), 3.0) * 0.55;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const CORE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vPos;
  void main() {
    vPos = position;
    vNormal = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const PULSE_FRAGMENT = /* glsl */ `
  uniform float uAlpha;
  uniform vec3 uColor;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.0);
    gl_FragColor = vec4(uColor, fresnel * uAlpha);
  }
`;

export class Constellation {
  private container: HTMLElement;
  private options: ConstellationOptions;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private galaxy = new THREE.Group();
  private coreGroup = new THREE.Group();
  private dustGroup = new THREE.Group();
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;
  private running = true;

  private nodes: PoolNode[] = [];
  private nodeByPoolId = new Map<string, number>();
  private pickMesh: THREE.InstancedMesh | null = null;
  private orbUniforms: Record<string, THREE.IUniform> | null = null;
  private haloUniforms: Record<string, THREE.IUniform> | null = null;
  private labels = new THREE.Group();
  private labelSprites: { sprite: THREE.Sprite; base: THREE.Vector3; phase: number }[] = [];
  private coreUniforms = { uTime: { value: 0 } };
  private rings: THREE.Mesh[] = [];
  private epochRing: THREE.Mesh | null = null;

  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(-10, -10);
  private pointerClient = { x: 0, y: 0 };
  private pointerDirty = false;
  private hoverIndex = -1;
  private downAt = { x: 0, y: 0, t: 0 };

  private leaderBoost = 0;
  private pulses: Pulse[] = [];
  private bursts: Burst[] = [];
  private beam: THREE.Line | null = null;
  private beamAlpha = 0;

  private introStart = 0;
  private lastInteract = 0;
  private resizeObserver: ResizeObserver;
  private onVisibility = () => {
    this.running = !document.hidden;
    if (this.running) {
      this.clock.getDelta();
      this.loop();
    }
  };

  constructor(container: HTMLElement, options: ConstellationOptions) {
    this.container = container;
    this.options = options;

    // Throws if WebGL is unavailable — caller shows the fallback UI.
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    if (!this.renderer.getContext()) {
      throw new Error('WebGL unavailable');
    }
    const dprCap = container.clientWidth < 768 ? 1.75 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, dprCap));
    this.renderer.setClearColor(0x030612, 1);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';

    this.scene.fog = new THREE.FogExp2(0x030612, 0.0011);
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 3000);
    const startDistance = options.reducedMotion ? 226 : 510;
    this.camera.position.set(0, options.reducedMotion ? 90 : 270, startDistance);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, -5, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 60;
    this.controls.maxDistance = 640;
    this.controls.maxPolarAngle = Math.PI * 0.82;
    this.controls.autoRotate = !options.reducedMotion;
    this.controls.autoRotateSpeed = 0.45;
    this.controls.addEventListener('start', () => {
      this.lastInteract = performance.now();
      this.controls.autoRotate = false;
    });
    this.controls.addEventListener('end', () => {
      this.lastInteract = performance.now();
    });

    this.scene.add(this.galaxy);
    this.scene.add(this.coreGroup);
    this.scene.add(this.dustGroup);
    this.buildStarfield();
    this.buildDust();
    this.buildCore();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    const el = this.renderer.domElement;
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointerleave', this.onPointerLeave);
    document.addEventListener('visibilitychange', this.onVisibility);

    this.introStart = performance.now();
    this.loop();
  }

  /* ---------------------------------------------------------- layout */

  setPools(pools: ConstellationPool[]): void {
    // Clear any previous pool geometry (data loads once, but stay safe).
    for (const child of [...this.galaxy.children]) {
      if (child !== this.labels) this.galaxy.remove(child);
    }
    this.labels.clear();
    this.labelSprites = [];

    const sorted = [...pools].sort((a, b) => b.liveStakeAda - a.liveStakeAda);
    const maxLog = Math.log10(Math.max(10, sorted[0]?.liveStakeAda ?? 10));
    const minLog = Math.log10(
      Math.max(10, sorted[sorted.length - 1]?.liveStakeAda ?? 10),
    );

    this.nodes = sorted.map((pool, i) => {
      const t = sorted.length > 1 ? i / (sorted.length - 1) : 0;
      const radius = 27 + (GALAXY_RADIUS - 27) * Math.pow(t, 0.54);
      const arm = i % 3;
      const jitterA = (seeded(pool.poolId, 1) - 0.5) * (0.6 + t * 1.25);
      const angle =
        arm * ((Math.PI * 2) / 3) + radius * 0.0205 + jitterA + t * 0.9;
      const jitterR = (seeded(pool.poolId, 2) - 0.5) * 24;
      const r = radius + jitterR;
      const thickness = 19 * (1 - r / (GALAXY_RADIUS + 40)) + 3.5;
      const y =
        (seeded(pool.poolId, 3) + seeded(pool.poolId, 4) - 1) * thickness;
      const stakeT =
        maxLog > minLog
          ? (Math.log10(Math.max(10, pool.liveStakeAda)) - minLog) /
            (maxLog - minLog)
          : 0.5;
      return {
        pool,
        position: new THREE.Vector3(
          Math.cos(angle) * r,
          y,
          Math.sin(angle) * r,
        ),
        radius: 1.15 + 4.7 * Math.pow(stakeT, 1.3),
        color: saturationColor(pool.saturation),
        phase: seeded(pool.poolId, 5) * Math.PI * 2,
      };
    });
    this.nodeByPoolId = new Map(
      this.nodes.map((n, i) => [n.pool.poolId, i]),
    );

    this.buildOrbs();
    this.buildHalos();
    this.buildFilaments();
    this.buildLabels();
  }

  private buildOrbs(): void {
    const n = this.nodes.length;
    const geometry = new THREE.IcosahedronGeometry(1, 3);
    const colors = new Float32Array(n * 3);
    const phases = new Float32Array(n);
    const indices = new Float32Array(n);
    this.orbUniforms = {
      uTime: { value: 0 },
      uBobAmp: { value: this.options.reducedMotion ? 0 : 0.55 },
      uHoverIndex: { value: -1 },
      uLeaderIndex: { value: -1 },
      uLeaderBoost: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      vertexShader: ORB_VERTEX,
      fragmentShader: ORB_FRAGMENT,
      uniforms: this.orbUniforms,
    });
    const mesh = new THREE.InstancedMesh(geometry, material, n);
    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    this.nodes.forEach((node, i) => {
      scale.setScalar(node.radius);
      matrix.compose(node.position, quat, scale);
      mesh.setMatrixAt(i, matrix);
      colors.set([node.color.r, node.color.g, node.color.b], i * 3);
      phases[i] = node.phase;
      indices[i] = i;
    });
    geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    geometry.setAttribute('aIndex', new THREE.InstancedBufferAttribute(indices, 1));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    this.galaxy.add(mesh);

    // Invisible, generously-sized pick targets so small orbs are still
    // easy to hover/tap, especially on touch screens.
    const pickMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshBasicMaterial({ visible: false }),
      n,
    );
    this.nodes.forEach((node, i) => {
      scale.setScalar(Math.max(node.radius * 2.1, 3.4));
      matrix.compose(node.position, quat, scale);
      pickMesh.setMatrixAt(i, matrix);
    });
    pickMesh.instanceMatrix.needsUpdate = true;
    pickMesh.frustumCulled = false;
    this.pickMesh = pickMesh;
    this.galaxy.add(pickMesh);
  }

  private buildHalos(): void {
    const n = this.nodes.length;
    const positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const sizes = new Float32Array(n);
    const phases = new Float32Array(n);
    const indices = new Float32Array(n);
    this.nodes.forEach((node, i) => {
      positions.set([node.position.x, node.position.y, node.position.z], i * 3);
      colors.set([node.color.r, node.color.g, node.color.b], i * 3);
      sizes[i] = node.radius * 8.8;
      phases[i] = node.phase;
      indices[i] = i;
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aIndex', new THREE.BufferAttribute(indices, 1));
    this.haloUniforms = {
      uTime: { value: 0 },
      uBobAmp: { value: this.options.reducedMotion ? 0 : 0.55 },
      uPixelRatio: { value: this.renderer.getPixelRatio() },
      uHoverIndex: { value: -1 },
      uLeaderIndex: { value: -1 },
      uLeaderBoost: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      vertexShader: HALO_VERTEX,
      fragmentShader: HALO_FRAGMENT,
      uniforms: this.haloUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = 2;
    this.galaxy.add(points);
  }

  private buildFilaments(): void {
    const positions: number[] = [];
    const colors: number[] = [];
    const pushArc = (
      from: THREE.Vector3,
      to: THREE.Vector3,
      color: THREE.Color,
      strength: number,
      lift: number,
    ) => {
      const mid = from.clone().add(to).multiplyScalar(0.5);
      mid.y += lift;
      const curve = new THREE.QuadraticBezierCurve3(from, mid, to);
      const pts = curve.getPoints(20);
      for (let i = 0; i < pts.length - 1; i++) {
        const fadeA = Math.sin((i / (pts.length - 1)) * Math.PI);
        const fadeB = Math.sin(((i + 1) / (pts.length - 1)) * Math.PI);
        positions.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
        const ca = color.clone().multiplyScalar(strength * (0.25 + fadeA * 0.75));
        const cb = color.clone().multiplyScalar(strength * (0.25 + fadeB * 0.75));
        colors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b);
      }
    };

    // Core filaments to the largest pools.
    const core = new THREE.Vector3(0, 0, 0);
    this.nodes.slice(0, 42).forEach((node, i) => {
      pushArc(core, node.position, node.color, i < 12 ? 0.85 : 0.5, 6 + node.position.length() * 0.06);
    });
    // Nearest-neighbour constellation links among the top 130.
    const linked = new Set<string>();
    const subset = this.nodes.slice(0, 130);
    subset.forEach((node, i) => {
      let best = -1;
      let bestDist = Infinity;
      subset.forEach((other, j) => {
        if (i === j) return;
        const d = node.position.distanceToSquared(other.position);
        if (d < bestDist) {
          bestDist = d;
          best = j;
        }
      });
      if (best >= 0 && bestDist < 42 * 42) {
        const key = i < best ? `${i}-${best}` : `${best}-${i}`;
        if (!linked.has(key)) {
          linked.add(key);
          pushArc(node.position, subset[best].position, node.color, 0.38, 2.5);
        }
      }
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(positions), 3),
    );
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(colors), 3),
    );
    const material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const lines = new THREE.LineSegments(geometry, material);
    lines.frustumCulled = false;
    lines.renderOrder = 1;
    this.galaxy.add(lines);
  }

  private buildLabels(): void {
    const labelled = this.nodes
      .filter((n) => n.pool.ticker)
      .slice(0, 8);
    for (const node of labelled) {
      const text = node.pool.ticker as string;
      const canvas = document.createElement('canvas');
      const scale = 2;
      canvas.width = 256 * scale;
      canvas.height = 64 * scale;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.scale(scale, scale);
      ctx.font = '700 30px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(56,189,248,0.9)';
      ctx.shadowBlur = 12;
      ctx.fillStyle = 'rgba(232,242,255,0.95)';
      ctx.fillText(text, 128, 32);
      const texture = new THREE.CanvasTexture(canvas);
      texture.anisotropy = 4;
      const material = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        opacity: 0.85,
        depthTest: false,
      });
      const sprite = new THREE.Sprite(material);
      const width = 16.5 + Math.min(10, text.length * 1.7);
      sprite.scale.set(width, width / 4, 1);
      const base = node.position.clone();
      base.y += node.radius + 3.4;
      sprite.position.copy(base);
      sprite.renderOrder = 10;
      this.labels.add(sprite);
      this.labelSprites.push({ sprite, base, phase: node.phase });
    }
    this.galaxy.add(this.labels);
  }

  setLabelsVisible(visible: boolean): void {
    this.labels.visible = visible;
  }

  /* ------------------------------------------------------- scenery */

  private buildStarfield(): void {
    const count = 2600;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const palette = ['#ffffff', '#bcd6ff', '#8fb8ff', '#d9c8ff'].map(
      (c) => new THREE.Color(c),
    );
    for (let i = 0; i < count; i++) {
      const r = 750 + seeded('star', i) * 650;
      const theta = seeded('star-t', i) * Math.PI * 2;
      const phi = Math.acos(2 * seeded('star-p', i) - 1);
      positions.set(
        [
          r * Math.sin(phi) * Math.cos(theta),
          r * Math.cos(phi) * 0.72,
          r * Math.sin(phi) * Math.sin(theta),
        ],
        i * 3,
      );
      const c = palette[Math.floor(seeded('star-c', i) * palette.length)];
      const dim = 0.35 + seeded('star-d', i) * 0.65;
      colors.set([c.r * dim, c.g * dim, c.b * dim], i * 3);
      sizes[i] = 1.1 + seeded('star-s', i) * 2.1;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    const material = new THREE.ShaderMaterial({
      vertexShader: DUST_VERTEX,
      fragmentShader: DUST_FRAGMENT,
      uniforms: { uPixelRatio: { value: this.renderer.getPixelRatio() } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const stars = new THREE.Points(geometry, material);
    stars.frustumCulled = false;
    this.scene.add(stars);

    // Nebula wash: a few huge, faint colour clouds behind the galaxy.
    const nebulaSpots: [number, number, number, number, string][] = [
      [-190, 60, -320, 780, '#1d3a8a'],
      [230, -40, -360, 860, '#3b1d7a'],
      [30, 150, -420, 700, '#0e4a6e'],
      [-60, -170, -300, 640, '#4a1458'],
    ];
    const nPos = new Float32Array(nebulaSpots.length * 3);
    const nCol = new Float32Array(nebulaSpots.length * 3);
    const nSize = new Float32Array(nebulaSpots.length);
    const nPhase = new Float32Array(nebulaSpots.length);
    const nIndex = new Float32Array(nebulaSpots.length).fill(-99);
    nebulaSpots.forEach(([x, y, z, size, color], i) => {
      nPos.set([x, y, z], i * 3);
      const c = new THREE.Color(color);
      nCol.set([c.r, c.g, c.b], i * 3);
      nSize[i] = size;
    });
    const nebulaGeo = new THREE.BufferGeometry();
    nebulaGeo.setAttribute('position', new THREE.BufferAttribute(nPos, 3));
    nebulaGeo.setAttribute('aColor', new THREE.BufferAttribute(nCol, 3));
    nebulaGeo.setAttribute('aSize', new THREE.BufferAttribute(nSize, 1));
    nebulaGeo.setAttribute('aPhase', new THREE.BufferAttribute(nPhase, 1));
    nebulaGeo.setAttribute('aIndex', new THREE.BufferAttribute(nIndex, 1));
    const nebula = new THREE.Points(
      nebulaGeo,
      new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uBobAmp: { value: 0 },
          uPixelRatio: { value: this.renderer.getPixelRatio() },
          uHoverIndex: { value: -1 },
          uLeaderIndex: { value: -1 },
          uLeaderBoost: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    nebula.frustumCulled = false;
    this.scene.add(nebula);
  }

  private buildDust(): void {
    const count = 5600;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const palette = ['#38bdf8', '#4f8cff', '#7c5cff', '#e879f9'].map(
      (c) => new THREE.Color(c),
    );
    for (let i = 0; i < count; i++) {
      const t = Math.pow(seeded('dust', i), 0.72);
      const r = 14 + t * (GALAXY_RADIUS + 26);
      const arm = i % 3;
      const angle =
        arm * ((Math.PI * 2) / 3) +
        r * 0.0205 +
        (seeded('dust-a', i) - 0.5) * (0.85 - t * 0.4) +
        t * 0.9;
      const thickness = 17 * (1 - r / (GALAXY_RADIUS + 60)) + 2;
      const y = (seeded('dust-y', i) + seeded('dust-y2', i) - 1) * thickness;
      positions.set([Math.cos(angle) * r, y, Math.sin(angle) * r], i * 3);
      const c = palette[Math.floor(seeded('dust-c', i) * palette.length)];
      const dim = 0.65 + seeded('dust-d', i) * 1.0;
      colors.set([c.r * dim, c.g * dim, c.b * dim], i * 3);
      sizes[i] = 1.7 + seeded('dust-s', i) * 3.4;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    const material = new THREE.ShaderMaterial({
      vertexShader: DUST_VERTEX,
      fragmentShader: DUST_FRAGMENT,
      uniforms: { uPixelRatio: { value: this.renderer.getPixelRatio() } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const dust = new THREE.Points(geometry, material);
    dust.frustumCulled = false;
    dust.renderOrder = 1;
    this.dustGroup.add(dust);
  }

  private buildCore(): void {
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(CORE_RADIUS, 64, 48),
      new THREE.ShaderMaterial({
        vertexShader: CORE_VERTEX,
        fragmentShader: CORE_FRAGMENT,
        uniforms: this.coreUniforms,
      }),
    );
    this.coreGroup.add(core);

    // Core halo (single big soft point).
    const haloGeo = new THREE.BufferGeometry();
    haloGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3),
    );
    haloGeo.setAttribute(
      'aColor',
      new THREE.BufferAttribute(new Float32Array([0.35, 0.62, 1.0]), 3),
    );
    haloGeo.setAttribute(
      'aSize',
      new THREE.BufferAttribute(new Float32Array([165]), 1),
    );
    haloGeo.setAttribute(
      'aPhase',
      new THREE.BufferAttribute(new Float32Array([0]), 1),
    );
    haloGeo.setAttribute(
      'aIndex',
      new THREE.BufferAttribute(new Float32Array([-99]), 1),
    );
    const halo = new THREE.Points(
      haloGeo,
      new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX,
        fragmentShader: HALO_FRAGMENT,
        uniforms: {
          uTime: { value: 0 },
          uBobAmp: { value: 0 },
          uPixelRatio: { value: this.renderer.getPixelRatio() },
          uHoverIndex: { value: -1 },
          uLeaderIndex: { value: -1 },
          uLeaderBoost: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    halo.frustumCulled = false;
    halo.renderOrder = 2;
    this.coreGroup.add(halo);

    // Decorative tilted orbit rings around the core.
    const ringSpecs: [number, number, string, number][] = [
      [13.5, 0.09, '#38bdf8', 0.5],
      [17.5, 0.07, '#7c5cff', 0.42],
      [22, 0.06, '#4f8cff', 0.34],
    ];
    ringSpecs.forEach(([radius, tube, color, opacity], i) => {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(radius, tube, 10, 160),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ring.rotation.set(Math.PI / 2 + (i - 1) * 0.34, (i - 1) * 0.5, 0);
      ring.renderOrder = 3;
      this.rings.push(ring);
      this.coreGroup.add(ring);
    });
  }

  /** Outer core ring arc = epoch progress (0..1), real chain data. */
  setEpochProgress(progress: number): void {
    const clamped = Math.min(1, Math.max(0.004, progress));
    if (this.epochRing) {
      this.coreGroup.remove(this.epochRing);
      this.epochRing.geometry.dispose();
    }
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(27, 0.34, 10, 180, clamped * Math.PI * 2),
      new THREE.MeshBasicMaterial({
        color: '#67e8f9',
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.renderOrder = 3;
    this.epochRing = ring;
    this.coreGroup.add(ring);
  }

  /* ---------------------------------------------------- live events */

  /** A new block landed: shockwave + slot-leader flare + tx particles. */
  pulseBlock(slotLeaderPoolId: string | null, txCount: number): void {
    const now = performance.now();
    if (!this.options.reducedMotion) {
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(1, 48, 32),
        new THREE.ShaderMaterial({
          vertexShader: CORE_VERTEX,
          fragmentShader: PULSE_FRAGMENT,
          uniforms: {
            uAlpha: { value: 0.85 },
            uColor: { value: new THREE.Color('#56ccf2') },
          },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      );
      shell.scale.setScalar(CORE_RADIUS + 2);
      shell.renderOrder = 4;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.96, 1, 128),
        new THREE.MeshBasicMaterial({
          color: '#7dd3fc',
          transparent: true,
          opacity: 0.75,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.scale.setScalar(CORE_RADIUS + 3);
      ring.renderOrder = 4;
      this.galaxy.add(shell, ring);
      this.pulses.push({ shell, ring, startedAt: now });
    }

    const index =
      slotLeaderPoolId != null
        ? this.nodeByPoolId.get(slotLeaderPoolId)
        : undefined;
    if (index === undefined) return;
    this.leaderBoost = this.options.reducedMotion ? 0.6 : 1.6;
    if (this.orbUniforms) this.orbUniforms.uLeaderIndex.value = index;
    if (this.haloUniforms) this.haloUniforms.uLeaderIndex.value = index;

    const node = this.nodes[index];
    // Beam from core to the slot leader.
    if (this.beam) {
      this.galaxy.remove(this.beam);
      this.beam.geometry.dispose();
    }
    const mid = node.position.clone().multiplyScalar(0.5);
    mid.y += 10 + node.position.length() * 0.08;
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0, 0),
      mid,
      node.position.clone(),
    );
    const beamGeo = new THREE.BufferGeometry().setFromPoints(
      curve.getPoints(40),
    );
    this.beam = new THREE.Line(
      beamGeo,
      new THREE.LineBasicMaterial({
        color: node.color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.beam.renderOrder = 5;
    this.beamAlpha = 1;
    this.galaxy.add(this.beam);

    // One particle per transaction (capped), streaming core -> leader.
    const count = Math.min(txCount, 72);
    if (count > 0 && !this.options.reducedMotion) {
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const sizes = new Float32Array(count);
      const seeds = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        seeds[i] = Math.random();
        const c = node.color.clone().lerp(new THREE.Color('#ffffff'), 0.35);
        colors.set([c.r, c.g, c.b], i * 3);
        sizes[i] = 2.6 + Math.random() * 2.2;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        'position',
        new THREE.BufferAttribute(positions, 3),
      );
      geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
      geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      const points = new THREE.Points(
        geometry,
        new THREE.ShaderMaterial({
          vertexShader: DUST_VERTEX,
          fragmentShader: DUST_FRAGMENT,
          uniforms: { uPixelRatio: { value: this.renderer.getPixelRatio() } },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          depthTest: false,
        }),
      );
      points.frustumCulled = false;
      points.renderOrder = 6;
      this.galaxy.add(points);
      this.bursts.push({
        curve,
        points,
        seeds,
        startedAt: now,
        duration: 1900,
      });
    }
  }

  resetView(): void {
    this.camera.position.set(0, 90, 226);
    this.controls.target.set(0, -5, 0);
    this.controls.update();
  }

  /* ------------------------------------------------------ interaction */

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerClient = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    this.pointerDirty = true;
  };

  private onPointerDown = (e: PointerEvent) => {
    this.downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
  };

  private onPointerUp = (e: PointerEvent) => {
    const moved = Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y);
    const dt = performance.now() - this.downAt.t;
    if (moved > 7 || dt > 450) return; // it was a drag, not a tap
    this.onPointerMove(e);
    let index = this.pick();
    // The galaxy slowly rotates; if the orb drifted between hover and
    // click, fall back to the hovered pool.
    if (index < 0) index = this.hoverIndex;
    if (index >= 0) this.options.onSelect(this.nodes[index].pool);
  };

  private onPointerLeave = () => {
    this.setHover(-1);
  };

  private pick(): number {
    if (!this.pickMesh) return -1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.pickMesh);
    const hit = hits.find((h) => h.instanceId !== undefined);
    return hit?.instanceId ?? -1;
  }

  private setHover(index: number): void {
    if (index === this.hoverIndex) {
      if (index >= 0) {
        this.options.onHover({
          pool: this.nodes[index].pool,
          x: this.pointerClient.x,
          y: this.pointerClient.y,
        });
      }
      return;
    }
    this.hoverIndex = index;
    if (this.orbUniforms) this.orbUniforms.uHoverIndex.value = index;
    if (this.haloUniforms) this.haloUniforms.uHoverIndex.value = index;
    this.renderer.domElement.style.cursor = index >= 0 ? 'pointer' : 'grab';
    this.options.onHover(
      index >= 0
        ? {
            pool: this.nodes[index].pool,
            x: this.pointerClient.x,
            y: this.pointerClient.y,
          }
        : null,
    );
  }

  /* ---------------------------------------------------------- loop */

  private resize(): void {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width === 0 || height === 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private loop = () => {
    if (this.disposed || !this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    const now = performance.now();

    // Cinematic intro dolly.
    if (!this.options.reducedMotion && now - this.introStart < 2600) {
      const k = Math.min(1, (now - this.introStart) / 2600);
      const ease = 1 - Math.pow(1 - k, 3);
      const dist = 510 + (226 - 510) * ease;
      const height = 270 + (90 - 270) * ease;
      const dir = this.camera.position.clone().setY(0).normalize();
      if (dir.lengthSq() === 0) dir.set(0, 0, 1);
      this.camera.position.set(dir.x * dist, height, dir.z * dist);
    }

    // Resume gentle auto-rotate after a few idle seconds.
    if (
      !this.options.reducedMotion &&
      !this.controls.autoRotate &&
      now - this.lastInteract > 5000 &&
      now - this.introStart > 2600
    ) {
      this.controls.autoRotate = true;
    }
    this.controls.update();

    if (!this.options.reducedMotion) {
      this.galaxy.rotation.y += dt * 0.016;
      this.dustGroup.rotation.y -= dt * 0.006;
      this.rings.forEach((ring, i) => {
        ring.rotation.z += dt * (0.12 + i * 0.05);
        ring.rotation.x += dt * 0.03 * (i - 1);
      });
    }
    this.coreUniforms.uTime.value = t;
    if (this.orbUniforms) this.orbUniforms.uTime.value = t;
    if (this.haloUniforms) this.haloUniforms.uTime.value = t;

    // Labels bob with their orbs.
    if (this.labels.visible && !this.options.reducedMotion) {
      for (const { sprite, base, phase } of this.labelSprites) {
        sprite.position.y = base.y + Math.sin(t * 0.7 + phase) * 0.55;
      }
    }

    // Leader flare decay.
    if (this.leaderBoost > 0) {
      this.leaderBoost = Math.max(0, this.leaderBoost - dt * 0.55);
      if (this.orbUniforms) this.orbUniforms.uLeaderBoost.value = this.leaderBoost;
      if (this.haloUniforms) this.haloUniforms.uLeaderBoost.value = this.leaderBoost;
    }
    if (this.beam && this.beamAlpha > 0) {
      this.beamAlpha = Math.max(0, this.beamAlpha - dt * 0.4);
      (this.beam.material as THREE.LineBasicMaterial).opacity =
        this.beamAlpha * 0.95;
      if (this.beamAlpha === 0) {
        this.galaxy.remove(this.beam);
        this.beam.geometry.dispose();
        this.beam = null;
      }
    }

    // Shockwaves.
    this.pulses = this.pulses.filter((pulse) => {
      const age = (now - pulse.startedAt) / 2300;
      if (age >= 1) {
        this.galaxy.remove(pulse.shell, pulse.ring);
        pulse.shell.geometry.dispose();
        pulse.ring.geometry.dispose();
        return false;
      }
      const ease = 1 - Math.pow(1 - age, 2.4);
      const scale = CORE_RADIUS + 2 + ease * (GALAXY_RADIUS + 30);
      pulse.shell.scale.setScalar(scale);
      pulse.shell.material.uniforms.uAlpha.value = 0.85 * (1 - age);
      pulse.ring.scale.setScalar(scale);
      pulse.ring.material.opacity = 0.75 * (1 - age) * (1 - age);
      return true;
    });

    // Transaction particle streams.
    this.bursts = this.bursts.filter((burst) => {
      const age = (now - burst.startedAt) / burst.duration;
      if (age >= 1.25) {
        this.galaxy.remove(burst.points);
        burst.points.geometry.dispose();
        return false;
      }
      const posAttr = burst.points.geometry.getAttribute(
        'position',
      ) as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < burst.seeds.length; i++) {
        const local = Math.min(1, Math.max(0, age * 1.25 - burst.seeds[i] * 0.25));
        const eased = local * local * (3 - 2 * local);
        const p = burst.curve.getPoint(eased);
        arr[i * 3] = p.x;
        arr[i * 3 + 1] = p.y;
        arr[i * 3 + 2] = p.z;
      }
      posAttr.needsUpdate = true;
      return true;
    });

    if (this.pointerDirty) {
      this.pointerDirty = false;
      this.setHover(this.pick());
    }

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.resizeObserver.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('pointerleave', this.onPointerLeave);
    this.controls.dispose();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = (mesh as THREE.Mesh).material as
        | THREE.Material
        | THREE.Material[]
        | undefined;
      if (Array.isArray(material)) material.forEach((m) => m.dispose());
      else if (material) {
        const map = (material as THREE.SpriteMaterial).map;
        if (map) map.dispose();
        material.dispose();
      }
    });
    this.renderer.dispose();
    el.remove();
  }
}
