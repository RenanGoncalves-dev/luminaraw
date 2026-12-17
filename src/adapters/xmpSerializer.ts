import { CurvePoint, DEFAULT_CURVE, EditState } from '../types/editor';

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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatSignedInt(value: number, min = -100, max = 100): string {
  const rounded = Math.round(clamp(value, min, max));
  if (rounded === 0) return '0';
  return rounded > 0 ? `+${rounded}` : `${rounded}`;
}

function formatUnsignedInt(value: number, min: number, max: number): string {
  return `${Math.round(clamp(value, min, max))}`;
}

function formatSignedFloat(value: number, min: number, max: number, decimals = 2): string {
  const clamped = clamp(value, min, max);
  if (Math.abs(clamped) < 1e-4) return (0).toFixed(decimals);
  const fixed = clamped.toFixed(decimals);
  return clamped > 0 ? `+${fixed}` : fixed;
}

function normalizeCurveTo255(points: CurvePoint[]): Array<[number, number]> {
  const source = points.length >= 2 ? points : DEFAULT_CURVE;
  const scaled = source
    .map(([x, y]): [number, number] => [
      Math.round(clamp(x, 0, 1) * 255),
      Math.round(clamp(y, 0, 1) * 255),
    ])
    .sort((a, b) => a[0] - b[0]);

  const deduped: Array<[number, number]> = [];
  for (const pt of scaled) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev[0] === pt[0]) {
      prev[1] = pt[1];
    } else {
      deduped.push(pt);
    }
  }

  if (deduped.length < 2) {
    return [
      [0, 0],
      [255, 255],
    ];
  }

  return deduped;
}

function renderCurveElement(tagName: string, points: CurvePoint[]): string {
  const items = normalizeCurveTo255(points)
    .map(([x, y]) => `     <rdf:li>${x}, ${y}</rdf:li>`)
    .join('\n');

  return [
    `   <crs:${tagName}>`,
    '    <rdf:Seq>',
    items,
    '    </rdf:Seq>',
    `   </crs:${tagName}>`,
  ].join('\n');
}

