import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Download, FolderOpen, ImagePlus, Plus, RotateCcw, Trash2 } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AdjustmentSliders, HslChannelKey } from './components/AdjustmentSliders';
import { EditorCanvas, EditorCanvasHandle } from './components/EditorCanvas';
import {
  StoredPreset,
  exportPresetToDocuments,
  getSharedFolderPath,
  getSharedStorageConsent,
  importPresetFiles,
  importPresetsFromDocuments,
  listStoredPresets,
  removeStoredPreset,
  saveUserPreset,
  setSharedFolderPath,
  setSharedStorageConsent,
} from './services/presetStorage';
import { clearSession, loadSession, saveSession } from './services/sessionStorage';
import { EditState, NumericEditKey, createDefaultEditState } from './types/editor';

interface Notice {
  type: 'warning' | 'error';
  text: string;
}

type PendingSharedAction =
  | { type: 'export_preset'; presetName: string }
  | { type: 'import_folder' };

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Falha ao converter imagem exportada.'));
        return;
      }
      const commaIndex = reader.result.indexOf(',');
      resolve(commaIndex >= 0 ? reader.result.slice(commaIndex + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('Erro ao preparar arquivo para exportação.'));
    reader.readAsDataURL(blob);
  });
}

function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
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
  const presetInputRef = useRef<HTMLInputElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const holdDeleteTimerRef = useRef<number | null>(null);
  const sessionHydratedRef = useRef(false);

  const [canvasKey, setCanvasKey] = useState(0);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [imageBlob, setImageBlob] = useState<Blob | null>(null);
  const [photoName, setPhotoName] = useState('foto');
  const [editState, setEditState] = useState<EditState>(() => createDefaultEditState());
  const [lutIntensity, setLutIntensity] = useState(1);
  const [presets, setPresets] = useState<StoredPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [armedDeleteId, setArmedDeleteId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'presets' | 'ajustes'>('ajustes');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [exporting, setExporting] = useState(false);

  const [showSaveBar, setShowSaveBar] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  const [showFolderBar, setShowFolderBar] = useState(false);
  const [folderPathInput, setFolderPathInput] = useState(() => getSharedFolderPath());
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

  const clearHoldDeleteTimer = () => {
    if (holdDeleteTimerRef.current !== null) {
      window.clearTimeout(holdDeleteTimerRef.current);
      holdDeleteTimerRef.current = null;
    }
  };

  const reloadPresetsFromPrivateStorage = useCallback(async () => {
    try {
      const stored = await listStoredPresets();
      setPresets(stored);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao carregar presets internos.';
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
        // Ignora sessão anterior inválida
      } finally {
        if (!cancelled) {
          sessionHydratedRef.current = true;
        }
      }
    })();

    return () => {
      cancelled = true;
      clearHoldDeleteTimer();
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

  const applyPreset = useCallback((preset: StoredPreset) => {
    setActivePresetId(preset.id);
    setArmedDeleteId(null);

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

  const handlePresetSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const { imported, errors } = await importPresetFiles(files);

    if (imported.length > 0) {
      setPresets((prev) => mergePresetLists(prev, imported));
      setActiveTab('presets');
      setShowFolderBar(false);

      if (imported.length === 1) {
        applyPreset(imported[0]);
      } else {
        const withWarnings = imported.filter((p) => p.result.warnings.length > 0);
        if (withWarnings.length > 0 && errors.length === 0) {
          setNotice({
            type: 'warning',
            text:
              withWarnings.length === 1
                ? `${withWarnings[0].name}: ${withWarnings[0].result.warnings.join(' · ')}`
                : `${withWarnings.length} presets com tags ignoradas.`,
          });
        } else if (errors.length === 0) {
          setNotice(null);
        }
      }
    }

    if (errors.length > 0) {
      setNotice({ type: 'error', text: errors[0] });
    }
  };

  const executeSharedAction = async (action: PendingSharedAction) => {
    const normalizedPath = setSharedFolderPath(folderPathInput);
    setFolderPathInput(normalizedPath);

    try {
      if (action.type === 'export_preset') {
        const savedInternal = await saveUserPreset(action.presetName, editState);
        setPresets((prev) => mergePresetLists(prev, [savedInternal]));
        setActivePresetId(savedInternal.id);

        const destination = await exportPresetToDocuments(
          action.presetName,
          editState,
          normalizedPath,
        );
        setNewPresetName('');
        setShowSaveBar(false);
        setShowFolderBar(false);
        setActiveTab('presets');
        setNotice({ type: 'warning', text: `Preset exportado em ${destination}.` });
      } else {
        const { imported, errors } = await importPresetsFromDocuments(normalizedPath);
        if (imported.length > 0) {
          setPresets((prev) => mergePresetLists(prev, imported));
          setActiveTab('presets');
          setShowFolderBar(false);
          setNotice({
            type: 'warning',
            text: `${imported.length} preset(s) importado(s) de Documents/${normalizedPath}.`,
          });
        } else if (errors.length === 0) {
          setNotice({
            type: 'warning',
            text: `Nenhum preset encontrado em Documents/${normalizedPath}.`,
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

    const consent = getSharedStorageConsent();
    if (consent === 'accepted') {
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
        setShowSaveBar(false);
        setActiveTab('presets');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Falha ao salvar preset privado.';
        setNotice({ type: 'error', text: msg });
        return;
      }
    }
    setNotice({
      type: 'warning',
      text: 'Usando apenas o armazenamento interno privado do app.',
    });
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
      setShowSaveBar(false);
      setActiveTab('presets');
      setNotice(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao salvar preset.';
      setNotice({ type: 'error', text: msg });
    }
  };

  const handleExportPresetShared = () => {
    const targetName =
      newPresetName.trim() ||
      presets.find((p) => p.id === activePresetId)?.name ||
      `${photoName}-preset`;
    requestSharedStorageAction({ type: 'export_preset', presetName: targetName });
  };

  const handleDeletePreset = async (preset: StoredPreset) => {
    try {
      await removeStoredPreset(preset);
      setPresets((prev) => prev.filter((item) => item.id !== preset.id));
      if (activePresetId === preset.id) {
        setActivePresetId(null);
      }
      if (armedDeleteId === preset.id) {
        setArmedDeleteId(null);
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

  const handleReset = async () => {
    const defaults = createDefaultEditState();
    setEditState(defaults);
    setLutIntensity(1);
    setActivePresetId(null);
    setArmedDeleteId(null);
    setNotice(null);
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

  const handleExport = async () => {
    if (!image || !canvasRef.current || exporting) return;

    setExporting(true);
    setNotice(null);

    try {
      const blob = await canvasRef.current.exportImage('image/jpeg', 0.95);
      const outName = `${photoName}-editada-${Date.now()}.jpg`;

      if (Capacitor.isNativePlatform()) {
        await Filesystem.checkPermissions();
        const base64Data = await blobToBase64(blob);
        const saved = await Filesystem.writeFile({
          path: outName,
          data: base64Data,
          directory: Directory.Cache,
        });

        await Share.share({
          title: outName,
          url: saved.uri,
        });
      } else {
        const downloadUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = downloadUrl;
        anchor.download = outName;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao exportar imagem.';
      if (!/cancel|dismiss/i.test(msg)) {
        setNotice({ type: 'error', text: msg });
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className="flex flex-col h-dvh overflow-hidden bg-[#121214] text-zinc-100 select-none"
    >
      <header className="pt-[env(safe-area-inset-top)] safe-top shrink-0 border-b border-zinc-800/80 bg-[#121214]">
        <div className="flex items-center justify-between overflow-x-auto no-scrollbar whitespace-nowrap gap-1.5 px-2 h-12 shrink-0">
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-800/90 text-zinc-100 active:bg-zinc-700 shrink-0"
            >
              <ImagePlus className="w-3.5 h-3.5 shrink-0" />
              <span>Foto</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowFolderBar(false);
                setShowSaveBar((prev) => !prev);
              }}
              className={`flex items-center gap-1 px-2 py-1.5 rounded text-xs font-medium border shrink-0 ${
                showSaveBar
                  ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                  : 'bg-zinc-900 border-zinc-800 text-zinc-200 active:bg-zinc-800'
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Salvar</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSaveBar(false);
                setShowFolderBar((prev) => !prev);
              }}
              className={`flex items-center gap-1 px-2 py-1.5 rounded text-xs font-medium border shrink-0 ${
                showFolderBar
                  ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                  : 'bg-zinc-900 border-zinc-800 text-zinc-200 active:bg-zinc-800'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
              <span>Pasta</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleReset()}
              disabled={!image}
              aria-label="Resetar ajustes"
              className="flex items-center gap-1 px-2 py-1.5 rounded text-xs text-zinc-400 active:text-zinc-100 disabled:opacity-40 shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Reset</span>
            </button>

            <button
              type="button"
              onClick={handleExport}
              disabled={!image || exporting}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-100 text-zinc-950 active:bg-zinc-300 disabled:opacity-40 shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{exporting ? '...' : 'Exportar'}</span>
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

        <input
          ref={presetInputRef}
          type="file"
          multiple
          accept=".xmp,.lrtemplate,.cube,.acv"
          onChange={handlePresetSelect}
          className="hidden"
        />
      </header>

      {pendingSharedAction && (
        <div
          role="dialog"
          aria-modal="true"
          className="px-3 py-2.5 bg-zinc-900 border-b border-zinc-700 shrink-0 flex flex-col gap-2"
        >
          <p className="text-xs text-zinc-200 leading-relaxed">
            Para ler ou exportar presets na pasta compartilhada Documentos (
            <span className="text-zinc-100 font-medium">{folderPathInput}</span>), o app solicitará
            permissão de armazenamento ao Android. Se preferir, você pode recusar e manter seus
            presets apenas no armazenamento interno privado do app.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleConsentDecision(true)}
              className="px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-100 text-zinc-950 active:bg-zinc-300"
            >
              Permitir pasta compartilhada
            </button>
            <button
              type="button"
              onClick={() => void handleConsentDecision(false)}
              className="px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-800 text-zinc-200 border border-zinc-700 active:bg-zinc-700"
            >
              Usar apenas armazenamento privado
            </button>
          </div>
        </div>
      )}

      {showSaveBar && (
        <form
          onSubmit={handleSavePresetPrivate}
          className="flex items-center gap-1.5 px-2.5 py-2 bg-zinc-900/95 border-b border-zinc-800 shrink-0"
        >
          <input
            type="text"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
            placeholder="Nome do preset"
            maxLength={48}
            autoFocus
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500 select-text"
          />
          <button
            type="submit"
            disabled={!newPresetName.trim()}
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-100 text-zinc-950 disabled:opacity-40 shrink-0"
          >
            Salvar
          </button>
          <button
            type="button"
            disabled={!newPresetName.trim()}
            onClick={handleExportPresetShared}
            className="px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-800 text-zinc-200 border border-zinc-700 active:bg-zinc-700 disabled:opacity-40 shrink-0"
          >
            Exportar preset
          </button>
          <button
            type="button"
            onClick={() => setShowSaveBar(false)}
            className="px-1.5 py-1.5 rounded text-xs text-zinc-400 active:text-zinc-200 shrink-0"
          >
            ×
          </button>
        </form>
      )}

      {showFolderBar && (
        <div className="flex flex-col gap-2 px-2.5 py-2 bg-zinc-900/95 border-b border-zinc-800 shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-zinc-400 shrink-0">Documents/</span>
            <input
              type="text"
              value={folderPathInput}
              onChange={(e) => setFolderPathInput(e.target.value)}
              onBlur={() => setFolderPathInput(setSharedFolderPath(folderPathInput))}
              placeholder="LuminaRaw/Presets"
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-zinc-500 select-text"
            />
            <button
              type="button"
              onClick={() => setShowFolderBar(false)}
              className="px-2 py-1.5 rounded text-xs text-zinc-400 active:text-zinc-200 shrink-0"
            >
              ×
            </button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap">
            <button
              type="button"
              onClick={() => presetInputRef.current?.click()}
              className="px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-100 text-zinc-950 active:bg-zinc-300 shrink-0"
            >
              Selecionar arquivos
            </button>

            <button
              type="button"
              onClick={() => requestSharedStorageAction({ type: 'import_folder' })}
              className="px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-800 text-zinc-200 border border-zinc-700 active:bg-zinc-700 shrink-0"
            >
              Importar da pasta
            </button>

            <button
              type="button"
              onClick={handleExportPresetShared}
              className="px-2.5 py-1.5 rounded text-xs font-medium bg-zinc-800 text-zinc-200 border border-zinc-700 active:bg-zinc-700 shrink-0"
            >
              Exportar preset
            </button>
          </div>
        </div>
      )}

      <EditorCanvas
        key={canvasKey}
        ref={canvasRef}
        image={image}
        editState={editState}
        lutIntensity={lutIntensity}
        onOpenPhoto={() => photoInputRef.current?.click()}
        onError={handleError}
      />

      <footer className="max-h-[42dvh] shrink-0 flex flex-col border-t border-zinc-800/80 bg-[#121214] pb-[env(safe-area-inset-bottom)] safe-bottom">
        {notice && (
          <div
            className={`shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 text-xs border-b border-zinc-800/60 ${
              notice.type === 'error'
                ? 'bg-red-950/40 text-red-300'
                : 'bg-amber-950/30 text-amber-300'
            }`}
          >
            <span className="truncate">{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="shrink-0 px-1 text-zinc-400 active:text-zinc-200"
              aria-label="Fechar aviso"
            >
              ×
            </button>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto">
          {activeTab === 'presets' ? (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-3 py-3">
              <button
                type="button"
                onClick={() => presetInputRef.current?.click()}
                className="shrink-0 px-3 py-2 rounded border border-dashed border-zinc-700 bg-zinc-900/40 text-xs text-zinc-300 active:bg-zinc-800"
              >
                + Importar
              </button>

              {presets.map((preset) => {
                const isActive = preset.id === activePresetId;
                const isArmed = preset.id === armedDeleteId;

                return (
                  <div
                    key={preset.id}
                    onContextMenu={(e) => e.preventDefault()}
                    onTouchStart={() => {
                      clearHoldDeleteTimer();
                      holdDeleteTimerRef.current = window.setTimeout(() => {
                        setArmedDeleteId(preset.id);
                      }, 450);
                    }}
                    onTouchEnd={clearHoldDeleteTimer}
                    onTouchMove={clearHoldDeleteTimer}
                    onTouchCancel={clearHoldDeleteTimer}
                    className={`shrink-0 flex items-center gap-2 pl-3 pr-2 py-2 rounded border transition-colors ${
                      isArmed
                        ? 'border-red-500/70 bg-red-950/30 text-zinc-100'
                        : isActive
                          ? 'border-zinc-300 bg-zinc-800 text-zinc-100'
                          : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 active:bg-zinc-800'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => applyPreset(preset)}
                      className="text-left min-w-0"
                    >
                      <div className="text-xs font-medium max-w-[8.5rem] truncate">
                        {preset.name}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        {preset.extension.slice(1)}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeletePreset(preset);
                      }}
                      aria-label={`Excluir ${preset.name}`}
                      className={`p-1 rounded transition-colors ${
                        isArmed
                          ? 'text-red-300 bg-red-950/60'
                          : 'text-zinc-500 hover:text-red-400 active:text-red-400'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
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

        <nav className="shrink-0 grid grid-cols-2 border-t border-zinc-800/80">
          <button
            type="button"
            onClick={() => setActiveTab('presets')}
            className={`py-2.5 text-xs font-medium ${
              activeTab === 'presets'
                ? 'text-zinc-100 border-t-2 border-zinc-200'
                : 'text-zinc-500'
            }`}
          >
            Presets{presets.length > 0 ? ` (${presets.length})` : ''}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('ajustes')}
            className={`py-2.5 text-xs font-medium ${
              activeTab === 'ajustes'
                ? 'text-zinc-100 border-t-2 border-zinc-200'
                : 'text-zinc-500'
            }`}
          >
            Ajustes
          </button>
        </nav>
      </footer>
    </div>
  );
};

export default App;
