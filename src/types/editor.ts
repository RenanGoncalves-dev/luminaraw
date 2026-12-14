export type CurvePoint = [number, number];

export type FocusMode = 'radial' | 'linear' | 'brush';
export type BokehType = 'gaussian' | 'lens14' | 'anamorphic';

export interface Lut3DData {
  name?: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  data: Float32Array;
}

export interface EditState {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
  vibrance: number;
  saturation: number;
  texture: number;
  clarity: number;
  dehaze: number;
  parametricShadows: number;
  parametricDarks: number;
  parametricLights: number;
  parametricHighlights: number;
  splitShadowHue: number;
  splitShadowSat: number;
  splitHighlightHue: number;
  splitHighlightSat: number;
  splitBalance: number;
  colorGradeMidtoneHue: number;
  colorGradeMidtoneSat: number;
  sharpening: number;
  noiseReduction: number;
  vignette: number;
  grain: number;
  blur: number;
  radialBlur: number;
  chromaticAberration: number;
  bloom: number;
  portraitBlur: number;
  focusMode: FocusMode;
  bokehType: BokehType;
  blurIntensity: number;
  focusX: number;
  focusY: number;
  focusRadius: number;
  focusAngle: number;
  focusTransition: number;
  edgeMarginTolerance: number;
  invertFocusMask: boolean;
  tiltShiftLinear: number;
  cameraBlur: number;
  zoomBlur: number;
  cameraShake: number;
  spinBlur: number;
  motionBlur: number;
  motionAngle: number;
  prismGlow: number;
  hslHue: number[];
  hslSaturation: number[];
  hslLuminance: number[];
  rgbCurve: CurvePoint[];
  redCurve: CurvePoint[];
  greenCurve: CurvePoint[];
  blueCurve: CurvePoint[];
  lut3d: Lut3DData | null;
}

export type NumericEditKey =
  | 'exposure'
  | 'contrast'
  | 'highlights'
  | 'shadows'
  | 'whites'
  | 'blacks'
  | 'temperature'
  | 'tint'
  | 'vibrance'
  | 'saturation'
  | 'texture'
  | 'clarity'
  | 'dehaze'
  | 'parametricShadows'
  | 'parametricDarks'
  | 'parametricLights'
  | 'parametricHighlights'
  | 'splitShadowHue'
  | 'splitShadowSat'
  | 'splitHighlightHue'
  | 'splitHighlightSat'
  | 'splitBalance'
  | 'colorGradeMidtoneHue'
  | 'colorGradeMidtoneSat'
  | 'sharpening'
  | 'noiseReduction'
  | 'vignette'
  | 'grain'
  | 'blur'
  | 'radialBlur'
  | 'chromaticAberration'
  | 'bloom'
  | 'portraitBlur'
  | 'blurIntensity'
  | 'focusX'
  | 'focusY'
  | 'focusRadius'
  | 'focusAngle'
  | 'focusTransition'
  | 'edgeMarginTolerance'
  | 'tiltShiftLinear'
  | 'cameraBlur'
  | 'zoomBlur'
  | 'cameraShake'
  | 'spinBlur'
  | 'motionBlur'
  | 'motionAngle'
  | 'prismGlow';

export interface PresetParseResult {
  changes: Partial<EditState>;
  warnings: string[];
}

export interface PresetAdapter<TInput = string | ArrayBuffer> {
  readonly extensions: readonly string[];
  readonly binary?: boolean;
  canParse(fileName: string): boolean;
  parse(input: TInput, fileName?: string): PresetParseResult;
}

export const DEFAULT_CURVE: CurvePoint[] = [
  [0, 0],
  [1, 1],
];

export function createDefaultEditState(): EditState {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    temperature: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    texture: 0,
    clarity: 0,
    dehaze: 0,
    parametricShadows: 0,
    parametricDarks: 0,
    parametricLights: 0,
    parametricHighlights: 0,
    splitShadowHue: 0,
    splitShadowSat: 0,
    splitHighlightHue: 0,
    splitHighlightSat: 0,
    splitBalance: 0,
    colorGradeMidtoneHue: 0,
    colorGradeMidtoneSat: 0,
    sharpening: 0,
    noiseReduction: 0,
    vignette: 0,
    grain: 0,
    blur: 0,
    radialBlur: 0,
    chromaticAberration: 0,
    bloom: 0,
    portraitBlur: 0,
    focusMode: 'radial',
    bokehType: 'lens14',
    blurIntensity: 0,
    focusX: 0.5,
    focusY: 0.5,
    focusRadius: 0.3,
    focusAngle: 0,
    focusTransition: 35,
    edgeMarginTolerance: 50,
    invertFocusMask: false,
    tiltShiftLinear: 0,
    cameraBlur: 0,
    zoomBlur: 0,
    cameraShake: 0,
    spinBlur: 0,
    motionBlur: 0,
    motionAngle: 0,
    prismGlow: 0,
    hslHue: [0, 0, 0, 0, 0, 0, 0, 0],
    hslSaturation: [0, 0, 0, 0, 0, 0, 0, 0],
    hslLuminance: [0, 0, 0, 0, 0, 0, 0, 0],
    rgbCurve: DEFAULT_CURVE.map(([x, y]) => [x, y]),
    redCurve: DEFAULT_CURVE.map(([x, y]) => [x, y]),
    greenCurve: DEFAULT_CURVE.map(([x, y]) => [x, y]),
    blueCurve: DEFAULT_CURVE.map(([x, y]) => [x, y]),
    lut3d: null,
  };
}
