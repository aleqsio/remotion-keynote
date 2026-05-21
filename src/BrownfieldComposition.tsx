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
import { roundedRectPoints, rectPoints } from "./wireframe";
import { UI, renderLayerBboxes } from "./uiRenderer";

const easeInOut = Easing.bezier(0.4, 0, 0.2, 1);
const easeOut = Easing.bezier(0.16, 1, 0.3, 1);

// 12s loop @ 60fps. Phase 1 (~0.00–0.56) packages five source files into an
// open wireframe box that then seals as an .aar. Phase 2 (~0.60–0.95) brings
// a wireframe phone in from the right and pulses arc arrows back and forth
// between the .aar and the running Android app.
export const BROWNFIELD_LOOP_FRAMES = 720;

// =============================================================================
// Wireframe primitive + black face fill — same vocabulary every composition in
// this project uses: white line segments on a polygon-offset black surface so
// back-facing geometry is occluded without z-fighting the outlines.
// =============================================================================

const Wireframe: React.FC<{
  points: THREE.Vector3[];
  opacity?: number;
  color?: string;
}> = ({ points, opacity = 1, color = "#ffffff" }) => {
  const geom = useMemo(
    () => new THREE.BufferGeometry().setFromPoints(points),
    [points],
  );
  return (
    <lineSegments geometry={geom}>
      <lineBasicMaterial color={color} transparent opacity={opacity} />
    </lineSegments>
  );
};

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

// =============================================================================
// Package — same model as AIBoxScene: a 5-face wireframe body (bottom + 4
// walls, no top) plus a single back-hinged lid that swings open during phase 1
// while files are dropped in, then closes again to seal the .aar.
// =============================================================================

const PKG = 1.3;
const HPKG = PKG / 2;

