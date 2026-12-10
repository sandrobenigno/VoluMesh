# VoluMesh — Vacuum Form 3D Shell Generator

🇺🇸 [English](README.md) | 🇧🇷 Português

[![App Online](https://img.shields.io/badge/GitHub%20Pages-Online-465094.svg)](https://sandrobenigno.github.io/VoluMesh/)
[![WebGL](https://img.shields.io/badge/WebGL-Three.js-2a6e7c.svg)](#)
[![Zero Build](https://img.shields.io/badge/Deploy-Zero%20Build-2f8a57.svg)](#)

Transforme arquivos **OBJ** ou **STL** com múltiplas peças, folgas ou malhas abertas em um **único shell contínuo e suavizado** — como um *vacuum form* aplicado em todas as direções, direto no navegador.

👉 **[Acessar o VoluMesh Online (GitHub Pages)](https://sandrobenigno.github.io/VoluMesh/)**

![Demonstração do efeito vacuum form 3D com diferentes parametrizações](img/vacuum_demo.jpg)
*Demonstração do efeito "vacuum form 3D" com diferentes parametrizações.*

---

## O que a ferramenta faz

Na prática, você joga um conjunto de objetos 3D (peças separadas, montagens complexas ou malhas com frestas) e o **VoluMesh** envolve todo o volume em uma **casca única estanque**, unindo partes próximas, fechando cavidades indesejadas e gerando um novo modelo pronto para impressão 3D, *proxies* de colisão, moldes ou visualização.

Tudo roda **100% no seu navegador** em WebGL + Web Workers, sem enviar seus arquivos para nenhum servidor.

### Tecnologia por trás do resultado

Para garantir robustez mesmo em malhas imperfeitas ou com vários objetos desconexos, o VoluMesh combina um pipeline volumétrico completo:

- **Voxelização 3D + Fechamento Morfológico (*Morphological Closing*)** com Transformada de Distância Euclidiana Exata (**Felzenszwalb & Huttenlocher**), permitindo dilatar, unir peças e retornar à superfície com precisão sub-voxel.
- **Isolamento de Casca Externa** por *flood-fill* 3D, eliminando cavidades internas e garantindo um invólucro contínuo único.
- **Extração por Surface Nets + Taubin Smoothing**, gerando superfícies orgânicas e contínuas sem encolhimento excessivo de volume.
- **Pós-processamento Adaptativo (Opcional):**
  - **Bilateral Mesh Denoising (Sun et al.)** com filtragem bilateral de normais e ajuste de vértices, eliminando degraus e "curvas de nível" dos voxels em superfícies suaves enquanto preserva vincos e reentrâncias.
  - **Decimação por Quadric Error Metrics (QEM)** com prevenção de inversão de faces, reduzindo drasticamente a contagem de triângulos em regiões planas sem perder definição nos detalhes.

---

## Como usar

### 1. Carregue seus objetos
- Arraste um ou mais arquivos **`.obj`** ou **`.stl`** para a área de entrada (ou clique para selecionar).
- Se quiser testar imediatamente, a **Cena Demo** já vem carregada com múltiplos objetos.

### 2. Gere o Shell Contínuo
Ajuste os parâmetros conforme o resultado desejado e clique em **Gerar Shell Contínuo**:

- **Resolução do Grid (`32` – `512`):** controla a definição do volume. Valores entre `128` e `256` entregam ótimo equilíbrio; `384`–`512` capturam reentrâncias muito finas (levam alguns segundos e usam mais memória).
- **Fechamento / Ponte (`%`):** controla o raio de alcance para unir peças próximas e tampar buracos/frestas.
- **Folga / Espessura (`%`):** define a distância da casca em relação às peças originais (ajuste fino de `0.1%`).
- **Suavização:** aplica arredondamento inicial na malha gerada.

### 3. Pós-processamento (Opcional)
Depois de encontrar uma boa casca base, refine a malha sem precisar recalcular o grid:

- **Suavização Adaptativa:** elimina degraus de voxel em superfícies suaves/planas.
- **Preservar Vincos (`°`):** protege quinas e reentrâncias cujo ângulo entre normais vizinhas ultrapasse o limite escolhido.
- **Decimação (`Manter %`):** reduz polígonos nas áreas de baixa curvatura.
- Clique em **Aplicar Pós** para processar ou **Restaurar** para voltar ao shell bruto e testar novos valores.

### 4. Inspecione e Exporte
- Use **Mostrar objetos originais (Raio-X)** e **Wireframe no Shell** para comparar o encaixe da casca sobre as peças originais.
- Exporte o resultado final em **STL** ou **OBJ** com um clique.
