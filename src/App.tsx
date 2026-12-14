import { Capacitor } from '@capacitor/core';
import {
  BookmarkPlus,
  Check,
  Columns2,
  Download,
  FolderInput,
  FolderUp,
  ImagePlus,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AdjustmentSliders, HslChannelKey } from './components/AdjustmentSliders';
import { EditorCanvas, EditorCanvasHandle } from './components/EditorCanvas';
import { FocusPanel } from './components/FocusPanel';
import { BUILT_IN_PRESETS, BuiltInPreset } from './data/builtInPresets';
import { ExportImageFormat, exportEditedImage } from './services/imageExportService';
import {
  BulkImportResult,
  pickLocalFolderPresets,
  pickMultiplePresets,
} from './services/presetFolderPicker';
import {
  StoredPreset,
  exportPresetToDocuments,
  getSharedFolderPath,
  getSharedStorageConsent,
  importPresetsFromDocuments,
  listStoredPresets,
  removeStoredPreset,
  saveUserPreset,
  setSharedStorageConsent,
} from './services/presetStorage';
import { clearSession, loadSession, saveSession } from './services/sessionStorage';
import {
  BokehType,
  EditState,
  FocusMode,
  NumericEditKey,
  createDefaultEditState,
} from './types/editor';

interface PillNotice {
  type: 'warning' | 'error';
  text: string;
}

type PendingSharedAction =
  | { type: 'export_preset'; presetName: string }
  | { type: 'import_folder' };

function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

function formatBadgeLabel(ext: string): string {
  const raw = ext.replace(/^\./, '').toUpperCase();
  return raw === 'LRTEMPLATE' ? 'LRT' : raw || 'XMP';
}

function decodeBlobToImage(blob: Blob): Promise<{ img: HTMLImageElement; url: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não foi possível decodificar a imagem.'));
    };
    img.src = url;
  });
}

