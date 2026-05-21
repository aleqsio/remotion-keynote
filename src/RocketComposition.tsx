import React, { useMemo } from "react";
import { ThreeCanvas } from "@remotion/three";
import { useThree } from "@react-three/fiber";
import {
  useCurrentFrame,
  useVideoConfig,
  interpolate,
  Easing,
  AbsoluteFill,
} from "remotion";
import * as THREE from "three";
import { z } from "zod";

const easeInOut = Easing.bezier(0.4, 0, 0.2, 1);

// =============================================================================
// Part timeline — a single linear sequence the selector traverses like a
// playhead. The rocket's three categories (fins, fairings, engines) all share
// the same selector strip; landing on an item swaps the rocket's matching part.
// =============================================================================

type PartCategory = "fin" | "fairing" | "engine";

interface PartOption {
  category: PartCategory;
  designIdx: number;
}

const PART_TIMELINE: PartOption[] = [
  { category: "fin", designIdx: 0 },
  { category: "fin", designIdx: 1 },
  { category: "fin", designIdx: 2 },
  { category: "fin", designIdx: 3 },
  { category: "fairing", designIdx: 0 },
  { category: "fairing", designIdx: 1 },
  { category: "fairing", designIdx: 2 },
  { category: "engine", designIdx: 0 },
  { category: "engine", designIdx: 1 },
  { category: "engine", designIdx: 2 },
];

const TIMELINE_LENGTH = PART_TIMELINE.length;
const SECONDS_PER_STOP = 1.6;
const LOOP_FRAMES = Math.round(60 * SECONDS_PER_STOP * TIMELINE_LENGTH);
const SLIDE_START = 0.7; // fraction of each cycle at which the slide begins

// Walk the timeline backward (cyclically) from `idx` and pick, for each
// category, the most recent occurrence. That's the rocket's steady-state
// configuration once the selector has landed on `idx`.
function steadyStateAt(idx: number): Record<PartCategory, number> {
  const state: Record<PartCategory, number> = { fin: 0, fairing: 0, engine: 0 };
  const seen: Record<PartCategory, boolean> = {
    fin: false,
    fairing: false,
    engine: false,
  };
  for (let offset = 0; offset < TIMELINE_LENGTH; offset++) {
    const i =
      (((idx - offset) % TIMELINE_LENGTH) + TIMELINE_LENGTH) % TIMELINE_LENGTH;
    const item = PART_TIMELINE[i];
    if (!seen[item.category]) {
      state[item.category] = item.designIdx;
      seen[item.category] = true;
    }
    if (seen.fin && seen.fairing && seen.engine) break;
  }
  return state;
}

// =============================================================================
// Wireframe primitive + reusable polygon-offset solid-black fill material
// settings. Black fills sit just behind the wireframe (polygonOffset), so they
// occlude the back of the rocket without z-fighting the lines on top.
// =============================================================================

const Wireframe: React.FC<{
  points: THREE.Vector3[];
  opacity?: number;
  color?: string;
}> = ({ points, opacity = 1, color = "#ffffff" }) => {
  const geometry = useMemo(
    () => new THREE.BufferGeometry().setFromPoints(points),
    [points],
  );
  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color={color} transparent opacity={opacity} />
    </lineSegments>
  );
};

const BlackFillMaterial: React.FC<{
  doubleSide?: boolean;
  opacity?: number;
}> = ({ doubleSide, opacity = 1 }) => (
  <meshBasicMaterial
    color="#000000"
    side={doubleSide ? THREE.DoubleSide : THREE.FrontSide}
    transparent={opacity < 1}
    opacity={opacity}
    polygonOffset
    polygonOffsetFactor={1}
    polygonOffsetUnits={1}
  />
);

// =============================================================================
// Star field — same as before; small "+"-shaped sparks scrolling -X.
// =============================================================================

const STAR_COUNT = 220;
const STAR_REGION = { x: 60, y: 28, z: 30 };
// Picked so STAR_SPEED × LOOP_FRAMES is exactly STAR_REGION.x (= 60 / 960):
// every star scrolls one full region width per loop, so the field returns to
// its starting positions at the seam — no visible jump.
const STAR_SPEED = STAR_REGION.x / LOOP_FRAMES;

interface Star {
  x: number;
  y: number;
  z: number;
  size: number;
}

function seededStars(): Star[] {
  let seed = 1234567;
  const rand = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  const arr: Star[] = [];
  for (let i = 0; i < STAR_COUNT; i++) {
    arr.push({
      x: (rand() - 0.5) * STAR_REGION.x,
      y: (rand() - 0.5) * STAR_REGION.y,
      z: (rand() - 0.5) * STAR_REGION.z,
      size: 0.04 + rand() * 0.1,
    });
  }
  return arr;
}

const Stars: React.FC<{ frame: number }> = ({ frame }) => {
  const stars = useMemo(() => seededStars(), []);
  const points = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const offset = -frame * STAR_SPEED;
    for (const s of stars) {
      let x = s.x + offset;
      const w = STAR_REGION.x;
      x = ((((x + w / 2) % w) + w) % w) - w / 2;
      const r = s.size;
      pts.push(
        new THREE.Vector3(x - r, s.y, s.z),
        new THREE.Vector3(x + r, s.y, s.z),
      );
      pts.push(
        new THREE.Vector3(x, s.y - r, s.z),
        new THREE.Vector3(x, s.y + r, s.z),
      );
    }
    return pts;
  }, [stars, frame]);
  return <Wireframe points={points} opacity={0.7} />;
};

// =============================================================================
// Rocket geometry constants.
// =============================================================================

const ROCKET_R = 0.42;
const ROCKET_BODY_L = 2.6;
const ROCKET_TAIL_X = -ROCKET_BODY_L / 2;
const ROCKET_BODY_END_X = ROCKET_BODY_L / 2;
const BODY_SEGS = 24;

