import { Minus, Plus, RotateCcw } from 'lucide-react';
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

type CategoryId = 'light' | 'color' | 'detail' | 'hsl' | 'portrait' | 'camera' | 'effects';

interface SliderConfig {
  key: NumericEditKey;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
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
    id: 'color',
    title: 'Cor',
    includeLut: true,
    sliders: [
      { key: 'temperature', label: 'Temperatura', min: -100, max: 100, step: 1 },
      { key: 'tint', label: 'Matiz', min: -100, max: 100, step: 1 },
      { key: 'vibrance', label: 'Vibração', min: -100, max: 100, step: 1 },
      { key: 'saturation', label: 'Saturação', min: -100, max: 100, step: 1 },
      { key: 'splitShadowHue', label: 'Sombra Matiz', min: 0, max: 360, step: 1, suffix: '°' },
      { key: 'splitShadowSat', label: 'Sombra Saturação', min: 0, max: 100, step: 1 },
      { key: 'colorGradeMidtoneHue', label: 'Meio-tom Matiz', min: 0, max: 360, step: 1, suffix: '°' },
      { key: 'colorGradeMidtoneSat', label: 'Meio-tom Saturação', min: 0, max: 100, step: 1 },
      { key: 'splitHighlightHue', label: 'Realce Matiz', min: 0, max: 360, step: 1, suffix: '°' },
      { key: 'splitHighlightSat', label: 'Realce Saturação', min: 0, max: 100, step: 1 },
      { key: 'splitBalance', label: 'Equilíbrio de Cor', min: -100, max: 100, step: 1 },
    ],
  },
  {
    id: 'detail',
    title: 'Detalhe',
    sliders: [
      { key: 'texture', label: 'Textura', min: -100, max: 100, step: 1 },
      { key: 'clarity', label: 'Clareza', min: -100, max: 100, step: 1 },
      { key: 'sharpening', label: 'Nitidez', min: 0, max: 150, step: 1 },
      { key: 'noiseReduction', label: 'Redução de Ruído', min: 0, max: 100, step: 1 },
    ],
  },
  {
    id: 'hsl',
    title: 'HSL',
    isHsl: true,
    sliders: [],
  },
  {
    id: 'portrait',
    title: 'Retrato/Foco',
    sliders: [
      { key: 'portraitBlur', label: 'Desfoque de Fundo', min: 0, max: 100, step: 1 },
      {
        key: 'focusRadius',
        label: 'Raio do Foco',
        min: 0.1,
        max: 0.8,
        step: 0.02,
        defaultValue: 0.3,
        decimals: 2,
      },
      { key: 'tiltShiftLinear', label: 'Tilt-Shift Linear', min: 0, max: 100, step: 1 },
    ],
  },
  {
    id: 'camera',
    title: 'Câmera',
    sliders: [
      { key: 'cameraBlur', label: 'Camera Blur', min: 0, max: 100, step: 1 },
      { key: 'zoomBlur', label: 'Zoom Blur', min: 0, max: 100, step: 1 },
      { key: 'cameraShake', label: 'Camera Shake', min: 0, max: 100, step: 1 },
      { key: 'spinBlur', label: 'Spin Blur', min: 0, max: 100, step: 1 },
      { key: 'motionBlur', label: 'Motion Blur', min: 0, max: 100, step: 1 },
      { key: 'motionAngle', label: 'Ângulo Motion', min: 0, max: 360, step: 1, suffix: '°' },
      { key: 'prismGlow', label: 'Prisma / Halation', min: 0, max: 100, step: 1 },
    ],
  },
  {
    id: 'effects',
    title: 'Efeitos',
    sliders: [
      { key: 'blur', label: 'Desfoque', min: 0, max: 100, step: 1 },
      { key: 'radialBlur', label: 'Desfoque Radial', min: 0, max: 100, step: 1 },
      { key: 'chromaticAberration', label: 'Aberração Cromática', min: 0, max: 100, step: 1 },
      { key: 'bloom', label: 'Brilho / Bloom', min: 0, max: 100, step: 1 },
      { key: 'dehaze', label: 'Desembaçar', min: -100, max: 100, step: 1 },
      { key: 'vignette', label: 'Vinheta', min: -100, max: 100, step: 1 },
      { key: 'grain', label: 'Granulado', min: 0, max: 100, step: 1 },
    ],
  },
];

