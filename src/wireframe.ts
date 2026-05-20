import * as THREE from "three";

export function roundedRectPoints(
  width: number,
  height: number,
  radius: number,
  segments = 8,
): THREE.Vector3[] {
  const w = width / 2;
  const h = height / 2;
  const r = Math.min(radius, w, h);
  const corners = [
    { cx: w - r, cy: -h + r, startA: -Math.PI / 2 },
    { cx: w - r, cy: h - r, startA: 0 },
    { cx: -w + r, cy: h - r, startA: Math.PI / 2 },
    { cx: -w + r, cy: -h + r, startA: Math.PI },
  ];
  const path: THREE.Vector3[] = [];
  for (const c of corners) {
    for (let i = 0; i <= segments; i++) {
      const a = c.startA + (i / segments) * (Math.PI / 2);
      path.push(
        new THREE.Vector3(c.cx + Math.cos(a) * r, c.cy + Math.sin(a) * r, 0),
      );
    }
  }
  path.push(path[0].clone());
  const segs: THREE.Vector3[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    segs.push(path[i], path[i + 1]);
  }
  return segs;
}

export function rectPoints(
  width: number,
  height: number,
  x = 0,
  y = 0,
): THREE.Vector3[] {
  const w = width / 2;
  const h = height / 2;
  return [
    new THREE.Vector3(x - w, y - h, 0),
    new THREE.Vector3(x + w, y - h, 0),
    new THREE.Vector3(x + w, y - h, 0),
    new THREE.Vector3(x + w, y + h, 0),
    new THREE.Vector3(x + w, y + h, 0),
    new THREE.Vector3(x - w, y + h, 0),
    new THREE.Vector3(x - w, y + h, 0),
    new THREE.Vector3(x - w, y - h, 0),
  ];
}

export function xMarkPoints(
  width: number,
  height: number,
  x = 0,
  y = 0,
): THREE.Vector3[] {
  const w = width / 2;
  const h = height / 2;
  return [
    new THREE.Vector3(x - w, y - h, 0),
    new THREE.Vector3(x + w, y + h, 0),
    new THREE.Vector3(x + w, y - h, 0),
    new THREE.Vector3(x - w, y + h, 0),
  ];
}

export function circlePoints(
  radius: number,
  x = 0,
  y = 0,
  segments = 32,
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const a1 = (i / segments) * Math.PI * 2;
    const a2 = ((i + 1) / segments) * Math.PI * 2;
    pts.push(
      new THREE.Vector3(x + Math.cos(a1) * radius, y + Math.sin(a1) * radius, 0),
    );
    pts.push(
      new THREE.Vector3(x + Math.cos(a2) * radius, y + Math.sin(a2) * radius, 0),
    );
  }
  return pts;
}

export function linePoints(
  p1: [number, number],
  p2: [number, number],
): THREE.Vector3[] {
  return [
    new THREE.Vector3(p1[0], p1[1], 0),
    new THREE.Vector3(p2[0], p2[1], 0),
  ];
}
