"""Local editorial desk. Run: python dashboard.py (http://127.0.0.1:5050)."""

import argparse
import csv
import hmac
import io
import json
import secrets
import socket
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import get_args
from urllib.parse import urlsplit
from uuid import uuid4

from flask import Flask, Response, jsonify, render_template, request
from werkzeug.exceptions import HTTPException

import tagger

ROOT = Path(__file__).resolve().parent
TOPICS = list(get_args(tagger.Topic))
MAX_STORY = 24_000
BUSY = ("queued", "generating")
STATES = ("draft", "queued", "generating", "needs_review", "approved", "rejected", "failed")


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class Problem(Exception):
    def __init__(self, message, status=400):
        self.message, self.status = message, status


def generate(story):
    """Reuse the CLI's model and prompt; dashboard records live in SQLite."""
    config = tagger.load_config()
    settings = config[config["provider"]]
    if config["provider"] == "ollama":
        from strands.models.ollama import OllamaModel
        model = OllamaModel(
            settings["host"], model_id=settings["model"], temperature=0,
            ollama_client_args={"timeout": 120.0},
        )
    else:
        model = tagger.build_model(config)
    started = time.perf_counter()
    tags, usage = tagger.tag_story(story, model, tagger.load_prompt(config["prompt_version"]))
    if tags is None:
        raise RuntimeError("No valid structured response")
    return {
        "summary": tags.summary, "topics": list(dict.fromkeys(tags.topics)),
        "model": settings["model"], "prompt_version": config["prompt_version"],
        "usage": {**usage, "cost_usd": tagger.cost_in_usd(usage, settings),
                  "seconds": round(time.perf_counter() - started, 2)},
    }