function boxBodyEdges(): THREE.Vector3[] {
  const s = HPKG;
  const pts: THREE.Vector3[] = [];
  const add = (a: [number, number, number], b: [number, number, number]) => {
    pts.push(new THREE.Vector3(...a), new THREE.Vector3(...b));
  };
  // Bottom rectangle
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

const Lid: React.FC<{ opacity: number }> = ({ opacity }) => {
  const lidPts = useMemo(() => lidEdges(PKG), []);
  return (
    <>
      <FaceFill
        width={PKG}
        height={PKG}
        position={[0, 0, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        opacity={opacity}
      />
      <Wireframe points={lidPts} opacity={opacity} />
    </>
  );
};

// Box body + back-hinged lid. Hinge sits at (y=+s, z=-s) so rotating -lidAngle
// around X swings the front edge of the lid up and back — the exact same
// gesture AIBoxScene uses for its opening lid.
const Package: React.FC<{ lidAngle: number; opacity: number }> = ({
  lidAngle,
  opacity,
}) => {
  const bodyPts = useMemo(boxBodyEdges, []);
  const s = HPKG;
  const size = PKG;
  return (
    <group>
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
      <group position={[0, s, -s]} rotation={[-lidAngle, 0, 0]}>
        <group position={[0, 0, s]}>
          <Lid opacity={opacity} />
        </group>
      </group>
    </group>
  );
};

// =============================================================================
// File card — thin wireframe sheet representing one source file. Outline +
// a few decorative content lines + a folded-corner mark so it reads as a
// document at a glance.
// =============================================================================

const CARD_W = 0.7;
const CARD_H = 0.9;

// Each card is drawn like a technical-drawing sheet: double-line border, a
// 3-cell title block strip along the bottom, a small orthographic + isometric
// schematic in the upper drawing area, a dimension line with end ticks, and
// ruler ticks running along the right edge.
function cardEdges(): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const w = CARD_W;
  const h = CARD_H;
  const hw = w / 2;
  const hh = h / 2;
  const margin = 0.06;

  // Double-line border — outer trim line + inner drawing-area boundary.
  pts.push(...rectPoints(w, h));
  pts.push(...rectPoints(w - margin * 2, h - margin * 2));

  // Title block: a strip across the bottom of the drawing area, split by two
  // vertical dividers into three cells (typical "name / rev / date" layout).
  const tbH = 0.16;
  const innerLeft = -hw + margin;
  const innerRight = hw - margin;
  const innerBottom = -hh + margin;
  const tbTop = innerBottom + tbH;
  pts.push(
    new THREE.Vector3(innerLeft, tbTop, 0),
    new THREE.Vector3(innerRight, tbTop, 0),
  );
  const innerW = w - margin * 2;
  for (let i = 1; i < 3; i++) {
    const x = innerLeft + (innerW * i) / 3;
    pts.push(
      new THREE.Vector3(x, tbTop, 0),
      new THREE.Vector3(x, innerBottom, 0),
    );
  }

  // Schematic in the upper drawing area — a small front-face rectangle plus
  // iso extrusion lines giving it a 3D feel, like a CAD part view.
  const cx = -0.05;
  const cy = 0.14;
  const s = 0.18;
  pts.push(...rectPoints(s, s, cx, cy));
  const ox = 0.09;
  const oy = 0.07;
  // Iso depth lines from each visible front corner
  pts.push(
    new THREE.Vector3(cx - s / 2, cy + s / 2, 0),
    new THREE.Vector3(cx - s / 2 + ox, cy + s / 2 + oy, 0),
    new THREE.Vector3(cx + s / 2, cy + s / 2, 0),
    new THREE.Vector3(cx + s / 2 + ox, cy + s / 2 + oy, 0),
    new THREE.Vector3(cx + s / 2, cy - s / 2, 0),
    new THREE.Vector3(cx + s / 2 + ox, cy - s / 2 + oy, 0),
  );
  // Back-face edges connecting the iso extrusions
  pts.push(
    new THREE.Vector3(cx - s / 2 + ox, cy + s / 2 + oy, 0),
    new THREE.Vector3(cx + s / 2 + ox, cy + s / 2 + oy, 0),
    new THREE.Vector3(cx + s / 2 + ox, cy + s / 2 + oy, 0),
    new THREE.Vector3(cx + s / 2 + ox, cy - s / 2 + oy, 0),
  );

  // Dimension line with end ticks, sitting just below the schematic — the
  // classic engineering-drawing measurement annotation.
  const dimY = cy - s / 2 - 0.08;
  const dimL = cx - s / 2;
  const dimR = cx + s / 2 + ox;
  pts.push(
    new THREE.Vector3(dimL, dimY, 0),
    new THREE.Vector3(dimR, dimY, 0),
    new THREE.Vector3(dimL, dimY - 0.035, 0),
    new THREE.Vector3(dimL, dimY + 0.035, 0),
    new THREE.Vector3(dimR, dimY - 0.035, 0),
    new THREE.Vector3(dimR, dimY + 0.035, 0),
  );

  // Ruler ticks along the right edge of the drawing area, spaced through the
  // height above the title block. Every third tick is longer to read as a
  // major graduation.
  const drawTop = hh - margin;
  for (let i = 1; i <= 6; i++) {
    const y = tbTop + (i / 7) * (drawTop - tbTop);
    const len = i % 3 === 0 ? 0.06 : 0.03;
    pts.push(
      new THREE.Vector3(innerRight - len, y, 0),
      new THREE.Vector3(innerRight, y, 0),
    );
  }

  return pts;
}

const FileCard: React.FC<{ opacity: number }> = ({ opacity }) => {
  const pts = useMemo(cardEdges, []);
  return (
    <>
      <FaceFill
        width={CARD_W}
        height={CARD_H}
        position={[0, 0, 0]}
        rotation={[0, 0, 0]}
        opacity={opacity * 0.9}
      />
      <Wireframe points={pts} opacity={opacity} />
    </>
  );
};

// =============================================================================
// Phone — the same mockup KeynoteScene uses: a rounded-rect shape extruded
// with a bevel (40° edge threshold filters the rounded-corner facets out of
// the outline), the screen frame drawn flush on the top face, and the actual
// uiData.json layout rendered onto the screen via renderLayerBboxes. Sizing
// constants mirror Composition.tsx exactly so the proportions match.
// =============================================================================

const BASE_SCALE = 0.0081;
const PHONE_BEZEL_X = 0.18;
const PHONE_BEZEL_Y = 0.38;
const PHONE_D = 0.26;
const PHONE_BEVEL = 0.06;
const PHONE_W = UI.screen.w * BASE_SCALE + PHONE_BEZEL_X * 2;
const PHONE_H = UI.screen.h * BASE_SCALE + PHONE_BEZEL_Y * 2;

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
      <group position={[0, 0, PHONE_D / 2 + PHONE_BEVEL + 0.005]}>
        <lineSegments geometry={screenGeom}>
          <lineBasicMaterial color="#ffffff" transparent opacity={opacity} />
        </lineSegments>
      </group>
    </group>
  );
};

