"""Preview stems must stay independent and use the export timeline/containment."""
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import dub_export as de


@pytest.fixture
def stems(monkeypatch, tmp_path):
    job_dir = tmp_path / "job1"
    job_dir.mkdir()
    voices = job_dir / "dubbed_es.wav"
    bed = job_dir / "surgical.wav"
    voices.write_bytes(b"RIFFvoices")
    bed.write_bytes(b"RIFFbackground")
    job = {"dubbed_tracks": {"es": {"path": str(voices)}}}
    monkeypatch.setattr(de, "DUB_DIR", str(tmp_path))
    monkeypatch.setattr(de, "_get_job", lambda _: job)
    background = AsyncMock(return_value=str(bed))
    monkeypatch.setattr(de, "_preserved_background", background)
    monkeypatch.setattr(de, "run_ffmpeg", AsyncMock(side_effect=AssertionError("No mixing")))
    app = FastAPI()
    app.include_router(de.router)
    return TestClient(app), job, voices, bed, background


def test_streams_independent_files_with_ranges_and_head(stems):
    client, job, voices, bed, background = stems
    response = client.get("/dub/preview-stem/job1/voices?lang=es", headers={"Range": "bytes=0-3"})
    assert response.status_code == 206
    assert response.content == b"RIFF"
    background.assert_not_awaited()
    response = client.get("/dub/preview-stem/job1/background?lang=es")
    assert response.status_code == 200
    assert response.content == bed.read_bytes()
    background.assert_awaited_once_with(job, "job1", "es")
    response = client.head("/dub/preview-stem/job1/voices?lang=es")
    assert response.status_code == 200
    assert response.content == b""


@pytest.mark.parametrize("query", ["lang=fr", "lang=../../escape", ""])
def test_missing_or_invalid_language_never_selects_another_track(stems, query):
    client, _, _, _, background = stems
    assert client.get(f"/dub/preview-stem/job1/voices?{query}").status_code in {400, 404, 422}
    background.assert_not_awaited()


def test_rejects_unknown_stems_and_cross_site_requests(stems):
    client, _, _, _, background = stems
    assert client.get("/dub/preview-stem/job1/other?lang=es").status_code == 422
    assert client.get("/dub/preview-stem/job1/background?lang=es", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    background.assert_not_awaited()


def test_voice_artifact_cannot_escape_job(stems, tmp_path):
    client, job, _, _, _ = stems
    outside = tmp_path / "secret.wav"
    outside.write_bytes(b"secret")
    job["dubbed_tracks"]["es"]["path"] = str(outside)
    assert client.get("/dub/preview-stem/job1/voices?lang=es").status_code in {400, 404}


def test_missing_background_is_not_replaced_by_a_flat_mix(stems):
    client, _, _, _, background = stems
    from fastapi import HTTPException
    background.side_effect = HTTPException(status_code=409, detail={"code": "dub_background_unavailable"})
    assert client.get("/dub/preview-stem/job1/background?lang=es").status_code == 409
