import { CurvePoint, EditState, PresetAdapter, PresetParseResult } from '../types/editor';

const CRS_NS = 'http://ns.adobe.com/camera-raw-settings/1.0/';

const IGNORED_META_KEYS = new Set([
  'Version',
  'ProcessVersion',
  'CameraProfile',
  'CameraProfileDigest',
  'HasSettings',
  'HasCrop',
  'AlreadyApplied',
  'PresetType',
  'Cluster',
  'UUID',
  'SupportsAmount',
  'SupportsAmount2',
  'SupportsColor',
  'SupportsMonochrome',
  'SupportsHighDynamicRange',
  'SupportsNormalDynamicRange',
  'SupportsSceneReferred',
  'SupportsOutputReferred',
  'RequiresRGBTables',
  'CameraModelRestriction',
  'Copyright',
  'ContactInfo',
  'WhiteBalance',
  'ToneCurveName',
  'ToneCurveName2012',
  'ConvertToGrayscale',
  'Look',
  'Name',
  'ShortName',
  'SortName',
  'Group',
  'Description',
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
  'EnableColorAdjustments',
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

function isCrsNode(node: Element | Attr): boolean {
  return node.namespaceURI === CRS_NS || node.prefix === 'crs' || node.nodeName.startsWith('crs:');
}

function getLocalKey(node: Element | Attr): string {
  if (node.localName) return node.localName;
  const idx = node.nodeName.indexOf(':');
  return idx >= 0 ? node.nodeName.slice(idx + 1) : node.nodeName;
}

function parseCurveSequence(element: Element): CurvePoint[] | null {
  const items = Array.from(element.getElementsByTagNameNS('*', 'li'));
  const fallbackItems = items.length > 0 ? items : Array.from(element.getElementsByTagName('rdf:li'));
  if (fallbackItems.length < 2) return null;

  const points: CurvePoint[] = [];
  for (const li of fallbackItems) {
    const parts = (li.textContent ?? '').split(',');
    if (parts.length !== 2) continue;
    const x = Number.parseFloat(parts[0].trim());
    const y = Number.parseFloat(parts[1].trim());
    if (Number.isFinite(x) && Number.isFinite(y)) {
      points.push([clamp(x / 255, 0, 1), clamp(y / 255, 0, 1)]);
    }
  }

  if (points.length < 2) return null;
  points.sort((a, b) => a[0] - b[0]);
  return points;
}

function isNonNeutralValue(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'False' || trimmed === 'false' || trimmed === 'None') return false;
  const num = Number.parseFloat(trimmed);
  if (Number.isFinite(num)) return Math.abs(num) > 0.0001;
  return true;
}

export function parseXmp(xmlContent: string): PresetParseResult {
  const cleaned = xmlContent.replace(/^\uFEFF/, '').trim();
  const parser = new DOMParser();
  const doc = parser.parseFromString(cleaned, 'application/xml');

  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Arquivo XMP inválido ou corrompido.');
  }

  const scalarParams = new Map<string, string>();
  const curves = new Map<string, CurvePoint[]>();
  const complexKeys = new Set<string>();

  const allElements = Array.from(doc.getElementsByTagName('*'));
  for (const el of allElements) {
    for (const attr of Array.from(el.attributes)) {
      if (isCrsNode(attr)) {
        scalarParams.set(getLocalKey(attr), attr.value);
      }
    }

    if (isCrsNode(el)) {
      const key = getLocalKey(el);
      if (key.startsWith('ToneCurve')) {
        const parsedCurve = parseCurveSequence(el);
        if (parsedCurve) curves.set(key, parsedCurve);
      } else if (el.children.length > 0) {
        complexKeys.add(key);
      } else if (el.textContent !== null) {
        scalarParams.set(key, el.textContent.trim());
      }
    }
  }

  const changes: Partial<EditState> = {};
  const consumedKeys = new Set<string>();

  const readNumber = (key: string): number | undefined => {
    const raw = scalarParams.get(key);
    if (raw === undefined) return undefined;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return undefined;
    consumedKeys.add(key);
    return parsed;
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
  const legacyRecovery = readNumber('Recovery');
  if (highlights !== undefined) {
    changes.highlights = clamp(highlights, -100, 100);
  } else if (legacyRecovery !== undefined) {
    changes.highlights = clamp(-legacyRecovery, -100, 100);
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

  const whiteBalance = scalarParams.get('WhiteBalance');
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

  const blur = readFirstNumber('PhotoFlowBlur', 'LuminaBlur');
  if (blur !== undefined) changes.blur = clamp(blur, 0, 100);

  const radialBlur = readFirstNumber('PhotoFlowRadialBlur', 'LuminaRadialBlur');
  if (radialBlur !== undefined) changes.radialBlur = clamp(radialBlur, 0, 100);

  const chromaticAberration = readFirstNumber(
    'PhotoFlowChromaticAberration',
    'LuminaChromaticAberration',
  );
  if (chromaticAberration !== undefined) {
    changes.chromaticAberration = clamp(chromaticAberration, 0, 100);
  }

  const bloom = readFirstNumber('PhotoFlowBloom', 'LuminaBloom');
  if (bloom !== undefined) changes.bloom = clamp(bloom, 0, 100);

  const portraitBlur = readFirstNumber('PhotoFlowPortraitBlur', 'LuminaPortraitBlur');
  if (portraitBlur !== undefined) changes.portraitBlur = clamp(portraitBlur, 0, 100);

  const focusX = readFirstNumber('PhotoFlowFocusX', 'LuminaFocusX');
  if (focusX !== undefined) changes.focusX = clamp(focusX, 0, 1);

  const focusY = readFirstNumber('PhotoFlowFocusY', 'LuminaFocusY');
  if (focusY !== undefined) changes.focusY = clamp(focusY, 0, 1);

  const focusRadius = readFirstNumber('PhotoFlowFocusRadius', 'LuminaFocusRadius');
  if (focusRadius !== undefined) changes.focusRadius = clamp(focusRadius, 0.05, 0.85);

  const rawFocusMode =
    scalarParams.get('PhotoFlowFocusMode') ?? scalarParams.get('LuminaFocusMode');
  if (rawFocusMode === 'radial' || rawFocusMode === 'linear' || rawFocusMode === 'brush') {
    changes.focusMode = rawFocusMode;
    consumedKeys.add('PhotoFlowFocusMode');
    consumedKeys.add('LuminaFocusMode');
  }

  const rawBokehType =
    scalarParams.get('PhotoFlowBokehType') ?? scalarParams.get('LuminaBokehType');
  if (rawBokehType === 'gaussian' || rawBokehType === 'lens14' || rawBokehType === 'anamorphic') {
    changes.bokehType = rawBokehType;
    consumedKeys.add('PhotoFlowBokehType');
    consumedKeys.add('LuminaBokehType');
  }

  const blurIntensity = readFirstNumber('PhotoFlowBlurIntensity', 'LuminaBlurIntensity');
  if (blurIntensity !== undefined) changes.blurIntensity = clamp(blurIntensity, 0, 100);

  const focusAngle = readFirstNumber('PhotoFlowFocusAngle', 'LuminaFocusAngle');
  if (focusAngle !== undefined) changes.focusAngle = clamp(focusAngle, -90, 90);

  const focusTransition = readFirstNumber('PhotoFlowFocusTransition', 'LuminaFocusTransition');
  if (focusTransition !== undefined) changes.focusTransition = clamp(focusTransition, 5, 100);

  const edgeMarginTolerance = readFirstNumber(
    'PhotoFlowEdgeMarginTolerance',
    'LuminaEdgeMarginTolerance',
  );
  if (edgeMarginTolerance !== undefined) {
    changes.edgeMarginTolerance = clamp(edgeMarginTolerance, 0, 100);
  }

  const rawInvert =
    scalarParams.get('PhotoFlowInvertFocusMask') ?? scalarParams.get('LuminaInvertFocusMask');
  if (rawInvert === 'True' || rawInvert === 'False') {
    changes.invertFocusMask = rawInvert === 'True';
    consumedKeys.add('PhotoFlowInvertFocusMask');
    consumedKeys.add('LuminaInvertFocusMask');
  }

  const tiltShiftLinear = readFirstNumber('PhotoFlowTiltShiftLinear', 'LuminaTiltShiftLinear');
  if (tiltShiftLinear !== undefined) changes.tiltShiftLinear = clamp(tiltShiftLinear, 0, 100);

  const cameraBlur = readFirstNumber('PhotoFlowCameraBlur', 'LuminaCameraBlur');
  if (cameraBlur !== undefined) changes.cameraBlur = clamp(cameraBlur, 0, 100);

  const zoomBlur = readFirstNumber('PhotoFlowZoomBlur', 'LuminaZoomBlur');
  if (zoomBlur !== undefined) changes.zoomBlur = clamp(zoomBlur, 0, 100);

  const cameraShake = readFirstNumber('PhotoFlowCameraShake', 'LuminaCameraShake');
  if (cameraShake !== undefined) changes.cameraShake = clamp(cameraShake, 0, 100);

  const spinBlur = readFirstNumber('PhotoFlowSpinBlur', 'LuminaSpinBlur');
  if (spinBlur !== undefined) changes.spinBlur = clamp(spinBlur, 0, 100);

  const motionBlur = readFirstNumber('PhotoFlowMotionBlur', 'LuminaMotionBlur');
  if (motionBlur !== undefined) changes.motionBlur = clamp(motionBlur, 0, 100);

  const motionAngle = readFirstNumber('PhotoFlowMotionAngle', 'LuminaMotionAngle');
  if (motionAngle !== undefined) changes.motionAngle = clamp(motionAngle, 0, 360);

  const prismGlow = readFirstNumber('PhotoFlowPrismGlow', 'LuminaPrismGlow');
  if (prismGlow !== undefined) changes.prismGlow = clamp(prismGlow, 0, 100);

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

  const masterCurve = curves.get('ToneCurvePV2012') ?? curves.get('ToneCurve');
  if (masterCurve) changes.rgbCurve = masterCurve;

  const redCurve = curves.get('ToneCurvePV2012Red') ?? curves.get('ToneCurveRed');
  if (redCurve) changes.redCurve = redCurve;

  const greenCurve = curves.get('ToneCurvePV2012Green') ?? curves.get('ToneCurveGreen');
  if (greenCurve) changes.greenCurve = greenCurve;

  const blueCurve = curves.get('ToneCurvePV2012Blue') ?? curves.get('ToneCurveBlue');
  if (blueCurve) changes.blueCurve = blueCurve;

  const warningSet = new Set<string>();

  const registerIgnoredKey = (key: string) => {
    if (IGNORED_META_KEYS.has(key) || consumedKeys.has(key)) return;
    for (const group of WARNING_GROUPS) {
      if (group.pattern.test(key)) {
        warningSet.add(group.label);
        return;
      }
    }
  };

  for (const [key, value] of scalarParams.entries()) {
    if (isNonNeutralValue(value)) registerIgnoredKey(key);
  }

  for (const key of complexKeys) {
    registerIgnoredKey(key);
  }

  if (scalarParams.get('ConvertToGrayscale') === 'True') {
    changes.saturation = -100;
    warningSet.add('Conversão P&B simplificada para saturação -100');
  }

  return {
    changes,
    warnings: Array.from(warningSet),
  };
}

export const xmpAdapter: PresetAdapter<string> = {
  extensions: ['.xmp'],
  binary: false,
  canParse(fileName: string): boolean {
    return fileName.toLowerCase().endsWith('.xmp');
  },
  parse(input: string): PresetParseResult {
    return parseXmp(input);
  },
};
