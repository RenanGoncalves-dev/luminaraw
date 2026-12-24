import { Eraser, Eye, EyeOff, Paintbrush, RotateCcw, Trash2 } from 'lucide-react';
import React from 'react';
import { BokehType, EditState, FocusMode, NumericEditKey } from '../types/editor';
import { SafeSlider } from './AdjustmentSliders';

export interface FocusPanelProps {
  editState: EditState;
  brushRadius: number;
  brushErase: boolean;
  showMaskOverlay: boolean;
  canUndoMask: boolean;
  onChange: (key: NumericEditKey, value: number) => void;
  onFocusModeChange: (mode: FocusMode) => void;
  onBokehTypeChange: (type: BokehType) => void;
  onInvertMaskChange: (invert: boolean) => void;
  onBrushRadiusChange: (radius: number) => void;
  onBrushEraseChange: (erase: boolean) => void;
  onShowMaskOverlayChange: (show: boolean) => void;
  onUndoMask: () => void;
  onClearMask: () => void;
}

const FOCUS_MODES: ReadonlyArray<{ id: FocusMode; label: string }> = [
  { id: 'radial', label: 'Radial' },
  { id: 'linear', label: 'Linear' },
  { id: 'brush', label: 'Pincel' },
];

const BOKEH_TYPES: ReadonlyArray<{ id: BokehType; label: string }> = [
  { id: 'gaussian', label: 'Suave' },
  { id: 'lens14', label: 'Lente f/1.4' },
  { id: 'anamorphic', label: 'Anamórfico' },
];

