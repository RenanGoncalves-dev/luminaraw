import { Capacitor } from '@capacitor/core';
import { Encoding, Filesystem } from '@capacitor/filesystem';
import { FilePicker } from '@capawesome/capacitor-file-picker';
import { open as openTauriDialog } from '@tauri-apps/plugin-dialog';
import { readDir, readFile } from '@tauri-apps/plugin-fs';
import {
  RawPresetInput,
  StoredPreset,
  importPresetFiles,
  importRawPresetEntries,
} from './presetStorage';

export interface BulkImportResult {
  imported: StoredPreset[];
  skipped: number;
  errors: string[];
  cancelled?: boolean;
}

export type ImportProgressCallback = (current: number, total: number) => void;

const SUPPORTED_EXT_RE = /\.(xmp|cube|acv|lrtemplate)$/i;

function isSupportedPresetName(name: string): boolean {
  return SUPPORTED_EXT_RE.test(name.trim());
}

function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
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

function base64ToUtf8(base64: string): string {
  const buffer = base64ToArrayBuffer(base64);
  return new TextDecoder('utf-8').decode(buffer);
}

function isCancelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /cancel|dismiss|abort/i.test(msg);
}

function pickWebFiles(directoryMode: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.style.display = 'none';

    if (directoryMode) {
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    } else {
      input.accept = '.xmp,.lrtemplate,.cube,.acv';
    }

    let settled = false;
    const finalize = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };

    input.addEventListener('change', () => {
      finalize(Array.from(input.files ?? []));
    });

    input.addEventListener('cancel', () => finalize([]));

    document.body.appendChild(input);
    input.click();
  });
}

async function readNativeDirectoryRecursive(
  dirUri: string,
  entries: RawPresetInput[],
  depth = 0,
): Promise<void> {
  if (depth > 8) return;
  const listing = await Filesystem.readdir({ path: dirUri });

  for (const item of listing.files) {
    const childUri = item.uri || `${dirUri.replace(/\/+$/, '')}/${item.name}`;
    if (item.type === 'directory') {
      await readNativeDirectoryRecursive(childUri, entries, depth + 1);
      continue;
    }
    if (!isSupportedPresetName(item.name)) continue;

    if (item.name.toLowerCase().endsWith('.acv')) {
      const readRes = await Filesystem.readFile({ path: childUri });
      const buffer =
        typeof readRes.data === 'string'
          ? base64ToArrayBuffer(readRes.data)
          : await readRes.data.arrayBuffer();
      entries.push({ fileName: item.name, data: buffer });
    } else {
      const readRes = await Filesystem.readFile({ path: childUri, encoding: Encoding.UTF8 });
      const text = typeof readRes.data === 'string' ? readRes.data : await readRes.data.text();
      entries.push({ fileName: item.name, data: text });
    }
  }
}

async function readTauriDirectoryRecursive(
  dirPath: string,
  entries: RawPresetInput[],
  depth = 0,
): Promise<void> {
  if (depth > 8) return;
  const items = await readDir(dirPath);

  for (const item of items) {
    const sep = dirPath.includes('\\') ? '\\' : '/';
    const fullPath = `${dirPath.replace(/[\\/]+$/, '')}${sep}${item.name}`;

    if (item.isDirectory) {
      await readTauriDirectoryRecursive(fullPath, entries, depth + 1);
      continue;
    }
    if (!isSupportedPresetName(item.name)) continue;

    const bytes = await readFile(fullPath);
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    entries.push({ fileName: item.name, data: ab });
  }
}