// =============================================================================
// Rocket body (just the cylindrical mid-section). Solid black cylinder mesh
// + white wireframe details. The nose cone moves to Fairing; the engine
// nozzle moves to Engine.
// =============================================================================

function rocketBodyLines(): THREE.Vector3[] {
  const R = ROCKET_R;
  const segs = BODY_SEGS;
  const pts: THREE.Vector3[] = [];
  const ring = (x: number, rad: number) => {
    for (let i = 0; i < segs; i++) {
      const a1 = (i / segs) * Math.PI * 2;
      const a2 = ((i + 1) / segs) * Math.PI * 2;
      pts.push(
        new THREE.Vector3(x, Math.cos(a1) * rad, Math.sin(a1) * rad),
        new THREE.Vector3(x, Math.cos(a2) * rad, Math.sin(a2) * rad),
      );
    }
  };
  ring(ROCKET_TAIL_X, R);
  ring(ROCKET_BODY_END_X, R);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(ROCKET_TAIL_X, Math.cos(a) * R, Math.sin(a) * R),
      new THREE.Vector3(ROCKET_BODY_END_X, Math.cos(a) * R, Math.sin(a) * R),
    );
  }
  for (const xb of [ROCKET_TAIL_X + 0.5, ROCKET_BODY_END_X - 0.5]) {
    ring(xb, R * 1.01);
  }
  const winR = 0.13;
  const winX = ROCKET_BODY_END_X - 0.85;
  for (let i = 0; i < BODY_SEGS; i++) {
    const a1 = (i / BODY_SEGS) * Math.PI * 2;
    const a2 = ((i + 1) / BODY_SEGS) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(
        winX + Math.cos(a1) * winR,
        R * 1.02,
        Math.sin(a1) * winR,
      ),
      new THREE.Vector3(
        winX + Math.cos(a2) * winR,
        R * 1.02,
        Math.sin(a2) * winR,
      ),
    );
  }
  return pts;
}

const RocketBody: React.FC = () => {
  const pts = useMemo(() => rocketBodyLines(), []);
  return (
    <group>
      {/* Solid black cylinder. CylinderGeometry has Y as long axis by default;
          rotating +π/2 around Z aligns its long axis with world X. */}
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry
          args={[ROCKET_R, ROCKET_R, ROCKET_BODY_L, BODY_SEGS]}
        />
        <BlackFillMaterial />
      </mesh>
      <Wireframe points={pts} />
    </group>
  );
};

// =============================================================================
// Fairing (nose cone) — 3 designs, swappable.
//   0: classic pointed cone
//   1: blunt rounded dome
//   2: slim long cone with antenna tip
// =============================================================================

interface FairingSpec {
  // Profile along the rocket axis: list of (length-from-body, radius) samples.
  // Generated into a LatheGeometry (revolved around X) for the solid + a
  // wireframe with rings and meridian guides.
  profile: [number, number][];
  meridians: number;
  rings: number; // intermediate latitude rings (in addition to base & tip)
  antenna?: boolean;
}

const FAIRING_DESIGNS: FairingSpec[] = [
  // 0: pointed cone (1.0 long)
  {
    profile: [
      [0, ROCKET_R],
      [0.85, ROCKET_R * 0.15],
      [1.0, 0],
    ],
    meridians: 8,
    rings: 1,
  },
  // 1: blunt dome (0.65 long, hemisphere-like)
  {
    profile: (() => {
      const len = 0.65;
      const samples = 12;
      const pts: [number, number][] = [];
      for (let i = 0; i <= samples; i++) {
        const t = i / samples;
        // Quarter-circle: x goes 0 → len, r goes R → 0 with rounded profile.
        pts.push([t * len, ROCKET_R * Math.cos((t * Math.PI) / 2)]);
      }
      return pts;
    })(),
    meridians: 8,
    rings: 3,
  },
  // 2: slim long cone with antenna (1.7 long)
  {
    profile: [
      [0, ROCKET_R],
      [0.4, ROCKET_R * 0.7],
      [1.3, ROCKET_R * 0.15],
      [1.7, 0],
    ],
    meridians: 8,
    rings: 2,
    antenna: true,
  },
];

function fairingMeshGeometry(spec: FairingSpec): THREE.LatheGeometry {
  // LatheGeometry needs Vec2 points (x=radius, y=height-along-axis). After
  // revolution it produces a surface rotated around the Y axis.
  const pts = spec.profile.map(([len, r]) => new THREE.Vector2(r, len));
  return new THREE.LatheGeometry(pts, BODY_SEGS);
}

