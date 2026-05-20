import * as THREE from "three";
import uiData from "./uiData.json";
import {
  roundedRectPoints,
  rectPoints,
  xMarkPoints,
  circlePoints,
  linePoints,
} from "./wireframe";

export type Bbox = [number, number, number, number]; // x, y, w, h, top-left origin

export interface UINode {
  id: string;
  label?: string;
  bbox: Bbox;
  kind?: string;
  children?: UINode[];
}

export interface PathEntry {
  label: string;
  nodeId: string;
}

export interface UIData {
  screen: { w: number; h: number };
  tree: UINode;
  path: PathEntry[];
}

export const UI: UIData = uiData as unknown as UIData;

// Walk the tree once at module load, build a lookup by id and a flat list of
// leaves (no children) for the "rendered UI" view on the phone.
const NODE_BY_ID = new Map<string, UINode>();
const LEAVES: UINode[] = [];
const ALL_NODES: UINode[] = [];

(function index(node: UINode) {
  NODE_BY_ID.set(node.id, node);
  ALL_NODES.push(node);
  if (node.children && node.children.length > 0) {
    for (const c of node.children) index(c);
  } else {
    LEAVES.push(node);
  }
})(UI.tree);

export function getNodeById(id: string): UINode {
  const n = NODE_BY_ID.get(id);
  if (!n) throw new Error(`UI node "${id}" not found`);
  return n;
}

// =============================================================================
// Coordinate transform — uniform-scale a source bbox (UI pixels, y-down) into
// a target rect in world coords (centered at origin, y-up).
// =============================================================================

interface Frame {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  tw: number;
  th: number;
  cx: number;
  cy: number;
}

function makeFrame(
  source: Bbox,
  targetW: number,
  targetH: number,
  targetCx = 0,
  targetCy = 0,
): Frame {
  const [sx, sy, sw, sh] = source;
  return { sx, sy, sw, sh, tw: targetW, th: targetH, cx: targetCx, cy: targetCy };
}

function frameScale(f: Frame): number {
  return Math.min(f.tw / f.sw, f.th / f.sh);
}

function projectBbox(bb: Bbox, f: Frame) {
  const [x, y, w, h] = bb;
  const s = frameScale(f);
  const midX = f.sx + f.sw / 2;
  const midY = f.sy + f.sh / 2;
  const cx = f.cx + (x + w / 2 - midX) * s;
  const cy = f.cy - (y + h / 2 - midY) * s; // flip y
  const pw = w * s;
  const ph = h * s;
  return { cx, cy, pw, ph };
}

// =============================================================================
// Primitive rendering — kind-keyed (used on the phone screen)
// =============================================================================

function drawPrimitive(node: UINode, f: Frame): THREE.Vector3[] {
  const { cx, cy, pw, ph } = projectBbox(node.bbox, f);
  switch (node.kind) {
    case "image":
      return [
        ...rectPoints(pw, ph, cx, cy),
        ...xMarkPoints(pw * 0.92, ph * 0.92, cx, cy),
      ];
    case "icon":
    case "iconBtn": {
      const r = Math.min(pw, ph) * 0.18;
      return roundedRectPoints(pw, ph, r).map((v) =>
        v.add(new THREE.Vector3(cx, cy, 0)),
      );
    }
    case "tabIcon": {
      const inner = roundedRectPoints(pw * 0.7, ph * 0.7, Math.min(pw, ph) * 0.18).map(
        (v) => v.add(new THREE.Vector3(cx, cy + ph * 0.04, 0)),
      );
      return [...inner, ...circlePoints(Math.min(pw, ph) * 0.08, cx, cy + ph * 0.04)];
    }
    case "chevron": {
      const tipX = cx + pw * 0.35;
      const topY = cy + ph * 0.4;
      const botY = cy - ph * 0.4;
      return [
        ...linePoints([cx - pw * 0.25, topY], [tipX, cy]),
        ...linePoints([tipX, cy], [cx - pw * 0.25, botY]),
      ];
    }
    case "text":
      return linePoints([cx - pw / 2, cy], [cx + pw / 2, cy]);
    case "hline":
      return linePoints([cx - pw / 2, cy], [cx + pw / 2, cy]);
    case "battery":
      return [
        ...rectPoints(pw, ph, cx, cy),
        ...rectPoints(pw * 0.08, ph * 0.5, cx + pw / 2 + pw * 0.04, cy),
      ];
    default:
      // Anything else — just a bbox rectangle.
      return rectPoints(pw, ph, cx, cy);
  }
}

