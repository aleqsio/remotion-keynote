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

// Loop: 4 fin designs × 2s each (1.4s stopped + 0.6s slide) = 8s.
const FIN_COUNT = 4;
const SECONDS_PER_STOP = 2.0;
const LOOP_FRAMES = Math.round(60 * SECONDS_PER_STOP * FIN_COUNT);
const SLIDE_START = 0.7; // fraction of each cycle at which the slide begins

// =============================================================================
// Wireframe primitive — same look as the rest of the project.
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

// =============================================================================
// Star field — small "+"-shaped white sparks scrolling in -X to simulate the
// rocket flying forward through space.
// =============================================================================

const STAR_COUNT = 220;
const STAR_REGION = { x: 60, y: 28, z: 30 };
const STAR_SPEED = 0.06; // world units per frame

interface Star {
  x: number;
  y: number;
  z: number;
  size: number;
}

function seededStars(): Star[] {
  // Deterministic pseudo-random distribution so the field is stable across
  // renders (BufferGeometry is rebuilt each frame; positions must be steady).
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
      // Wrap into [-STAR_REGION.x/2, STAR_REGION.x/2)
      let x = s.x + offset;
      const w = STAR_REGION.x;
      x = ((((x + w / 2) % w) + w) % w) - w / 2;
      const r = s.size;
      // "+" shape (two short line segments)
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
// Rocket body — horizontal cylinder (long axis = X), nose at +X, tail at -X.
// =============================================================================

const ROCKET_R = 0.42;
const ROCKET_BODY_L = 2.6;
const ROCKET_NOSE_L = 1.1;
const ROCKET_TAIL_X = -ROCKET_BODY_L / 2;
const ROCKET_BODY_END_X = ROCKET_BODY_L / 2;
const ROCKET_NOSE_X = ROCKET_BODY_END_X + ROCKET_NOSE_L;

function rocketBodyLines(): THREE.Vector3[] {
  const R = ROCKET_R;
  const segs = 24;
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
  // Longitudinal guides
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(ROCKET_TAIL_X, Math.cos(a) * R, Math.sin(a) * R),
      new THREE.Vector3(ROCKET_BODY_END_X, Math.cos(a) * R, Math.sin(a) * R),
    );
  }
  // Nose cone ribs
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(ROCKET_BODY_END_X, Math.cos(a) * R, Math.sin(a) * R),
      new THREE.Vector3(ROCKET_NOSE_X, 0, 0),
    );
  }
  // Banding rings near each end of the body
  for (const xb of [ROCKET_TAIL_X + 0.5, ROCKET_BODY_END_X - 0.5]) {
    ring(xb, R * 1.01);
  }
  // Porthole on the upper side of the body
  const winR = 0.13;
  const winX = ROCKET_BODY_END_X - 0.85;
  for (let i = 0; i < segs; i++) {
    const a1 = (i / segs) * Math.PI * 2;
    const a2 = ((i + 1) / segs) * Math.PI * 2;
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

// =============================================================================
// Exhaust plume — same per-slice phase-offset trick as the prism in
// Composition.tsx, but the slices are circle rings travelling in -X from the
// rocket tail. The slices' bounds (start/end position and radius) are fixed
// uniforms; geometry just stores per-vertex (phase, angle). A new ring
// continuously emerges at the engine as a previous one dissipates downstream.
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
  // Soft spawn/despawn so slices don't pop in/out at the bounds.
  float fadeIn = smoothstep(0.0, 0.08, vT);
  float fadeOut = 1.0 - smoothstep(0.8, 1.0, vT);
  // Brightness ramp — bright near the engine, fading downstream.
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

const Exhaust: React.FC<{ frame: number }> = ({ frame }) => (
  <>
    {/* Inner hot core — narrower, brighter, shorter. */}
    <PlumeLayer
      frame={frame}
      sliceCount={18}
      segs={20}
      startX={ROCKET_TAIL_X - 0.02}
      endX={ROCKET_TAIL_X - 4.5}
      startR={ROCKET_R * 0.55}
      endR={ROCKET_R * 0.35}
      speed={1 / 36}
      opacity={1.6}
    />
    {/* Outer plume — wider, softer, extends further back. */}
    <PlumeLayer
      frame={frame}
      sliceCount={28}
      segs={24}
      startX={ROCKET_TAIL_X - 0.02}
      endX={ROCKET_TAIL_X - 7.5}
      startR={ROCKET_R * 0.95}
      endR={ROCKET_R * 1.7}
      speed={1 / 70}
      opacity={0.55}
    />
  </>
);

// =============================================================================
// Fin designs — each defined by a closed (u, v) outline. u runs along the
// rocket body axis (positive forward); v is radial distance from the body
// surface (v=0 attaches to the body, v>0 extends outward).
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

// Convert a fin outline into 3D line segments at the rocket tail, oriented at
// `theta` radians around the rocket axis (X).
function finOutlineAt(
  design: FinShape,
  theta: number,
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const project = (u: number, v: number) =>
    new THREE.Vector3(ROCKET_TAIL_X + u, c * (ROCKET_R + v), s * (ROCKET_R + v));
  for (let i = 0; i < design.length; i++) {
    const [u1, v1] = design[i];
    const [u2, v2] = design[(i + 1) % design.length];
    pts.push(project(u1, v1));
    pts.push(project(u2, v2));
  }
  return pts;
}

// 3 fins around the body (every 120°). Theta = -90° puts one fin pointing
// straight down (anchor), then the other two angled up-left/up-right.
const FIN_THETAS = [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6];

const FinSet: React.FC<{ designIndex: number; opacity: number }> = ({
  designIndex,
  opacity,
}) => {
  const points = useMemo(() => {
    const design = FIN_DESIGNS[designIndex];
    const pts: THREE.Vector3[] = [];
    for (const theta of FIN_THETAS) {
      pts.push(...finOutlineAt(design, theta));
    }
    return pts;
  }, [designIndex]);
  if (opacity <= 0.001) return null;
  return <Wireframe points={points} opacity={opacity} />;
};

// =============================================================================
// Selector carousel — a horizontal strip of fin "preview cards" sliding
// through a fixed focus frame. The currently-centered preview matches the
// rocket's active fin design. The strip is rendered with multiple full cycles
// of FIN_COUNT designs on both sides of center so wrap-around designs are
// always visible — the first options appear after the last as the carousel
// approaches the end of the loop.
// =============================================================================

const SELECTOR_Y = -2.6;
const SLOT_W = 1.7;
const SLOT_H = 1.3;
const ICON_SCALE = 1.0;
// Five full cycles of designs (one centered, two on each side) — guarantees
// upcoming designs are visible past the focus at every moment of the loop.
const STRIP_CYCLES = 5;
const STRIP_COUNT = STRIP_CYCLES * FIN_COUNT;
// Place the center of the strip on a slot whose index ≡ 0 (mod FIN_COUNT) so
// design 0 sits at x=0 when offset=0.
const CENTER_IDX = Math.floor(STRIP_CYCLES / 2) * FIN_COUNT;
// Icons further than EDGE_FADE_NEAR from the focus start fading out, hitting
// zero at EDGE_FADE_FAR — so the strip feels bounded rather than infinite.
const EDGE_FADE_NEAR = SLOT_W * 2.2;
const EDGE_FADE_FAR = SLOT_W * 4.0;

function rectLines(w: number, h: number): THREE.Vector3[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    new THREE.Vector3(-hw, -hh, 0),
    new THREE.Vector3(hw, -hh, 0),
    new THREE.Vector3(hw, -hh, 0),
    new THREE.Vector3(hw, hh, 0),
    new THREE.Vector3(hw, hh, 0),
    new THREE.Vector3(-hw, hh, 0),
    new THREE.Vector3(-hw, hh, 0),
    new THREE.Vector3(-hw, -hh, 0),
  ];
}

