import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ExportImageOptions, WebGLProcessor } from '../engine/webglProcessor';
import { EditState } from '../types/editor';

export interface EditorCanvasHandle {
  exportImage: (
    mimeType?: 'image/jpeg' | 'image/png',
    quality?: number,
    options?: ExportImageOptions,
  ) => Promise<Blob>;
  resetViewport: () => void;
  clearFocusMask: (fillValue?: number) => void;
  undoFocusMaskStroke: () => boolean;
  canUndoFocusMask: () => boolean;
}

export interface EditorCanvasProps {
  image: HTMLImageElement | ImageBitmap | null;
  editState: EditState;
  lutIntensity: number;
  splitEnabled?: boolean;
  splitX?: number;
  focusTabActive?: boolean;
  brushRadius?: number;
  brushErase?: boolean;
  showFocusMaskOverlay?: boolean;
  onSplitXChange?: (nextX: number) => void;
  onFocusChange?: (focusX: number, focusY: number) => void;
  onMaskChange?: (canUndo: boolean) => void;
  onOpenPhoto?: () => void;
  onError?: (message: string) => void;
}

interface GestureState {
  mode: 'none' | 'single' | 'pinch' | 'split' | 'brush' | 'focus';
  startX: number;
  startY: number;
  originPanX: number;
  originPanY: number;
  startDist: number;
  startScale: number;
  midX: number;
  midY: number;
  moved: boolean;
  heldOriginal: boolean;
}

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const HOLD_DELAY_MS = 220;
const MOVE_THRESHOLD_PX = 8;
const FOCUS_RING_HIDE_MS = 1000;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function getTouchDistance(t1: React.Touch, t2: React.Touch): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

