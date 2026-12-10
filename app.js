import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const viewportEl = document.getElementById('viewport');
const dropzoneEl = document.getElementById('dropzone');
const fileInputEl = document.getElementById('fileInput');
const btnDemo = document.getElementById('btnDemo');
const btnClear = document.getElementById('btnClear');
const btnGenerate = document.getElementById('btnGenerate');
const btnPostprocess = document.getElementById('btnPostprocess');
const btnResetPost = document.getElementById('btnResetPost');
const btnExportSTL = document.getElementById('btnExportSTL');
const btnExportOBJ = document.getElementById('btnExportOBJ');
const inputStatsEl = document.getElementById('inputStats');
const outputStatsEl = document.getElementById('outputStats');
const statusBadgeEl = document.getElementById('statusBadge');
const statusTextEl = document.getElementById('statusText');

const resolutionEl = document.getElementById('resolution');
const bridgeRadiusEl = document.getElementById('bridgeRadius');
const offsetEl = document.getElementById('offset');
const smoothStepsEl = document.getElementById('smoothSteps');
const postSmoothEl = document.getElementById('postSmooth');
const creaseAngleEl = document.getElementById('creaseAngle');
const decimateRatioEl = document.getElementById('decimateRatio');

const resolutionValEl = document.getElementById('resolutionVal');
const bridgeRadiusValEl = document.getElementById('bridgeRadiusVal');
const offsetValEl = document.getElementById('offsetVal');
const smoothStepsValEl = document.getElementById('smoothStepsVal');
const postSmoothValEl = document.getElementById('postSmoothVal');
const creaseAngleValEl = document.getElementById('creaseAngleVal');
const decimateRatioValEl = document.getElementById('decimateRatioVal');

const showOriginalEl = document.getElementById('showOriginal');
const showShellEl = document.getElementById('showShell');
const showWireframeEl = document.getElementById('showWireframe');

// --- Three.js Scene Setup ---
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(45, viewportEl.clientWidth / viewportEl.clientHeight, 0.01, 2000);
camera.position.set(4.2, 3.2, 5.2);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(viewportEl.clientWidth, viewportEl.clientHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
viewportEl.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

// Studio lighting
scene.add(new THREE.HemisphereLight(0xddeeff, 0x1e2230, 0.9));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.4);
keyLight.position.set(6, 10, 8);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x6fa8ff, 0.7);
rimLight.position.set(-7, -4, -6);
scene.add(rimLight);

const gridHelper = new THREE.GridHelper(12, 24, 0x5d7696, 0x354760);
scene.add(gridHelper);

const originalGroup = new THREE.Group();
const shellGroup = new THREE.Group();
scene.add(originalGroup);
scene.add(shellGroup);

const originalMat = new THREE.MeshStandardMaterial({
  color: 0xff7e5f,
  roughness: 0.45,
  metalness: 0.1,
  transparent: true,
  opacity: 0.45,
  depthWrite: false,
  side: THREE.DoubleSide,
});

const shellMat = new THREE.MeshPhysicalMaterial({
  color: 0x4f9eff,
  roughness: 0.25,
  metalness: 0.05,
  clearcoat: 0.4,
  clearcoatRoughness: 0.25,
  transparent: true,
  opacity: 0.85,
  side: THREE.DoubleSide,
});

let shellMesh = null;
let rawShellData = null;
let isProcessing = false;
const worker = new Worker('worker.js');

worker.onmessage = (e) => {
  const msg = e.data;
  if (msg.progress) {
    setStatus(true, msg.progress);
    return;
  }
  setStatus(false);
  isProcessing = false;
  btnGenerate.disabled = false;
  btnPostprocess.disabled = !rawShellData;

  if (!msg.ok) {
    outputStatsEl.textContent = `Erro: ${msg.error}`;
    return;
  }

  if (!msg.isPost) {
    rawShellData = {
      positions: new Float32Array(msg.positions),
      indices: new Uint32Array(msg.indices),
      stats: msg.stats,
    };
    btnPostprocess.disabled = false;
    btnResetPost.disabled = true;
  } else {
    btnResetPost.disabled = false;
  }

  applyShellGeometry(msg.positions, msg.indices);

  if (msg.isPost) {
    const origTris = rawShellData ? rawShellData.stats.triangles : msg.stats.triangles;
    const pct = origTris > 0 ? Math.round((msg.stats.triangles / origTris) * 100) : 100;
    outputStatsEl.textContent =
      `Pós-proc (${pct}%) • ${msg.stats.vertices.toLocaleString()} vértices • ` +
      `${msg.stats.triangles.toLocaleString()} triângulos (${msg.stats.elapsedMs} ms)`;
  } else {
    outputStatsEl.textContent =
      `Grid ${msg.stats.grid} • ${msg.stats.vertices.toLocaleString()} vértices • ` +
      `${msg.stats.triangles.toLocaleString()} triângulos (${msg.stats.elapsedMs} ms)`;
  }
};

