import { interpolateCurveToLut } from '../adapters/acvParser';
import {
  CurvePoint,
  EditState,
  Lut3DData,
  createDefaultEditState,
} from '../types/editor';

export interface RenderOptions {
  showOriginal?: boolean;
  lutIntensity?: number;
  splitEnabled?: boolean;
  splitX?: number;
  showSplitLine?: boolean;
  showFocusMaskOverlay?: boolean;
}

export interface ExportImageOptions {
  splitEnabled?: boolean;
  splitX?: number;
  drawSplitLabels?: boolean;
}

const VERTEX_SHADER_SOURCE = `#version 300 es
in vec2 a_position;
in vec2 a_uv;
out vec2 v_uv;

void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_imageTex;
uniform sampler2D u_curveTex;
uniform sampler3D u_lutTex;
uniform sampler2D u_focusMaskTex;

uniform vec2 u_resolution;
uniform vec2 u_texelSize;
uniform bool u_showOriginal;
uniform bool u_splitEnabled;
uniform float u_splitX;
uniform bool u_showSplitLine;

uniform float u_temperature;
uniform float u_tint;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_texture;
uniform float u_clarity;
uniform float u_dehaze;

uniform float u_parametricShadows;
uniform float u_parametricDarks;
uniform float u_parametricLights;
uniform float u_parametricHighlights;

uniform bool u_hasHsl;
uniform float u_hslHue[8];
uniform float u_hslSat[8];
uniform float u_hslLum[8];

uniform float u_splitShadowHue;
uniform float u_splitShadowSat;
uniform float u_splitHighlightHue;
uniform float u_splitHighlightSat;
uniform float u_splitBalance;
uniform float u_colorGradeMidtoneHue;
uniform float u_colorGradeMidtoneSat;

uniform float u_sharpening;
uniform float u_noiseReduction;
uniform float u_vignette;
uniform float u_grain;
uniform float u_blur;
uniform float u_radialBlur;
uniform float u_chromaticAberration;
uniform float u_bloom;
uniform float u_portraitBlur;
uniform int u_focusMode;
uniform int u_bokehType;
uniform float u_blurIntensity;
uniform vec2 u_focusPos;
uniform float u_focusRadius;
uniform float u_focusAngle;
uniform float u_focusTransition;
uniform float u_edgeMarginTolerance;
uniform bool u_invertFocusMask;
uniform bool u_showFocusMaskOverlay;
uniform float u_tiltShiftLinear;
uniform float u_cameraBlur;
uniform float u_zoomBlur;
uniform float u_cameraShake;
uniform float u_spinBlur;
uniform float u_motionBlur;
uniform float u_motionAngle;
uniform float u_prismGlow;

uniform bool u_hasCurves;
uniform bool u_hasLut;
uniform float u_lutSize;
uniform float u_lutIntensity;
uniform vec3 u_lutDomainMin;
uniform vec3 u_lutDomainMax;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const float PI = 3.14159265359;
const float GOLDEN_ANGLE = 2.39996323;
const float HSL_CENTERS[9] = float[9](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 275.0, 315.0, 360.0);

vec3 srgbToLinear(vec3 c) {
  vec3 safe = max(c, vec3(0.0));
  vec3 lo = safe / 12.92;
  vec3 hi = pow((safe + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), safe));
}

vec3 linearToSrgb(vec3 c) {
  vec3 safe = max(c, vec3(0.0));
  vec3 lo = safe * 12.92;
  vec3 hi = 1.055 * pow(safe, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), safe));
}

float schlickBias(float x, float b) {
  return x / ((1.0 / b - 2.0) * (1.0 - x) + 1.0);
}

float schlickGain(float x, float g) {
  return x < 0.5
    ? 0.5 * schlickBias(2.0 * x, g)
    : 1.0 - 0.5 * schlickBias(2.0 - 2.0 * x, g);
}

float applyContrastChannel(float v, float contrast, float g) {
  float x = max(v, 0.0);
  float curved = x <= 1.0 ? schlickGain(x, g) : x;
  if (contrast < 0.0) {
    curved = mix(curved, 0.5, -contrast * 0.22);
  }
  return max(curved, 0.0);
}

float applyParametricChannel(float x) {
  float wS = (1.0 - smoothstep(0.0, 0.50, x)) * sin(clamp(x / 0.50, 0.0, 1.0) * PI);
  float wD = sin(smoothstep(0.0, 0.75, x) * PI) * (1.0 - smoothstep(0.45, 0.80, x));
  float wL = sin(smoothstep(0.25, 1.0, x) * PI) * smoothstep(0.20, 0.55, x);
  float wH = smoothstep(0.50, 1.0, x) * sin(clamp((x - 0.50) / 0.50, 0.0, 1.0) * PI);
  float delta =
    (u_parametricShadows * wS +
     u_parametricDarks * wD +
     u_parametricLights * wL +
     u_parametricHighlights * wH) * 0.22;
  return clamp(x + delta, 0.0, 1.0);
}

vec3 hueToRgb(float hueDeg) {
  float h = fract(hueDeg / 360.0) * 6.0;
  return clamp(
    vec3(
      abs(h - 3.0) - 1.0,
      2.0 - abs(h - 2.0),
      2.0 - abs(h - 4.0)
    ),
    0.0,
    1.0
  );
}

vec3 rgbToHsl(vec3 c) {
  float maxC = max(max(c.r, c.g), c.b);
  float minC = min(min(c.r, c.g), c.b);
  float l = 0.5 * (maxC + minC);
  float d = maxC - minC;
  if (d < 1e-5) {
    return vec3(0.0, 0.0, l);
  }
  float s = d / max(1.0 - abs(2.0 * l - 1.0), 1e-5);
  float h;
  if (maxC == c.r) {
    h = mod((c.g - c.b) / d, 6.0);
  } else if (maxC == c.g) {
    h = (c.b - c.r) / d + 2.0;
  } else {
    h = (c.r - c.g) / d + 4.0;
  }
  return vec3(mod(h * 60.0 + 360.0, 360.0), clamp(s, 0.0, 1.0), clamp(l, 0.0, 1.0));
}

vec3 hslToRgb(vec3 hsl) {
  vec3 rgb = hueToRgb(hsl.x);
  float c = (1.0 - abs(2.0 * hsl.z - 1.0)) * hsl.y;
  return clamp((rgb - 0.5) * c + hsl.z, 0.0, 1.0);
}

vec3 sampleHslAdjustments(float hueDeg) {
  float h = clamp(mod(hueDeg, 360.0), 0.0, 360.0);
  for (int i = 0; i < 8; i++) {
    float c0 = HSL_CENTERS[i];
    float c1 = HSL_CENTERS[i + 1];
    if (h <= c1 || i == 7) {
      float t = smoothstep(0.0, 1.0, clamp((h - c0) / (c1 - c0), 0.0, 1.0));
      int nextIdx = i == 7 ? 0 : i + 1;
      return vec3(
        mix(u_hslHue[i], u_hslHue[nextIdx], t),
        mix(u_hslSat[i], u_hslSat[nextIdx], t),
        mix(u_hslLum[i], u_hslLum[nextIdx], t)
      );
    }
  }
  return vec3(u_hslHue[0], u_hslSat[0], u_hslLum[0]);
}

float curveCoord(float v) {
  return (clamp(v, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec4 applySplitOverlay(vec4 baseOut) {
  if (!u_splitEnabled || !u_showSplitLine) {
    return baseOut;
  }
  float distPx = abs(v_uv.x - u_splitX) * u_resolution.x;
  float shadowAlpha = smoothstep(3.5, 1.0, distPx) * 0.45;
  float lineAlpha = 1.0 - smoothstep(0.8, 1.35, distPx);
  vec3 col = mix(baseOut.rgb * (1.0 - shadowAlpha), vec3(1.0), lineAlpha);
  return vec4(col, baseOut.a);
}

float computeRawSharpMask(vec2 uv, vec2 aspect) {
  if (u_focusMode == 2) {
    return texture(u_focusMaskTex, clamp(uv, 0.0, 1.0)).r;
  }
  float trans = max(u_focusTransition, 0.03);
  if (u_focusMode == 1) {
    float rad = u_focusAngle * (PI / 180.0);
    vec2 d = (uv - u_focusPos) * aspect;
    float perp = abs(-d.x * sin(rad) + d.y * cos(rad));
    float bandHalf = max(u_focusRadius * 0.55, 0.03);
    return 1.0 - smoothstep(bandHalf, bandHalf + trans * 0.75, perp);
  }
  float dist = distance(uv * aspect, u_focusPos * aspect);
  return 1.0 - smoothstep(u_focusRadius, u_focusRadius + trans, dist);
}

void main() {
  vec4 src = texture(u_imageTex, v_uv);
  if (u_showOriginal || (u_splitEnabled && v_uv.x < u_splitX)) {
    outColor = applySplitOverlay(src);
    return;
  }

  vec3 baseRgb = src.rgb;
  float resScale = max(max(u_resolution.x, u_resolution.y) / 1600.0, 1.0);

  vec2 centerOffset = v_uv - vec2(0.5);
  float centerDist = length(centerOffset);

  if (u_chromaticAberration > 1e-4 && centerDist > 1e-5) {
    vec2 caShift = (centerOffset / centerDist) * (u_chromaticAberration * centerDist * 0.022);
    baseRgb.r = texture(u_imageTex, clamp(v_uv + caShift, 0.0, 1.0)).r;
    baseRgb.b = texture(u_imageTex, clamp(v_uv - caShift, 0.0, 1.0)).b;
  }

  vec2 aspect = vec2(u_resolution.x / max(u_resolution.y, 1.0), 1.0);
  float sharpMask = computeRawSharpMask(v_uv, aspect);

  bool hasFocusStudio =
    u_blurIntensity > 1e-4 ||
    u_portraitBlur > 1e-4 ||
    u_tiltShiftLinear > 1e-4 ||
    u_showFocusMaskOverlay;

  if (hasFocusStudio && u_edgeMarginTolerance > 1e-4) {
    float sensitivity = mix(1.5, 32.0, u_edgeMarginTolerance);
    vec2 edgeStep = u_texelSize * (4.0 * resScale);
    float maskAccum = sharpMask;
    float weightAccum = 1.0;

    for (int i = 0; i < 8; i++) {
      float ang = float(i) * (PI * 0.25);
      vec2 nUv = clamp(v_uv + vec2(cos(ang), sin(ang)) * edgeStep, 0.0, 1.0);
      vec3 nRgb = texture(u_imageTex, nUv).rgb;
      float colorDiff = length(nRgb - baseRgb);
      float w = exp(-(colorDiff * colorDiff) * sensitivity);
      maskAccum += computeRawSharpMask(nUv, aspect) * w;
      weightAccum += w;
    }

    sharpMask = clamp(maskAccum / weightAccum, 0.0, 1.0);
  }

  float finalBlurMask = 1.0 - sharpMask;
  if (u_invertFocusMask) {
    finalBlurMask = 1.0 - finalBlurMask;
  }

  float legacyFocusBlur =
    max(u_portraitBlur, 0.0) * (1.0 - smoothstep(u_focusRadius + 0.35, u_focusRadius, distance(v_uv * aspect, u_focusPos * aspect))) +
    max(u_tiltShiftLinear, 0.0) * smoothstep(0.15, 0.45, abs(v_uv.y - u_focusPos.y));

  float radialMask = smoothstep(0.25, 0.85, centerDist);
  float studioBlur = max(u_blurIntensity, 0.0) * finalBlurMask;
  float totalFocusBlur = clamp(studioBlur + legacyFocusBlur + max(u_blur, 0.0) + max(u_radialBlur, 0.0) * radialMask, 0.0, 1.5);

  if (totalFocusBlur > 1e-4) {
    vec2 baseRadius = u_texelSize * (totalFocusBlur * 32.0 * resScale);
    vec2 shapeScale = u_bokehType == 2 ? vec2(0.55, 1.45) : vec2(1.0, 1.0);
    vec3 blurSum = baseRgb;
    float weightSum = 1.0;

    for (int i = 0; i < 24; i++) {
      float fi = float(i);
      float r = sqrt((fi + 0.5) / 24.0);
      float theta = fi * GOLDEN_ANGLE;
      vec2 offset = vec2(cos(theta), sin(theta)) * r * baseRadius * shapeScale;
      vec3 tap = texture(u_imageTex, clamp(v_uv + offset, 0.0, 1.0)).rgb;

      float w;
      if (u_bokehType == 1) {
        float luma = dot(tap, LUMA);
        w = exp(-1.4 * r * r) * (1.0 + 5.0 * pow(luma, 3.0));
      } else if (u_bokehType == 2) {
        float luma = dot(tap, LUMA);
        w = exp(-1.5 * r * r) * (1.0 + 3.0 * pow(luma, 3.0));
      } else {
        w = exp(-2.0 * r * r);
      }

      blurSum += tap * w;
      weightSum += w;
    }

    vec3 blurred = blurSum / weightSum;
    baseRgb = mix(baseRgb, blurred, clamp(totalFocusBlur * 2.5, 0.0, 1.0));
  }

  if (u_cameraBlur > 1e-4) {
    vec2 bokehRadius = u_texelSize * (u_cameraBlur * 26.0 * resScale);
    vec3 bokehSum = baseRgb;
    float bokehWeight = 1.0;

    for (int i = 0; i < 16; i++) {
      float fi = float(i);
      float r = sqrt((fi + 0.5) / 16.0);
      float theta = fi * GOLDEN_ANGLE;
      vec2 offset = vec2(cos(theta), sin(theta)) * r * bokehRadius;
      vec3 tap = texture(u_imageTex, clamp(v_uv + offset, 0.0, 1.0)).rgb;
      float tapLuma = dot(tap, LUMA);
      float w = exp(-1.5 * r * r) * (1.0 + 3.5 * smoothstep(0.65, 1.0, tapLuma));
      bokehSum += tap * w;
      bokehWeight += w;
    }

    baseRgb = mix(baseRgb, bokehSum / bokehWeight, clamp(u_cameraBlur * 1.4, 0.0, 1.0));
  }

  if (u_zoomBlur > 1e-4) {
    vec3 zoomSum = baseRgb;
    float zoomWeight = 1.0;
    vec2 zoomDir = centerOffset * (u_zoomBlur * 0.18);

    for (int i = 1; i <= 19; i++) {
      float t = float(i) / 19.0;
      float w = 1.0 - t * 0.65;
      vec2 sampleUv = clamp(v_uv - zoomDir * t, 0.0, 1.0);
      zoomSum += texture(u_imageTex, sampleUv).rgb * w;
      zoomWeight += w;
    }

    baseRgb = zoomSum / zoomWeight;
  }

  if (u_spinBlur > 1e-4) {
    vec3 spinSum = vec3(0.0);
    float maxArc = u_spinBlur * 0.25;

    for (int i = 0; i < 16; i++) {
      float t = (float(i) / 15.0) - 0.5;
      float ang = t * maxArc;
      float cs = cos(ang);
      float sn = sin(ang);
      vec2 rotated = vec2(
        centerOffset.x * cs - centerOffset.y * sn,
        centerOffset.x * sn + centerOffset.y * cs
      );
      spinSum += texture(u_imageTex, clamp(vec2(0.5) + rotated, 0.0, 1.0)).rgb;
    }

    baseRgb = mix(baseRgb, spinSum / 16.0, clamp(u_spinBlur * 1.6, 0.0, 1.0));
  }

  if (u_motionBlur > 1e-4) {
    float rad = u_motionAngle * (PI / 180.0);
    vec2 motionVec = vec2(cos(rad), sin(rad)) * u_texelSize * (u_motionBlur * 32.0 * resScale);
    vec3 motionSum = vec3(0.0);

    for (int i = 0; i < 16; i++) {
      float t = (float(i) / 15.0) - 0.5;
      motionSum += texture(u_imageTex, clamp(v_uv + motionVec * t, 0.0, 1.0)).rgb;
    }

    baseRgb = mix(baseRgb, motionSum / 16.0, clamp(u_motionBlur * 1.5, 0.0, 1.0));
  }

  if (u_cameraShake > 1e-4) {
    vec2 shakeScale = u_texelSize * (u_cameraShake * 22.0 * resScale);
    vec3 shakeSum = baseRgb;
    float shakeWeight = 1.0;

    for (int i = 1; i <= 15; i++) {
      float phase = float(i) / 15.0;
      vec2 traj = vec2(
        sin(phase * 2.0 * PI) * 0.85 + cos(phase * PI) * 0.25,
        cos(phase * 4.0 * PI) * 0.55 + sin(phase * PI) * 0.35
      ) * shakeScale;
      float w = 1.0 - phase * 0.35;
      vec2 uvCenter = clamp(v_uv + traj, 0.0, 1.0);
      vec2 uvR = clamp(v_uv + traj * 1.35, 0.0, 1.0);
      vec2 uvB = clamp(v_uv + traj * 0.65, 0.0, 1.0);
      vec3 tap = vec3(
        texture(u_imageTex, uvR).r,
        texture(u_imageTex, uvCenter).g,
        texture(u_imageTex, uvB).b
      );
      shakeSum += tap * w;
      shakeWeight += w;
    }

    baseRgb = shakeSum / shakeWeight;
  }
    vec3 shakeSum = baseRgb;
    float shakeWeight = 1.0;

    for (int i = 1; i <= 8; i++) {
      float phase = float(i) / 8.0;
      vec2 traj = vec2(
        sin(phase * 2.0 * PI) * 0.85 + cos(phase * PI) * 0.25,
        cos(phase * 4.0 * PI) * 0.55 + sin(phase * PI) * 0.35
      ) * shakeScale;
      float w = 1.0 - phase * 0.35;
      vec2 uvCenter = clamp(v_uv + traj, 0.0, 1.0);
      vec2 uvR = clamp(v_uv + traj * 1.35, 0.0, 1.0);
      vec2 uvB = clamp(v_uv + traj * 0.65, 0.0, 1.0);
      vec3 tap = vec3(
        texture(u_imageTex, uvR).r,
        texture(u_imageTex, uvCenter).g,
        texture(u_imageTex, uvB).b
      );
      shakeSum += tap * w;
      shakeWeight += w;
    }

    baseRgb = shakeSum / shakeWeight;
  }

  if (u_noiseReduction > 1e-4 || u_sharpening > 1e-4 || abs(u_texture) > 1e-4) {
    vec2 fineStep = u_texelSize * (1.2 * resScale);
    vec3 n0 = texture(u_imageTex, v_uv + vec2(fineStep.x, 0.0)).rgb;
    vec3 n1 = texture(u_imageTex, v_uv - vec2(fineStep.x, 0.0)).rgb;
    vec3 n2 = texture(u_imageTex, v_uv + vec2(0.0, fineStep.y)).rgb;
    vec3 n3 = texture(u_imageTex, v_uv - vec2(0.0, fineStep.y)).rgb;

    float centerLuma = dot(baseRgb, LUMA);

    if (u_noiseReduction > 1e-4) {
      float invSigma2 = 1.0 / mix(0.0008, 0.018, u_noiseReduction);
      float d0 = dot(n0, LUMA) - centerLuma;
      float d1 = dot(n1, LUMA) - centerLuma;
      float d2 = dot(n2, LUMA) - centerLuma;
      float d3 = dot(n3, LUMA) - centerLuma;

      float w0 = exp(-(d0 * d0) * invSigma2);
      float w1 = exp(-(d1 * d1) * invSigma2);
      float w2 = exp(-(d2 * d2) * invSigma2);
      float w3 = exp(-(d3 * d3) * invSigma2);

      vec3 bilateral = (baseRgb + n0 * w0 + n1 * w1 + n2 * w2 + n3 * w3) / (1.0 + w0 + w1 + w2 + w3);
      baseRgb = mix(baseRgb, bilateral, u_noiseReduction * 0.88);
      centerLuma = dot(baseRgb, LUMA);
    }

    vec3 fineMean = 0.25 * (n0 + n1 + n2 + n3);
    vec3 fineDetail = baseRgb - fineMean;
    float fineLumaDetail = dot(fineDetail, LUMA);

    if (u_sharpening > 1e-4) {
      baseRgb += fineDetail * (u_sharpening * 0.85);
    }

    if (abs(u_texture) > 1e-4) {
      float texMask = 1.0 - pow(abs(centerLuma * 2.0 - 1.0), 3.0);
      baseRgb += fineLumaDetail * (u_texture * 0.65 * texMask);
    }
  }

  if (abs(u_clarity) > 1e-4) {
    vec2 midStep = u_texelSize * (5.5 * resScale);
    vec3 m0 = texture(u_imageTex, v_uv + vec2(midStep.x, 0.0)).rgb;
    vec3 m1 = texture(u_imageTex, v_uv - vec2(midStep.x, 0.0)).rgb;
    vec3 m2 = texture(u_imageTex, v_uv + vec2(0.0, midStep.y)).rgb;
    vec3 m3 = texture(u_imageTex, v_uv - vec2(0.0, midStep.y)).rgb;

    vec3 midMean = 0.25 * (m0 + m1 + m2 + m3);
    float cLuma = clamp(dot(baseRgb, LUMA), 0.0, 1.0);
    float midMask = 4.0 * cLuma * (1.0 - cLuma);
    float midLumaDetail = dot(baseRgb - midMean, LUMA);
    baseRgb += midLumaDetail * (u_clarity * 0.75 * (0.25 + 0.75 * midMask));
  }

  baseRgb = clamp(baseRgb, 0.0, 1.0);
  vec3 linear = srgbToLinear(baseRgb);

  if (abs(u_temperature) > 1e-4 || abs(u_tint) > 1e-4) {
    vec3 wbGain = exp2(vec3(
      u_temperature * 0.48 + u_tint * 0.18,
      -u_tint * 0.36,
      -u_temperature * 0.48 + u_tint * 0.18
    ));
    wbGain /= max(dot(wbGain, LUMA), 1e-5);
    linear *= wbGain;
  }

  if (abs(u_exposure) > 1e-4) {
    linear *= exp2(u_exposure);
  }

  vec3 color = linearToSrgb(linear);

  if (abs(u_dehaze) > 1e-4) {
    float dark = clamp(min(min(color.r, color.g), color.b), 0.0, 1.0);
    if (u_dehaze > 0.0) {
      float atm = 0.95;
      float t = clamp(1.0 - u_dehaze * 0.72 * min(dark / atm, 0.92), 0.18, 1.0);
      vec3 dehazed = max((color - atm * (1.0 - t)) / t, vec3(0.0));
      float dhLuma = dot(dehazed, LUMA);
      color = max(mix(vec3(dhLuma), dehazed, 1.0 - u_dehaze * 0.18), vec3(0.0));
    } else {
      float fog = (-u_dehaze) * 0.55 * (1.0 - dark * 0.35);
      color = mix(color, vec3(0.92), clamp(fog, 0.0, 0.85));
    }
  }

  if (abs(u_contrast) > 1e-4) {
    float g = clamp(0.5 - u_contrast * 0.24, 0.15, 0.85);
    color = vec3(
      applyContrastChannel(color.r, u_contrast, g),
      applyContrastChannel(color.g, u_contrast, g),
      applyContrastChannel(color.b, u_contrast, g)
    );
  }

  if (
    abs(u_highlights) > 1e-4 ||
    abs(u_shadows) > 1e-4 ||
    abs(u_whites) > 1e-4 ||
    abs(u_blacks) > 1e-4
  ) {
    float rawLuma = max(dot(color, LUMA), 0.0);
    float luma = min(rawLuma, 1.0);

    float shadowMask = (1.0 - smoothstep(0.0, 0.65, luma)) * (0.2 + 0.8 * smoothstep(0.0, 0.05, luma));
    float shadowDelta = u_shadows * 0.30 * shadowMask * (1.0 - luma * 0.5);

    float highlightMask = smoothstep(0.30, 1.0, luma);
    float highlightDelta = u_highlights * 0.30 * highlightMask * (0.35 + 0.65 * luma);

    float whiteMask = smoothstep(0.20, 1.0, luma);
    float whiteDelta = u_whites * 0.26 * whiteMask * whiteMask;

    float blackMask = 1.0 - smoothstep(0.0, 0.70, luma);
    float blackDelta = u_blacks * 0.22 * blackMask * blackMask;

    float totalDelta = shadowDelta + highlightDelta + whiteDelta + blackDelta;
    float baseTarget = clamp(luma + totalDelta, 0.0, 1.0);

    float headroom = max(rawLuma - 1.0, 0.0);
    float room = max(1.0 - baseTarget, 0.0);
    float recoveredHeadroom = room > 1e-5 ? room * (headroom / (room + headroom)) : 0.0;
    float targetLuma = clamp(baseTarget + recoveredHeadroom, 0.0, 1.0);

    vec3 ratioScaled = color * (targetLuma / max(rawLuma, 0.02));
    vec3 additiveScaled = color + (targetLuma - rawLuma);
    color = mix(additiveScaled, ratioScaled, smoothstep(0.02, 0.14, luma));
  }

  color = clamp(color, 0.0, 1.0);

  if (
    abs(u_parametricShadows) > 1e-4 ||
    abs(u_parametricDarks) > 1e-4 ||
    abs(u_parametricLights) > 1e-4 ||
    abs(u_parametricHighlights) > 1e-4
  ) {
    color = vec3(
      applyParametricChannel(color.r),
      applyParametricChannel(color.g),
      applyParametricChannel(color.b)
    );
  }

  if (u_hasCurves) {
    float mr = texture(u_curveTex, vec2(curveCoord(color.r), 0.5)).a;
    float mg = texture(u_curveTex, vec2(curveCoord(color.g), 0.5)).a;
    float mb = texture(u_curveTex, vec2(curveCoord(color.b), 0.5)).a;

    color.r = texture(u_curveTex, vec2(curveCoord(mr), 0.5)).r;
    color.g = texture(u_curveTex, vec2(curveCoord(mg), 0.5)).g;
    color.b = texture(u_curveTex, vec2(curveCoord(mb), 0.5)).b;
  }

  if (u_hasLut && u_lutIntensity > 1e-4) {
    vec3 domainSpan = max(u_lutDomainMax - u_lutDomainMin, vec3(1e-5));
    vec3 normCoord = clamp((color - u_lutDomainMin) / domainSpan, 0.0, 1.0);
    vec3 lutCoord = (normCoord * (u_lutSize - 1.0) + 0.5) / u_lutSize;
    vec3 lutSample = texture(u_lutTex, lutCoord).rgb;
    vec3 lutColor = u_lutDomainMin + lutSample * domainSpan;
    color = mix(color, clamp(lutColor, 0.0, 1.0), clamp(u_lutIntensity, 0.0, 1.0));
  }

  if (u_hasHsl) {
    vec3 hsl = rgbToHsl(color);
    if (hsl.y > 0.005) {
      vec3 adj = sampleHslAdjustments(hsl.x);
      float hueGate = smoothstep(0.02, 0.14, hsl.y);
      float satGate = adj.y < 0.0 ? smoothstep(0.005, 0.06, hsl.y) : hueGate;

      float nextH = mod(hsl.x + adj.x * 36.0 * hueGate + 360.0, 360.0);
      float nextS = adj.y >= 0.0
        ? clamp(hsl.y + hsl.y * adj.y * satGate * (1.0 - hsl.y * 0.3), 0.0, 1.0)
        : clamp(hsl.y * (1.0 + adj.y * satGate), 0.0, 1.0);
      float nextL = adj.z >= 0.0
        ? mix(hsl.z, 1.0, adj.z * 0.48 * hueGate * (1.0 - hsl.z * 0.25))
        : hsl.z * (1.0 + adj.z * 0.52 * hueGate);

      color = hslToRgb(vec3(nextH, nextS, clamp(nextL, 0.0, 1.0)));
    }
  }

  if (
    u_splitShadowSat > 1e-4 ||
    u_splitHighlightSat > 1e-4 ||
    u_colorGradeMidtoneSat > 1e-4
  ) {
    float cgLuma = dot(color, LUMA);
    float pivot = clamp(0.5 - u_splitBalance * 0.35, 0.12, 0.88);
    float sRamp = smoothstep(0.0, pivot, cgLuma);
    float hRamp = smoothstep(pivot, 1.0, cgLuma);

    float shadowWeight = 1.0 - sRamp;
    float highlightWeight = hRamp;
    float midtoneWeight = 4.0 * sRamp * (1.0 - hRamp);

    vec3 cgOffset = vec3(0.0);
    if (u_splitShadowSat > 1e-4) {
      vec3 sTint = hueToRgb(u_splitShadowHue);
      cgOffset += (sTint - dot(sTint, LUMA)) * (u_splitShadowSat * 0.42 * shadowWeight);
    }
    if (u_colorGradeMidtoneSat > 1e-4) {
      vec3 mTint = hueToRgb(u_colorGradeMidtoneHue);
      cgOffset += (mTint - dot(mTint, LUMA)) * (u_colorGradeMidtoneSat * 0.42 * midtoneWeight);
    }
    if (u_splitHighlightSat > 1e-4) {
      vec3 hTint = hueToRgb(u_splitHighlightHue);
      cgOffset += (hTint - dot(hTint, LUMA)) * (u_splitHighlightSat * 0.42 * highlightWeight);
    }

    float endpointProtect = smoothstep(0.0, 0.05, cgLuma) * (1.0 - 0.55 * smoothstep(0.88, 1.0, cgLuma));
    color = clamp(color + cgOffset * endpointProtect, 0.0, 1.0);
  }

  if (abs(u_vibrance) > 1e-4) {
    float maxC = max(max(color.r, color.g), color.b);
    float minC = min(min(color.r, color.g), color.b);
    float chroma = maxC - minC;
    float sat = chroma / max(maxC, 1e-4);

    float skinFactor = 1.0;
    if (u_vibrance > 0.0) {
      float isWarm = step(color.b, color.g) * step(color.g, color.r);
      float skinRatio = clamp((color.r - color.g) / max(chroma, 1e-4), 0.0, 1.0);
      float skinMask = isWarm * exp(-pow((skinRatio - 0.45) / 0.28, 2.0));
      skinFactor = 1.0 - 0.55 * skinMask;
    }

    float vibBoost = u_vibrance * (1.0 - sat) * skinFactor;
    float vLuma = dot(color, LUMA);
    color = clamp(mix(vec3(vLuma), color, 1.0 + vibBoost), 0.0, 1.0);
  }

  if (abs(u_saturation) > 1e-4) {
    float luma = dot(color, LUMA);
    color = clamp(mix(vec3(luma), color, 1.0 + u_saturation), 0.0, 1.0);
  }

  if (u_bloom > 1e-4) {
    vec2 bloomRadius = u_texelSize * (14.0 * resScale);
    vec3 bloomAccum = vec3(0.0);
    float bloomWeight = 0.0;

    for (int i = 0; i < 8; i++) {
      float theta = float(i) * (PI * 0.25);
      vec2 offset = vec2(cos(theta), sin(theta)) * bloomRadius;
      vec3 tap = texture(u_imageTex, clamp(v_uv + offset, 0.0, 1.0)).rgb;
      float tapLuma = dot(tap, LUMA);
      float excess = max(tapLuma - 0.75, 0.0) / 0.25;
      bloomAccum += tap * excess;
      bloomWeight += 1.0;
    }

    vec3 glow = (bloomAccum / max(bloomWeight, 1.0)) * (u_bloom * 1.15);
    color = clamp(color + glow, 0.0, 1.0);
  }

  if (u_prismGlow > 1e-4) {
    vec2 prismShift = u_texelSize * (u_prismGlow * 18.0 * resScale);
    vec2 prismDir = centerDist > 1e-5 ? (centerOffset / centerDist) : vec2(0.7071, -0.7071);
    vec2 p1 = clamp(v_uv + prismDir * prismShift, 0.0, 1.0);
    vec2 p2 = clamp(v_uv - prismDir * prismShift * 0.85, 0.0, 1.0);
    vec2 p3 = clamp(v_uv + vec2(-prismDir.y, prismDir.x) * prismShift * 0.7, 0.0, 1.0);

    vec3 s1 = texture(u_imageTex, p1).rgb;
    vec3 s2 = texture(u_imageTex, p2).rgb;
    vec3 s3 = texture(u_imageTex, p3).rgb;

    float e1 = smoothstep(0.66, 1.0, dot(s1, LUMA));
    float e2 = smoothstep(0.66, 1.0, dot(s2, LUMA));
    float e3 = smoothstep(0.66, 1.0, dot(s3, LUMA));

    vec3 halation = vec3(
      s1.r * e1 * 1.15 + s3.r * e3 * 0.35,
      s3.g * e3 * 0.85 + s1.g * e1 * 0.25,
      s2.b * e2 * 1.15 + s3.b * e3 * 0.35
    );
    color = clamp(color + halation * (u_prismGlow * 0.48), 0.0, 1.0);
  }

  if (abs(u_vignette) > 1e-4) {
    vec2 centered = (v_uv - 0.5) * 2.0;
    float radius = length(centered) / 1.41421356;
    float vigMask = smoothstep(0.28, 1.0, radius);
    vigMask *= vigMask;

    if (u_vignette < 0.0) {
      color *= clamp(1.0 + u_vignette * 0.82 * vigMask, 0.0, 1.0);
    } else {
      color = mix(color, vec3(1.0), clamp(u_vignette * 0.78 * vigMask, 0.0, 1.0));
    }
  }

  if (u_grain > 1e-4) {
    vec2 grainCoord = floor((v_uv * u_resolution) / max(resScale * 0.75, 1.0));
    float noise = (hash12(grainCoord) + hash12(grainCoord + 19.19)) - 1.0;
    float gLuma = dot(color, LUMA);
    float grainMask = 1.0 - 0.5 * pow(abs(gLuma * 2.0 - 1.0), 2.0);
    color = clamp(color + noise * (u_grain * 0.14 * grainMask), 0.0, 1.0);
  }

  if (u_showFocusMaskOverlay) {
    vec3 overlayColor = u_invertFocusMask ? vec3(0.22, 0.55, 0.98) : vec3(0.95, 0.25, 0.25);
    color = mix(color, overlayColor, finalBlurMask * 0.42);
  }

  outColor = applySplitOverlay(vec4(color, src.a));
}
`;