export const FocusPanel: React.FC<FocusPanelProps> = ({
  editState,
  brushRadius,
  brushErase,
  showMaskOverlay,
  canUndoMask,
  onChange,
  onFocusModeChange,
  onBokehTypeChange,
  onInvertMaskChange,
  onBrushRadiusChange,
  onBrushEraseChange,
  onShowMaskOverlayChange,
  onUndoMask,
  onClearMask,
}) => {
  const isBrush = editState.focusMode === 'brush';
  const isLinear = editState.focusMode === 'linear';

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0B0C0A]">
      <div className="shrink-0 flex flex-col gap-2 px-3.5 py-2.5 border-b border-[#232520]">
        <div className="grid grid-cols-3 border border-[#232520] bg-[#11120F]">
          {FOCUS_MODES.map((m, idx) => {
            const selected = editState.focusMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onFocusModeChange(m.id)}
                className={`py-1.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#FFB800] ${
                  idx > 0 ? 'border-l border-[#232520]' : ''
                } ${
                  selected
                    ? 'bg-[#FFB800] text-[#0B0C0A] font-semibold'
                    : 'text-[#9B9D96] hover:text-[#F0F0EC] hover:bg-[#181A15]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-3 gap-1">
          {BOKEH_TYPES.map((b) => {
            const selected = editState.bokehType === b.id;
            return (
              <button
                key={b.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onBokehTypeChange(b.id)}
                className={`py-1.5 px-2 text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                  selected
                    ? 'bg-[#F0F0EC] text-[#0B0C0A] border-[#F0F0EC]'
                    : 'bg-[#11120F] text-[#9B9D96] border-[#232520] hover:text-[#F0F0EC] hover:border-[#32352D]'
                }`}
              >
                {b.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2.5 flex flex-col gap-2">
        <div className="grid grid-cols-2 border border-[#232520] bg-[#11120F] shrink-0">
          <button
            type="button"
            aria-pressed={!editState.invertFocusMask}
            onClick={() => onInvertMaskChange(false)}
            className={`py-1.5 px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#FFB800] ${
              !editState.invertFocusMask
                ? 'bg-[#181A15] text-[#F0F0EC] border-b border-[#FFB800]'
                : 'text-[#9B9D96] hover:text-[#F0F0EC]'
            }`}
          >
            Manter Área Focada
          </button>
          <button
            type="button"
            aria-pressed={editState.invertFocusMask}
            onClick={() => onInvertMaskChange(true)}
            className={`py-1.5 px-2 text-[11px] font-medium border-l border-[#232520] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#FFB800] ${
              editState.invertFocusMask
                ? 'bg-[#181A15] text-[#F0F0EC] border-b border-[#FFB800]'
                : 'text-[#9B9D96] hover:text-[#F0F0EC]'
            }`}
          >
            Desfocar Área Marcada
          </button>
        </div>

        {isBrush && (
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap py-0.5 shrink-0">
            <button
              type="button"
              aria-pressed={!brushErase}
              onClick={() => onBrushEraseChange(false)}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                !brushErase
                  ? 'bg-[#FFB800] text-[#0B0C0A] border-[#FFB800]'
                  : 'bg-[#11120F] text-[#9B9D96] border-[#232520] hover:text-[#F0F0EC]'
              }`}
            >
              <Paintbrush className="w-3.5 h-3.5" />
              <span>Pintar</span>
            </button>

            <button
              type="button"
              aria-pressed={brushErase}
              onClick={() => onBrushEraseChange(true)}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                brushErase
                  ? 'bg-[#FFB800] text-[#0B0C0A] border-[#FFB800]'
                  : 'bg-[#11120F] text-[#9B9D96] border-[#232520] hover:text-[#F0F0EC]'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>Borracha</span>
            </button>

            <button
              type="button"
              disabled={!canUndoMask}
              onClick={onUndoMask}
              className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#11120F] text-[#F0F0EC] border border-[#232520] hover:border-[#32352D] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Desfazer</span>
            </button>

            <button
              type="button"
              onClick={onClearMask}
              className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-[#11120F] text-[#FF4D42] border border-[#232520] hover:border-[#FF4D42]/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpar</span>
            </button>

            <button
              type="button"
              aria-pressed={showMaskOverlay}
              onClick={() => onShowMaskOverlayChange(!showMaskOverlay)}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                showMaskOverlay
                  ? 'bg-[#FF4D42]/15 text-[#FF4D42] border-[#FF4D42]/60'
                  : 'bg-[#11120F] text-[#9B9D96] border-[#232520] hover:text-[#F0F0EC]'
              }`}
            >
              {showMaskOverlay ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
              <span>Máscara</span>
            </button>
          </div>
        )}

        <SafeSlider
          label="Intensidade do Desfoque"
          value={editState.blurIntensity}
          min={0}
          max={100}
          step={1}
          onChange={(next) => onChange('blurIntensity', next)}
          onReset={() => onChange('blurIntensity', 0)}
        />

        <SafeSlider
          label="Margem de Erro (Bordas)"
          value={editState.edgeMarginTolerance}
          min={0}
          max={100}
          step={1}
          defaultValue={50}
          onChange={(next) => onChange('edgeMarginTolerance', next)}
          onReset={() => onChange('edgeMarginTolerance', 50)}
        />

        {isBrush ? (
          <SafeSlider
            label="Tamanho do Pincel"
            value={Math.round(brushRadius * 100)}
            min={2}
            max={25}
            step={1}
            defaultValue={8}
            onChange={(next) => onBrushRadiusChange(next / 100)}
            onReset={() => onBrushRadiusChange(0.08)}
          />
        ) : (
          <>
            <SafeSlider
              label="Tamanho da Área"
              value={editState.focusRadius}
              min={0.05}
              max={0.85}
              step={0.02}
              defaultValue={0.3}
              decimals={2}
              onChange={(next) => onChange('focusRadius', next)}
              onReset={() => onChange('focusRadius', 0.3)}
            />

            <SafeSlider
              label="Suavização / Transição"
              value={editState.focusTransition}
              min={5}
              max={100}
              step={1}
              defaultValue={35}
              onChange={(next) => onChange('focusTransition', next)}
              onReset={() => onChange('focusTransition', 35)}
            />

            {isLinear && (
              <SafeSlider
                label="Ângulo Linear"
                value={editState.focusAngle}
                min={-90}
                max={90}
                step={1}
                suffix="°"
                onChange={(next) => onChange('focusAngle', next)}
                onReset={() => onChange('focusAngle', 0)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
};
