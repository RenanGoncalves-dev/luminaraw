# LuminaRaw

Editor de fotos offline e de código aberto para Android (Capacitor), Desktop Linux/Windows (Tauri v2) e navegadores. Utiliza WebGL2 para aplicar ajustes de cor, foco seletivo e efeitos de câmera na GPU em tempo real (60 FPS) e suporta presets do Adobe Lightroom e Photoshop.

## Funcionalidades

O processamento roda diretamente na GPU do dispositivo por meio de um único fragment shader não-destrutivo, mantendo a visualização fluida durante os ajustes e permitindo exportar cópias na resolução original em JPEG (95%) ou PNG — incluindo exportação de comparação **Antes | Depois** sem nunca sobrescrever a foto original.

### Motor de Cor, Foco e Câmera
- **Cor e Luz:** exposição (EV), contraste, realces, sombras, brancos, pretos, temperatura, matiz, vibração, saturação, textura, clareza, desembaçar, curva paramétrica, curvas RGB/canais, HSL em 8 faixas, Color Grading / Split Toning, nitidez, redução de ruído bilateral, vinheta e granulado.
- **Estúdio de Foco & Profundidade:** modos **Radial**, **Linear (Tilt-Shift)** e **Pincel** (máscara pintável com borracha, desfazer traço e overlay visual), 3 tipos de bokeh (**Suave**, **Lente f/1.4** e **Anamórfico**), controle de **Margem de Erro** (proteção bilateral de bordas) e inversão de máscara.
- **Efeitos de Câmera:** `Camera Blur`, `Zoom Blur`, `Camera Shake`, `Spin Blur`, `Motion Blur` (com ângulo 0–360°), `Prisma / Halation`, aberração cromática e bloom.
- **Comparação Antes | Depois:** toque e segure no canvas ou ative a barra divisória arrastável (exportável em resolução total).

### Presets e Persistência Offline
- **12 Presets Nativos:** Clarendon, Juno, Lark, Gingham, Valencia, Ludwig, Aden, Slumber, Crema, Teal & Orange, Noir / Moon e VHS / Retrô 90s.
- **`.xmp` e `.lrtemplate` (Adobe Lightroom):** leitura completa e exportação de presets próprios em `.xmp`.
- **`.cube`:** tabelas 3D LUT com controle de intensidade de 0% a 100%.
- **`.acv` (Adobe Photoshop):** curvas binárias RGB e por canal nas versões 1 e 4.
- **Importação em Lote:** seleção múltipla via Google Drive / armazenamento nativo e importação recursiva de pastas locais.
- **Recuperação de Sessão:** foto aberta e sliders ficam salvos no `IndexedDB` para evitar perda de trabalho ao minimizar o app no Android.

## Estrutura de pastas

```text
src/
├── adapters/          # Leitura (.xmp, .lrtemplate, .cube, .acv) e serializador .xmp
├── components/        # Canvas interativo (zoom, pan, foco, split), FocusPanel e SafeSlider
├── data/              # Presets nativos pré-carregados
├── engine/            # Motor WebGL2, máscara R8 pintável e fragment shader
├── services/          # Armazenamento privado/Documentos, importação em lote, exportação e IndexedDB
├── types/             # Tipagem do EditState e interfaces dos adapters
├── App.tsx            # Interface mobile-first adaptada às áreas seguras
└── main.tsx           # Ponto de entrada
src-tauri/             # Projeto Desktop Tauri v2 (Linux AppImage / Windows EXE)
android/               # Projeto Android Capacitor
build_desktop.py       # Script Python para compilar AppImage ou EXE sempre na versão atual
release.sh             # Script de versionamento e release Android no GitHub
```

## Requisitos

- Node.js 18 ou superior
- **Android:** Android SDK (API 34 ou 35) e JDK 17/21
- **Desktop (Tauri v2):** Rust (`cargo`/`rustc`), dependências WebKitGTK/Tauri no Linux e Python 3
- GitHub CLI (`gh`) autenticado para publicar releases

## Como rodar no navegador

```bash
npm install
npm run dev
```

Acesse `http://localhost:5173`.

## Como compilar para Desktop (AppImage / EXE)

O script `build_desktop.py` sincroniza automaticamente a versão mais recente do `package.json` com `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml` e gera o binário em `releases/`:

```bash
python3 build_desktop.py --target appimage        # Linux AppImage
python3 build_desktop.py --target exe             # Windows EXE (no Windows ou Linux com cargo-xwin)
python3 build_desktop.py --bump --target appimage # Incrementa versão patch e compila
```

## Como compilar o APK para Android

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug && cd ..
```

O APK será salvo em `android/app/build/outputs/apk/debug/app-debug.apk`.

### Releases automáticas (Android)

```bash
./release.sh
```

## Licença

MIT.
