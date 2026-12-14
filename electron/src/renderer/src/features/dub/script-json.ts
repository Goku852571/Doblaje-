import type { DubSegment } from './dub-session';
import type { PasteTranslationRow } from '@shared/utils/pasteTranslations';

export function exportScriptJson(
  segments: DubSegment[],
  sourceLanguage: string,
  targetLanguage: string,
) {
  return JSON.stringify(
    {
      format: 'voicestudio-dub-script',
      version: 1,
      sourceLanguage,
      targetLanguage,
      segments: segments.map((segment) => ({
        id: segment.id,
        start: segment.start,
        end: segment.end,
        speaker_id: segment.speaker_id ?? null,
        original: segment.text_original ?? segment.text,
        translation: '',
      })),
    },
    null,
    2,
  );
}

const VALID_FORMATS = new Set([
  'voicestudio-dub-script',
  'voicestudio-dub-script-translation-patch',
  'voicestudio-dub-script-patch',
]);

function languagesMatch(actual: unknown, expected: string): boolean {
  if (typeof actual !== 'string') return false;
  const a = actual.trim().toLowerCase();
  const b = (expected || '').trim().toLowerCase();
  if (!b || b === 'auto' || a === 'auto' || !a) return true;
  if (a === b) return true;
  const baseA = a.split(/[-_]/)[0];
  const baseB = b.split(/[-_]/)[0];
  return Boolean(baseA && baseA === baseB);
}

function parseIndex(id: string): number | null {
  const segWordMatch = /^(?:segment|seg)[-_](\d+)$/i.exec(id);
  if (segWordMatch) {
    const dec = parseInt(segWordMatch[1], 10);
    if (Number.isFinite(dec)) return dec;
  }
  const sMatch = /^s([0-9a-f]+)$/i.exec(id);
  if (sMatch) {
    const hex = parseInt(sMatch[1], 16);
    if (Number.isFinite(hex)) return hex;
  }
  if (/^\d+$/.test(id)) {
    const dec = parseInt(id, 10);
    if (Number.isFinite(dec)) return dec;
  }
  return null;
}

/** Validate the script file before allowing any changes; order may change, identity may not. */
export function importScriptJson(
  text: string,
  segments: DubSegment[],
  sourceLanguage: string,
  targetLanguage: string,
): PasteTranslationRow[] {
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object' || !VALID_FORMATS.has(value.format)) {
    throw new Error('Invalid script');
  }

  const isPatch =
    value.format === 'voicestudio-dub-script-translation-patch' ||
    value.format === 'voicestudio-dub-script-patch' ||
    (Array.isArray(value.segments) && value.segments.length < segments.length);

  const source = value.sourceLanguage ?? value.source_language ?? value.sourceLang;
  const target = value.targetLanguage ?? value.target_language ?? value.targetLang;

  if (
    (value.version !== undefined && value.version !== 1 && value.version !== '1') ||
    !languagesMatch(source, sourceLanguage) ||
    !languagesMatch(target, targetLanguage) ||
    !Array.isArray(value.segments) ||
    value.segments.length === 0 ||
    value.segments.length > segments.length
  ) {
    throw new Error('Invalid script');
  }

  const entries = new Map<string, Record<string, unknown>>();
  const entriesByIndex = new Map<number, Record<string, unknown>>();
  const rawEntries: Record<string, unknown>[] = [];

  for (const entry of value.segments) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      (typeof entry.id !== 'string' && typeof entry.id !== 'number')
    ) {
      throw new Error('Invalid segment');
    }
    const id = String(entry.id);
    if (!id || entries.has(id)) {
      throw new Error('Invalid segment');
    }
    const translation =
      typeof entry.translation === 'string'
        ? entry.translation
        : typeof entry.text === 'string'
          ? entry.text
          : null;
    if (translation == null || !translation.trim()) {
      throw new Error('Invalid segment');
    }
    const normalizedEntry = { ...entry, id, translation: translation.trim() };
    entries.set(id, normalizedEntry);
    rawEntries.push(normalizedEntry);
    const parsedIdx = parseIndex(id);
    if (parsedIdx !== null && !entriesByIndex.has(parsedIdx)) {
      entriesByIndex.set(parsedIdx, normalizedEntry);
    }
  }

  const anyExactMatch = segments.some((s) => entries.has(s.id) || entries.has(String(s.id)));
  const matchedEntries = new Set<Record<string, unknown>>();

  const result = segments.map((segment, index) => {
    let entry = entries.get(segment.id) ?? entries.get(String(segment.id));

    if (!entry) {
      const segIndex = parseIndex(String(segment.id));
      if (segIndex !== null) {
        if (entriesByIndex.has(segIndex)) {
          entry = entriesByIndex.get(segIndex);
        } else if (entries.has(String(segIndex))) {
          entry = entries.get(String(segIndex));
        } else {
          const sIdHex = `s${segIndex.toString(16).padStart(5, '0')}`;
          if (entries.has(sIdHex)) entry = entries.get(sIdHex);
          const sIdDec = `s${segIndex.toString(10).padStart(5, '0')}`;
          if (entries.has(sIdDec)) entry = entries.get(sIdDec);
        }
      }
    }

    if (!entry && !anyExactMatch && rawEntries.length === segments.length) {
      const candidate = rawEntries[index];
      if (candidate) {
        const candId = String(candidate.id ?? '');
        const candIndex = parseIndex(candId);
        if (candIndex === null || candIndex === index) {
          entry = candidate;
        }
      }
    }

    if (!entry) {
      if (isPatch) {
        return {
          id: segment.id,
          index,
          start: segment.start,
          end: segment.end,
          before: segment.text,
          after: segment.text,
          matched: false,
        };
      }
      throw new Error('Script does not match');
    }

    matchedEntries.add(entry);

    const hasStart = entry.start !== undefined && entry.start !== null;
    const hasEnd = entry.end !== undefined && entry.end !== null;

    if (
      (hasStart && Math.abs(Number(entry.start) - segment.start) > 2.0) ||
      (hasEnd && Math.abs(Number(entry.end) - segment.end) > 2.0)
    ) {
      throw new Error('Script does not match');
    }

    return {
      id: segment.id,
      index,
      start: segment.start,
      end: segment.end,
      before: segment.text,
      after: entry.translation as string,
      matched: true,
    };
  });

  if (matchedEntries.size !== rawEntries.length) {
    throw new Error('Script does not match');
  }

  return result;
}
