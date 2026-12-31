import * as THREE from "three";
import { isDirectFeatureCylinderHit, type DirectFaceSelection, type DirectFeatureCylinder } from "@/lib/directModeling";
import type { WorkplaneShape } from "@/types/layerling";
import { RENDER_LAYER_HELPERS } from "@/components/workplane/ViewportOverlays";

function selectedImportedFaceGeometry(shape: WorkplaneShape, face: DirectFaceSelection, cylinder?: DirectFeatureCylinder | null) {
  const mesh = shape.importedMesh;
  if (!mesh?.brepStep || !face.pointLocal || !face.normalLocal) return null;
  const [px, py, pz] = face.pointLocal;
  const [nx, ny, nz] = face.normalLocal;
  const positions = mesh.positions;
  const selected: number[] = [];
  for (let offset = 0; offset + 8 < positions.length; offset += 9) {
    const ax = positions[offset];
    const ay = positions[offset + 1];
    const az = positions[offset + 2];
    const abx = positions[offset + 3] - ax;
    const aby = positions[offset + 4] - ay;
    const abz = positions[offset + 5] - az;
    const acx = positions[offset + 6] - ax;
    const acy = positions[offset + 7] - ay;
    const acz = positions[offset + 8] - az;
    const tx = aby * acz - abz * acy;
    const ty = abz * acx - abx * acz;
    const tz = abx * acy - aby * acx;
    const length = Math.hypot(tx, ty, tz);
    if (length < 1e-8) continue;
    if (cylinder) {
      const center = [ax + (abx + acx) / 3, ay + (aby + acy) / 3, az + (abz + acz) / 3];
      if (!isDirectFeatureCylinderHit(cylinder, center, [tx, ty, tz], face.pointLocal, face.normalLocal)) continue;
    } else {
      if ((tx * nx + ty * ny + tz * nz) / length < 0.999) continue;
      if (Math.abs((ax - px) * nx + (ay - py) * ny + (az - pz) * nz) > 0.02) continue;
    }
    selected.push(
      ax, ay, az,
      positions[offset + 3], positions[offset + 4], positions[offset + 5],
      positions[offset + 6], positions[offset + 7], positions[offset + 8],
    );
  }
  if (selected.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(selected, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function createDirectModelingManipulator(shape: WorkplaneShape, face: DirectFaceSelection, cylinder?: DirectFeatureCylinder | null) {
  if (
    shape.importedMesh?.brepStep
    && face.pointLocal
    && face.normalLocal
    && shape.rotation === 0
    && (shape.rotationX ?? 0) === 0
    && (shape.rotationZ ?? 0) === 0
    && !shape.mirrorX
    && !shape.mirrorY
    && !shape.mirrorZ
    && Math.abs(shape.width - shape.importedMesh.baseWidth) < 1e-6
    && Math.abs(shape.depth - shape.importedMesh.baseDepth) < 1e-6
    && Math.abs(shape.height - shape.importedMesh.baseHeight) < 1e-6
  ) {
    const geometry = selectedImportedFaceGeometry(shape, face, cylinder);
    if (!geometry) return null;
    const group = new THREE.Group();
    group.position.set(shape.x, shape.elevation ?? 0, shape.z);
    const highlight = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color: "#16b9ef",
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    highlight.layers.set(RENDER_LAYER_HELPERS);
    group.add(highlight);

    const point = new THREE.Vector3(...face.pointLocal);
    const normal = new THREE.Vector3(...face.normalLocal).normalize().multiplyScalar(cylinder ? -1 : 1);
    const arrow = new THREE.ArrowHelper(normal, point.clone().addScaledVector(normal, 0.15), 12, 0x16b9ef, 3, 1.5);
    arrow.traverse((object) => object.layers.set(RENDER_LAYER_HELPERS));
    group.add(arrow);
    return group;
  }

  if (shape.kind !== "box" || shape.rotation !== 0 || (shape.rotationX ?? 0) !== 0 || (shape.rotationZ ?? 0) !== 0) return null;

  const center = new THREE.Vector3(shape.x, (shape.elevation ?? 0) + shape.height / 2, shape.z);
  const normal = new THREE.Vector3(face.axis === "x" ? face.side : 0, face.axis === "y" ? face.side : 0, face.axis === "z" ? face.side : 0);
  if (face.axis === "x") center.x += normal.x * shape.width / 2;
  else if (face.axis === "y") center.y += normal.y * shape.height / 2;
  else center.z += normal.z * shape.depth / 2;

  const geometry = face.axis === "x"
    ? new THREE.PlaneGeometry(shape.depth, shape.height)
    : face.axis === "y"
      ? new THREE.PlaneGeometry(shape.width, shape.depth)
      : new THREE.PlaneGeometry(shape.width, shape.height);
  if (face.axis === "x") geometry.rotateY(Math.PI / 2);
  else if (face.axis === "y") geometry.rotateX(-Math.PI / 2);
  const group = new THREE.Group();
  const highlight = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: "#16b9ef",
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  highlight.position.copy(center).addScaledVector(normal, 0.005);
  highlight.layers.set(RENDER_LAYER_HELPERS);
  group.add(highlight);

  const arrowOrigin = center.clone().addScaledVector(normal, 0.15);
  const arrow = new THREE.ArrowHelper(normal, arrowOrigin, 12, 0x16b9ef, 3, 1.5);
  arrow.traverse((object) => object.layers.set(RENDER_LAYER_HELPERS));
  group.add(arrow);
  return group;
}
