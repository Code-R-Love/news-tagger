"""Checks the current prompt with the real AI model. Run this after changing a prompt."""

import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
import tagger

pytestmark = pytest.mark.integration

EXPECTED_TOPIC = {
    "ferry-cancellations.txt": "transport",
    "library-vote.txt": "politics",
    "netball-final.txt": "sport",
}


@pytest.mark.parametrize("name, topic", EXPECTED_TOPIC.items())
def test_prompt_gives_a_short_summary_and_the_right_topic(name, topic):
    config = tagger.load_config()
    story = (ROOT / "samples" / name).read_text(encoding="utf-8")

    tags, _ = tagger.tag_story(
        story, tagger.build_model(config), tagger.load_prompt(config["prompt_version"])
    )

    assert tags is not None, "The model gave no valid tags"
    assert topic in tags.topics
    assert len(re.findall(r"[.!?](?:\s|$)", tags.summary)) <= 2, tags.summary
    assert tagger.numbers_to_check(tags.summary, story) == []
