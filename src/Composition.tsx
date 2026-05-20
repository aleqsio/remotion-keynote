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
import { roundedRectPoints } from "./wireframe";
import { UI, renderLayerBboxes, pathBbox } from "./uiRenderer";

const easeOut = Easing.bezier(0.16, 1, 0.3, 1);

// =============================================================================
// Layer sizing — every card has the aspect ratio of its source bbox, with the
// per-layer max dimension shrinking as we zoom in.
// =============================================================================

// Single world-units-per-UI-pixel scale. Picked so the ROOT_VIEW card matches
// the iPhone's screen size exactly, and every subsequent card uses the same
// scale — so each layer card is literally a 1:1 copy of the region it
// represents on the card below, just elevated.
const BASE_SCALE = 0.0081;

const ROOT_BBOX = pathBbox(0);
const ROOT_MID_X = ROOT_BBOX[0] + ROOT_BBOX[2] / 2;
const ROOT_MID_Y = ROOT_BBOX[1] + ROOT_BBOX[3] / 2;

interface CardLayout {
  // World offset of the card center, relative to where the ROOT_VIEW card sits.
  // X stays horizontal; Z lines up with the UI's vertical axis (after the
  // phone's lay-flat rotation), so cards land directly above their bbox.
  offsetX: number;
  offsetZ: number;
  w: number;
  h: number;
}

const CARD_LAYOUTS: CardLayout[] = UI.path.map((_, i) => {
  const bbox = pathBbox(i);
  return {
    offsetX: (bbox[0] + bbox[2] / 2 - ROOT_MID_X) * BASE_SCALE,
    offsetZ: (bbox[1] + bbox[3] / 2 - ROOT_MID_Y) * BASE_SCALE,
    w: bbox[2] * BASE_SCALE,
    h: bbox[3] * BASE_SCALE,
  };
});

// =============================================================================
// Three.js building blocks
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
// 3D iPhone (extruded rounded box) + the canonical UI rendered on its screen
// =============================================================================

// Phone is portrait (long axis = body Y). When laid flat (X-axis tilt -π/2),
// its long axis goes from front (near camera) to back (far). UI long axis
// aligns with phone long axis.
const PHONE_BEZEL_X = 0.18;
const PHONE_BEZEL_Y = 0.38;
const PHONE_D = 0.26;
const PHONE_BEVEL = 0.06;
// Phone body sized so the screen interior is exactly UI.screen × BASE_SCALE —
// so the screen content matches the ROOT_VIEW card 1:1.
const PHONE_W = UI.screen.w * BASE_SCALE + PHONE_BEZEL_X * 2;
const PHONE_H = UI.screen.h * BASE_SCALE + PHONE_BEZEL_Y * 2;

// 3D phone body extruded with a bevel on the front/back edges. The screen
// content (drawn separately on the top face) stays flat — only the body
// gets the chamfered edge. Angle threshold filters the curved-corner facets
// out of the EdgesGeometry so we only see clean outlines + bevel rings.
const PhoneBody: React.FC<{ opacity: number }> = ({ opacity }) => {
  const { bodyGeom, bodyEdges, screenPoints } = useMemo(() => {
    const w = PHONE_W / 2;
    const h = PHONE_H / 2;
    const r = 0.45;
    const shape = new THREE.Shape();
    shape.moveTo(-w + r, -h);
    shape.lineTo(w - r, -h);
    shape.quadraticCurveTo(w, -h, w, -h + r);
    shape.lineTo(w, h - r);
    shape.quadraticCurveTo(w, h, w - r, h);
    shape.lineTo(-w + r, h);
    shape.quadraticCurveTo(-w, h, -w, h - r);
    shape.lineTo(-w, -h + r);
    shape.quadraticCurveTo(-w, -h, -w + r, -h);
    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: PHONE_D,
      bevelEnabled: true,
      bevelThickness: PHONE_BEVEL,
      bevelSize: PHONE_BEVEL,
      bevelSegments: 1,
      curveSegments: 48,
    });
    geom.translate(0, 0, -PHONE_D / 2);
    // 40° threshold: keeps the 90° top/bottom and the 45° bevel ridges, drops
    // the ~2° rounded-corner segments that previously read as "arrows".
    const bodyEdges = new THREE.EdgesGeometry(geom, 40);
    const screenW = PHONE_W - PHONE_BEZEL_X * 2;
    const screenH = PHONE_H - PHONE_BEZEL_Y * 2;
    const screenPoints = roundedRectPoints(screenW, screenH, 0.05);
    return { bodyGeom: geom, bodyEdges, screenPoints };
  }, []);

  const screenGeom = useMemo(
    () => new THREE.BufferGeometry().setFromPoints(screenPoints),
    [screenPoints],
  );

  return (
    <group>
      {/* Black body fill carries the same opacity as the wireframe so the
          whole phone fades to 50% together. polygonOffset prevents the edges
          from z-fighting with this surface. */}
      <mesh geometry={bodyGeom}>
        <meshBasicMaterial
          color="#000000"
          transparent
          opacity={opacity}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </mesh>
      <lineSegments geometry={bodyEdges}>
        <lineBasicMaterial color="#ffffff" transparent opacity={opacity} />
      </lineSegments>
      {/* Screen frame outline drawn on the top face of the bevel. */}
      <group position={[0, 0, PHONE_D / 2 + PHONE_BEVEL + 0.005]}>
        <lineSegments geometry={screenGeom}>
          <lineBasicMaterial color="#ffffff" transparent opacity={opacity} />
        </lineSegments>
      </group>
    </group>
  );
};

