/**
 * A small glTF 2.0 model made in code for the 3D source specs: a lime cube
 * (24 corners with flat normals, 12 triangles, one PBR material) packed as a
 * .glb (JSON chunk + BIN chunk), so no binary fixture lives in the repo.
 */

const FACES: Array<{ n: [number, number, number]; c: Array<[number, number, number]> }> = [
  { n: [1, 0, 0], c: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
  { n: [-1, 0, 0], c: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
  { n: [0, 1, 0], c: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]] },
  { n: [0, -1, 0], c: [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]] },
  { n: [0, 0, 1], c: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { n: [0, 0, -1], c: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
];

const pad4 = (b: Buffer, fill: number): Buffer => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]) : b);

export function cubeGlb(): Buffer {
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  FACES.forEach((f, i) => {
    for (const c of f.c) { pos.push(...c); nor.push(...f.n); }
    const o = i * 4;
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
  const p = Buffer.from(new Float32Array(pos).buffer), n = Buffer.from(new Float32Array(nor).buffer), x = Buffer.from(new Uint16Array(idx).buffer);
  const bin = pad4(Buffer.concat([p, n, x]), 0);
  const json = {
    asset: { version: '2.0', generator: 'cue-e2e' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Cube' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.78, 0.94, 0, 1], metallicFactor: 0.1, roughnessFactor: 0.6 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: p.length, target: 34962 }, { buffer: 0, byteOffset: p.length, byteLength: n.length, target: 34962 }, { buffer: 0, byteOffset: p.length + n.length, byteLength: x.length, target: 34963 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
  };
  const j = pad4(Buffer.from(JSON.stringify(json), 'utf8'), 0x20);
  const head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  const total = 12 + 8 + j.length + 8 + bin.length;
  head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
  jh.writeUInt32LE(j.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jh, j, bh, bin]);
}