export const EditorCanvas = forwardRef<EditorCanvasHandle, EditorCanvasProps>(
  function EditorCanvas(
    {
      image,
      editState,
      lutIntensity,
      splitEnabled = false,
      splitX = 0.5,
      focusTabActive = false,
      brushRadius = 0.08,
      brushErase = false,
      showFocusMaskOverlay = false,
      onSplitXChange,
      onFocusChange,
      onMaskChange,
      onOpenPhoto,
      onError,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const processorRef = useRef<WebGLProcessor | null>(null);
    const holdTimerRef = useRef<number | null>(null);
    const focusTimerRef = useRef<number | null>(null);
    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;

    const [scale, setScale] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [showOriginal, setShowOriginal] = useState(false);
    const [focusVisible, setFocusVisible] = useState(false);
    const [brushCursor, setBrushCursor] = useState<{ x: number; y: number } | null>(null);
    const [canvasDims, setCanvasDims] = useState({ width: 0, height: 0 });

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
      heldOriginal: false,
    });

    const clearHoldTimer = useCallback(() => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    }, []);

    const clearFocusTimer = useCallback(() => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
    }, []);

    const revealFocusRing = useCallback(() => {
      setFocusVisible(true);
      clearFocusTimer();
      focusTimerRef.current = window.setTimeout(() => {
        setFocusVisible(false);
        focusTimerRef.current = null;
      }, FOCUS_RING_HIDE_MS);
    }, [clearFocusTimer]);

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
        exportImage: async (mimeType = 'image/jpeg', quality = 0.95, exportOptions) => {
          if (!processorRef.current || !processorRef.current.hasImage()) {
            throw new Error('Abra uma foto antes de exportar.');
          }
          return processorRef.current.exportImage(mimeType, quality, exportOptions);
        },
        resetViewport,
        clearFocusMask: (fillValue = 0) => {
          processorRef.current?.clearFocusMask(fillValue);
          onMaskChange?.(processorRef.current?.canUndoFocusMask() ?? false);
        },
        undoFocusMaskStroke: () => {
          const undone = processorRef.current?.undoFocusMaskStroke() ?? false;
          onMaskChange?.(processorRef.current?.canUndoFocusMask() ?? false);
          return undone;
        },
        canUndoFocusMask: () => processorRef.current?.canUndoFocusMask() ?? false,
      }),
      [onMaskChange, resetViewport],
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
        clearFocusTimer();
        processorRef.current?.dispose();
        processorRef.current = null;
      };
    }, [clearFocusTimer, clearHoldTimer]);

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
        if (canvasRef.current) {
          const cRect = canvasRef.current.getBoundingClientRect();
          setCanvasDims({ width: cRect.width, height: cRect.height });
        }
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
        onMaskChange?.(false);
        window.requestAnimationFrame(() => {
          if (canvasRef.current) {
            const cRect = canvasRef.current.getBoundingClientRect();
            setCanvasDims({ width: cRect.width, height: cRect.height });
          }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao carregar imagem na GPU.';
        onErrorRef.current?.(msg);
      }
    }, [image, onMaskChange, resetViewport, toggleOriginal]);

    useEffect(() => {
      const processor = processorRef.current;
      if (!processor || !image) return;
      try {
        processor.render(editState, {
          showOriginal,
          lutIntensity,
          splitEnabled,
          splitX,
          showSplitLine: splitEnabled,
          showFocusMaskOverlay: focusTabActive && showFocusMaskOverlay,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao renderizar ajustes.';
        onErrorRef.current?.(msg);
      }
    }, [
      editState,
      focusTabActive,
      image,
      lutIntensity,
      showFocusMaskOverlay,
      showOriginal,
      splitEnabled,
      splitX,
    ]);

    const isBrushMode = focusTabActive && editState.focusMode === 'brush' && !splitEnabled;
    const isSelectiveFocusActive =
      !isBrushMode &&
      (focusTabActive ||
        editState.blurIntensity > 0.5 ||
        editState.portraitBlur > 0.5 ||
        editState.tiltShiftLinear > 0.5);

    const getCanvasNormalizedCoords = (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: clamp((clientX - rect.left) / rect.width, 0, 1),
        y: clamp((clientY - rect.top) / rect.height, 0, 1),
        rect,
      };
    };

    const isNearSplitHandle = (clientX: number): boolean => {
      if (!splitEnabled || !canvasRef.current) return false;
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0) return false;
      const splitPixelX = rect.left + rect.width * splitX;
      return Math.abs(clientX - splitPixelX) <= 28 || viewRef.current.scale <= 1.01;
    };

    const updateSplitFromClientX = (clientX: number) => {
      if (!onSplitXChange || !canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      onSplitXChange(clamp((clientX - rect.left) / rect.width, 0.1, 0.9));
    };

    const applyBrushAt = (clientX: number, clientY: number, beginStroke: boolean) => {
      const coords = getCanvasNormalizedCoords(clientX, clientY);
      if (!coords || !processorRef.current) return;
      setCanvasDims({ width: coords.rect.width, height: coords.rect.height });
      setBrushCursor({ x: coords.x, y: coords.y });
      processorRef.current.paintFocusMask(
        coords.x,
        coords.y,
        brushRadius,
        0.55,
        brushErase,
        beginStroke,
      );
      if (beginStroke) {
        onMaskChange?.(processorRef.current.canUndoFocusMask());
      }
    };

    const tryUpdateFocusPoint = (clientX: number, clientY: number) => {
      if (!isSelectiveFocusActive || !onFocusChange) return;
      const coords = getCanvasNormalizedCoords(clientX, clientY);
      if (!coords) return;
      setCanvasDims({ width: coords.rect.width, height: coords.rect.height });
      onFocusChange(coords.x, coords.y);
      revealFocusRing();
    };

    const scheduleHoldPreview = () => {
      clearHoldTimer();
      holdTimerRef.current = window.setTimeout(() => {
        if (gestureRef.current.mode === 'single' && !gestureRef.current.moved) {
          gestureRef.current.heldOriginal = true;
          toggleOriginal(true);
        }
      }, HOLD_DELAY_MS);
    };

    const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
      if (!image) return;

      if (e.touches.length === 2) {
        clearHoldTimer();
        toggleOriginal(false);
        setBrushCursor(null);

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
          heldOriginal: false,
        };
        return;
      }

      if (e.touches.length === 1) {
        const t = e.touches[0];

        if (splitEnabled && isNearSplitHandle(t.clientX)) {
          clearHoldTimer();
          gestureRef.current = {
            mode: 'split',
            startX: t.clientX,
            startY: t.clientY,
            originPanX: viewRef.current.x,
            originPanY: viewRef.current.y,
            startDist: 1,
            startScale: viewRef.current.scale,
            midX: 0,
            midY: 0,
            moved: false,
            heldOriginal: false,
          };
          updateSplitFromClientX(t.clientX);
          return;
        }

        if (isBrushMode) {
          clearHoldTimer();
          gestureRef.current = {
            mode: 'brush',
            startX: t.clientX,
            startY: t.clientY,
            originPanX: viewRef.current.x,
            originPanY: viewRef.current.y,
            startDist: 1,
            startScale: viewRef.current.scale,
            midX: 0,
            midY: 0,
            moved: true,
            heldOriginal: false,
          };
          applyBrushAt(t.clientX, t.clientY, true);
          return;
        }

        if (focusTabActive && viewRef.current.scale <= 1.01 && !splitEnabled) {
          clearHoldTimer();
          gestureRef.current = {
            mode: 'focus',
            startX: t.clientX,
            startY: t.clientY,
            originPanX: viewRef.current.x,
            originPanY: viewRef.current.y,
            startDist: 1,
            startScale: viewRef.current.scale,
            midX: 0,
            midY: 0,
            moved: false,
            heldOriginal: false,
          };
          tryUpdateFocusPoint(t.clientX, t.clientY);
          return;
        }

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
          heldOriginal: false,
        };
        if (!splitEnabled) {
          scheduleHoldPreview();
        }
      }
    };

    const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
      if (!image) return;
      const g = gestureRef.current;

      if (e.touches.length === 1 && g.mode === 'split') {
        g.moved = true;
        updateSplitFromClientX(e.touches[0].clientX);
        return;
      }

      if (e.touches.length === 1 && g.mode === 'brush') {
        applyBrushAt(e.touches[0].clientX, e.touches[0].clientY, false);
        return;
      }

      if (e.touches.length === 1 && g.mode === 'focus') {
        g.moved = true;
        tryUpdateFocusPoint(e.touches[0].clientX, e.touches[0].clientY);
        return;
      }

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
      setBrushCursor(null);

      const g = gestureRef.current;
      if (e.touches.length === 0 && g.mode === 'single' && !g.moved && !g.heldOriginal) {
        const changed = e.changedTouches[0];
        if (changed) {
          tryUpdateFocusPoint(changed.clientX, changed.clientY);
        }
      }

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
          heldOriginal: false,
        };
      } else if (e.touches.length === 0) {
        gestureRef.current.mode = 'none';
      }
    };

    const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!image || e.button !== 0) return;

      if (splitEnabled && isNearSplitHandle(e.clientX)) {
        clearHoldTimer();
        gestureRef.current = {
          mode: 'split',
          startX: e.clientX,
          startY: e.clientY,
          originPanX: viewRef.current.x,
          originPanY: viewRef.current.y,
          startDist: 1,
          startScale: viewRef.current.scale,
          midX: 0,
          midY: 0,
          moved: false,
          heldOriginal: false,
        };
        updateSplitFromClientX(e.clientX);
        return;
      }

      if (isBrushMode) {
        clearHoldTimer();
        gestureRef.current = {
          mode: 'brush',
          startX: e.clientX,
          startY: e.clientY,
          originPanX: viewRef.current.x,
          originPanY: viewRef.current.y,
          startDist: 1,
          startScale: viewRef.current.scale,
          midX: 0,
          midY: 0,
          moved: true,
          heldOriginal: false,
        };
        applyBrushAt(e.clientX, e.clientY, true);
        return;
      }

      if (focusTabActive && viewRef.current.scale <= 1.01 && !splitEnabled) {
        clearHoldTimer();
        gestureRef.current = {
          mode: 'focus',
          startX: e.clientX,
          startY: e.clientY,
          originPanX: viewRef.current.x,
          originPanY: viewRef.current.y,
          startDist: 1,
          startScale: viewRef.current.scale,
          midX: 0,
          midY: 0,
          moved: false,
          heldOriginal: false,
        };
        tryUpdateFocusPoint(e.clientX, e.clientY);
        return;
      }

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
        heldOriginal: false,
      };
      if (!splitEnabled) {
        scheduleHoldPreview();
      }
    };

    const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!image) return;
      const g = gestureRef.current;

      if (g.mode === 'split') {
        g.moved = true;
        updateSplitFromClientX(e.clientX);
        return;
      }

      if (g.mode === 'brush') {
        applyBrushAt(e.clientX, e.clientY, false);
        return;
      }

      if (g.mode === 'focus') {
        g.moved = true;
        tryUpdateFocusPoint(e.clientX, e.clientY);
        return;
      }

      if (g.mode !== 'single') return;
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

    const handleMouseUpOrLeave = (e: React.MouseEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      setBrushCursor(null);
      if (g.mode === 'none') return;
      clearHoldTimer();
      toggleOriginal(false);

      if (e.type === 'mouseup' && g.mode === 'single' && !g.moved && !g.heldOriginal) {
        tryUpdateFocusPoint(e.clientX, e.clientY);
      }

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

    const maxCanvasSide = Math.max(canvasDims.width, canvasDims.height, 200);
    const innerRingPx = Math.max(24, Math.round(editState.focusRadius * maxCanvasSide * 0.85));
    const outerRingPx =
      innerRingPx + Math.max(16, Math.round((editState.focusTransition / 100) * maxCanvasSide * 0.45));
    const brushDiameterPx = Math.max(18, Math.round(brushRadius * 2 * maxCanvasSide));

    return (
      <div
        ref={containerRef}
        className="relative flex-1 min-h-0 w-full overflow-hidden touch-none flex items-center justify-center bg-[#09090b]"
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
              ? 'w-full h-full flex items-center justify-center p-1 will-change-transform'
              : 'hidden'
          }
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
            transformOrigin: 'center center',
          }}
        >
          <div className="relative max-w-full max-h-full flex items-center justify-center">
            <canvas
              ref={canvasRef}
              className="max-w-full max-h-full w-auto h-auto object-contain pointer-events-none block"
            />

            {image && splitEnabled && (
              <>
                <div
                  className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-zinc-950/85 border-2 border-white shadow-lg flex items-center justify-center"
                  style={{ left: `${splitX * 100}%` }}
                >
                  <div className="w-2.5 h-2.5 flex items-center justify-between">
                    <span className="w-[1.5px] h-2.5 bg-white rounded-full" />
                    <span className="w-[1.5px] h-2.5 bg-white rounded-full" />
                  </div>
                </div>

                <span className="pointer-events-none absolute bottom-2 left-2 rounded-full bg-black/70 border border-white/20 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-zinc-100">
                  ANTES
                </span>
                <span className="pointer-events-none absolute bottom-2 right-2 rounded-full bg-black/70 border border-white/20 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-zinc-100">
                  DEPOIS
                </span>
              </>
            )}

            {image && isSelectiveFocusActive && focusVisible && (
              editState.focusMode === 'linear' ? (
                <div
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-[160%] flex flex-col items-center justify-between"
                  style={{
                    left: `${editState.focusX * 100}%`,
                    top: `${editState.focusY * 100}%`,
                    height: `${innerRingPx}px`,
                    transform: `translate(-50%, -50%) rotate(${editState.focusAngle}deg)`,
                  }}
                >
                  <div className="w-full h-[1.5px] bg-amber-400/80 shadow-[0_0_6px_rgba(251,191,36,0.5)]" />
                  <div className="w-2 h-2 rounded-full bg-amber-400" />
                  <div className="w-full h-[1.5px] bg-amber-400/80 shadow-[0_0_6px_rgba(251,191,36,0.5)]" />
                </div>
              ) : (
                <>
                  <div
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-white/45"
                    style={{
                      left: `${editState.focusX * 100}%`,
                      top: `${editState.focusY * 100}%`,
                      width: `${outerRingPx}px`,
                      height: `${outerRingPx}px`,
                    }}
                  />
                  <div
                    className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-400/90 shadow-[0_0_12px_rgba(251,191,36,0.45)]"
                    style={{
                      left: `${editState.focusX * 100}%`,
                      top: `${editState.focusY * 100}%`,
                      width: `${innerRingPx}px`,
                      height: `${innerRingPx}px`,
                    }}
                  >
                    <div className="absolute left-1/2 top-1/2 w-1.5 h-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-400" />
                  </div>
                </>
              )
            )}

            {image && isBrushMode && brushCursor && (
              <div
                className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${
                  brushErase
                    ? 'border-red-400 bg-red-500/15'
                    : 'border-amber-400 bg-amber-400/15'
                }`}
                style={{
                  left: `${brushCursor.x * 100}%`,
                  top: `${brushCursor.y * 100}%`,
                  width: `${brushDiameterPx}px`,
                  height: `${brushDiameterPx}px`,
                }}
              />
            )}
          </div>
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

        {image && showOriginal && !splitEnabled && (
          <span className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-black/75 border border-white/15 px-3 py-1 text-[11px] font-medium tracking-wide text-zinc-100">
            Antes
          </span>
        )}

        {image && scale > 1.01 && (
          <button
            type="button"
            onClick={resetViewport}
            onTouchStart={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute bottom-3 right-3 rounded-full bg-black/75 px-2.5 py-1 text-[11px] tabular-nums text-zinc-200 border border-zinc-800 active:bg-zinc-900"
          >
            {scale.toFixed(1)}×
          </button>
        )}
      </div>
    );
  },
);