// Phone screen renders the ROOT_VIEW bbox tree — exactly the same line art as
// the bottom inspector card, just sized to fit inside the phone glass. Every
// stroke on the screen corresponds to a node in uiData.json.
const PhoneScreenUI: React.FC<{ opacity: number }> = ({ opacity }) => {
  const points = useMemo(() => {
    const screenW = UI.screen.w * BASE_SCALE;
    const screenH = UI.screen.h * BASE_SCALE;
    return renderLayerBboxes(UI.path[0].nodeId, screenW, screenH);
  }, []);
  return (
    <group position={[0, 0, PHONE_D / 2 + PHONE_BEVEL + 0.012]}>
      <Wireframe points={points} opacity={opacity} />
    </group>
  );
};

const Phone: React.FC<{ opacity: number }> = ({ opacity }) => (
  <>
    <PhoneBody opacity={opacity} />
    <PhoneScreenUI opacity={opacity} />
  </>
);

// =============================================================================
// Inspector cards — each one renders the SAME UI cropped to its bbox.
// =============================================================================

function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w / 2;
  const hh = h / 2;
  const rad = Math.min(r, hw, hh);
  const s = new THREE.Shape();
  s.moveTo(-hw + rad, -hh);
  s.lineTo(hw - rad, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + rad);
  s.lineTo(hw, hh - rad);
  s.quadraticCurveTo(hw, hh, hw - rad, hh);
  s.lineTo(-hw + rad, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - rad);
  s.lineTo(-hw, -hh + rad);
  s.quadraticCurveTo(-hw, -hh, -hw + rad, -hh);
  return s;
}

const CardWireframe: React.FC<{
  opacity: number;
  fillOpacity: number;
  layerIndex: number;
}> = ({ opacity, fillOpacity, layerIndex }) => {
  const { w, h } = CARD_LAYOUTS[layerIndex];
  const points = useMemo(
    () => renderLayerBboxes(UI.path[layerIndex].nodeId, w, h),
    [layerIndex, w, h],
  );
  const bgGeom = useMemo(() => {
    const r = Math.min(0.04 * Math.min(w, h), 0.12);
    return new THREE.ShapeGeometry(roundedRectShape(w, h, r));
  }, [w, h]);
  return (
    <>
      {/* Black fill animates from transparent (entry start) to opaque (entry
          end). The wireframe lines fade with their own opacity (which also
          carries the 50% dim once the next layer appears). */}
      <mesh geometry={bgGeom}>
        <meshBasicMaterial
          color="#000000"
          transparent
          opacity={fillOpacity}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </mesh>
      <Wireframe points={points} opacity={opacity} />
    </>
  );
};

const CARD_SPACING = 0.7;
const CARD_BASE_Y = 1.1;

// Each card has a two-phase animation:
//   Phase A (entry, ENTRY_DURATION frames): fade in at its natural
//   position — the bbox region of its parent card, at the global BASE_SCALE.
//   Phase B (consolidate, immediately after): slide to (X=0, Z=0), scale to
//   the equal-area target, and shift up by 1.2× the spacing.
const ENTRY_DURATION = 44;
const CONSOLIDATE_DURATION = 56;
const SCENE_ROTATION_RATE = 0.05; // rad per second around Y
// Lifts the entire stack so the camera doesn't clip cards out of frame as the
// whole scene rotates around Y.
const SCENE_Y_OFFSET = -2.5;
// Global scale on the scene so the build fits inside the frame without
// clipping. Mirrored in the label projector so SVG anchors track world points.
const SCENE_SCALE = 0.9;

function sceneRotation(frame: number, fps: number): number {
  return (frame / fps) * SCENE_ROTATION_RATE;
}

// Launch sequence timing (shared between Scene and Labels so anchors track
// the falling cards).
const FALL_ACCEL = 0.00225;
const ROCKET_EMERGE_DURATION = 44;
// 1-second beat between the icon (last layer) snapping into place and the
// rocket/prism sequence starting.
const PRISM_PAUSE_FRAMES = 60;

function lastConsolidateEndFrame(fps: number): number {
  const lastIdx = UI.path.length - 1;
  return (
    Math.round(fps * 1.4) + lastIdx * 28 + ENTRY_DURATION + CONSOLIDATE_DURATION
  );
}

