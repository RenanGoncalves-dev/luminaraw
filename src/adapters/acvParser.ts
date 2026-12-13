import { CurvePoint, EditState, PresetAdapter, PresetParseResult } from '../types/editor';

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function sanitizeCurvePoints(points: CurvePoint[]): CurvePoint[] {
  const sorted = points
    .map(([x, y]): CurvePoint => [clamp01(x), clamp01(y)])
    .sort((a, b) => a[0] - b[0]);

  const unique: CurvePoint[] = [];
  for (const pt of sorted) {
    const last = unique[unique.length - 1];
    if (last && Math.abs(last[0] - pt[0]) < 1e-6) {
      last[1] = pt[1];
    } else {
      unique.push(pt);
    }
  }
  return unique;
}

// Interpola pontos [0..1] para LUT 1D de 256 níveis usando spline cúbica monotônica de Fritsch-Carlson (evita overshoot em curvas fotográficas).
export function interpolateCurveToLut(points: CurvePoint[]): Uint8Array {
  const lut = new Uint8Array(256);
  const pts = sanitizeCurvePoints(points);
  const n = pts.length;

  if (n === 0) {
    for (let i = 0; i < 256; i++) lut[i] = i;
    return lut;
  }

  if (n === 1) {
    const constant = Math.round(pts[0][1] * 255);
    lut.fill(constant);
    return lut;
  }

  if (n === 2) {
    const [x0, y0] = pts[0];
    const [x1, y1] = pts[1];
    const dx = x1 - x0;
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      const y = x <= x0 ? y0 : x >= x1 ? y1 : y0 + ((x - x0) / dx) * (y1 - y0);
      lut[i] = Math.round(clamp01(y) * 255);
    }
    return lut;
  }

  const deltas = new Float64Array(n - 1);
  const tangents = new Float64Array(n);

  for (let k = 0; k < n - 1; k++) {
    deltas[k] = (pts[k + 1][1] - pts[k][1]) / (pts[k + 1][0] - pts[k][0]);
  }

  tangents[0] = deltas[0];
  tangents[n - 1] = deltas[n - 2];

  for (let k = 1; k < n - 1; k++) {
    tangents[k] = deltas[k - 1] * deltas[k] <= 0 ? 0 : 0.5 * (deltas[k - 1] + deltas[k]);
  }

  for (let k = 0; k < n - 1; k++) {
    const d = deltas[k];
    if (Math.abs(d) < 1e-12) {
      tangents[k] = 0;
      tangents[k + 1] = 0;
    } else {
      const alpha = tangents[k] / d;
      const beta = tangents[k + 1] / d;
      const hyp = alpha * alpha + beta * beta;
      if (hyp > 9) {
        const tau = 3 / Math.sqrt(hyp);
        tangents[k] = tau * alpha * d;
        tangents[k + 1] = tau * beta * d;
      }
    }
  }

  let seg = 0;
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    if (x <= pts[0][0]) {
      lut[i] = Math.round(pts[0][1] * 255);
      continue;
    }
    if (x >= pts[n - 1][0]) {
      lut[i] = Math.round(pts[n - 1][1] * 255);
      continue;
    }

    while (seg < n - 2 && x > pts[seg + 1][0]) {
      seg++;
    }

    const x0 = pts[seg][0];
    const y0 = pts[seg][1];
    const x1 = pts[seg + 1][0];
    const y1 = pts[seg + 1][1];
    const h = x1 - x0;
    const t = (x - x0) / h;
    const t2 = t * t;
    const t3 = t2 * t;

    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;

    const y = h00 * y0 + h10 * h * tangents[seg] + h01 * y1 + h11 * h * tangents[seg + 1];
    lut[i] = Math.round(clamp01(y) * 255);
  }

  return lut;
}

function isIdentityCurve(points: CurvePoint[]): boolean {
  return (
    points.length === 2 &&
    Math.abs(points[0][0]) < 1e-4 &&
    Math.abs(points[0][1]) < 1e-4 &&
    Math.abs(points[1][0] - 1) < 1e-4 &&
    Math.abs(points[1][1] - 1) < 1e-4
  );
}

export function parseAcv(buffer: ArrayBuffer): PresetParseResult {
  if (buffer.byteLength < 4) {
    throw new Error('Arquivo .acv truncado ou inválido.');
  }

  const view = new DataView(buffer);
  let offset = 0;

  // Cabeçalho .acv (big-endian): Uint16 versão (1 ou 4) + Uint16 total de curvas.
  const version = view.getUint16(offset, false);
  offset += 2;

  if (version !== 1 && version !== 4) {
    throw new Error(`Versão .acv não suportada (${version}); esperado versão 1 ou 4.`);
  }

  const curveCount = view.getUint16(offset, false);
  offset += 2;

  if (curveCount === 0 || curveCount > 16) {
    throw new Error(`Quantidade de curvas inválida no arquivo .acv (${curveCount}).`);
  }

  const curves: CurvePoint[][] = [];

  for (let c = 0; c < curveCount; c++) {
    if (offset + 2 > view.byteLength) {
      throw new Error('Fim inesperado ao ler contagem de pontos no arquivo .acv.');
    }

    const pointCount = view.getUint16(offset, false);
    offset += 2;

    if (pointCount < 2 || pointCount > 256 || offset + pointCount * 4 > view.byteLength) {
      throw new Error(`Contagem de pontos inválida (${pointCount}) na curva ${c} do arquivo .acv.`);
    }

    const points: CurvePoint[] = [];
    for (let p = 0; p < pointCount; p++) {
      // Cada ponto no .acv armazena primeiro output (y) e depois input (x) como Uint16 big-endian em [0..255].
      const rawY = view.getUint16(offset, false);
      const rawX = view.getUint16(offset + 2, false);
      offset += 4;

      points.push([clamp01(rawX / 255), clamp01(rawY / 255)]);
    }

    curves.push(sanitizeCurvePoints(points));
  }

  const changes: Partial<EditState> = {};
  const warnings: string[] = [];

  if (curves[0]) changes.rgbCurve = curves[0];
  if (curves[1]) changes.redCurve = curves[1];
  if (curves[2]) changes.greenCurve = curves[2];
  if (curves[3]) changes.blueCurve = curves[3];

  if (curves.length > 4 && curves.slice(4).some((curve) => !isIdentityCurve(curve))) {
    warnings.push('Curvas adicionais além dos canais RGB/R/G/B ignoradas');
  }

  return {
    changes,
    warnings,
  };
}

export const acvAdapter: PresetAdapter<ArrayBuffer> = {
  extensions: ['.acv'],
  binary: true,
  canParse(fileName: string): boolean {
    return fileName.toLowerCase().endsWith('.acv');
  },
  parse(input: ArrayBuffer): PresetParseResult {
    return parseAcv(input);
  },
};
