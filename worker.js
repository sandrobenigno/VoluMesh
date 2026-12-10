// Web Worker: Voxelização -> Fechamento Morfológico (3D EDT) -> Flood-Fill -> Blur -> Surface Nets -> Taubin Smoothing

const INF = 1e9;

let currentLang = 'pt';
const PROGRESS_I18N = {
  pt: {
    bbox: 'Calculando bounding box...',
    voxelize: (g) => `Voxelizando (${g})...`,
    closing: 'Aplicando fechamento morfológico (Vacuum Form)...',
    flood: 'Isolando casca externa contínua...',
    sdf: 'Calculando campo de distância (SDF)...',
    blur: 'Suavizando campo de distância...',
    nets: 'Extraindo malha (Surface Nets)...',
    taubin: 'Refinando superfície (Taubin)...',
    bilateral: 'Suavização bilateral por normais (removendo degraus)...',
    fit: 'Ajustando vértices às normais suavizadas...',
    decimate: 'Decimando regiões de baixa curvatura (QEM)...',
  },
  en: {
    bbox: 'Computing bounding box...',
    voxelize: (g) => `Voxelizing (${g})...`,
    closing: 'Applying morphological closing (Vacuum Form)...',
    flood: 'Isolating continuous outer shell...',
    sdf: 'Computing signed distance field (SDF)...',
    blur: 'Smoothing distance field...',
    nets: 'Extracting mesh (Surface Nets)...',
    taubin: 'Refining surface (Taubin)...',
    bilateral: 'Bilateral normal smoothing (removing stair-steps)...',
    fit: 'Fitting vertices to smoothed normals...',
    decimate: 'Decimating low-curvature regions (QEM)...',
  },
};

self.onmessage = (e) => {
  const data = e.data;
  currentLang = data.lang === 'en' ? 'en' : 'pt';
  try {
    const t0 = performance.now();
    if (data.type === 'postprocess') {
      const result = runPostProcess(
        data.positions,
        data.indices,
        data.postSmooth,
        data.creaseAngleDeg,
        data.decimateRatio
      );
      const elapsedMs = Math.round(performance.now() - t0);
      self.postMessage(
        {
          ok: true,
          isPost: true,
          positions: result.positions,
          indices: result.indices,
          stats: {
            vertices: result.positions.length / 3,
            triangles: result.indices.length / 3,
            elapsedMs,
          },
        },
        [result.positions.buffer, result.indices.buffer]
      );
      return;
    }

    const { positions, resolution, bridgeFraction, offsetFraction, smoothSteps } = data;
    const result = generateVacuumShell(positions, resolution, bridgeFraction, offsetFraction, smoothSteps);
    const elapsedMs = Math.round(performance.now() - t0);
    self.postMessage(
      {
        ok: true,
        isPost: false,
        positions: result.positions,
        indices: result.indices,
        stats: {
          grid: `${result.nx}×${result.ny}×${result.nz}`,
          vertices: result.positions.length / 3,
          triangles: result.indices.length / 3,
          elapsedMs,
        },
      },
      [result.positions.buffer, result.indices.buffer]
    );
  } catch (err) {
    self.postMessage({ ok: false, error: err?.message || String(err) });
  }
};

function postProgress(key, arg) {
  const dict = PROGRESS_I18N[currentLang] || PROGRESS_I18N.pt;
  const entry = dict[key];
  const text = typeof entry === 'function' ? entry(arg) : (entry || key);
  self.postMessage({ progress: text });
}

