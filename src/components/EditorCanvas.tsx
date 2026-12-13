import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { WebGLProcessor } from '../engine/webglProcessor';
import { EditState } from '../types/editor';

export interface EditorCanvasHandle {
  exportImage: (mimeType?: 'image/jpeg' | 'image/png', quality?: number) => Promise<Blob>;
  resetViewport: () => void;
}

export interface EditorCanvasProps {
  image: HTMLImageElement | ImageBitmap | null;
  editState: EditState;
  lutIntensity: number;
  onOpenPhoto?: () => void;
  onError?: (message: string) => void;
}

interface GestureState {
  mode: 'none' | 'single' | 'pinch';
  startX: number;
  startY: number;
  originPanX: number;
  originPanY: number;
  startDist: number;
  startScale: number;
  midX: number;
  midY: number;
  moved: boolean;
}

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const HOLD_DELAY_MS = 200;
const MOVE_THRESHOLD_PX = 8;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function getTouchDistance(t1: React.Touch, t2: React.Touch): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

export const EditorCanvas = forwardRef<EditorCanvasHandle, EditorCanvasProps>(
  function EditorCanvas({ image, editState, lutIntensity, onOpenPhoto, onError }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const processorRef = useRef<WebGLProcessor | null>(null);
    const holdTimerRef = useRef<number | null>(null);
    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;

    const [scale, setScale] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [showOriginal, setShowOriginal] = useState(false);

    const viewRef = useRef({ scale: 1, x: 0, y: 0 });
    viewRef.current = { scale, x: pan.x, y: pan.y };

    const gestureRef = useRef<GestureState>({
      mode: 'none',
      startX: 0,
      startY: 0,
      originPanX: 0,
      originPanY: 0,
      startDist: 1,
      startScale: 1,
      midX: 0,
      midY: 0,
      moved: false,
    });

    const clearHoldTimer = useCallback(() => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    }, []);

    const toggleOriginal = useCallback((visible: boolean) => {
      processorRef.current?.setShowOriginal(visible);
      setShowOriginal(visible);
    }, []);

    const clampPan = useCallback((nextX: number, nextY: number, nextScale: number) => {
      if (nextScale <= 1.01 || !containerRef.current) {
        return { x: 0, y: 0 };
      }
      const rect = containerRef.current.getBoundingClientRect();
      const maxX = ((nextScale - 1) * rect.width) / 2;
      const maxY = ((nextScale - 1) * rect.height) / 2;
      return {
        x: clamp(nextX, -maxX, maxX),
        y: clamp(nextY, -maxY, maxY),
      };
    }, []);

    const resetViewport = useCallback(() => {
      setScale(1);
      setPan({ x: 0, y: 0 });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        exportImage: async (mimeType = 'image/jpeg', quality = 0.95) => {
          if (!processorRef.current || !processorRef.current.hasImage()) {
            throw new Error('Abra uma foto antes de exportar.');
          }
          return processorRef.current.exportImage(mimeType, quality);
        },
        resetViewport,
      }),
      [resetViewport],
    );

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      try {
        processorRef.current = new WebGLProcessor(canvas);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao iniciar WebGL2.';
        onErrorRef.current?.(msg);
      }

      return () => {
        clearHoldTimer();
        processorRef.current?.dispose();
        processorRef.current = null;
      };
    }, [clearHoldTimer]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container || typeof ResizeObserver === 'undefined') return;

      const observer = new ResizeObserver(() => {
        const processor = processorRef.current;
        if (!processor || !processor.hasImage()) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const rect = container.getBoundingClientRect();
        const maxSide = Math.max(rect.width, rect.height, window.innerWidth, window.innerHeight);
        processor.resizePreview(Math.max(1280, Math.round(maxSide * dpr)));
        setPan((prev) => clampPan(prev.x, prev.y, viewRef.current.scale));
      });

      observer.observe(container);
      return () => observer.disconnect();
    }, [clampPan]);

    useEffect(() => {
      const processor = processorRef.current;
      if (!processor || !image) return;

      try {
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const maxScreen = Math.max(window.innerWidth, window.innerHeight);
        const previewLimit = Math.max(1280, Math.round(maxScreen * dpr));
        processor.setImage(image, previewLimit);
        resetViewport();
        toggleOriginal(false);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao carregar imagem na GPU.';
        onErrorRef.current?.(msg);
      }
    }, [image, resetViewport, toggleOriginal]);

    useEffect(() => {
      const processor = processorRef.current;
      if (!processor || !image) return;
      try {
        processor.render(editState, { showOriginal, lutIntensity });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao renderizar ajustes.';
        onErrorRef.current?.(msg);
      }
    }, [editState, image, lutIntensity, showOriginal]);

    const scheduleHoldPreview = () => {
      clearHoldTimer();
      holdTimerRef.current = window.setTimeout(() => {
        if (gestureRef.current.mode === 'single' && !gestureRef.current.moved) {
          toggleOriginal(true);
        }
      }, HOLD_DELAY_MS);
    };

    const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
      if (!image) return;

      if (e.touches.length === 2) {
        clearHoldTimer();
        toggleOriginal(false);

        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const rect = e.currentTarget.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;

        gestureRef.current = {
          mode: 'pinch',
          startX: 0,
          startY: 0,
          originPanX: viewRef.current.x,
          originPanY: viewRef.current.y,
          startDist: Math.max(1, getTouchDistance(t1, t2)),
          startScale: viewRef.current.scale,
          midX: (t1.clientX + t2.clientX) / 2 - centerX,
          midY: (t1.clientY + t2.clientY) / 2 - centerY,
          moved: true,
        };
        return;
      }

      if (e.touches.length === 1) {
        const t = e.touches[0];
        gestureRef.current = {
          mode: 'single',
          startX: t.clientX,
          startY: t.clientY,
          originPanX: viewRef.current.x,
          originPanY: viewRef.current.y,
          startDist: 1,
          startScale: viewRef.current.scale,
          midX: 0,
          midY: 0,
          moved: false,
        };
        scheduleHoldPreview();
      }
    };

    const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
      if (!image) return;
      const g = gestureRef.current;

      if (e.touches.length === 2 && g.mode === 'pinch') {
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.max(1, getTouchDistance(t1, t2));
        const nextScale = clamp(g.startScale * (dist / g.startDist), MIN_SCALE, MAX_SCALE);

        if (nextScale <= 1.01) {
          setScale(1);
          setPan({ x: 0, y: 0 });
          return;
        }

        const rect = e.currentTarget.getBoundingClientRect();
        const currentMidX = (t1.clientX + t2.clientX) / 2 - (rect.left + rect.width / 2);
        const currentMidY = (t1.clientY + t2.clientY) / 2 - (rect.top + rect.height / 2);

        const ratio = nextScale / g.startScale;
        const rawX = currentMidX - (g.midX - g.originPanX) * ratio;
        const rawY = currentMidY - (g.midY - g.originPanY) * ratio;

        setScale(nextScale);
        setPan(clampPan(rawX, rawY, nextScale));
        return;
      }

      if (e.touches.length === 1 && g.mode === 'single') {
        const t = e.touches[0];
        const dx = t.clientX - g.startX;
        const dy = t.clientY - g.startY;

        if (!g.moved && Math.hypot(dx, dy) > MOVE_THRESHOLD_PX) {
          g.moved = true;
          clearHoldTimer();
          toggleOriginal(false);
        }

        if (g.moved && viewRef.current.scale > 1.01) {
          setPan(clampPan(g.originPanX + dx, g.originPanY + dy, viewRef.current.scale));
        }
      }
    };

    const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
      clearHoldTimer();
      toggleOriginal(false);

      if (e.touches.length === 1) {
        const t = e.touches[0];
        gestureRef.current = {
          ...gestureRef.current,
          mode: 'single',
          startX: t.clientX,
          startY: t.clientY,
          originPanX: viewRef.current.x,
          originPanY: viewRef.current.y,
          moved: true,
        };
      } else if (e.touches.length === 0) {
        gestureRef.current.mode = 'none';
      }
    };

    const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!image || e.button !== 0) return;
      gestureRef.current = {
        mode: 'single',
        startX: e.clientX,
        startY: e.clientY,
        originPanX: viewRef.current.x,
        originPanY: viewRef.current.y,
        startDist: 1,
        startScale: viewRef.current.scale,
        midX: 0,
        midY: 0,
        moved: false,
      };
      scheduleHoldPreview();
    };

    const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!image || gestureRef.current.mode !== 'single') return;
      const g = gestureRef.current;
      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;

      if (!g.moved && Math.hypot(dx, dy) > MOVE_THRESHOLD_PX) {
        g.moved = true;
        clearHoldTimer();
        toggleOriginal(false);
      }

      if (g.moved && viewRef.current.scale > 1.01) {
        setPan(clampPan(g.originPanX + dx, g.originPanY + dy, viewRef.current.scale));
      }
    };

    const handleMouseUpOrLeave = () => {
      if (gestureRef.current.mode === 'none') return;
      clearHoldTimer();
      toggleOriginal(false);
      gestureRef.current.mode = 'none';
    };

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      if (!image) return;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextScale = clamp(viewRef.current.scale * factor, MIN_SCALE, MAX_SCALE);
      if (nextScale <= 1.01) {
        resetViewport();
        return;
      }
      setScale(nextScale);
      setPan(clampPan(viewRef.current.x, viewRef.current.y, nextScale));
    };

    return (
      <div
        ref={containerRef}
        className="relative flex-1 min-h-0 w-full overflow-hidden touch-none flex items-center justify-center bg-[#121214]"
        onContextMenu={(e) => e.preventDefault()}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUpOrLeave}
        onMouseLeave={handleMouseUpOrLeave}
        onWheel={handleWheel}
      >
        <div
          className={
            image
              ? 'w-full h-full flex items-center justify-center p-2 will-change-transform'
              : 'hidden'
          }
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
            transformOrigin: 'center center',
          }}
        >
          <canvas
            ref={canvasRef}
            className="max-w-full max-h-full w-auto h-auto object-contain pointer-events-none"
          />
        </div>

        {!image && (
          <button
            type="button"
            onClick={onOpenPhoto}
            className="px-4 py-2 rounded border border-zinc-800 bg-zinc-900/80 text-xs font-medium text-zinc-300 active:bg-zinc-800"
          >
            Abrir foto
          </button>
        )}

        {image && showOriginal && (
          <span className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded bg-black/75 px-2.5 py-1 text-[11px] font-medium tracking-wide text-zinc-200">
            Antes
          </span>
        )}

        {image && scale > 1.01 && (
          <button
            type="button"
            onClick={resetViewport}
            onTouchStart={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute bottom-3 right-3 rounded bg-black/75 px-2 py-1 text-[11px] tabular-nums text-zinc-300 border border-zinc-800 active:bg-zinc-900"
          >
            {scale.toFixed(1)}×
          </button>
        )}
      </div>
    );
  },
);
