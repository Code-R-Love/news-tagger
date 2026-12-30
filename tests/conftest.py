"""Keep model calls opt-in so normal test runs work offline."""

import pytest


def pytest_addoption(parser):
    parser.addoption(
        "--run-integration", action="store_true", default=False,
        help="Run tests that call the configured Ollama or Bedrock model",
    )


def pytest_collection_modifyitems(config, items):
    if config.getoption("--run-integration"):
        return
    skip = pytest.mark.skip(reason="Use --run-integration to call a real model")
    for item in items:
        if "integration" in item.keywords:
            item.add_marker(skip)
