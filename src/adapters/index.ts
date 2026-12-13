import { PresetAdapter, PresetParseResult } from '../types/editor';
import { acvAdapter } from './acvParser';
import { cubeAdapter } from './cubeParser';
import { lrtemplateAdapter } from './lrtemplateParser';
import { xmpAdapter } from './xmpParser';

const TEXT_ADAPTERS: ReadonlyArray<PresetAdapter<string>> = [
  xmpAdapter,
  lrtemplateAdapter,
  cubeAdapter,
];

function stringToArrayBuffer(input: string): ArrayBuffer {
  const cleaned = input.includes(',') ? input.slice(input.indexOf(',') + 1) : input;
  const trimmed = cleaned.trim();
  const isBase64 =
    trimmed.length > 0 &&
    trimmed.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(trimmed);

  const binaryStr = isBase64 ? atob(trimmed) : input;
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i) & 0xff;
  }
  return bytes.buffer;
}

export function parsePresetFile(
  fileName: string,
  content: string | ArrayBuffer,
): PresetParseResult {
  const normalizedName = fileName.trim();
  if (!normalizedName) {
    throw new Error('Nome de arquivo não informado.');
  }

  try {
    if (acvAdapter.canParse(normalizedName)) {
      const buffer = content instanceof ArrayBuffer ? content : stringToArrayBuffer(content);
      return acvAdapter.parse(buffer, normalizedName);
    }

    const textAdapter = TEXT_ADAPTERS.find((adapter) => adapter.canParse(normalizedName));
    if (textAdapter) {
      const text =
        typeof content === 'string' ? content : new TextDecoder('utf-8').decode(content);
      return textAdapter.parse(text, normalizedName);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Erro desconhecido ao ler preset.';
    throw new Error(`Falha ao importar "${normalizedName}": ${detail}`);
  }

  throw new Error(
    `Formato não suportado em "${normalizedName}". Use .xmp, .lrtemplate, .cube ou .acv.`,
  );
}
