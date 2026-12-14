import { expect, it } from 'vitest';
import { exportScriptJson, importScriptJson } from './script-json';
import type { DubSegment } from './dub-session';

const segments: DubSegment[] = [
  {
    id: 'a',
    start: 0,
    end: 1,
    text_original: 'Hello',
    text: 'Previous translation',
    speaker_id: 'speaker-1',
  },
  { id: 'b', start: 1, end: 2, text_original: 'World', text: 'World' },
];
function translated() {
  const value = JSON.parse(exportScriptJson(segments, 'en', 'es'));
  value.segments[0].translation = 'Hola';
  value.segments[1].translation = 'Mundo';
  return value;
}
it('exports original dialogue, detected language, timings and speakers without existing translations', () => {
  const value = JSON.parse(exportScriptJson(segments, 'en', 'es'));
  expect(value.sourceLanguage).toBe('en');
  expect(value.segments[0]).toEqual({
    id: 'a',
    start: 0,
    end: 1,
    speaker_id: 'speaker-1',
    original: 'Hello',
    translation: '',
  });
});
it('matches reordered translations by ID and leaves source data untouched', () => {
  const value = translated();
  value.segments.reverse();
  const rows = importScriptJson(JSON.stringify(value), segments, 'en', 'es');
  expect(rows.map((row) => [row.id, row.after])).toEqual([
    ['a', 'Hola'],
    ['b', 'Mundo'],
  ]);
  expect(segments[0].text).toBe('Previous translation');
});
it.each([
  (v: any) => {
    v.targetLanguage = 'fr';
  },
  (v: any) => {
    v.sourceLanguage = 'fr';
  },
  (v: any) => {
    v.version = 2;
  },
  (v: any) => {
    v.segments[1].id = 'a';
  },
  (v: any) => {
    v.segments[1].id = 'unknown';
  },
  (v: any) => {
    v.segments[0].start = 10;
  },
  (v: any) => {
    v.segments[0].translation = ' ';
  },
  (v: any) => {
    v.segments[0].translation = 42;
  },
])('rejects mismatched or invalid scripts (%#)', (mutate) => {
  const value = translated();
  mutate(value);
  expect(() => importScriptJson(JSON.stringify(value), segments, 'en', 'es')).toThrow();
});
it('accepts script when speaker assignments have been changed in the project', () => {
  const value = translated();
  value.segments[0].speaker_id = 'other-speaker';
  const rows = importScriptJson(JSON.stringify(value), segments, 'en', 'es');
  expect(rows[0].matched).toBe(true);
  expect(rows[0].after).toBe('Hola');
});
it('accepts script when original text has minor edits', () => {
  const value = translated();
  value.segments[0].original = 'Edited original text';
  const rows = importScriptJson(JSON.stringify(value), segments, 'en', 'es');
  expect(rows[0].matched).toBe(true);
  expect(rows[0].after).toBe('Hola');
});
it('accepts partial voicestudio-dub-script and preserves unprovided segments', () => {
  const value = translated();
  value.segments.pop();
  const rows = importScriptJson(JSON.stringify(value), segments, 'en', 'es');
  expect(rows).toHaveLength(2);
  expect(rows[0].matched).toBe(true);
  expect(rows[0].after).toBe('Hola');
  expect(rows[1].matched).toBe(false);
  expect(rows[1].after).toBe('World');
});
it('rejects malformed JSON', () => {
  expect(() => importScriptJson('{', segments, 'en', 'es')).toThrow();
});

