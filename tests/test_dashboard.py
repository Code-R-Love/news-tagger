"""Editorial workflow tests; no network, Ollama or AWS account required."""

import json
import socket
import subprocess
import sys
from concurrent.futures import Future
from pathlib import Path

import pytest

from dashboard import create_app


class ImmediateWorker:
    def submit(self, function, *args):
        result = Future()
        result.set_result(function(*args))
        return result


class WaitingWorker:
    def __init__(self):
        self.calls = []

    def submit(self, function, *args):
        self.calls.append((function, args))
        return Future()


def generated(_story):
    return {
        "summary": "Strong winds cancelled ferry services, affecting 2,300 passengers.",
        "topics": ["transport", "weather"], "model": "fake-local-model", "prompt_version": "v2",
        "usage": {"inputTokens": 100, "outputTokens": 30, "cost_usd": 0, "seconds": 1.2},
    }


@pytest.fixture
def desk(tmp_path):
    app = create_app(tmp_path / "desk.sqlite3", generated, ImmediateWorker())
    app.config["TESTING"] = True
    client = app.test_client()
    token = client.get("/api/bootstrap").json["token"]
    return client, {"X-Desk-Token": token}, tmp_path


def add(client, headers, **overrides):
    data = {
        "title": "Ferries cancelled after strong winds",
        "body": "Strong winds led to ferry cancellations. About 2,300 passengers were affected.",
        "source_url": "https://example.com/news/ferries",
        **overrides,
    }
    return client.post("/api/articles", headers=headers, json=data)


def ready(client, headers):
    article = add(client, headers).json
    response = client.post(f'/api/articles/{article["id"]}/generate', headers=headers, json={"version": article["version"]})
    assert response.status_code == 202
    return client.get(f'/api/articles/{article["id"]}').json


def review(client, headers, article, **overrides):
    return client.patch(f'/api/articles/{article["id"]}/review', headers=headers, json={
        "version": article["version"], "summary": article["summary"], "topics": article["topics"],
        "notes": "Source checked.", "status": "approved", **overrides,
    })


def test_complete_add_generate_edit_approve_and_export_flow(desk):
    client, headers, _ = desk
    article = ready(client, headers)
    assert article["status"] == "needs_review"
    assert article["checks"] == []
    summary = "Ferry services were cancelled in strong winds, affecting 2,300 people."
    approved = review(client, headers, article, summary=summary).json
    assert approved["status"] == "approved"
    assert approved["summary"] == summary
    assert approved["original_summary"] == article["summary"]
    [exported] = json.loads(client.get("/api/export").data)
    assert exported["summary"] == summary
    assert exported["body"] == article["body"]
    detail = client.get(f'/api/articles/{article["id"]}').json
    assert [item["action"] for item in detail["history"]] == ["approved", "generated", "queued", "added"]
    assert detail["history"][0]["details"]["notes"] == "Source checked."
    assert client.get("/api/articles?status=approved").json["counts"]["approved"] == 1


def test_reject_reopen_and_restore_review_state(desk):
    client, headers, _ = desk
    article = ready(client, headers)
    rejected = review(client, headers, article, status="rejected").json
    assert json.loads(client.get("/api/export").data) == []
    assert client.post(f'/api/articles/{article["id"]}/generate', headers=headers, json={"version": rejected["version"]}).status_code == 409
    reopened = review(client, headers, rejected, status="needs_review").json
    assert reopened["status"] == "needs_review"
    assert reopened["notes"] == "Source checked."


def test_stale_edits_cannot_overwrite_newer_reviews(desk):
    client, headers, _ = desk
    article = ready(client, headers)
    assert review(client, headers, article).status_code == 200
    stale = review(client, headers, article, status="rejected")
    assert stale.status_code == 409
    assert client.get(f'/api/articles/{article["id"]}').json["status"] == "approved"


@pytest.mark.parametrize("overrides", [
    {"title": " "}, {"body": ""}, {"body": "x" * 24001},
    {"source_url": "javascript:alert(1)"}, {"source_url": "https://user:secret@example.com"},
    {"source_url": "http://[invalid"}, {"title": ["not", "text"]},
])
def test_invalid_articles_are_rejected_without_creating_records(desk, overrides):
    client, headers, _ = desk
    assert add(client, headers, **overrides).status_code == 400
    assert client.get("/api/articles").json["total"] == 0


@pytest.mark.parametrize("overrides", [
    {"topics": []}, {"topics": ["weather", "weather"]}, {"topics": ["gossip"]},
    {"topics": ["sport", "health", "weather", "crime"]}, {"topics": [["weather"]]},
    {"summary": "too short"}, {"status": "published"}, {"notes": "x" * 2001},
])
def test_invalid_review_does_not_change_the_record(desk, overrides):
    client, headers, _ = desk
    article = ready(client, headers)
    assert review(client, headers, article, **overrides).status_code == 400
    assert client.get(f'/api/articles/{article["id"]}').json["version"] == article["version"]


def test_empty_draft_cannot_be_approved(desk):
    client, headers, _ = desk
    article = add(client, headers).json
    response = review(client, headers, article, summary="A manually entered summary that is long enough.", topics=["weather"])
    assert response.status_code == 409