function generateVacuumShell(positions, resolution, bridgeFraction, offsetFraction, smoothSteps) {
  postProgress('bbox');

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const sizeX = Math.max(1e-5, maxX - minX);
  const sizeY = Math.max(1e-5, maxY - minY);
  const sizeZ = Math.max(1e-5, maxZ - minZ);
  const maxDim = Math.max(sizeX, sizeY, sizeZ);

  const voxelSize = maxDim / resolution;
  const bridgeDist = bridgeFraction * maxDim;
  const offsetDist = offsetFraction * maxDim;
  const bridgeVox = bridgeDist > 0 ? bridgeDist / voxelSize : 0;
  const offsetVox = offsetDist / voxelSize;

  // Padding suficiente para dilatação + borda vazia para flood-fill
  const pad = Math.max(bridgeDist, offsetDist, 0) + 4 * voxelSize;
  const originX = minX - pad;
  const originY = minY - pad;
  const originZ = minZ - pad;

  const nx = Math.ceil((sizeX + 2 * pad) / voxelSize) + 1;
  const ny = Math.ceil((sizeY + 2 * pad) / voxelSize) + 1;
  const nz = Math.ceil((sizeZ + 2 * pad) / voxelSize) + 1;
  const total = nx * ny * nz;

  postProgress('voxelize', `${nx}×${ny}×${nz}`);
  let grid = new Uint8Array(total);
  voxelizeTriangles(positions, grid, nx, ny, nz, originX, originY, originZ, voxelSize);

  let distBuf = new Float32Array(total);
  if (bridgeVox > 0) {
    postProgress('closing');
    computeEDT3D(grid, nx, ny, nz, 1, distBuf);
    const bridgeVoxSq = bridgeVox * bridgeVox;
    for (let i = 0; i < total; i++) {
      grid[i] = distBuf[i] <= bridgeVoxSq ? 1 : 0;
    }
  }

  postProgress('flood');
  let outside = floodFillOutside(grid, nx, ny, nz);
  grid = null;

  postProgress('sdf');
  const sdf = new Float32Array(total);
  computeEDT3D(outside, nx, ny, nz, 1, distBuf); // distToOutsideSq
  computeEDT3D(outside, nx, ny, nz, 0, sdf);     // distToSolidSq

  // +0.5 compensa a espessura da rasterização binária para preservar reentrâncias
  const erodeVox = bridgeVox - offsetVox + 0.5;
  for (let i = 0; i < total; i++) {
    const signed = outside[i] ? Math.sqrt(sdf[i]) : -Math.sqrt(distBuf[i]);
    sdf[i] = signed + erodeVox;
  }

  const volBlurPasses = smoothSteps >= 6 ? Math.min(3, Math.floor(smoothSteps / 4)) : 0;
  if (volBlurPasses > 0) {
    postProgress('blur');
    blurField3D(sdf, distBuf, nx, ny, nz, volBlurPasses);
  }
  distBuf = null;
  outside = null;

  postProgress('nets');
  const mesh = surfaceNets(sdf, nx, ny, nz, originX, originY, originZ, voxelSize);

  if (smoothSteps > 0 && mesh.positions.length > 0) {
    postProgress('taubin');
    taubinSmooth(mesh.positions, mesh.indices, smoothSteps);
  }

  return {
    positions: mesh.positions,
    indices: mesh.indices,
    nx,
    ny,
    nz,
  };
}

function voxelizeTriangles(positions, occupied, nx, ny, nz, ox, oy, oz, vs) {
  const invVs = 1 / vs;
  const maxDistSq = 0.75; // (sqrt(3)/2)^2 em unidades de voxel

  for (let i = 0; i < positions.length; i += 9) {
    const ax = (positions[i] - ox) * invVs;
    const ay = (positions[i + 1] - oy) * invVs;
    const az = (positions[i + 2] - oz) * invVs;
    const bx = (positions[i + 3] - ox) * invVs;
    const by = (positions[i + 4] - oy) * invVs;
    const bz = (positions[i + 5] - oz) * invVs;
    const cx = (positions[i + 6] - ox) * invVs;
    const cy = (positions[i + 7] - oy) * invVs;
    const cz = (positions[i + 8] - oz) * invVs;

    const ix0 = Math.max(1, Math.floor(Math.min(ax, bx, cx) - 1));
    const iy0 = Math.max(1, Math.floor(Math.min(ay, by, cy) - 1));
    const iz0 = Math.max(1, Math.floor(Math.min(az, bz, cz) - 1));
    const ix1 = Math.min(nx - 2, Math.ceil(Math.max(ax, bx, cx) + 1));
    const iy1 = Math.min(ny - 2, Math.ceil(Math.max(ay, by, cy) + 1));
    const iz1 = Math.min(nz - 2, Math.ceil(Math.max(az, bz, cz) + 1));

    // Normal do triângulo para descarte rápido por distância ao plano
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    let nxT = aby * acz - abz * acy;
    let nyT = abz * acx - abx * acz;
    let nzT = abx * acy - aby * acx;
    const nLen = Math.hypot(nxT, nyT, nzT);
    const hasNormal = nLen > 1e-8;
    if (hasNormal) {
      nxT /= nLen;
      nyT /= nLen;
      nzT /= nLen;
    }

    for (let z = iz0; z <= iz1; z++) {
      for (let y = iy0; y <= iy1; y++) {
        const rowOffset = (z * ny + y) * nx;
        for (let x = ix0; x <= ix1; x++) {
          if (occupied[rowOffset + x]) continue;
          if (hasNormal) {
            const planeDist = Math.abs((x - ax) * nxT + (y - ay) * nyT + (z - az) * nzT);
            if (planeDist > 0.9) continue;
          }
          if (pointToTriangleDistSq(x, y, z, ax, ay, az, bx, by, bz, cx, cy, cz) <= maxDistSq) {
            occupied[rowOffset + x] = 1;
          }
        }
      }
    }
  }
}

