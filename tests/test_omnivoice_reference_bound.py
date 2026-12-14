"""Long cloning references must fail before unbounded tokenizer allocation (#1578)."""

from types import SimpleNamespace

import pytest
import soundfile as sf
import torch

class _Tokenizer:
    config = SimpleNamespace(hop_length=320)
    device = "cpu"

    def __init__(self, reject=True):
        self.reject = reject
        self.seen_samples = None

    def encode(self, audio):
        self.seen_samples = audio.shape[-1]
        self.seen_peak = float(audio.abs().max())
        if self.reject:
            raise AssertionError("an unsafe reference reached the audio tokenizer")
        return SimpleNamespace(audio_codes=torch.zeros((1, 1, 1), dtype=torch.long))


def _model(*, reject_tokenization=True):
    from omnivoice.models.omnivoice import OmniVoice

    model = OmniVoice.__new__(OmniVoice)
    model.sampling_rate = 24_000
    model.audio_tokenizer = _Tokenizer(reject=reject_tokenization)
    return model


def test_supplied_transcript_rejects_long_tensor_before_tokenization():
    audio = torch.full((1, 21 * 24_000), 0.1)

    with pytest.raises(ValueError, match=r"\[clone_ref_too_long\].*at most 20 seconds"):
        _model().create_voice_clone_prompt(
            (audio, 24_000),
            ref_text="Transcript supplied by the user.",
            preprocess_prompt=True,
        )


def test_supplied_transcript_rejects_long_file_before_tokenization(tmp_path):
    path = tmp_path / "long-reference.wav"
    sf.write(path, torch.full((21 * 24_000,), 0.1).numpy(), 24_000)

    with pytest.raises(ValueError, match=r"\[clone_ref_too_long\].*at most 20 seconds"):
        _model().create_voice_clone_prompt(
            str(path),
            ref_text="Transcript supplied by the user.",
            preprocess_prompt=True,
        )


def test_missing_transcript_is_safely_trimmed_even_when_preprocessing_is_disabled():
    model = _model(reject_tokenization=False)
    model._asr_pipe = object()
    model.transcribe = lambda _audio: "Automatically aligned transcript."
    audio = torch.full((1, 21 * 24_000), 0.1)

    model.create_voice_clone_prompt(
        (audio, 24_000),
        ref_text=None,
        preprocess_prompt=False,
    )

    assert model.audio_tokenizer.seen_samples <= 15 * 24_000


def test_missing_transcript_still_has_a_hard_bound_when_silence_split_cannot_trim():
    model = _model(reject_tokenization=False)
    model._asr_pipe = object()
    model.transcribe = lambda _audio: "Automatically aligned transcript."
    audio = torch.full((1, 21 * 24_000), 0.1)

    model.create_voice_clone_prompt((audio, 24_000), ref_text=None)

    assert model.audio_tokenizer.seen_samples <= 15 * 24_000


def test_hard_bound_keeps_late_speech_instead_of_cropping_only_silence(monkeypatch):
    model = _model(reject_tokenization=False)
    model._asr_pipe = object()
    model.transcribe = lambda _audio: "Automatically aligned transcript."
    monkeypatch.setattr(
        "omnivoice.models.omnivoice.remove_silence_safe",
        lambda audio, *_args, **_kwargs: audio,
    )
    audio = torch.zeros((1, 21 * 24_000))
    audio[:, 16 * 24_000 :] = 0.1

    model.create_voice_clone_prompt((audio, 24_000), ref_text=None)

    assert model.audio_tokenizer.seen_samples <= 15 * 24_000
    assert model.audio_tokenizer.seen_peak > 0


def test_hard_bound_prefers_speech_over_distant_transient(monkeypatch):
    model = _model(reject_tokenization=False)
    model._asr_pipe = object()
    model.transcribe = lambda _audio: "Automatically aligned transcript."
    monkeypatch.setattr(
        "omnivoice.models.omnivoice.remove_silence_safe",
        lambda audio, *_args, **_kwargs: audio,
    )
    audio = torch.zeros((1, 31 * 24_000))
    audio[:, 1 * 24_000] = 1.0
    audio[:, 26 * 24_000 :] = 0.01

    model.create_voice_clone_prompt((audio, 24_000), ref_text=None)

    assert model.audio_tokenizer.seen_samples <= 15 * 24_000
    # Quiet references are RMS-normalized before cropping. The speech peak is
    # therefore non-zero but remains far below the isolated transient.
    assert 0 < model.audio_tokenizer.seen_peak < 1