def create_app(database=None, generator=None, executor=None):
    app = Flask(__name__)
    app.config.update(MAX_CONTENT_LENGTH=256_000, TRUSTED_HOSTS=["127.0.0.1", "localhost", "[::1]"])
    database = Path(database or ROOT / "data" / "newsroom.sqlite3")
    database.parent.mkdir(parents=True, exist_ok=True)
    token = secrets.token_urlsafe(32)
    worker = executor or ThreadPoolExecutor(max_workers=1, thread_name_prefix="news-tagger")
    app.extensions["worker"] = worker
    generator = generator or generate

    @contextmanager
    def db():
        connection = sqlite3.connect(database, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys=ON")
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def event(connection, article_id, action, details=None):
        connection.execute(
            "INSERT INTO history(article_id,action,details,created_at) VALUES(?,?,?,?)",
            (article_id, action, json.dumps(details or {}, ensure_ascii=False), now()),
        )

    with db() as connection:
        connection.execute("PRAGMA journal_mode=WAL")
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS articles (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
                source_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft',
                summary TEXT NOT NULL DEFAULT '', topics TEXT NOT NULL DEFAULT '[]',
                original_summary TEXT NOT NULL DEFAULT '', original_topics TEXT NOT NULL DEFAULT '[]',
                notes TEXT NOT NULL DEFAULT '', checks TEXT NOT NULL DEFAULT '[]',
                model TEXT NOT NULL DEFAULT '', prompt_version TEXT NOT NULL DEFAULT '',
                usage TEXT NOT NULL DEFAULT '{}', error TEXT NOT NULL DEFAULT '',
                version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS history (
                id INTEGER PRIMARY KEY AUTOINCREMENT, article_id TEXT NOT NULL REFERENCES articles(id),
                action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL
            );
        """)
        interrupted = connection.execute("SELECT id FROM articles WHERE status IN ('queued','generating')").fetchall()
        for row in interrupted:
            connection.execute(
                "UPDATE articles SET status='failed', error=?, version=version+1, updated_at=? WHERE id=?",
                ("Generation was interrupted. You can try again.", now(), row["id"]),
            )
            event(connection, row["id"], "interrupted")

    def article(connection, article_id):
        row = connection.execute("SELECT * FROM articles WHERE id=?", (article_id,)).fetchone()
        if row is None:
            raise Problem("Article not found.", 404)
        result = dict(row)
        for key in ("topics", "original_topics", "checks", "usage"):
            result[key] = json.loads(result[key])
        return result

    def payload():
        value = request.get_json(silent=True)
        if not isinstance(value, dict):
            raise Problem("Send a JSON object.")
        return value

    def text(value, label, minimum=0, maximum=2000):
        if not isinstance(value, str) or not minimum <= len(value.strip()) <= maximum:
            raise Problem(f"{label} must contain {minimum}–{maximum:,} characters.")
        return value.strip()

    @app.before_request
    def protect():
        if request.method in ("POST", "PUT", "PATCH", "DELETE"):
            origin = request.headers.get("Origin")
            if origin and origin != request.host_url.rstrip("/"):
                raise Problem("Cross-site requests are not allowed.", 403)
            if not hmac.compare_digest(request.headers.get("X-Desk-Token", "").encode(), token.encode()):
                raise Problem("Refresh the page before making changes.", 403)

    @app.after_request
    def headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
            "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.errorhandler(Problem)
    def problem(error):
        return jsonify(error=error.message), error.status

    @app.errorhandler(HTTPException)
    def http_error(error):
        return jsonify(error=error.description), error.code

    @app.errorhandler(Exception)
    def unexpected(error):
        app.logger.exception("Dashboard request failed")
        return jsonify(error="Something went wrong. Please try again."), 500

    @app.get("/")
    def home():
        return render_template("dashboard.html")

    @app.get("/api/bootstrap")
    def bootstrap():
        try:
            config = tagger.load_config()
            provider = config["provider"]
            model = config[provider]["model"]
        except (KeyError, ValueError, OSError):
            provider, model = "unconfigured", "Check config.json"
        return jsonify(token=token, topics=TOPICS, max_story=MAX_STORY, provider=provider, model=model)

    @app.get("/api/articles")
    def listing():
        status = request.args.get("status", "all")
        if status not in ("all", "processing") and status not in STATES:
            raise Problem("Unknown status filter.")
        query = request.args.get("q", "").strip()[:200]
        clauses, values = [], []
        if status == "processing":
            clauses.append("status IN ('queued','generating')")
        elif status != "all":
            clauses.append("status=?")
            values.append(status)
        if query:
            clauses.append("(instr(lower(title), lower(?))>0 OR instr(lower(body), lower(?))>0)")
            values.extend([query, query])
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        with db() as connection:
            rows = connection.execute(
                "SELECT id,title,source_url,status,summary,topics,created_at,updated_at,version "
                "FROM articles" + where + " ORDER BY created_at DESC LIMIT 500", values,
            ).fetchall()
            counts = {state: 0 for state in STATES}
            counts.update({row[0]: row[1] for row in connection.execute("SELECT status,count(*) FROM articles GROUP BY status")})
        records = [dict(row) for row in rows]
        for row in records:
            row["topics"] = json.loads(row["topics"])
        return jsonify(articles=records, counts=counts, total=sum(counts.values()), limit=500)

    @app.post("/api/articles")
    def add():
        data = payload()
        title = text(data.get("title"), "Headline", 3, 200)
        body = text(data.get("body"), "Article", 40, MAX_STORY)
        source = text(data.get("source_url", ""), "Source URL", 0, 2000)
        if source:
            try:
                parsed = urlsplit(source)
                valid = parsed.scheme in ("http", "https") and parsed.hostname and not parsed.username and not parsed.password
            except ValueError:
                valid = False
            if not valid:
                raise Problem("Use an http or https source URL without credentials.")
        article_id, timestamp = uuid4().hex, now()
        with db() as connection:
            connection.execute(
                "INSERT INTO articles(id,title,body,source_url,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (article_id, title, body, source, timestamp, timestamp),
            )
            event(connection, article_id, "added")
            result = article(connection, article_id)
        return jsonify(result), 201

    @app.get("/api/articles/<article_id>")
    def detail(article_id):
        with db() as connection:
            result = article(connection, article_id)
            result["history"] = [dict(row) for row in connection.execute(
                "SELECT action,details,created_at FROM history WHERE article_id=? ORDER BY id DESC LIMIT 100", (article_id,),
            )]
        for entry in result["history"]:
            entry["details"] = json.loads(entry["details"])
        return jsonify(result)

    def run_generation(article_id, body):
        with db() as connection:
            connection.execute("UPDATE articles SET status='generating',updated_at=? WHERE id=?", (now(), article_id))
        try:
            result = generator(body)
            tags = tagger.StoryTags(summary=result["summary"], topics=result["topics"])
            topics = json.dumps(list(dict.fromkeys(tags.topics)))
            with db() as connection:
                connection.execute(
                    "UPDATE articles SET status='needs_review',summary=?,topics=?,original_summary=?,original_topics=?,"
                    "checks=?,model=?,prompt_version=?,usage=?,notes='',error='',version=version+1,updated_at=? WHERE id=?",
                    (tags.summary, topics, tags.summary, topics, json.dumps(tagger.numbers_to_check(tags.summary, body)),
                     result["model"], result["prompt_version"], json.dumps(result.get("usage", {})), now(), article_id),
                )
                event(connection, article_id, "generated", result)
        except Exception:
            app.logger.exception("Generation failed for article %s", article_id)
            with db() as connection:
                connection.execute(
                    "UPDATE articles SET status='failed',error=?,version=version+1,updated_at=? WHERE id=?",
                    ("Could not generate a summary. Check that your configured model is available, then try again.", now(), article_id),
                )
                event(connection, article_id, "generation_failed")

    @app.post("/api/articles/<article_id>/generate")
    def queue(article_id):
        data = payload()
        with db() as connection:
            connection.execute("BEGIN IMMEDIATE")
            current = article(connection, article_id)
            if current["status"] in BUSY:
                raise Problem("This article is already being processed.", 409)
            if data.get("version") != current["version"]:
                raise Problem("This article changed. Refresh it before continuing.", 409)
            if current["status"] in ("approved", "rejected"):
                raise Problem("Reopen this review before generating again.", 409)
            pending = connection.execute("SELECT count(*) FROM articles WHERE status IN ('queued','generating')").fetchone()[0]
            if pending >= 20:
                raise Problem("The queue is full. Wait for a story to finish.", 429)
            connection.execute(
                "UPDATE articles SET status='queued',error='',version=version+1,updated_at=? WHERE id=?", (now(), article_id),
            )
            event(connection, article_id, "queued")
        try:
            worker.submit(run_generation, article_id, current["body"])
        except RuntimeError:
            with db() as connection:
                connection.execute("UPDATE articles SET status='failed',error=?,version=version+1 WHERE id=?", ("Worker unavailable. Restart the dashboard.", article_id))
            raise Problem("Worker unavailable. Restart the dashboard.", 503)
        return jsonify(id=article_id, status="queued"), 202

    @app.patch("/api/articles/<article_id>/review")
    def review(article_id):
        data = payload()
        status = data.get("status")
        if status not in ("needs_review", "approved", "rejected"):
            raise Problem("Choose a valid review decision.")
        summary = text(data.get("summary"), "Summary", 20, 500)
        topics = data.get("topics")
        if not isinstance(topics, list) or not 1 <= len(topics) <= 3 or any(not isinstance(t, str) or t not in TOPICS for t in topics) or len(set(topics)) != len(topics):
            raise Problem("Choose one to three different topic tags.")
        notes = text(data.get("notes", ""), "Notes", 0, 2000)
        with db() as connection:
            connection.execute("BEGIN IMMEDIATE")
            current = article(connection, article_id)
            if current["status"] in BUSY or not current["original_summary"]:
                raise Problem("Wait for a generated summary before reviewing.", 409)
            if data.get("version") != current["version"]:
                raise Problem("This review changed in another window. Reload it before saving.", 409)
            checks = tagger.numbers_to_check(summary, current["body"])
            connection.execute(
                "UPDATE articles SET summary=?,topics=?,notes=?,status=?,checks=?,version=version+1,updated_at=? WHERE id=?",
                (summary, json.dumps(topics), notes, status, json.dumps(checks), now(), article_id),
            )
            event(connection, article_id, status, {"summary": summary, "topics": topics, "notes": notes})
            result = article(connection, article_id)
        return jsonify(result)

    @app.get("/api/export")
    def export():
        format_name = request.args.get("format", "json")
        if format_name not in ("json", "csv"):
            raise Problem("Choose JSON or CSV export.")
        with db() as connection:
            records = [article(connection, row[0]) for row in connection.execute("SELECT id FROM articles WHERE status='approved' ORDER BY created_at DESC").fetchall()]
        if format_name == "json":
            content = json.dumps(records, ensure_ascii=False, indent=2)
            mime = "application/json"
        else:
            buffer = io.StringIO(newline="")
            fields = ["title", "source_url", "summary", "topics", "status", "notes", "model", "updated_at"]
            writer = csv.DictWriter(buffer, fields)
            writer.writeheader()
            for record in records:
                row = {key: ", ".join(record[key]) if key == "topics" else record[key] for key in fields}
                for key, value in row.items():
                    if value.lstrip().startswith(("=", "+", "-", "@")) or value.startswith(("\t", "\r", "\n")):
                        row[key] = "'" + value
                writer.writerow(row)
            content, mime = "\ufeff" + buffer.getvalue(), "text/csv"
        return Response(content, mimetype=mime, headers={"Content-Disposition": f'attachment; filename="approved-news.{format_name}"'})

    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5050)
    parser.add_argument("--database", type=Path, help="Optional path to a separate local database")
    args = parser.parse_args()
    # Check the port before recovery touches the database of a running desk.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        try:
            listener.bind(("127.0.0.1", args.port))
        except OSError:
            parser.exit(1, f"Port {args.port} is already in use or unavailable. Open the running dashboard or choose --port.\n")
    create_app(args.database).run(host="127.0.0.1", port=args.port, debug=False, use_reloader=False)