function fairingWireframeLines(spec: FairingSpec): THREE.Vector3[] {
  // Profile sampled finely so the wireframe ribs follow the actual surface.
  const fine: [number, number][] = [];
  const SUBSAMPLES = 24;
  for (let i = 0; i < spec.profile.length - 1; i++) {
    const [u0, r0] = spec.profile[i];
    const [u1, r1] = spec.profile[i + 1];
    for (let s = 0; s < SUBSAMPLES; s++) {
      const t = s / SUBSAMPLES;
      fine.push([u0 + (u1 - u0) * t, r0 + (r1 - r0) * t]);
    }
  }
  fine.push(spec.profile[spec.profile.length - 1]);

  const pts: THREE.Vector3[] = [];
  const M = spec.meridians;
  // Meridian curves: at M angles, follow the profile from base to tip.
  for (let m = 0; m < M; m++) {
    const theta = (m / M) * Math.PI * 2;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    for (let i = 0; i < fine.length - 1; i++) {
      const [u1, r1] = fine[i];
      const [u2, r2] = fine[i + 1];
      pts.push(
        new THREE.Vector3(ROCKET_BODY_END_X + u1, c * r1, s * r1),
        new THREE.Vector3(ROCKET_BODY_END_X + u2, c * r2, s * r2),
      );
    }
  }
  // Latitude rings: base (always), tip (if r==0 already a point — skip), plus
  // `rings` intermediate rings spaced along the profile.
  const ringRatios = [0];
  for (let i = 1; i <= spec.rings; i++) {
    ringRatios.push(i / (spec.rings + 1));
  }
  for (const ratio of ringRatios) {
    const idx = Math.floor(ratio * (fine.length - 1));
    const [u, r] = fine[idx];
    if (r < 0.01) continue;
    for (let j = 0; j < BODY_SEGS; j++) {
      const a1 = (j / BODY_SEGS) * Math.PI * 2;
      const a2 = ((j + 1) / BODY_SEGS) * Math.PI * 2;
      pts.push(
        new THREE.Vector3(ROCKET_BODY_END_X + u, Math.cos(a1) * r, Math.sin(a1) * r),
        new THREE.Vector3(ROCKET_BODY_END_X + u, Math.cos(a2) * r, Math.sin(a2) * r),
      );
    }
  }
  // Optional antenna: a thin spike from the tip.
  if (spec.antenna) {
    const tipX = ROCKET_BODY_END_X + spec.profile[spec.profile.length - 1][0];
    pts.push(
      new THREE.Vector3(tipX, 0, 0),
      new THREE.Vector3(tipX + 0.35, 0, 0),
    );
  }
  return pts;
}

const Fairing: React.FC<{ designIdx: number; opacity: number }> = ({
  designIdx,
  opacity,
}) => {
  const spec = FAIRING_DESIGNS[designIdx];
  const lines = useMemo(() => fairingWireframeLines(spec), [spec]);
  const geom = useMemo(() => fairingMeshGeometry(spec), [spec]);
  if (opacity <= 0.001) return null;
  return (
    <group>
      {/* LatheGeometry rotates around Y axis; we want around X. Apply rotation
          so the lathe's Y maps to world X (rotate +π/2 around Z). */}
      <mesh
        rotation={[0, 0, -Math.PI / 2]}
        position={[ROCKET_BODY_END_X, 0, 0]}
        geometry={geom}
      >
        <BlackFillMaterial opacity={opacity} />
      </mesh>
      <Wireframe points={lines} opacity={opacity} />
    </group>
  );
};

// =============================================================================
// Engine — 3 designs, swappable. Sits at the rocket tail (-X side).
//   0: single big bell nozzle
//   1: cluster of 3 small nozzles
//   2: blocky/square engine module
// =============================================================================

interface SingleBellSpec {
  kind: "single";
  topR: number;
  botR: number;
  length: number;
}
interface ClusterSpec {
  kind: "cluster";
  count: number;
  bellTopR: number;
  bellBotR: number;
  length: number;
  ringR: number; // distance from rocket axis to each small bell's center
}
interface BlockSpec {
  kind: "block";
  width: number;
  height: number;
  length: number;
}
type EngineSpec = SingleBellSpec | ClusterSpec | BlockSpec;

const ENGINE_DESIGNS: EngineSpec[] = [
  // 0: big bell
  {
    kind: "single",
    topR: ROCKET_R * 0.6,
    botR: ROCKET_R * 0.95,
    length: 0.55,
  },
  // 1: square block
  {
    kind: "block",
    width: ROCKET_R * 1.6,
    height: ROCKET_R * 1.6,
    length: 0.45,
  },
  // 2: cluster of 3 boosters
  {
    kind: "cluster",
    count: 3,
    bellTopR: ROCKET_R * 0.24,
    bellBotR: ROCKET_R * 0.34,
    length: 0.4,
    ringR: ROCKET_R * 0.55,
  },
];

function bellLines(
  startX: number,
  endX: number,
  topR: number,
  botR: number,
  segs = BODY_SEGS,
  meridians = 6,
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  // Top ring (attaches to rocket)
  for (let i = 0; i < segs; i++) {
    const a1 = (i / segs) * Math.PI * 2;
    const a2 = ((i + 1) / segs) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(startX, Math.cos(a1) * topR, Math.sin(a1) * topR),
      new THREE.Vector3(startX, Math.cos(a2) * topR, Math.sin(a2) * topR),
    );
  }
  // Bottom ring (exhaust opening)
  for (let i = 0; i < segs; i++) {
    const a1 = (i / segs) * Math.PI * 2;
    const a2 = ((i + 1) / segs) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(endX, Math.cos(a1) * botR, Math.sin(a1) * botR),
      new THREE.Vector3(endX, Math.cos(a2) * botR, Math.sin(a2) * botR),
    );
  }
  // Meridian guides
  for (let i = 0; i < meridians; i++) {
    const a = (i / meridians) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(startX, Math.cos(a) * topR, Math.sin(a) * topR),
      new THREE.Vector3(endX, Math.cos(a) * botR, Math.sin(a) * botR),
    );
  }
  return pts;
}

