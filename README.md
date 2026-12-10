# VoluMesh — Vacuum Form 3D Shell Generator

🇺🇸 English | 🇧🇷 [Português](README.pt-BR.md)

[![Live App](https://img.shields.io/badge/GitHub%20Pages-Online-465094.svg)](https://sandrobenigno.github.io/VoluMesh/)
[![WebGL](https://img.shields.io/badge/WebGL-Three.js-2a6e7c.svg)](#)
[![Zero Build](https://img.shields.io/badge/Deploy-Zero%20Build-2f8a57.svg)](#)

Transform **OBJ** or **STL** files containing multiple parts, gaps, or open meshes into a **single continuous, smoothed outer shell** — like a *vacuum form* applied from all directions, right in your browser.

👉 **[Launch VoluMesh Online (GitHub Pages)](https://sandrobenigno.github.io/VoluMesh/)**

![Demonstration of the 3D vacuum form effect with different parameter settings](img/vacuum_demo.jpg)
*Demonstration of the "3D vacuum form" effect with different parameter settings.*

---

## What It Does

Drop in a set of 3D objects (loose parts, complex assemblies, or meshes with gaps) and **VoluMesh** wraps the entire volume in a **single watertight outer shell** — bridging nearby parts, closing unwanted cavities, and producing a clean mesh ready for 3D printing, collision proxies, molds, or visualization.

Everything runs **100% locally in your browser** via WebGL + Web Workers. Your files never leave your machine.

### Technology Behind the Result

To stay robust even on messy or disconnected meshes, VoluMesh combines a full volumetric & mesh-processing pipeline:

- **3D Voxelization + Morphological Closing** using an Exact 3D Euclidean Distance Transform (**Felzenszwalb & Huttenlocher**), dilating to bridge gaps and eroding back to the surface with sub-voxel accuracy.
- **Exterior Shell Isolation** via 3D flood-fill, eliminating internal cavities to guarantee a single continuous outer envelope.
- **Surface Nets Extraction + Taubin Smoothing**, producing organic, continuous surfaces without excessive volume shrinkage.
- **Optional Adaptive Post-Processing:**
  - **Bilateral Mesh Denoising (Sun et al.)** with bilateral normal filtering and iterative vertex fitting, removing voxel stair-stepping and contour rings on smooth slopes while preserving sharp creases and recesses.
  - **Quadric Error Metrics (QEM) Decimation** with foldover prevention, aggressively reducing triangle counts in flat/low-curvature regions while keeping detail where it matters.

---

## How to Use

### 1. Load Your Objects
- Drag and drop one or more **`.obj`** or **`.stl`** files into the input box (or click to browse).
- Want to try it right away? A multi-object **Demo Scene** loads automatically on startup.

### 2. Generate the Continuous Shell
Adjust the parameters and click **Generate Continuous Shell**:

- **Grid Resolution (`32` – `512`):** controls volumetric detail. Values between `128` and `256` offer a great balance; `384`–`512` capture fine recesses (takes a few seconds and uses more RAM).
- **Closing / Bridge (`%`):** controls how far the "vacuum" reaches to merge nearby parts and close gaps.
- **Clearance / Offset (`%`):** sets the shell distance relative to the original objects (`0.1%` fine steps).
- **Smoothing:** applies initial rounding to the generated shell.

### 3. Post-Processing (Optional)
Once you have a good candidate shell, refine it without recomputing the voxel grid:

- **Adaptive Smoothing:** eliminates voxel stair-stepping on smooth/flat surfaces.
- **Preserve Creases (`°`):** protects edges and recesses whose neighboring face normals differ by more than this angle.
- **Decimation (`Keep %`):** reduces polygon count in low-curvature areas.
- Click **Apply Post** to process, or **Restore** to revert to the raw shell and try different values.

### 4. Inspect & Export
- Toggle **Show original objects (X-Ray)** and **Shell Wireframe** to inspect how the shell wraps the original parts.
- Export the final mesh as **STL** or **OBJ** with one click.
