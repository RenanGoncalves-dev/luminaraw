import { CurvePoint, EditState, PresetAdapter, PresetParseResult } from '../types/editor';

type LuaValue = string | number | boolean | LuaTable | LuaValue[];
interface LuaTable {
  [key: string]: LuaValue;
}

type Token =
  | { type: 'punct'; value: '{' | '}' | '=' | ',' | ';' | '[' | ']' }
  | { type: 'string'; value: string }
  | { type: 'number'; value: number }
  | { type: 'boolean'; value: boolean }
  | { type: 'ident'; value: string };

const IGNORED_META_KEYS = new Set([
  'Version',
  'ProcessVersion',
  'CameraProfile',
  'CameraProfileDigest',
  'HasSettings',
  'HasCrop',
  'AlreadyApplied',
  'WhiteBalance',
  'ToneCurveName',
  'ToneCurveName2012',
  'ConvertToGrayscale',
  'EnableToneCurve',
  'EnableColorAdjustments',
  'EnableSplitToning',
  'EnableColorGrading',
  'EnableEffects',
  'EnableDetail',
  'EnableCalibration',
  'AutoLateralCA',
  'LensProfileEnable',
  'UprightVersion',
  'ParametricShadowSplit',
  'ParametricMidtoneSplit',
  'ParametricHighlightSplit',
  'ColorGradeBlending',
  'ColorGradeShadowLum',
  'ColorGradeMidtoneLum',
  'ColorGradeHighlightLum',
  'ColorGradeGlobalHue',
  'ColorGradeGlobalSat',
  'ColorGradeGlobalLum',
  'SharpenRadius',
  'SharpenDetail',
  'SharpenEdgeMasking',
  'LuminanceNoiseReductionDetail',
  'LuminanceNoiseReductionContrast',
  'ColorNoiseReduction',
  'ColorNoiseReductionDetail',
  'ColorNoiseReductionSmoothness',
  'PostCropVignetteMidpoint',
  'PostCropVignetteFeather',
  'PostCropVignetteRoundness',
  'PostCropVignetteStyle',
  'PostCropVignetteHighlightContrast',
  'VignetteMidpoint',
  'GrainSize',
  'GrainFrequency',
  'GrainSeed',
]);

const HSL_BANDS = [
  'Red',
  'Orange',
  'Yellow',
  'Green',
  'Aqua',
  'Blue',
  'Purple',
  'Magenta',
] as const;

const WARNING_GROUPS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  {
    pattern: /^(MaskGroupBasedCorrections|PaintBasedCorrections|GradientBasedCorrections|CircularGradientBasedCorrections)/,
    label: 'Máscaras locais ignoradas',
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function kelvinToNormalizedTemp(kelvin: number): number {
  const k = clamp(kelvin, 2000, 50000);
  const deltaMired = 1_000_000 / 5500 - 1_000_000 / k;
  const maxWarmMired = 1_000_000 / 5500 - 1_000_000 / 50000;
  const maxCoolMired = 1_000_000 / 2000 - 1_000_000 / 5500;
  const normalized =
    deltaMired >= 0 ? (deltaMired / maxWarmMired) * 100 : (deltaMired / maxCoolMired) * 100;
  return Math.round(clamp(normalized, -100, 100) * 100) / 100;
}

function tokenizeLua(source: string): Token[] {
  const tokens: Token[] = [];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source[i];

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\uFEFF') {
      i++;
      continue;
    }

    if (ch === '-' && source[i + 1] === '-') {
      if (source[i + 2] === '[' && source[i + 3] === '[') {
        const endBlock = source.indexOf(']]', i + 4);
        i = endBlock >= 0 ? endBlock + 2 : len;
      } else {
        const endLine = source.indexOf('\n', i + 2);
        i = endLine >= 0 ? endLine + 1 : len;
      }
      continue;
    }

    if (
      ch === '{' ||
      ch === '}' ||
      ch === '=' ||
      ch === ',' ||
      ch === ';' ||
      ch === '[' ||
      ch === ']'
    ) {
      tokens.push({ type: 'punct', value: ch });
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = '';
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < len) {
          const esc = source[i + 1];
          str += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc;
          i += 2;
        } else {
          str += source[i++];
        }
      }
      i++;
      tokens.push({ type: 'string', value: str });
      continue;
    }

    if (
      (ch >= '0' && ch <= '9') ||
      ((ch === '-' || ch === '+' || ch === '.') &&
        source[i + 1] >= '0' &&
        source[i + 1] <= '9')
    ) {
      const slice = source.slice(i);
      const match = slice.match(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
      if (match) {
        tokens.push({ type: 'number', value: Number.parseFloat(match[0]) });
        i += match[0].length;
        continue;
      }
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let end = i + 1;
      while (
        end < len &&
        ((source[end] >= 'a' && source[end] <= 'z') ||
          (source[end] >= 'A' && source[end] <= 'Z') ||
          (source[end] >= '0' && source[end] <= '9') ||
          source[end] === '_')
      ) {
        end++;
      }
      const word = source.slice(i, end);
      if (word === 'true' || word === 'false') {
        tokens.push({ type: 'boolean', value: word === 'true' });
      } else if (word !== 'nil') {
        tokens.push({ type: 'ident', value: word });
      } else {
        tokens.push({ type: 'string', value: '' });
      }
      i = end;
      continue;
    }

    i++;
  }

  return tokens;
}

