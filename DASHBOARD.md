# Dashboard implementation

The notes below describe the local Python dashboard. The online edition is hosted directly on GitHub Pages at https://code-r-love.github.io/news-tagger/ with source under [web/](web/). It uses browser storage, complete JSON backup/restore, and free source-extraction/browser-AI modes. No ChatGPT sign-in, cloud database or local PC connection is needed. Its 14 storage and workflow tests cover persistence, concurrent edits, backups, validation and exports.

## Architecture

- `dashboard.py`: Flask routes, validation, SQLite transactions, generation queue, review history and exports.
- `templates/dashboard.html`: accessible page structure and add-news dialog.
- `static/dashboard.css`: responsive editorial workspace; local system and serif fonts.
- `static/dashboard.js`: API-driven inbox and review interface; no build step.
- `Start-Dashboard.cmd`: Windows setup and launcher.
- `tests/test_dashboard.py`: isolated offline API and persistence tests.

The dashboard reuses the existing `tagger.py` structured-output agent, model configuration, versioned prompts, cost helper and numeric checks. Its database is separate from CLI JSON files and `runs.csv`. No live article data is bundled in the repository.

Generation runs in a single background worker. SQLite transactions reserve queued jobs, record decisions and reject stale versions. A per-process request token and same-origin checks protect writes; the server accepts only local hostnames and binds to loopback. Article content and review notes are inserted into the page with text APIs, never interpreted as markup. CSV exports neutralise leading spreadsheet formula characters.

The application is a local, single-user tool. It does not provide user accounts, team permissions, internet hosting, RSS fetching, auto-publication, or a factuality guarantee. Model requests can still take time; the Ollama client has a 120-second timeout per request, rather than an overall job deadline. A process restart marks pending jobs failed so the operator can retry.

## Verification

The local offline suite passed 38 tests with 3 real-model prompt tests skipped. Dependencies passed `pip check` and JavaScript passed Node's syntax check. A startup regression test verifies that launching on an occupied port exits before touching a database.

Browser verification used a separate ignored test database and the installed `qwen2.5:3b` Ollama model:

1. Opened the empty dashboard and added a fictional sample story.
2. Generated a real summary and topic tags in the background.
3. Edited the summary, notes and selected tags; approved and saved the result.
4. Reloaded the browser and verified saved review state.
5. Downloaded approved JSON.
6. Uploaded a `.txt` sample and saved it as a draft.
7. Verified search and approved-status filtering.

Browser error and warning logs were empty during that workflow. Automated tests additionally verify restart persistence, stale-review conflicts, duplicate/oversized queue rejection, rejected-story handling, schema validation, numeric warnings, request protections and CSV export safety.

Cloud Bedrock/S3 behaviour remains unverified. The local browser smoke test and three fictional sample stories do not establish accuracy on a broad news corpus.
