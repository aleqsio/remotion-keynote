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

const BOX_SIZE = 2;
// 6.5s loop (60fps): lid open + emerge + 1.5s hover + 2.4s exit drift + new
// lid push + 1s closed hold.
const LOOP_FRAMES = 390;

// =============================================================================
// Wireframe primitive — same look as KeynoteScene: white line segments on black.
// =============================================================================

interface WireframeProps {
  points: THREE.Vector3[];
  color?: string;
  opacity?: number;
}

const Wireframe: React.FC<WireframeProps> = ({
  points,
  color = "#ffffff",
  opacity = 1,
}) => {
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
// Box: 4 walls + bottom square + top opening rim. The lid is a separate group
// hinged on the back edge (y=+s, z=-s) so it can rotate open around X.
// =============================================================================

function boxBodyEdges(size: number): THREE.Vector3[] {
  const s = size / 2;
  const pts: THREE.Vector3[] = [];
  const add = (a: [number, number, number], b: [number, number, number]) => {
    pts.push(new THREE.Vector3(...a));
    pts.push(new THREE.Vector3(...b));
  };
  // Bottom
  add([-s, -s, -s], [s, -s, -s]);
  add([s, -s, -s], [s, -s, s]);
  add([s, -s, s], [-s, -s, s]);
  add([-s, -s, s], [-s, -s, -s]);
  // Top rim (opening)
  add([-s, s, -s], [s, s, -s]);
  add([s, s, -s], [s, s, s]);
  add([s, s, s], [-s, s, s]);
  add([-s, s, s], [-s, s, -s]);
  // Verticals
  add([-s, -s, -s], [-s, s, -s]);
  add([s, -s, -s], [s, s, -s]);
  add([s, -s, s], [s, s, s]);
  add([-s, -s, s], [-s, s, s]);
  return pts;
}

function lidEdges(size: number): THREE.Vector3[] {
  const s = size / 2;
  return [
    new THREE.Vector3(-s, 0, -s), new THREE.Vector3(s, 0, -s),
    new THREE.Vector3(s, 0, -s), new THREE.Vector3(s, 0, s),
    new THREE.Vector3(s, 0, s), new THREE.Vector3(-s, 0, s),
    new THREE.Vector3(-s, 0, s), new THREE.Vector3(-s, 0, -s),
  ];
}

// Solid black fill for one face. polygonOffset keeps the wireframe edges from
// z-fighting with the fill (same trick as PhoneBody in Composition.tsx).
const FaceFill: React.FC<{
  width: number;
  height: number;
  position: [number, number, number];
  rotation: [number, number, number];
  opacity: number;
}> = ({ width, height, position, rotation, opacity }) => (
  <mesh position={position} rotation={rotation}>
    <planeGeometry args={[width, height]} />
    <meshBasicMaterial
      color="#000000"
      transparent
      opacity={opacity}
      side={THREE.DoubleSide}
      polygonOffset
      polygonOffsetFactor={1}
      polygonOffsetUnits={1}
    />
  </mesh>
);

const Lid: React.FC<{ opacity: number }> = ({ opacity }) => {
  const lidPts = useMemo(() => lidEdges(BOX_SIZE), []);
  return (
    <>
      <FaceFill
        width={BOX_SIZE}
        height={BOX_SIZE}
        position={[0, 0, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        opacity={opacity}
      />
      <Wireframe points={lidPts} opacity={opacity} />
    </>
  );
};

const Box: React.FC<{
  lidAngle: number;
  oldLidOpacity: number;
  newLidY: number;
  newLidOpacity: number;
  opacity: number;
}> = ({ lidAngle, oldLidOpacity, newLidY, newLidOpacity, opacity }) => {
  const bodyPts = useMemo(() => boxBodyEdges(BOX_SIZE), []);
  const s = BOX_SIZE / 2;
  const size = BOX_SIZE;
  return (
    <group>
      {/* Solid fills for the 5 closed faces (top is open). Each face is a
          planeGeometry oriented to lie flat on the corresponding side. */}
      <FaceFill
        width={size}
        height={size}
        position={[0, -s, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        opacity={opacity}
      />
      <FaceFill
        width={size}
        height={size}
        position={[0, 0, s]}
        rotation={[0, 0, 0]}
        opacity={opacity}
      />
      <FaceFill
        width={size}
        height={size}
        position={[0, 0, -s]}
        rotation={[0, Math.PI, 0]}
        opacity={opacity}
      />
      <FaceFill
        width={size}
        height={size}
        position={[-s, 0, 0]}
        rotation={[0, -Math.PI / 2, 0]}
        opacity={opacity}
      />
      <FaceFill
        width={size}
        height={size}
        position={[s, 0, 0]}
        rotation={[0, Math.PI / 2, 0]}
        opacity={opacity}
      />
      <Wireframe points={bodyPts} opacity={opacity} />
      {/* Original hinged lid — rotates open then fades out once the sparkle
          has emerged. Hinge sits at (y=+s, z=-s); rotating -lidAngle around X
          swings the front edge up. */}
      {oldLidOpacity > 0.001 ? (
        <group position={[0, s, -s]} rotation={[-lidAngle, 0, 0]}>
          <group position={[0, 0, s]}>
            <Lid opacity={oldLidOpacity * opacity} />
          </group>
        </group>
      ) : null}
      {/* New lid — pushes up from inside the box to the closed position on
          top, replacing the old one. */}
      {newLidOpacity > 0.001 ? (
        <group position={[0, newLidY, 0]}>
          <Lid opacity={newLidOpacity * opacity} />
        </group>
      ) : null}
    </group>
  );
};

// =============================================================================
// Sparkle (✨): three orthogonal 4-point stars so it reads from any angle.
// =============================================================================

function sparkleStarShape(size: number): THREE.Shape {
  const outer = size;
  const inner = size * 0.22;
  const shape = new THREE.Shape();
  // 8 vertices alternating outer/inner radius gives a 4-pointed star.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

// Three orthogonal filled white star planes so the sparkle reads as a solid
// white burst from any angle. To avoid the planes' overlapping pixels
// double-blending during the opacity fade, every plane writes/tests the
// stencil buffer with the same ref (1) using NotEqual + Replace — i.e. each
// pixel is drawn by at most one plane per frame. Result: one consistent
// alpha-blended star, regardless of how many planes overlap behind it.
const SparkleShape: React.FC<{
  geometry: THREE.ShapeGeometry;
  opacity: number;
}> = ({ geometry, opacity }) => {
  const matProps = {
    color: "#ffffff",
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  };
  return (
    <>
      <mesh geometry={geometry}>
        <meshBasicMaterial {...matProps} />
      </mesh>
      <group rotation={[0, Math.PI / 2, 0]}>
        <mesh geometry={geometry}>
          <meshBasicMaterial {...matProps} />
        </mesh>
      </group>
      <group rotation={[Math.PI / 2, 0, 0]}>
        <mesh geometry={geometry}>
          <meshBasicMaterial {...matProps} />
        </mesh>
      </group>
    </>
  );
};

// Three orthogonal circle outlines — used as the glow echo shape.
function orthogonalCirclePoints(radius: number): THREE.Vector3[] {
  const segs = 48;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < segs; i++) {
    const a1 = (i / segs) * Math.PI * 2;
    const a2 = ((i + 1) / segs) * Math.PI * 2;
    const c1 = Math.cos(a1) * radius;
    const s1 = Math.sin(a1) * radius;
    const c2 = Math.cos(a2) * radius;
    const s2 = Math.sin(a2) * radius;
    // XY plane
    pts.push(new THREE.Vector3(c1, s1, 0), new THREE.Vector3(c2, s2, 0));
    // YZ plane
    pts.push(new THREE.Vector3(0, c1, s1), new THREE.Vector3(0, c2, s2));
    // XZ plane
    pts.push(new THREE.Vector3(c1, 0, s1), new THREE.Vector3(c2, 0, s2));
  }
  return pts;
}

// Glow: render N circular echoes around the sparkle, each on its own phase
// cycle. Per echo, local t ∈ [0, 1) ramps scale from GLOW_MIN_SCALE (already
// larger than the sparkle) up to GLOW_MAX_SCALE, while opacity fades from
// GLOW_MAX_OPACITY down to 0. Phases are evenly distributed so a new echo
// continuously appears as a previous one fades out — same per-slice phase
// idea as the prism in Composition.tsx.
const GLOW_COUNT = 5;
const GLOW_MIN_SCALE = 1.6;
const GLOW_MAX_SCALE = 3.4;
const GLOW_MAX_OPACITY = 0.5;
const GLOW_CYCLE_FRAMES = 90;

const Sparkle: React.FC<{
  size: number;
  opacity: number;
  spin: number;
  frame: number;
}> = ({ size, opacity, spin, frame }) => {
  const starGeom = useMemo(
    () => new THREE.ShapeGeometry(sparkleStarShape(size)),
    [size],
  );
  const circlePts = useMemo(() => orthogonalCirclePoints(size), [size]);
  const echoes = useMemo(() => {
    const arr: number[] = [];
    for (let i = 0; i < GLOW_COUNT; i++) arr.push(i / GLOW_COUNT);
    return arr;
  }, []);
  const speed = 1 / GLOW_CYCLE_FRAMES;
  return (
    <group rotation={[0, spin, spin * 0.6]}>
      {/* Core sparkle — solid white fill, opacity fades with the box
          emerge/exit transition. */}
      <SparkleShape geometry={starGeom} opacity={opacity} />
      {/* Continuous circular glow echoes — scale up and fade out. */}
      {echoes.map((phase, i) => {
        const t = ((phase + frame * speed) % 1 + 1) % 1;
        const scale =
          GLOW_MIN_SCALE + (GLOW_MAX_SCALE - GLOW_MIN_SCALE) * t;
        // Soft spawn ramp and (1-t)^2 fade-out, capped at GLOW_MAX_OPACITY.
        const fadeIn = Math.min(1, t / 0.12);
        const echoOpacity =
          opacity * GLOW_MAX_OPACITY * (1 - t) * (1 - t) * fadeIn;
        if (echoOpacity <= 0.001) return null;
        return (
          <group key={i} scale={[scale, scale, scale]}>
            <Wireframe points={circlePts} opacity={echoOpacity} />
          </group>
        );
      })}
    </group>
  );
};

// =============================================================================
// Camera + scene framing — mirrors KeynoteScene so the two compositions feel
// like part of the same world.
// =============================================================================

const CAM_START = new THREE.Vector3(11, 9, 17);
const CAM_END = new THREE.Vector3(11, 12, 17);
const CAM_LOOK_START = new THREE.Vector3(0, 0, 0);
const CAM_LOOK_END = new THREE.Vector3(0, 2, 0);

const CameraRig: React.FC<{ t: number }> = ({ t }) => {
  const { camera } = useThree();
  const pos = CAM_START.clone().lerp(CAM_END, t);
  const look = CAM_LOOK_START.clone().lerp(CAM_LOOK_END, t);
  camera.position.copy(pos);
  camera.lookAt(look);
  camera.updateMatrixWorld();
  return null;
};

const SCENE_Y_OFFSET = -0.5;
const SCENE_SCALE = 0.9;

const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const loopT = (frame % LOOP_FRAMES) / LOOP_FRAMES;

  // Animation timeline (one 6.5s loop):
  //   0.000–0.074  lid opens          (0.48s)
  //   0.074–0.152  sparkle emerges    (0.51s)
  //   0.152–0.385  sparkle hovers     (1.51s)
  //   0.385–0.754  sparkle exits      (2.40s, drifts up + scales + fades)
  //   0.620–0.720  old lid fades away (during the exit)
  //   0.754–0.846  new lid pushes up  (0.60s)
  //   0.846–1.000  box fully closed   (1.00s hold — matches the start state)
  const lidOpen = interpolate(loopT, [0, 0.074], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const lidAngle = lidOpen * Math.PI * 0.78;
  const oldLidOpacity = interpolate(loopT, [0.62, 0.72], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const newLidPush = interpolate(loopT, [0.754, 0.846], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const newLidY = -BOX_SIZE / 2 + BOX_SIZE * newLidPush;
  const newLidOpacity = newLidPush > 0 ? 1 : 0;

  // Sparkle emerges → hovers in place → drifts off into the sky. All sparkle
  // motion finishes by loopT=0.754 so the closed-box hold afterwards is still.
  const sparkleEmerge = interpolate(loopT, [0.074, 0.152], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  // Drift waits until after the 1.5s hover (0.152 → 0.385), then takes 2.4s.
  const sparkleDrift = interpolate(loopT, [0.385, 0.754], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const sparkleFadeOut = interpolate(loopT, [0.57, 0.754], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const sparkleVis = sparkleEmerge * sparkleFadeOut;

  const baseY = BOX_SIZE / 2 - 0.1;
  const emergeY = baseY + 1.4;
  const driftEndY = emergeY + 3.2;
  const sparkleY =
    interpolate(sparkleEmerge, [0, 1], [baseY, emergeY]) +
    (driftEndY - emergeY) * sparkleDrift;
  // Bob runs through the emerge + hover, then attenuates as the drift starts.
  const bob =
    Math.sin(loopT * Math.PI * 4) * 0.08 * sparkleEmerge * (1 - sparkleDrift);
  const sparkleScale = sparkleEmerge * (1 + sparkleDrift * 1.0);
  const sparkleSpin = loopT * Math.PI * 4;

  // Looping camera/scene motion that returns to identity each cycle, so the
  // composition seamlessly repeats while preserving the same gentle drift
  // feel as the first composition.
  const camTilt = (1 - Math.cos(loopT * Math.PI * 2)) / 2;
  const sceneRotY = Math.sin(loopT * Math.PI * 2) * 0.25;

  return (
    <>
      <CameraRig t={camTilt} />
      <group
        rotation={[0, sceneRotY, 0]}
        position={[0, SCENE_Y_OFFSET, 0]}
        scale={SCENE_SCALE}
      >
        <ambientLight intensity={0.6} />
        <directionalLight position={[10, 15, 10]} intensity={0.5} />
        <Box
          lidAngle={lidAngle}
          oldLidOpacity={oldLidOpacity}
          newLidY={newLidY}
          newLidOpacity={newLidOpacity}
          opacity={1}
        />
        {sparkleVis > 0 ? (
          <group position={[0, sparkleY + bob, 0]} scale={sparkleScale}>
            <Sparkle
              size={0.55}
              opacity={sparkleVis}
              spin={sparkleSpin}
              frame={frame}
            />
          </group>
        ) : null}
      </group>
    </>
  );
};

// =============================================================================
// Composition export
// =============================================================================

export const aiBoxSchema = z.object({});
export type AIBoxSceneProps = z.infer<typeof aiBoxSchema>;

export const AIBoxScene: React.FC<AIBoxSceneProps> = () => {
  const { width, height } = useVideoConfig();
  return (
    <AbsoluteFill style={{ backgroundColor: "#000000" }}>
      <ThreeCanvas
        width={width}
        height={height}
        camera={{ position: [11, 9, 17], fov: 30 }}
        orthographic={false}
        gl={{ stencil: true }}
      >
        <Scene />
      </ThreeCanvas>
    </AbsoluteFill>
  );
};