function pointToTriangleDistSq(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const dx = apx - v * abx, dy = apy - v * aby, dz = apz - v * abz;
    return dx * dx + dy * dy + dz * dz;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const dx = apx - w * acx, dy = apy - w * acy, dz = apz - w * acz;
    return dx * dx + dy * dy + dz * dz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const dx = bpx - w * (cx - bx), dy = bpy - w * (cy - by), dz = bpz - w * (cz - bz);
    return dx * dx + dy * dy + dz * dz;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const dx = apx - abx * v - acx * w;
  const dy = apy - aby * v - acy * w;
  const dz = apz - abz * v - acz * w;
  return dx * dx + dy * dy + dz * dz;
}

// Felzenszwalb & Huttenlocher Exact 3D Euclidean Distance Transform
function computeEDT3D(mask, nx, ny, nz, targetValue, outDist) {
  const total = nx * ny * nz;
  const dist = outDist || new Float32Array(total);
  for (let i = 0; i < total; i++) {
    dist[i] = mask[i] === targetValue ? 0 : INF;
  }

  const maxN = Math.max(nx, ny, nz);
  const f = new Float32Array(maxN);
  const d = new Float32Array(maxN);
  const v = new Int32Array(maxN);
  const z = new Float32Array(maxN + 1);

  // Eixo X
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      const base = (k * ny + j) * nx;
      for (let i = 0; i < nx; i++) f[i] = dist[base + i];
      edt1d(f, d, v, z, nx);
      for (let i = 0; i < nx; i++) dist[base + i] = d[i];
    }
  }

  // Eixo Y
  for (let k = 0; k < nz; k++) {
    const kBase = k * ny * nx;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) f[j] = dist[kBase + j * nx + i];
      edt1d(f, d, v, z, ny);
      for (let j = 0; j < ny; j++) dist[kBase + j * nx + i] = d[j];
    }
  }

  // Eixo Z
  const slice = nx * ny;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const base = j * nx + i;
      for (let k = 0; k < nz; k++) f[k] = dist[k * slice + base];
      edt1d(f, d, v, z, nz);
      for (let k = 0; k < nz; k++) dist[k * slice + base] = d[k];
    }
  }

  return dist;
}

function edt1d(f, d, v, z, n) {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;

  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

function floodFillOutside(dilated, nx, ny, nz) {
  const total = nx * ny * nz;
  const outside = new Uint8Array(total);
  let cap = Math.min(total, Math.max(4096, 4 * (nx * ny + ny * nz + nx * nz)));
  let queue = new Int32Array(cap);
  let head = 0, tail = 0, count = 0;

  const push = (idx) => {
    if (count === cap) {
      const nextCap = Math.min(total, cap * 2);
      const nextQueue = new Int32Array(nextCap);
      const firstPart = cap - head;
      nextQueue.set(queue.subarray(head), 0);
      if (tail > 0) nextQueue.set(queue.subarray(0, tail), firstPart);
      queue = nextQueue;
      cap = nextCap;
      head = 0;
      tail = count;
    }
    queue[tail] = idx;
    tail = (tail + 1 === cap) ? 0 : tail + 1;
    count++;
  };

  if (dilated[0] === 0) {
    outside[0] = 1;
    push(0);
  }

  const slice = nx * ny;
  while (count > 0) {
    const idx = queue[head];
    head = (head + 1 === cap) ? 0 : head + 1;
    count--;

    const z = (idx / slice) | 0;
    const rem = idx - z * slice;
    const y = (rem / nx) | 0;
    const x = rem - y * nx;

    if (x > 0) {
      const nIdx = idx - 1;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; push(nIdx); }
    }
    if (x < nx - 1) {
      const nIdx = idx + 1;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; push(nIdx); }
    }
    if (y > 0) {
      const nIdx = idx - nx;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; push(nIdx); }
    }
    if (y < ny - 1) {
      const nIdx = idx + nx;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; push(nIdx); }
    }
    if (z > 0) {
      const nIdx = idx - slice;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; push(nIdx); }
    }
    if (z < nz - 1) {
      const nIdx = idx + slice;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; push(nIdx); }
    }
  }

  return outside;
}

function blurField3D(field, tmp, nx, ny, nz, passes) {
  const slice = nx * ny;

  for (let p = 0; p < passes; p++) {
    tmp.set(field);
    // Pass X
    for (let z = 1; z < nz - 1; z++) {
      for (let y = 1; y < ny - 1; y++) {
        const base = z * slice + y * nx;
        for (let x = 1; x < nx - 1; x++) {
          const i = base + x;
          field[i] = 0.25 * tmp[i - 1] + 0.5 * tmp[i] + 0.25 * tmp[i + 1];
        }
      }
    }
    tmp.set(field);
    // Pass Y
    for (let z = 1; z < nz - 1; z++) {
      for (let y = 1; y < ny - 1; y++) {
        const base = z * slice + y * nx;
        for (let x = 1; x < nx - 1; x++) {
          const i = base + x;
          field[i] = 0.25 * tmp[i - nx] + 0.5 * tmp[i] + 0.25 * tmp[i + nx];
        }
      }
    }
    tmp.set(field);
    // Pass Z
    for (let z = 1; z < nz - 1; z++) {
      for (let y = 1; y < ny - 1; y++) {
        const base = z * slice + y * nx;
        for (let x = 1; x < nx - 1; x++) {
          const i = base + x;
          field[i] = 0.25 * tmp[i - slice] + 0.5 * tmp[i] + 0.25 * tmp[i + slice];
        }
      }
    }
  }
}