// Screen content rendered from uiData.json — the same line-art tree
// PhoneScreenUI in Composition.tsx draws, scaled to fill the screen area
// (UI.screen.w × UI.screen.h at BASE_SCALE). The root view (UI.path[0])
// gives the full app layout.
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
// Camera — perspective view that gently dollies between two anchored poses:
//   phase 1: centered on the package while it's being filled
//   phase 2: pulled back and panned right, fitting both .aar and phone in
// A subtle bob/sway runs through phase 2 so the static comm scene still
// breathes. Both Scene and Overlay project through cameraStateAt() so 3D and
// SVG labels/arrows stay locked together.
// =============================================================================

const CAM_P1_POS = new THREE.Vector3(2.6, 3.6, 14.0);
const CAM_P1_LOOK = new THREE.Vector3(-1.6, 0.3, 0);
// Phase 2 frames the much taller iPhone-proportioned mockup alongside the
// sealed package, so the camera is pulled back further than phase 1.
const CAM_P2_POS = new THREE.Vector3(3.4, 1.6, 19.0);
const CAM_P2_LOOK = new THREE.Vector3(2.6, -0.3, 0);
const CAM_FOV = 32;

function cameraStateAt(loopT: number): {
  position: THREE.Vector3;
  lookAt: THREE.Vector3;
} {
  const t = interpolate(loopT, [0.55, 0.66], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const pos = CAM_P1_POS.clone().lerp(CAM_P2_POS, t);
  const look = CAM_P1_LOOK.clone().lerp(CAM_P2_LOOK, t);
  if (loopT > 0.66) {
    const breath = (loopT - 0.66) * Math.PI * 2;
    pos.x += Math.cos(breath) * 0.15;
    pos.y += Math.sin(breath * 0.8) * 0.08;
  }
  return { position: pos, lookAt: look };
}

const CameraRig: React.FC<{ loopT: number }> = ({ loopT }) => {
  const { camera } = useThree();
  const { position, lookAt } = cameraStateAt(loopT);
  camera.position.copy(position);
  camera.lookAt(lookAt);
  camera.updateMatrixWorld();
  return null;
};

// =============================================================================
// File list — the five source files appear as a vertical stack hovering
// alongside the open package, all labels visible at once like a directory
// listing. After a hold beat the entire stack compresses simultaneously into
// the package, the flaps seal, and the .aar tag drops in underneath.
// =============================================================================

const FILES = [
  "ReactNativeHostManager",
  "ReactNativeViewController",
  "ReactNativeViewFactory",
  "JS Bundle",
  "AndroidManifest",
];

// Stack origin — sits to the LEFT of the package as a vertical file list, with
// a slight forward-Z offset so the cards catch the 3/4 camera angle and read
// as a column rather than a single overlapped silhouette. From this column the
// cards slide right and downward into the open package.
// Step is strictly larger than CARD_H so the cards in the column never
// overlap each other — the stack reads as a clean list of separate sheets.
const STACK_X = -3.0;
const STACK_TOP_Y = 2.0;
const STACK_STEP = 1.0;
const STACK_Z = 0.55;

function cardHomePosition(i: number): THREE.Vector3 {
  return new THREE.Vector3(
    STACK_X + i * 0.04,
    STACK_TOP_Y - i * STACK_STEP,
    STACK_Z - i * 0.02,
  );
}

// Single shared flight window — every card takes off and lands together,
// each tracing its own arc into the open lid in parallel.
const FILES_VISIBLE_START = 0.06;
const FLIGHT_START = 0.12;
const FLIGHT_END = 0.26;

function fileWindow(_i: number): [number, number] {
  return [FLIGHT_START, FLIGHT_END];
}

// Target landing point inside the box for file i — small per-file offset so
// the stack of files inside the sealed package reads as a small pile rather
// than every card converging to the same point.
function fileTargetInsideBox(i: number): THREE.Vector3 {
  return new THREE.Vector3(
    Math.sin(i * 1.3) * 0.18,
    -0.25 + Math.cos(i * 0.9) * 0.08,
    Math.sin(i * 0.7) * 0.18,
  );
}

// Quadratic bezier from start → end. The control point sits DIRECTLY ABOVE
// the target (cx = end.x, cz = end.z), at height ctrlY. That shape sweeps the
// card up and across early, then drops it straight down onto the target — so
// the descent past the box rim happens within the box's XZ footprint and the
// card enters cleanly through the open top instead of clipping a side wall.
function arcPosition(
  start: THREE.Vector3,
  end: THREE.Vector3,
  ctrlY: number,
  t: number,
): THREE.Vector3 {
  const u = 1 - t;
  return new THREE.Vector3(
    u * u * start.x + 2 * u * t * end.x + t * t * end.x,
    u * u * start.y + 2 * u * t * ctrlY + t * t * end.y,
    u * u * start.z + 2 * u * t * end.z + t * t * end.z,
  );
}

// Desired apex height for every card's arc. The actual bezier peak Y at
// t=0.5 is 0.25·home.y + 0.5·ctrlY + 0.25·target.y, so we solve for ctrlY
// to give every card the same world-Y peak — about 1.2 above the box rim,
// which is comfortably clear of the open lid for all five files.
const ARC_PEAK_Y = HPKG + 1.2;
function ctrlYFor(home: THREE.Vector3, target: THREE.Vector3): number {
  return 2 * ARC_PEAK_Y - 0.5 * home.y - 0.5 * target.y;
}


// =============================================================================
// Scene (3D content)
// =============================================================================

const PHONE_X = 5.6;
const PHONE_Y = 0.0;
// The phone is rotated to face the box (its screen tilts toward -X). Subtle
// angle so the 3D structure of the bevel/screen reads from the camera POV.
const PHONE_ROT_Y = -0.45;

const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const loopT = (frame % BROWNFIELD_LOOP_FRAMES) / BROWNFIELD_LOOP_FRAMES;

  // Lid opens during the file fill, then closes again to seal the .aar.
  // Combining open/close ramps with min() gives a clean rise-then-fall curve.
  const lidOpen = interpolate(loopT, [0.04, 0.10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeOut,
  });
  const lidClose = interpolate(loopT, [0.28, 0.34], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeInOut,
  });
  const lidAngle = Math.PI * 0.78 * Math.min(lidOpen, lidClose);

  const sceneOpacity = interpolate(
    loopT,
    [0.0, 0.04, 0.95, 1.0],
    [0, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  const phoneEnter = interpolate(loopT, [0.60, 0.70], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: easeOut,
  });

  return (
    <>
      <CameraRig loopT={loopT} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[10, 15, 10]} intensity={0.5} />

      <group position={[0, 0, 0]}>
        <Package lidAngle={lidAngle} opacity={sceneOpacity} />
      </group>

      {/* Each card waits in the stack until its flight window, then arcs up
          over the open lid and drops down inside the box. After its window
          ends, the card is inside the sealed package and is no longer drawn. */}
      {FILES.map((_, i) => {
        const [start, end] = fileWindow(i);
        const home = cardHomePosition(i);
        const target = fileTargetInsideBox(i);
        // Stack-visible ramp for the held position before flight begins.
        const stackVis = interpolate(
          loopT,
          [FILES_VISIBLE_START - 0.04, FILES_VISIBLE_START, start - 0.01, start],
          [0, 1, 1, 1],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        );
        // During flight, render the card along the arc; once it's landed
        // inside the (now-closing) box, drop it from the scene.
        if (loopT < start) {
          return (
            <group
              key={i}
              position={[home.x, home.y, home.z]}
            >
              <FileCard opacity={sceneOpacity * stackVis} />
            </group>
          );
        }
        if (loopT >= end) return null;
        const tCard = interpolate(loopT, [start, end], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: easeInOut,
        });
        const pos = arcPosition(home, target, ctrlYFor(home, target), tCard);
        // Slight tumble through the arc plus a shrink as the card enters the
        // box, so it reads as "dropping inside" rather than just translating.
        const tilt = tCard * Math.PI * 0.55;
        const scale = 1 - tCard * 0.45;
        // Quick fade once the card is past the box rim — it's now hidden by
        // the box walls anyway, and a soft fade avoids a hard pop.
        const flightOpacity = interpolate(
          tCard,
          [0.0, 0.85, 1.0],
          [1, 1, 0],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        );
        return (
          <group
            key={i}
            position={[pos.x, pos.y, pos.z]}
            rotation={[tilt * 0.4, -tilt * 0.3, tilt * 0.2]}
            scale={scale}
          >
            <FileCard opacity={sceneOpacity * flightOpacity} />
          </group>
        );
      })}

      {phoneEnter > 0.001 ? (
        <group
          position={[PHONE_X + (1 - phoneEnter) * 5.0, PHONE_Y, 0]}
          rotation={[0, PHONE_ROT_Y, 0]}
        >
          <Phone opacity={sceneOpacity * phoneEnter} />
        </group>
      ) : null}
    </>
  );
};