const DOUBLE_TAP_MS = 320;
const DRAG_THRESHOLD_PX = 4;

function clampAndStep(value: number, min: number, max: number, step: number, decimals = 0): number {
  const clamped = Math.min(max, Math.max(min, value));
  const stepped = Math.round((clamped - min) / step) * step + min;
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(stepped * factor) / factor;
  return Math.min(max, Math.max(min, Math.abs(rounded) < 1e-6 ? 0 : rounded));
}

function formatValue(val: number, min: number, decimals = 0, suffix = ''): string {
  const normalized = Math.abs(val) < 1e-4 ? 0 : val;
  const fixed = decimals > 0 ? normalized.toFixed(decimals) : String(Math.round(normalized));
  const prefix = min < 0 && normalized > 0 ? '+' : '';
  return `${prefix}${fixed}${suffix}`;
}

export interface SafeSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  decimals?: number;
  suffix?: string;
  disabled?: boolean;
  displayValue?: string;
  onChange: (nextValue: number) => void;
  onReset: () => void;
}

export const SafeSlider: React.FC<SafeSliderProps> = ({
  label,
  value,
  min,
  max,
  step,
  defaultValue = 0,
  decimals = 0,
  suffix = '',
  disabled = false,
  displayValue,
  onChange,
  onReset,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<number>(0);
  const [dragging, setDragging] = useState(false);

  const gestureRef = useRef<{
    status: 'none' | 'pending' | 'dragging' | 'ignored';
    pointerId: number;
    startX: number;
    startY: number;
    startValue: number;
    trackWidth: number;
  }>({
    status: 'none',
    pointerId: -1,
    startX: 0,
    startY: 0,
    startValue: 0,
    trackWidth: 1,
  });

  const isModified = Math.abs(value - defaultValue) > 1e-4;
  const span = Math.max(max - min, 1e-5);
  const percent = Math.min(100, Math.max(0, ((value - min) / span) * 100));
  const zeroPercent = min < 0 && max > 0 ? ((0 - min) / span) * 100 : 0;

  const handleLabelTap = () => {
    if (disabled) return;
    const now = performance.now();
    if (now - lastTapRef.current < DOUBLE_TAP_MS) {
      lastTapRef.current = 0;
      onReset();
      return;
    }
    lastTapRef.current = now;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const width = trackRef.current?.getBoundingClientRect().width ?? 1;
    gestureRef.current = {
      status: 'pending',
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startValue: value,
      trackWidth: Math.max(width, 1),
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g.status === 'none' || g.status === 'ignored' || e.pointerId !== g.pointerId) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;

    if (g.status === 'pending') {
      if (Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dy) > DRAG_THRESHOLD_PX) {
        g.status = 'ignored';
        return;
      }
      if (Math.abs(dx) > DRAG_THRESHOLD_PX) {
        g.status = 'dragging';
        setDragging(true);
        try {
          trackRef.current?.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture failure
        }
      } else {
        return;
      }
    }

    if (g.status === 'dragging') {
      const effectiveDx = dx - Math.sign(dx) * DRAG_THRESHOLD_PX;
      const deltaValue = (effectiveDx / g.trackWidth) * span;
      const next = clampAndStep(g.startValue + deltaValue, min, max, step, decimals);
      if (Math.abs(next - value) > 1e-6) {
        onChange(next);
      }
    }
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (e.pointerId !== g.pointerId) return;
    if (g.status === 'dragging') {
      try {
        if (trackRef.current?.hasPointerCapture(e.pointerId)) {
          trackRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
    }
    g.status = 'none';
    setDragging(false);
  };

  const nudge = (direction: -1 | 1, multiplier = 1) => {
    if (disabled) return;
    const next = clampAndStep(value + direction * step * multiplier, min, max, step, decimals);
    onChange(next);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const mult = e.shiftKey ? 10 : 1;
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        e.preventDefault();
        nudge(-1, mult);
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        e.preventDefault();
        nudge(1, mult);
        break;
      case 'Home':
        e.preventDefault();
        onChange(min);
        break;
      case 'End':
        e.preventDefault();
        onChange(max);
        break;
      case 'Backspace':
      case 'Delete':
        e.preventDefault();
        onReset();
        break;
    }
  };

  return (
    <div className={`flex flex-col ${disabled ? 'opacity-40' : ''}`}>
      <div className="flex items-center justify-between gap-2 min-h-[26px]">
        <button
          type="button"
          disabled={disabled}
          onPointerUp={handleLabelTap}
          onDoubleClick={() => {
            if (disabled) return;
            lastTapRef.current = 0;
            onReset();
          }}
          className={`text-left text-[11px] py-0.5 truncate focus-visible:outline-none focus-visible:text-[#FFB800] ${
            isModified ? 'text-[#F0F0EC] font-medium' : 'text-[#9B9D96]'
          }`}
        >
          {label}
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {isModified && !disabled && (
            <button
              type="button"
              onClick={onReset}
              aria-label={`Desfazer ${label}`}
              className="w-6 h-6 flex items-center justify-center text-[#9B9D96] hover:text-[#FFB800] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
          <span
            className={`min-w-[2.75rem] text-right text-[11px] tabular-nums ${
              isModified ? 'text-[#FFB800] font-semibold' : 'text-[#6E7068]'
            }`}
          >
            {displayValue ?? formatValue(value, min, decimals, suffix)}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={disabled || value <= min + 1e-6}
          onClick={() => nudge(-1)}
          aria-label={`Diminuir ${label}`}
          className="w-7 h-7 flex items-center justify-center text-[#6E7068] hover:text-[#F0F0EC] hover:bg-[#181A15] disabled:opacity-25 shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
        >
          <Minus className="w-3 h-3" />
        </button>

        <div
          ref={trackRef}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-disabled={disabled}
          onKeyDown={handleKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishGesture}
          onPointerCancel={finishGesture}
          className="relative flex-1 h-8 touch-pan-y flex items-center cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] group"
        >
          <div className="w-full h-[2px] bg-[#232520] relative">
            {min < 0 && max > 0 && (
              <div
                className="absolute top-1/2 -translate-y-1/2 w-[1px] h-2.5 bg-[#6E7068]"
                style={{ left: `${zeroPercent}%` }}
              />
            )}
            {min < 0 && max > 0 ? (
              <div
                className="absolute top-0 bottom-0 bg-[#FFB800]"
                style={{
                  left: `${Math.min(percent, zeroPercent)}%`,
                  width: `${Math.abs(percent - zeroPercent)}%`,
                }}
              />
            ) : (
              <div
                className="absolute top-0 bottom-0 left-0 bg-[#FFB800]"
                style={{ width: `${percent}%` }}
              />
            )}
          </div>

          <div
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-4 border border-[#0B0C0A] pointer-events-none transition-colors ${
              dragging
                ? 'bg-[#FFB800]'
                : isModified
                  ? 'bg-[#F0F0EC] group-focus-visible:bg-[#FFB800]'
                  : 'bg-[#9B9D96] group-hover:bg-[#F0F0EC] group-focus-visible:bg-[#FFB800]'
            }`}
            style={{ left: `${percent}%` }}
          />
        </div>

        <button
          type="button"
          disabled={disabled || value >= max - 1e-6}
          onClick={() => nudge(1)}
          aria-label={`Aumentar ${label}`}
          className="w-7 h-7 flex items-center justify-center text-[#6E7068] hover:text-[#F0F0EC] hover:bg-[#181A15] disabled:opacity-25 shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};

export const AdjustmentSliders: React.FC<AdjustmentSlidersProps> = ({
  editState,
  lutIntensity,
  onChange,
  onHslChange,
  onLutIntensityChange,
}) => {
  const [activeCategory, setActiveCategory] = useState<CategoryId>('light');
  const [selectedHslBand, setSelectedHslBand] = useState(0);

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
    return category.sliders.some(
      ({ key, defaultValue = 0 }) => Math.abs(editState[key] - defaultValue) > 1e-4,
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0B0C0A]">
      <div className="shrink-0 flex items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap px-3 py-2 border-b border-[#232520]">
        {CATEGORIES.map((category) => {
          const isSelected = category.id === activeCategory;
          const modified = isCategoryModified(category);

          return (
            <button
              key={category.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setActiveCategory(category.id)}
              className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                isSelected
                  ? 'bg-[#F0F0EC] text-[#0B0C0A] border-[#F0F0EC]'
                  : 'bg-[#11120F] text-[#9B9D96] border-[#232520] hover:text-[#F0F0EC] hover:border-[#32352D]'
              }`}
            >
              <span>{category.title}</span>
              {modified && (
                <span
                  className={`w-1.5 h-1.5 ${
                    isSelected ? 'bg-[#0B0C0A]' : 'bg-[#FFB800]'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2">
        {currentCategory.isHsl ? (
          <div className="flex flex-col gap-2">
            <div className="flex overflow-x-auto no-scrollbar whitespace-nowrap gap-1 pb-1">
              {HSL_COLORS.map((band, idx) => {
                const selected = idx === selectedHslBand;
                const modified = isBandModified(idx);

                return (
                  <button
                    key={band.label}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSelectedHslBand(idx)}
                    className={`shrink-0 flex items-center gap-1.5 px-2 py-1 border text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                      selected
                        ? 'border-[#FFB800] bg-[#181A15] text-[#F0F0EC] font-medium'
                        : 'border-[#232520] bg-[#11120F] text-[#9B9D96] hover:text-[#F0F0EC]'
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 shrink-0"
                      style={{ backgroundColor: band.swatch }}
                    />
                    <span>{band.label}</span>
                    {modified && <span className="w-1 h-1 bg-[#FFB800]" />}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-1">
              {HSL_CHANNELS.map(({ key, label }) => {
                const value = editState[key][selectedHslBand] ?? 0;
                return (
                  <SafeSlider
                    key={`${key}-${selectedHslBand}`}
                    label={label}
                    value={value}
                    min={-100}
                    max={100}
                    step={1}
                    onChange={(next) => onHslChange(key, selectedHslBand, next)}
                    onReset={() => onHslChange(key, selectedHslBand, 0)}
                  />
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1 pb-1">
            {currentCategory.includeLut && (
              <SafeSlider
                label="Intensidade da LUT"
                value={lutIntensity}
                min={0}
                max={1}
                step={0.01}
                decimals={2}
                disabled={!hasLut}
                displayValue={`${lutPercent}%`}
                onChange={onLutIntensityChange}
                onReset={() => onLutIntensityChange(0)}
              />
            )}

            {currentCategory.sliders.map(
              ({ key, label, min, max, step, defaultValue = 0, decimals, suffix }) => (
                <SafeSlider
                  key={key}
                  label={label}
                  value={editState[key]}
                  min={min}
                  max={max}
                  step={step}
                  defaultValue={defaultValue}
                  decimals={decimals}
                  suffix={suffix}
                  onChange={(next) => onChange(key, next)}
                  onReset={() => onChange(key, defaultValue)}
                />
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
};