// Surface Nets: extrai malha suave de um campo escalar 3D (sdf < 0 = dentro, sdf >= 0 = fora)
function surfaceNets(sdf, nx, ny, nz, ox, oy, oz, vs) {
  const slice = nx * ny;
  const cellVertex = new Int32Array(nx * ny * nz).fill(-1);
  const verts = [];
  const indices = [];

  const cornerOffsets = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const cubeEdges = [
    [0, 1], [2, 3], [4, 5], [6, 7], // X
    [0, 2], [1, 3], [4, 6], [5, 7], // Y
    [0, 4], [1, 5], [2, 6], [3, 7], // Z
  ];
  const cornerVal = new Float32Array(8);

  // 1. Criar vértice por célula ativa
  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const base = z * slice + y * nx + x;
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const [dx, dy, dz] = cornerOffsets[c];
          const val = sdf[base + dz * slice + dy * nx + dx];
          cornerVal[c] = val;
          if (val < 0) mask |= (1 << c);
        }

        if (mask === 0 || mask === 255) continue;

        let sumX = 0, sumY = 0, sumZ = 0, count = 0;
        for (let e = 0; e < 12; e++) {
          const c0 = cubeEdges[e][0];
          const c1 = cubeEdges[e][1];
          const v0 = cornerVal[c0];
          const v1 = cornerVal[c1];
          if ((v0 < 0) === (v1 < 0)) continue;

          const t = v0 / (v0 - v1);
          const p0 = cornerOffsets[c0];
          const p1 = cornerOffsets[c1];
          sumX += p0[0] + t * (p1[0] - p0[0]);
          sumY += p0[1] + t * (p1[1] - p0[1]);
          sumZ += p0[2] + t * (p1[2] - p0[2]);
          count++;
        }

        const vIdx = verts.length / 3;
        cellVertex[base] = vIdx;
        verts.push(
          ox + (x + sumX / count) * vs,
          oy + (y + sumY / count) * vs,
          oz + (z + sumZ / count) * vs
        );
      }
    }
  }

  // 2. Conectar quads ao redor das arestas que cruzam zero
  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const base = z * slice + y * nx + x;
        const s0 = sdf[base];

        // Aresta X: (x,y,z) -> (x+1,y,z)
        if (x < nx - 1) {
          const s1 = sdf[base + 1];
          if ((s0 < 0) !== (s1 < 0)) {
            const v0 = cellVertex[base - slice - nx];
            const v1 = cellVertex[base - slice];
            const v2 = cellVertex[base];
            const v3 = cellVertex[base - nx];
            if (v0 >= 0 && v1 >= 0 && v2 >= 0 && v3 >= 0) {
              emitQuad(indices, v0, v1, v2, v3, s0 < 0);
            }
          }
        }

        // Aresta Y: (x,y,z) -> (x,y+1,z)
        if (y < ny - 1) {
          const s1 = sdf[base + nx];
          if ((s0 < 0) !== (s1 < 0)) {
            const v0 = cellVertex[base - slice - 1];
            const v1 = cellVertex[base - 1];
            const v2 = cellVertex[base];
            const v3 = cellVertex[base - slice];
            if (v0 >= 0 && v1 >= 0 && v2 >= 0 && v3 >= 0) {
              emitQuad(indices, v0, v1, v2, v3, s0 < 0);
            }
          }
        }

        // Aresta Z: (x,y,z) -> (x,y,z+1)
        if (z < nz - 1) {
          const s1 = sdf[base + slice];
          if ((s0 < 0) !== (s1 < 0)) {
            const v0 = cellVertex[base - nx - 1];
            const v1 = cellVertex[base - nx];
            const v2 = cellVertex[base];
            const v3 = cellVertex[base - 1];
            if (v0 >= 0 && v1 >= 0 && v2 >= 0 && v3 >= 0) {
              emitQuad(indices, v0, v1, v2, v3, s0 < 0);
            }
          }
        }
      }
    }
  }

  return {
    positions: new Float32Array(verts),
    indices: new Uint32Array(indices),
  };
}

function emitQuad(indices, v0, v1, v2, v3, flip) {
  if (flip) {
    indices.push(v0, v1, v2, v0, v2, v3);
  } else {
    indices.push(v0, v2, v1, v0, v3, v2);
  }
}

