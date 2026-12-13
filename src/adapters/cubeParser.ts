import { Lut3DData, PresetAdapter, PresetParseResult } from '../types/editor';

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function parseTriplet(tokens: string[], label: string): [number, number, number] {
  if (tokens.length < 4) {
    throw new Error(`Cabeçalho ${label} inválido no arquivo .cube.`);
  }
  const r = Number.parseFloat(tokens[1]);
  const g = Number.parseFloat(tokens[2]);
  const b = Number.parseFloat(tokens[3]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    throw new Error(`Valores numéricos inválidos em ${label}.`);
  }
  return [r, g, b];
}

export function parseCube(content: string, fileName?: string): Lut3DData {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);

  let name = fileName ? fileName.replace(/\.cube$/i, '') : undefined;
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  let data: Float32Array | null = null;
  let writeOffset = 0;
  let expectedFloats = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;

    const firstChar = line.charCodeAt(0);
    const startsLikeNumber =
      (firstChar >= 48 && firstChar <= 57) ||
      firstChar === 45 ||
      firstChar === 43 ||
      firstChar === 46;

    if (!startsLikeNumber) {
      const upper = line.toUpperCase();

      if (upper.startsWith('TITLE')) {
        const match = line.match(/^TITLE\s+"?([^"]*)"?$/i);
        if (match && match[1].trim()) {
          name = match[1].trim();
        }
        continue;
      }

      const tokens = line.split(/\s+/);
      const keyword = tokens[0].toUpperCase();

      if (keyword === 'LUT_1D_SIZE') {
        throw new Error('LUT 1D não suportada; importe uma LUT 3D (.cube com LUT_3D_SIZE).');
      }

      if (keyword === 'LUT_3D_SIZE') {
        size = Number.parseInt(tokens[1], 10);
        if (!Number.isInteger(size) || size < 2 || size > 256) {
          throw new Error(`LUT_3D_SIZE inválido: ${tokens[1] ?? 'ausente'}.`);
        }
        expectedFloats = size * size * size * 3;
        data = new Float32Array(expectedFloats);
        continue;
      }

      if (keyword === 'DOMAIN_MIN') {
        domainMin = parseTriplet(tokens, 'DOMAIN_MIN');
        continue;
      }

      if (keyword === 'DOMAIN_MAX') {
        domainMax = parseTriplet(tokens, 'DOMAIN_MAX');
        continue;
      }

      if (keyword === 'LUT_3D_INPUT_RANGE') {
        if (tokens.length < 3) {
          throw new Error('LUT_3D_INPUT_RANGE inválido no arquivo .cube.');
        }
        const min = Number.parseFloat(tokens[1]);
        const max = Number.parseFloat(tokens[2]);
        if (!Number.isFinite(min) || !Number.isFinite(max)) {
          throw new Error('Valores inválidos em LUT_3D_INPUT_RANGE.');
        }
        domainMin = [min, min, min];
        domainMax = [max, max, max];
        continue;
      }

      continue;
    }

    if (!data) {
      throw new Error('Dados RGB encontrados antes de LUT_3D_SIZE no arquivo .cube.');
    }

    if (writeOffset >= expectedFloats) {
      throw new Error(`Quantidade de linhas RGB excede LUT_3D_SIZE (${size}^3).`);
    }

    const parts = line.split(/\s+/);
    if (parts.length < 3) {
      throw new Error(`Linha RGB incompleta na linha ${i + 1} do arquivo .cube.`);
    }

    const r = Number.parseFloat(parts[0]);
    const g = Number.parseFloat(parts[1]);
    const b = Number.parseFloat(parts[2]);

    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
      throw new Error(`Valor RGB inválido na linha ${i + 1} do arquivo .cube.`);
    }

    // Normaliza cada canal de [domainMin, domainMax] para [0, 1]; a ordem nativa do .cube (R rápido, G médio, B lento) coincide com o layout s,t,r de texImage3D no WebGL2.
    const spanR = domainMax[0] - domainMin[0] || 1;
    const spanG = domainMax[1] - domainMin[1] || 1;
    const spanB = domainMax[2] - domainMin[2] || 1;

    data[writeOffset++] = clamp01((r - domainMin[0]) / spanR);
    data[writeOffset++] = clamp01((g - domainMin[1]) / spanG);
    data[writeOffset++] = clamp01((b - domainMin[2]) / spanB);
  }

  if (!data || size === 0) {
    throw new Error('Cabeçalho LUT_3D_SIZE não encontrado no arquivo .cube.');
  }

  if (writeOffset !== expectedFloats) {
    throw new Error(
      `LUT 3D incompleta: esperado ${expectedFloats / 3} entradas RGB, encontrado ${writeOffset / 3}.`,
    );
  }

  return {
    name,
    size,
    domainMin,
    domainMax,
    data,
  };
}

export const cubeAdapter: PresetAdapter<string> = {
  extensions: ['.cube'],
  binary: false,
  canParse(fileName: string): boolean {
    return fileName.toLowerCase().endsWith('.cube');
  },
  parse(input: string, fileName?: string): PresetParseResult {
    const lut3d = parseCube(input, fileName);
    return {
      changes: { lut3d },
      warnings: [],
    };
  },
};
