# Newsroom · News tagger

[![Tests](https://github.com/Code-R-Love/news-tagger/actions/workflows/tests.yml/badge.svg)](https://github.com/Code-R-Love/news-tagger/actions/workflows/tests.yml)

**A local editorial desk for turning news articles into reviewed summaries and topic tags.**

## Use it online — your PC can be off

Open **[your private online dashboard](https://newsroom-editorial-desk.tsmartbrains.chatgpt.site)** and sign in with your ChatGPT account. The website and cloud database run independently of your home PC. The public source for this edition is in [`online/`](online/).

The free online edition offers **Quick source extract** (deterministic, not generative AI) and optional **Browser AI**, which downloads a free summarisation model and runs it on the device visiting the site. Browser AI reads the first 3,500 characters and needs the tab open until it finishes. Topic suggestions use keywords and are editable. No paid AI API or local Ollama connection is configured for this edition. Browser performance and normal hosting usage limits apply.

Online articles and reviews are stored in the private cloud database, excluded from GitHub. Access is currently restricted to the owner. Local desktop records are separate and are not uploaded or synchronised automatically. See the [online README](online/README.md) for the full differences, privacy and deployment notes.

Add a story, let AI find the essentials, then compare the result with the original. Edit the summary and tags, leave review notes, and approve or reject it. The dashboard keeps the source article, original AI draft and saved review history together.

Built with Python, Flask, SQLite and [Strands Agents](https://strandsagents.com). Uses Ollama by default, with optional Amazon Bedrock support. No Node.js build step, external fonts or frontend CDN is required.

## What you can do

- Paste a news article or upload a UTF-8 `.txt` file, with an optional source URL.
- Save drafts or generate a short summary and one to three topic tags.
- Keep working while articles are processed in a background queue.
- Compare source and summary side by side, edit tags in priority order, and add review notes.
- Approve, reject or reopen a review; restore the original AI draft when needed.
- Search article text and headlines, filter by status, and see workspace totals.
- Export **approved** stories as JSON or CSV.
- Keep saved articles and review history across dashboard restarts.

## Quick start on Windows

You need **Python 3.10+** and [Ollama](https://ollama.com) running on your PC.

1. Clone or download this repository.
2. Download the default local model once:

   ```powershell
   ollama pull qwen2.5:3b
   ```

3. Double-click **`Start-Dashboard.cmd`** in the project folder. It creates a virtual environment if needed and installs the dependencies.
4. Open **[http://127.0.0.1:5050](http://127.0.0.1:5050)** in your browser. Keep the terminal window open while using the dashboard.
5. Choose **Add news**, or **Try a sample** for a fictional example.

For manual setup:

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python dashboard.py
```

For macOS or Linux, use `.venv/bin/python` instead of `.venv\Scripts\python`.

Stop the dashboard with `Ctrl+C`. To use another port:

```powershell
.venv\Scripts\python dashboard.py --port 5051
```

## The review workflow

**Draft → Queued → Generating → Needs review → Approved / Rejected**

1. Enter a headline and the full article. Source URLs are stored for attribution; the application does not fetch them.
2. Generate a draft using the model in `config.json`. If generation fails, the source remains saved and you can retry.
3. Compare the summary with the original. Check names, numbers, dates, negation and meaning. Click topic chips in priority order; choose up to three.
4. Use **Save edits**, **Approve story** or **Reject**. Approved and rejected stories can be reopened for another review.
5. Use **CSV** or **JSON** in the library to download approved stories. Exports are local downloads, not a publication action.

Repeated generations require confirmation in the dashboard and reset review notes only after a successful new result. Previous saved drafts and decisions remain in the activity data. Changes made in another window are detected rather than silently overwritten.

Input limits: headlines 3–200 characters, articles 40–24,000 characters, summaries 20–500 characters, notes up to 2,000 characters. The library displays the latest 500 matching stories; approved exports include all approved records. One model worker processes a queue of up to 20 pending stories. Model generation time depends on your computer and model.

## Your data and privacy — local desktop edition

- The dashboard binds to **127.0.0.1** and is intended for one user on one computer. It is not an authenticated public web service. Run only one instance against a database.
- Articles, summaries, review notes, model usage and activity history are stored in **`data/newsroom.sqlite3`**. The `data/` directory and SQLite files are excluded from Git. Pushing code does **not** publish your articles or reviews.
- With the default Ollama settings, article text is sent to the Ollama server on your own PC. A different configured host changes that destination. With Bedrock selected, article text is sent to AWS and usage charges apply.
- The frontend uses local assets. It includes host validation, same-origin write checks, a per-process request token, bounded request sizes and text-only rendering of article content.
- To back up your work, stop the dashboard, then copy `data/newsroom.sqlite3` to a safe location. The database contains your article text and notes; treat the backup accordingly.
- If the PC sleeps, generation may pause or fail. Saved work remains on disk. Restarted dashboards mark interrupted jobs unsuccessful so you can retry.

You can select a separate database for experiments:

```powershell
.venv\Scripts\python dashboard.py --database data/experiment.sqlite3
```

The dashboard stores its own records in SQLite even if CLI storage is configured as S3. Existing CLI output files are not automatically imported.

## Models and AWS

Change `config.json` to select a different installed Ollama model or to use the existing Bedrock provider. Prompt files live under `prompts/` and the selected version is recorded with each generated draft.

For Bedrock, use the AWS credential chain (for example, an AWS CLI profile), select an available model and region, and grant permission to invoke it. Never commit AWS keys or secrets. Prices in the configuration are estimates and should be checked against [current AWS pricing](https://aws.amazon.com/bedrock/pricing/). The current calculator uses configured input and output rates; it does not reproduce every possible AWS billing dimension.

Bedrock inference and S3 uploads have not been tested against a live AWS account in this project. Do not expose this local dashboard to the internet without a separate deployment design, authentication and appropriate access controls. Flask's built-in server is for local use, not a production hosting service. [Flask deployment guidance](https://flask.palletsprojects.com/en/stable/deploying/).

## The original CLI still works

```powershell
.venv\Scripts\python tagger.py samples/ferry-cancellations.txt
```

The CLI reads a text file, generates a summary and tags, checks numeric strings, writes JSON to `output/` (or configured S3 storage), and logs runs to `runs.csv`. Generated files and run logs are excluded from Git. Empty files are rejected and unique output identifiers prevent rapid repeated runs from overwriting each other.

The three sample stories describe fictional places, companies and teams.

## Tests

Offline checks require no Ollama server or AWS credentials:

```powershell
.venv\Scripts\python -m pip check
.venv\Scripts\python -m pytest -q
```

GitHub Actions runs the offline suite on Python 3.10 and 3.14. Dashboard tests cover the review workflow, validation, concurrency conflicts, failure recovery, persistence, exports and request protections.

Live prompt tests are opt-in and use your configured model. Bedrock calls can incur charges:

```powershell
.venv\Scripts\python -m pytest --run-integration tests/test_prompt.py -q
```

Prompts are versioned. Copy a prompt to a new version, update `prompt_version` in `config.json`, then run the live tests. The original project reported approximately 40% fewer tokens for v2 on three stories; raw comparison data was not supplied, so this is not an independently reproduced benchmark.

## Limitations and next steps

AI summaries can reverse meaning or invent details. The numeric checker only flags numbers absent from the source; matching numbers do **not** establish accuracy. Approval is a human editorial decision.

This release adds the local review application described in the original [project review](REVIEW.md). Next steps include stronger labelled accuracy evaluations, configurable topic vocabularies, authorised RSS/batch intake, and a separate deployment plan for shared team use. See [dashboard implementation notes](DASHBOARD.md) for architecture and verification.

Built with AI-assisted coding. The original supplied project is preserved in the first Git commit.