function engineLines(spec: EngineSpec): THREE.Vector3[] {
  if (spec.kind === "single") {
    return bellLines(
      ROCKET_TAIL_X,
      ROCKET_TAIL_X - spec.length,
      spec.topR,
      spec.botR,
    );
  }
  if (spec.kind === "cluster") {
    const pts: THREE.Vector3[] = [];
    for (let n = 0; n < spec.count; n++) {
      const theta = (n / spec.count) * Math.PI * 2 - Math.PI / 2;
      const cy = Math.cos(theta) * spec.ringR;
      const cz = Math.sin(theta) * spec.ringR;
      // Bell offset to (cy, cz) — compute lines around that center.
      const segs = 16;
      const meridians = 5;
      for (let i = 0; i < segs; i++) {
        const a1 = (i / segs) * Math.PI * 2;
        const a2 = ((i + 1) / segs) * Math.PI * 2;
        pts.push(
          new THREE.Vector3(
            ROCKET_TAIL_X,
            cy + Math.cos(a1) * spec.bellTopR,
            cz + Math.sin(a1) * spec.bellTopR,
          ),
          new THREE.Vector3(
            ROCKET_TAIL_X,
            cy + Math.cos(a2) * spec.bellTopR,
            cz + Math.sin(a2) * spec.bellTopR,
          ),
        );
        pts.push(
          new THREE.Vector3(
            ROCKET_TAIL_X - spec.length,
            cy + Math.cos(a1) * spec.bellBotR,
            cz + Math.sin(a1) * spec.bellBotR,
          ),
          new THREE.Vector3(
            ROCKET_TAIL_X - spec.length,
            cy + Math.cos(a2) * spec.bellBotR,
            cz + Math.sin(a2) * spec.bellBotR,
          ),
        );
      }
      for (let i = 0; i < meridians; i++) {
        const a = (i / meridians) * Math.PI * 2;
        pts.push(
          new THREE.Vector3(
            ROCKET_TAIL_X,
            cy + Math.cos(a) * spec.bellTopR,
            cz + Math.sin(a) * spec.bellTopR,
          ),
          new THREE.Vector3(
            ROCKET_TAIL_X - spec.length,
            cy + Math.cos(a) * spec.bellBotR,
            cz + Math.sin(a) * spec.bellBotR,
          ),
        );
      }
    }
    return pts;
  }
  // block: rectangular prism wireframe at tail.
  const w = spec.width / 2;
  const h = spec.height / 2;
  const x0 = ROCKET_TAIL_X;
  const x1 = ROCKET_TAIL_X - spec.length;
  const corners: [number, number][] = [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ];
  const pts: THREE.Vector3[] = [];
  // Front face (attached to body)
  for (let i = 0; i < 4; i++) {
    const [y1, z1] = corners[i];
    const [y2, z2] = corners[(i + 1) % 4];
    pts.push(new THREE.Vector3(x0, y1, z1), new THREE.Vector3(x0, y2, z2));
  }
  // Back face
  for (let i = 0; i < 4; i++) {
    const [y1, z1] = corners[i];
    const [y2, z2] = corners[(i + 1) % 4];
    pts.push(new THREE.Vector3(x1, y1, z1), new THREE.Vector3(x1, y2, z2));
  }
  // Connecting edges
  for (const [y, z] of corners) {
    pts.push(new THREE.Vector3(x0, y, z), new THREE.Vector3(x1, y, z));
  }
  return pts;
}

const Engine: React.FC<{ designIdx: number; opacity: number }> = ({
  designIdx,
  opacity,
}) => {
  const spec = ENGINE_DESIGNS[designIdx];
  const lines = useMemo(() => engineLines(spec), [spec]);
  if (opacity <= 0.001) return null;
  return (
    <group>
      {/* Solid black fill via geometry primitives appropriate to each kind. */}
      {spec.kind === "single" ? (
        <mesh
          rotation={[0, 0, Math.PI / 2]}
          position={[ROCKET_TAIL_X - spec.length / 2, 0, 0]}
        >
          <cylinderGeometry
            args={[spec.botR, spec.topR, spec.length, BODY_SEGS]}
          />
          <BlackFillMaterial opacity={opacity} />
        </mesh>
      ) : null}
      {spec.kind === "cluster"
        ? Array.from({ length: spec.count }).map((_, n) => {
            const theta = (n / spec.count) * Math.PI * 2 - Math.PI / 2;
            const cy = Math.cos(theta) * spec.ringR;
            const cz = Math.sin(theta) * spec.ringR;
            return (
              <mesh
                key={n}
                rotation={[0, 0, Math.PI / 2]}
                position={[ROCKET_TAIL_X - spec.length / 2, cy, cz]}
              >
                <cylinderGeometry
                  args={[spec.bellBotR, spec.bellTopR, spec.length, 16]}
                />
                <BlackFillMaterial opacity={opacity} />
              </mesh>
            );
          })
        : null}
      {spec.kind === "block" ? (
        <mesh position={[ROCKET_TAIL_X - spec.length / 2, 0, 0]}>
          <boxGeometry args={[spec.length, spec.height, spec.width]} />
          <BlackFillMaterial opacity={opacity} />
        </mesh>
      ) : null}
      <Wireframe points={lines} opacity={opacity} />
    </group>
  );
};

// =============================================================================
// Exhaust plume — prism-style continuous slices, unchanged from before.
// =============================================================================

const PLUME_VERTEX_SHADER = `
attribute float aPhase;
attribute float aAngle;
uniform float uStartX;
uniform float uEndX;
uniform float uStartR;
uniform float uEndR;
uniform float uTime;
uniform float uSpeed;
varying float vT;
void main() {
  float t = fract(aPhase + uTime * uSpeed);
  vT = t;
  float x = mix(uStartX, uEndX, t);
  float r = mix(uStartR, uEndR, t);
  vec3 p = vec3(x, cos(aAngle) * r, sin(aAngle) * r);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const PLUME_FRAGMENT_SHADER = `