function generateDeterministicUuid(seed: string): string {
  let h1 = 0xdeadbeef ^ seed.length;
  let h2 = 0x41c6ce57 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  const hex3 = ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0');
  const hex4 = ((~h1) >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}${hex3}${hex4}`.toUpperCase();
}

export function serializeToXmp(presetName: string, state: EditState): string {
  const cleanName = presetName.trim() || 'PhotoFlow Preset';
  const escapedName = escapeXml(cleanName);
  const uuid = generateDeterministicUuid(`${cleanName}:${Date.now()}`);

  const hasCustomWb = Math.abs(state.temperature) > 1e-4 || Math.abs(state.tint) > 1e-4;
  const whiteBalanceMode = hasCustomWb ? 'Custom' : 'As Shot';

  const attributes: Array<[string, string]> = [
    ['crs:PresetType', 'Normal'],
    ['crs:Cluster', ''],
    ['crs:UUID', uuid],
    ['crs:SupportsAmount', 'False'],
    ['crs:SupportsColor', 'True'],
    ['crs:SupportsMonochrome', 'True'],
    ['crs:SupportsHighDynamicRange', 'True'],
    ['crs:SupportsNormalDynamicRange', 'True'],
    ['crs:SupportsSceneReferred', 'True'],
    ['crs:SupportsOutputReferred', 'True'],
    ['crs:CameraModelRestriction', ''],
    ['crs:Copyright', ''],
    ['crs:ContactInfo', ''],
    ['crs:Version', '16.0'],
    ['crs:ProcessVersion', '11.0'],
    ['crs:WhiteBalance', whiteBalanceMode],
    ['crs:IncrementalTemperature', formatSignedInt(state.temperature)],
    ['crs:IncrementalTint', formatSignedInt(state.tint)],
    ['crs:Exposure2012', formatSignedFloat(state.exposure, -5, 5, 2)],
    ['crs:Contrast2012', formatSignedInt(state.contrast)],
    ['crs:Highlights2012', formatSignedInt(state.highlights)],
    ['crs:Shadows2012', formatSignedInt(state.shadows)],
    ['crs:Whites2012', formatSignedInt(state.whites)],
    ['crs:Blacks2012', formatSignedInt(state.blacks)],
    ['crs:Texture', formatSignedInt(state.texture)],
    ['crs:Clarity2012', formatSignedInt(state.clarity)],
    ['crs:Dehaze', formatSignedInt(state.dehaze)],
    ['crs:Vibrance', formatSignedInt(state.vibrance)],
    ['crs:Saturation', formatSignedInt(state.saturation)],
    ['crs:ParametricShadows', formatSignedInt(state.parametricShadows)],
    ['crs:ParametricDarks', formatSignedInt(state.parametricDarks)],
    ['crs:ParametricLights', formatSignedInt(state.parametricLights)],
    ['crs:ParametricHighlights', formatSignedInt(state.parametricHighlights)],
    ['crs:ParametricShadowSplit', '25'],
    ['crs:ParametricMidtoneSplit', '50'],
    ['crs:ParametricHighlightSplit', '75'],
    ['crs:Sharpness', formatUnsignedInt(state.sharpening, 0, 150)],
    ['crs:SharpenRadius', '+1.0'],
    ['crs:SharpenDetail', '25'],
    ['crs:SharpenEdgeMasking', '0'],
    ['crs:LuminanceSmoothing', formatUnsignedInt(state.noiseReduction, 0, 100)],
    ['crs:LuminanceNoiseReductionDetail', '50'],
    ['crs:LuminanceNoiseReductionContrast', '0'],
    ['crs:ColorNoiseReduction', '25'],
    ['crs:ColorNoiseReductionDetail', '50'],
    ['crs:ColorNoiseReductionSmoothness', '50'],
  ];

  for (let i = 0; i < HSL_BANDS.length; i++) {
    const band = HSL_BANDS[i];
    attributes.push([`crs:HueAdjustment${band}`, formatSignedInt(state.hslHue[i] ?? 0)]);
  }
  for (let i = 0; i < HSL_BANDS.length; i++) {
    const band = HSL_BANDS[i];
    attributes.push([
      `crs:SaturationAdjustment${band}`,
      formatSignedInt(state.hslSaturation[i] ?? 0),
    ]);
  }
  for (let i = 0; i < HSL_BANDS.length; i++) {
    const band = HSL_BANDS[i];
    attributes.push([
      `crs:LuminanceAdjustment${band}`,
      formatSignedInt(state.hslLuminance[i] ?? 0),
    ]);
  }

  const shadowHue = formatUnsignedInt(state.splitShadowHue, 0, 360);
  const shadowSat = formatUnsignedInt(state.splitShadowSat, 0, 100);
  const highlightHue = formatUnsignedInt(state.splitHighlightHue, 0, 360);
  const highlightSat = formatUnsignedInt(state.splitHighlightSat, 0, 100);
  const midtoneHue = formatUnsignedInt(state.colorGradeMidtoneHue, 0, 360);
  const midtoneSat = formatUnsignedInt(state.colorGradeMidtoneSat, 0, 100);
  const balance = formatSignedInt(state.splitBalance);

  attributes.push(
    ['crs:SplitToningShadowHue', shadowHue],
    ['crs:SplitToningShadowSaturation', shadowSat],
    ['crs:SplitToningHighlightHue', highlightHue],
    ['crs:SplitToningHighlightSaturation', highlightSat],
    ['crs:SplitToningBalance', balance],
    ['crs:ColorGradeShadowHue', shadowHue],
    ['crs:ColorGradeShadowSat', shadowSat],
    ['crs:ColorGradeShadowLum', '0'],
    ['crs:ColorGradeMidtoneHue', midtoneHue],
    ['crs:ColorGradeMidtoneSat', midtoneSat],
    ['crs:ColorGradeMidtoneLum', '0'],
    ['crs:ColorGradeHighlightHue', highlightHue],
    ['crs:ColorGradeHighlightSat', highlightSat],
    ['crs:ColorGradeHighlightLum', '0'],
    ['crs:ColorGradeBlending', '50'],
    ['crs:ColorGradeGlobalHue', '0'],
    ['crs:ColorGradeGlobalSat', '0'],
    ['crs:ColorGradeGlobalLum', '0'],
    ['crs:PostCropVignetteAmount', formatSignedInt(state.vignette)],
    ['crs:PostCropVignetteMidpoint', '50'],
    ['crs:PostCropVignetteFeather', '50'],
    ['crs:PostCropVignetteRoundness', '0'],
    ['crs:PostCropVignetteStyle', '1'],
    ['crs:PostCropVignetteHighlightContrast', '0'],
    ['crs:GrainAmount', formatUnsignedInt(state.grain, 0, 100)],
    ['crs:GrainSize', '25'],
    ['crs:GrainFrequency', '50'],
    ['crs:PhotoFlowBlur', formatUnsignedInt(state.blur, 0, 100)],
    ['crs:PhotoFlowRadialBlur', formatUnsignedInt(state.radialBlur, 0, 100)],
    ['crs:PhotoFlowChromaticAberration', formatUnsignedInt(state.chromaticAberration, 0, 100)],
    ['crs:PhotoFlowBloom', formatUnsignedInt(state.bloom, 0, 100)],
    ['crs:PhotoFlowPortraitBlur', formatUnsignedInt(state.portraitBlur, 0, 100)],
    ['crs:PhotoFlowFocusX', formatSignedFloat(state.focusX, 0, 1, 4).replace(/^\+/, '')],
    ['crs:PhotoFlowFocusY', formatSignedFloat(state.focusY, 0, 1, 4).replace(/^\+/, '')],
    ['crs:PhotoFlowFocusRadius', formatSignedFloat(state.focusRadius, 0.05, 0.85, 3).replace(/^\+/, '')],
    ['crs:PhotoFlowFocusMode', state.focusMode],
    ['crs:PhotoFlowBokehType', state.bokehType],
    ['crs:PhotoFlowBlurIntensity', formatUnsignedInt(state.blurIntensity, 0, 100)],
    ['crs:PhotoFlowFocusAngle', formatSignedInt(state.focusAngle, -90, 90)],
    ['crs:PhotoFlowFocusTransition', formatUnsignedInt(state.focusTransition, 5, 100)],
    ['crs:PhotoFlowEdgeMarginTolerance', formatUnsignedInt(state.edgeMarginTolerance, 0, 100)],
    ['crs:PhotoFlowInvertFocusMask', state.invertFocusMask ? 'True' : 'False'],
    ['crs:PhotoFlowTiltShiftLinear', formatUnsignedInt(state.tiltShiftLinear, 0, 100)],
    ['crs:PhotoFlowCameraBlur', formatUnsignedInt(state.cameraBlur, 0, 100)],
    ['crs:PhotoFlowZoomBlur', formatUnsignedInt(state.zoomBlur, 0, 100)],
    ['crs:PhotoFlowCameraShake', formatUnsignedInt(state.cameraShake, 0, 100)],
    ['crs:PhotoFlowSpinBlur', formatUnsignedInt(state.spinBlur, 0, 100)],
    ['crs:PhotoFlowMotionBlur', formatUnsignedInt(state.motionBlur, 0, 100)],
    ['crs:PhotoFlowMotionAngle', formatUnsignedInt(state.motionAngle, 0, 360)],
    ['crs:PhotoFlowPrismGlow', formatUnsignedInt(state.prismGlow, 0, 100)],
    ['crs:ToneCurveName2012', 'Custom'],
    ['crs:HasSettings', 'True'],
  );

  const serializedAttrs = attributes.map(([k, v]) => `   ${k}="${v}"`).join('\n');

  const curveBlocks = [
    renderCurveElement('ToneCurvePV2012', state.rgbCurve),
    renderCurveElement('ToneCurvePV2012Red', state.redCurve),
    renderCurveElement('ToneCurvePV2012Green', state.greenCurve),
    renderCurveElement('ToneCurvePV2012Blue', state.blueCurve),
  ].join('\n');

  return [
    '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0-c000 1.000000, 0000/00/00-00:00:00        ">',
    ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '  <rdf:Description rdf:about=""',
    '   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"',
    serializedAttrs + '>',
    '   <crs:Name>',
    '    <rdf:Alt>',
    `     <rdf:li xml:lang="x-default">${escapedName}</rdf:li>`,
    '    </rdf:Alt>',
    '   </crs:Name>',
    '   <crs:Group>',
    '    <rdf:Alt>',
    '     <rdf:li xml:lang="x-default">PhotoFlow</rdf:li>',
    '    </rdf:Alt>',
    '   </crs:Group>',
    curveBlocks,
    '  </rdf:Description>',
    ' </rdf:RDF>',
    '</x:xmpmeta>',
    '',
  ].join('\n');
}
