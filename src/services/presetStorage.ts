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

export type SharedStorageConsent = 'unset' | 'accepted' | 'private_only';

interface WebStoredEntry {
  fileName: string;
  binary: boolean;
  payload: string;
  updatedAt: number;
}

export class StoragePermissionDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoragePermissionDeniedError';
  }
}

const PRIVATE_PRESETS_DIR = 'Presets';
const DEFAULT_SHARED_FOLDER = 'PhotoFlow/Presets';
const SHARED_FOLDER_STORAGE_KEY = 'luminaraw:shared_folder_path';
const CONSENT_STORAGE_KEY = 'luminaraw:shared_storage_consent';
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
  return normalized || DEFAULT_SHARED_FOLDER;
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
    // Mantém em memória na sessão atual caso exceda a cota do localStorage
  }
}

export function getSharedStorageConsent(): SharedStorageConsent {
  if (typeof localStorage === 'undefined') return 'unset';
  const stored = localStorage.getItem(CONSENT_STORAGE_KEY);
  if (stored === 'accepted' || stored === 'private_only') {
    return stored;
  }
  return 'unset';
}

export function setSharedStorageConsent(consent: SharedStorageConsent): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(CONSENT_STORAGE_KEY, consent);
}

export function getSharedFolderPath(): string {
  if (typeof localStorage !== 'undefined') {
    const stored = localStorage.getItem(SHARED_FOLDER_STORAGE_KEY);
    if (stored) return normalizeFolderPath(stored);
  }
  return DEFAULT_SHARED_FOLDER;
}

export function setSharedFolderPath(folderPath: string): string {
  const normalized = normalizeFolderPath(folderPath);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(SHARED_FOLDER_STORAGE_KEY, normalized);
  }
  return normalized;
}

async function checkFilesystemStatus(
  directory: Directory,
  userInitiatedSharedAction: boolean,
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  const status = await Filesystem.checkPermissions();

  if (directory === Directory.Data || directory === Directory.Cache) {
    return;
  }

  if (status.publicStorage === 'granted') {
    return;
  }

  if (!userInitiatedSharedAction) {
    throw new StoragePermissionDeniedError(
      'Permissão de armazenamento compartilhado não concedida.',
    );
  }

  const requested = await Filesystem.requestPermissions();
  if (requested.publicStorage !== 'granted') {
    throw new StoragePermissionDeniedError(
      'Permissão de armazenamento negada. Seus presets continuam protegidos no armazenamento interno privado do app.',
    );
  }
}

async function ensureDirectoryExists(
  directory: Directory,
  folderPath: string,
  userInitiatedSharedAction: boolean,
): Promise<void> {
  await checkFilesystemStatus(directory, userInitiatedSharedAction);

  try {
    await Filesystem.mkdir({
      path: folderPath,
      directory,
      recursive: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/exist/i.test(msg)) {
      throw err;
    }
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
            `${PRIVATE_PRESETS_DIR}/${entry.fileName}`,
            entry.updatedAt,
            result,
          ),
        );
      } catch {
        // Ignora entrada corrompida
      }
    }

    return presets.sort((a, b) => a.name.localeCompare(b.name));
  }

  await ensureDirectoryExists(Directory.Data, PRIVATE_PRESETS_DIR, false);
  const dirListing = await Filesystem.readdir({
    path: PRIVATE_PRESETS_DIR,
    directory: Directory.Data,
  });

  const presets: StoredPreset[] = [];

  for (const fileInfo of dirListing.files) {
    if (fileInfo.type === 'directory') continue;
    const ext = getExtension(fileInfo.name);
    if (!SUPPORTED_EXTENSIONS.has(ext)) continue;

    const fullPath = `${PRIVATE_PRESETS_DIR}/${fileInfo.name}`;
    try {
      if (ext === '.acv') {
        const readRes = await Filesystem.readFile({
          path: fullPath,
          directory: Directory.Data,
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
          directory: Directory.Data,
          encoding: Encoding.UTF8,
        });
        const text = typeof readRes.data === 'string' ? readRes.data : await readRes.data.text();
        const result = parsePresetFile(fileInfo.name, text);
        presets.push(buildStoredPreset(fileInfo.name, fullPath, fileInfo.mtime || Date.now(), result));
      }
    } catch {
      // Ignora arquivo inválido
    }
  }

  return presets.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveUserPreset(
  presetName: string,
  state: EditState,
): Promise<StoredPreset> {
  const baseName = sanitizeBaseName(stripExtension(presetName));
  const fileName = `${baseName}.xmp`;
  const xmpContent = serializeToXmp(baseName, state);
  const parsedResult = parsePresetFile(fileName, xmpContent);
  const now = Date.now();
  const privatePath = `${PRIVATE_PRESETS_DIR}/${fileName}`;

  if (!Capacitor.isNativePlatform()) {
    const entries = loadWebEntries();
    entries.set(fileName, {
      fileName,
      binary: false,
      payload: xmpContent,
      updatedAt: now,
    });
    persistWebEntries(entries);
    return buildStoredPreset(fileName, privatePath, now, parsedResult);
  }

  await ensureDirectoryExists(Directory.Data, PRIVATE_PRESETS_DIR, false);

  await Filesystem.writeFile({
    path: privatePath,
    data: xmpContent,
    directory: Directory.Data,
    encoding: Encoding.UTF8,
    recursive: true,
  });

  return buildStoredPreset(fileName, privatePath, now, parsedResult);
}