function applyShellGeometry(positions, indices) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();

  clearShellMeshOnly();
  shellMesh = new THREE.Mesh(geo, shellMat);
  shellGroup.add(shellMesh);
  updateVisibility();

  btnExportSTL.disabled = false;
  btnExportOBJ.disabled = false;
}

// --- Resize & Render Loop ---
window.addEventListener('resize', () => {
  const w = viewportEl.clientWidth;
  const h = viewportEl.clientHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
});

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();

// --- UI Bindings ---
const syncLabels = () => {
  resolutionValEl.textContent = resolutionEl.value;
  bridgeRadiusValEl.textContent = `${Number(bridgeRadiusEl.value).toFixed(1)}%`;
  offsetValEl.textContent = `${Number(offsetEl.value).toFixed(1)}%`;
  smoothStepsValEl.textContent = smoothStepsEl.value;
  postSmoothValEl.textContent = postSmoothEl.value;
  creaseAngleValEl.textContent = `${creaseAngleEl.value}°`;
  decimateRatioValEl.textContent = `${decimateRatioEl.value}%`;
};
[resolutionEl, bridgeRadiusEl, offsetEl, smoothStepsEl, postSmoothEl, creaseAngleEl, decimateRatioEl].forEach((el) => {
  el.addEventListener('input', syncLabels);
});
syncLabels();

[showOriginalEl, showShellEl, showWireframeEl].forEach((el) => {
  el.addEventListener('change', updateVisibility);
});

function updateVisibility() {
  originalGroup.visible = showOriginalEl.checked;
  shellGroup.visible = showShellEl.checked;
  shellMat.wireframe = showWireframeEl.checked;
  // Quando os originais estão ocultos, deixa o shell 100% opaco
  shellMat.transparent = showOriginalEl.checked;
  shellMat.opacity = showOriginalEl.checked ? 0.82 : 1.0;
}

function setStatus(visible, text = '') {
  statusBadgeEl.classList.toggle('hidden', !visible);
  if (text) statusTextEl.textContent = text;
}

function clearShellMeshOnly() {
  if (shellMesh) {
    shellMesh.geometry.dispose();
    shellGroup.remove(shellMesh);
    shellMesh = null;
  }
  btnExportSTL.disabled = true;
  btnExportOBJ.disabled = true;
}

function clearShell() {
  clearShellMeshOnly();
  rawShellData = null;
  btnPostprocess.disabled = true;
  btnResetPost.disabled = true;
}

function clearOriginal() {
  originalGroup.traverse((obj) => {
    if (obj.isMesh && obj.geometry) obj.geometry.dispose();
  });
  originalGroup.clear();
  clearShell();
  inputStatsEl.textContent = 'Nenhum objeto carregado.';
  outputStatsEl.textContent = 'Aguardando geração...';
}

btnClear.addEventListener('click', clearOriginal);
btnDemo.addEventListener('click', () => {
  loadDemoScene();
  generateShell();
});
btnGenerate.addEventListener('click', generateShell);
btnPostprocess.addEventListener('click', runPostprocess);
btnResetPost.addEventListener('click', () => {
  if (!rawShellData || isProcessing) return;
  applyShellGeometry(new Float32Array(rawShellData.positions), new Uint32Array(rawShellData.indices));
  btnResetPost.disabled = true;
  const s = rawShellData.stats;
  outputStatsEl.textContent =
    `Grid ${s.grid} • ${s.vertices.toLocaleString()} vértices • ` +
    `${s.triangles.toLocaleString()} triângulos (${s.elapsedMs} ms)`;
});

// --- File Upload & Drag-and-Drop ---
dropzoneEl.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzoneEl.classList.add('dragover');
});
dropzoneEl.addEventListener('dragleave', () => dropzoneEl.classList.remove('dragover'));
dropzoneEl.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzoneEl.classList.remove('dragover');
  if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
});
fileInputEl.addEventListener('change', () => {
  if (fileInputEl.files?.length) handleFiles(fileInputEl.files);
  fileInputEl.value = '';
});

async function handleFiles(fileList) {
  clearOriginal();
  const objLoader = new OBJLoader();
  const stlLoader = new STLLoader();

  for (const file of fileList) {
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext === 'obj') {
      const text = await file.text();
      const obj = objLoader.parse(text);
      obj.traverse((child) => {
        if (child.isMesh) {
          child.material = originalMat;
          originalGroup.add(child.clone());
        }
      });
    } else if (ext === 'stl') {
      const buf = await file.arrayBuffer();
      const geo = stlLoader.parse(buf);
      originalGroup.add(new THREE.Mesh(geo, originalMat));
    }
  }

  fitCameraToGroup(originalGroup);
  updateInputStats();
  if (originalGroup.children.length > 0) {
    generateShell();
  }
}