function mergePresetLists(existing: StoredPreset[], incoming: StoredPreset[]): StoredPreset[] {
  const map = new Map<string, StoredPreset>();
  for (const item of existing) {
    map.set(item.fileName.toLowerCase(), item);
  }
  for (const item of incoming) {
    map.set(item.fileName.toLowerCase(), item);
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export const App: React.FC = () => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<EditorCanvasHandle | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const sessionHydratedRef = useRef(false);

  const [canvasKey, setCanvasKey] = useState(0);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [imageBlob, setImageBlob] = useState<Blob | null>(null);
  const [photoName, setPhotoName] = useState('foto');
  const [editState, setEditState] = useState<EditState>(() => createDefaultEditState());
  const [lutIntensity, setLutIntensity] = useState(1);
  const [presets, setPresets] = useState<StoredPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'presets' | 'ajustes' | 'foco'>('ajustes');

  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitX, setSplitX] = useState(0.5);
  const [exportComparison, setExportComparison] = useState(false);

  const [brushRadius, setBrushRadius] = useState(0.08);
  const [brushErase, setBrushErase] = useState(false);
  const [showMaskOverlay, setShowMaskOverlay] = useState(true);
  const [canUndoMask, setCanUndoMask] = useState(false);

  const [importProgress, setImportProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);

  const [notice, setNotice] = useState<PillNotice | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [savePresetModalOpen, setSavePresetModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [pendingSharedAction, setPendingSharedAction] = useState<PendingSharedAction | null>(null);

  const latestSessionRef = useRef({
    imageBlob,
    editState,
    photoName,
    lutIntensity,
  });
  latestSessionRef.current = {
    imageBlob,
    editState,
    photoName,
    lutIntensity,
  };

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  const reloadPresetsFromPrivateStorage = useCallback(async () => {
    try {
      const stored = await listStoredPresets();
      setPresets(stored);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao carregar presets.';
      setNotice({ type: 'error', text: msg });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    void reloadPresetsFromPrivateStorage();

    void (async () => {
      try {
        const snapshot = await loadSession();
        if (cancelled) return;

        if (snapshot.editState) {
          setEditState(snapshot.editState);
        }
        if (typeof snapshot.lutIntensity === 'number') {
          setLutIntensity(snapshot.lutIntensity);
        }
        if (snapshot.photoName) {
          setPhotoName(snapshot.photoName);
        }
        if (snapshot.imageBlob) {
          const { img, url } = await decodeBlobToImage(snapshot.imageBlob);
          if (cancelled) {
            URL.revokeObjectURL(url);
            return;
          }
          if (activeObjectUrlRef.current) {
            URL.revokeObjectURL(activeObjectUrlRef.current);
          }
          activeObjectUrlRef.current = url;
          setImageBlob(snapshot.imageBlob);
          setImage(img);
        }
      } catch {
        // Ignora rascunho anterior inválido
      } finally {
        if (!cancelled) {
          sessionHydratedRef.current = true;
        }
      }
    })();

    return () => {
      cancelled = true;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
    };
  }, [reloadPresetsFromPrivateStorage]);

  useEffect(() => {
    if (!sessionHydratedRef.current) return;
    if (!imageBlob && activePresetId === null) return;

    saveSession(imageBlob, editState, {
      photoName,
      lutIntensity,
    });
  }, [activePresetId, editState, imageBlob, lutIntensity, photoName]);

  useEffect(() => {
    const flushImmediately = () => {
      if (!sessionHydratedRef.current) return;
      const current = latestSessionRef.current;
      if (!current.imageBlob) return;
      saveSession(current.imageBlob, current.editState, {
        immediate: true,
        photoName: current.photoName,
        lutIntensity: current.lutIntensity,
      });
    };

    const recoverOrRedrawCanvas = () => {
      const canvasEl = rootRef.current?.querySelector('canvas');
      if (!canvasEl) return;
      const gl = canvasEl.getContext('webgl2');
      if (!gl || gl.isContextLost()) {
        setCanvasKey((k) => k + 1);
      } else {
        setEditState((prev) => ({ ...prev }));
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushImmediately();
      } else if (document.visibilityState === 'visible') {
        recoverOrRedrawCanvas();
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };

    const handleContextRestored = () => {
      setCanvasKey((k) => k + 1);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushImmediately);
    window.addEventListener('webglcontextlost', handleContextLost, true);
    window.addEventListener('webglcontextrestored', handleContextRestored, true);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushImmediately);
      window.removeEventListener('webglcontextlost', handleContextLost, true);
      window.removeEventListener('webglcontextrestored', handleContextRestored, true);
    };
  }, []);

  const handleError = useCallback((message: string) => {
    setNotice({ type: 'error', text: message });
  }, []);

  const applyBuiltInPreset = useCallback((preset: BuiltInPreset) => {
    setActivePresetId(preset.id);
    setEditState((prev) => ({
      ...createDefaultEditState(),
      lut3d: prev.lut3d,
      focusMode: prev.focusMode,
      bokehType: prev.bokehType,
      blurIntensity: prev.blurIntensity,
      focusX: prev.focusX,
      focusY: prev.focusY,
      focusRadius: prev.focusRadius,
      focusAngle: prev.focusAngle,
      focusTransition: prev.focusTransition,
      edgeMarginTolerance: prev.edgeMarginTolerance,
      invertFocusMask: prev.invertFocusMask,
      ...preset.changes,
    }));
    setNotice(null);
  }, []);

  const applyPreset = useCallback((preset: StoredPreset) => {
    setActivePresetId(preset.id);

    setEditState((prev) => {
      if (preset.extension === '.cube') {
        return { ...prev, ...preset.result.changes };
      }
      if (preset.extension === '.acv') {
        const defaults = createDefaultEditState();
        return {
          ...prev,
          rgbCurve: preset.result.changes.rgbCurve ?? defaults.rgbCurve,
          redCurve: preset.result.changes.redCurve ?? defaults.redCurve,
          greenCurve: preset.result.changes.greenCurve ?? defaults.greenCurve,
          blueCurve: preset.result.changes.blueCurve ?? defaults.blueCurve,
        };
      }
      return {
        ...createDefaultEditState(),
        lut3d: prev.lut3d,
        ...preset.result.changes,
      };
    });

    if (preset.extension === '.cube') {
      setLutIntensity((prev) => (prev <= 0 ? 1 : prev));
    }

    if (preset.result.warnings.length > 0) {
      setNotice({
        type: 'warning',
        text: `${preset.name}: ${preset.result.warnings.join(' · ')}`,
      });
    } else {
      setNotice(null);
    }
  }, []);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const { img, url } = await decodeBlobToImage(file);
      await clearSession();

      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
      }
      activeObjectUrlRef.current = url;

      const nextName = stripExtension(file.name) || 'foto';
      setImageBlob(file);
      setImage(img);
      setPhotoName(nextName);
      setNotice(null);

      saveSession(file, latestSessionRef.current.editState, {
        immediate: true,
        photoName: nextName,
        lutIntensity: latestSessionRef.current.lutIntensity,
      });
    } catch {
      setNotice({ type: 'error', text: 'Não foi possível abrir a foto selecionada.' });
    }
  };

  const finishBulkImport = useCallback(
    (res: BulkImportResult) => {
      setImportProgress(null);
      if (res.cancelled) return;

      if (res.imported.length > 0) {
        setPresets((prev) => mergePresetLists(prev, res.imported));
        setActiveTab('presets');

        if (res.imported.length === 1) {
          applyPreset(res.imported[0]);
        } else {
          const withWarnings = res.imported.filter((p) => p.result.warnings.length > 0);
          if (withWarnings.length > 0 && res.errors.length === 0) {
            setNotice({
              type: 'warning',
              text: `${withWarnings.length} presets com tags ignoradas`,
            });
          } else if (res.errors.length === 0) {
            setNotice(null);
          }
        }

        const extra = res.skipped > 0 ? ` (${res.skipped} ignorados)` : '';
        showToast(`${res.imported.length} preset(s) importado(s)${extra}`);
      } else if (res.errors.length === 0) {
        setNotice({
          type: 'warning',
          text: 'Nenhum arquivo .xmp, .cube, .acv ou .lrtemplate encontrado.',
        });
      }

      if (res.errors.length > 0) {
        setNotice({ type: 'error', text: res.errors[0] });
      }
    },
    [applyPreset, showToast],
  );

  const handleBulkPickFiles = async () => {
    setMenuOpen(false);
    try {
      const res = await pickMultiplePresets((current, total) => {
        setImportProgress({ current, total });
      });
      finishBulkImport(res);
    } catch (err) {
      setImportProgress(null);
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao importar presets.',
      });
    }
  };

  const handleBulkPickFolder = async () => {
    setMenuOpen(false);
    try {
      const res = await pickLocalFolderPresets((current, total) => {
        setImportProgress({ current, total });
      });
      finishBulkImport(res);
    } catch (err) {
      setImportProgress(null);
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao ler pasta selecionada.',
      });
    }
  };

  const executeSharedAction = async (action: PendingSharedAction) => {
    const sharedPath = getSharedFolderPath();

    try {
      if (action.type === 'export_preset') {
        const savedInternal = await saveUserPreset(action.presetName, editState);
        setPresets((prev) => mergePresetLists(prev, [savedInternal]));
        setActivePresetId(savedInternal.id);

        const destination = await exportPresetToDocuments(
          action.presetName,
          editState,
          sharedPath,
        );
        setNewPresetName('');
        setSavePresetModalOpen(false);
        setActiveTab('presets');
        showToast(`Preset exportado em ${destination}`);
      } else {
        const { imported, errors } = await importPresetsFromDocuments(sharedPath);
        if (imported.length > 0) {
          setPresets((prev) => mergePresetLists(prev, imported));
          setActiveTab('presets');
          showToast(`${imported.length} preset(s) lido(s) de Documents/${sharedPath}`);
        } else if (errors.length === 0) {
          setNotice({
            type: 'warning',
            text: `Nenhum preset encontrado em Documents/${sharedPath}`,
          });
        }
        if (errors.length > 0) {
          setNotice({ type: 'error', text: errors[0] });
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Operação na pasta compartilhada não permitida.';
      setNotice({ type: 'error', text: msg });
    }
  };

  const requestSharedStorageAction = (action: PendingSharedAction) => {
    if (!Capacitor.isNativePlatform()) {
      void executeSharedAction(action);
      return;
    }

    if (getSharedStorageConsent() === 'accepted') {
      void executeSharedAction(action);
      return;
    }

    setPendingSharedAction(action);
  };

  const handleConsentDecision = async (allowShared: boolean) => {
    const action = pendingSharedAction;
    setPendingSharedAction(null);

    if (allowShared) {
      setSharedStorageConsent('accepted');
      if (action) {
        await executeSharedAction(action);
      }
      return;
    }

    setSharedStorageConsent('private_only');
    if (action?.type === 'export_preset') {
      try {
        const saved = await saveUserPreset(action.presetName, editState);
        setPresets((prev) => mergePresetLists(prev, [saved]));
        setActivePresetId(saved.id);
        setNewPresetName('');
        setSavePresetModalOpen(false);
        setActiveTab('presets');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao salvar preset.';
        setNotice({ type: 'error', text: msg });
        return;
      }
    }
    showToast('Mantendo apenas armazenamento privado do app');
  };

  const handleSavePresetPrivate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) return;

    try {
      const saved = await saveUserPreset(trimmed, editState);
      setPresets((prev) => mergePresetLists(prev, [saved]));
      setActivePresetId(saved.id);
      setNewPresetName('');
      setSavePresetModalOpen(false);
      setActiveTab('presets');
      showToast(`Preset "${saved.name}" salvo`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar preset.';
      setNotice({ type: 'error', text: msg });
    }
  };

  const handleDeletePreset = async (preset: StoredPreset) => {
    try {
      await removeStoredPreset(preset);
      setPresets((prev) => prev.filter((item) => item.id !== preset.id));
      if (activePresetId === preset.id) {
        setActivePresetId(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao remover preset.';
      setNotice({ type: 'error', text: msg });
    }
  };

  const handleSliderChange = useCallback((key: NumericEditKey, value: number) => {
    setEditState((prev) => ({ ...prev, [key]: value }));
  }, []);

  const handleHslChange = useCallback(
    (channel: HslChannelKey, bandIndex: number, value: number) => {
      setEditState((prev) => {
        const nextArr = [...prev[channel]];
        nextArr[bandIndex] = value;
        return { ...prev, [channel]: nextArr };
      });
    },
    [],
  );

  const handleFocusChange = useCallback((focusX: number, focusY: number) => {
    setEditState((prev) => ({ ...prev, focusX, focusY }));
  }, []);

  const handleFocusModeChange = useCallback((focusMode: FocusMode) => {
    setEditState((prev) => ({ ...prev, focusMode }));
  }, []);

  const handleBokehTypeChange = useCallback((bokehType: BokehType) => {
    setEditState((prev) => ({ ...prev, bokehType }));
  }, []);

  const handleInvertMaskChange = useCallback((invertFocusMask: boolean) => {
    setEditState((prev) => ({ ...prev, invertFocusMask }));
  }, []);

  const handleReset = async () => {
    setMenuOpen(false);
    const defaults = createDefaultEditState();
    setEditState(defaults);
    setLutIntensity(1);
    setActivePresetId(null);
    setSplitEnabled(false);
    setSplitX(0.5);
    setNotice(null);
    canvasRef.current?.clearFocusMask(0);
    canvasRef.current?.resetViewport();

    await clearSession();
    if (imageBlob) {
      saveSession(imageBlob, defaults, {
        immediate: true,
        photoName,
        lutIntensity: 1,
      });
    }
  };

  const handleExportConfirm = async (format: ExportImageFormat) => {
    if (!image || !canvasRef.current || exporting) return;

    setExportModalOpen(false);
    setExporting(true);
    setNotice(null);

    try {
      const handle = canvasRef.current;
      const result = await exportEditedImage(
        (mime, qual) =>
          handle.exportImage(
            mime,
            qual,
            exportComparison
              ? { splitEnabled: true, splitX, drawSplitLabels: true }
              : undefined,
          ),
        { format, quality: 0.95, comparison: exportComparison },
      );
      showToast(result.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar cópia.';
      setNotice({ type: 'error', text: msg });
    } finally {
      setExporting(false);
    }
  };

  const totalPresetsCount = BUILT_IN_PRESETS.length + presets.length;

  return (
    <div
      ref={rootRef}
      className="flex flex-col h-dvh overflow-hidden bg-[#09090b] text-zinc-100 select-none"
    >
      <header className="pt-[env(safe-area-inset-top)] safe-top shrink-0 bg-[#09090b] border-b border-zinc-900 relative z-30">
        <div className="h-[52px] px-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-zinc-900 text-zinc-200 border border-zinc-800/90 active:bg-zinc-800"
          >
            <ImagePlus className="w-4 h-4 text-zinc-300 shrink-0" />
            <span>Abrir Foto</span>
          </button>

          <div className="relative">
            <button
              type="button"
              aria-label="Menu rápido"
              onClick={() => setMenuOpen((prev) => !prev)}
              className={`w-9 h-9 rounded-lg flex items-center justify-center border transition-colors ${
                menuOpen
                  ? 'bg-zinc-800 border-zinc-700 text-zinc-100'
                  : 'bg-zinc-900 border-zinc-800/90 text-zinc-300 active:bg-zinc-800'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {menuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
                <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2 w-60 rounded-xl bg-zinc-900 border border-zinc-800 shadow-2xl py-1.5 z-40">
                  <button
                    type="button"
                    onClick={() => void handleBulkPickFiles()}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-zinc-200 flex items-center gap-2.5 active:bg-zinc-800"
                  >
                    <Plus className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>Importar Vários / Drive</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleBulkPickFolder()}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-zinc-200 flex items-center gap-2.5 active:bg-zinc-800"
                  >
                    <FolderUp className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span>Importar Pasta Local</span>
                  </button>

                  {Capacitor.isNativePlatform() && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        requestSharedStorageAction({ type: 'import_folder' });
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-xs text-zinc-200 flex items-center gap-2.5 active:bg-zinc-800"
                    >
                      <FolderInput className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span>Ler Pasta Documentos</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setSavePresetModalOpen(true);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-zinc-200 flex items-center gap-2.5 active:bg-zinc-800"
                  >
                    <BookmarkPlus className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span>Salvar Preset Atual</span>
                  </button>

                  <div className="my-1 border-t border-zinc-800/80" />

                  <button
                    type="button"
                    onClick={() => void handleReset()}
                    className="w-full px-3.5 py-2.5 text-left text-xs text-red-300 flex items-center gap-2.5 active:bg-zinc-800"
                  >
                    <RotateCcw className="w-4 h-4 text-red-400 shrink-0" />
                    <span>Resetar Tudo</span>
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            disabled={!image || exporting}
            onClick={() => {
              setExportComparison(splitEnabled);
              setExportModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-zinc-950 active:bg-amber-400 disabled:opacity-40 shadow-sm"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>{exporting ? 'Salvando...' : 'Salvar Cópia'}</span>
          </button>
        </div>

        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          onChange={handlePhotoSelect}
          className="hidden"
        />
      </header>

      <main className="relative flex-1 min-h-0 flex flex-col p-2.5 bg-[#09090b] overflow-hidden">
        {image && (
          <div className="pointer-events-none absolute top-3 right-3 z-20 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSplitEnabled((prev) => !prev)}
              className={`pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border shadow-md backdrop-blur-md transition-colors ${
                splitEnabled
                  ? 'bg-amber-500 text-zinc-950 border-amber-400'
                  : 'bg-zinc-900/85 text-zinc-200 border-zinc-700/80 active:bg-zinc-800'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5 shrink-0" />
              <span>Antes | Depois</span>
            </button>
          </div>
        )}

        {(notice || toastMessage || importProgress) && (
          <div className="pointer-events-none absolute top-3 inset-x-3 z-20 flex flex-col items-center gap-1.5 pr-28">
            {importProgress && (
              <div className="pointer-events-auto max-w-full flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-medium bg-zinc-900/95 border border-amber-500/40 text-amber-300 shadow-lg backdrop-blur-md">
                <span>
                  Importando {importProgress.current} de {importProgress.total} presets...
                </span>
              </div>
            )}

            {notice && (
              <div
                className={`pointer-events-auto max-w-full flex items-center gap-2 pl-3 pr-2 py-1.5 rounded-full text-[11px] font-medium border shadow-lg backdrop-blur-md ${
                  notice.type === 'error'
                    ? 'bg-red-950/85 border-red-800/70 text-red-200'
                    : 'bg-zinc-900/90 border-zinc-700/80 text-amber-300'
                }`}
              >
                <span className="truncate">{notice.text}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  aria-label="Fechar aviso"
                  className="p-0.5 rounded-full text-zinc-400 active:text-zinc-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {toastMessage && (
              <div className="pointer-events-auto max-w-full flex items-center gap-2 pl-3 pr-2.5 py-1.5 rounded-full text-[11px] font-medium bg-zinc-900/95 border border-emerald-500/40 text-emerald-300 shadow-lg backdrop-blur-md">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{toastMessage}</span>
                <button
                  type="button"
                  onClick={() => setToastMessage(null)}
                  aria-label="Fechar confirmação"
                  className="p-0.5 rounded-full text-zinc-400 active:text-zinc-100 shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        )}

        <div className="relative flex-1 min-h-0 flex flex-col rounded-xl overflow-hidden">
          <EditorCanvas
            key={canvasKey}
            ref={canvasRef}
            image={image}
            editState={editState}
            lutIntensity={lutIntensity}
            splitEnabled={splitEnabled}
            splitX={splitX}
            focusTabActive={activeTab === 'foco'}
            brushRadius={brushRadius}
            brushErase={brushErase}
            showFocusMaskOverlay={showMaskOverlay}
            onSplitXChange={setSplitX}
            onFocusChange={handleFocusChange}
            onMaskChange={setCanUndoMask}
            onOpenPhoto={() => photoInputRef.current?.click()}
            onError={handleError}
          />

          {!image && (
            <div className="absolute inset-0 z-10 flex items-center justify-center p-5 bg-[#09090b]">
              <div className="w-full max-w-xs rounded-2xl border border-zinc-800/90 bg-zinc-900/60 p-6 flex flex-col items-center text-center gap-4 shadow-xl">
                <div className="w-12 h-12 rounded-2xl bg-zinc-800/90 border border-zinc-700/60 flex items-center justify-center text-amber-400">
                  <ImagePlus className="w-6 h-6" />
                </div>
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="w-full py-3 px-4 rounded-xl text-xs font-semibold bg-zinc-100 text-zinc-950 active:bg-zinc-300 shadow-sm"
                >
                  Selecionar foto da galeria
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      <footer className="h-[38dvh] shrink-0 flex flex-col bg-[#09090b] border-t border-zinc-900 pb-[env(safe-area-inset-bottom)] safe-bottom">
        <div className="shrink-0 px-3.5 pt-2 pb-1.5">
          <div className="grid grid-cols-3 p-0.5 rounded-lg bg-zinc-900 border border-zinc-800/80">
            <button
              type="button"
              onClick={() => setActiveTab('presets')}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                activeTab === 'presets'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 active:text-zinc-200'
              }`}
            >
              Presets ({totalPresetsCount})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ajustes')}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                activeTab === 'ajustes'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 active:text-zinc-200'
              }`}
            >
              Ajustes
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('foco')}
              className={`py-1.5 rounded-md text-xs font-medium transition-colors ${
                activeTab === 'foco'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 active:text-zinc-200'
              }`}
            >
              Foco
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-hidden">
          {activeTab === 'presets' ? (
            <div className="h-full flex items-center gap-2.5 overflow-x-auto no-scrollbar px-3.5">
              <button
                type="button"
                onClick={() => void handleBulkPickFiles()}
                className="w-[84px] h-[96px] shrink-0 rounded-xl border border-dashed border-zinc-700 bg-zinc-900/50 flex flex-col items-center justify-center gap-1 text-zinc-300 active:bg-zinc-900 px-1 text-center"
              >
                <Plus className="w-4 h-4 text-amber-400" />
                <span className="text-[10px] font-medium leading-tight">Drive / Vários</span>
              </button>

              <button
                type="button"
                onClick={() => void handleBulkPickFolder()}
                className="w-[84px] h-[96px] shrink-0 rounded-xl border border-dashed border-zinc-800 bg-zinc-900/40 flex flex-col items-center justify-center gap-1 text-zinc-400 active:bg-zinc-900 px-1 text-center"
              >
                <FolderUp className="w-4 h-4 text-zinc-400" />
                <span className="text-[10px] font-medium leading-tight">Pasta Local</span>
              </button>

              {BUILT_IN_PRESETS.map((preset) => {
                const isActive = preset.id === activePresetId;

                return (
                  <div
                    key={preset.id}
                    onClick={() => applyBuiltInPreset(preset)}
                    className={`w-[84px] h-[96px] shrink-0 relative rounded-xl p-2 flex flex-col justify-between cursor-pointer transition-all ${
                      isActive
                        ? 'border-2 border-amber-400 bg-zinc-900 shadow-[0_0_14px_rgba(251,191,36,0.16)]'
                        : 'border border-zinc-800/90 bg-zinc-900/60 active:bg-zinc-800/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-semibold tracking-wider uppercase ${
                          isActive
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        NATIVO
                      </span>
                    </div>

                    <div className="text-[11px] font-medium leading-tight text-zinc-200 line-clamp-2 break-words">
                      {preset.name}
                    </div>
                  </div>
                );
              })}

              {presets.map((preset) => {
                const isActive = preset.id === activePresetId;

                return (
                  <div
                    key={preset.id}
                    onClick={() => applyPreset(preset)}
                    className={`w-[84px] h-[96px] shrink-0 relative rounded-xl p-2 flex flex-col justify-between cursor-pointer transition-all ${
                      isActive
                        ? 'border-2 border-amber-400 bg-zinc-900 shadow-[0_0_14px_rgba(251,191,36,0.16)]'
                        : 'border border-zinc-800/90 bg-zinc-900/60 active:bg-zinc-800/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-semibold tracking-wider uppercase ${
                          isActive
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {formatBadgeLabel(preset.extension)}
                      </span>

                      <button
                        type="button"
                        aria-label={`Excluir ${preset.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeletePreset(preset);
                        }}
                        className="p-1 -mr-1 -mt-1 rounded-md text-zinc-500 hover:text-red-400 active:text-red-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="text-[11px] font-medium leading-tight text-zinc-200 line-clamp-2 break-words">
                      {preset.name}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : activeTab === 'foco' ? (
            <FocusPanel
              editState={editState}
              brushRadius={brushRadius}
              brushErase={brushErase}
              showMaskOverlay={showMaskOverlay}
              canUndoMask={canUndoMask}
              onChange={handleSliderChange}
              onFocusModeChange={handleFocusModeChange}
              onBokehTypeChange={handleBokehTypeChange}
              onInvertMaskChange={handleInvertMaskChange}
              onBrushRadiusChange={setBrushRadius}
              onBrushEraseChange={setBrushErase}
              onShowMaskOverlayChange={setShowMaskOverlay}
              onUndoMask={() => canvasRef.current?.undoFocusMaskStroke()}
              onClearMask={() => canvasRef.current?.clearFocusMask(0)}
            />
          ) : (
            <AdjustmentSliders
              editState={editState}
              lutIntensity={lutIntensity}
              onChange={handleSliderChange}
              onHslChange={handleHslChange}
              onLutIntensityChange={setLutIntensity}
            />
          )}
        </div>
      </footer>

      {exportModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setExportModalOpen(false)}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-zinc-900 border border-zinc-800 p-4 flex flex-col gap-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">Salvar Cópia</span>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 active:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800 cursor-pointer">
              <span className="text-xs text-zinc-200 font-medium">
                Salvar comparação Antes | Depois
              </span>
              <input
                type="checkbox"
                checked={exportComparison}
                onChange={(e) => setExportComparison(e.target.checked)}
                className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleExportConfirm('jpeg')}
                className="py-3 px-3 rounded-xl bg-amber-500 text-zinc-950 font-semibold text-xs flex flex-col items-center gap-0.5 active:bg-amber-400"
              >
                <span>JPEG</span>
                <span className="text-[10px] font-normal opacity-80">Qualidade 95%</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExportConfirm('png')}
                className="py-3 px-3 rounded-xl bg-zinc-800 text-zinc-100 border border-zinc-700 font-semibold text-xs flex flex-col items-center gap-0.5 active:bg-zinc-700"
              >
                <span>PNG</span>
                <span className="text-[10px] font-normal text-zinc-400">Sem perda</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {savePresetModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSavePresetModalOpen(false)}
        >
          <form
            onSubmit={handleSavePresetPrivate}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-zinc-900 border border-zinc-800 p-4 flex flex-col gap-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-100">Salvar Preset (.xmp)</span>
              <button
                type="button"
                onClick={() => setSavePresetModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 active:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              placeholder="Nome do preset"
              maxLength={48}
              autoFocus
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500 select-text"
            />

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={!newPresetName.trim()}
                className="flex-1 py-2.5 px-3 rounded-xl text-xs font-semibold bg-amber-500 text-zinc-950 active:bg-amber-400 disabled:opacity-40"
              >
                Salvar no App
              </button>

              <button
                type="button"
                disabled={!newPresetName.trim()}
                onClick={() =>
                  requestSharedStorageAction({
                    type: 'export_preset',
                    presetName: newPresetName.trim(),
                  })
                }
                className="py-2.5 px-3 rounded-xl text-xs font-medium bg-zinc-800 text-zinc-200 border border-zinc-700 active:bg-zinc-700 disabled:opacity-40"
              >
                Exportar .XMP
              </button>
            </div>
          </form>
        </div>
      )}

      {pendingSharedAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xs rounded-2xl bg-zinc-900 border border-zinc-800 p-4 flex flex-col gap-3 shadow-2xl">
            <span className="text-sm font-semibold text-zinc-100">
              Acesso à pasta Documentos
            </span>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Para ler ou exportar arquivos na pasta pública{' '}
              <span className="text-zinc-100 font-medium">Documents/{getSharedFolderPath()}</span>,
              o Android solicitará permissão de armazenamento. Você também pode manter seus presets
              apenas no armazenamento privado do app.
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void handleConsentDecision(true)}
                className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold bg-amber-500 text-zinc-950 active:bg-amber-400"
              >
                Permitir pasta compartilhada
              </button>
              <button
                type="button"
                onClick={() => void handleConsentDecision(false)}
                className="w-full py-2.5 px-3 rounded-xl text-xs font-medium bg-zinc-800 text-zinc-200 border border-zinc-700 active:bg-zinc-700"
              >
                Usar apenas armazenamento privado
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
