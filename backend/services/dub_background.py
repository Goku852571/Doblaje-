"""Dialogue-only replacement beds: original outside speech, separated bed inside."""
from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import tempfile
from pathlib import Path

from services.ffmpeg_utils import find_ffmpeg, run_ffmpeg
from services.video_retime import expand_retime_chunks

RATE = 48000
FADE_S = .01
_locks: dict[str, asyncio.Lock] = {}


def dialogue_intervals(
    segments: list[dict],
    *,
    pad_pre: float = 0.0,
    pad_post: float = 0.0,
    max_gap: float = 0.0,
) -> list[tuple[float, float]]:
    """Merged ``(start, end)`` speech regions.

    A cue with no duration (``end <= start``, after SRT import rounding or a
    timeline edit) or unusable timing carries no dialogue to replace, so it is
    skipped rather than failing the whole preserved-background export (#2616).
    Starts before zero are clamped. Raises ``ValueError`` only when no usable
    interval remains."""
    intervals = []
    for row in segments:
        try:
            a, b = float(row['start']), float(row['end'])
        except (KeyError, TypeError, ValueError):
            continue
        if not math.isfinite(a) or not math.isfinite(b):
            continue
        a = max(0.0, a - pad_pre)
        b = max(a, b + pad_post)
        if b <= a:
            continue
        intervals.append((a, b))
    if not intervals:
        raise ValueError('No dialogue segment has usable timing')
    intervals.sort()
    merged: list[tuple[float, float]] = []
    for a, b in intervals:
        if merged and a <= merged[-1][1] + max_gap:
            merged[-1] = (merged[-1][0], max(b, merged[-1][1]))
        else:
            merged.append((a, b))
    return merged


#: ffmpeg's atempo cannot process an input shorter than its analysis window:
#: inside a concat graph it fails the whole render with "Invalid data found
#: when processing input" (measured on FFmpeg 7.0 and 9.0: <= 20 ms fails,
#: >= 25 ms works). SRT cues a frame or two apart produce exactly such gap
#: chunks (#2616), so short chunks are padded/trimmed to length instead.
MIN_ATEMPO_S = .05


def retime_chunk_filter(index: int, a: float, b: float, ratio: float, origin: float) -> str:
    """Filter chain turning source ``[a, b)`` into ``(b - a) * ratio`` seconds.

    The output length is exact either way (``apad,atrim``), so skipping
    atempo for native-rate or very short chunks never shifts the timeline."""
    stages = [f'atrim=start={a-origin:.9f}:end={b-origin:.9f}', 'asetpts=PTS-STARTPTS']
    if abs(ratio - 1) > 1e-6 and b - a >= MIN_ATEMPO_S:
        rate = 1 / ratio
        while rate < .5:
            stages.append('atempo=0.5')
            rate /= .5
        while rate > 2:
            stages.append('atempo=2')
            rate /= 2
        stages.append(f'atempo={rate:.9f}')
    stages += ['apad', f'atrim=duration={(b-a)*ratio:.9f}']
    return '[0:a]' + ','.join(stages) + f'[c{index}]'


def splice_background(
    original: str,
    separated: str,
    output: str,
    intervals: list[tuple[float, float]],
    vocals: str | None = None,
) -> None:
    """Stream in bounded memory; crossfades lie INSIDE dialogue intervals."""
    import numpy as np
    import soundfile as sf

    voc_file = None
    if vocals and os.path.isfile(vocals):
        try:
            voc_file = sf.SoundFile(vocals)
        except Exception:
            voc_file = None

    try:
        with sf.SoundFile(original) as src, sf.SoundFile(separated) as bed:
            if src.samplerate != bed.samplerate or src.channels != bed.channels:
                raise ValueError('Background inputs must have matching sample format')
            if bed.frames < src.frames - int(.1 * src.samplerate):
                raise ValueError('Separated background is incomplete')
            if voc_file is not None:
                if voc_file.samplerate != src.samplerate or voc_file.channels != src.channels:
                    voc_file.close()
                    voc_file = None
            with sf.SoundFile(output, 'w', samplerate=src.samplerate, channels=src.channels, subtype='FLOAT') as out:
                offset = 0
                active = 0
                while True:
                    wave = src.read(65536, dtype='float32', always_2d=True)
                    if not len(wave):
                        break
                    background = bed.read(len(wave), dtype='float32', always_2d=True)
                    if len(background) < len(wave):
                        background = np.pad(background, ((0, len(wave)-len(background)), (0, 0)))
                    times = np.arange(offset, offset + len(wave)) / src.samplerate
                    mask = np.zeros(len(wave), dtype='float32')
                    while active < len(intervals) and intervals[active][1] < times[0]:
                        active += 1
                    for a, b in intervals[active:]:
                        if a > times[-1]:
                            break
                        fade = min(FADE_S, (b-a)/2)
                        envelope = np.clip(np.minimum((times-a)/fade, (b-times)/fade), 0, 1)
                        mask = np.maximum(mask, envelope)

                    if voc_file is not None:
                        voc_chunk = voc_file.read(len(wave), dtype='float32', always_2d=True)
                        if len(voc_chunk) < len(wave):
                            voc_chunk = np.pad(voc_chunk, ((0, len(wave)-len(voc_chunk)), (0, 0)))
                        voc_env = np.max(np.abs(voc_chunk), axis=-1)
                        voc_active = (voc_env > 0.04).astype(np.float32)
                        if np.any(voc_active):
                            kernel_size = int(src.samplerate * 0.06)
                            if kernel_size > 1:
                                try:
                                    from scipy.ndimage import maximum_filter1d
                                    voc_active = maximum_filter1d(voc_active, size=kernel_size)
                                except Exception:
                                    pass
                            mask = np.maximum(mask, voc_active)

                    out.write(wave * (1-mask[:, None]) + background * mask[:, None])
                    offset += len(wave)
    finally:
        if voc_file is not None:
            voc_file.close()