interface UniformLocations {
  u_imageTex: WebGLUniformLocation | null;
  u_curveTex: WebGLUniformLocation | null;
  u_lutTex: WebGLUniformLocation | null;
  u_focusMaskTex: WebGLUniformLocation | null;
  u_resolution: WebGLUniformLocation | null;
  u_texelSize: WebGLUniformLocation | null;
  u_showOriginal: WebGLUniformLocation | null;
  u_splitEnabled: WebGLUniformLocation | null;
  u_splitX: WebGLUniformLocation | null;
  u_showSplitLine: WebGLUniformLocation | null;
  u_temperature: WebGLUniformLocation | null;
  u_tint: WebGLUniformLocation | null;
  u_exposure: WebGLUniformLocation | null;
  u_contrast: WebGLUniformLocation | null;
  u_highlights: WebGLUniformLocation | null;
  u_shadows: WebGLUniformLocation | null;
  u_whites: WebGLUniformLocation | null;
  u_blacks: WebGLUniformLocation | null;
  u_vibrance: WebGLUniformLocation | null;
  u_saturation: WebGLUniformLocation | null;
  u_texture: WebGLUniformLocation | null;
  u_clarity: WebGLUniformLocation | null;
  u_dehaze: WebGLUniformLocation | null;
  u_parametricShadows: WebGLUniformLocation | null;
  u_parametricDarks: WebGLUniformLocation | null;
  u_parametricLights: WebGLUniformLocation | null;
  u_parametricHighlights: WebGLUniformLocation | null;
  u_hasHsl: WebGLUniformLocation | null;
  u_hslHue: WebGLUniformLocation | null;
  u_hslSat: WebGLUniformLocation | null;
  u_hslLum: WebGLUniformLocation | null;
  u_splitShadowHue: WebGLUniformLocation | null;
  u_splitShadowSat: WebGLUniformLocation | null;
  u_splitHighlightHue: WebGLUniformLocation | null;
  u_splitHighlightSat: WebGLUniformLocation | null;
  u_splitBalance: WebGLUniformLocation | null;
  u_colorGradeMidtoneHue: WebGLUniformLocation | null;
  u_colorGradeMidtoneSat: WebGLUniformLocation | null;
  u_sharpening: WebGLUniformLocation | null;
  u_noiseReduction: WebGLUniformLocation | null;
  u_vignette: WebGLUniformLocation | null;
  u_grain: WebGLUniformLocation | null;
  u_blur: WebGLUniformLocation | null;
  u_radialBlur: WebGLUniformLocation | null;
  u_chromaticAberration: WebGLUniformLocation | null;
  u_bloom: WebGLUniformLocation | null;
  u_portraitBlur: WebGLUniformLocation | null;
  u_focusMode: WebGLUniformLocation | null;
  u_bokehType: WebGLUniformLocation | null;
  u_blurIntensity: WebGLUniformLocation | null;
  u_focusPos: WebGLUniformLocation | null;
  u_focusRadius: WebGLUniformLocation | null;
  u_focusAngle: WebGLUniformLocation | null;
  u_focusTransition: WebGLUniformLocation | null;
  u_edgeMarginTolerance: WebGLUniformLocation | null;
  u_invertFocusMask: WebGLUniformLocation | null;
  u_showFocusMaskOverlay: WebGLUniformLocation | null;
  u_tiltShiftLinear: WebGLUniformLocation | null;
  u_cameraBlur: WebGLUniformLocation | null;
  u_zoomBlur: WebGLUniformLocation | null;
  u_cameraShake: WebGLUniformLocation | null;
  u_spinBlur: WebGLUniformLocation | null;
  u_motionBlur: WebGLUniformLocation | null;
  u_motionAngle: WebGLUniformLocation | null;
  u_prismGlow: WebGLUniformLocation | null;
  u_hasCurves: WebGLUniformLocation | null;
  u_hasLut: WebGLUniformLocation | null;
  u_lutSize: WebGLUniformLocation | null;
  u_lutIntensity: WebGLUniformLocation | null;
  u_lutDomainMin: WebGLUniformLocation | null;
  u_lutDomainMax: WebGLUniformLocation | null;
}