function finIconLines(design: FinShape, scale: number): THREE.Vector3[] {
  // Center the icon: compute bbox and translate so it sits centered at origin,
  // then scale to fit in the slot.
  let minU = Infinity,
    maxU = -Infinity,
    minV = Infinity,
    maxV = -Infinity;
  for (const [u, v] of design) {
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < design.length; i++) {
    const [u1, v1] = design[i];
    const [u2, v2] = design[(i + 1) % design.length];
    pts.push(
      new THREE.Vector3((u1 - cu) * scale, (v1 - cv) * scale, 0),
      new THREE.Vector3((u2 - cu) * scale, (v2 - cv) * scale, 0),
    );
  }
  return pts;
}

const SelectorStrip: React.FC<{
  offsetX: number;
  currentIdx: number;
}> = ({ offsetX, currentIdx }) => {
  const icons = useMemo(() => {
    return Array.from({ length: STRIP_COUNT }).map((_, i) => {
      const designIdx = ((i % FIN_COUNT) + FIN_COUNT) % FIN_COUNT;
      const slotX = (i - CENTER_IDX) * SLOT_W;
      const points = finIconLines(FIN_DESIGNS[designIdx], ICON_SCALE);
      return { slotX, designIdx, points };
    });
  }, []);
  const focusBox = useMemo(() => rectLines(SLOT_W * 0.95, SLOT_H), []);
  return (
    <group position={[0, SELECTOR_Y, 0]}>
      {/* Focus frame stays at world x=0; highlights whichever icon is
          centered. */}
      <Wireframe points={focusBox} opacity={0.9} />
      {/* Sliding strip of icons. The whole strip translates; individual icons
          stay at fixed local positions. */}
      <group position={[offsetX, 0, 0]}>
        {icons.map((icon, i) => {
          // worldX = slotX + offsetX. The closer to 0, the more focused.
          const worldX = icon.slotX + offsetX;
          const absX = Math.abs(worldX);
          const dist = absX / SLOT_W;
          const focus = Math.max(0, 1 - dist);
          const baseOpacity = 0.35 + focus * 0.65;
          const isCurrent = icon.designIdx === currentIdx && dist < 0.6;
          // Edge falloff: icons drifting outside the visible track fade so
          // the strip feels bounded, even though it cycles through wrap-around
          // designs continuously.
          const edge = interpolate(
            absX,
            [EDGE_FADE_NEAR, EDGE_FADE_FAR],
            [1, 0],
            { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
          );
          if (edge <= 0.001) return null;
          return (
            <group key={i} position={[icon.slotX, 0, 0]}>
              <Wireframe
                points={icon.points}
                opacity={(isCurrent ? 1 : baseOpacity) * edge}
              />
            </group>
          );
        })}
      </group>
      {/* Subtle baseline rails above/below the strip to make it feel like a
          UI track. */}
      <group position={[0, -SLOT_H / 2 - 0.15, 0]}>
        <Wireframe
          points={[
            new THREE.Vector3(-6, 0, 0),
            new THREE.Vector3(6, 0, 0),
          ]}
          opacity={0.4}
        />
      </group>
      <group position={[0, SLOT_H / 2 + 0.15, 0]}>
        <Wireframe
          points={[
            new THREE.Vector3(-6, 0, 0),
            new THREE.Vector3(6, 0, 0),
          ]}
          opacity={0.4}
        />
      </group>
    </group>
  );
};

// =============================================================================
// Camera — fixed angle that frames the rocket and selector, with a subtle
// loopable bob so the scene doesn't feel completely static.
// =============================================================================

const CAM_BASE = new THREE.Vector3(4, 4, 17);
const CAM_LOOK = new THREE.Vector3(0, -0.5, 0);

const CameraRig: React.FC<{ frame: number }> = ({ frame }) => {
  const { camera } = useThree();
  const loopT = (frame % LOOP_FRAMES) / LOOP_FRAMES;
  // Tiny bob: ±0.4 vertical, ±0.25 horizontal sway — keeps the camera alive.
  const bobY = Math.sin(loopT * Math.PI * 2) * 0.4;
  const swayX = Math.cos(loopT * Math.PI * 2) * 0.25;
  camera.position.set(CAM_BASE.x + swayX, CAM_BASE.y + bobY, CAM_BASE.z);
  camera.lookAt(CAM_LOOK);
  camera.updateMatrixWorld();
  return null;
};

// =============================================================================
// Scene
// =============================================================================

const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const loopT = (frame % LOOP_FRAMES) / LOOP_FRAMES;

  // Continuous index that moves through the carousel: integer part = current
  // fin design; fractional part = progress through the current cycle.
  const stepFloat = loopT * FIN_COUNT;
  const intIdx = Math.floor(stepFloat);
  const cycleT = stepFloat - intIdx;
  const currentIdx = ((intIdx % FIN_COUNT) + FIN_COUNT) % FIN_COUNT;
  const nextIdx = (currentIdx + 1) % FIN_COUNT;

  // Slide animation: stopped on `currentIdx` for [0, SLIDE_START), then eases
  // one slot to `nextIdx` between SLIDE_START and 1.
  const slideProgress = interpolate(cycleT, [SLIDE_START, 1.0], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const selectorOffsetX = -(intIdx + slideProgress) * SLOT_W;

  // Rocket fin cross-fade — old fades out, new fades in, in lockstep with
  // the slide so the swap visually corresponds to the carousel landing.
  const oldFinOpacity = interpolate(cycleT, [SLIDE_START, 1.0], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const newFinOpacity = 1 - oldFinOpacity;

  // Subtle hover bob on the rocket itself.
  const rocketBob = Math.sin(loopT * Math.PI * 4) * 0.08;

  const bodyPts = useMemo(() => rocketBodyLines(), []);

  return (
    <>
      <CameraRig frame={frame} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[10, 15, 10]} intensity={0.5} />

      {/* Star field sits behind the rocket. */}
      <Stars frame={frame} />

      {/* Rocket — body stays put; fins cross-fade as the design swaps.
          Exhaust plume rides the bob so it stays anchored to the engine. */}
      <group position={[0, rocketBob, 0]}>
        <Exhaust frame={frame} />
        <Wireframe points={bodyPts} />
        <FinSet designIndex={currentIdx} opacity={oldFinOpacity} />
        <FinSet designIndex={nextIdx} opacity={newFinOpacity} />
      </group>

      {/* Selector carousel below. */}
      <SelectorStrip
        offsetX={selectorOffsetX}
        currentIdx={oldFinOpacity > 0.5 ? currentIdx : nextIdx}
      />
    </>
  );
};

// =============================================================================
// Composition export
// =============================================================================

export const rocketSchema = z.object({});
export type RocketSceneProps = z.infer<typeof rocketSchema>;

export const RocketScene: React.FC<RocketSceneProps> = () => {
  const { width, height } = useVideoConfig();
  return (
    <AbsoluteFill style={{ backgroundColor: "#000000" }}>
      <ThreeCanvas
        width={width}
        height={height}
        camera={{ position: [4, 4, 17], fov: 32 }}
        orthographic={false}
      >
        <Scene />
      </ThreeCanvas>
    </AbsoluteFill>
  );
};

export { LOOP_FRAMES as ROCKET_LOOP_FRAMES };