// Taubin Smoothing (lambda / mu) para suavizar sem encolher o volume
function taubinSmooth(positions, indices, iterations) {
  const numVerts = positions.length / 3;
  const neighbors = Array.from({ length: numVerts }, () => new Set());

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    neighbors[a].add(b); neighbors[a].add(c);
    neighbors[b].add(a); neighbors[b].add(c);
    neighbors[c].add(a); neighbors[c].add(b);
  }

  const adj = neighbors.map((s) => Array.from(s));
  const tmp = new Float32Array(positions.length);

  const laplacianStep = (factor) => {
    tmp.set(positions);
    for (let i = 0; i < numVerts; i++) {
      const nb = adj[i];
      if (nb.length === 0) continue;
      let ax = 0, ay = 0, az = 0;
      for (let j = 0; j < nb.length; j++) {
        const ni = nb[j] * 3;
        ax += tmp[ni];
        ay += tmp[ni + 1];
        az += tmp[ni + 2];
      }
      const inv = 1 / nb.length;
      const vi = i * 3;
      positions[vi] = tmp[vi] + factor * (ax * inv - tmp[vi]);
      positions[vi + 1] = tmp[vi + 1] + factor * (ay * inv - tmp[vi + 1]);
      positions[vi + 2] = tmp[vi + 2] + factor * (az * inv - tmp[vi + 2]);
    }
  };

  for (let it = 0; it < iterations; it++) {
    laplacianStep(0.5);
    laplacianStep(-0.53);
  }
}

// ============================================================================
// Pós-processamento: Suavização Adaptativa por Curvatura + Decimação QEM
// ============================================================================

function runPostProcess(positions, indices, postSmooth, creaseAngleDeg, decimateRatio) {
  let outPos = positions;
  let outIdx = indices;

  if (postSmooth > 0) {
    postProgress('bilateral');
    bilateralMeshDenoising(outPos, outIdx, postSmooth, creaseAngleDeg);
  }

  if (decimateRatio < 0.999) {
    postProgress('decimate');
    const dec = decimateQEM(outPos, outIdx, decimateRatio);
    outPos = dec.positions;
    outIdx = dec.indices;
  }

  return { positions: outPos, indices: outIdx };
}