function isDefaultCurve(points: CurvePoint[]): boolean {
  return (
    points.length === 2 &&
    Math.abs(points[0][0]) < 1e-5 &&
    Math.abs(points[0][1]) < 1e-5 &&
    Math.abs(points[1][0] - 1) < 1e-5 &&
    Math.abs(points[1][1] - 1) < 1e-5
  );
}

function serializeCurvesKey(state: EditState): string {
  const fmt = (pts: CurvePoint[]) => pts.map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`).join(';');
  return `${fmt(state.rgbCurve)}|${fmt(state.redCurve)}|${fmt(state.greenCurve)}|${fmt(state.blueCurve)}`;
}

function quantizeFloatToByte(data: Float32Array): Uint8Array {
  const byteData = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    const clamped = v < 0 ? 0 : v > 1 ? 1 : v;
    byteData[i] = Math.round(clamped * 255);
  }
  return byteData;
}

export class WebGLProcessor {
  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private supportsFloatLinear: boolean;
  private readonly maxTextureSize: number;
  private readonly max3DTextureSize: number;

  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private imageTexture: WebGLTexture | null = null;
  private curveTexture: WebGLTexture | null = null;
  private lutTexture: WebGLTexture | null = null;
  private dummyLutTexture: WebGLTexture | null = null;
  private focusMaskTexture: WebGLTexture | null = null;
  private focusMaskWidth = 0;
  private focusMaskHeight = 0;
  private focusMaskData: Uint8Array = new Uint8Array(0);
  private focusMaskUndoStack: Uint8Array[] = [];
  private uniforms!: UniformLocations;

  private currentState: EditState = createDefaultEditState();
  private _showOriginal = false;
  private lutIntensity = 1.0;
  private splitEnabled = false;
  private splitX = 0.5;
  private showSplitLine = true;
  private showFocusMaskOverlay = false;

  private imageWidth = 0;
  private imageHeight = 0;
  private previewMaxDimension = 1920;
  private imageLoaded = false;
  private exporting = false;
  private disposed = false;

  private cachedCurvesKey = '';
  private cachedHasActiveCurves = false;
  private cachedLutRef: Lut3DData | null = null;
  private readonly hslHueBuf = new Float32Array(8);
  private readonly hslSatBuf = new Float32Array(8);
  private readonly hslLumBuf = new Float32Array(8);

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      throw new Error('WebGL2 não está disponível neste dispositivo.');
    }

    this.gl = gl;
    this.supportsFloatLinear = Boolean(gl.getExtension('OES_texture_float_linear'));
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.max3DTextureSize = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) as number;

    this.initPipeline();
  }

  public get showOriginal(): boolean {
    return this._showOriginal;
  }

  public set showOriginal(value: boolean) {
    this.setShowOriginal(value);
  }

  private compileShader(type: number, source: string): WebGLShader {
    const { gl } = this;
    const shader = gl.createShader(type);
    if (!shader) {
      throw new Error('Falha ao alocar shader WebGL2.');
    }

    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? 'Erro desconhecido de compilação GLSL.';
      gl.deleteShader(shader);
      throw new Error(`Falha ao compilar shader: ${log}`);
    }

    return shader;
  }

  private initPipeline(): void {
    const { gl } = this;

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);

    const vs = this.compileShader(gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new Error('Falha ao criar programa WebGL2.');
    }

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? 'Erro desconhecido ao linkar programa.';
      gl.deleteProgram(program);
      throw new Error(`Falha ao linkar programa WebGL2: ${log}`);
    }

    this.program = program;

    this.uniforms = {
      u_imageTex: gl.getUniformLocation(program, 'u_imageTex'),
      u_curveTex: gl.getUniformLocation(program, 'u_curveTex'),
      u_lutTex: gl.getUniformLocation(program, 'u_lutTex'),
      u_focusMaskTex: gl.getUniformLocation(program, 'u_focusMaskTex'),
      u_resolution: gl.getUniformLocation(program, 'u_resolution'),
      u_texelSize: gl.getUniformLocation(program, 'u_texelSize'),
      u_showOriginal: gl.getUniformLocation(program, 'u_showOriginal'),
      u_splitEnabled: gl.getUniformLocation(program, 'u_splitEnabled'),
      u_splitX: gl.getUniformLocation(program, 'u_splitX'),
      u_showSplitLine: gl.getUniformLocation(program, 'u_showSplitLine'),
      u_temperature: gl.getUniformLocation(program, 'u_temperature'),
      u_tint: gl.getUniformLocation(program, 'u_tint'),
      u_exposure: gl.getUniformLocation(program, 'u_exposure'),
      u_contrast: gl.getUniformLocation(program, 'u_contrast'),
      u_highlights: gl.getUniformLocation(program, 'u_highlights'),
      u_shadows: gl.getUniformLocation(program, 'u_shadows'),
      u_whites: gl.getUniformLocation(program, 'u_whites'),
      u_blacks: gl.getUniformLocation(program, 'u_blacks'),
      u_vibrance: gl.getUniformLocation(program, 'u_vibrance'),
      u_saturation: gl.getUniformLocation(program, 'u_saturation'),
      u_texture: gl.getUniformLocation(program, 'u_texture'),
      u_clarity: gl.getUniformLocation(program, 'u_clarity'),
      u_dehaze: gl.getUniformLocation(program, 'u_dehaze'),
      u_parametricShadows: gl.getUniformLocation(program, 'u_parametricShadows'),
      u_parametricDarks: gl.getUniformLocation(program, 'u_parametricDarks'),
      u_parametricLights: gl.getUniformLocation(program, 'u_parametricLights'),
      u_parametricHighlights: gl.getUniformLocation(program, 'u_parametricHighlights'),
      u_hasHsl: gl.getUniformLocation(program, 'u_hasHsl'),
      u_hslHue:
        gl.getUniformLocation(program, 'u_hslHue[0]') ?? gl.getUniformLocation(program, 'u_hslHue'),
      u_hslSat:
        gl.getUniformLocation(program, 'u_hslSat[0]') ?? gl.getUniformLocation(program, 'u_hslSat'),
      u_hslLum:
        gl.getUniformLocation(program, 'u_hslLum[0]') ?? gl.getUniformLocation(program, 'u_hslLum'),
      u_splitShadowHue: gl.getUniformLocation(program, 'u_splitShadowHue'),
      u_splitShadowSat: gl.getUniformLocation(program, 'u_splitShadowSat'),
      u_splitHighlightHue: gl.getUniformLocation(program, 'u_splitHighlightHue'),
      u_splitHighlightSat: gl.getUniformLocation(program, 'u_splitHighlightSat'),
      u_splitBalance: gl.getUniformLocation(program, 'u_splitBalance'),
      u_colorGradeMidtoneHue: gl.getUniformLocation(program, 'u_colorGradeMidtoneHue'),
      u_colorGradeMidtoneSat: gl.getUniformLocation(program, 'u_colorGradeMidtoneSat'),
      u_sharpening: gl.getUniformLocation(program, 'u_sharpening'),
      u_noiseReduction: gl.getUniformLocation(program, 'u_noiseReduction'),
      u_vignette: gl.getUniformLocation(program, 'u_vignette'),
      u_grain: gl.getUniformLocation(program, 'u_grain'),
      u_blur: gl.getUniformLocation(program, 'u_blur'),
      u_radialBlur: gl.getUniformLocation(program, 'u_radialBlur'),
      u_chromaticAberration: gl.getUniformLocation(program, 'u_chromaticAberration'),
      u_bloom: gl.getUniformLocation(program, 'u_bloom'),
      u_portraitBlur: gl.getUniformLocation(program, 'u_portraitBlur'),
      u_focusMode: gl.getUniformLocation(program, 'u_focusMode'),
      u_bokehType: gl.getUniformLocation(program, 'u_bokehType'),
      u_blurIntensity: gl.getUniformLocation(program, 'u_blurIntensity'),
      u_focusPos: gl.getUniformLocation(program, 'u_focusPos'),
      u_focusRadius: gl.getUniformLocation(program, 'u_focusRadius'),
      u_focusAngle: gl.getUniformLocation(program, 'u_focusAngle'),
      u_focusTransition: gl.getUniformLocation(program, 'u_focusTransition'),
      u_edgeMarginTolerance: gl.getUniformLocation(program, 'u_edgeMarginTolerance'),
      u_invertFocusMask: gl.getUniformLocation(program, 'u_invertFocusMask'),
      u_showFocusMaskOverlay: gl.getUniformLocation(program, 'u_showFocusMaskOverlay'),
      u_tiltShiftLinear: gl.getUniformLocation(program, 'u_tiltShiftLinear'),
      u_cameraBlur: gl.getUniformLocation(program, 'u_cameraBlur'),
      u_zoomBlur: gl.getUniformLocation(program, 'u_zoomBlur'),
      u_cameraShake: gl.getUniformLocation(program, 'u_cameraShake'),
      u_spinBlur: gl.getUniformLocation(program, 'u_spinBlur'),
      u_motionBlur: gl.getUniformLocation(program, 'u_motionBlur'),
      u_motionAngle: gl.getUniformLocation(program, 'u_motionAngle'),
      u_prismGlow: gl.getUniformLocation(program, 'u_prismGlow'),
      u_hasCurves: gl.getUniformLocation(program, 'u_hasCurves'),
      u_hasLut: gl.getUniformLocation(program, 'u_hasLut'),
      u_lutSize: gl.getUniformLocation(program, 'u_lutSize'),
      u_lutIntensity: gl.getUniformLocation(program, 'u_lutIntensity'),
      u_lutDomainMin: gl.getUniformLocation(program, 'u_lutDomainMin'),
      u_lutDomainMax: gl.getUniformLocation(program, 'u_lutDomainMax'),
    };

    const quadVertices = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) {
      if (vao) gl.deleteVertexArray(vao);
      if (vbo) gl.deleteBuffer(vbo);
      throw new Error('Falha ao inicializar buffers de geometria WebGL2.');
    }

    this.vao = vao;
    this.vbo = vbo;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, quadVertices, gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(program, 'a_position');
    const uvLoc = gl.getAttribLocation(program, 'a_uv');

    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);

    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    this.curveTexture = this.createCurveTexture();
    this.dummyLutTexture = this.createDummyLutTexture();
  }

  private createCurveTexture(): WebGLTexture {
    const { gl } = this;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('Falha ao criar textura 1D de curvas.');
    }

    const identity = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const offset = i * 4;
      identity[offset] = i;
      identity[offset + 1] = i;
      identity[offset + 2] = i;
      identity[offset + 3] = i;
    }

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      256,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      identity,
    );
    gl.bindTexture(gl.TEXTURE_2D, null);

    return tex;
  }

  private createDummyLutTexture(): WebGLTexture {
    const { gl } = this;
    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('Falha ao criar textura 3D auxiliar.');
    }

    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGB8,
      1,
      1,
      1,
      0,
      gl.RGB,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0]),
    );
    gl.bindTexture(gl.TEXTURE_3D, null);

    return tex;
  }

  public setImage(
    source: HTMLImageElement | ImageBitmap | HTMLCanvasElement,
    previewMaxDimension = 1920,
  ): void {
    if (this.disposed) return;

    const rawWidth =
      source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
    const rawHeight =
      source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;

    if (rawWidth <= 0 || rawHeight <= 0) {
      throw new Error('Dimensões de imagem inválidas.');
    }

    let uploadSource: TexImageSource = source;
    let downscaleCanvas: HTMLCanvasElement | null = null;
    let targetWidth = rawWidth;
    let targetHeight = rawHeight;

    if (rawWidth > this.maxTextureSize || rawHeight > this.maxTextureSize) {
      const scale = Math.min(this.maxTextureSize / rawWidth, this.maxTextureSize / rawHeight);
      targetWidth = Math.max(1, Math.round(rawWidth * scale));
      targetHeight = Math.max(1, Math.round(rawHeight * scale));

      downscaleCanvas = document.createElement('canvas');
      downscaleCanvas.width = targetWidth;
      downscaleCanvas.height = targetHeight;
      const ctx2d = downscaleCanvas.getContext('2d');
      if (!ctx2d) {
        downscaleCanvas.width = 0;
        downscaleCanvas.height = 0;
        throw new Error('Falha ao redimensionar imagem acima do limite da GPU.');
      }
      ctx2d.drawImage(source, 0, 0, targetWidth, targetHeight);
      uploadSource = downscaleCanvas;
    }

    const { gl } = this;
    if (!this.imageTexture) {
      this.imageTexture = gl.createTexture();
    }
    if (!this.imageTexture) {
      if (downscaleCanvas) {
        downscaleCanvas.width = 0;
        downscaleCanvas.height = 0;
      }
      throw new Error('Falha ao criar textura da imagem.');
    }

    try {
      gl.bindTexture(gl.TEXTURE_2D, this.imageTexture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadSource);
      gl.bindTexture(gl.TEXTURE_2D, null);
    } finally {
      if (downscaleCanvas) {
        downscaleCanvas.width = 0;
        downscaleCanvas.height = 0;
      }
    }

    this.imageWidth = targetWidth;
    this.imageHeight = targetHeight;
    this.imageLoaded = true;
    this.previewMaxDimension = previewMaxDimension;

    this.initFocusMaskTexture(targetWidth, targetHeight);

    if (!this.exporting) {
      this.applyPreviewDimensions();
      this.render();
    }
  }

  private initFocusMaskTexture(imgWidth: number, imgHeight: number): void {
    const { gl } = this;
    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(imgWidth, imgHeight));
    const mw = Math.max(16, Math.round(imgWidth * scale));
    const mh = Math.max(16, Math.round(imgHeight * scale));

    this.focusMaskWidth = mw;
    this.focusMaskHeight = mh;
    this.focusMaskData = new Uint8Array(mw * mh);
    this.focusMaskUndoStack = [];

    if (!this.focusMaskTexture) {
      this.focusMaskTexture = gl.createTexture();
    }
    if (!this.focusMaskTexture) return;

    gl.bindTexture(gl.TEXTURE_2D, this.focusMaskTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      mw,
      mh,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      this.focusMaskData,
    );
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private uploadFocusMask(): void {
    if (!this.focusMaskTexture || this.focusMaskWidth <= 0 || this.focusMaskHeight <= 0) return;
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.focusMaskTexture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      this.focusMaskWidth,
      this.focusMaskHeight,
      gl.RED,
      gl.UNSIGNED_BYTE,
      this.focusMaskData,
    );
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  public paintFocusMask(
    x: number,
    y: number,
    brushRadius = 0.08,
    hardness = 0.6,
    eraseMode = false,
    beginStroke = false,
  ): void {
    if (this.disposed || !this.imageLoaded || this.focusMaskWidth <= 0) return;

    if (beginStroke) {
      this.focusMaskUndoStack.push(new Uint8Array(this.focusMaskData));
      if (this.focusMaskUndoStack.length > 20) {
        this.focusMaskUndoStack.shift();
      }
    }

    const mw = this.focusMaskWidth;
    const mh = this.focusMaskHeight;
    const cx = Math.min(1, Math.max(0, x)) * (mw - 1);
    const cy = Math.min(1, Math.max(0, y)) * (mh - 1);
    const rPx = Math.max(2, brushRadius * Math.max(mw, mh));
    const hard = Math.min(0.98, Math.max(0.05, hardness));
    const targetByte = eraseMode ? 0 : 255;

    const minX = Math.max(0, Math.floor(cx - rPx));
    const maxX = Math.min(mw - 1, Math.ceil(cx + rPx));
    const minY = Math.max(0, Math.floor(cy - rPx));
    const maxY = Math.min(mh - 1, Math.ceil(cy + rPx));

    for (let py = minY; py <= maxY; py++) {
      const dy = py - cy;
      const rowOffset = py * mw;
      for (let px = minX; px <= maxX; px++) {
        const dx = px - cx;
        const dist = Math.hypot(dx, dy) / rPx;
        if (dist >= 1) continue;

        const alpha = dist <= hard ? 1 : 1 - (dist - hard) / (1 - hard);
        const smoothAlpha = alpha * alpha * (3 - 2 * alpha);
        const idx = rowOffset + px;
        const prev = this.focusMaskData[idx];
        this.focusMaskData[idx] = Math.round(prev + (targetByte - prev) * smoothAlpha);
      }
    }

    this.uploadFocusMask();
    if (!this.exporting) {
      this.drawFrame();
    }
  }

  public clearFocusMask(fillValue = 0): void {
    if (this.disposed || this.focusMaskData.length === 0) return;
    this.focusMaskUndoStack.push(new Uint8Array(this.focusMaskData));
    if (this.focusMaskUndoStack.length > 20) {
      this.focusMaskUndoStack.shift();
    }
    const byteVal = Math.round(Math.min(1, Math.max(0, fillValue)) * 255);
    this.focusMaskData.fill(byteVal);
    this.uploadFocusMask();
    if (!this.exporting && this.imageLoaded) {
      this.drawFrame();
    }
  }

  public undoFocusMaskStroke(): boolean {
    if (this.disposed || this.focusMaskUndoStack.length === 0) return false;
    const prev = this.focusMaskUndoStack.pop();
    if (!prev) return false;
    this.focusMaskData.set(prev);
    this.uploadFocusMask();
    if (!this.exporting && this.imageLoaded) {
      this.drawFrame();
    }
    return true;
  }

  public canUndoFocusMask(): boolean {
    return this.focusMaskUndoStack.length > 0;
  }

  public resizePreview(maxDimension = this.previewMaxDimension): void {
    if (this.disposed || !this.imageLoaded) return;
    this.previewMaxDimension = maxDimension;
    if (!this.exporting) {
      this.applyPreviewDimensions();
      this.render();
    }
  }

  private applyPreviewDimensions(): void {
    if (!this.imageLoaded) return;
    const longestSide = Math.max(this.imageWidth, this.imageHeight);
    const scale = longestSide > this.previewMaxDimension ? this.previewMaxDimension / longestSide : 1;
    const previewW = Math.max(1, Math.round(this.imageWidth * scale));
    const previewH = Math.max(1, Math.round(this.imageHeight * scale));

    if (this.canvas.width !== previewW || this.canvas.height !== previewH) {
      this.canvas.width = previewW;
      this.canvas.height = previewH;
    }
  }

  private syncCurveTexture(state: EditState): void {
    const key = serializeCurvesKey(state);
    if (key === this.cachedCurvesKey || !this.curveTexture) return;

    this.cachedCurvesKey = key;
    const active =
      !isDefaultCurve(state.rgbCurve) ||
      !isDefaultCurve(state.redCurve) ||
      !isDefaultCurve(state.greenCurve) ||
      !isDefaultCurve(state.blueCurve);

    this.cachedHasActiveCurves = active;
    if (!active) return;

    const masterLut = interpolateCurveToLut(state.rgbCurve);
    const redLut = interpolateCurveToLut(state.redCurve);
    const greenLut = interpolateCurveToLut(state.greenCurve);
    const blueLut = interpolateCurveToLut(state.blueCurve);

    const packed = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const offset = i * 4;
      packed[offset] = redLut[i];
      packed[offset + 1] = greenLut[i];
      packed[offset + 2] = blueLut[i];
      packed[offset + 3] = masterLut[i];
    }

    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.curveTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, packed);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private syncLutTexture(lut: Lut3DData | null): void {
    if (lut === this.cachedLutRef) return;
    this.cachedLutRef = lut;

    const { gl } = this;
    if (this.lutTexture) {
      gl.deleteTexture(this.lutTexture);
      this.lutTexture = null;
    }

    if (!lut) return;

    if (lut.size > this.max3DTextureSize) {
      throw new Error(
        `LUT 3D (${lut.size}^3) excede o limite de textura 3D da GPU (${this.max3DTextureSize}^3).`,
      );
    }

    const tex = gl.createTexture();
    if (!tex) {
      throw new Error('Falha ao alocar textura 3D para LUT.');
    }

    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);

    const { size, data } = lut;
    let uploadedFloat = false;

    if (this.supportsFloatLinear) {
      while (gl.getError() !== gl.NO_ERROR) {
        // Esvazia fila de erros GL
      }
      gl.texImage3D(
        gl.TEXTURE_3D,
        0,
        gl.RGB32F,
        size,
        size,
        size,
        0,
        gl.RGB,
        gl.FLOAT,
        data,
      );
      if (gl.getError() === gl.NO_ERROR) {
        uploadedFloat = true;
      } else {
        this.supportsFloatLinear = false;
      }
    }

    if (!uploadedFloat) {
      const byteData = quantizeFloatToByte(data);
      gl.texImage3D(
        gl.TEXTURE_3D,
        0,
        gl.RGB8,
        size,
        size,
        size,
        0,
        gl.RGB,
        gl.UNSIGNED_BYTE,
        byteData,
      );
    }

    gl.bindTexture(gl.TEXTURE_3D, null);
    this.lutTexture = tex;
  }

  public setShowOriginal(showOriginal: boolean): void {
    if (this._showOriginal === showOriginal) return;
    this._showOriginal = showOriginal;
    if (!this.disposed && !this.exporting && this.imageLoaded && this.program && this.imageTexture) {
      this.drawFrame();
    }
  }

  public getShowOriginal(): boolean {
    return this._showOriginal;
  }

  public setLutIntensity(intensity: number): void {
    const clamped = Math.min(1, Math.max(0, intensity));
    if (Math.abs(this.lutIntensity - clamped) < 1e-5) return;
    this.lutIntensity = clamped;
    if (!this.exporting) {
      this.render();
    }
  }

  public getLutIntensity(): number {
    return this.lutIntensity;
  }

  public hasImage(): boolean {
    return this.imageLoaded && !this.disposed;
  }

  public getImageDimensions(): { width: number; height: number } {
    return { width: this.imageWidth, height: this.imageHeight };
  }

  public render(state?: EditState, options?: RenderOptions): void {
    if (this.disposed) return;

    if (state) {
      this.currentState = state;
    }
    if (options?.showOriginal !== undefined) {
      this._showOriginal = options.showOriginal;
    }
    if (options?.lutIntensity !== undefined) {
      this.lutIntensity = Math.min(1, Math.max(0, options.lutIntensity));
    }
    if (options?.splitEnabled !== undefined) {
      this.splitEnabled = options.splitEnabled;
    }
    if (options?.splitX !== undefined) {
      this.splitX = Math.min(0.95, Math.max(0.05, options.splitX));
    }
    if (options?.showSplitLine !== undefined) {
      this.showSplitLine = options.showSplitLine;
    }
    if (options?.showFocusMaskOverlay !== undefined) {
      this.showFocusMaskOverlay = options.showFocusMaskOverlay;
    }

    if (this.exporting || !this.imageLoaded || !this.program || !this.imageTexture) return;

    this.syncCurveTexture(this.currentState);
    this.syncLutTexture(this.currentState.lut3d);
    this.drawFrame();
  }

  private drawFrame(): void {
    const { gl, currentState: s, uniforms: u } = this;

    const width = Math.max(1, gl.drawingBufferWidth);
    const height = Math.max(1, gl.drawingBufferHeight);

    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTexture);
    gl.uniform1i(u.u_imageTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTexture);
    gl.uniform1i(u.u_curveTex, 1);

    const hasLut = Boolean(s.lut3d && this.lutTexture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, hasLut ? this.lutTexture : this.dummyLutTexture);
    gl.uniform1i(u.u_lutTex, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.focusMaskTexture);
    gl.uniform1i(u.u_focusMaskTex, 3);

    gl.uniform2f(u.u_resolution, width, height);
    gl.uniform2f(u.u_texelSize, 1 / width, 1 / height);
    gl.uniform1i(u.u_showOriginal, this._showOriginal ? 1 : 0);
    gl.uniform1i(u.u_splitEnabled, this.splitEnabled ? 1 : 0);
    gl.uniform1f(u.u_splitX, this.splitX);
    gl.uniform1i(u.u_showSplitLine, this.showSplitLine ? 1 : 0);

    gl.uniform1f(u.u_temperature, s.temperature / 100);
    gl.uniform1f(u.u_tint, s.tint / 100);
    gl.uniform1f(u.u_exposure, s.exposure);
    gl.uniform1f(u.u_contrast, s.contrast / 100);
    gl.uniform1f(u.u_highlights, s.highlights / 100);
    gl.uniform1f(u.u_shadows, s.shadows / 100);
    gl.uniform1f(u.u_whites, s.whites / 100);
    gl.uniform1f(u.u_blacks, s.blacks / 100);
    gl.uniform1f(u.u_vibrance, s.vibrance / 100);
    gl.uniform1f(u.u_saturation, s.saturation / 100);
    gl.uniform1f(u.u_texture, s.texture / 100);
    gl.uniform1f(u.u_clarity, s.clarity / 100);
    gl.uniform1f(u.u_dehaze, s.dehaze / 100);

    gl.uniform1f(u.u_parametricShadows, s.parametricShadows / 100);
    gl.uniform1f(u.u_parametricDarks, s.parametricDarks / 100);
    gl.uniform1f(u.u_parametricLights, s.parametricLights / 100);
    gl.uniform1f(u.u_parametricHighlights, s.parametricHighlights / 100);

    let hasHsl = false;
    for (let i = 0; i < 8; i++) {
      const hv = (s.hslHue[i] ?? 0) / 100;
      const sv = (s.hslSaturation[i] ?? 0) / 100;
      const lv = (s.hslLuminance[i] ?? 0) / 100;
      this.hslHueBuf[i] = hv;
      this.hslSatBuf[i] = sv;
      this.hslLumBuf[i] = lv;
      if (Math.abs(hv) > 1e-4 || Math.abs(sv) > 1e-4 || Math.abs(lv) > 1e-4) {
        hasHsl = true;
      }
    }
    gl.uniform1i(u.u_hasHsl, hasHsl ? 1 : 0);
    if (hasHsl) {
      gl.uniform1fv(u.u_hslHue, this.hslHueBuf);
      gl.uniform1fv(u.u_hslSat, this.hslSatBuf);
      gl.uniform1fv(u.u_hslLum, this.hslLumBuf);
    }

    gl.uniform1f(u.u_splitShadowHue, s.splitShadowHue);
    gl.uniform1f(u.u_splitShadowSat, s.splitShadowSat / 100);
    gl.uniform1f(u.u_splitHighlightHue, s.splitHighlightHue);
    gl.uniform1f(u.u_splitHighlightSat, s.splitHighlightSat / 100);
    gl.uniform1f(u.u_splitBalance, s.splitBalance / 100);
    gl.uniform1f(u.u_colorGradeMidtoneHue, s.colorGradeMidtoneHue);
    gl.uniform1f(u.u_colorGradeMidtoneSat, s.colorGradeMidtoneSat / 100);

    gl.uniform1f(u.u_sharpening, s.sharpening / 100);
    gl.uniform1f(u.u_noiseReduction, s.noiseReduction / 100);
    gl.uniform1f(u.u_vignette, s.vignette / 100);
    gl.uniform1f(u.u_grain, s.grain / 100);
    gl.uniform1f(u.u_blur, s.blur / 100);
    gl.uniform1f(u.u_radialBlur, s.radialBlur / 100);
    gl.uniform1f(u.u_chromaticAberration, s.chromaticAberration / 100);
    gl.uniform1f(u.u_bloom, s.bloom / 100);
    gl.uniform1f(u.u_portraitBlur, s.portraitBlur / 100);
    gl.uniform1i(
      u.u_focusMode,
      s.focusMode === 'brush' ? 2 : s.focusMode === 'linear' ? 1 : 0,
    );
    gl.uniform1i(
      u.u_bokehType,
      s.bokehType === 'anamorphic' ? 2 : s.bokehType === 'lens14' ? 1 : 0,
    );
    gl.uniform1f(u.u_blurIntensity, s.blurIntensity / 100);
    gl.uniform2f(u.u_focusPos, s.focusX, s.focusY);
    gl.uniform1f(u.u_focusRadius, s.focusRadius);
    gl.uniform1f(u.u_focusAngle, s.focusAngle);
    gl.uniform1f(u.u_focusTransition, (s.focusTransition / 100) * 0.65);
    gl.uniform1f(u.u_edgeMarginTolerance, s.edgeMarginTolerance / 100);
    gl.uniform1i(u.u_invertFocusMask, s.invertFocusMask ? 1 : 0);
    gl.uniform1i(u.u_showFocusMaskOverlay, this.showFocusMaskOverlay ? 1 : 0);
    gl.uniform1f(u.u_tiltShiftLinear, s.tiltShiftLinear / 100);
    gl.uniform1f(u.u_cameraBlur, s.cameraBlur / 100);
    gl.uniform1f(u.u_zoomBlur, s.zoomBlur / 100);
    gl.uniform1f(u.u_cameraShake, s.cameraShake / 100);
    gl.uniform1f(u.u_spinBlur, s.spinBlur / 100);
    gl.uniform1f(u.u_motionBlur, s.motionBlur / 100);
    gl.uniform1f(u.u_motionAngle, s.motionAngle);
    gl.uniform1f(u.u_prismGlow, s.prismGlow / 100);

    gl.uniform1i(u.u_hasCurves, this.cachedHasActiveCurves ? 1 : 0);
    gl.uniform1i(u.u_hasLut, hasLut ? 1 : 0);
    gl.uniform1f(u.u_lutSize, s.lut3d ? s.lut3d.size : 1);
    gl.uniform1f(u.u_lutIntensity, this.lutIntensity);

    const dMin = s.lut3d ? s.lut3d.domainMin : [0, 0, 0];
    const dMax = s.lut3d ? s.lut3d.domainMax : [1, 1, 1];
    gl.uniform3f(u.u_lutDomainMin, dMin[0], dMin[1], dMin[2]);
    gl.uniform3f(u.u_lutDomainMax, dMax[0], dMax[1], dMax[2]);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  public async exportImage(
    mimeType: 'image/jpeg' | 'image/png' = 'image/jpeg',
    quality = 0.92,
    exportOptions?: ExportImageOptions,
  ): Promise<Blob> {
    if (this.disposed) {
      throw new Error('O processador WebGL já foi liberado.');
    }
    if (!this.imageLoaded || this.imageWidth <= 0 || this.imageHeight <= 0) {
      throw new Error('Nenhuma imagem carregada para exportação.');
    }
    if (this.exporting) {
      throw new Error('Uma exportação já está em andamento.');
    }

    this.exporting = true;
    const prevShowOriginal = this._showOriginal;
    const prevSplitEnabled = this.splitEnabled;
    const prevSplitX = this.splitX;
    const prevShowSplitLine = this.showSplitLine;
    const prevShowFocusOverlay = this.showFocusMaskOverlay;

    this.canvas.width = this.imageWidth;
    this.canvas.height = this.imageHeight;
    this._showOriginal = false;
    this.showFocusMaskOverlay = false;

    const useSplit = Boolean(exportOptions?.splitEnabled);
    this.splitEnabled = useSplit;
    if (exportOptions?.splitX !== undefined) {
      this.splitX = Math.min(0.9, Math.max(0.1, exportOptions.splitX));
    }
    this.showSplitLine = useSplit;

    let labelCanvas: HTMLCanvasElement | null = null;

    try {
      this.syncCurveTexture(this.currentState);
      this.syncLutTexture(this.currentState.lut3d);
      this.drawFrame();
      this.gl.flush();

      const clampedQuality = Math.min(1, Math.max(0.1, quality));
      let targetCanvas: HTMLCanvasElement = this.canvas;

      if (useSplit && exportOptions?.drawSplitLabels) {
        labelCanvas = document.createElement('canvas');
        labelCanvas.width = this.imageWidth;
        labelCanvas.height = this.imageHeight;
        const ctx = labelCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(this.canvas, 0, 0);
          const minSide = Math.min(this.imageWidth, this.imageHeight);
          const fontSize = Math.max(18, Math.round(minSide * 0.024));
          const padX = Math.round(fontSize * 0.75);
          const padY = Math.round(fontSize * 0.42);
          const margin = Math.round(minSide * 0.03);
          const pillH = fontSize + padY * 2;
          const radius = Math.round(pillH * 0.5);

          ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
          ctx.textBaseline = 'middle';

          const drawLabel = (text: string, alignRight: boolean) => {
            const metrics = ctx.measureText(text);
            const pillW = Math.round(metrics.width + padX * 2);
            const x = alignRight ? this.imageWidth - margin - pillW : margin;
            const y = this.imageHeight - margin - pillH;

            ctx.fillStyle = 'rgba(9, 9, 11, 0.72)';
            ctx.beginPath();
            ctx.roundRect(x, y, pillW, pillH, radius);
            ctx.fill();

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
            ctx.lineWidth = Math.max(1, Math.round(fontSize * 0.06));
            ctx.stroke();

            ctx.fillStyle = '#fafafa';
            ctx.fillText(text, x + padX, y + pillH / 2 + 1);
          };

          drawLabel('ANTES', false);
          drawLabel('DEPOIS', true);
          targetCanvas = labelCanvas;
        }
      }

      const blob = await new Promise<Blob>((resolve, reject) => {
        targetCanvas.toBlob(
          (result) => {
            if (result) {
              resolve(result);
            } else {
              reject(new Error('Falha ao codificar imagem exportada.'));
            }
          },
          mimeType,
          mimeType === 'image/jpeg' ? clampedQuality : undefined,
        );
      });

      return blob;
    } finally {
      if (labelCanvas) {
        labelCanvas.width = 0;
        labelCanvas.height = 0;
      }
      this.exporting = false;
      this._showOriginal = prevShowOriginal;
      this.splitEnabled = prevSplitEnabled;
      this.splitX = prevSplitX;
      this.showSplitLine = prevShowSplitLine;
      this.showFocusMaskOverlay = prevShowFocusOverlay;
      if (!this.disposed && this.imageLoaded) {
        this.applyPreviewDimensions();
        this.syncCurveTexture(this.currentState);
        this.syncLutTexture(this.currentState.lut3d);
        this.drawFrame();
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const { gl } = this;

    gl.useProgram(null);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    for (let unit = 0; unit < 4; unit++) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindTexture(gl.TEXTURE_3D, null);
    }

    if (this.imageTexture) {
      gl.deleteTexture(this.imageTexture);
      this.imageTexture = null;
    }
    if (this.curveTexture) {
      gl.deleteTexture(this.curveTexture);
      this.curveTexture = null;
    }
    if (this.lutTexture) {
      gl.deleteTexture(this.lutTexture);
      this.lutTexture = null;
    }
    if (this.dummyLutTexture) {
      gl.deleteTexture(this.dummyLutTexture);
      this.dummyLutTexture = null;
    }
    if (this.focusMaskTexture) {
      gl.deleteTexture(this.focusMaskTexture);
      this.focusMaskTexture = null;
    }
    this.focusMaskData = new Uint8Array(0);
    this.focusMaskUndoStack = [];
    if (this.vbo) {
      gl.deleteBuffer(this.vbo);
      this.vbo = null;
    }
    if (this.vao) {
      gl.deleteVertexArray(this.vao);
      this.vao = null;
    }
    if (this.program) {
      gl.deleteProgram(this.program);
      this.program = null;
    }

    gl.flush();

    this.canvas.width = 1;
    this.canvas.height = 1;

    this.cachedLutRef = null;
    this.cachedCurvesKey = '';
    this.cachedHasActiveCurves = false;
    this.imageWidth = 0;
    this.imageHeight = 0;
    this.imageLoaded = false;
  }
}