export async function pickMultiplePresets(
  onProgress?: ImportProgressCallback,
): Promise<BulkImportResult> {
  if (Capacitor.isNativePlatform()) {
    try {
      const picked = await FilePicker.pickFiles({
        readData: true,
        limit: 0,
      });

      if (!picked.files || picked.files.length === 0) {
        return { imported: [], skipped: 0, errors: [], cancelled: true };
      }

      const rawInputs: RawPresetInput[] = [];
      let skipped = 0;

      for (const f of picked.files) {
        if (!isSupportedPresetName(f.name)) {
          skipped++;
          continue;
        }

        if (f.data) {
          const isBinary = f.name.toLowerCase().endsWith('.acv');
          rawInputs.push({
            fileName: f.name,
            data: isBinary ? base64ToArrayBuffer(f.data) : base64ToUtf8(f.data),
          });
        } else if (f.path) {
          const isBinary = f.name.toLowerCase().endsWith('.acv');
          if (isBinary) {
            const readRes = await Filesystem.readFile({ path: f.path });
            const buffer =
              typeof readRes.data === 'string'
                ? base64ToArrayBuffer(readRes.data)
                : await readRes.data.arrayBuffer();
            rawInputs.push({ fileName: f.name, data: buffer });
          } else {
            const readRes = await Filesystem.readFile({ path: f.path, encoding: Encoding.UTF8 });
            const text =
              typeof readRes.data === 'string' ? readRes.data : await readRes.data.text();
            rawInputs.push({ fileName: f.name, data: text });
          }
        }
      }

      const res = await importRawPresetEntries(rawInputs, onProgress);
      return {
        imported: res.imported,
        skipped: res.skipped + skipped,
        errors: res.errors,
      };
    } catch (err) {
      if (isCancelError(err)) {
        return { imported: [], skipped: 0, errors: [], cancelled: true };
      }
      throw err;
    }
  }

  if (isTauriDesktop()) {
    const selected = await openTauriDialog({
      multiple: true,
      filters: [{ name: 'Presets', extensions: ['xmp', 'cube', 'acv', 'lrtemplate'] }],
    });
    if (!selected) {
      return { imported: [], skipped: 0, errors: [], cancelled: true };
    }
    const paths = Array.isArray(selected) ? selected : [selected];
    const rawInputs: RawPresetInput[] = [];
    for (const filePath of paths) {
      const name = filePath.split(/[\\/]/).pop() ?? '';
      if (!isSupportedPresetName(name)) continue;
      const bytes = await readFile(filePath);
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      rawInputs.push({ fileName: name, data: ab });
    }
    return importRawPresetEntries(rawInputs, onProgress);
  }

  const files = await pickWebFiles(false);
  if (files.length === 0) {
    return { imported: [], skipped: 0, errors: [], cancelled: true };
  }
  const filtered = files.filter((f) => isSupportedPresetName(f.name));
  const skipped = files.length - filtered.length;
  onProgress?.(1, Math.max(1, filtered.length));
  const res = await importPresetFiles(filtered);
  return { imported: res.imported, skipped, errors: res.errors };
}

export async function pickLocalFolderPresets(
  onProgress?: ImportProgressCallback,
): Promise<BulkImportResult> {
  if (Capacitor.isNativePlatform()) {
    try {
      const dir = await FilePicker.pickDirectory();
      if (!dir.path) {
        return { imported: [], skipped: 0, errors: [], cancelled: true };
      }
      const rawInputs: RawPresetInput[] = [];
      await readNativeDirectoryRecursive(dir.path, rawInputs);
      return importRawPresetEntries(rawInputs, onProgress);
    } catch (err) {
      if (isCancelError(err)) {
        return { imported: [], skipped: 0, errors: [], cancelled: true };
      }
      throw err;
    }
  }

  if (isTauriDesktop()) {
    const selectedDir = await openTauriDialog({
      directory: true,
      recursive: true,
    });
    if (!selectedDir || Array.isArray(selectedDir)) {
      return { imported: [], skipped: 0, errors: [], cancelled: true };
    }
    const rawInputs: RawPresetInput[] = [];
    await readTauriDirectoryRecursive(selectedDir, rawInputs);
    return importRawPresetEntries(rawInputs, onProgress);
  }

  const files = await pickWebFiles(true);
  if (files.length === 0) {
    return { imported: [], skipped: 0, errors: [], cancelled: true };
  }
  const filtered = files.filter((f) => isSupportedPresetName(f.name));
  const skipped = files.length - filtered.length;
  const rawInputs: RawPresetInput[] = [];
  for (let i = 0; i < filtered.length; i++) {
    const file = filtered[i];
    onProgress?.(i + 1, filtered.length);
    const data = file.name.toLowerCase().endsWith('.acv')
      ? await file.arrayBuffer()
      : await file.text();
    rawInputs.push({ fileName: file.name, data });
  }
  const res = await importRawPresetEntries(rawInputs, onProgress);
  return { imported: res.imported, skipped: res.skipped + skipped, errors: res.errors };
}