function prismStartFrame(fps: number): number {
  return lastConsolidateEndFrame(fps) + PRISM_PAUSE_FRAMES;
}

function rocketEmergeStartFrame(fps: number): number {
  return prismStartFrame(fps) - ROCKET_EMERGE_DURATION;
}

function launchStartFrame(fps: number): number {
  // 300 ms after the prism begins revealing (100 ms baseline + 200 ms extra).
  return prismStartFrame(fps) + Math.round(fps * 0.3);
}

function fallOffset(frame: number, fps: number): number {
  const local = Math.max(0, frame - launchStartFrame(fps));
  return 0.5 * FALL_ACCEL * local * local;
}

// Falling layers fade out as they drop — opacity scales linearly from 1 at
// no-fall to 0 once the fall offset reaches FALL_FADE_DISTANCE world units.
const FALL_FADE_DISTANCE = 4;

function fallFade(frame: number, fps: number): number {
  return interpolate(
    fallOffset(frame, fps),
    [0, FALL_FADE_DISTANCE],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
}

// Last layer (the ICON card the prism caps) fades to transparent as the prism
// gradient reveals, so the gradient reads as the new "top" of the stack.
function lastLayerFade(frame: number, fps: number): number {
  return interpolate(
    frame,
    [prismStartFrame(fps), prismStartFrame(fps) + PYRAMID_FADE_DURATION],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: easeOut },
  );
}

// Reference half-diagonal of the ROOT_VIEW card. Each consolidated layer's
// corner sits at (1 - (i / (N-1)) × scaleFactor) × ROOT_CORNER_DIST — i.e.
// layer 0 keeps its full corner distance, layer N-1 shrinks the most, and
// scaleFactor (0–1) controls how aggressively the linear falloff bites.
const ROOT_CORNER_DIST = Math.hypot(
  CARD_LAYOUTS[0].w / 2,
  CARD_LAYOUTS[0].h / 2,
);
const LAYER_DENOMINATOR = Math.max(1, UI.path.length - 1);

function consolidatedScale(
  layout: CardLayout,
  index: number,
  scaleFactor: number,
): number {
  const cornerMultiplier = 1 - (index / LAYER_DENOMINATOR) * scaleFactor;
  const targetCornerDist = ROOT_CORNER_DIST * cornerMultiplier;
  const currentCornerDist = Math.hypot(layout.w / 2, layout.h / 2);
  return targetCornerDist / currentCornerDist;
}

interface CardTransform {
  x: number;
  y: number;
  z: number;
  scale: number;
  opacity: number;     // wireframe-line opacity (entry × dim)
  fillOpacity: number; // black-fill opacity (just entry — no dimming)
}

function cardTransform(
  index: number,
  frame: number,
  startFrame: number,
  scaleFactor: number,
  consolidateSpacingMultiplier: number,
  nextStartFrame: number | null,
): CardTransform {
  const layout = CARD_LAYOUTS[index];
  const local = frame - startFrame;

  const entry = interpolate(local, [0, ENTRY_DURATION], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeOut,
  });
  const consolidate = interpolate(
    local,
    [ENTRY_DURATION, ENTRY_DURATION + CONSOLIDATE_DURATION],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.bezier(0.4, 0, 0.2, 1),
    },
  );

  // Cards live at their CONSOLIDATED vertical position from the start — only
  // the horizontal slide and scale animate during phase B.
  const finalY = CARD_BASE_Y + index * CARD_SPACING * consolidateSpacingMultiplier;
  const phase2Scale = consolidatedScale(layout, index, scaleFactor);

  const x = interpolate(consolidate, [0, 1], [layout.offsetX, 0]);
  const z = interpolate(consolidate, [0, 1], [layout.offsetZ, 0]);
  const scale = interpolate(consolidate, [0, 1], [1, phase2Scale]);

  const y = interpolate(entry, [0, 1], [finalY - 0.5, finalY]);

  // Each layer dims to 50% brightness while the next one is entering — keeps
  // focus on the newest reveal.
  const dim =
    nextStartFrame != null
      ? interpolate(
          frame,
          [nextStartFrame, nextStartFrame + ENTRY_DURATION],
          [1, 0.5],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        )
      : 1;

  return { x, y, z, scale, opacity: entry * dim, fillOpacity: entry };
}

const LayerCard: React.FC<{
  index: number;
  startFrame: number;
  nextStartFrame: number | null;
  scaleFactor: number;
  consolidateSpacingMultiplier: number;
  extraFade?: number;
}> = ({
  index,
  startFrame,
  nextStartFrame,
  scaleFactor,
  consolidateSpacingMultiplier,
  extraFade = 1,
}) => {
  const frame = useCurrentFrame();
  const t = cardTransform(
    index,
    frame,
    startFrame,
    scaleFactor,
    consolidateSpacingMultiplier,
    nextStartFrame,
  );
  // Skip rendering entirely until the card has started fading in — guarantees
  // it's 100% transparent (and contributes no depth writes) before that point.
  if (t.fillOpacity <= 0 && t.opacity <= 0) return null;
  return (
    <group
      position={[t.x, t.y, t.z]}
      rotation={[-Math.PI / 2, 0, 0]}
      scale={[t.scale, t.scale, t.scale]}
    >
      <CardWireframe
        layerIndex={index}
        opacity={t.opacity * extraFade}
        fillOpacity={t.fillOpacity * extraFade}
      />
    </group>
  );
};