def test_real_silence_splitter_does_not_keep_silent_prefix(monkeypatch):
    model = _model(reject_tokenization=False)
    model._asr_pipe = object()
    model.transcribe = lambda _audio: "Automatically aligned transcript."
    monkeypatch.setattr(
        "omnivoice.models.omnivoice.remove_silence_safe",
        lambda audio, *_args, **_kwargs: audio,
    )
    audio = torch.zeros((1, 21 * 24_000))
    audio[:, 16 * 24_000 :] = 0.1

    model.create_voice_clone_prompt((audio, 24_000), ref_text=None)

    assert model.audio_tokenizer.seen_samples <= 15 * 24_000
    assert model.audio_tokenizer.seen_peak > 0


def test_real_silence_splitter_ignores_transient_before_late_speech(monkeypatch):
    model = _model(reject_tokenization=False)
    model._asr_pipe = object()
    model.transcribe = lambda _audio: "Automatically aligned transcript."
    monkeypatch.setattr(
        "omnivoice.models.omnivoice.remove_silence_safe",
        lambda audio, *_args, **_kwargs: audio,
    )
    audio = torch.zeros((1, 21 * 24_000))
    audio[:, 1 * 24_000] = 1.0
    audio[:, 16 * 24_000 :] = 0.01

    model.create_voice_clone_prompt((audio, 24_000), ref_text=None)

    assert model.audio_tokenizer.seen_samples <= 15 * 24_000
    assert 0 < model.audio_tokenizer.seen_peak < 1


def test_speech_aware_bound_prefers_quiet_voice_over_loud_non_speech(monkeypatch):
    model = _model(reject_tokenization=False)
    model._asr_pipe = object()
    model.transcribe = lambda candidate: (
        "Spoken words." if float(candidate[0].abs().mean()) < 0.05 else ""
    )
    monkeypatch.setattr(
        "omnivoice.models.omnivoice.remove_silence_safe",
        lambda audio, *_args, **_kwargs: audio,
    )
    audio = torch.full((1, 30 * 24_000), 0.4)
    audio[:, 15 * 24_000 :] = 0.02

    prompt = model.create_voice_clone_prompt((audio, 24_000), ref_text=None)

    assert prompt.ref_text == "Spoken words."
    assert model.audio_tokenizer.seen_peak < 0.1


def test_selected_passage_rms_undoes_input_gain(monkeypatch):
    model = _model(reject_tokenization=False)
    model._asr_pipe = object()
    model.transcribe = lambda candidate: (
        "Selected speech." if float(candidate[0].abs().mean()) > 0.1 else ""
    )
    monkeypatch.setattr(
        "omnivoice.models.omnivoice.remove_silence_safe",
        lambda audio, *_args, **_kwargs: audio,
    )
    audio = torch.full((1, 30 * 24_000), 0.01)
    audio[:, 15 * 24_000 :] = 0.02

    prompt = model.create_voice_clone_prompt((audio, 24_000), ref_text=None)

    assert prompt.ref_text == "Selected speech."
    assert prompt.ref_rms == pytest.approx(0.02)


def test_far_late_speech_at_auto_select_limit_survives_with_five_asr_calls(monkeypatch):
    model = _model(reject_tokenization=False)
    model.sampling_rate = 100
    model._asr_pipe = object()
    calls = []

    def transcribe(candidate):
        calls.append(candidate[0])
        return "Late speech." if float(candidate[0][0, -1]) > 0 else ""

    model.transcribe = transcribe
    monkeypatch.setattr(
        "omnivoice.models.omnivoice.remove_silence_safe",
        lambda audio, *_args, **_kwargs: audio,
    )
    audio = torch.zeros((1, 75 * 100))
    audio[:, -5 * 100 :] = 0.02

    prompt = model.create_voice_clone_prompt((audio, 100), ref_text=None)

    assert prompt.ref_text == "Late speech."
    assert len(calls) == 5


def test_sixteen_second_reference_uses_bounded_selection_without_preprocessing():
    model = _model(reject_tokenization=False)
    model.sampling_rate = 100
    model._asr_pipe = object()
    lengths = []

    def transcribe(candidate):
        lengths.append(candidate[0].size(-1))
        return "Speech."

    model.transcribe = transcribe
    audio = torch.full((1, 16 * 100), 0.1)

    model.create_voice_clone_prompt(
        (audio, 100), ref_text=None, preprocess_prompt=False
    )

    assert lengths == [1500, 100]


def test_auto_select_rejects_one_sample_over_limit_before_asr():
    model = _model(reject_tokenization=False)
    model.sampling_rate = 100
    model._asr_pipe = object()
    calls = []
    model.transcribe = lambda candidate: calls.append(candidate) or "Speech."
    audio = torch.full((1, 75 * 100 + 1), 0.1)

    with pytest.raises(
        ValueError, match=r"\[clone_ref_too_long\].*at most 75 seconds"
    ) as caught:
        model.create_voice_clone_prompt((audio, 100), ref_text=None)

    # Over 20 s a typed transcript is refused, so it must not be suggested.
    assert "matching transcript" not in str(caught.value)
    assert calls == []