// =============================================================================
// Public API
// =============================================================================

function bboxContainedIn(child: Bbox, parent: Bbox, eps = 0.5): boolean {
  return (
    child[0] >= parent[0] - eps &&
    child[1] >= parent[1] - eps &&
    child[0] + child[2] <= parent[0] + parent[2] + eps &&
    child[1] + child[3] <= parent[1] + parent[3] + eps
  );
}

// Render the "rendered UI" view: all leaves inside `source`, drawn with the
// primitive matching each leaf's kind. Used on the phone screen.
export function renderUI(source: Bbox, targetW: number, targetH: number): THREE.Vector3[] {
  const f = makeFrame(source, targetW, targetH);
  const pts: THREE.Vector3[] = [];
  for (const leaf of LEAVES) {
    if (!bboxContainedIn(leaf.bbox, source)) continue;
    pts.push(...drawPrimitive(leaf, f));
  }
  return pts;
}

// Render the inspector view of one layer: the layer's bbox outline + every
// descendant container/leaf bbox inside it as a rectangle outline. This is
// the "line art of the JSON layer" — every line maps to a real node's bbox.
export function renderLayerBboxes(nodeId: string, targetW: number, targetH: number): THREE.Vector3[] {
  const node = getNodeById(nodeId);
  const f = makeFrame(node.bbox, targetW, targetH);
  const pts: THREE.Vector3[] = [];

  // The layer's own bbox (drawn as a slightly rounded rectangle so it reads
  // as the "card content" frame).
  {
    const { cx, cy, pw, ph } = projectBbox(node.bbox, f);
    const r = Math.min(pw, ph) * 0.04;
    pts.push(
      ...roundedRectPoints(pw, ph, r).map((v) =>
        v.add(new THREE.Vector3(cx, cy, 0)),
      ),
    );
  }

  // Walk the subtree and draw every descendant as its bbox outline.
  function walk(n: UINode) {
    if (n.id !== node.id) {
      const { cx, cy, pw, ph } = projectBbox(n.bbox, f);
      // Text leaves render as a thin horizontal line (their bbox collapsed to
      // the mid-line), so they read as text within the bbox rather than as a
      // tall empty rectangle.
      if (n.kind === "text") {
        pts.push(...linePoints([cx - pw / 2, cy], [cx + pw / 2, cy]));
      } else if (n.kind === "hline") {
        pts.push(...linePoints([cx - pw / 2, cy], [cx + pw / 2, cy]));
      } else {
        pts.push(...rectPoints(pw, ph, cx, cy));
      }
    }
    if (n.children) for (const c of n.children) walk(c);
  }
  walk(node);
  return pts;
}

// =============================================================================
// Card sizing — aspect of the layer's bbox, capped so very thin slivers stay
// readable. Per-layer max dimension shrinks as we zoom in.
// =============================================================================

export function cardSize(
  source: Bbox,
  maxDim: number,
  maxAspect = 6,
): { w: number; h: number } {
  const [, , sw, sh] = source;
  const aspect = Math.min(Math.max(sw / sh, 1 / maxAspect), maxAspect);
  if (aspect >= 1) return { w: maxDim, h: maxDim / aspect };
  return { w: maxDim * aspect, h: maxDim };
}

export function pathBbox(i: number): Bbox {
  return getNodeById(UI.path[i].nodeId).bbox;
}
