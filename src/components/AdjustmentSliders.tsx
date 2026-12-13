import React, { useRef, useState } from 'react';
import { EditState, NumericEditKey } from '../types/editor';

export type HslChannelKey = 'hslHue' | 'hslSaturation' | 'hslLuminance';

export interface AdjustmentSlidersProps {
  editState: EditState;
  lutIntensity: number;
  onChange: (key: NumericEditKey, value: number) => void;
  onHslChange: (channel: HslChannelKey, bandIndex: number, value: number) => void;
  onLutIntensityChange: (intensity: number) => void;
}

type CategoryId = 'light' | 'presence' | 'hsl' | 'color' | 'detail' | 'effects';

interface SliderConfig {
  key: NumericEditKey;
  label: string;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  suffix?: string;
}

interface SliderCategory {
  id: CategoryId;
  title: string;
  includeLut?: boolean;
  isHsl?: boolean;
  sliders: ReadonlyArray<SliderConfig>;
}

const HSL_COLORS: ReadonlyArray<{ label: string; swatch: string }> = [
  { label: 'Vermelho', swatch: '#ef4444' },
  { label: 'Laranja', swatch: '#f97316' },
  { label: 'Amarelo', swatch: '#eab308' },
  { label: 'Verde', swatch: '#22c55e' },
  { label: 'Aqua', swatch: '#06b6d4' },
  { label: 'Azul', swatch: '#3b82f6' },
  { label: 'Roxo', swatch: '#a855f7' },
  { label: 'Magenta', swatch: '#ec4899' },
];

const HSL_CHANNELS: ReadonlyArray<{ key: HslChannelKey; label: string }> = [
  { key: 'hslHue', label: 'Matiz' },
  { key: 'hslSaturation', label: 'Saturação' },
  { key: 'hslLuminance', label: 'Luminância' },
];

const CATEGORIES: ReadonlyArray<SliderCategory> = [
  {
    id: 'light',
    title: 'Luz',
    sliders: [
      { key: 'exposure', label: 'Exposição', min: -5, max: 5, step: 0.05, decimals: 2 },
      { key: 'contrast', label: 'Contraste', min: -100, max: 100, step: 1 },
      { key: 'highlights', label: 'Realces', min: -100, max: 100, step: 1 },
      { key: 'shadows', label: 'Sombras', min: -100, max: 100, step: 1 },
      { key: 'whites', label: 'Brancos', min: -100, max: 100, step: 1 },
      { key: 'blacks', label: 'Pretos', min: -100, max: 100, step: 1 },
      { key: 'parametricHighlights', label: 'Curva Realces', min: -100, max: 100, step: 1 },
      { key: 'parametricLights', label: 'Curva Claros', min: -100, max: 100, step: 1 },
      { key: 'parametricDarks', label: 'Curva Escuros', min: -100, max: 100, step: 1 },
      { key: 'parametricShadows', label: 'Curva Sombras', min: -100, max: 100, step: 1 },
    ],
  },
  {
    id: 'presence',
    title: 'Presença',
    sliders: [
      { key: 'texture', label: 'Textura', min: -100, max: 100, step: 1 },
      { key: 'clarity', label: 'Clareza', min: -100, max: 100, step: 1 },
      { key: 'dehaze', label: 'Desembaçar', min: -100, max: 100, step: 1 },
      { key: 'vibrance', label: 'Vibração', min: -100, max: 100, step: 1 },
      { key: 'saturation', label: 'Saturação', min: -100, max: 100, step: 1 },
    ],
  },
  {
    id: 'hsl',
    title: 'Mistura de Cores (HSL)',
    isHsl: true,
    sliders: [],
  },
  {
    id: 'color',
    title: 'Cor / Split Toning',
    includeLut: true,
    sliders: [
      { key: 'temperature', label: 'Temperatura', min: -100, max: 100, step: 1 },
      { key: 'tint', label: 'Matiz', min: -100, max: 100, step: 1 },
      { key: 'splitShadowHue', label: 'Sombra Matiz', min: 0, max: 360, step: 1, suffix: '°' },
      { key: 'splitShadowSat', label: 'Sombra Sat.', min: 0, max: 100, step: 1 },
      { key: 'colorGradeMidtoneHue', label: 'Meio-tom Matiz', min: 0, max: 360, step: 1, suffix: '°' },
      { key: 'colorGradeMidtoneSat', label: 'Meio-tom Sat.', min: 0, max: 100, step: 1 },
      { key: 'splitHighlightHue', label: 'Realce Matiz', min: 0, max: 360, step: 1, suffix: '°' },
      { key: 'splitHighlightSat', label: 'Realce Sat.', min: 0, max: 100, step: 1 },
      { key: 'splitBalance', label: 'Equilíbrio', min: -100, max: 100, step: 1 },
    ],
  },
  {
    id: 'detail',
    title: 'Detalhe',
    sliders: [
      { key: 'sharpening', label: 'Nitidez', min: 0, max: 150, step: 1 },
      { key: 'noiseReduction', label: 'Redução de Ruído', min: 0, max: 100, step: 1 },
    ],
  },
  {
    id: 'effects',
    title: 'Efeitos',
    sliders: [
      { key: 'vignette', label: 'Vinheta', min: -100, max: 100, step: 1 },
      { key: 'grain', label: 'Granulado', min: 0, max: 100, step: 1 },
    ],
  },
];