// Bilateral Mesh Denoising (Sun et al. 2007):
// 1. Suaviza as normais das faces com filtro bilateral (cancela escadas, preserva vincos)
// 2. Ajusta as posições dos vértices para casar com as normais suavizadas
function bilateralMeshDenoising(positions, indices, iterations, creaseAngleDeg) {
  const numVerts = positions.length / 3;
  const numTris = indices.length / 3;
  if (numVerts === 0 || numTris === 0) return;

  const vTris = Array.from({ length: numVerts }, () => []);
  for (let t = 0; t < numTris; t++) {
    vTris[indices[t * 3]].push(t);
    vTris[indices[t * 3 + 1]].push(t);
    vTris[indices[t * 3 + 2]].push(t);
  }

  let fn = new Float32Array(numTris * 3);
  let fnNext = new Float32Array(numTris * 3);
  const fa = new Float32Array(numTris);

  // Normais e áreas iniciais das faces
  for (let t = 0; t < numTris; t++) {
    const ia = indices[t * 3] * 3, ib = indices[t * 3 + 1] * 3, ic = indices[t * 3 + 2] * 3;
    const abx = positions[ib] - positions[ia], aby = positions[ib + 1] - positions[ia + 1], abz = positions[ib + 2] - positions[ia + 2];
    const acx = positions[ic] - positions[ia], acy = positions[ic + 1] - positions[ia + 1], acz = positions[ic + 2] - positions[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    fa[t] = len * 0.5;
    if (len > 1e-12) {
      fn[t * 3] = nx / len;
      fn[t * 3 + 1] = ny / len;
      fn[t * 3 + 2] = nz / len;
    }
  }

  // 1. Filtragem bilateral iterativa nas normais das faces
  const cosThresh = Math.cos((creaseAngleDeg * Math.PI) / 180);
  const denom = Math.max(1e-5, 1 - cosThresh);
  const normalIters = Math.max(4, iterations * 2);

  for (let it = 0; it < normalIters; it++) {
    for (let t = 0; t < numTris; t++) {
      const ti = t * 3;
      const ntx = fn[ti], nty = fn[ti + 1], ntz = fn[ti + 2];
      let sx = ntx * fa[t], sy = nty * fa[t], sz = ntz * fa[t];

      for (let k = 0; k < 3; k++) {
        const list = vTris[indices[ti + k]];
        for (let j = 0; j < list.length; j++) {
          const nb = list[j];
          if (nb === t) continue;
          const nbi = nb * 3;
          const nbx = fn[nbi], nby = fn[nbi + 1], nbz = fn[nbi + 2];
          const dot = ntx * nbx + nty * nby + ntz * nbz;
          if (dot <= cosThresh) continue;

          const angDiff = 1 - dot;
          const w = fa[nb] * Math.exp(-2.5 * (angDiff / denom));
          sx += w * nbx;
          sy += w * nby;
          sz += w * nbz;
        }
      }

      const slen = Math.hypot(sx, sy, sz);
      if (slen > 1e-12) {
        fnNext[ti] = sx / slen;
        fnNext[ti + 1] = sy / slen;
        fnNext[ti + 2] = sz / slen;
      } else {
        fnNext[ti] = ntx;
        fnNext[ti + 1] = nty;
        fnNext[ti + 2] = ntz;
      }
    }
    const tmp = fn;
    fn = fnNext;
    fnNext = tmp;
  }

  // 2. Ajuste das posições dos vértices às normais suavizadas
  postProgress('fit');
  const vertexIters = Math.max(6, Math.ceil(iterations * 1.2));
  const nextPos = new Float32Array(positions.length);

  for (let it = 0; it < vertexIters; it++) {
    nextPos.set(positions);
    for (let v = 0; v < numVerts; v++) {
      const tris = vTris[v];
      if (tris.length === 0) continue;
      const vi = v * 3;
      const px = positions[vi], py = positions[vi + 1], pz = positions[vi + 2];
      let dx = 0, dy = 0, dz = 0;

      for (let k = 0; k < tris.length; k++) {
        const t = tris[k];
        const ia = indices[t * 3] * 3, ib = indices[t * 3 + 1] * 3, ic = indices[t * 3 + 2] * 3;
        const cx = (positions[ia] + positions[ib] + positions[ic]) / 3;
        const cy = (positions[ia + 1] + positions[ib + 1] + positions[ic + 1]) / 3;
        const cz = (positions[ia + 2] + positions[ib + 2] + positions[ic + 2]) / 3;

        const ti = t * 3;
        const nx = fn[ti], ny = fn[ti + 1], nz = fn[ti + 2];
        const proj = (cx - px) * nx + (cy - py) * ny + (cz - pz) * nz;
        dx += proj * nx;
        dy += proj * ny;
        dz += proj * nz;
      }

      const step = 0.5 / tris.length;
      nextPos[vi] = px + step * dx;
      nextPos[vi + 1] = py + step * dy;
      nextPos[vi + 2] = pz + step * dz;
    }
    positions.set(nextPos);
  }
}

// Quadric Error Metrics (Garland & Heckbert) Edge Collapse
function decimateQEM(positions, indices, targetRatio) {
  const numVerts = positions.length / 3;
  const numTris = indices.length / 3;
  const targetTris = Math.max(4, Math.floor(numTris * targetRatio));
  if (numTris <= targetTris) {
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
  }

  const pos = new Float64Array(positions);
  const tVerts = new Int32Array(indices);
  const vDeleted = new Uint8Array(numVerts);
  const tDeleted = new Uint8Array(numTris);
  const vVersion = new Int32Array(numVerts);
  const Q = new Float64Array(numVerts * 10);
  const vTris = Array.from({ length: numVerts }, () => []);

  // Acumular quádricas de plano por vértice (ponderadas pela área)
  for (let t = 0; t < numTris; t++) {
    const a = tVerts[t * 3], b = tVerts[t * 3 + 1], c = tVerts[t * 3 + 2];
    vTris[a].push(t);
    vTris[b].push(t);
    vTris[c].push(t);

    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const abx = pos[b * 3] - ax, aby = pos[b * 3 + 1] - ay, abz = pos[b * 3 + 2] - az;
    const acx = pos[c * 3] - ax, acy = pos[c * 3 + 1] - ay, acz = pos[c * 3 + 2] - az;

    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const area2 = Math.hypot(nx, ny, nz);
    if (area2 < 1e-14) continue;
    nx /= area2; ny /= area2; nz /= area2;
    const d = -(nx * ax + ny * ay + nz * az);
    const w = area2 * 0.5;

    const q00 = w * nx * nx, q01 = w * nx * ny, q02 = w * nx * nz, q03 = w * nx * d;
    const q11 = w * ny * ny, q12 = w * ny * nz, q13 = w * ny * d;
    const q22 = w * nz * nz, q23 = w * nz * d, q33 = w * d * d;

    const addQ = (vi) => {
      const o = vi * 10;
      Q[o] += q00; Q[o + 1] += q01; Q[o + 2] += q02; Q[o + 3] += q03;
      Q[o + 4] += q11; Q[o + 5] += q12; Q[o + 6] += q13;
      Q[o + 7] += q22; Q[o + 8] += q23; Q[o + 9] += q33;
    };
    addQ(a); addQ(b); addQ(c);
  }

  const evalEdge = (u, v) => {
    const ou = u * 10, ov = v * 10;
    const q00 = Q[ou] + Q[ov], q01 = Q[ou + 1] + Q[ov + 1], q02 = Q[ou + 2] + Q[ov + 2], q03 = Q[ou + 3] + Q[ov + 3];
    const q11 = Q[ou + 4] + Q[ov + 4], q12 = Q[ou + 5] + Q[ov + 5], q13 = Q[ou + 6] + Q[ov + 6];
    const q22 = Q[ou + 7] + Q[ov + 7], q23 = Q[ou + 8] + Q[ov + 8], q33 = Q[ou + 9] + Q[ov + 9];

    const evalPt = (x, y, z) =>
      q00 * x * x + 2 * q01 * x * y + 2 * q02 * x * z + 2 * q03 * x +
      q11 * y * y + 2 * q12 * y * z + 2 * q13 * y +
      q22 * z * z + 2 * q23 * z + q33;

    // Tenta resolver o sistema 3x3 para posição ótima
    const det =
      q00 * (q11 * q22 - q12 * q12) -
      q01 * (q01 * q22 - q12 * q02) +
      q02 * (q01 * q12 - q11 * q02);

    let ox, oy, oz, cost;
    if (Math.abs(det) > 1e-10) {
      const invDet = 1 / det;
      ox = -invDet * (q03 * (q11 * q22 - q12 * q12) - q01 * (q13 * q22 - q12 * q23) + q02 * (q13 * q12 - q11 * q23));
      oy = -invDet * (q00 * (q13 * q22 - q12 * q23) - q03 * (q01 * q22 - q12 * q02) + q02 * (q01 * q23 - q13 * q02));
      oz = -invDet * (q00 * (q11 * q23 - q13 * q12) - q01 * (q01 * q23 - q13 * q02) + q03 * (q01 * q12 - q11 * q02));
      cost = evalPt(ox, oy, oz);
    } else {
      const ux = pos[u * 3], uy = pos[u * 3 + 1], uz = pos[u * 3 + 2];
      const vx = pos[v * 3], vy = pos[v * 3 + 1], vz = pos[v * 3 + 2];
      const mx = (ux + vx) * 0.5, my = (uy + vy) * 0.5, mz = (uz + vz) * 0.5;
      const cu = evalPt(ux, uy, uz), cv = evalPt(vx, vy, vz), cm = evalPt(mx, my, mz);
      if (cm <= cu && cm <= cv) { ox = mx; oy = my; oz = mz; cost = cm; }
      else if (cu <= cv) { ox = ux; oy = uy; oz = uz; cost = cu; }
      else { ox = vx; oy = vy; oz = vz; cost = cv; }
    }

    return { cost: Math.max(0, cost), ox, oy, oz };
  };

  // Min-heap simples de arestas
  const hCost = [];
  const hU = [];
  const hV = [];
  const hVer = [];

  const pushHeap = (cost, u, v, ver) => {
    let i = hCost.length;
    hCost.push(cost); hU.push(u); hV.push(v); hVer.push(ver);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hCost[p] <= cost) break;
      hCost[i] = hCost[p]; hU[i] = hU[p]; hV[i] = hV[p]; hVer[i] = hVer[p];
      i = p;
    }
    hCost[i] = cost; hU[i] = u; hV[i] = v; hVer[i] = ver;
  };

  const popHeap = () => {
    const top = { cost: hCost[0], u: hU[0], v: hV[0], ver: hVer[0] };
    const lastCost = hCost.pop(), lastU = hU.pop(), lastV = hV.pop(), lastVer = hVer.pop();
    const n = hCost.length;
    if (n > 0) {
      let i = 0;
      while (true) {
        let l = (i << 1) + 1;
        if (l >= n) break;
        const r = l + 1;
        if (r < n && hCost[r] < hCost[l]) l = r;
        if (lastCost <= hCost[l]) break;
        hCost[i] = hCost[l]; hU[i] = hU[l]; hV[i] = hV[l]; hVer[i] = hVer[l];
        i = l;
      }
      hCost[i] = lastCost; hU[i] = lastU; hV[i] = lastV; hVer[i] = lastVer;
    }
    return top;
  };

  // Coletar arestas únicas iniciais
  const edgeSeen = new Set();
  for (let t = 0; t < numTris; t++) {
    const a = tVerts[t * 3], b = tVerts[t * 3 + 1], c = tVerts[t * 3 + 2];
    const pairs = [[a, b], [b, c], [c, a]];
    for (let k = 0; k < 3; k++) {
      let u = pairs[k][0], v = pairs[k][1];
      if (u > v) { const tmp = u; u = v; v = tmp; }
      const key = u * numVerts + v;
      if (!edgeSeen.has(key)) {
        edgeSeen.add(key);
        const ev = evalEdge(u, v);
        pushHeap(ev.cost, u, v, 0);
      }
    }
  }
  edgeSeen.clear();

  const wouldFlip = (u, v, ox, oy, oz) => {
    const checkList = (list, movedVert) => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (tDeleted[t]) continue;
        const a = tVerts[t * 3], b = tVerts[t * 3 + 1], c = tVerts[t * 3 + 2];
        if ((a === u || b === u || c === u) && (a === v || b === v || c === v)) continue;

        const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
        const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
        const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];

        const onx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        const ony = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        const onz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

        const nax = a === movedVert ? ox : ax, nay = a === movedVert ? oy : ay, naz = a === movedVert ? oz : az;
        const nbx = b === movedVert ? ox : bx, nby = b === movedVert ? oy : by, nbz = b === movedVert ? oz : bz;
        const ncx = c === movedVert ? ox : cx, ncy = c === movedVert ? oy : cy, ncz = c === movedVert ? oz : cz;

        const nnx = (nby - nay) * (ncz - naz) - (nbz - naz) * (ncy - nay);
        const nny = (nbz - naz) * (ncx - nax) - (nbx - nax) * (ncz - naz);
        const nnz = (nbx - nax) * (ncy - nay) - (nby - nay) * (ncx - nax);

        const lenOld = Math.hypot(onx, ony, onz);
        const lenNew = Math.hypot(nnx, nny, nnz);
        if (lenNew < 1e-12 || lenOld < 1e-12) return true;
        if ((onx * nnx + ony * nny + onz * nnz) / (lenOld * lenNew) < 0.1) return true;
      }
      return false;
    };
    return checkList(vTris[u], u) || checkList(vTris[v], v);
  };

  let activeTris = numTris;
  while (activeTris > targetTris && hCost.length > 0) {
    const item = popHeap();
    const u = item.u, v = item.v;
    if (vDeleted[u] || vDeleted[v] || u === v) continue;

    const curVer = vVersion[u] + vVersion[v];
    const ev = evalEdge(u, v);
    if (item.ver !== curVer && ev.cost > item.cost * 1.01 + 1e-12) {
      pushHeap(ev.cost, u, v, curVer);
      continue;
    }

    if (wouldFlip(u, v, ev.ox, ev.oy, ev.oz)) continue;

    // Colapsar v -> u
    pos[u * 3] = ev.ox; pos[u * 3 + 1] = ev.oy; pos[u * 3 + 2] = ev.oz;
    const ou = u * 10, ov = v * 10;
    for (let k = 0; k < 10; k++) Q[ou + k] += Q[ov + k];
    vDeleted[v] = 1;
    vVersion[u]++;

    const listV = vTris[v];
    for (let i = 0; i < listV.length; i++) {
      const t = listV[i];
      if (tDeleted[t]) continue;
      const base = t * 3;
      const a = tVerts[base], b = tVerts[base + 1], c = tVerts[base + 2];
      if (a === u || b === u || c === u) {
        tDeleted[t] = 1;
        activeTris--;
      } else {
        if (a === v) tVerts[base] = u;
        else if (b === v) tVerts[base + 1] = u;
        else tVerts[base + 2] = u;
        vTris[u].push(t);
      }
    }
    vTris[v] = [];

    // Limpar vTris[u] e enfileirar novas arestas adjacentes a u
    const nbSet = new Set();
    const cleanU = [];
    const listU = vTris[u];
    for (let i = 0; i < listU.length; i++) {
      const t = listU[i];
      if (tDeleted[t]) continue;
      cleanU.push(t);
      for (let k = 0; k < 3; k++) {
        const w = tVerts[t * 3 + k];
        if (w !== u && !vDeleted[w]) nbSet.add(w);
      }
    }
    vTris[u] = cleanU;

    nbSet.forEach((w) => {
      const a = u < w ? u : w;
      const b = u < w ? w : u;
      const e2 = evalEdge(a, b);
      pushHeap(e2.cost, a, b, vVersion[a] + vVersion[b]);
    });
  }

  // Compactar vértices e triângulos ativos
  const vMap = new Int32Array(numVerts).fill(-1);
  let outVertCount = 0;
  for (let t = 0; t < numTris; t++) {
    if (tDeleted[t]) continue;
    for (let k = 0; k < 3; k++) {
      const vi = tVerts[t * 3 + k];
      if (vMap[vi] === -1) vMap[vi] = outVertCount++;
    }
  }

  const outPos = new Float32Array(outVertCount * 3);
  for (let i = 0; i < numVerts; i++) {
    const ni = vMap[i];
    if (ni !== -1) {
      outPos[ni * 3] = pos[i * 3];
      outPos[ni * 3 + 1] = pos[i * 3 + 1];
      outPos[ni * 3 + 2] = pos[i * 3 + 2];
    }
  }

  const outIdx = new Uint32Array(activeTris * 3);
  let ptr = 0;
  for (let t = 0; t < numTris; t++) {
    if (tDeleted[t]) continue;
    outIdx[ptr++] = vMap[tVerts[t * 3]];
    outIdx[ptr++] = vMap[tVerts[t * 3 + 1]];
    outIdx[ptr++] = vMap[tVerts[t * 3 + 2]];
  }

  return { positions: outPos, indices: outIdx };
}
