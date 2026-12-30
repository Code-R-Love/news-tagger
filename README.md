# News tagger

A small AI agent that reads a news story, writes a short summary, picks topic tags and saves the result as JSON. It is built with [Strands Agents](https://strandsagents.com), the open-source agent framework from AWS.

It can run on your own computer with Ollama, or on AWS with Amazon Bedrock and S3. You switch between them in `config.json`.

## Example

```
> python tagger.py samples/ferry-cancellations.txt

Summary: Ferry sailings between Kauri Bay and the city were cancelled due to strong winds, affecting about 2,300 passengers.
Topics:  transport, weather
Saved to: output\ferry-cancellations-20261229T190719Z.json
Used 504 input and 57 output tokens, US$0.000000, 5.1 seconds
```

## How it works

1. `tagger.py` reads the story and the current prompt from the `prompts` folder.
2. A Strands agent returns a summary and one to three topics from a fixed list. Any other answer is rejected, and the agent gets three attempts at most.
3. Numbers in the summary that are not in the story are listed under `numbers_to_check`.
4. The record is saved as JSON and marked "needs review". It includes the model and prompt version that made it.
5. Every run is added to `runs.csv` with its tokens, cost and time, including runs that fail.

## Run it on your computer

You need Python 3.10 or later and [Ollama](https://ollama.com).

```
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
ollama pull qwen2.5:3b
.venv\Scripts\python tagger.py samples/ferry-cancellations.txt
```

On Mac or Linux, use `.venv/bin/python` instead of `.venv\Scripts\python`.

## Run it on AWS

1. Sign in to AWS on your computer with the AWS CLI (`aws configure`). Never put keys in this folder.
2. In the Amazon Bedrock console, check that your account can use Claude Haiku 5.5.
3. Create a private S3 bucket.
4. Give your AWS user only the access it needs: `s3:PutObject` on that bucket, and permission to call the Bedrock model.
5. In `config.json`, set `provider` to `bedrock`, `storage` to `s3`, and `bucket` to the name of your bucket.

The Bedrock prices in `config.json` were checked in December 2026. Compare them with [current prices](https://aws.amazon.com/bedrock/pricing/) before you rely on the cost log.

## Change a prompt

Prompts are versioned files. To change one, copy it to a new version such as `prompts/v3.md`, set `prompt_version` in `config.json`, then run:

```
.venv\Scripts\python -m pytest --run-integration tests/test_prompt.py
```

This sends the sample stories to the real model and checks the topics, the length of the summary and the numbers. `tests/test_tagger.py` checks the rest of the code and needs no AI model or AWS account.

Version 2 names the fields the agent must fill in, so it more often answers in one step. On the three sample stories it used about 40% fewer tokens than version 1.

That comparison is reported by the original project; its raw benchmark results are not included in this repository.

## Development and tests

Run the offline tests without an Ollama server or AWS credentials:

```
.venv\Scripts\python -m pytest -q
```

Live-model tests are skipped unless you pass `--run-integration`. They use your current `config.json`; Bedrock calls can incur charges. GitHub Actions runs only offline checks on Python 3.10 and 3.14.

Empty stories are rejected before contacting the model. Input-read failures are recorded in `runs.csv`. Each output filename includes a random run identifier so repeated runs of the same story do not overwrite each other.

The first Git commit preserves the project supplied in the ZIP. See [REVIEW.md](REVIEW.md) for the code review, current limitations, and a prioritised expansion plan.

## Limits

- The small local model can still get facts wrong. In one test it said that keeping the libraries open would save $640,000, when the story says closing them would. This is why a person must review every record.
- So far it has only been run on a computer with Ollama. The Bedrock and S3 settings have not been run on a real AWS account yet.
- The places, companies and teams in the sample stories are invented.
- It was built with AI-assisted coding.