const DOUBLE_TAP_MS = 320;

function formatValue(val: number, min: number, decimals = 0, suffix = ''): string {
  const normalized = Math.abs(val) < 1e-4 ? 0 : val;
  const fixed = decimals > 0 ? normalized.toFixed(decimals) : String(Math.round(normalized));
  const prefix = min < 0 && normalized > 0 ? '+' : '';
  return `${prefix}${fixed}${suffix}`;
}

export const AdjustmentSliders: React.FC<AdjustmentSlidersProps> = ({
  editState,
  lutIntensity,
  onChange,
  onHslChange,
  onLutIntensityChange,
}) => {
  const [activeCategory, setActiveCategory] = useState<CategoryId>('light');
  const [selectedHslBand, setSelectedHslBand] = useState(0);
  const lastTapRef = useRef<{ id: string; time: number }>({ id: '', time: 0 });

  const handleLabelTap = (id: string, resetFn: () => void) => {
    const now = performance.now();
    if (lastTapRef.current.id === id && now - lastTapRef.current.time < DOUBLE_TAP_MS) {
      lastTapRef.current = { id: '', time: 0 };
      resetFn();
      return;
    }
    lastTapRef.current = { id, time: now };
  };

  const hasLut = Boolean(editState.lut3d);
  const lutPercent = Math.round(lutIntensity * 100);
  const currentCategory = CATEGORIES.find((c) => c.id === activeCategory) ?? CATEGORIES[0];

  const isBandModified = (idx: number): boolean =>
    Math.abs(editState.hslHue[idx] ?? 0) > 1e-4 ||
    Math.abs(editState.hslSaturation[idx] ?? 0) > 1e-4 ||
    Math.abs(editState.hslLuminance[idx] ?? 0) > 1e-4;

  const isCategoryModified = (category: SliderCategory): boolean => {
    if (category.isHsl) {
      return HSL_COLORS.some((_, idx) => isBandModified(idx));
    }
    if (category.includeLut && hasLut && lutPercent > 0) return true;
    return category.sliders.some(({ key }) => Math.abs(editState[key]) > 1e-4);
  };

  return (
    <div className="flex flex-col touch-manipulation">
      <div className="sticky top-0 z-10 flex items-center gap-1.5 overflow-x-auto px-3 py-2 bg-[#121214] border-b border-zinc-800/70">
        {CATEGORIES.map((category) => {
          const isSelected = category.id === activeCategory;
          const modified = isCategoryModified(category);

          return (
            <button
              key={category.id}
              type="button"
              onClick={() => setActiveCategory(category.id)}
              className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                isSelected
                  ? 'bg-zinc-200 text-zinc-950'
                  : 'bg-zinc-900 text-zinc-400 border border-zinc-800/90 active:bg-zinc-800'
              }`}
            >
              <span>{category.title}</span>
              {modified && (
                <span
                  className={`w-1 h-1 rounded-full ${
                    isSelected ? 'bg-zinc-950' : 'bg-zinc-300'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>

      {currentCategory.isHsl ? (
        <div className="flex flex-col gap-2.5 px-3.5 py-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {HSL_COLORS.map((band, idx) => {
              const selected = idx === selectedHslBand;
              const modified = isBandModified(idx);

              return (
                <button
                  key={band.label}
                  type="button"
                  onClick={() => setSelectedHslBand(idx)}
                  className={`shrink-0 flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] transition-colors ${
                    selected
                      ? 'border-zinc-300 bg-zinc-800 text-zinc-100 font-medium'
                      : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 active:bg-zinc-800'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: band.swatch }}
                  />
                  <span>{band.label}</span>
                  {modified && <span className="w-1 h-1 rounded-full bg-zinc-200" />}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-2">
            {HSL_CHANNELS.map(({ key, label }) => {
              const value = editState[key][selectedHslBand] ?? 0;
              const isModified = Math.abs(value) > 1e-4;
              const tapId = `${key}-${selectedHslBand}`;

              return (
                <div key={key} className="grid grid-cols-[7.25rem_1fr_3rem] items-center gap-2.5">
                  <button
                    type="button"
                    onPointerUp={() =>
                      handleLabelTap(tapId, () => onHslChange(key, selectedHslBand, 0))
                    }
                    onDoubleClick={() => {
                      lastTapRef.current = { id: '', time: 0 };
                      onHslChange(key, selectedHslBand, 0);
                    }}
                    className={`text-left text-xs truncate py-0.5 ${
                      isModified ? 'text-zinc-100 font-medium' : 'text-zinc-400'
                    }`}
                  >
                    {label}
                  </button>

                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={value}
                    aria-label={`${HSL_COLORS[selectedHslBand].label} ${label}`}
                    onChange={(e) =>
                      onHslChange(key, selectedHslBand, Number.parseFloat(e.target.value))
                    }
                    className="w-full h-1.5 accent-zinc-200 bg-zinc-800 rounded-lg cursor-pointer"
                  />

                  <span className="text-right text-xs tabular-nums text-zinc-400">
                    {formatValue(value, -100)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 px-3.5 py-2.5">
          {currentCategory.sliders.map(({ key, label, min, max, step, decimals, suffix }) => {
            const value = editState[key];
            const isModified = Math.abs(value) > 1e-4;

            return (
              <div key={key} className="grid grid-cols-[7.25rem_1fr_3rem] items-center gap-2.5">
                <button
                  type="button"
                  onPointerUp={() => handleLabelTap(key, () => onChange(key, 0))}
                  onDoubleClick={() => {
                    lastTapRef.current = { id: '', time: 0 };
                    onChange(key, 0);
                  }}
                  className={`text-left text-xs truncate py-0.5 ${
                    isModified ? 'text-zinc-100 font-medium' : 'text-zinc-400'
                  }`}
                >
                  {label}
                </button>

                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={value}
                  aria-label={label}
                  onChange={(e) => onChange(key, Number.parseFloat(e.target.value))}
                  className="w-full h-1.5 accent-zinc-200 bg-zinc-800 rounded-lg cursor-pointer"
                />

                <span className="text-right text-xs tabular-nums text-zinc-400">
                  {formatValue(value, min, decimals, suffix)}
                </span>
              </div>
            );
          })}

          {currentCategory.includeLut && (
            <div
              className={`grid grid-cols-[7.25rem_1fr_3rem] items-center gap-2.5 ${
                hasLut ? 'opacity-100' : 'opacity-45'
              }`}
            >
              <button
                type="button"
                onPointerUp={() => handleLabelTap('lutIntensity', () => onLutIntensityChange(0))}
                onDoubleClick={() => {
                  lastTapRef.current = { id: '', time: 0 };
                  onLutIntensityChange(0);
                }}
                className={`text-left text-xs truncate py-0.5 ${
                  hasLut && lutPercent > 0 ? 'text-zinc-100 font-medium' : 'text-zinc-400'
                }`}
              >
                Intensidade da LUT
              </button>

              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={lutIntensity}
                disabled={!hasLut}
                aria-label="Intensidade da LUT"
                onChange={(e) => onLutIntensityChange(Number.parseFloat(e.target.value))}
                className="w-full h-1.5 accent-zinc-200 bg-zinc-800 rounded-lg cursor-pointer disabled:cursor-not-allowed"
              />

              <span className="text-right text-xs tabular-nums text-zinc-400">{lutPercent}%</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
