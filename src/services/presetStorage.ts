import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { parsePresetFile } from '../adapters';
import { serializeToXmp } from '../adapters/xmpSerializer';
import { EditState, PresetParseResult } from '../types/editor';

export interface StoredPreset {
  id: string;
  name: string;
  fileName: string;
  extension: string;
  path: string;
  updatedAt: number;
  result: PresetParseResult;
}

export interface PresetFolderConfig {
  directory: Directory;
  folderPath: string;
}

interface WebStoredEntry {
  fileName: string;
  binary: boolean;
  payload: string;
  updatedAt: number;
}

const DEFAULT_FOLDER_PATH = 'LuminaRaw/Presets';
const CONFIG_STORAGE_KEY = 'luminaraw:preset_folder_config';
const WEB_PRESETS_STORAGE_KEY = 'luminaraw:stored_presets_v1';
const SUPPORTED_EXTENSIONS = new Set(['.xmp', '.lrtemplate', '.cube', '.acv']);

const webMemoryFallback = new Map<string, WebStoredEntry>();

function getExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
}

function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

function sanitizeBaseName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Preset';
}

function normalizeFolderPath(folderPath: string): string {
  const normalized = folderPath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  return normalized || DEFAULT_FOLDER_PATH;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const cleaned = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const binary = atob(cleaned.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i) & 0xff;
  }
  return bytes.buffer;
}

function triggerBrowserFileDownload(fileName: string, content: BlobPart, mimeType: string): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadWebEntries(): Map<string, WebStoredEntry> {
  const entries = new Map<string, WebStoredEntry>(webMemoryFallback);
  if (typeof localStorage === 'undefined') return entries;

  try {
    const raw = localStorage.getItem(WEB_PRESETS_STORAGE_KEY);
    if (!raw) return entries;
    const parsed = JSON.parse(raw) as WebStoredEntry[];
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item.fileName === 'string' && typeof item.payload === 'string') {
          entries.set(item.fileName, item);
        }
      }
    }
  } catch {
    return entries;
  }

  return entries;
}

function persistWebEntries(entries: Map<string, WebStoredEntry>): void {
  webMemoryFallback.clear();
  for (const [k, v] of entries.entries()) {
    webMemoryFallback.set(k, v);
  }

  if (typeof localStorage === 'undefined') return;

  try {
    const serialized = JSON.stringify(Array.from(entries.values()));
    localStorage.setItem(WEB_PRESETS_STORAGE_KEY, serialized);
  } catch {
    // Mantém em memória na sessão atual caso exceda a cota de 5MB do localStorage (ex: LUTs 64^3).
  }
}

export function getPresetFolderConfig(): PresetFolderConfig {
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PresetFolderConfig>;
        const directory = parsed.directory ?? Directory.Documents;
        const folderPath = normalizeFolderPath(parsed.folderPath ?? DEFAULT_FOLDER_PATH);
        return { directory, folderPath };
      }
    } catch {
      // Usa configuração padrão
    }
  }

  return {
    directory: Directory.Documents,
    folderPath: DEFAULT_FOLDER_PATH,
  };
}

export async function setPresetFolderConfig(
  nextConfig: Partial<PresetFolderConfig>,
): Promise<PresetFolderConfig> {
  const current = getPresetFolderConfig();
  const updated: PresetFolderConfig = {
    directory: nextConfig.directory ?? current.directory,
    folderPath: normalizeFolderPath(nextConfig.folderPath ?? current.folderPath),
  };

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(updated));
  }

  await ensurePresetDirectory();
  return updated;
}

async function ensureNativePermissions(): Promise<void> {
  try {
    const status = await Filesystem.checkPermissions();
    if (status.publicStorage !== 'granted') {
      await Filesystem.requestPermissions();
    }
  } catch {
    // Android 13+ Scoped Storage permite acesso a pastas próprias em Documents sem permissão legada.
  }
}