varying float vT;
uniform float uOpacityMul;
void main() {
  float fadeIn = smoothstep(0.0, 0.08, vT);
  float fadeOut = 1.0 - smoothstep(0.8, 1.0, vT);
  float bright = (1.0 - vT) * (1.0 - vT);
  float a = bright * fadeIn * fadeOut * uOpacityMul;
  gl_FragColor = vec4(1.0, 1.0, 1.0, a);
}
`;

interface PlumeLayerProps {
  sliceCount: number;
  segs: number;
  startX: number;
  endX: number;
  startR: number;
  endR: number;
  speed: number;
  opacity: number;
  frame: number;
}

const PlumeLayer: React.FC<PlumeLayerProps> = ({
  sliceCount,
  segs,
  startX,
  endX,
  startR,
  endR,
  speed,
  opacity,
  frame,
}) => {
  const { pos, phase, angle } = useMemo(() => {
    const posArr: number[] = [];
    const phaseArr: number[] = [];
    const angleArr: number[] = [];
    for (let i = 0; i < sliceCount; i++) {
      const p = i / sliceCount;
      for (let j = 0; j < segs; j++) {
        const a1 = (j / segs) * Math.PI * 2;
        const a2 = ((j + 1) / segs) * Math.PI * 2;
        posArr.push(0, 0, 0, 0, 0, 0);
        phaseArr.push(p, p);
        angleArr.push(a1, a2);
      }
    }
    return {
      pos: new Float32Array(posArr),
      phase: new Float32Array(phaseArr),
      angle: new Float32Array(angleArr),
    };
  }, [sliceCount, segs]);

  return (
    <lineSegments renderOrder={5}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[pos, 3]} />
        <bufferAttribute attach="attributes-aPhase" args={[phase, 1]} />
        <bufferAttribute attach="attributes-aAngle" args={[angle, 1]} />
      </bufferGeometry>
      <shaderMaterial
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        vertexShader={PLUME_VERTEX_SHADER}
        fragmentShader={PLUME_FRAGMENT_SHADER}
        uniforms={{
          uStartX: { value: startX },
          uEndX: { value: endX },
          uStartR: { value: startR },
          uEndR: { value: endR },
          uTime: { value: frame },
          uSpeed: { value: speed },
          uOpacityMul: { value: opacity },
        }}
      />
    </lineSegments>
  );
};

const Exhaust: React.FC<{ frame: number; plumeStartX: number }> = ({
  frame,
  plumeStartX,
}) => (
  <>
    <PlumeLayer
      frame={frame}
      sliceCount={18}
      segs={20}
      startX={plumeStartX - 0.02}
      endX={plumeStartX - 4.5}
      startR={ROCKET_R * 0.55}
      endR={ROCKET_R * 0.35}
      speed={1 / 216}
      opacity={1.6}
    />
    <PlumeLayer
      frame={frame}
      sliceCount={28}
      segs={24}
      startX={plumeStartX - 0.02}
      endX={plumeStartX - 7.5}
      startR={ROCKET_R * 0.95}
      endR={ROCKET_R * 1.7}
      speed={1 / 420}
      opacity={0.55}
    />
  </>
);

// =============================================================================
// Fins — 4 designs, 3 fins around the body. Each fin is a flat polygon plate.
// =============================================================================

type FinShape = [number, number][];

const FIN_DESIGNS: FinShape[] = [
  // 0: classic back-swept triangle
  [
    [0.05, 0],
    [0.75, 0],
    [-0.1, 0.6],
  ],
  // 1: trapezoidal delta
  [
    [0.05, 0],
    [0.7, 0],
    [0.45, 0.55],
    [-0.05, 0.55],
  ],
  // 2: long thin angular
  [
    [0.05, 0],
    [0.55, 0],
    [-0.35, 0.65],
  ],
  // 3: stepped / split swept
  [
    [0.05, 0],
    [0.85, 0],
    [0.45, 0.4],
    [0.25, 0.4],
    [-0.05, 0.7],
  ],
];

function finShape(design: FinShape): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(design[0][0], design[0][1]);
  for (let i = 1; i < design.length; i++) shape.lineTo(design[i][0], design[i][1]);
  shape.closePath();
  return shape;
}

function finOutlineLocal(design: FinShape): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < design.length; i++) {
    const [u1, v1] = design[i];
    const [u2, v2] = design[(i + 1) % design.length];
    pts.push(new THREE.Vector3(u1, v1, 0), new THREE.Vector3(u2, v2, 0));
  }
  return pts;
}

const FIN_THETAS = [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6];

const Fin: React.FC<{ designIdx: number; theta: number; opacity: number }> = ({
  designIdx,
  theta,
  opacity,
}) => {
  const { shape, lines } = useMemo(() => {
    const design = FIN_DESIGNS[designIdx];
    return { shape: finShape(design), lines: finOutlineLocal(design) };
  }, [designIdx]);
  return (
    // Translate to the rocket tail; rotate around X to position the fin at
    // angle theta; then translate outward by ROCKET_R so v=0 sits on the body.
    <group position={[ROCKET_TAIL_X, 0, 0]} rotation={[theta, 0, 0]}>
      <group position={[0, ROCKET_R, 0]}>
        <mesh>
          <shapeGeometry args={[shape]} />
          <BlackFillMaterial doubleSide opacity={opacity} />
        </mesh>
        <Wireframe points={lines} opacity={opacity} />
      </group>
    </group>
  );
};

const FinSet: React.FC<{ designIdx: number; opacity: number }> = ({
  designIdx,
  opacity,
}) => {
  if (opacity <= 0.001) return null;
  return (
    <>
      {FIN_THETAS.map((theta, i) => (
        <Fin key={i} designIdx={designIdx} theta={theta} opacity={opacity} />
      ))}
    </>
  );
};

// =============================================================================
// Mini-selectors — one per part category. Each is a small strip of icons
// (only that category's options) with a focus marker that highlights the
// currently-selected option. Each is attached to its rocket part via a 2D
// dashed callout (PartCallouts overlay below), matching the arrow style from
// the keynote scene.
// =============================================================================

const MINI_SLOT_W = 1.1;
const MINI_SLOT_H = 1.2;

function rectLines(w: number, h: number): THREE.Vector3[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    new THREE.Vector3(-hw, -hh, 0), new THREE.Vector3(hw, -hh, 0),
    new THREE.Vector3(hw, -hh, 0), new THREE.Vector3(hw, hh, 0),
    new THREE.Vector3(hw, hh, 0), new THREE.Vector3(-hw, hh, 0),
    new THREE.Vector3(-hw, hh, 0), new THREE.Vector3(-hw, -hh, 0),
  ];
}

function centeredOutlineLines(
  pts: [number, number][],
  fitW: number,
  fitH: number,
): THREE.Vector3[] {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const w = maxX - minX;
  const h = maxY - minY;
  const scale = Math.min(fitW / Math.max(0.001, w), fitH / Math.max(0.001, h));
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    out.push(
      new THREE.Vector3((x1 - cx) * scale, (y1 - cy) * scale, 0),
      new THREE.Vector3((x2 - cx) * scale, (y2 - cy) * scale, 0),
    );
  }
  return out;
}

function iconLinesForOption(
  option: PartOption,
  fitW: number,
  fitH: number,
): THREE.Vector3[] {
  if (option.category === "fin") {
    return centeredOutlineLines(FIN_DESIGNS[option.designIdx], fitW, fitH);
  }
  if (option.category === "fairing") {
    const spec = FAIRING_DESIGNS[option.designIdx];
    const profilePts: [number, number][] = [];
    for (const [u, r] of spec.profile) profilePts.push([u, r]);
    for (let i = spec.profile.length - 1; i >= 0; i--) {
      const [u, r] = spec.profile[i];
      profilePts.push([u, -r]);
    }
    return centeredOutlineLines(profilePts, fitW, fitH);
  }
  const spec = ENGINE_DESIGNS[option.designIdx];
  if (spec.kind === "single") {
    return centeredOutlineLines(
      [
        [0, spec.topR],
        [spec.length, spec.botR],
        [spec.length, -spec.botR],
        [0, -spec.topR],
      ],
      fitW,
      fitH,
    );
  }
  if (spec.kind === "block") {
    return centeredOutlineLines(
      [
        [0, spec.height / 2],
        [spec.length, spec.height / 2],
        [spec.length, -spec.height / 2],
        [0, -spec.height / 2],
      ],
      fitW,
      fitH,
    );
  }
  // cluster — three small trapezoids side by side.
  const segments: THREE.Vector3[] = [];
  const trapH = spec.length;
  const gap = spec.bellBotR * 0.4;
  const totalW = 3 * (2 * spec.bellBotR) + 2 * gap;
  const fitScale = Math.min(fitW / totalW, fitH / trapH) * 0.95;
  for (let i = 0; i < 3; i++) {
    const offsetX = (i - 1) * (2 * spec.bellBotR + gap);
    const trap: [number, number][] = [
      [offsetX - spec.bellTopR, -trapH / 2],
      [offsetX + spec.bellTopR, -trapH / 2],
      [offsetX + spec.bellBotR, trapH / 2],
      [offsetX - spec.bellBotR, trapH / 2],
    ];
    for (let k = 0; k < trap.length; k++) {
      const [x1, y1] = trap[k];
      const [x2, y2] = trap[(k + 1) % trap.length];
      segments.push(
        new THREE.Vector3(x1 * fitScale, y1 * fitScale, 0),
        new THREE.Vector3(x2 * fitScale, y2 * fitScale, 0),
      );
    }
  }
  return segments;
}

interface MiniSelectorProps {
  category: PartCategory;
  count: number; // number of options in this category
  selectedF: number; // fractional selected index (animates during transition)
  position: [number, number, number];
}

const MiniSelector: React.FC<MiniSelectorProps> = ({
  category,
  count,
  selectedF,
  position,
}) => {
  const iconFitW = MINI_SLOT_W * 0.72;
  const iconFitH = MINI_SLOT_H * 0.72;
  const icons = useMemo(() => {
    return Array.from({ length: count }).map((_, i) =>
      iconLinesForOption({ category, designIdx: i }, iconFitW, iconFitH),
    );
  }, [category, count, iconFitW, iconFitH]);
  const focusBox = useMemo(
    () => rectLines(MINI_SLOT_W * 0.95, MINI_SLOT_H * 0.95),
    [],
  );
  const totalWidth = (count - 1) * MINI_SLOT_W;
  // Rail line spanning the entire selector width — visual track for the focus
  // marker. Half-slot padding on each end.
  const railHalf = totalWidth / 2 + MINI_SLOT_W * 0.5;
  return (
    <group position={position}>
      {/* Track rails top/bottom — same dashed-style aesthetic as the rest. */}
      <Wireframe
        points={[
          new THREE.Vector3(-railHalf, MINI_SLOT_H * 0.55, 0),
          new THREE.Vector3(railHalf, MINI_SLOT_H * 0.55, 0),
        ]}
        opacity={0.35}
      />
      <Wireframe
        points={[
          new THREE.Vector3(-railHalf, -MINI_SLOT_H * 0.55, 0),
          new THREE.Vector3(railHalf, -MINI_SLOT_H * 0.55, 0),
        ]}
        opacity={0.35}
      />
      {/* Options laid out left-to-right, centered around x=0. */}
      {icons.map((pts, i) => {
        const x = i * MINI_SLOT_W - totalWidth / 2;
        const focusDist = Math.abs(i - selectedF);
        const focus = Math.max(0, 1 - focusDist);
        const opacity = 0.35 + focus * 0.65;
        return (
          <group key={i} position={[x, 0, 0]}>
            <Wireframe points={pts} opacity={opacity} />
          </group>
        );
      })}
      {/* Focus frame slides smoothly to the currently-selected slot. */}
      <group position={[selectedF * MINI_SLOT_W - totalWidth / 2, 0, 0]}>
        <Wireframe points={focusBox} opacity={1} />
      </group>
    </group>
  );
};

// Mini-selector 3D positions and the rocket-part anchor each callout points
// to. The anchor is in world coords, on the actual rocket part being labelled.
const MINI_SELECTOR_LAYOUT: {
  category: PartCategory;
  count: number;
  selectorPos: [number, number, number];
  anchor: [number, number, number];
}[] = [
  {
    category: "fairing",
    count: FAIRING_DESIGNS.length,
    selectorPos: [2.3, 2.1, 0],
    anchor: [ROCKET_BODY_END_X + 0.5, ROCKET_R * 0.4, 0],
  },
  {
    category: "fin",
    count: FIN_DESIGNS.length,
    selectorPos: [0.4, -2.4, 0],
    anchor: [ROCKET_TAIL_X + 0.3, -ROCKET_R * 1.4, 0],
  },
  {
    category: "engine",
    count: ENGINE_DESIGNS.length,
    selectorPos: [-4.6, -2.2, 0],
    anchor: [ROCKET_TAIL_X - 0.2, -ROCKET_R * 0.3, 0],
  },
];

// =============================================================================
// Camera — two modes selectable via the `cameraMode` prop:
//   "isometric"   — orthographic, locked, equal angles to each world axis
//   "perspective" — the original 3/4 perspective view with subtle bob/sway
// Both modes share cameraStateAt() so CameraRig and the 2D callout projector
// stay in sync.
// =============================================================================

type CameraMode = "isometric" | "perspective";

// Isometric (orthographic) — (k, k, k) looking at origin makes equal angles
// with every world axis.
const ISO_CAM_BASE = new THREE.Vector3(12, 12, 12);
const ISO_CAM_LOOK = new THREE.Vector3(0, 0, 0);
const ISO_ZOOM = 110;

// Perspective — the original 3/4 view with a small loopable bob/sway so the
// scene doesn't feel completely static.
const PERSP_CAM_BASE = new THREE.Vector3(4, 4, 17);
const PERSP_CAM_LOOK = new THREE.Vector3(0, -0.5, 0);
const PERSP_FOV = 32;

function cameraStateAt(
  loopT: number,
  mode: CameraMode,
): { position: THREE.Vector3; lookAt: THREE.Vector3 } {
  if (mode === "isometric") {
    return { position: ISO_CAM_BASE.clone(), lookAt: ISO_CAM_LOOK };
  }
  const bobY = Math.sin(loopT * Math.PI * 2) * 0.4;
  const swayX = Math.cos(loopT * Math.PI * 2) * 0.25;
  return {
    position: new THREE.Vector3(
      PERSP_CAM_BASE.x + swayX,
      PERSP_CAM_BASE.y + bobY,
      PERSP_CAM_BASE.z,
    ),
    lookAt: PERSP_CAM_LOOK,
  };
}

const CameraRig: React.FC<{ frame: number; mode: CameraMode }> = ({
  frame,
  mode,
}) => {
  const { camera } = useThree();
  const loopT = (frame % LOOP_FRAMES) / LOOP_FRAMES;
  const { position, lookAt } = cameraStateAt(loopT, mode);
  camera.position.copy(position);
  camera.lookAt(lookAt);
  if (camera instanceof THREE.OrthographicCamera) {
    camera.zoom = ISO_ZOOM;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
  return null;
};

// =============================================================================
// Scene
// =============================================================================

// Engine attachment X — used to position the exhaust plume so it emerges from
// behind whichever engine is active.
function engineTailX(designIdx: number): number {
  const spec = ENGINE_DESIGNS[designIdx];
  return ROCKET_TAIL_X - spec.length;
}

const Scene: React.FC<{ cameraMode: CameraMode }> = ({ cameraMode }) => {
  const frame = useCurrentFrame();
  const loopT = (frame % LOOP_FRAMES) / LOOP_FRAMES;

  const stepFloat = loopT * TIMELINE_LENGTH;
  const intIdx = Math.floor(stepFloat);
  const cycleT = stepFloat - intIdx;
  const currentIdx =
    ((intIdx % TIMELINE_LENGTH) + TIMELINE_LENGTH) % TIMELINE_LENGTH;
  const nextIdx = (currentIdx + 1) % TIMELINE_LENGTH;

  const slideProgress = interpolate(cycleT, [SLIDE_START, 1.0], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });

  // Sequential transition for the ONE category that's changing in this cycle:
  // the old element fades out (70ms) THEN the new fades in (130ms). The other
  // categories stay at their previous design at full opacity.
  const FADE_OUT_MS = 70;
  const FADE_IN_MS = 130;
  const cycleMs = SECONDS_PER_STOP * 1000;
  const fadeOutEnd = SLIDE_START + FADE_OUT_MS / cycleMs;
  const fadeInEnd = fadeOutEnd + FADE_IN_MS / cycleMs;
  const oldOpacity = interpolate(cycleT, [SLIDE_START, fadeOutEnd], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const newOpacity = interpolate(cycleT, [fadeOutEnd, fadeInEnd], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const changing = PART_TIMELINE[nextIdx].category;
  const oldState = steadyStateAt(currentIdx);
  const newState = steadyStateAt(nextIdx);

  // Plume origin tracks the engine tail. During an engine swap, follow the
  // currently-dominant choice (whichever has the higher opacity).
  const activeEngine =
    changing === "engine" && newOpacity > 0.5 ? newState.engine : oldState.engine;
  const plumeStartX = engineTailX(activeEngine);

  const rocketBob = Math.sin(loopT * Math.PI * 4) * 0.08;

  return (
    <>
      <CameraRig frame={frame} mode={cameraMode} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[10, 15, 10]} intensity={0.5} />

      <Stars frame={frame} />

      <group position={[0, rocketBob, 0]}>
        <Exhaust frame={frame} plumeStartX={plumeStartX} />

        <RocketBody />

        {/* Fairing */}
        {changing === "fairing" ? (
          <>
            <Fairing designIdx={oldState.fairing} opacity={oldOpacity} />
            <Fairing designIdx={newState.fairing} opacity={newOpacity} />
          </>
        ) : (
          <Fairing designIdx={oldState.fairing} opacity={1} />
        )}

        {/* Engine */}
        {changing === "engine" ? (
          <>
            <Engine designIdx={oldState.engine} opacity={oldOpacity} />
            <Engine designIdx={newState.engine} opacity={newOpacity} />
          </>
        ) : (
          <Engine designIdx={oldState.engine} opacity={1} />
        )}

        {/* Fins */}
        {changing === "fin" ? (
          <>
            <FinSet designIdx={oldState.fin} opacity={oldOpacity} />
            <FinSet designIdx={newState.fin} opacity={newOpacity} />
          </>
        ) : (
          <FinSet designIdx={oldState.fin} opacity={1} />
        )}
      </group>

      {/* Mini-selectors — each highlights its own current selection. The
          selector for the changing category slides its focus marker smoothly
          from the old design to the new one during the slide phase. */}
      {MINI_SELECTOR_LAYOUT.map(({ category, count, selectorPos }) => {
        const oldIdx = oldState[category];
        const newIdx = newState[category];
        const selectedF =
          changing === category
            ? oldIdx + (newIdx - oldIdx) * slideProgress
            : oldIdx;
        return (
          <MiniSelector
            key={category}
            category={category}
            count={count}
            selectedF={selectedF}
            position={selectorPos}
          />
        );
      })}
    </>
  );
};

// =============================================================================
// 2D overlay — dashed callout lines from each mini-selector to its rocket
// part, projected through the same camera the 3D scene uses. Same line style
// as the keynote scene's layer labels.
// =============================================================================

function makeProjector(
  width: number,
  height: number,
  loopT: number,
  mode: CameraMode,
) {
  let cam: THREE.OrthographicCamera | THREE.PerspectiveCamera;
  if (mode === "isometric") {
    // Match the orthographic frustum R3F sets up for ThreeCanvas — left/right
    // span the canvas width, top/bottom the canvas height.
    const ortho = new THREE.OrthographicCamera(
      -width / 2,
      width / 2,
      height / 2,
      -height / 2,
      0.1,
      1000,
    );
    ortho.zoom = ISO_ZOOM;
    cam = ortho;
  } else {
    cam = new THREE.PerspectiveCamera(PERSP_FOV, width / height, 0.1, 1000);
  }
  const { position, lookAt } = cameraStateAt(loopT, mode);
  cam.position.copy(position);
  cam.lookAt(lookAt);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return (x: number, y: number, z: number) => {
    const p = new THREE.Vector3(x, y, z).project(cam);
    return {
      x: ((p.x + 1) * width) / 2,
      y: ((1 - p.y) * height) / 2,
    };
  };
}

const PartCallouts: React.FC<{ cameraMode: CameraMode }> = ({ cameraMode }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const loopT = (frame % LOOP_FRAMES) / LOOP_FRAMES;
  const project = makeProjector(width, height, loopT, cameraMode);
  const rocketBob = Math.sin(loopT * Math.PI * 4) * 0.08;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg width={width} height={height} style={{ position: "absolute", inset: 0 }}>
        {MINI_SELECTOR_LAYOUT.map(({ category, selectorPos, anchor }) => {
          // Rocket parts bob with rocketBob; selectors sit in world coords
          // outside the bobbing group.
          const a = project(anchor[0], anchor[1] + rocketBob, anchor[2]);
          // Attach to the selector's TOP or BOTTOM edge — whichever side
          // sits closer (in 2D) to the part anchor. Top/bottom of the strip
          // are MINI_SLOT_H/2 above/below the selector center in world Y.
          const halfH = MINI_SLOT_H * 0.55;
          const topEdge = project(
            selectorPos[0],
            selectorPos[1] + halfH,
            selectorPos[2],
          );
          const botEdge = project(
            selectorPos[0],
            selectorPos[1] - halfH,
            selectorPos[2],
          );
          const distTop = Math.hypot(a.x - topEdge.x, a.y - topEdge.y);
          const distBot = Math.hypot(a.x - botEdge.x, a.y - botEdge.y);
          const edge = distTop < distBot ? topEdge : botEdge;
          return (
            <line
              key={category}
              x1={a.x}
              y1={a.y}
              x2={edge.x}
              y2={edge.y}
              stroke="rgba(255,255,255,0.55)"
              strokeWidth={1.2}
              strokeDasharray="6 6"
            />
          );
        })}
      </svg>
    </AbsoluteFill>
  );
};

// =============================================================================
// Composition export
// =============================================================================

export const rocketSchema = z.object({
  cameraMode: z
    .enum(["isometric", "perspective"])
    .default("isometric")
    .describe(
      "isometric: orthographic, locked, equal-angle iso view. perspective: original 3/4 perspective with bob/sway.",
    ),
});
export type RocketSceneProps = z.infer<typeof rocketSchema>;

export const RocketScene: React.FC<RocketSceneProps> = ({ cameraMode }) => {
  const { width, height } = useVideoConfig();
  const isIso = cameraMode === "isometric";
  return (
    <AbsoluteFill style={{ backgroundColor: "#000000" }}>
      {/* Re-key on cameraMode so R3F cleanly swaps the camera type — switching
          a Canvas's `orthographic` prop at runtime isn't supported. */}
      <ThreeCanvas
        key={cameraMode}
        width={width}
        height={height}
        camera={
          isIso
            ? {
                position: [ISO_CAM_BASE.x, ISO_CAM_BASE.y, ISO_CAM_BASE.z],
                zoom: ISO_ZOOM,
                near: 0.1,
                far: 1000,
              }
            : {
                position: [
                  PERSP_CAM_BASE.x,
                  PERSP_CAM_BASE.y,
                  PERSP_CAM_BASE.z,
                ],
                fov: PERSP_FOV,
                near: 0.1,
                far: 1000,
              }
        }
        orthographic={isIso}
      >
        <Scene cameraMode={cameraMode} />
      </ThreeCanvas>
      <PartCallouts cameraMode={cameraMode} />
    </AbsoluteFill>
  );
};

export { LOOP_FRAMES as ROCKET_LOOP_FRAMES };