// Frustum connecting layer 0's corners (bottom, eventually transparent) to
// the last layer's corners (top, eventually white@0.5). It only appears once
// every layer has finished shifting into its consolidated position, then the
// gradient sweeps in top-to-bottom from "mostly black" to the final ramp.
// Per-vertex inputs:
//   aPhase:  slice's phase offset in [0, 1); slices are distributed evenly so
//            they cover the prism uniformly.
//   aCorner: unit corner offset in {-0.5, 0.5}² that the shader scales by the
//            slice's current side length.
// The slice's current normalized position vT travels 0 → 1 (top → bottom) and
// wraps via fract(), so a new slice continuously appears at the top as the
// previous one exits at the bottom. The prism's bounds stay fixed.
const PYRAMID_VERTEX_SHADER = `
attribute float aPhase;
attribute vec2 aCorner;
uniform vec3 uTop;
uniform vec3 uBot;
uniform float uTopSide;
uniform float uBotSide;
uniform float uTime;
uniform float uSpeed;
varying float vT;
void main() {
  float t = fract(aPhase + uTime * uSpeed);
  vT = t;
  vec3 center = mix(uTop, uBot, t);
  float side = mix(uTopSide, uBotSide, t);
  vec3 p = vec3(center.x + aCorner.x * side, center.y, center.z + aCorner.y * side);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const PYRAMID_FRAGMENT_SHADER = `
