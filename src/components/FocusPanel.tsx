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
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 flex flex-col gap-1.5 px-3.5 py-2 border-b border-zinc-900">
        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-zinc-900 border border-zinc-800/80">
          {FOCUS_MODES.map((m) => {
            const selected = editState.focusMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onFocusModeChange(m.id)}
                className={`py-1 rounded-md text-[11px] font-medium transition-colors ${
                  selected
                    ? 'bg-amber-500 text-zinc-950 font-semibold'
                    : 'text-zinc-400 active:text-zinc-100'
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
                onClick={() => onBokehTypeChange(b.id)}
                className={`py-1 px-2 rounded-full text-[11px] font-medium border transition-colors ${
                  selected
                    ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800/80 active:bg-zinc-800'
                }`}
              >
                {b.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2 flex flex-col gap-1.5">
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-zinc-900/90 border border-zinc-800/80 shrink-0">
          <button
            type="button"
            onClick={() => onInvertMaskChange(false)}
            className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors ${
              !editState.invertFocusMask
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 active:text-zinc-200'
            }`}
          >
            Manter Área Focada
          </button>
          <button
            type="button"
            onClick={() => onInvertMaskChange(true)}
            className={`py-1.5 px-2 rounded-md text-[11px] font-medium transition-colors ${
              editState.invertFocusMask
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 active:text-zinc-200'
            }`}
          >
            Desfocar Área Marcada
          </button>
        </div>

        {isBrush && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap py-1 shrink-0">
            <button
              type="button"
              onClick={() => onBrushEraseChange(false)}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border ${
                !brushErase
                  ? 'bg-amber-500 text-zinc-950 border-amber-400'
                  : 'bg-zinc-900 text-zinc-300 border-zinc-800'
              }`}
            >
              <Paintbrush className="w-3.5 h-3.5" />
              <span>Pintar</span>
            </button>

            <button
              type="button"
              onClick={() => onBrushEraseChange(true)}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border ${
                brushErase
                  ? 'bg-amber-500 text-zinc-950 border-amber-400'
                  : 'bg-zinc-900 text-zinc-300 border-zinc-800'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>Borracha</span>
            </button>

            <button
              type="button"
              disabled={!canUndoMask}
              onClick={onUndoMask}
              className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-zinc-900 text-zinc-300 border border-zinc-800 active:bg-zinc-800 disabled:opacity-40"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Desfazer</span>
            </button>

            <button
              type="button"
              onClick={onClearMask}
              className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-zinc-900 text-red-300 border border-zinc-800 active:bg-zinc-800"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpar</span>
            </button>

            <button
              type="button"
              onClick={() => onShowMaskOverlayChange(!showMaskOverlay)}
              className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border ${
                showMaskOverlay
                  ? 'bg-red-500/20 text-red-300 border-red-500/50'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-800'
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
