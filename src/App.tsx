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

  const [isDragOver, setIsDragOver] = useState(false);

  const loadPhotoFile = useCallback(async (file: File) => {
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
  }, []);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await loadPhotoFile(file);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (exportModalOpen) {
        setExportModalOpen(false);
      } else if (savePresetModalOpen) {
        setSavePresetModalOpen(false);
      } else if (pendingSharedAction) {
        setPendingSharedAction(null);
      } else if (menuOpen) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportModalOpen, savePresetModalOpen, pendingSharedAction, menuOpen]);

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
  const activePresetName =
    BUILT_IN_PRESETS.find((p) => p.id === activePresetId)?.name ??
    presets.find((p) => p.id === activePresetId)?.name ??
    null;

  return (
    <div
      ref={rootRef}
      className="flex flex-col h-dvh overflow-hidden bg-[#0B0C0A] text-[#F0F0EC] select-none"
    >
      <header className="pt-[env(safe-area-inset-top)] safe-top shrink-0 bg-[#0B0C0A] border-b border-[#232520] relative z-30">
        <div className="h-[52px] px-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="shrink-0 flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-[#11120F] text-[#F0F0EC] border border-[#232520] hover:border-[#32352D] hover:bg-[#181A15] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
            >
              <ImagePlus className="w-4 h-4 text-[#FFB800] shrink-0" />
              <span>Abrir Foto</span>
            </button>

            {image && (
              <div className="hidden sm:flex items-center gap-2 min-w-0 pl-2 border-l border-[#232520]">
                <span className="text-[11px] text-[#F0F0EC] truncate max-w-[180px] lg:max-w-[280px]">
                  {photoName}
                </span>
                {activePresetName && (
                  <span className="shrink-0 px-1.5 py-0.5 text-[10px] border border-[#FFB800]/50 text-[#FFB800] bg-[#FFB800]/10">
                    {activePresetName}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {image && (
              <button
                type="button"
                onClick={() => void handleReset()}
                title="Resetar ajustes"
                aria-label="Resetar ajustes"
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-medium bg-[#11120F] text-[#9B9D96] border border-[#232520] hover:text-[#F0F0EC] hover:border-[#32352D] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Resetar</span>
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                aria-label="Menu rápido"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
                className={`w-9 h-9 flex items-center justify-center border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                  menuOpen
                    ? 'bg-[#181A15] border-[#FFB800] text-[#F0F0EC]'
                    : 'bg-[#11120F] border-[#232520] text-[#9B9D96] hover:text-[#F0F0EC] hover:border-[#32352D]'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
                  <div
                    role="menu"
                    className="absolute right-0 top-full mt-1 w-60 bg-[#11120F] border border-[#32352D] py-1 z-40"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleBulkPickFiles()}
                      className="w-full px-3.5 py-2.5 text-left text-xs text-[#F0F0EC] flex items-center gap-2.5 hover:bg-[#181A15] focus-visible:outline-none focus-visible:bg-[#181A15]"
                    >
                      <Plus className="w-4 h-4 text-[#FFB800] shrink-0" />
                      <span>Importar Vários / Drive</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleBulkPickFolder()}
                      className="w-full px-3.5 py-2.5 text-left text-xs text-[#F0F0EC] flex items-center gap-2.5 hover:bg-[#181A15] focus-visible:outline-none focus-visible:bg-[#181A15]"
                    >
                      <FolderUp className="w-4 h-4 text-[#9B9D96] shrink-0" />
                      <span>Importar Pasta Local</span>
                    </button>

                    {Capacitor.isNativePlatform() && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          requestSharedStorageAction({ type: 'import_folder' });
                        }}
                        className="w-full px-3.5 py-2.5 text-left text-xs text-[#F0F0EC] flex items-center gap-2.5 hover:bg-[#181A15] focus-visible:outline-none focus-visible:bg-[#181A15]"
                      >
                        <FolderInput className="w-4 h-4 text-[#9B9D96] shrink-0" />
                        <span>Ler Pasta Documentos</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setSavePresetModalOpen(true);
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-xs text-[#F0F0EC] flex items-center gap-2.5 hover:bg-[#181A15] focus-visible:outline-none focus-visible:bg-[#181A15]"
                    >
                      <BookmarkPlus className="w-4 h-4 text-[#9B9D96] shrink-0" />
                      <span>Salvar Preset Atual</span>
                    </button>

                    <div className="my-1 border-t border-[#232520]" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleReset()}
                      className="w-full px-3.5 py-2.5 text-left text-xs text-[#FF4D42] flex items-center gap-2.5 hover:bg-[#181A15] focus-visible:outline-none focus-visible:bg-[#181A15]"
                    >
                      <RotateCcw className="w-4 h-4 text-[#FF4D42] shrink-0" />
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
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#FFB800] text-[#0B0C0A] hover:bg-[#FFC933] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F0F0EC]"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{exporting ? 'Salvando...' : 'Salvar Cópia'}</span>
            </button>
          </div>
        </div>

        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          onChange={handlePhotoSelect}
          className="hidden"
        />
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <main
          className={`relative flex-1 min-h-0 flex flex-col p-2.5 bg-[#0B0C0A] overflow-hidden transition-colors ${
            isDragOver ? 'bg-[#181A15]' : ''
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDragOver) setIsDragOver(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setIsDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file && file.type.startsWith('image/')) {
              void loadPhotoFile(file);
            }
          }}
        >
          {image && (
            <div className="pointer-events-none absolute top-4 right-4 z-20 flex items-center gap-1.5">
              <button
                type="button"
                aria-pressed={splitEnabled}
                onClick={() => setSplitEnabled((prev) => !prev)}
                className={`pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                  splitEnabled
                    ? 'bg-[#FFB800] text-[#0B0C0A] border-[#FFB800]'
                    : 'bg-[#0B0C0A]/90 text-[#F0F0EC] border-[#32352D] hover:border-[#FFB800]'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5 shrink-0" />
                <span>Antes | Depois</span>
              </button>
            </div>
          )}

          {(notice || toastMessage || importProgress) && (
            <div className="pointer-events-none absolute top-4 inset-x-4 z-20 flex flex-col items-center gap-1.5 pr-32">
              {importProgress && (
                <div className="pointer-events-auto max-w-full flex items-center gap-2 px-3 py-1.5 text-[11px] font-medium bg-[#11120F] border border-[#FFB800]/60 text-[#FFB800]">
                  <span>
                    Importando {importProgress.current} de {importProgress.total} presets...
                  </span>
                </div>
              )}

              {notice && (
                <div
                  role="alert"
                  className={`pointer-events-auto max-w-full flex items-center gap-2 pl-3 pr-2 py-1.5 text-[11px] font-medium border ${
                    notice.type === 'error'
                      ? 'bg-[#1F1211] border-[#FF4D42]/70 text-[#FF9B95]'
                      : 'bg-[#11120F] border-[#32352D] text-[#FFB800]'
                  }`}
                >
                  <span className="truncate">{notice.text}</span>
                  <button
                    type="button"
                    onClick={() => setNotice(null)}
                    aria-label="Fechar aviso"
                    className="p-0.5 text-[#9B9D96] hover:text-[#F0F0EC] shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {toastMessage && (
                <div
                  role="status"
                  className="pointer-events-auto max-w-full flex items-center gap-2 pl-3 pr-2 py-1.5 text-[11px] font-medium bg-[#11120F] border border-[#00E676]/50 text-[#00E676]"
                >
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{toastMessage}</span>
                  <button
                    type="button"
                    onClick={() => setToastMessage(null)}
                    aria-label="Fechar confirmação"
                    className="p-0.5 text-[#9B9D96] hover:text-[#F0F0EC] shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          )}

          <div
            className={`relative flex-1 min-h-0 flex flex-col border overflow-hidden ${
              isDragOver ? 'border-[#FFB800]' : 'border-[#232520]'
            }`}
          >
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
              <div className="absolute inset-0 z-10 flex items-center justify-center p-6 bg-[#0B0C0A]">
                <div
                  className={`w-full max-w-sm border p-6 flex flex-col items-center text-center gap-4 transition-colors ${
                    isDragOver
                      ? 'border-[#FFB800] bg-[#181A15]'
                      : 'border-[#232520] bg-[#11120F]'
                  }`}
                >
                  <div className="w-11 h-11 bg-[#181A15] border border-[#32352D] flex items-center justify-center text-[#FFB800]">
                    <ImagePlus className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <h1 className="text-sm font-semibold text-[#F0F0EC]">
                      {isDragOver ? 'Solte a imagem para abrir' : 'Nenhuma foto carregada'}
                    </h1>
                    <p className="text-[11px] text-[#9B9D96] leading-relaxed">
                      Arraste uma imagem para esta área ou selecione um arquivo da galeria.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="w-full py-2.5 px-4 text-xs font-semibold bg-[#FFB800] text-[#0B0C0A] hover:bg-[#FFC933] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F0F0EC]"
                  >
                    Selecionar foto
                  </button>
                </div>
              </div>
            )}
          </div>
        </main>

        <aside className="h-[38dvh] lg:h-full lg:w-[340px] shrink-0 flex flex-col bg-[#0B0C0A] border-t border-[#232520] lg:border-t-0 lg:border-l pb-[env(safe-area-inset-bottom)] safe-bottom">
          <div className="shrink-0 grid grid-cols-3 border-b border-[#232520] bg-[#11120F]">
            <button
              type="button"
              aria-pressed={activeTab === 'presets'}
              onClick={() => setActiveTab('presets')}
              className={`py-2.5 text-[11px] font-medium border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#FFB800] ${
                activeTab === 'presets'
                  ? 'border-[#FFB800] text-[#F0F0EC] bg-[#0B0C0A]'
                  : 'border-transparent text-[#9B9D96] hover:text-[#F0F0EC]'
              }`}
            >
              Presets ({totalPresetsCount})
            </button>

            <button
              type="button"
              aria-pressed={activeTab === 'ajustes'}
              onClick={() => setActiveTab('ajustes')}
              className={`py-2.5 text-[11px] font-medium border-b-2 border-l border-l-[#232520] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#FFB800] ${
                activeTab === 'ajustes'
                  ? 'border-b-[#FFB800] text-[#F0F0EC] bg-[#0B0C0A]'
                  : 'border-b-transparent text-[#9B9D96] hover:text-[#F0F0EC]'
              }`}
            >
              Ajustes
            </button>

            <button
              type="button"
              aria-pressed={activeTab === 'foco'}
              onClick={() => setActiveTab('foco')}
              className={`py-2.5 text-[11px] font-medium border-b-2 border-l border-l-[#232520] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#FFB800] ${
                activeTab === 'foco'
                  ? 'border-b-[#FFB800] text-[#F0F0EC] bg-[#0B0C0A]'
                  : 'border-b-transparent text-[#9B9D96] hover:text-[#F0F0EC]'
              }`}
            >
              Foco
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {activeTab === 'presets' ? (
              <div className="h-full flex flex-col">
                <div className="shrink-0 grid grid-cols-2 border-b border-[#232520]">
                  <button
                    type="button"
                    onClick={() => void handleBulkPickFiles()}
                    className="py-2 px-2 flex items-center justify-center gap-1.5 text-[11px] font-medium text-[#F0F0EC] bg-[#11120F] hover:bg-[#181A15] border-r border-[#232520] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#FFB800]"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#FFB800] shrink-0" />
                    <span className="truncate">Drive / Vários</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleBulkPickFolder()}
                    className="py-2 px-2 flex items-center justify-center gap-1.5 text-[11px] font-medium text-[#9B9D96] bg-[#11120F] hover:text-[#F0F0EC] hover:bg-[#181A15] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#FFB800]"
                  >
                    <FolderUp className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Pasta Local</span>
                  </button>
                </div>

                <div className="flex-1 min-h-0 flex items-center lg:items-stretch gap-2 overflow-x-auto lg:overflow-x-hidden lg:overflow-y-auto no-scrollbar lg:grid lg:grid-cols-2 lg:content-start p-3">
                  {BUILT_IN_PRESETS.map((preset) => {
                    const isActive = preset.id === activePresetId;

                    return (
                      <div
                        key={preset.id}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isActive}
                        onClick={() => applyBuiltInPreset(preset)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            applyBuiltInPreset(preset);
                          }
                        }}
                        className={`w-[104px] lg:w-auto h-[84px] shrink-0 relative p-2.5 flex flex-col justify-between cursor-pointer border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                          isActive
                            ? 'border-[#FFB800] bg-[#181A15]'
                            : 'border-[#232520] bg-[#11120F] hover:border-[#32352D]'
                        }`}
                      >
                        <span
                          className={`self-start px-1.5 py-0.5 text-[9px] font-semibold tracking-wider uppercase border ${
                            isActive
                              ? 'border-[#FFB800]/60 text-[#FFB800]'
                              : 'border-[#232520] text-[#9B9D96]'
                          }`}
                        >
                          NATIVO
                        </span>

                        <div className="text-[11px] font-medium leading-tight text-[#F0F0EC] line-clamp-2 break-words">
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
                        role="button"
                        tabIndex={0}
                        aria-pressed={isActive}
                        onClick={() => applyPreset(preset)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            applyPreset(preset);
                          }
                        }}
                        className={`w-[104px] lg:w-auto h-[84px] shrink-0 relative p-2.5 flex flex-col justify-between cursor-pointer border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800] ${
                          isActive
                            ? 'border-[#FFB800] bg-[#181A15]'
                            : 'border-[#232520] bg-[#11120F] hover:border-[#32352D]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`px-1.5 py-0.5 text-[9px] font-semibold tracking-wider uppercase border ${
                              isActive
                                ? 'border-[#FFB800]/60 text-[#FFB800]'
                                : 'border-[#232520] text-[#9B9D96]'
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
                            className="p-1 -mr-1 -mt-1 text-[#6E7068] hover:text-[#FF4D42] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>

                        <div className="text-[11px] font-medium leading-tight text-[#F0F0EC] line-clamp-2 break-words">
                          {preset.name}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className={`h-full relative ${!image ? 'opacity-45 pointer-events-none' : ''}`}>
                {!image && (
                  <div className="sr-only">Abra uma foto para habilitar os controles</div>
                )}
                {activeTab === 'foco' ? (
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
            )}
          </div>
        </aside>
      </div>

      {exportModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-modal-title"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setExportModalOpen(false)}
        >
          <div
            className="w-full max-w-xs bg-[#11120F] border border-[#32352D] p-4 flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#232520] pb-2">
              <span id="export-modal-title" className="text-xs font-semibold uppercase tracking-wider text-[#F0F0EC]">
                Salvar Cópia
              </span>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setExportModalOpen(false)}
                className="p-1 text-[#9B9D96] hover:text-[#F0F0EC] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="flex items-center justify-between gap-2 px-3 py-2.5 bg-[#0B0C0A] border border-[#232520] cursor-pointer">
              <span className="text-[11px] text-[#F0F0EC]">
                Salvar comparação Antes | Depois
              </span>
              <input
                type="checkbox"
                checked={exportComparison}
                onChange={(e) => setExportComparison(e.target.checked)}
                className="w-4 h-4 accent-[#FFB800] cursor-pointer"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleExportConfirm('jpeg')}
                className="py-3 px-3 bg-[#FFB800] text-[#0B0C0A] font-semibold text-xs flex flex-col items-center gap-0.5 hover:bg-[#FFC933] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F0F0EC]"
              >
                <span>JPEG</span>
                <span className="text-[10px] font-normal opacity-80">Qualidade 95%</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExportConfirm('png')}
                className="py-3 px-3 bg-[#181A15] text-[#F0F0EC] border border-[#32352D] font-semibold text-xs flex flex-col items-center gap-0.5 hover:border-[#FFB800] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
              >
                <span>PNG</span>
                <span className="text-[10px] font-normal text-[#9B9D96]">Sem perda</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {savePresetModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-preset-modal-title"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setSavePresetModalOpen(false)}
        >
          <form
            onSubmit={handleSavePresetPrivate}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs bg-[#11120F] border border-[#32352D] p-4 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between border-b border-[#232520] pb-2">
              <span id="save-preset-modal-title" className="text-xs font-semibold uppercase tracking-wider text-[#F0F0EC]">
                Salvar Preset (.xmp)
              </span>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setSavePresetModalOpen(false)}
                className="p-1 text-[#9B9D96] hover:text-[#F0F0EC] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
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
              className="w-full px-3 py-2 bg-[#0B0C0A] border border-[#232520] text-xs text-[#F0F0EC] placeholder:text-[#6E7068] focus:outline-none focus:border-[#FFB800] select-text"
            />

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={!newPresetName.trim()}
                className="flex-1 py-2.5 px-3 text-xs font-semibold bg-[#FFB800] text-[#0B0C0A] hover:bg-[#FFC933] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F0F0EC]"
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
                className="py-2.5 px-3 text-xs font-medium bg-[#181A15] text-[#F0F0EC] border border-[#32352D] hover:border-[#FFB800] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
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
          aria-labelledby="android-storage-modal-title"
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xs bg-[#11120F] border border-[#32352D] p-4 flex flex-col gap-3">
            <span id="android-storage-modal-title" className="text-xs font-semibold uppercase tracking-wider text-[#F0F0EC] border-b border-[#232520] pb-2">
              Acesso à pasta Documentos
            </span>
            <p className="text-[11px] text-[#9B9D96] leading-relaxed">
              Para ler ou exportar arquivos na pasta pública{' '}
              <span className="text-[#F0F0EC] font-medium">Documents/{getSharedFolderPath()}</span>,
              o Android solicitará permissão de armazenamento. Você também pode manter seus presets
              apenas no armazenamento privado do app.
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void handleConsentDecision(true)}
                className="w-full py-2.5 px-3 text-xs font-semibold bg-[#FFB800] text-[#0B0C0A] hover:bg-[#FFC933] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#F0F0EC]"
              >
                Permitir pasta compartilhada
              </button>
              <button
                type="button"
                onClick={() => void handleConsentDecision(false)}
                className="w-full py-2.5 px-3 text-xs font-medium bg-[#181A15] text-[#F0F0EC] border border-[#32352D] hover:border-[#FFB800] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#FFB800]"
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
