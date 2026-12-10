# VoluMesh — Vacuum Form 3D Shell Generator

Aplicativo WebGL estático (zero build) para transformar arquivos **OBJ** ou **STL** com múltiplos objetos em um **único shell contínuo suavizado**, simulando um *vacuum form* em todas as direções.

## Como funciona

1. **Voxelização** dos triângulos de entrada em uma grade 3D.
2. **Fechamento Morfológico (3D EDT — Felzenszwalb & Huttenlocher)**:
   - **Dilatação** pelo raio de ponte para unir peças próximas e tampar frestas.
   - **Flood-fill externo** para eliminar cavidades internas e garantir apenas uma casca contínua exterior.
   - **Erosão** de volta para a superfície com folga configurável.
3. **Suavização 3D** do campo de distância + extração via **Surface Nets** + **Taubin Smoothing**.

## Rodar localmente

Basta servir a pasta com qualquer servidor HTTP estático:

```bash
npx serve .
# ou
python -m http.server 8000
```

## Publicar no GitHub Pages

1. Faça push dos arquivos para o repositório no GitHub.
2. Vá em **Settings → Pages**.
3. Em **Build and deployment**, selecione **Deploy from a branch**, escolha `main` e `/ (root)`.
4. Salve e aguarde alguns segundos pelo link do seu GitHub Pages.