it('accepts simplified JSON scripts with only id and translation', () => {
  const zhSegments: DubSegment[] = [
    {
      id: 's00000',
      start: 0,
      end: 5.5,
      text_original: '我大姐顾青兰十八岁进华尔街，二十四岁执掌百亿基金。',
      text: '我大姐顾青兰十八岁进华尔街，二十四岁执掌百亿基金。',
      speaker_id: 'Speaker 1',
    },
    {
      id: 's00001',
      start: 5.5,
      end: 11.2,
      text_original: '我二姐顾明月二十岁医学双博士，主刀手术。',
      text: '我二姐顾明月二十岁医学双博士，主刀手术。',
      speaker_id: 'Speaker 1',
    },
  ];

  const simplifiedJson = JSON.stringify({
    format: 'voicestudio-dub-script',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [
      {
        id: 's00000',
        translation:
          'Mi hermana mayor, Gu Qinglan, entró en Wall Street a los 18 años y a los 24 ya dirigía un fondo de diez mil millones.',
      },
      {
        id: 's00001',
        translation:
          'Mi segunda hermana, Gu Mingyue, obtuvo dos doctorados en Medicina a los 20 años. En todas las operaciones que ha dirigido,',
      },
    ],
  });

  const rows = importScriptJson(simplifiedJson, zhSegments, 'zh', 'es');
  expect(rows).toHaveLength(2);
  expect(rows[0].id).toBe('s00000');
  expect(rows[0].after).toBe(
    'Mi hermana mayor, Gu Qinglan, entró en Wall Street a los 18 años y a los 24 ya dirigía un fondo de diez mil millones.',
  );
  expect(rows[1].id).toBe('s00001');
  expect(rows[1].after).toBe(
    'Mi segunda hermana, Gu Mingyue, obtuvo dos doctorados en Medicina a los 20 años. En todas las operaciones que ha dirigido,',
  );
  expect(rows[0].matched).toBe(true);
  expect(rows[1].matched).toBe(true);
});

it('accepts language subtag variants and auto sourceLanguage', () => {
  const zhSegments: DubSegment[] = [
    { id: 's00000', start: 0, end: 1, text_original: '你好', text: '你好' },
  ];
  const json = JSON.stringify({
    format: 'voicestudio-dub-script',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [{ id: 's00000', translation: 'Hola' }],
  });
  expect(importScriptJson(json, zhSegments, 'zh-CN', 'es-ES')[0].after).toBe('Hola');
  expect(importScriptJson(json, zhSegments, 'auto', 'es')[0].after).toBe('Hola');
});

it('accepts alternative text key for translation', () => {
  const zhSegments: DubSegment[] = [
    { id: 's00000', start: 0, end: 1, text_original: '你好', text: '你好' },
  ];
  const json = JSON.stringify({
    format: 'voicestudio-dub-script',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [{ id: 's00000', text: 'Hola mundo' }],
  });
  expect(importScriptJson(json, zhSegments, 'zh', 'es')[0].after).toBe('Hola mundo');
});

it('accepts voicestudio-dub-script-translation-patch format matching all segments', () => {
  const zhSegments: DubSegment[] = [
    { id: 's00000', start: 0, end: 3, text_original: '这些是你们的工资卡', text: '工资卡' },
    { id: 's00001', start: 3, end: 6, text_original: '以后每个月把工资交给我', text: '交给我' },
  ];
  const patchJson = JSON.stringify({
    format: 'voicestudio-dub-script-translation-patch',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [
      {
        id: 's00000',
        translation: 'Estas son las tarjetas donde cobran sus sueldos. De ahora en adelante, las tres me entregarán el salario cada mes.',
      },
      {
        id: 's00001',
        translation: 'Después, mamá lo repartirá por igual. Da lo mismo quién gane más o menos.',
      },
    ],
  });
  const rows = importScriptJson(patchJson, zhSegments, 'zh', 'es');
  expect(rows).toHaveLength(2);
  expect(rows[0].matched).toBe(true);
  expect(rows[0].after).toBe(
    'Estas son las tarjetas donde cobran sus sueldos. De ahora en adelante, las tres me entregarán el salario cada mes.',
  );
  expect(rows[1].matched).toBe(true);
  expect(rows[1].after).toBe(
    'Después, mamá lo repartirá por igual. Da lo mismo quién gane más o menos.',
  );
});

it('accepts partial voicestudio-dub-script-translation-patch and preserves unpatched segments', () => {
  const threeSegments: DubSegment[] = [
    { id: 's00000', start: 0, end: 2, text_original: 'uno', text: 'uno' },
    { id: 's00001', start: 2, end: 4, text_original: 'dos', text: 'dos original' },
    { id: 's00002', start: 4, end: 6, text_original: 'tres', text: 'tres original' },
  ];
  const patchJson = JSON.stringify({
    format: 'voicestudio-dub-script-translation-patch',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [
      { id: 's00001', translation: 'dos traducido' },
    ],
  });
  const rows = importScriptJson(patchJson, threeSegments, 'zh', 'es');
  expect(rows).toHaveLength(3);
  expect(rows[0].matched).toBe(false);
  expect(rows[0].after).toBe('uno');
  expect(rows[1].matched).toBe(true);
  expect(rows[1].after).toBe('dos traducido');
  expect(rows[2].matched).toBe(false);
  expect(rows[2].after).toBe('tres original');
});