export async function exportPresetToDocuments(
  presetName: string,
  state: EditState,
  customSubpath?: string,
): Promise<string> {
  const baseName = sanitizeBaseName(stripExtension(presetName));
  const fileName = `${baseName}.xmp`;
  const xmpContent = serializeToXmp(baseName, state);

  if (!Capacitor.isNativePlatform()) {
    triggerBrowserFileDownload(fileName, xmpContent, 'application/rdf+xml;charset=utf-8');
    return fileName;
  }

  const folderPath = customSubpath ? setSharedFolderPath(customSubpath) : getSharedFolderPath();
  await ensureDirectoryExists(Directory.Documents, folderPath, true);

  const sharedPath = `${folderPath}/${fileName}`;
  await Filesystem.writeFile({
    path: sharedPath,
    data: xmpContent,
    directory: Directory.Documents,
    encoding: Encoding.UTF8,
    recursive: true,
  });

  return `Documents/${sharedPath}`;
}

export async function importPresetsFromDocuments(
  customSubpath?: string,
): Promise<{ imported: StoredPreset[]; errors: string[] }> {
  const imported: StoredPreset[] = [];
  const errors: string[] = [];

  if (!Capacitor.isNativePlatform()) {
    return { imported, errors };
  }

  const folderPath = customSubpath ? setSharedFolderPath(customSubpath) : getSharedFolderPath();
  await ensureDirectoryExists(Directory.Documents, folderPath, true);
  await ensureDirectoryExists(Directory.Data, PRIVATE_PRESETS_DIR, false);

  const dirListing = await Filesystem.readdir({
    path: folderPath,
    directory: Directory.Documents,
  });

  for (const fileInfo of dirListing.files) {
    if (fileInfo.type === 'directory') continue;
    const ext = getExtension(fileInfo.name);
    if (!SUPPORTED_EXTENSIONS.has(ext)) continue;

    const sharedPath = `${folderPath}/${fileInfo.name}`;
    const safeFileName = `${sanitizeBaseName(stripExtension(fileInfo.name))}${ext}`;
    const privatePath = `${PRIVATE_PRESETS_DIR}/${safeFileName}`;
    const now = Date.now();

    try {
      if (ext === '.acv') {
        const readRes = await Filesystem.readFile({
          path: sharedPath,
          directory: Directory.Documents,
        });
        const base64 =
          typeof readRes.data === 'string'
            ? readRes.data
            : arrayBufferToBase64(await readRes.data.arrayBuffer());
        const result = parsePresetFile(safeFileName, base64ToArrayBuffer(base64));

        await Filesystem.writeFile({
          path: privatePath,
          data: base64,
          directory: Directory.Data,
          recursive: true,
        });

        imported.push(buildStoredPreset(safeFileName, privatePath, now, result));
      } else {
        const readRes = await Filesystem.readFile({
          path: sharedPath,
          directory: Directory.Documents,
          encoding: Encoding.UTF8,
        });
        const text = typeof readRes.data === 'string' ? readRes.data : await readRes.data.text();
        const result = parsePresetFile(safeFileName, text);

        await Filesystem.writeFile({
          path: privatePath,
          data: text,
          directory: Directory.Data,
          encoding: Encoding.UTF8,
          recursive: true,
        });

        imported.push(buildStoredPreset(safeFileName, privatePath, now, result));
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `Falha ao ler "${fileInfo.name}".`);
    }
  }

  return { imported, errors };
}

