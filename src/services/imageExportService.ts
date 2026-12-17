import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';

export type ExportImageFormat = 'jpeg' | 'png';

export interface ExportImageOptions {
  format?: ExportImageFormat;
  quality?: number;
  preferPicturesDirectory?: boolean;
  comparison?: boolean;
}

export interface ExportImageResult {
  fileName: string;
  savedPath: string;
  uri?: string;
  message: string;
}

export type CanvasBlobProvider =
  | Blob
  | ((mimeType: 'image/jpeg' | 'image/png', quality: number) => Promise<Blob>);

const DOCUMENTS_EXPORT_DIR = 'PhotoFlow/Exportadas';
const PICTURES_EXPORT_DIR = 'Pictures/PhotoFlow';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function generateUniqueExportFileName(
  format: ExportImageFormat = 'jpeg',
  date = new Date(),
  collisionIndex = 0,
  comparison = false,
): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  const ext = format === 'png' ? 'png' : 'jpg';
  const suffix = collisionIndex > 0 ? `_${collisionIndex}` : '';
  const prefix = comparison ? 'PhotoFlow_Compare' : 'PhotoFlow';
  return `${prefix}_${yyyy}${mm}${dd}_${hh}${min}${ss}${suffix}.${ext}`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Falha ao codificar imagem para gravação.'));
        return;
      }
      const commaIndex = reader.result.indexOf(',');
      resolve(commaIndex >= 0 ? reader.result.slice(commaIndex + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('Erro de leitura ao preparar imagem exportada.'));
    reader.readAsDataURL(blob);
  });
}

function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const downloadUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1500);
}

async function ensureStoragePermission(): Promise<void> {
  const current = await Filesystem.checkPermissions();
  if (current.publicStorage === 'granted') {
    return;
  }

  const requested = await Filesystem.requestPermissions();
  if (requested.publicStorage !== 'granted') {
    throw new Error('Permissão de armazenamento negada. A foto original não foi alterada.');
  }
}

async function fileExists(directory: Directory, path: string): Promise<boolean> {
  try {
    await Filesystem.stat({ path, directory });
    return true;
  } catch {
    return false;
  }
}

async function resolveNonDestructiveFileName(
  directory: Directory,
  folderPath: string,
  format: ExportImageFormat,
  now: Date,
  comparison = false,
): Promise<string> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const candidate = generateUniqueExportFileName(format, now, attempt, comparison);
    const exists = await fileExists(directory, `${folderPath}/${candidate}`);
    if (!exists) {
      return candidate;
    }
  }
  return generateUniqueExportFileName(format, now, now.getMilliseconds() + 100, comparison);
}

export async function exportEditedImage(
  source: CanvasBlobProvider,
  options?: ExportImageOptions,
): Promise<ExportImageResult> {
  const format: ExportImageFormat = options?.format ?? 'jpeg';
  const mimeType: 'image/jpeg' | 'image/png' = format === 'png' ? 'image/png' : 'image/jpeg';
  const quality = Math.min(1, Math.max(0.1, options?.quality ?? 0.95));
  const comparison = Boolean(options?.comparison);
  const now = new Date();

  const blob = typeof source === 'function' ? await source(mimeType, quality) : source;

  if (!Capacitor.isNativePlatform()) {
    const fileName = generateUniqueExportFileName(format, now, 0, comparison);
    triggerBrowserDownload(blob, fileName);
    return {
      fileName,
      savedPath: fileName,
      message: `Cópia baixada como ${fileName}`,
    };
  }

  await ensureStoragePermission();
  const base64Data = await blobToBase64(blob);

  if (options?.preferPicturesDirectory) {
    try {
      const picFileName = await resolveNonDestructiveFileName(
        Directory.ExternalStorage,
        PICTURES_EXPORT_DIR,
        format,
        now,
        comparison,
      );
      const picRelativePath = `${PICTURES_EXPORT_DIR}/${picFileName}`;
      const savedPic = await Filesystem.writeFile({
        path: picRelativePath,
        data: base64Data,
        directory: Directory.ExternalStorage,
        recursive: true,
      });

      const displayPicPath = `Pictures/PhotoFlow/${picFileName}`;
      return {
        fileName: picFileName,
        savedPath: displayPicPath,
        uri: savedPic.uri,
        message: `Cópia salva em ${displayPicPath}`,
      };
    } catch {
      // Em Android 11+ (Scoped Storage), faz fallback seguro para Directory.Documents
    }
  }

  const docFileName = await resolveNonDestructiveFileName(
    Directory.Documents,
    DOCUMENTS_EXPORT_DIR,
    format,
    now,
    comparison,
  );
  const docRelativePath = `${DOCUMENTS_EXPORT_DIR}/${docFileName}`;
  const savedDoc = await Filesystem.writeFile({
    path: docRelativePath,
    data: base64Data,
    directory: Directory.Documents,
    recursive: true,
  });

  const displayDocPath = `Documentos/${DOCUMENTS_EXPORT_DIR}/${docFileName}`;
  return {
    fileName: docFileName,
    savedPath: displayDocPath,
    uri: savedDoc.uri,
    message: `Cópia salva em ${displayDocPath}`,
  };
}
