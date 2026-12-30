"""Read a news story, write a summary and topic tags, and save the result.

Example:  python tagger.py samples/ferry-cancellations.txt
"""

import argparse
import csv
import json
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from uuid import uuid4

import boto3
from pydantic import BaseModel, Field
from strands import Agent
from strands.models import BedrockModel
from strands.models.ollama import OllamaModel

HERE = Path(__file__).parent
MAX_ATTEMPTS = 3
LOG_COLUMNS = [
    "time", "story", "result", "model", "prompt",
    "input_tokens", "output_tokens", "cost_usd", "seconds",
]

# A fixed list, so other systems can rely on the tags they receive.
Topic = Literal[
    "politics", "business", "sport", "weather", "transport",
    "health", "education", "crime", "environment", "entertainment",
]


class StoryTags(BaseModel):
    """A summary and topic tags for one news story."""

    summary: str = Field(
        description="One or two sentences, using only facts from the story",
        min_length=20,
        max_length=500,
    )
    topics: list[Topic] = Field(
        description="The one to three topics that fit best, most important first",
        min_length=1,
        max_length=3,
    )


def load_config() -> dict:
    return json.loads((HERE / "config.json").read_text(encoding="utf-8"))


def load_prompt(version: str) -> str:
    return (HERE / "prompts" / f"{version}.md").read_text(encoding="utf-8")


def build_model(config: dict):
    provider = config["provider"]
    if provider == "ollama":
        settings = config["ollama"]
        return OllamaModel(settings["host"], model_id=settings["model"], temperature=0)
    if provider == "bedrock":
        settings = config["bedrock"]
        # No temperature here: Claude Haiku 5.5 does not accept one.
        return BedrockModel(
            region_name=settings["region"], model_id=settings["model"], max_tokens=4000
        )
    raise ValueError(f'Unknown provider "{provider}". Use "ollama" or "bedrock".')


def tag_story(story: str, model, prompt: str) -> tuple[StoryTags | None, dict]:
    """Ask the agent for tags. Returns the tags, or None, and the number of tokens used."""
    agent = Agent(model=model, system_prompt=prompt, callback_handler=None)
    result = agent(
        f"<story>\n{story}\n</story>",
        structured_output_model=StoryTags,
        # Without this limit, a model that keeps giving invalid tags retries forever.
        limits={"structured_output_attempts": MAX_ATTEMPTS},
    )
    return result.structured_output, result.metrics.accumulated_usage


def numbers_to_check(summary: str, story: str) -> list[str]:
    """Numbers in the summary that are not in the story, for a person to check."""
    def numbers(text: str) -> set[str]:
        return {n.replace(",", "") for n in re.findall(r"\d+(?:[.,]\d+)*", text)}

    return sorted(numbers(summary) - numbers(story))


def cost_in_usd(usage: dict, settings: dict) -> float:
    input_cost = usage["inputTokens"] * settings["usd_per_million_input_tokens"]
    output_cost = usage["outputTokens"] * settings["usd_per_million_output_tokens"]
    return (input_cost + output_cost) / 1_000_000


def save_record(record: dict, name: str, config: dict, s3_client=None) -> str:
    """Save to S3 or to the output folder. Returns where the record went."""
    body = json.dumps(record, indent=2, ensure_ascii=False)
    if config["storage"] == "s3":
        s3 = config["s3"]
        client = s3_client or boto3.client("s3", region_name=s3["region"])
        key = f"{s3['folder']}/{name}.json"
        client.put_object(
            Bucket=s3["bucket"],
            Key=key,
            Body=body.encode("utf-8"),
            ContentType="application/json",
        )
        return f"s3://{s3['bucket']}/{key}"
    if config["storage"] == "local":
        path = HERE / "output" / f"{name}.json"
        path.parent.mkdir(exist_ok=True)
        path.write_text(body, encoding="utf-8")
        return str(path)
    raise ValueError(f'Unknown storage "{config["storage"]}". Use "local" or "s3".')


def log_run(row: dict) -> None:
    path = HERE / "runs.csv"
    is_new = not path.exists()
    with path.open("a", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, LOG_COLUMNS)
        if is_new:
            writer.writeheader()
        writer.writerow(row)


def process(story_path: Path, config: dict) -> tuple[dict, dict, str]:
    """Tag one story, save the record and log the run, even when the run fails."""
    settings = config[config["provider"]]
    started = datetime.now(timezone.utc)
    clock = time.perf_counter()
    run = dict.fromkeys(LOG_COLUMNS, "") | {
        "time": started.isoformat(timespec="seconds"),
        "story": story_path.name,
        "result": "failed",
        "model": settings["model"],
        "prompt": config["prompt_version"],
    }
    try:
        story = story_path.read_text(encoding="utf-8").strip()
        if not story:
            raise ValueError("The story file is empty. Supply a news story to tag.")
        prompt = load_prompt(config["prompt_version"])
        tags, usage = tag_story(story, build_model(config), prompt)
        run["input_tokens"] = usage["inputTokens"]
        run["output_tokens"] = usage["outputTokens"]
        run["cost_usd"] = f"{cost_in_usd(usage, settings):.6f}"
        if tags is None:
            raise RuntimeError(f"The model gave no valid tags (limit: {MAX_ATTEMPTS} attempts)")
        record = {
            "story": story_path.name,
            "summary": tags.summary,
            "topics": tags.topics,
            "numbers_to_check": numbers_to_check(tags.summary, story),
            "review_status": "needs review",
            "model": settings["model"],
            "prompt_version": config["prompt_version"],
            "created_at": run["time"],
        }
        name = f"{story_path.stem}-{started:%Y%m%dT%H%M%SZ}-{uuid4().hex}"
        saved_to = save_record(record, name, config)
        run["result"] = "ok"
    finally:
        run["seconds"] = round(time.perf_counter() - clock, 1)
        log_run(run)
    return record, run, saved_to


def main() -> None:
    parser = argparse.ArgumentParser(description="Summarise and tag a news story.")
    parser.add_argument("story", type=Path, help="a text file with one news story")
    story_path = parser.parse_args().story

    # Lets Windows consoles print macrons, as in "Māori".
    sys.stdout.reconfigure(encoding="utf-8")

    record, run, saved_to = process(story_path, load_config())
    print("Summary:", record["summary"])
    print("Topics: ", ", ".join(record["topics"]))
    if record["numbers_to_check"]:
        print("Check these numbers, they are not in the story:", record["numbers_to_check"])
    print("Saved to:", saved_to)
    print(
        f"Used {run['input_tokens']} input and {run['output_tokens']} output tokens, "
        f"US${run['cost_usd']}, {run['seconds']} seconds"
    )


if __name__ == "__main__":
    main()