export interface RawPresetInput {
  fileName: string;
  data: string | ArrayBuffer;
}

export async function importRawPresetEntries(
  entries: RawPresetInput[],
  onProgress?: (current: number, total: number) => void,
): Promise<{ imported: StoredPreset[]; skipped: number; errors: string[] }> {
  const imported: StoredPreset[] = [];
  const errors: string[] = [];
  let skipped = 0;

  const supported = entries.filter((item) => {
    const ok = SUPPORTED_EXTENSIONS.has(getExtension(item.fileName));
    if (!ok) skipped++;
    return ok;
  });

  if (supported.length === 0) {
    return { imported, skipped, errors };
  }

  const isNative = Capacitor.isNativePlatform();
  if (isNative) {
    await ensureDirectoryExists(Directory.Data, PRIVATE_PRESETS_DIR, false);
  }
  const webEntries = !isNative ? loadWebEntries() : null;
  const total = supported.length;

  for (let i = 0; i < total; i++) {
    const entry = supported[i];
    onProgress?.(i + 1, total);

    const ext = getExtension(entry.fileName);
    const safeFileName = `${sanitizeBaseName(stripExtension(entry.fileName))}${ext}`;
    const privatePath = `${PRIVATE_PRESETS_DIR}/${safeFileName}`;
    const now = Date.now();

    try {
      if (ext === '.acv') {
        const buffer =
          entry.data instanceof ArrayBuffer
            ? entry.data
            : base64ToArrayBuffer(entry.data);
        const result = parsePresetFile(safeFileName, buffer);
        const base64 = arrayBufferToBase64(buffer);

        if (isNative) {
          await Filesystem.writeFile({
            path: privatePath,
            data: base64,
            directory: Directory.Data,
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

        imported.push(buildStoredPreset(safeFileName, privatePath, now, result));
      } else {
        const text =
          typeof entry.data === 'string'
            ? entry.data
            : new TextDecoder('utf-8').decode(entry.data);
        const result = parsePresetFile(safeFileName, text);

        if (isNative) {
          await Filesystem.writeFile({
            path: privatePath,
            data: text,
            directory: Directory.Data,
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

        imported.push(buildStoredPreset(safeFileName, privatePath, now, result));
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `Erro ao importar "${entry.fileName}".`);
    }
  }

  if (!isNative && webEntries && imported.length > 0) {
    persistWebEntries(webEntries);
  }

  return { imported, skipped, errors };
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
  if (isNative) {
    await ensureDirectoryExists(Directory.Data, PRIVATE_PRESETS_DIR, false);
  }
  const webEntries = !isNative ? loadWebEntries() : null;

  for (const file of fileArray) {
    const ext = getExtension(file.name);
    if (!SUPPORTED_EXTENSIONS.has(ext)) {
      errors.push(`Formato não suportado em "${file.name}".`);
      continue;
    }

    try {
      const safeFileName = `${sanitizeBaseName(stripExtension(file.name))}${ext}`;
      const privatePath = `${PRIVATE_PRESETS_DIR}/${safeFileName}`;
      const now = Date.now();

      if (ext === '.acv') {
        const buffer = await file.arrayBuffer();
        const result = parsePresetFile(safeFileName, buffer);
        const base64 = arrayBufferToBase64(buffer);

        if (isNative) {
          await Filesystem.writeFile({
            path: privatePath,
            data: base64,
            directory: Directory.Data,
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

        imported.push(buildStoredPreset(safeFileName, privatePath, now, result));
      } else {
        const text = await file.text();
        const result = parsePresetFile(safeFileName, text);

        if (isNative) {
          await Filesystem.writeFile({
            path: privatePath,
            data: text,
            directory: Directory.Data,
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

        imported.push(buildStoredPreset(safeFileName, privatePath, now, result));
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

  await checkFilesystemStatus(Directory.Data, false);
  const targetPath =
    typeof presetOrFileName === 'object' && presetOrFileName.path
      ? presetOrFileName.path
      : `${PRIVATE_PRESETS_DIR}/${fileName}`;

  await Filesystem.deleteFile({
    path: targetPath,
    directory: Directory.Data,
  });
}