it('rejects patch containing unknown segment IDs not present in project', () => {
  const twoSegments: DubSegment[] = [
    { id: 's00000', start: 0, end: 2, text_original: 'uno', text: 'uno' },
    { id: 's00001', start: 2, end: 4, text_original: 'dos', text: 'dos' },
  ];
  const invalidPatch = JSON.stringify({
    format: 'voicestudio-dub-script-translation-patch',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [
      { id: 's99999', translation: 'no existe' },
    ],
  });
  expect(() => importScriptJson(invalidPatch, twoSegments, 'zh', 'es')).toThrow();
});

it('matches segment IDs across format styles (hex s00000, decimal, segment-N)', () => {
  const namedSegments: DubSegment[] = [
    { id: 'segment-0', start: 0, end: 1, text_original: 'a', text: 'a' },
    { id: 'seg_1', start: 1, end: 2, text_original: 'b', text: 'b' },
  ];
  const patchJson = JSON.stringify({
    format: 'voicestudio-dub-script-translation-patch',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [
      { id: 's00000', translation: 'cero' },
      { id: 's00001', translation: 'uno' },
    ],
  });
  const rows = importScriptJson(patchJson, namedSegments, 'zh', 'es');
  expect(rows[0].matched).toBe(true);
  expect(rows[0].after).toBe('cero');
  expect(rows[1].matched).toBe(true);
  expect(rows[1].after).toBe('uno');
});

it('accepts both full exported script format and simplified translation patch format', () => {
  const dubSegments: DubSegment[] = [
    {
      id: 's00000',
      start: 0,
      end: 12,
      speaker_id: 'Speaker 2', // changed from Speaker 1 in session
      text_original: '王雪 就是刚才从地头经过那个大学生',
      text: '王雪 就是刚才从地头经过那个大学生',
    },
    {
      id: 's00001',
      start: 12.83,
      end: 18.5,
      speaker_id: 'Speaker 1',
      text_original: '第二段文字',
      text: '第二段文字',
    },
  ];

  // Full format (as in guion_doblaje_espanol_completo.json)
  const fullFormatJson = JSON.stringify({
    format: 'voicestudio-dub-script',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [
      {
        id: 's00000',
        start: 0,
        end: 12,
        speaker_id: 'Speaker 1',
        original: '王雪 就是刚才从地头经过那个大学生 签字吧', // slight variation in original
        translation: 'Wang Xue, la universitaria que acaba de pasar por aquí.',
      },
      {
        id: 's00001',
        start: 12.83,
        end: 18.5,
        speaker_id: 'Speaker 1',
        original: '第二段文字',
        translation: 'Segunda línea traducida.',
      },
    ],
  });

  const fullRows = importScriptJson(fullFormatJson, dubSegments, 'zh', 'es');
  expect(fullRows).toHaveLength(2);
  expect(fullRows[0].matched).toBe(true);
  expect(fullRows[0].after).toBe('Wang Xue, la universitaria que acaba de pasar por aquí.');
  expect(fullRows[1].matched).toBe(true);
  expect(fullRows[1].after).toBe('Segunda línea traducida.');

  // Simplified / patch format (as in voicestudio_traducciones_es.json)
  const patchFormatJson = JSON.stringify({
    format: 'voicestudio-dub-script-translation-patch',
    version: 1,
    sourceLanguage: 'zh',
    targetLanguage: 'es',
    segments: [
      {
        id: 's00000',
        translation: 'Traducción parche para segmento cero.',
      },
    ],
  });

  const patchRows = importScriptJson(patchFormatJson, dubSegments, 'zh', 'es');
  expect(patchRows).toHaveLength(2);
  expect(patchRows[0].matched).toBe(true);
  expect(patchRows[0].after).toBe('Traducción parche para segmento cero.');
  expect(patchRows[1].matched).toBe(false);
  expect(patchRows[1].after).toBe('第二段文字');
});


