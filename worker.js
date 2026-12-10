// Web Worker: Voxelização -> Fechamento Morfológico (3D EDT) -> Flood-Fill -> Blur -> Surface Nets -> Taubin Smoothing

const INF = 1e9;

self.onmessage = (e) => {
  const { positions, resolution, bridgeFraction, offsetFraction, smoothSteps } = e.data;
  try {
    const t0 = performance.now();
    const result = generateVacuumShell(positions, resolution, bridgeFraction, offsetFraction, smoothSteps);
    const elapsedMs = Math.round(performance.now() - t0);
    self.postMessage(
      {
        ok: true,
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

function postProgress(text) {
  self.postMessage({ progress: text });
}

function generateVacuumShell(positions, resolution, bridgeFraction, offsetFraction, smoothSteps) {
  postProgress('Calculando bounding box...');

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

  postProgress(`Voxelizando (${nx}×${ny}×${nz})...`);
  const grid = new Uint8Array(total);
  voxelizeTriangles(positions, grid, nx, ny, nz, originX, originY, originZ, voxelSize);

  const distBuf = new Float32Array(total);
  if (bridgeVox > 0) {
    postProgress('Aplicando fechamento morfológico (Vacuum Form)...');
    computeEDT3D(grid, nx, ny, nz, 1, distBuf);
    const bridgeVoxSq = bridgeVox * bridgeVox;
    for (let i = 0; i < total; i++) {
      grid[i] = distBuf[i] <= bridgeVoxSq ? 1 : 0;
    }
  }

  postProgress('Isolando casca externa contínua...');
  const outside = floodFillOutside(grid, nx, ny, nz);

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
    postProgress('Suavizando campo de distância...');
    blurField3D(sdf, distBuf, nx, ny, nz, volBlurPasses);
  }

  postProgress('Extraindo malha (Surface Nets)...');
  const mesh = surfaceNets(sdf, nx, ny, nz, originX, originY, originZ, voxelSize);

  if (smoothSteps > 0 && mesh.positions.length > 0) {
    postProgress('Refinando superfície (Taubin)...');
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
  const queue = new Int32Array(total);
  let head = 0, tail = 0;

  if (dilated[0] === 0) {
    outside[0] = 1;
    queue[tail++] = 0;
  }

  const slice = nx * ny;
  while (head < tail) {
    const idx = queue[head++];
    const z = (idx / slice) | 0;
    const rem = idx - z * slice;
    const y = (rem / nx) | 0;
    const x = rem - y * nx;

    if (x > 0) {
      const nIdx = idx - 1;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; queue[tail++] = nIdx; }
    }
    if (x < nx - 1) {
      const nIdx = idx + 1;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; queue[tail++] = nIdx; }
    }
    if (y > 0) {
      const nIdx = idx - nx;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; queue[tail++] = nIdx; }
    }
    if (y < ny - 1) {
      const nIdx = idx + nx;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; queue[tail++] = nIdx; }
    }
    if (z > 0) {
      const nIdx = idx - slice;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; queue[tail++] = nIdx; }
    }
    if (z < nz - 1) {
      const nIdx = idx + slice;
      if (!outside[nIdx] && !dilated[nIdx]) { outside[nIdx] = 1; queue[tail++] = nIdx; }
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