// =============================================================================
// 2D overlay — file-name labels with dashed callouts, the .aar tag once the
// package seals, and the two arc arrows pulsing data between the .aar and the
// phone. World→screen projection uses a fresh PerspectiveCamera that mirrors
// the live CameraRig state for the current frame.
// =============================================================================

function makeProjector(width: number, height: number, loopT: number) {
  const cam = new THREE.PerspectiveCamera(CAM_FOV, width / height, 0.1, 1000);
  const { position, lookAt } = cameraStateAt(loopT);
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

function arcPath(
  a: { x: number; y: number },
  b: { x: number; y: number },
  bulge: number,
): string {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2 + bulge;
  return `M ${a.x},${a.y} Q ${mx},${my} ${b.x},${b.y}`;
}

const Overlay: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const loopT = (frame % BROWNFIELD_LOOP_FRAMES) / BROWNFIELD_LOOP_FRAMES;
  const project = makeProjector(width, height, loopT);

  const sceneOpacity = interpolate(
    loopT,
    [0.0, 0.04, 0.95, 1.0],
    [0, 1, 1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );

  // ---------- File-name list (one label per card, sitting beside the stack) ----------
  // Each label is anchored at its card's stack home position, then fades out
  // when that card begins its flight arc — so the list visibly shrinks as
  // files are taken off the top and tossed into the box.
  const labels = FILES.map((name, i) => {
    const [start] = fileWindow(i);
    const visible = interpolate(
      loopT,
      [
        FILES_VISIBLE_START - 0.04,
        FILES_VISIBLE_START,
        start - 0.01,
        start + 0.02,
      ],
      [0, 1, 1, 0],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
    );
    if (visible <= 0.001) return null;
    const home = cardHomePosition(i);
    const a = project(home.x, home.y, home.z);
    // Stack sits to the LEFT of the package — labels extend further left so
    // they don't overlap the cards or run into the package on the right.
    const offsetX = 80;
    return (
      <g key={i} opacity={sceneOpacity * visible}>
        <line
          x1={a.x}
          y1={a.y}
          x2={a.x - offsetX + 6}
          y2={a.y}
          stroke="rgba(255,255,255,0.55)"
          strokeWidth={1.2}
          strokeDasharray="5 5"
        />
        <text
          x={a.x - offsetX}
          y={a.y + 6}
          fill="#ffffff"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize={18}
          fontWeight={500}
          textAnchor="end"
        >
          {name}
        </text>
      </g>
    );
  });

  // ---------- .aar tag — sits underneath the sealed package ----------
  const aarVis = interpolate(loopT, [0.34, 0.40, 0.95, 0.97], [0, 1, 1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const aarAnchor = project(0, -HPKG, 0);
  const aarLabelPos = project(0, -HPKG - 1.1, 0);

  // ---------- Communication arrows (phase 2) ----------
  const commVis = interpolate(loopT, [0.66, 0.74, 0.93, 0.96], [0, 1, 1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const pkgRightHigh = project(HPKG + 0.05, 0.45, 0);
  const pkgRightLow = project(HPKG + 0.05, -0.45, 0);
  // Phone left edge in world coords — phone is at PHONE_X rotated by
  // PHONE_ROT_Y around Y, so its visible left edge sits a bit closer to the
  // camera. We approximate with a forward Z offset and a half-width X offset.
  const phoneLeftX = PHONE_X + Math.cos(PHONE_ROT_Y) * (-PHONE_W / 2);
  const phoneLeftZ = Math.sin(-PHONE_ROT_Y) * (-PHONE_W / 2);
  const phoneLeftHigh = project(phoneLeftX, PHONE_Y + 2.0, phoneLeftZ);
  const phoneLeftLow = project(phoneLeftX, PHONE_Y - 2.0, phoneLeftZ);

  // Pulse the dashes along each arc continuously. Top arc travels package→phone
  // (negative offset slides forward); bottom arc reverses direction.
  const dashOffsetTop = -frame * 0.9;
  const dashOffsetBot = frame * 0.9;

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg
        width={width}
        height={height}
        style={{ position: "absolute", inset: 0 }}
      >
        <defs>
          <marker
            id="bf-arrowhead"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#ffffff" />
          </marker>
        </defs>

        {labels}

        {aarVis > 0.001 ? (
          <g opacity={sceneOpacity * aarVis}>
            {/* Callout drops from the underside of the package down to the
                top of the .aar text. */}
            <line
              x1={aarAnchor.x}
              y1={aarAnchor.y + 6}
              x2={aarLabelPos.x}
              y2={aarLabelPos.y - 32}
              stroke="rgba(255,255,255,0.55)"
              strokeWidth={1.2}
              strokeDasharray="5 5"
            />
            <text
              x={aarLabelPos.x}
              y={aarLabelPos.y}
              fill="#ffffff"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              fontSize={44}
              fontWeight={600}
              textAnchor="middle"
            >
              .aar
            </text>
          </g>
        ) : null}

        {commVis > 0.001 ? (
          <g opacity={sceneOpacity * commVis}>
            {/* Package → Phone, arcing upward */}
            <path
              d={arcPath(pkgRightHigh, phoneLeftHigh, -130)}
              fill="none"
              stroke="#ffffff"
              strokeWidth={1.8}
              strokeDasharray="10 10"
              strokeDashoffset={dashOffsetTop}
              markerEnd="url(#bf-arrowhead)"
            />
            <text
              x={(pkgRightHigh.x + phoneLeftHigh.x) / 2}
              y={Math.min(pkgRightHigh.y, phoneLeftHigh.y) - 78}
              fill="#ffffff"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              fontSize={18}
              textAnchor="middle"
              opacity={0.85}
            >
              event →
            </text>

            {/* Phone → Package, arcing downward */}
            <path
              d={arcPath(phoneLeftLow, pkgRightLow, 130)}
              fill="none"
              stroke="#ffffff"
              strokeWidth={1.8}
              strokeDasharray="10 10"
              strokeDashoffset={dashOffsetBot}
              markerEnd="url(#bf-arrowhead)"
            />
            <text
              x={(pkgRightLow.x + phoneLeftLow.x) / 2}
              y={Math.max(pkgRightLow.y, phoneLeftLow.y) + 92}
              fill="#ffffff"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              fontSize={18}
              textAnchor="middle"
              opacity={0.85}
            >
              ← callback
            </text>
          </g>
        ) : null}
      </svg>
    </AbsoluteFill>
  );
};

// =============================================================================
// Composition export
// =============================================================================

export const brownfieldSchema = z.object({});
export type BrownfieldSceneProps = z.infer<typeof brownfieldSchema>;

export const BrownfieldScene: React.FC<BrownfieldSceneProps> = () => {
  const { width, height } = useVideoConfig();
  return (
    <AbsoluteFill style={{ backgroundColor: "#000000" }}>
      <ThreeCanvas
        width={width}
        height={height}
        camera={{
          position: [CAM_P1_POS.x, CAM_P1_POS.y, CAM_P1_POS.z],
          fov: CAM_FOV,
          near: 0.1,
          far: 100,
        }}
        orthographic={false}
      >
        <Scene />
      </ThreeCanvas>
      <Overlay />
    </AbsoluteFill>
  );
};
