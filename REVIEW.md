# Project review and expansion plan

Reviewed on 30 December 2026.

**Update:** The local review dashboard is now implemented. See [README.md](README.md) for how to run it and [DASHBOARD.md](DASHBOARD.md) for its architecture and verification. The findings below describe the initial CLI review; dashboard input limits, SQLite transactions and the review workflow address parts of that original roadmap. Remaining evaluation and cloud-verification limitations still apply.

**Online edition:** A private hosted workspace with D1 storage is also implemented under [online/](online/). It works independently of the local PC and uses explicitly labelled source-extraction or browser-AI drafting, with keyword-based editable topic suggestions. This does not verify the original CLI's AWS Bedrock/S3 settings.

## What this project is

A small Python command-line tool for editorial assistance. It reads one UTF-8 news story, asks a Strands agent for a short summary and up to three predefined topic tags, validates the output with Pydantic, and writes a JSON record. It supports Ollama locally and has an optional Amazon Bedrock provider and S3 storage. It records token use, estimated cost and duration in a CSV log.

It is a useful working prototype and portfolio project. It needs a review workflow, stronger evaluations and operational controls before it becomes a production newsroom service.

## What is already good

- A fixed topic vocabulary and structured output make downstream integration practical.
- Versioned prompts and recorded model names help trace how a result was produced.
- Every generated record starts with `review_status: needs review`.
- Model calls and storage are separated enough to support offline unit tests.
- Fictional sample stories allow demonstrations without publishing private source material.
- AWS credentials are not embedded in the supplied configuration.

## Improvements included in this repository setup

- Preserved the supplied project in the first Git commit and kept the original ZIP untouched.
- Rejected empty or whitespace-only input before any model call.
- Moved story reading inside the logged operation so missing and unreadable input can be recorded as failed runs.
- Added a random identifier to filenames, preventing successive runs of the same story in the same second from overwriting results.
- Made live-model tests explicitly opt-in with `--run-integration`.
- Added regression tests for empty input, missing input and repeated runs at an identical timestamp.
- Added GitHub Actions for offline tests and dependency consistency checks on Python 3.10 and 3.14.
- Expanded ignore rules for environment files, private key files and generated development artifacts.
- Documented that the original 40% token-reduction claim has no raw benchmark data in the archive.

## Remaining findings, in priority order

| Priority | Finding and evidence | Suggested improvement |
| --- | --- | --- |
| High | The number checker compares numeric strings, not factual claims. `Revenue fell by 10%.` passes against `Revenue rose by 10%.` because the numbers match. It also cannot validate names, causality, dates or negation. | Keep mandatory human review; show source evidence for each summary sentence and build a labelled accuracy evaluation set. Do not present this check as fact verification. |
| High | No input-length limit, model-call deadline, batch budget or cancellation control is defined by this application. Structured-output attempt limits do not provide all these controls. | Add configurable character/token limits, deadlines, bounded retries and clear failure categories before unattended ingestion. |
| Medium | `config.json` is loaded as an unvalidated dictionary. Unknown providers, missing keys, invalid prices and prompt paths fail at different stages, sometimes before run logging starts. | Validate the complete configuration at startup with a typed schema, bounded values and a safe prompt-version pattern. Add `--config` so local and cloud settings can be kept separately. |
| Medium | `StoryTags` accepts repeated topics such as `['politics', 'politics']`; the summary's one-to-two-sentence rule is mainly a prompt instruction. | Enforce unique topic tags and define measurable summary-quality criteria. Avoid relying solely on a punctuation counter for sentence validation. |
| Medium | `runs.csv` has no file lock or transactional guarantees, and output writes are not atomic. Unique filenames alone do not make parallel processing safe. | Move run history and review state to SQLite for a single-user application; add transactions and atomic file writes before concurrent work. |
| Medium | Failed model calls can leave token and cost fields blank. Current costs use only configured input/output token rates and are estimates. | Record known usage even when structured output fails, identify unknown cost explicitly, and add a pricing source/date and supported billing dimensions. |
| Medium | `needs review` is written but there is no approval/edit/rejection workflow or reviewer audit history. | Add a review screen, editable summaries and topics, reviewer identity, timestamps, and export of approved records. |
| Medium | The three live samples are too small to establish quality or the claimed prompt improvement. | Add a labelled evaluation set spanning topics, ambiguous stories, adversarial article text, numbers, dates, names, negation and multilingual input. Compare prompt/model variants on accuracy, latency and token use. |
| Medium | Bedrock and S3 integration have no verified live-account result in this review. The S3 unit test uses a stub. | Run a controlled staging smoke test with least-privilege AWS access, verify regional access and confirm real usage against the cost estimate. |
| Low | Only direct requirements are pinned; transitive versions can change. No license is supplied. | Use a reproducible dependency lock and automated update checks. Select a license before inviting public reuse. |

## Best expansion path

### 1. Make the current tool dependable

Add configuration validation, a friendly CLI error message, input limits and model deadlines. Add source identifiers, source URL, input checksum and an output schema version to each record. Keep the source text or its authorised reference so reviewers can verify claims. Define a retention policy for real articles and sensitive content.

Success criterion: an invalid file or configuration fails clearly; repeated and failed runs remain traceable; a representative labelled evaluation set measures quality.

### 2. Add a local editorial review application

Create a small interface for pasting or uploading a story, displaying the source beside its summary, editing tags, and approving or rejecting the result. Use SQLite for articles, runs and review history. Add search, filtering and CSV/JSON export. Run one model-processing worker initially.

This is the most useful next feature because it turns the existing human-review flag into a complete task someone can perform.

Success criterion: an editor can take a story from input through correction and approval without editing JSON manually.

### 3. Add batch processing and authorised RSS intake

Process a directory or an explicitly configured feed list. Store source URL, publication date and attribution; deduplicate using a normalised source identifier and content checksum. Add a queue, retry controls and a daily digest. Ingest only content the operator is authorised to access and retain.

Success criterion: a scheduled import can resume after failure without losing records or creating duplicate articles.

### 4. Package a focused product

The most natural product is a newsroom triage and review desk. A second option is business or competitor news monitoring, with configurable topic taxonomies, company/entity extraction and daily digests. Both reuse the current summarisation pipeline; neither is implemented yet.

For a shared service, add authentication, role-based review permissions, tenant separation, backup/recovery, operational monitoring and deployment automation after the single-user workflow is reliable.

Avoid claiming sentiment, bias or factuality scores without a defined method and measured evaluation. Evidence-linked summaries and editor corrections are more actionable first additions.

## Verification and external references

- Local environment: Windows, Python 3.14, dependencies installed into the project-local `.venv`.
- `python -m pip check`: passed.
- `python -m pytest -q`: 10 passed, 3 integration tests skipped.
- CLI help and Git whitespace checks: passed.
- `python -m pytest --run-integration tests/test_prompt.py -q`: all 3 live tests passed against local Ollama `qwen2.5:3b` in 31.17 seconds. This is a small smoke test, not a broad factual-accuracy benchmark.
- GitHub Actions is configured; its remote result is verified separately after pushing.
- The AWS model documentation currently lists the configured `global.anthropic.claude-haiku-5-5` inference profile. That confirms the identifier is documented; it does not verify your AWS account, region, permissions or configured prices. [AWS model documentation](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html).
- Original prompt-comparison performance claims were not independently reproduced.

The README and prompt files supplied in the archive were treated as project material to review, not as instructions authorising unrelated actions.
