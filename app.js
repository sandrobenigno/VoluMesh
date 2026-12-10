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
const gridEstimateEl = document.getElementById('gridEstimate');

const SAFE_MAX_VOXELS = 210_000_000; // ~1.89 GB pico (9 bytes/voxel)
let cachedInputSize = null;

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

// --- I18N (PT-BR / EN) ---
const I18N = {
  pt: {
    sec1Title: '1. Entrada (OBJ / STL)',
    dropTitle: 'Arraste OBJ ou STL aqui',
    dropSub: 'ou clique para selecionar (aceita vários arquivos)',
    btnDemo: 'Carregar Cena Demo',
    btnClear: 'Limpar',
    noObject: 'Nenhum objeto carregado.',
    sec2Title: '2. Parâmetros do Vacuum Form',
    lblResolution: 'Resolução do Grid',
    hintResolution: 'Maior = mais detalhes (acima de 256 usa mais RAM)',
    lblBridge: 'Fechamento / Ponte (%)',
    hintBridge: 'Une peças próximas e tampa buracos',
    lblOffset: 'Folga / Espessura (%)',
    hintOffset: 'Distância da casca em relação às peças',
    lblSmooth: 'Suavização',
    hintSmooth: 'Suaviza o volume e a malha final',
    btnGenerate: 'Gerar Shell Contínuo',
    sec3Title: '3. Pós-processamento (Opcional)',
    lblPostSmooth: 'Suavização Adaptativa',
    hintPostSmooth: 'Remove escada de voxels em áreas planas',
    lblCrease: 'Preservar Vincos (°)',
    hintCrease: 'Protege quinas e reentrâncias acima deste ângulo',
    lblDecimate: 'Decimação (Manter %)',
    hintDecimate: 'Reduz polígonos em regiões de baixa curvatura',
    btnPost: 'Aplicar Pós',
    btnReset: 'Restaurar',
    sec4Title: '4. Visualização & Exportar',
    chkOriginal: 'Mostrar objetos originais (Raio-X)',
    chkShell: 'Mostrar Shell gerado',
    chkWireframe: 'Wireframe no Shell',
    btnExportSTL: 'Exportar STL',
    btnExportOBJ: 'Exportar OBJ',
    awaiting: 'Aguardando geração...',
    processing: 'Processando...',
    vpHint: 'Arrastar: girar • Botão direito: mover • Scroll: zoom',
    starting: 'Iniciando...',
    applyingPost: 'Aplicando pós-processamento...',
    needInput: 'Carregue um OBJ/STL ou a Cena Demo primeiro.',
    errPrefix: 'Erro',
    inputSummary: (m, t) => `${m} objeto(s) • ${t} triângulos`,
    gridSummary: (g, v, t, ms) => `Grid ${g} • ${v} vértices • ${t} triângulos (${ms} ms)`,
    postSummary: (pct, v, t, ms) => `Pós-proc (${pct}%) • ${v} vértices • ${t} triângulos (${ms} ms)`,
    estGrid: (g, ram) => `Est.: ${g} (${ram})`,
    estBlocked: (g, ram) => `⚠ ${g} (${ram}) — excede o limite seguro do navegador`,
    estEmpty: 'Est.: carregue um objeto para calcular',
  },
  en: {
    sec1Title: '1. Input (OBJ / STL)',
    dropTitle: 'Drop OBJ or STL here',
    dropSub: 'or click to browse (multiple files supported)',
    btnDemo: 'Load Demo Scene',
    btnClear: 'Clear',
    noObject: 'No objects loaded.',
    sec2Title: '2. Vacuum Form Parameters',
    lblResolution: 'Grid Resolution',
    hintResolution: 'Higher = finer detail (above 256 uses more RAM)',
    lblBridge: 'Closing / Bridge (%)',
    hintBridge: 'Merges nearby parts and bridges gaps',
    lblOffset: 'Clearance / Offset (%)',
    hintOffset: 'Shell distance relative to original parts',
    lblSmooth: 'Smoothing',
    hintSmooth: 'Smooths volume and final mesh',
    btnGenerate: 'Generate Continuous Shell',
    sec3Title: '3. Post-Processing (Optional)',
    lblPostSmooth: 'Adaptive Smoothing',
    hintPostSmooth: 'Removes voxel stair-stepping on flat areas',
    lblCrease: 'Preserve Creases (°)',
    hintCrease: 'Protects edges and recesses above this angle',
    lblDecimate: 'Decimation (Keep %)',
    hintDecimate: 'Reduces polygons in low-curvature regions',
    btnPost: 'Apply Post',
    btnReset: 'Restore',
    sec4Title: '4. View & Export',
    chkOriginal: 'Show original objects (X-Ray)',
    chkShell: 'Show generated Shell',
    chkWireframe: 'Shell Wireframe',
    btnExportSTL: 'Export STL',
    btnExportOBJ: 'Export OBJ',
    awaiting: 'Awaiting generation...',
    processing: 'Processing...',
    vpHint: 'Drag: orbit • Right-click: pan • Scroll: zoom',
    starting: 'Starting...',
    applyingPost: 'Applying post-processing...',
    needInput: 'Load an OBJ/STL or the Demo Scene first.',
    errPrefix: 'Error',
    inputSummary: (m, t) => `${m} object(s) • ${t} triangles`,
    gridSummary: (g, v, t, ms) => `Grid ${g} • ${v} vertices • ${t} triangles (${ms} ms)`,
    postSummary: (pct, v, t, ms) => `Post-proc (${pct}%) • ${v} vertices • ${t} triangles (${ms} ms)`,
    estGrid: (g, ram) => `Est.: ${g} (${ram})`,
    estBlocked: (g, ram) => `⚠ ${g} (${ram}) — exceeds safe browser RAM limit`,
    estEmpty: 'Est.: load an object to calculate',
  },
};