export async function ensurePresetDirectory(): Promise<PresetFolderConfig> {
  const config = getPresetFolderConfig();
  if (!Capacitor.isNativePlatform()) {
    return config;
  }

  await ensureNativePermissions();

  try {
    await Filesystem.mkdir({
      path: config.folderPath,
      directory: config.directory,
      recursive: true,
    });
    return config;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/exist/i.test(msg)) {
      return config;
    }

    if (config.directory === Directory.Documents) {
      const fallback: PresetFolderConfig = {
        directory: Directory.External,
        folderPath: config.folderPath,
      };
      try {
        await Filesystem.mkdir({
          path: fallback.folderPath,
          directory: fallback.directory,
          recursive: true,
        });
      } catch (fallbackErr) {
        const fbMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
        if (!/exist/i.test(fbMsg)) {
          throw fallbackErr;
        }
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(fallback));
      }
      return fallback;
    }

    throw err;
  }
}

function buildStoredPreset(
  fileName: string,
  path: string,
  updatedAt: number,
  result: PresetParseResult,
): StoredPreset {
  return {
    id: path,
    name: stripExtension(fileName),
    fileName,
    extension: getExtension(fileName),
    path,
    updatedAt,
    result,
  };
}

export async function listStoredPresets(): Promise<StoredPreset[]> {
  if (!Capacitor.isNativePlatform()) {
    const entries = loadWebEntries();
    const presets: StoredPreset[] = [];

    for (const entry of entries.values()) {
      const ext = getExtension(entry.fileName);
      if (!SUPPORTED_EXTENSIONS.has(ext)) continue;

      try {
        const content = entry.binary ? base64ToArrayBuffer(entry.payload) : entry.payload;
        const result = parsePresetFile(entry.fileName, content);
        presets.push(
          buildStoredPreset(
            entry.fileName,
            `${DEFAULT_FOLDER_PATH}/${entry.fileName}`,
            entry.updatedAt,
            result,
          ),
        );
      } catch {
        // Ignora arquivos corrompidos sem bloquear o carregamento da pasta
      }
    }

    return presets.sort((a, b) => a.name.localeCompare(b.name));
  }

  const config = await ensurePresetDirectory();
  const dirListing = await Filesystem.readdir({
    path: config.folderPath,
    directory: config.directory,
  });

  const presets: StoredPreset[] = [];

  for (const fileInfo of dirListing.files) {
    if (fileInfo.type === 'directory') continue;
    const ext = getExtension(fileInfo.name);
    if (!SUPPORTED_EXTENSIONS.has(ext)) continue;

    const fullPath = `${config.folderPath}/${fileInfo.name}`;
    try {
      if (ext === '.acv') {
        const readRes = await Filesystem.readFile({
          path: fullPath,
          directory: config.directory,
        });
        const buffer =
          typeof readRes.data === 'string'
            ? base64ToArrayBuffer(readRes.data)
            : await readRes.data.arrayBuffer();
        const result = parsePresetFile(fileInfo.name, buffer);
        presets.push(buildStoredPreset(fileInfo.name, fullPath, fileInfo.mtime || Date.now(), result));
      } else {
        const readRes = await Filesystem.readFile({
          path: fullPath,
          directory: config.directory,
          encoding: Encoding.UTF8,
        });
        const text = typeof readRes.data === 'string' ? readRes.data : await readRes.data.text();
        const result = parsePresetFile(fileInfo.name, text);
        presets.push(buildStoredPreset(fileInfo.name, fullPath, fileInfo.mtime || Date.now(), result));
      }
    } catch {
      // Ignora arquivo inválido na pasta
    }
  }

  return presets.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveUserPreset(
  presetName: string,
  state: EditState,
  options?: { downloadOnWeb?: boolean },
): Promise<StoredPreset> {
  const baseName = sanitizeBaseName(stripExtension(presetName));
  const fileName = `${baseName}.xmp`;
  const xmpContent = serializeToXmp(baseName, state);
  const parsedResult = parsePresetFile(fileName, xmpContent);
  const now = Date.now();

  if (!Capacitor.isNativePlatform()) {
    const entries = loadWebEntries();
    entries.set(fileName, {
      fileName,
      binary: false,
      payload: xmpContent,
      updatedAt: now,
    });
    persistWebEntries(entries);

    if (options?.downloadOnWeb) {
      triggerBrowserFileDownload(fileName, xmpContent, 'application/rdf+xml;charset=utf-8');
    }

    return buildStoredPreset(fileName, `${DEFAULT_FOLDER_PATH}/${fileName}`, now, parsedResult);
  }

  const config = await ensurePresetDirectory();
  const fullPath = `${config.folderPath}/${fileName}`;

  await Filesystem.writeFile({
    path: fullPath,
    data: xmpContent,
    directory: config.directory,
    encoding: Encoding.UTF8,
    recursive: true,
  });

  return buildStoredPreset(fileName, fullPath, now, parsedResult);
}

export async function exportPresetXmp(presetName: string, state: EditState): Promise<string | null> {
  const saved = await saveUserPreset(presetName, state, { downloadOnWeb: true });
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  const config = getPresetFolderConfig();
  const uriRes = await Filesystem.getUri({
    path: saved.path,
    directory: config.directory,
  });
  return uriRes.uri;
}

export async function importPresetFiles(
  files: FileList | File[],
): Promise<{ imported: StoredPreset[]; errors: string[] }> {
  const fileArray = Array.from(files);
  const imported: StoredPreset[] = [];
  const errors: string[] = [];

  if (fileArray.length === 0) {
    return { imported, errors };
  }

  const isNative = Capacitor.isNativePlatform();
  const config = isNative ? await ensurePresetDirectory() : getPresetFolderConfig();
  const webEntries = !isNative ? loadWebEntries() : null;

  for (const file of fileArray) {
    const ext = getExtension(file.name);
    if (!SUPPORTED_EXTENSIONS.has(ext)) {
      errors.push(`Formato não suportado em "${file.name}".`);
      continue;
    }

    try {
      const safeFileName = `${sanitizeBaseName(stripExtension(file.name))}${ext}`;
      const fullPath = `${config.folderPath}/${safeFileName}`;
      const now = Date.now();

      if (ext === '.acv') {
        const buffer = await file.arrayBuffer();
        const result = parsePresetFile(safeFileName, buffer);
        const base64 = arrayBufferToBase64(buffer);

        if (isNative) {
          await Filesystem.writeFile({
            path: fullPath,
            data: base64,
            directory: config.directory,
            recursive: true,
          });
        } else if (webEntries) {
          webEntries.set(safeFileName, {
            fileName: safeFileName,
            binary: true,
            payload: base64,
            updatedAt: now,
          });
        }

        imported.push(buildStoredPreset(safeFileName, fullPath, now, result));
      } else {
        const text = await file.text();
        const result = parsePresetFile(safeFileName, text);

        if (isNative) {
          await Filesystem.writeFile({
            path: fullPath,
            data: text,
            directory: config.directory,
            encoding: Encoding.UTF8,
            recursive: true,
          });
        } else if (webEntries) {
          webEntries.set(safeFileName, {
            fileName: safeFileName,
            binary: false,
            payload: text,
            updatedAt: now,
          });
        }

        imported.push(buildStoredPreset(safeFileName, fullPath, now, result));
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `Erro ao importar "${file.name}".`);
    }
  }

  if (!isNative && webEntries && imported.length > 0) {
    persistWebEntries(webEntries);
  }

  return { imported, errors };
}

export async function removeStoredPreset(presetOrFileName: StoredPreset | string): Promise<void> {
  const fileName =
    typeof presetOrFileName === 'string'
      ? presetOrFileName.split('/').pop() ?? presetOrFileName
      : presetOrFileName.fileName;

  if (!Capacitor.isNativePlatform()) {
    const entries = loadWebEntries();
    entries.delete(fileName);
    persistWebEntries(entries);
    return;
  }

  const config = getPresetFolderConfig();
  const targetPath =
    typeof presetOrFileName === 'object' && presetOrFileName.path
      ? presetOrFileName.path
      : `${config.folderPath}/${fileName}`;

  await Filesystem.deleteFile({
    path: targetPath,
    directory: config.directory,
  });
}