function parseLuaTokens(tokens: Token[]): LuaTable {
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const next = (): Token | undefined => tokens[pos++];

  const parseValue = (): LuaValue => {
    const tok = peek();
    if (!tok) throw new Error('Fim inesperado no arquivo .lrtemplate.');

    if (tok.type === 'punct' && tok.value === '{') {
      return parseTable();
    }
    if (tok.type === 'number' || tok.type === 'string' || tok.type === 'boolean') {
      next();
      return tok.value;
    }
    if (tok.type === 'ident') {
      next();
      if (peek()?.type === 'punct' && peek()?.value === '=') {
        next();
        return parseValue();
      }
      return tok.value;
    }

    throw new Error('Estrutura Lua inválida no arquivo .lrtemplate.');
  };

  const parseTable = (): LuaTable | LuaValue[] => {
    next();
    const dict: LuaTable = {};
    const list: LuaValue[] = [];
    let hasKeys = false;

    while (pos < tokens.length) {
      const tok = peek();
      if (!tok) break;

      if (tok.type === 'punct' && tok.value === '}') {
        next();
        break;
      }

      if (tok.type === 'punct' && (tok.value === ',' || tok.value === ';')) {
        next();
        continue;
      }

      if (tok.type === 'punct' && tok.value === '[') {
        next();
        const keyVal = parseValue();
        if (peek()?.type === 'punct' && peek()?.value === ']') next();
        if (peek()?.type === 'punct' && peek()?.value === '=') next();
        dict[String(keyVal)] = parseValue();
        hasKeys = true;
      } else if (
        (tok.type === 'ident' || tok.type === 'string') &&
        tokens[pos + 1]?.type === 'punct' &&
        tokens[pos + 1]?.value === '='
      ) {
        const key = tok.value;
        pos += 2;
        dict[key] = parseValue();
        hasKeys = true;
      } else {
        list.push(parseValue());
      }
    }

    if (!hasKeys) return list;
    if (list.length > 0) {
      for (let idx = 0; idx < list.length; idx++) {
        dict[String(idx + 1)] = list[idx];
      }
    }
    return dict;
  };

  const root: LuaTable = {};
  while (pos < tokens.length) {
    const tok = peek();
    if (!tok) break;

    if (
      tok.type === 'ident' &&
      tokens[pos + 1]?.type === 'punct' &&
      tokens[pos + 1]?.value === '='
    ) {
      const key = tok.value;
      pos += 2;
      root[key] = parseValue();
    } else if (tok.type === 'punct' && tok.value === '{') {
      const table = parseTable();
      if (!Array.isArray(table)) Object.assign(root, table);
    } else {
      pos++;
    }
  }

  return root;
}

function asTable(val: LuaValue | undefined): LuaTable | undefined {
  return val !== undefined && typeof val === 'object' && !Array.isArray(val) ? val : undefined;
}

function extractSettingsTable(root: LuaTable): LuaTable {
  const s = asTable(root.s) ?? root;
  const value = asTable(s.value);
  const settings = asTable(value?.settings) ?? asTable(s.settings) ?? value ?? s;
  return settings;
}

