# Translate a dubbing script outside VoiceStudio

After transcription, select the target language in Dubbing and open **Script / JSON**
in the dialogue toolbar. Choose **Export original script (JSON)** to save the
dialogue in the detected source language. No translation engine is required.

Fill in the `translation` field of every segment in the exported file. Keep
`format`, `version`, `sourceLanguage`, `targetLanguage` and segment `id` intact.
Original dialogue, timing and speaker fields (`original`, `start`, `end`, `speaker_id`)
may be kept or omitted if only segment `id` and `translation` are included.
Segment order may change. For example:

```json
{
  "format": "voicestudio-dub-script",
  "version": 1,
  "sourceLanguage": "en",
  "targetLanguage": "es",
  "segments": [
    {
      "id": "segment-1",
      "start": 0,
      "end": 1.5,
      "speaker_id": null,
      "original": "Hello!",
      "translation": "¡Hola!"
    }
  ]
}
```

Simplified scripts with only `id` and `translation` (useful when generating translations with LLMs or third-party tools) are also accepted:

```json
{
  "format": "voicestudio-dub-script",
  "version": 1,
  "sourceLanguage": "zh",
  "targetLanguage": "es",
  "segments": [
    {
      "id": "s00000",
      "translation": "Mi hermana mayor, Gu Qinglan, entró en Wall Street a los 18 años y a los 24 ya dirigía un fondo de diez mil millones."
    },
    {
      "id": "s00001",
      "translation": "Mi segunda hermana, Gu Mingyue, obtuvo dos doctorados en Medicina a los 20 años. En todas las operaciones que ha dirigido,"
    }
  ]
}
```

Translation patch files (`voicestudio-dub-script-translation-patch`) are also supported, allowing full or partial translation updates while preserving all unpatched segments:

```json
{
  "format": "voicestudio-dub-script-translation-patch",
  "version": 1,
  "sourceLanguage": "zh",
  "targetLanguage": "es",
  "segments": [
    {
      "id": "s00000",
      "translation": "Estas son las tarjetas donde cobran sus sueldos. De ahora en adelante, las tres me entregarán el salario cada mes."
    },
    {
      "id": "s00001",
      "translation": "Después, mamá lo repartirá por igual. Da lo mismo quién gane más o menos."
    }
  ]
}
```

In the same project and with the same target language selected, load the JSON
using **Load file** (or paste its contents), review the preview and choose
**Apply**. The import updates the selected language's dialogue through the normal
translation editing flow, preserving original dialogue, timing and speaker
assignments. Generate the dubbing audio after importing.

Invalid files, incomplete translations and files whose languages or source
segments differ from the current project are rejected before any changes are
applied. Export a new script after editing or retranscribing source segments.
Existing SRT, VTT and TXT imports remain available.