function loadDemoScene() {
  clearOriginal();

  const parts = [
    { geo: new THREE.TorusKnotGeometry(0.85, 0.24, 96, 16), pos: [0, 0.9, 0] },
    { geo: new THREE.SphereGeometry(0.55, 28, 20), pos: [-1.25, 0.6, 0.35] },
    { geo: new THREE.BoxGeometry(0.85, 1.1, 0.85), pos: [1.2, 0.55, -0.25] },
    { geo: new THREE.CylinderGeometry(0.35, 0.45, 1.2, 24), pos: [0.15, 0.6, 1.15] },
  ];

  for (const p of parts) {
    const mesh = new THREE.Mesh(p.geo, originalMat);
    mesh.position.set(...p.pos);
    originalGroup.add(mesh);
  }

  fitCameraToGroup(originalGroup);
  updateInputStats();
}

function fitCameraToGroup(group) {
  const box = new THREE.Box3().setFromObject(group);
  if (box.isEmpty()) return;

  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);

  controls.target.copy(center);
  camera.position.copy(center).add(new THREE.Vector3(maxDim * 1.4, maxDim * 1.0, maxDim * 1.6));
  camera.near = Math.max(0.001, maxDim * 0.002);
  camera.far = maxDim * 100;
  camera.updateProjectionMatrix();
  controls.update();

  gridHelper.position.y = box.min.y;
}

function collectWorldTriangles(group) {
  group.updateMatrixWorld(true);
  const chunks = [];
  let totalFloats = 0;

  group.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const geo = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;

    const arr = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      arr[i * 3] = v.x;
      arr[i * 3 + 1] = v.y;
      arr[i * 3 + 2] = v.z;
    }
    chunks.push(arr);
    totalFloats += arr.length;
    if (geo !== obj.geometry) geo.dispose();
  });

  const merged = new Float32Array(totalFloats);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return merged;
}

function updateInputStats() {
  let meshes = 0;
  let tris = 0;
  originalGroup.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    meshes++;
    const idx = obj.geometry.index;
    const pos = obj.geometry.getAttribute('position');
    tris += idx ? idx.count / 3 : (pos ? pos.count / 3 : 0);
  });
  inputStatsEl.textContent = meshes
    ? `${meshes} objeto(s) • ${Math.round(tris).toLocaleString()} triângulos`
    : 'Nenhum objeto carregado.';
}

function generateShell() {
  if (isProcessing) return;
  const positions = collectWorldTriangles(originalGroup);
  if (positions.length === 0) {
    outputStatsEl.textContent = 'Carregue um OBJ/STL ou a Cena Demo primeiro.';
    return;
  }

  isProcessing = true;
  btnGenerate.disabled = true;
  btnPostprocess.disabled = true;
  setStatus(true, 'Iniciando...');

  worker.postMessage(
    {
      type: 'generate',
      positions,
      resolution: Number(resolutionEl.value),
      bridgeFraction: Number(bridgeRadiusEl.value) / 100,
      offsetFraction: Number(offsetEl.value) / 100,
      smoothSteps: Number(smoothStepsEl.value),
    },
    [positions.buffer]
  );
}

function runPostprocess() {
  if (isProcessing || !rawShellData) return;
  isProcessing = true;
  btnGenerate.disabled = true;
  btnPostprocess.disabled = true;
  setStatus(true, 'Aplicando pós-processamento...');

  const positions = new Float32Array(rawShellData.positions);
  const indices = new Uint32Array(rawShellData.indices);
  worker.postMessage(
    {
      type: 'postprocess',
      positions,
      indices,
      postSmooth: Number(postSmoothEl.value),
      creaseAngleDeg: Number(creaseAngleEl.value),
      decimateRatio: Number(decimateRatioEl.value) / 100,
    },
    [positions.buffer, indices.buffer]
  );
}

// --- Exportação STL / OBJ ---
btnExportSTL.addEventListener('click', () => {
  if (!shellMesh) return;
  const exporter = new STLExporter();
  const bin = exporter.parse(shellMesh, { binary: true });
  downloadBlob(new Blob([bin], { type: 'application/octet-stream' }), 'volumesh-shell.stl');
});

btnExportOBJ.addEventListener('click', () => {
  if (!shellMesh) return;
  const exporter = new OBJExporter();
  const text = exporter.parse(shellMesh);
  downloadBlob(new Blob([text], { type: 'text/plain' }), 'volumesh-shell.obj');
});

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Inicializa com cena demo
loadDemoScene();
generateShell();