function parseLuaCurve(val: LuaValue | undefined): CurvePoint[] | null {
  if (!Array.isArray(val) || val.length < 4) return null;
  const points: CurvePoint[] = [];
  for (let i = 0; i + 1 < val.length; i += 2) {
    const x = val[i];
    const y = val[i + 1];
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) {
      points.push([clamp(x / 255, 0, 1), clamp(y / 255, 0, 1)]);
    }
  }
  if (points.length < 2) return null;
  points.sort((a, b) => a[0] - b[0]);
  return points;
}

function isNonNeutralLuaValue(val: LuaValue): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return Math.abs(val) > 0.0001;
  if (typeof val === 'string') return val !== '' && val !== 'None' && val !== 'False';
  if (Array.isArray(val)) return val.length > 0;
  return Object.keys(val).length > 0;
}

export function parseLrtemplate(content: string): PresetParseResult {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error('Arquivo .lrtemplate vazio.');
  }

  const tokens = tokenizeLua(trimmed);
  const root = parseLuaTokens(tokens);
  const settings = extractSettingsTable(root);

  if (Object.keys(settings).length === 0) {
    throw new Error('Nenhum bloco de ajustes encontrado no arquivo .lrtemplate.');
  }

  const changes: Partial<EditState> = {};
  const consumedKeys = new Set<string>();

  const readNumber = (key: string): number | undefined => {
    const raw = settings[key];
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      consumedKeys.add(key);
      return raw;
    }
    if (typeof raw === 'string') {
      const parsed = Number.parseFloat(raw);
      if (Number.isFinite(parsed)) {
        consumedKeys.add(key);
        return parsed;
      }
    }
    return undefined;
  };

  const readFirstNumber = (...keys: string[]): number | undefined => {
    let found: number | undefined;
    for (const key of keys) {
      const val = readNumber(key);
      if (found === undefined && val !== undefined) {
        found = val;
      }
    }
    return found;
  };

  const exposure = readFirstNumber('Exposure2012', 'Exposure');
  if (exposure !== undefined) changes.exposure = clamp(exposure, -5, 5);

  const contrast = readFirstNumber('Contrast2012', 'Contrast');
  if (contrast !== undefined) changes.contrast = clamp(contrast, -100, 100);

  const highlights = readNumber('Highlights2012');
  const recovery = readNumber('Recovery');
  if (highlights !== undefined) {
    changes.highlights = clamp(highlights, -100, 100);
  } else if (recovery !== undefined) {
    changes.highlights = clamp(-recovery, -100, 100);
  }

  const shadows = readFirstNumber('Shadows2012', 'FillLight');
  if (shadows !== undefined) changes.shadows = clamp(shadows, -100, 100);

  const whites = readNumber('Whites2012');
  if (whites !== undefined) changes.whites = clamp(whites, -100, 100);

  const blacks = readNumber('Blacks2012');
  const legacyBlacks = readNumber('Blacks');
  if (blacks !== undefined) {
    changes.blacks = clamp(blacks, -100, 100);
  } else if (legacyBlacks !== undefined) {
    changes.blacks = clamp(-legacyBlacks, -100, 100);
  }

  const whiteBalance = settings.WhiteBalance;
  const incTemp = readNumber('IncrementalTemperature');
  if (incTemp !== undefined) {
    changes.temperature = clamp(incTemp, -100, 100);
    consumedKeys.add('Temperature');
  } else if (whiteBalance !== 'As Shot') {
    const kelvin = readNumber('Temperature');
    if (kelvin !== undefined) changes.temperature = kelvinToNormalizedTemp(kelvin);
  } else {
    consumedKeys.add('Temperature');
  }

  const incTint = readNumber('IncrementalTint');
  if (incTint !== undefined) {
    changes.tint = clamp(incTint, -100, 100);
    consumedKeys.add('Tint');
  } else if (whiteBalance !== 'As Shot') {
    const rawTint = readNumber('Tint');
    if (rawTint !== undefined) {
      changes.tint = Math.round(clamp((rawTint / 150) * 100, -100, 100) * 100) / 100;
    }
  } else {
    consumedKeys.add('Tint');
  }

  const vibrance = readNumber('Vibrance');
  if (vibrance !== undefined) changes.vibrance = clamp(vibrance, -100, 100);

  const saturation = readNumber('Saturation');
  if (saturation !== undefined) changes.saturation = clamp(saturation, -100, 100);

  const texture = readNumber('Texture');
  if (texture !== undefined) changes.texture = clamp(texture, -100, 100);

  const clarity = readFirstNumber('Clarity2012', 'Clarity');
  if (clarity !== undefined) changes.clarity = clamp(clarity, -100, 100);

  const dehaze = readNumber('Dehaze');
  if (dehaze !== undefined) changes.dehaze = clamp(dehaze, -100, 100);

  const parametricShadows = readNumber('ParametricShadows');
  if (parametricShadows !== undefined) {
    changes.parametricShadows = clamp(parametricShadows, -100, 100);
  }

  const parametricDarks = readNumber('ParametricDarks');
  if (parametricDarks !== undefined) {
    changes.parametricDarks = clamp(parametricDarks, -100, 100);
  }

  const parametricLights = readNumber('ParametricLights');
  if (parametricLights !== undefined) {
    changes.parametricLights = clamp(parametricLights, -100, 100);
  }

  const parametricHighlights = readNumber('ParametricHighlights');
  if (parametricHighlights !== undefined) {
    changes.parametricHighlights = clamp(parametricHighlights, -100, 100);
  }

  const cgShadowHue = readNumber('ColorGradeShadowHue');
  const stShadowHue = readNumber('SplitToningShadowHue');
  const cgShadowSat = readFirstNumber('ColorGradeShadowSat', 'ColorGradeShadowSaturation');
  const stShadowSat = readFirstNumber('SplitToningShadowSaturation', 'SplitToningShadowSat');

  if (cgShadowSat !== undefined && cgShadowSat > 0) {
    changes.splitShadowSat = clamp(cgShadowSat, 0, 100);
    if (cgShadowHue !== undefined || stShadowHue !== undefined) {
      changes.splitShadowHue = clamp(cgShadowHue ?? stShadowHue ?? 0, 0, 360);
    }
  } else {
    const shadowHue = stShadowHue ?? cgShadowHue;
    const shadowSat = stShadowSat ?? cgShadowSat;
    if (shadowHue !== undefined) changes.splitShadowHue = clamp(shadowHue, 0, 360);
    if (shadowSat !== undefined) changes.splitShadowSat = clamp(shadowSat, 0, 100);
  }

  const cgHighlightHue = readNumber('ColorGradeHighlightHue');
  const stHighlightHue = readNumber('SplitToningHighlightHue');
  const cgHighlightSat = readFirstNumber('ColorGradeHighlightSat', 'ColorGradeHighlightSaturation');
  const stHighlightSat = readFirstNumber(
    'SplitToningHighlightSaturation',
    'SplitToningHighlightSat',
  );

  if (cgHighlightSat !== undefined && cgHighlightSat > 0) {
    changes.splitHighlightSat = clamp(cgHighlightSat, 0, 100);
    if (cgHighlightHue !== undefined || stHighlightHue !== undefined) {
      changes.splitHighlightHue = clamp(cgHighlightHue ?? stHighlightHue ?? 0, 0, 360);
    }
  } else {
    const highlightHue = stHighlightHue ?? cgHighlightHue;
    const highlightSat = stHighlightSat ?? cgHighlightSat;
    if (highlightHue !== undefined) changes.splitHighlightHue = clamp(highlightHue, 0, 360);
    if (highlightSat !== undefined) changes.splitHighlightSat = clamp(highlightSat, 0, 100);
  }

  const splitBalance = readFirstNumber('SplitToningBalance', 'ColorGradeBalance');
  if (splitBalance !== undefined) changes.splitBalance = clamp(splitBalance, -100, 100);

  const midtoneHue = readNumber('ColorGradeMidtoneHue');
  if (midtoneHue !== undefined) changes.colorGradeMidtoneHue = clamp(midtoneHue, 0, 360);

  const midtoneSat = readFirstNumber('ColorGradeMidtoneSat', 'ColorGradeMidtoneSaturation');
  if (midtoneSat !== undefined) changes.colorGradeMidtoneSat = clamp(midtoneSat, 0, 100);

  const sharpening = readNumber('Sharpness');
  if (sharpening !== undefined) changes.sharpening = clamp(sharpening, 0, 150);

  const noiseReduction = readNumber('LuminanceSmoothing');
  if (noiseReduction !== undefined) changes.noiseReduction = clamp(noiseReduction, 0, 100);

  const vignette = readFirstNumber('PostCropVignetteAmount', 'VignetteAmount');
  if (vignette !== undefined) changes.vignette = clamp(vignette, -100, 100);

  const grain = readNumber('GrainAmount');
  if (grain !== undefined) changes.grain = clamp(grain, 0, 100);

  const hslHue = [0, 0, 0, 0, 0, 0, 0, 0];
  const hslSaturation = [0, 0, 0, 0, 0, 0, 0, 0];
  const hslLuminance = [0, 0, 0, 0, 0, 0, 0, 0];
  let hasHslHue = false;
  let hasHslSat = false;
  let hasHslLum = false;

  for (let i = 0; i < HSL_BANDS.length; i++) {
    const band = HSL_BANDS[i];
    const hVal = readNumber(`HueAdjustment${band}`);
    if (hVal !== undefined) {
      hslHue[i] = clamp(hVal, -100, 100);
      hasHslHue = true;
    }
    const sVal = readNumber(`SaturationAdjustment${band}`);
    if (sVal !== undefined) {
      hslSaturation[i] = clamp(sVal, -100, 100);
      hasHslSat = true;
    }
    const lVal = readNumber(`LuminanceAdjustment${band}`);
    if (lVal !== undefined) {
      hslLuminance[i] = clamp(lVal, -100, 100);
      hasHslLum = true;
    }
  }

  if (hasHslHue) changes.hslHue = hslHue;
  if (hasHslSat) changes.hslSaturation = hslSaturation;
  if (hasHslLum) changes.hslLuminance = hslLuminance;

  const readCurve = (primaryKey: string, fallbackKey?: string): CurvePoint[] | null => {
    const primary = parseLuaCurve(settings[primaryKey]);
    if (primary) {
      consumedKeys.add(primaryKey);
      if (fallbackKey) consumedKeys.add(fallbackKey);
      return primary;
    }
    if (fallbackKey) {
      const fallback = parseLuaCurve(settings[fallbackKey]);
      if (fallback) {
        consumedKeys.add(fallbackKey);
        return fallback;
      }
    }
    return null;
  };

  const rgbCurve = readCurve('ToneCurvePV2012', 'ToneCurve');
  if (rgbCurve) changes.rgbCurve = rgbCurve;

  const redCurve = readCurve('ToneCurvePV2012Red', 'ToneCurveRed');
  if (redCurve) changes.redCurve = redCurve;

  const greenCurve = readCurve('ToneCurvePV2012Green', 'ToneCurveGreen');
  if (greenCurve) changes.greenCurve = greenCurve;

  const blueCurve = readCurve('ToneCurvePV2012Blue', 'ToneCurveBlue');
  if (blueCurve) changes.blueCurve = blueCurve;

  const warningSet = new Set<string>();

  for (const [key, value] of Object.entries(settings)) {
    if (IGNORED_META_KEYS.has(key) || consumedKeys.has(key) || key.startsWith('ToneCurve')) {
      continue;
    }
    if (!isNonNeutralLuaValue(value)) continue;
    for (const group of WARNING_GROUPS) {
      if (group.pattern.test(key)) {
        warningSet.add(group.label);
        break;
      }
    }
  }

  if (settings.ConvertToGrayscale === true || settings.ConvertToGrayscale === 'True') {
    changes.saturation = -100;
    warningSet.add('Conversão P&B simplificada para saturação -100');
  }

  return {
    changes,
    warnings: Array.from(warningSet),
  };
}

export const lrtemplateAdapter: PresetAdapter<string> = {
  extensions: ['.lrtemplate'],
  binary: false,
  canParse(fileName: string): boolean {
    return fileName.toLowerCase().endsWith('.lrtemplate');
  },
  parse(input: string): PresetParseResult {
    return parseLrtemplate(input);
  },
};