varying float vT;
uniform float uProgress;
uniform float uSliceDensity;
uniform float uOpacityMul;
void main() {
  // Spawn / despawn fades — keeps the top/bottom edges from popping in/out.
  float fadeIn = smoothstep(0.0, 0.12, vT);
  float fadeOut = 1.0 - smoothstep(0.85, 1.0, vT);
  // Brightness drops off toward the bottom of the prism.
  float bright = (1.0 - vT) * (1.0 - vT);
  float a = bright * fadeIn * fadeOut
          * uProgress * uSliceDensity * uOpacityMul;
  gl_FragColor = vec4(1.0, 1.0, 1.0, a);
}
`;

const PYRAMID_FADE_DURATION = 120;

const PyramidFrustum: React.FC<{
  scaleFactor: number;
  consolidateSpacingMultiplier: number;
  prismSliceCount: number;
  prismSliceOpacity: number;
  riseY: number;
  exitFade: number;
}> = ({
  scaleFactor,
  consolidateSpacingMultiplier,
  prismSliceCount,
  prismSliceOpacity,
  riseY,
  exitFade,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const lastIdx = UI.path.length - 1;
  const topStart = Math.round(fps * 1.4) + lastIdx * 28;
  const botStart = Math.round(fps * 1.4) + 0 * 28;
  const botNext = Math.round(fps * 1.4) + 1 * 28;

  const top = cardTransform(
    lastIdx, frame, topStart, scaleFactor, consolidateSpacingMultiplier, null,
  );
  const bot = cardTransform(
    0, frame, botStart, scaleFactor, consolidateSpacingMultiplier, botNext,
  );

  // Pyramid waits for the post-icon pause, then its gradient sweeps in over
  // PYRAMID_FADE_DURATION frames.
  const prismStart = prismStartFrame(fps);
  const progress = interpolate(
    frame,
    [prismStart, prismStart + PYRAMID_FADE_DURATION],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.bezier(0.4, 0, 0.2, 1),
    },
  );

  // Prism bounds: top and bottom square faces (fixed; the slices move within
  // these bounds, the bounds themselves don't). The prism is scaled by
  // PRISM_SCALE anchored at the top — top stays put, bottom moves out + down.
  const PRISM_HEIGHT_SCALE = 1.5;
  const PRISM_SCALE = 2;
  const topLayout = CARD_LAYOUTS[lastIdx];
  const botLayout = CARD_LAYOUTS[0];
  const topSide = Math.min(topLayout.w, topLayout.h);
  const botSideRaw = Math.max(botLayout.w, botLayout.h);
  const botSide = botSideRaw * PRISM_SCALE;
  const botY = top.y - (top.y - bot.y) * PRISM_HEIGHT_SCALE * PRISM_SCALE;
  const botX = top.x + (bot.x - top.x) * PRISM_SCALE;
  const botZ = top.z + (bot.z - top.z) * PRISM_SCALE;

  const geometry = useMemo(() => {
    const sliceCount = Math.max(2, Math.round(prismSliceCount));
    // Each slice = 4 line segments × 2 vertices = 8 verts. Geometry stores
    // only phase + unit corner; world position is reconstructed in the
    // vertex shader from prism uniforms each frame.
    const corners: [number, number][] = [
      [-0.5, -0.5], [0.5, -0.5],
      [0.5, -0.5], [0.5, 0.5],
      [0.5, 0.5], [-0.5, 0.5],
      [-0.5, 0.5], [-0.5, -0.5],
    ];
    const pos: number[] = []; // placeholder positions; ignored by shader
    const phase: number[] = [];
    const corner: number[] = [];
    for (let i = 0; i < sliceCount; i++) {
      const p = i / sliceCount; // [0, 1) — evenly distributed
      for (const [cx, cz] of corners) {
        pos.push(0, 0, 0);
        phase.push(p);
        corner.push(cx, cz);
      }
    }
    return {
      pos: new Float32Array(pos),
      phase: new Float32Array(phase),
      corner: new Float32Array(corner),
    };
  }, [prismSliceCount]);

  if (progress <= 0) return null;

  // Each slice traverses top→bottom in PRISM_CYCLE_FRAMES.
  const PRISM_CYCLE_FRAMES = 360;
  const speed = 1 / PRISM_CYCLE_FRAMES;

  return (
    <lineSegments renderOrder={10}>
      <bufferGeometry>
        <bufferAttribute
          attach="attributes-position"
          args={[geometry.pos, 3]}
        />
        <bufferAttribute
          attach="attributes-aPhase"
          args={[geometry.phase, 1]}
        />
        <bufferAttribute
          attach="attributes-aCorner"
          args={[geometry.corner, 2]}
        />
      </bufferGeometry>
      <shaderMaterial
        transparent
        depthTest={false}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        vertexShader={PYRAMID_VERTEX_SHADER}
        fragmentShader={PYRAMID_FRAGMENT_SHADER}
        uniforms={{
          uTop: { value: new THREE.Vector3(top.x, top.y + riseY, top.z) },
          uBot: { value: new THREE.Vector3(botX, botY + riseY, botZ) },
          uTopSide: { value: topSide },
          uBotSide: { value: botSide },
          uTime: { value: frame },
          uSpeed: { value: speed },
          uProgress: { value: progress * exitFade },
          uSliceDensity: { value: prismSliceOpacity },
          uOpacityMul: { value: 2.0 },
        }}
      />
    </lineSegments>
  );
};

// =============================================================================
// Rocket — isometric line-art wireframe that appears above the stack once the
// prism is fully revealed, then accelerates upward as the phone falls away.
// =============================================================================

function rocketLines(): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const R = 0.22;
  const bodyH = 0.85;
  const noseH = 0.6;
  const segs = 24;
  const v = (x: number, y: number, z: number) =>
    pts.push(new THREE.Vector3(x, y, z));

  // Body: top + bottom rings, plus 4 vertical guides.
  for (let i = 0; i < segs; i++) {
    const a1 = (i / segs) * Math.PI * 2;
    const a2 = ((i + 1) / segs) * Math.PI * 2;
    v(Math.cos(a1) * R, 0, Math.sin(a1) * R);
    v(Math.cos(a2) * R, 0, Math.sin(a2) * R);
    v(Math.cos(a1) * R, bodyH, Math.sin(a1) * R);
    v(Math.cos(a2) * R, bodyH, Math.sin(a2) * R);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    v(Math.cos(a) * R, 0, Math.sin(a) * R);
    v(Math.cos(a) * R, bodyH, Math.sin(a) * R);
  }

  // Nose cone: ribs from the top ring to the apex.
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    v(Math.cos(a) * R, bodyH, Math.sin(a) * R);
    v(0, bodyH + noseH, 0);
  }

  // 3 triangular fins at the base.
  for (let f = 0; f < 3; f++) {
    const a = (f / 3) * Math.PI * 2;
    const fx = Math.cos(a) * R;
    const fz = Math.sin(a) * R;
    const ox = Math.cos(a) * (R + 0.32);
    const oz = Math.sin(a) * (R + 0.32);
    v(fx, 0.25, fz);
    v(ox, -0.18, oz);
    v(ox, -0.18, oz);
    v(fx, -0.05, fz);
    v(fx, 0.25, fz);
    v(fx, -0.05, fz);
  }

  // Porthole on the front face.
  const winR = 0.08;
  const winY = bodyH * 0.62;
  for (let i = 0; i < segs; i++) {
    const a1 = (i / segs) * Math.PI * 2;
    const a2 = ((i + 1) / segs) * Math.PI * 2;
    v(R * 1.02, winY + Math.sin(a1) * winR, Math.cos(a1) * winR);
    v(R * 1.02, winY + Math.sin(a2) * winR, Math.cos(a2) * winR);
  }

  // Two horizontal banding rings on the body.
  for (const yb of [bodyH * 0.28, bodyH * 0.92]) {
    for (let i = 0; i < segs; i++) {
      const a1 = (i / segs) * Math.PI * 2;
      const a2 = ((i + 1) / segs) * Math.PI * 2;
      v(Math.cos(a1) * R * 1.01, yb, Math.sin(a1) * R * 1.01);
      v(Math.cos(a2) * R * 1.01, yb, Math.sin(a2) * R * 1.01);
    }
  }

  return pts;
}

const Rocket: React.FC<{
  y: number;
  opacity: number;
}> = ({ y, opacity }) => {
  const points = useMemo(() => rocketLines(), []);
  return (
    <group position={[0, y, 0]}>
      <Wireframe points={points} opacity={opacity} />
    </group>
  );
};

// =============================================================================
// Scene
// =============================================================================

interface SceneProps {
  scaleFactor: number;
  consolidateSpacingMultiplier: number;
  prismSliceCount: number;
  prismSliceOpacity: number;
}

// Slowly tilts the camera into a more top-down view starting when the rocket
// emerges. The default camera comes from ThreeCanvas (position [11, 9, 17],
// lookAt origin); we lerp those two anchors based on `t` ∈ [0, 1].
const CAM_START = new THREE.Vector3(11, 9, 17);
const CAM_END = new THREE.Vector3(11, 12, 17);
const CAM_LOOK_START = new THREE.Vector3(0, 0, 0);
const CAM_LOOK_END = new THREE.Vector3(0, 2, 0);

function cameraTilt(frame: number, fps: number): number {
  return interpolate(
    frame,
    [rocketEmergeStartFrame(fps), rocketEmergeStartFrame(fps) + Math.round(fps * 4)],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.bezier(0.4, 0, 0.2, 1),
    },
  );
}

const CameraRig: React.FC<{ t: number }> = ({ t }) => {
  const { camera } = useThree();
  const pos = CAM_START.clone().lerp(CAM_END, t);
  const look = CAM_LOOK_START.clone().lerp(CAM_LOOK_END, t);
  camera.position.copy(pos);
  camera.lookAt(look);
  camera.updateMatrixWorld();
  return null;
};

const Scene: React.FC<SceneProps> = ({
  scaleFactor,
  consolidateSpacingMultiplier,
  prismSliceCount,
  prismSliceOpacity,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const phoneEntry = interpolate(frame, [0, fps], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeOut,
  });
  // Once the phone has fully entered, dim its opacity to 0.5 so the inspector
  // stack above is the visual focus.
  const phoneSettle = interpolate(frame, [fps, fps * 2], [1, 0.5], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeOut,
  });
  const phoneOpacity = phoneEntry * phoneSettle * fallFade(frame, fps);
  const phoneTilt = interpolate(phoneEntry, [0, 1], [-0.3, 0]);

  // Rocket emerges from the top layer just before the prism fades in, then
  // sits above the stack while every other layer accelerates downward.
  const lastIdx = UI.path.length - 1;
  const rocketEmergeStart = rocketEmergeStartFrame(fps);
  const rocketEmergeEnd = prismStartFrame(fps);
  const topCardY =
    CARD_BASE_Y + lastIdx * CARD_SPACING * consolidateSpacingMultiplier;
  const rocketRestY = topCardY + 0.9;
  const emerge = interpolate(
    frame,
    [rocketEmergeStart, rocketEmergeEnd],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: easeOut },
  );
  // "Z axis" in artist convention = the vertical axis: rocket origin rises out
  // of the top layer (starts flush with the card) up to its resting height.
  const rocketBaseY = interpolate(emerge, [0, 1], [topCardY, rocketRestY]);

  // Final beat: rocket (and prism with it) accelerates upward out of frame and
  // the prism fades to nothing in the final 150 ms. Slow accel reads as a
  // deliberate liftoff.
  const ROCKET_LAUNCH_ACCEL = 0.00375;
  const rocketLaunchStart = Math.round(fps * 9);
  const rocketLaunchLocal = Math.max(0, frame - rocketLaunchStart);
  const launchRiseY =
    0.5 * ROCKET_LAUNCH_ACCEL * rocketLaunchLocal * rocketLaunchLocal;
  // Only fade over the last 600 ms of the composition — the prism rides up
  // visible the whole time, then fades out as it leaves the frame.
  const PRISM_EXIT_MS = 600;
  const prismExitFadeStart = durationInFrames - Math.round(fps * PRISM_EXIT_MS / 1000);
  // Linear easing so the fade is uniform across the 600 ms window — easeOut
  // would dump most of the opacity drop in the first frames and leave a
  // barely-visible tail.
  const prismExitFade = interpolate(
    frame,
    [prismExitFadeStart, durationInFrames],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  const rocketY = rocketBaseY + launchRiseY;
  const rocketOpacity = emerge;

  const fall = fallOffset(frame, fps);
  const phoneY = interpolate(phoneEntry, [0, 1], [-6, 0]) - fall;
  // Continuous gentle rotation throughout the whole composition.
  const sceneRotY = sceneRotation(frame, fps);

  // Slow camera tilt: from when the rocket starts emerging, ease the camera
  // up to a more top-down angle over ~4 seconds.
  const camTilt = cameraTilt(frame, fps);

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

      {/* iPhone, landscape, lying flat. Body is already landscape (W>H) so
          only the X-axis tilt is needed to lay it down. */}
      <group
        position={[0, phoneY, 0]}
        rotation={[-Math.PI / 2 + phoneTilt, 0, 0]}
      >
        <Phone opacity={phoneOpacity} />
      </group>

      <group position={[0, -fall, 0]}>
        {UI.path.map((_layer, i) => {
          const startFrame = Math.round(fps * 1.4) + i * 28;
          const nextStartFrame =
            i + 1 < UI.path.length ? Math.round(fps * 1.4) + (i + 1) * 28 : null;
          // Every layer dims as it falls; the last layer additionally fades
          // to clear as the prism gradient sweeps in.
          const fallDim = fallFade(frame, fps);
          const extraFade =
            i === lastIdx ? fallDim * lastLayerFade(frame, fps) : fallDim;
          return (
            <LayerCard
              key={i}
              index={i}
              startFrame={startFrame}
              nextStartFrame={nextStartFrame}
              scaleFactor={scaleFactor}
              consolidateSpacingMultiplier={consolidateSpacingMultiplier}
              extraFade={extraFade}
            />
          );
        })}
      </group>

      {/* Prism stays anchored through the build, then rides the rocket up
          and fades out at the end. */}
      <PyramidFrustum
        scaleFactor={scaleFactor}
        consolidateSpacingMultiplier={consolidateSpacingMultiplier}
        prismSliceCount={prismSliceCount}
        prismSliceOpacity={prismSliceOpacity}
        riseY={launchRiseY}
        exitFade={prismExitFade}
      />

      {rocketOpacity > 0 ? (
        <Rocket y={rocketY} opacity={rocketOpacity} />
      ) : null}
      </group>
    </>
  );
};

// =============================================================================
// 2D overlay (right-side labels + "React Native App" annotation)
// =============================================================================

// Project a world-space point to 2D screen pixels using the same camera the
// ThreeCanvas uses (including the active tilt), so labels and dashes stay
// pinned to card corners while the camera animates.
function makeProjector(width: number, height: number, camTilt: number) {
  const cam = new THREE.PerspectiveCamera(30, width / height, 0.1, 1000);
  const pos = CAM_START.clone().lerp(CAM_END, camTilt);
  const look = CAM_LOOK_START.clone().lerp(CAM_LOOK_END, camTilt);
  cam.position.copy(pos);
  cam.lookAt(look);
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

interface LabelsProps {
  scaleFactor: number;
  consolidateSpacingMultiplier: number;
}

const Labels: React.FC<LabelsProps> = ({
  scaleFactor,
  consolidateSpacingMultiplier,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const camTilt = cameraTilt(frame, fps);
  const baseProject = useMemo(
    () => makeProjector(width, height, camTilt),
    [width, height, camTilt],
  );
  const labelXPx = width * 0.72;
  // Twice as close as before — same center, half the total span.
  const labelStartY = height * 0.6;
  const labelEndY = height * 0.24;

  // Apply the scene's Y rotation to each world point before projecting so the
  // dash anchors track the cards while the scene spins.
  const rotY = sceneRotation(frame, fps);
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const project = (x: number, y: number, z: number) =>
    baseProject(cos * x + sin * z, y, -sin * x + cos * z);

  const fall = fallOffset(frame, fps);
  // Labels fade out as the rocket emerges, so they're gone by the time the
  // prism starts revealing.
  const labelsVisibility = interpolate(
    frame,
    [rocketEmergeStartFrame(fps), prismStartFrame(fps)],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: easeOut },
  );
  const anchors = UI.path.map((_, i) => {
    const layout = CARD_LAYOUTS[i];
    const startFrame = Math.round(fps * 1.4) + i * 28;
    const nextStartFrame =
      i + 1 < UI.path.length ? Math.round(fps * 1.4) + (i + 1) * 28 : null;
    const t = cardTransform(
      i,
      frame,
      startFrame,
      scaleFactor,
      consolidateSpacingMultiplier,
      nextStartFrame,
    );
    const halfW = (layout.w / 2) * t.scale;
    const halfH = (layout.h / 2) * t.scale;
    // Top-right corner of the visible card. The card is rotated -π/2 around X,
    // so its local +Y (top of the 2D wireframe) maps to world -Z. The corner
    // therefore lives at (t.x + halfW, t.y, t.z - halfH) in scene-local
    // coords, then we apply scene scale + Y offset.
    return project(
      SCENE_SCALE * (t.x + halfW),
      SCENE_Y_OFFSET + SCENE_SCALE * (t.y - fall),
      SCENE_SCALE * (t.z - halfH),
    );
  });

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg width={width} height={height} style={{ position: "absolute", inset: 0 }}>
        {UI.path.map((layer, i) => {
          const startFrame = Math.round(fps * 1.4) + i * 28;
          const localFrame = frame - startFrame - 12;
          const op = interpolate(localFrame, [0, 36], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: easeOut,
          });
          const t = i / (UI.path.length - 1);
          const labelY = labelStartY + (labelEndY - labelStartY) * t;
          const anchor = anchors[i];
          return (
            <g key={`l-${i}`} opacity={op * labelsVisibility}>
              <line
                x1={anchor.x}
                y1={anchor.y}
                x2={labelXPx - 10}
                y2={labelY}
                stroke="rgba(255,255,255,0.55)"
                strokeWidth={1.2}
                strokeDasharray="6 6"
              />
              <text
                x={labelXPx}
                y={labelY + 6}
                fill="white"
                fontSize={22}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
                letterSpacing={2}
              >
                {layer.label}
              </text>
            </g>
          );
        })}
        <ActiveViewLabel
          frame={frame}
          fps={fps}
          width={width}
          visibility={labelsVisibility}
          anchor={project(
            // Phone's bottom-left corner. Phone is rotated -π/2 around X, so
            // local -Y (bottom of the 2D body) maps to world +Z; local -X stays
            // -X. So the corner sits at world (-PHONE_W/2, 0, +PHONE_H/2).
            SCENE_SCALE * (-PHONE_W / 2),
            SCENE_Y_OFFSET,
            SCENE_SCALE * (PHONE_H / 2),
          )}
        />
      </svg>
    </AbsoluteFill>
  );
};

const ActiveViewLabel: React.FC<{
  frame: number;
  fps: number;
  width: number;
  visibility: number;
  anchor: { x: number; y: number };
}> = ({ frame, fps, width, visibility, anchor }) => {
  const op = interpolate(frame, [fps * 0.9, fps * 1.4], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeOut,
  });
  const tx = Math.max(20, anchor.x - width * 0.22);
  const ty = anchor.y - 8;
  return (
    <g opacity={op * visibility}>
      <text
        x={tx}
        y={ty}
        fill="white"
        fontSize={26}
        fontStyle="italic"
        fontFamily="ui-serif, Georgia, Cambria, 'Times New Roman', Times, serif"
      >
        React Native App
      </text>
      <line
        x1={tx + 130}
        y1={ty - 6}
        x2={anchor.x}
        y2={anchor.y}
        stroke="rgba(255,255,255,0.55)"
        strokeWidth={1.2}
        strokeDasharray="6 6"
      />
    </g>
  );
};

// Zod schema lets Remotion Studio render interactive controls for these props.
import { z } from "zod";

export const keynoteSchema = z.object({
  scaleFactor: z.number().min(0).max(1).step(0.02).default(0.7).describe(
    "Linear corner falloff. Layer 0 keeps its corner at ROOT_CORNER_DIST; layer N-1 ends up at (1 − scaleFactor) × ROOT_CORNER_DIST.",
  ),
  consolidateSpacingMultiplier: z
    .number()
    .min(0.5)
    .max(3)
    .step(0.05)
    .default(1.5)
    .describe(
      "After-consolidation vertical spacing, as a multiplier of pre-consolidation spacing.",
    ),
  prismSliceCount: z
    .number()
    .min(2)
    .max(256)
    .step(1)
    .default(48)
    .describe(
      "Number of horizontal cross-section slices that make up the volumetric prism. More slices = smoother gradient but more washout over layers.",
    ),
  prismSliceOpacity: z
    .number()
    .min(0)
    .max(1)
    .step(0.002)
    .default(0.022)
    .describe(
      "Per-slice additive opacity. Lower values keep the layers behind the prism readable.",
    ),
});

export type KeynoteSceneProps = z.infer<typeof keynoteSchema>;

export const KeynoteScene: React.FC<KeynoteSceneProps> = ({
  scaleFactor,
  consolidateSpacingMultiplier,
  prismSliceCount,
  prismSliceOpacity,
}) => {
  const { width, height } = useVideoConfig();
  return (
    <AbsoluteFill style={{ backgroundColor: "#000000" }}>
      <ThreeCanvas
        width={width}
        height={height}
        camera={{ position: [11, 9, 17], fov: 30 }}
        orthographic={false}
      >
        <Scene
          scaleFactor={scaleFactor}
          consolidateSpacingMultiplier={consolidateSpacingMultiplier}
          prismSliceCount={prismSliceCount}
          prismSliceOpacity={prismSliceOpacity}
        />
      </ThreeCanvas>
      <Labels
        scaleFactor={scaleFactor}
        consolidateSpacingMultiplier={consolidateSpacingMultiplier}
      />
    </AbsoluteFill>
  );
};