def test_auto_select_tiles_final_partial_window_without_gaps(monkeypatch):
    model = _model(reject_tokenization=False)
    model.sampling_rate = 100
    model._asr_pipe = object()
    lengths = []

    def transcribe(candidate):
        lengths.append(candidate[0].size(-1))
        return "Speech."

    model.transcribe = transcribe
    monkeypatch.setattr(
        "omnivoice.models.omnivoice.remove_silence_safe",
        lambda audio, *_args, **_kwargs: audio,
    )
    audio = torch.full((1, 61 * 100), 0.1)

    model.create_voice_clone_prompt((audio, 100), ref_text=None)

    assert lengths == [1500, 1500, 1500, 1500, 100]


def test_auto_select_rejects_punctuation_only_transcripts_before_tokenizer():
    model = _model(reject_tokenization=True)
    model.sampling_rate = 100
    model._asr_pipe = object()
    model.transcribe = lambda _candidate: "...?!"
    audio = torch.full((1, 21 * 100), 0.1)

    with pytest.raises(
        ValueError, match=r"\[clone_ref_no_speech\].*could not find spoken words"
    ) as caught:
        model.create_voice_clone_prompt((audio, 100), ref_text=None)
    assert "matching transcript" not in str(caught.value)


def test_auto_select_no_speech_within_transcript_limit_still_offers_transcript():
    model = _model(reject_tokenization=True)
    model.sampling_rate = 100
    model._asr_pipe = object()
    model.transcribe = lambda _candidate: "...?!"
    audio = torch.full((1, 18 * 100), 0.1)

    with pytest.raises(ValueError, match=r"\[clone_ref_no_speech\].*matching transcript"):
        model.create_voice_clone_prompt((audio, 100), ref_text=None)


def test_estimate_target_tokens_reserves_trailing_headroom_unless_explicit_duration():
    from omnivoice.models.omnivoice import OmniVoice
    from omnivoice.utils.duration import RuleDurationEstimator

    model = OmniVoice.__new__(OmniVoice)
    model.duration_estimator = RuleDurationEstimator()

    bare = int(model.duration_estimator.estimate_duration("Hola mundo.", "Hola.", 20))
    auto_tok = model._estimate_target_tokens("Hola mundo.", "Hola.", 20, add_headroom=True)
    fixed_tok = model._estimate_target_tokens("Hola mundo.", "Hola.", 20, add_headroom=False)

    assert fixed_tok == max(1, bare)
    assert auto_tok >= fixed_tok + 2


def test_post_process_audio_preserves_soft_ending_decay():
    from omnivoice.models.omnivoice import OmniVoice

    model = OmniVoice.__new__(OmniVoice)
    model.sampling_rate = 24_000

    # 0.5s speech + 0.15s soft decaying consonant tail (amplitude 0.02..0.004)
    sr = 24_000
    speech = torch.full((1, int(0.5 * sr)), 0.1)
    decay = torch.linspace(0.03, 0.005, int(0.10 * sr)).unsqueeze(0)
    raw = torch.cat([speech, decay], dim=-1)

    out = model._post_process_audio(raw, postprocess_output=True, ref_rms=0.1)
    # 0.1s pad at end -> inspect the last 80ms of the decaying consonant right before pad.
    tail_before_pad = out[0, -int(0.18 * sr) : -int(0.10 * sr)]
    # Gentle 15ms anti-click fade must leave most of the final 80ms consonant un-crushed.
    assert float(tail_before_pad[: int(0.05 * sr)].mean()) > 0.012


def test_strip_isolated_edge_glitches_drops_blips_and_keeps_speech():
    from omnivoice.utils.audio import strip_isolated_edge_glitches

    sr = 24_000
    blip = torch.full((1, int(0.04 * sr)), 0.08)
    gap = torch.zeros((1, int(0.30 * sr)))
    speech = torch.full((1, int(0.80 * sr)), 0.1)

    with_glitches = torch.cat([blip, gap, speech, gap, blip], dim=-1)
    cleaned = strip_isolated_edge_glitches(with_glitches, sr)

    assert cleaned.shape[-1] < with_glitches.shape[-1] - int(0.4 * sr)
    assert float(cleaned[0, : int(0.02 * sr)].abs().max()) == 0.0
    assert float(cleaned[0, -int(0.02 * sr) :].abs().max()) == 0.0
    assert float(cleaned.abs().max()) >= 0.09

    # Real speech ending cleanly without a trailing blip is preserved.
    clean_speech = torch.cat([speech, torch.zeros((1, int(0.05 * sr)))], dim=-1)
    assert strip_isolated_edge_glitches(clean_speech, sr).shape[-1] == clean_speech.shape[-1]