async def _checked(cmd: list[str]) -> None:
    rc, _, error = await run_ffmpeg(cmd, timeout=1800.0)
    if rc:
        raise RuntimeError('Could not preserve original background audio: ' + str(error)[-500:])


async def surgical_background(
    source: str,
    separated: str,
    cache_dir: str,
    segments: list[dict],
    plan: list[dict],
    duration: float,
    vocals: str | None = None,
) -> str:
    # Only entries that span time are rendered (expand_retime_chunks drops the
    # rest), so a zero-length cue's meaningless ratio must not fail the export.
    for chunk in plan:
        ratio = float(chunk["stretch_ratio"])
        if float(chunk["orig_end"]) <= float(chunk["orig_start"]):
            continue
        if not math.isfinite(ratio) or ratio <= 0:
            raise ValueError("Invalid background retiming ratio")
    intervals = dialogue_intervals(segments, pad_pre=0.15, pad_post=0.25, max_gap=0.8)
    identity = [(p, os.stat(p).st_size, os.stat(p).st_mtime_ns) for p in (source, separated)]
    if vocals and os.path.isfile(vocals):
        identity.append((vocals, os.stat(vocals).st_size, os.stat(vocals).st_mtime_ns))
    key = hashlib.sha256(json.dumps([3, identity, intervals, plan, duration], sort_keys=True).encode()).hexdigest()[:24]
    target = str(Path(cache_dir) / f'surgical_{key}.wav')
    async with _locks.setdefault(target, asyncio.Lock()):
        if os.path.isfile(target):
            return target
        ffmpeg = find_ffmpeg()
        with tempfile.TemporaryDirectory(prefix='.surgical-', dir=cache_dir) as tmp:
            original, bed, spliced = [str(Path(tmp)/name) for name in ('source.wav', 'bed.wav', 'spliced.wav')]
            for inp, out in ((source, original), (separated, bed)):
                # Default stream selection, like the extraction the bed was
                # separated from: a forced first track (-map 0:a:0) could pick
                # a different stream than the one Demucs saw.
                await _checked([ffmpeg, '-y', '-i', inp, '-vn', '-ar', str(RATE), '-ac', '2', '-c:a', 'pcm_f32le', out])
            voc_tmp = None
            if vocals and os.path.isfile(vocals):
                voc_tmp = str(Path(tmp)/'vocals.wav')
                try:
                    await _checked([ffmpeg, '-y', '-i', vocals, '-vn', '-ar', str(RATE), '-ac', '2', '-c:a', 'pcm_f32le', voc_tmp])
                except Exception as e:
                    voc_tmp = None
            await asyncio.to_thread(splice_background, original, bed, spliced, intervals, voc_tmp)
            if plan and any(abs(float(p['stretch_ratio'])-1) > 1e-6 for p in plan):
                chunks = expand_retime_chunks(plan, duration)
                # Bound filter buffering for long projects; trim each batch's
                # input before splitting it among the chunk filters.
                batches = []
                for batch_index in range(0, len(chunks), 16):
                    batch = chunks[batch_index:batch_index+16]
                    origin = batch[0][0]
                    filters = [
                        retime_chunk_filter(i, a, b, ratio, origin)
                        for i, (a, b, ratio) in enumerate(batch)
                    ]
                    filters.append(''.join(f'[c{i}]' for i in range(len(batch))) + f'concat=n={len(batch)}:v=0:a=1[out]')
                    script = Path(tmp)/'retime.txt'
                    script.write_text(';'.join(filters))
                    batch_name = f'batch{batch_index}.wav'
                    output = str(Path(tmp)/batch_name)
                    await _checked([ffmpeg, '-y', '-ss', str(origin), '-t', str(batch[-1][1]-origin), '-i', spliced, '-filter_complex_script', str(script), '-map', '[out]', '-c:a', 'pcm_f32le', output])
                    batches.append(batch_name)
                listing = Path(tmp)/'concat.txt'
                listing.write_text(''.join(f"file '{name}'\n" for name in batches))
                retimed = str(Path(tmp)/'retimed.wav')
                await _checked([ffmpeg, '-y', '-f', 'concat', '-safe', '1', '-i', str(listing), '-c:a', 'copy', retimed])
                spliced = retimed
            os.replace(spliced, target)
    return target
