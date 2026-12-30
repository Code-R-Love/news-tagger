"""Fast checks that need no AI model and no AWS account."""

import csv
import json
import sys
from pathlib import Path

import boto3
import pytest
from botocore.stub import ANY, Stubber
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).parent.parent))
import tagger

GOOD_TAGS = tagger.StoryTags(
    summary="Three libraries will stay open after a council vote.", topics=["politics"]
)
USAGE = {"inputTokens": 1000, "outputTokens": 200, "totalTokens": 1200}
PRICES = {"usd_per_million_input_tokens": 0.10, "usd_per_million_output_tokens": 0.50}
CONFIG = {
    "provider": "ollama",
    "storage": "local",
    "prompt_version": "v1",
    "ollama": {"model": "test-model", "host": "http://localhost:11434", **PRICES},
}


@pytest.fixture
def story(tmp_path, monkeypatch):
    """A story in a temporary folder, with output and logs kept there too."""
    (tmp_path / "prompts").mkdir()
    (tmp_path / "prompts" / "v1.md").write_text("Label the story.", encoding="utf-8")
    monkeypatch.setattr(tagger, "HERE", tmp_path)
    path = tmp_path / "story.txt"
    path.write_text("The council voted to keep 3 libraries open.", encoding="utf-8")
    return path


def read_log(folder):
    with (folder / "runs.csv").open(encoding="utf-8") as file:
        return list(csv.DictReader(file))


def test_topics_outside_the_list_are_rejected():
    with pytest.raises(ValidationError):
        tagger.StoryTags(summary="A summary that is long enough.", topics=["gossip"])


def test_numbers_missing_from_the_story_are_flagged():
    story = "About 2,300 passengers were delayed by 50 minutes."
    assert tagger.numbers_to_check("Around 2300 people waited 50 minutes.", story) == []
    assert tagger.numbers_to_check("Around 3,200 people waited.", story) == ["3200"]


def test_cost_uses_the_prices_in_the_settings():
    assert tagger.cost_in_usd(USAGE, PRICES) == pytest.approx(0.0002)


def test_a_good_run_is_saved_logged_and_marked_for_review(story, monkeypatch):
    monkeypatch.setattr(tagger, "tag_story", lambda *_: (GOOD_TAGS, USAGE))

    record, _, saved_to = tagger.process(story, CONFIG)

    assert json.loads(Path(saved_to).read_text(encoding="utf-8")) == record
    assert record["review_status"] == "needs review"
    assert record["prompt_version"] == "v1"
    [run] = read_log(story.parent)
    assert (run["result"], run["cost_usd"]) == ("ok", "0.000200")


def test_giving_up_on_bad_answers_still_logs_the_cost(story, monkeypatch):
    monkeypatch.setattr(tagger, "tag_story", lambda *_: (None, USAGE))

    with pytest.raises(RuntimeError, match="no valid tags"):
        tagger.process(story, CONFIG)

    [run] = read_log(story.parent)
    assert (run["result"], run["cost_usd"]) == ("failed", "0.000200")


def test_a_run_that_cannot_reach_the_model_is_logged(story, monkeypatch):
    def unreachable(*_):
        raise ConnectionError("model unavailable")

    monkeypatch.setattr(tagger, "tag_story", unreachable)

    with pytest.raises(ConnectionError):
        tagger.process(story, CONFIG)

    [run] = read_log(story.parent)
    assert (run["result"], run["cost_usd"]) == ("failed", "")


def test_empty_story_is_logged_without_calling_the_model(story, monkeypatch):
    story.write_text(" \n\t", encoding="utf-8")

    def unexpected(*_):
        pytest.fail("An empty story must not reach the model")

    monkeypatch.setattr(tagger, "build_model", unexpected)
    with pytest.raises(ValueError, match="story file is empty"):
        tagger.process(story, CONFIG)
    [run] = read_log(story.parent)
    assert run["result"] == "failed"


def test_missing_story_is_logged(story):
    with pytest.raises(FileNotFoundError):
        tagger.process(story.parent / "missing.txt", CONFIG)
    [run] = read_log(story.parent)
    assert (run["result"], run["story"]) == ("failed", "missing.txt")


def test_repeated_runs_in_the_same_second_preserve_both_records(story, monkeypatch):
    real_datetime = tagger.datetime
    fixed_time = real_datetime(2026, 12, 30, tzinfo=tagger.timezone.utc)

    class FrozenDatetime(real_datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed_time

    monkeypatch.setattr(tagger, "datetime", FrozenDatetime)
    monkeypatch.setattr(tagger, "tag_story", lambda *_: (GOOD_TAGS, USAGE))
    first, _, first_path = tagger.process(story, CONFIG)
    second, _, second_path = tagger.process(story, CONFIG)
    assert first_path != second_path
    assert json.loads(Path(first_path).read_text(encoding="utf-8")) == first
    assert json.loads(Path(second_path).read_text(encoding="utf-8")) == second
    assert len(read_log(story.parent)) == 2


def test_s3_upload_uses_the_right_bucket_and_name():
    config = {
        "storage": "s3",
        "s3": {"bucket": "demo-bucket", "region": "ap-southeast-2", "folder": "news-tagger"},
    }
    client = boto3.client(
        "s3", region_name="ap-southeast-2", aws_access_key_id="test", aws_secret_access_key="test"
    )
    with Stubber(client) as fake_s3:
        fake_s3.add_response(
            "put_object",
            {},
            {
                "Bucket": "demo-bucket",
                "Key": "news-tagger/story-1.json",
                "Body": ANY,
                "ContentType": "application/json",
            },
        )
        saved_to = tagger.save_record({"summary": "Kia ora"}, "story-1", config, client)
        fake_s3.assert_no_pending_responses()
    assert saved_to == "s3://demo-bucket/news-tagger/story-1.json"