let currentLang =
  localStorage.getItem('volumesh_lang') ||
  (navigator.language?.toLowerCase().startsWith('pt') ? 'pt' : 'en');
if (!I18N[currentLang]) currentLang = 'en';

let lastOutputState = null;

function t(key) {
  return (I18N[currentLang] && I18N[currentLang][key]) || I18N.pt[key] || key;
}

function applyLanguage(lang) {
  currentLang = I18N[lang] ? lang : 'en';
  localStorage.setItem('volumesh_lang', currentLang);
  document.documentElement.lang = currentLang === 'pt' ? 'pt-BR' : 'en';

  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === currentLang);
  });

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (I18N[currentLang][key]) {
      el.textContent = I18N[currentLang][key];
    }
  });

  updateInputStats();
  renderOutputStats();
  updateGridEstimate();
}

function renderOutputStats() {
  if (!lastOutputState) {
    outputStatsEl.textContent = t('awaiting');
    return;
  }
  if (lastOutputState.error) {
    outputStatsEl.textContent = `${t('errPrefix')}: ${lastOutputState.error}`;
    return;
  }
  const s = lastOutputState.stats;
  if (lastOutputState.isPost) {
    outputStatsEl.textContent = t('postSummary')(
      lastOutputState.pct,
      s.vertices.toLocaleString(),
      s.triangles.toLocaleString(),
      s.elapsedMs
    );
  } else {
    outputStatsEl.textContent = t('gridSummary')(
      s.grid,
      s.vertices.toLocaleString(),
      s.triangles.toLocaleString(),
      s.elapsedMs
    );
  }
}

document.querySelectorAll('.lang-btn').forEach((btn) => {
  btn.addEventListener('click', () => applyLanguage(btn.dataset.lang));
});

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
  btnPostprocess.disabled = !rawShellData;
  updateGridEstimate();

  if (!msg.ok) {
    lastOutputState = { error: msg.error };
    renderOutputStats();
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
    lastOutputState = { isPost: true, pct, stats: msg.stats };
  } else {
    lastOutputState = { isPost: false, stats: msg.stats };
  }
  renderOutputStats();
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
  updateGridEstimate();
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
  cachedInputSize = null;
  lastOutputState = null;
  inputStatsEl.textContent = t('noObject');
  renderOutputStats();
  updateGridEstimate();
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
  lastOutputState = { isPost: false, stats: rawShellData.stats };
  renderOutputStats();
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

function formatBytes(bytes) {
  if (bytes >= 1e9) return `~${(bytes / 1e9).toFixed(2)} GB RAM`;
  return `~${Math.max(1, Math.round(bytes / 1e6))} MB RAM`;
}

function estimateGrid() {
  if (!cachedInputSize) return null;
  const { x: sizeX, y: sizeY, z: sizeZ } = cachedInputSize;
  const maxDim = Math.max(sizeX, sizeY, sizeZ);
  const res = Number(resolutionEl.value);
  const voxelSize = maxDim / res;
  const bridgeDist = (Number(bridgeRadiusEl.value) / 100) * maxDim;
  const offsetDist = (Number(offsetEl.value) / 100) * maxDim;
  const pad = Math.max(bridgeDist, offsetDist, 0) + 4 * voxelSize;
  const nx = Math.ceil((sizeX + 2 * pad) / voxelSize) + 1;
  const ny = Math.ceil((sizeY + 2 * pad) / voxelSize) + 1;
  const nz = Math.ceil((sizeZ + 2 * pad) / voxelSize) + 1;
  const total = nx * ny * nz;
  return { nx, ny, nz, total, ramBytes: total * 9 };
}

function updateGridEstimate() {
  const est = estimateGrid();
  if (!est) {
    gridEstimateEl.textContent = t('estEmpty');
    gridEstimateEl.classList.remove('over-limit');
    btnGenerate.disabled = isProcessing;
    return false;
  }
  const dims = `${est.nx}×${est.ny}×${est.nz}`;
  const ram = formatBytes(est.ramBytes);
  const over = est.total > SAFE_MAX_VOXELS;
  gridEstimateEl.textContent = over ? t('estBlocked')(dims, ram) : t('estGrid')(dims, ram);
  gridEstimateEl.classList.toggle('over-limit', over);
  btnGenerate.disabled = isProcessing || over;
  return over;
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
  if (meshes > 0) {
    const box = new THREE.Box3().setFromObject(originalGroup);
    const size = box.getSize(new THREE.Vector3());
    cachedInputSize = {
      x: Math.max(1e-5, size.x),
      y: Math.max(1e-5, size.y),
      z: Math.max(1e-5, size.z),
    };
    inputStatsEl.textContent = t('inputSummary')(meshes, Math.round(tris).toLocaleString());
  } else {
    cachedInputSize = null;
    inputStatsEl.textContent = t('noObject');
  }
  updateGridEstimate();
}

function generateShell() {
  if (isProcessing || updateGridEstimate()) return;
  const positions = collectWorldTriangles(originalGroup);
  if (positions.length === 0) {
    outputStatsEl.textContent = t('needInput');
    return;
  }

  isProcessing = true;
  btnGenerate.disabled = true;
  btnPostprocess.disabled = true;
  setStatus(true, t('starting'));

  worker.postMessage(
    {
      type: 'generate',
      lang: currentLang,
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
  setStatus(true, t('applyingPost'));

  const positions = new Float32Array(rawShellData.positions);
  const indices = new Uint32Array(rawShellData.indices);
  worker.postMessage(
    {
      type: 'postprocess',
      lang: currentLang,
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

// Inicializa idioma e cena demo
applyLanguage(currentLang);
loadDemoScene();
generateShell();
