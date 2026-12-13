# LuminaRaw

Editor de fotos offline e de código aberto para Android e navegadores desktop. Utiliza WebGL2 para aplicar ajustes de cor na GPU em tempo real e aceita presets do Adobe Lightroom e Photoshop.

## Funcionalidades

O processamento roda diretamente na GPU do dispositivo por meio de um único fragment shader não-destrutivo, mantendo a visualização fluida durante os ajustes e permitindo exportar a imagem final na resolução original em JPEG ou PNG.

Formatos de presets suportados:
- **`.xmp` e `.lrtemplate` (Adobe Lightroom):** exposição, contraste, realces, sombras, brancos, pretos, temperatura, matiz, vibração, saturação, textura, clareza, desembaçar, curvas paramétricas, mistura de cores HSL em 8 faixas, Color Grading/Split Toning, nitidez, redução de ruído, vinheta e granulado.
- **`.cube`:** tabelas 3D LUT com controle de intensidade de 0% a 100%.
- **`.acv` (Adobe Photoshop):** curvas binárias RGB e por canal nas versões 1 e 4.

Você também pode salvar suas próprias edições como arquivos `.xmp` diretamente na pasta `Documents/LuminaRaw/Presets` do aparelho ou cartão SD. Como o aplicativo funciona sem conexão com a internet, a sessão atual (imagem carregada e posição dos sliders) fica gravada localmente no IndexedDB para evitar perda de trabalho caso o Android encerre o app em segundo plano.

## Estrutura de pastas

```text
src/
├── adapters/          # Leitura (.xmp, .lrtemplate, .cube, .acv) e exportação .xmp
├── components/        # Canvas com zoom, pan e comparação, além dos sliders de ajuste
├── engine/            # Motor WebGL2 e fragment shader
├── services/          # Armazenamento de presets em pasta local e sessão no IndexedDB
├── types/             # Tipagem do EditState e interfaces dos adapters
├── App.tsx            # Interface adaptada às áreas seguras do Android
└── main.tsx           # Ponto de entrada
```

## Requisitos

- Node.js 18 ou superior
- Android SDK (API 34 ou 35) e JDK 17 para compilar o APK
- GitHub CLI (`gh`) autenticado, caso queira automatizar o envio de releases

## Como rodar no navegador

Instale as dependências e inicie o servidor local:

```bash
npm install
npm run dev
```

Acesse `http://localhost:5173` no navegador.

## Como compilar o APK para Android

Gere os arquivos estáticos, sincronize com o projeto Capacitor e compile o APK de debug:

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug && cd ..
```

O instalador será salvo em `android/app/build/outputs/apk/debug/app-debug.apk`.

### Releases automáticas

O script `release.sh` incrementa a versão no `package.json` e no `android/app/build.gradle`, compila o APK, cria a tag Git correspondente e publica o arquivo na aba Releases do GitHub:

```bash
./release.sh
```

## Licença

MIT.
