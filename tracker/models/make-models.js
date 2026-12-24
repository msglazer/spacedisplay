// Makes the built-in satellite models: node models/make-models.js
// Each is a few colored boxes. Units are meters; +Z is the direction of travel and +Y is away from
// the Earth, which is what the app expects of your own models too.

import fs from 'node:fs';
import path from 'node:path';

const GOLD = [0.85, 0.62, 0.2], GREY = [0.62, 0.65, 0.7], WHITE = [0.9, 0.91, 0.93], BLUE = [0.1, 0.2, 0.62], DARK = [0.16, 0.17, 0.2];
// [color, center x y z, size x y z]
const wings = (reach, width, long) => [-1, 1].flatMap((side) => [
  [GREY, side * (width / 2 + reach * 0.06), 0, 0, reach * 0.12, 0.06, 0.06],
  ...[0, 1, 2].map((i) => [BLUE, side * (width / 2 + reach * (0.12 + (i + 0.5) * 0.293)), 0, 0, reach * 0.28, 0.03, long]),
]);
const MODELS = {
  cubesat: [
    [WHITE, 0, 0, 0, 1, 1, 3],
    [DARK, 0, 0, 0, 1.02, 1.02, 0.12],
    [GOLD, 0, -0.52, 0.9, 0.7, 0.06, 0.7],
    [BLUE, -1.55, 0.45, 0, 2, 0.06, 2.9],
    [BLUE, 1.55, 0.45, 0, 2, 0.06, 2.9],
    [GREY, 0, 0.9, -1.4, 0.04, 0.9, 0.04],
  ],
  panels: [
    [GOLD, 0, 0, 0, 1.5, 1.6, 2.4],
    [WHITE, 0, -0.95, 0.4, 1, 0.35, 1],
    [DARK, 0, -1.2, 0.4, 0.6, 0.2, 0.6],
    [GREY, 0, 0, 1.35, 0.8, 0.8, 0.3],
    ...wings(5, 1.5, 1.7),
  ],
  station: [
    [GREY, 0, 0.5, 0, 22, 0.5, 0.5],
    [WHITE, 0, 0, 0, 1.2, 1.2, 11],
    [WHITE, 0, 0, 3, 5, 1, 1],
    [WHITE, 0, -1, -2, 1, 1.6, 1],
    ...[-10.5, -7.5, 7.5, 10.5].flatMap((x) => [[BLUE, x, 0.5, 4.2, 2, 0.05, 7], [BLUE, x, 0.5, -4.2, 2, 0.05, 7]]),
    [WHITE, -3, 0.5, -2.4, 1.6, 0.05, 3.6],
    [WHITE, 3, 0.5, -2.4, 1.6, 0.05, 3.6],
  ],
};

function glb(boxes) {
  const chunks = [], views = [], accessors = [], materials = [], primitives = [];
  let bytes = 0;
  const add = (array, target, accessor) => {
    const buffer = Buffer.from(array.buffer);
    views.push({ buffer: 0, byteOffset: bytes, byteLength: buffer.length, target });
    accessors.push({ bufferView: views.length - 1, count: array.length / (accessor.type === 'VEC3' ? 3 : 1), ...accessor });
    chunks.push(buffer);
    bytes += buffer.length; // always a multiple of 4 here
    return accessors.length - 1;
  };
  for (const color of new Set(boxes.map((b) => b[0]))) {
    const points = [], normals = [], corners = [];
    for (const [, cx, cy, cz, sx, sy, sz] of boxes.filter((b) => b[0] === color)) {
      const center = [cx, cy, cz], half = [sx / 2, sy / 2, sz / 2];
      for (const axis of [0, 1, 2]) for (const side of [-1, 1]) {
        const [u, v] = [(axis + 1) % 3, (axis + 2) % 3], first = points.length / 3;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const p = [...center], n = [0, 0, 0];
          p[axis] += side * half[axis]; p[u] += side * a * half[u]; p[v] += b * half[v];
          n[axis] = side;
          points.push(...p); normals.push(...n);
        }
        corners.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
    }
    const range = (f) => [0, 1, 2].map((axis) => f(...points.filter((_, i) => i % 3 === axis)));
    const min = range(Math.min).map(Math.fround), max = range(Math.max).map(Math.fround);
    materials.push({
      pbrMetallicRoughness: { baseColorFactor: [...color, 1], metallicFactor: 0.1, roughnessFactor: 0.6 },
      emissiveFactor: color.map((c) => c * 0.35), // so it can still be seen on the night side
    });
    primitives.push({
      attributes: {
        POSITION: add(new Float32Array(points), 34962, { componentType: 5126, type: 'VEC3', min, max }),
        NORMAL: add(new Float32Array(normals), 34962, { componentType: 5126, type: 'VEC3' }),
      },
      indices: add(new Uint32Array(corners), 34963, { componentType: 5125, type: 'SCALAR' }),
      material: materials.length - 1,
    });
  }
  let json = JSON.stringify({
    asset: { version: '2.0', generator: 'make-models.js' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives }],
    materials, accessors, bufferViews: views, buffers: [{ byteLength: bytes }],
  });
  json = json.padEnd(Math.ceil(json.length / 4) * 4);
  const u32 = (...values) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    u32(0x46546c67, 2, 12 + 8 + json.length + 8 + bytes),
    u32(json.length, 0x4e4f534a), Buffer.from(json),
    u32(bytes, 0x004e4942), ...chunks,
  ]);
}

for (const [name, boxes] of Object.entries(MODELS)) {
  fs.writeFileSync(path.join(import.meta.dirname, `${name}.glb`), glb(boxes));
}