def test_changed_numbers_are_flagged_after_editing(desk):
    client, headers, _ = desk
    article = ready(client, headers)
    result = review(client, headers, article, summary="Ferry services were cancelled, affecting 9,999 people.").json
    assert result["checks"] == ["9999"]


def test_token_origin_and_host_checks_prevent_cross_site_writes(desk):
    client, headers, _ = desk
    assert add(client, {}).status_code == 403
    assert add(client, {**headers, "Origin": "https://evil.example"}).status_code == 403
    assert client.get("/api/bootstrap", headers={"Host": "evil.example"}).status_code == 400
    assert add(client, {**headers, "Origin": "http://localhost"}).status_code == 201
    response = client.get("/")
    assert "frame-ancestors 'none'" in response.headers["Content-Security-Policy"]
    assert "Access-Control-Allow-Origin" not in response.headers
    assert response.headers["Cache-Control"] == "no-store"


def test_search_status_filters_missing_articles_and_bad_json(desk):
    client, headers, _ = desk
    add(client, headers)
    assert len(client.get("/api/articles?q=PASSENGERS").json["articles"]) == 1
    assert client.get("/api/articles?q=unmatched").json["articles"] == []
    assert client.get("/api/articles?status=unknown").status_code == 400
    assert client.get("/api/articles/not-real").status_code == 404
    assert client.post("/api/articles", headers=headers, json=[]).status_code == 400
    assert client.post("/api/articles", headers=headers, data="{", content_type="application/json").status_code == 400
    assert client.post("/api/articles", headers=headers, data="x" * 260000, content_type="application/json").status_code == 413


def test_failed_generation_preserves_article_and_hides_internal_error(tmp_path):
    def broken(_):
        raise RuntimeError("Internal provider details: fake-secret-for-test")

    app = create_app(tmp_path / "desk.sqlite3", broken, ImmediateWorker())
    client = app.test_client()
    headers = {"X-Desk-Token": client.get("/api/bootstrap").json["token"]}
    article = ready(client, headers)
    assert article["status"] == "failed"
    assert "fake-secret" not in article["error"]
    assert article["body"]
    assert article["history"][0]["action"] == "generation_failed"


def test_queue_duplicate_limits_and_restart_recovery(tmp_path):
    path = tmp_path / "desk.sqlite3"
    worker = WaitingWorker()
    app = create_app(path, generated, worker)
    client = app.test_client()
    headers = {"X-Desk-Token": client.get("/api/bootstrap").json["token"]}
    first = ready(client, headers)
    assert first["status"] == "queued"
    assert client.post(f'/api/articles/{first["id"]}/generate', headers=headers, json={"version": first["version"]}).status_code == 409
    for _ in range(19):
        ready(client, headers)
    assert len(client.get("/api/articles?status=processing").json["articles"]) == 20
    last = add(client, headers).json
    assert client.post(f'/api/articles/{last["id"]}/generate', headers=headers, json={"version": last["version"]}).status_code == 429
    restarted = create_app(path, generated, ImmediateWorker()).test_client()
    assert restarted.get("/api/articles").json["counts"]["failed"] == 20
    assert restarted.get(f'/api/articles/{first["id"]}').json["history"][0]["action"] == "interrupted"
    assert len(worker.calls) == 20


def test_csv_escapes_formulas_and_only_exports_approved(desk):
    client, headers, _ = desk
    article = ready(client, headers)
    review(client, headers, article, notes="=HYPERLINK(\"https://example.com\")")
    add(client, headers, title="An unapproved draft")
    response = client.get("/api/export?format=csv")
    content = response.data.decode("utf-8-sig")
    assert "'=HYPERLINK" in content
    assert "An unapproved draft" not in content
    assert "attachment" in response.headers["Content-Disposition"]
    assert client.get("/api/export?format=html").status_code == 400


def test_saved_review_survives_restart(desk):
    client, headers, tmp_path = desk
    article = ready(client, headers)
    review(client, headers, article)
    restarted = create_app(tmp_path / "desk.sqlite3", generated, ImmediateWorker()).test_client()
    saved = restarted.get(f'/api/articles/{article["id"]}').json
    assert saved["status"] == "approved"
    assert saved["notes"] == "Source checked."


def test_body_and_headline_are_returned_as_data_not_html(desk):
    client, headers, _ = desk
    article = add(client, headers, title='<img src=x onerror="alert(1)">', body="<script>alert('news')</script> This article contains markup that should be shown as text.").json
    assert client.get(f'/api/articles/{article["id"]}').is_json
    assert b"onerror" not in client.get("/").data


def test_second_launcher_does_not_touch_database_when_port_is_busy(tmp_path):
    database = tmp_path / "untouched.sqlite3"
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        result = subprocess.run(
            [sys.executable, str(Path(__file__).parents[1] / "dashboard.py"),
             "--port", str(port), "--database", str(database)],
            capture_output=True, text=True, timeout=30,
        )
    assert result.returncode == 1
    assert "already in use" in result.stderr
    assert not database.exists()
