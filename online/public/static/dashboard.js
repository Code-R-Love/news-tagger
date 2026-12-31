"use strict";

const $ = (id) => document.getElementById(id);
const labels = {
  draft: "Draft",
  queued: "Queued",
  generating: "Generating",
  needs_review: "Needs review",
  approved: "Approved",
  rejected: "Rejected",
  failed: "Unsuccessful",
};
const state = {
  token: "",
  topics: [],
  filter: "all",
  query: "",
  article: null,
  selectedTopics: [],
  dirty: false,
  saving: false,
  loading: false,
  sequence: 0,
  detailSequence: 0,
  ready: false,
  generating: null,
};
let toastTimer;
let searchTimer;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function notify(message, error = false) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").classList.toggle("error", error);
  $("toast").hidden = false;
  toastTimer = setTimeout(() => {
    $("toast").hidden = true;
  }, 6000);
}

async function api(path, method = "GET", data) {
  const options = { method, headers: { "X-Desk-Token": state.token } };
  if (data !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(
      result.error || "The request could not be completed.",
    );
    error.status = response.status;
    throw error;
  }
  return result;
}

function date(value, includeTime = false) {
  return new Date(value).toLocaleString(
    undefined,
    includeTime
      ? {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }
      : { month: "short", day: "numeric" },
  );
}

function statusBadge(status) {
  return node("span", labels[status] || status, `status ${status}`);
}

function setFilter(filter) {
  if (!leaveReview()) return;
  state.filter = filter;
  $("status-filter").value = filter;
  document.querySelectorAll("[data-filter]").forEach((element) => {
    const selected = element.dataset.filter === filter;
    element.classList.toggle("active", selected);
    element.setAttribute("aria-pressed", String(selected));
  });
  refresh().catch((error) => notify(error.message, true));
}

async function refresh() {
  const sequence = ++state.sequence;
  const result = await api(
    `/api/articles?${new URLSearchParams({ status: state.filter, q: state.query })}`,
  );
  if (sequence !== state.sequence) return;
  $("library-error").hidden = true;
  const review = result.counts.needs_review;
  $("metric-total").textContent = result.total;
  $("metric-review").textContent = review;
  $("metric-approved").textContent = result.counts.approved;
  $("metric-processing").textContent = result.counts.draft;
  $("nav-total").textContent = result.total;
  $("nav-review").textContent = review;
  $("nav-approved").textContent = result.counts.approved;
  $("library-count").textContent = result.total;
  $("empty-state").hidden = result.total !== 0;
  $("no-results").hidden = result.total === 0 || result.articles.length !== 0;
  $("table-wrap").hidden = result.articles.length === 0;
  $("result-count").textContent =
    result.total === 0
      ? "No stories yet"
      : `Showing ${result.articles.length}${result.articles.length === result.limit ? " (latest 500)" : ""} of ${result.total} stories`;
  const rows = document.createDocumentFragment();
  result.articles.forEach((article) => {
    const row = node("tr");
    const titleCell = node("td");
    const title = node("button", article.title, "story-title");
    title.addEventListener("click", () => openArticle(article.id));
    titleCell.append(
      title,
      node(
        "p",
        article.summary || "Ready for your first summary.",
        "story-snippet",
      ),
    );
    const topics = node("td");
    if (!article.topics.length) topics.append(node("span", "—", "muted"));
    article.topics.forEach((topic) =>
      topics.append(node("span", topic, "topic-pill")),
    );
    const status = node("td");
    status.append(statusBadge(article.status));
    const added = node("td", date(article.created_at), "date-cell");
    const open = node("td");
    const button = node("button", "", "row-open");
    button.setAttribute("aria-label", `Review ${article.title}`);
    button.addEventListener("click", () => openArticle(article.id));
    open.append(button);
    row.append(titleCell, topics, status, added, open);
    rows.append(row);
  });
  $("story-rows").replaceChildren(rows);
}

function leaveReview() {
  if (
    state.dirty &&
    !confirm("Leave this review and discard your unsaved edits?")
  )
    return false;
  state.dirty = false;
  state.article = null;
  state.detailSequence++;
  $("review-view").hidden = true;
  $("overview-view").hidden = false;
  $("breadcrumb-current").textContent = "Overview";
  return true;
}

async function openArticle(id) {
  if (
    state.dirty &&
    !confirm("Open another story and discard your unsaved edits?")
  )
    return;
  const sequence = ++state.detailSequence;
  try {
    const article = await api(`/api/articles/${id}`);
    if (sequence !== state.detailSequence) return;
    state.dirty = false;
    showArticle(article);
    $("overview-view").hidden = true;
    $("review-view").hidden = false;
    $("breadcrumb-current").textContent = "Story review";
    window.scrollTo({ top: 0, behavior: "instant" });
  } catch (error) {
    notify(error.message, true);
  }
}

function showArticle(article) {
  state.article = article;
  $("generation-mode").value = article.model.includes("(browser)")
    ? "browser"
    : state.generating?.mode || "extractive";
  const busy =
    ["queued", "generating"].includes(article.status) ||
    state.generating?.id === article.id;
  const reviewed = ["approved", "rejected"].includes(article.status);
  $("review-title").textContent = article.title;
  $("review-meta").textContent =
    `Added ${date(article.created_at, true)} · ${article.body.trim().split(/\s+/).length.toLocaleString()} words`;
  $("review-status").replaceWith(
    Object.assign(statusBadge(article.status), { id: "review-status" }),
  );
  $("source-body").textContent = article.body;
  $("word-count").textContent =
    `${article.body.trim().split(/\s+/).length} words`;
  $("source-link").hidden = !article.source_url;
  $("no-source").hidden = !!article.source_url;
  if (article.source_url) $("source-link").href = article.source_url;
  $("generate-button").disabled = busy || reviewed || state.saving;
  $("generate-button").textContent = busy
    ? "✦ Working on your story…"
    : article.original_summary
      ? "↻ Generate again"
      : "✦ Generate summary";
  $("generation-banner").hidden = !busy && article.status !== "failed";
  $("generation-banner").classList.toggle("error", article.status === "failed");
  $("generation-banner").textContent =
    article.status === "failed"
      ? article.error
      : article.status === "queued"
        ? "Your story is queued. Stories are processed one at a time; you can keep working in the library."
        : "Finding the essentials… The first run may take a little longer while your model loads. You can leave this view; your result is saved automatically.";
  $("review-placeholder").hidden = !!article.original_summary;
  $("review-form").hidden = !article.original_summary;
  $("model-meta").hidden = !article.model;
  $("summary").value = article.summary;
  $("review-notes").value = article.notes;
  state.selectedTopics = [...article.topics];
  $("topic-options").replaceChildren();
  state.topics.forEach((topic) => {
    const label = node("label", undefined, "topic-option");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = topic;
    input.checked = state.selectedTopics.includes(topic);
    input.disabled = busy;
    input.addEventListener("change", () => {
      if (input.checked && state.selectedTopics.length >= 3) {
        input.checked = false;
        notify("Choose up to three topics, most important first.");
        return;
      }
      state.selectedTopics = input.checked
        ? [...state.selectedTopics, topic]
        : state.selectedTopics.filter((value) => value !== topic);
      changed();
    });
    label.append(input, node("span", topic));
    $("topic-options").append(label);
  });
  $("summary").disabled = busy;
  $("review-notes").disabled = busy;
  [
    "save-review",
    "reject-review",
    "approve-review",
    "restore-original",
    "reopen-review",
  ].forEach((id) => {
    $(id).disabled = busy || state.saving;
  });
  $("reopen-review").hidden = !reviewed;
  $("approve-review").textContent =
    article.status === "approved" ? "✓ Save approved story" : "✓ Approve story";
  const usage = article.usage;
  $("model-meta").textContent =
    `${article.model} · Prompt ${article.prompt_version}${usage.seconds !== undefined ? ` · ${usage.seconds}s` : ""}${usage.inputTokens !== undefined ? ` · ${usage.inputTokens} input / ${usage.outputTokens} output tokens` : ""}${usage.cost_usd !== undefined ? ` · Estimated US$${Number(usage.cost_usd).toFixed(6)}` : ""}`;
  const history = document.createDocumentFragment();
  const actions = {
    added: "Story added",
    queued: "Generation requested",
    generated: "Draft created",
    needs_review: "Review edits saved / reopened",
    approved: "Story approved",
    rejected: "Story rejected",
    generation_failed: "Generation unsuccessful",
    interrupted: "Generation interrupted; retry available",
  };
  (article.history || []).forEach((entry) => {
    const item = node("li");
    const label = node("span", actions[entry.action] || entry.action);
    if (entry.details.notes)
      label.append(node("span", ` — ${entry.details.notes}`));
    item.append(label, node("time", date(entry.created_at, true)));
    history.append(item);
  });
  $("history-list").replaceChildren(history);
  updateEditorHints();
  if (state.generating?.id === article.id)
    showGenerationProgress(state.generating.message);
}

function numberChecks(summary, story) {
  const numbers = (value) =>
    new Set(
      (value.match(/\d+(?:[.,]\d+)*/g) || []).map((number) =>
        number.replaceAll(",", ""),
      ),
    );
  const source = numbers(story);
  return [...numbers(summary)].filter((number) => !source.has(number));
}

function updateEditorHints() {
  $("unsaved-label").hidden = !state.dirty;
  $("summary-count").textContent = `${$("summary").value.length} / 500`;
  $("topic-order").textContent = state.selectedTopics.length
    ? `Priority: ${state.selectedTopics.join(" → ")}`
    : "Select at least one topic.";
  const checks = state.article
    ? numberChecks($("summary").value, state.article.body)
    : [];
  $("number-warning").hidden = !checks.length;
  $("number-warning").textContent =
    `Check these numbers against the source: ${checks.join(", ")}. They do not appear in its text.`;
}

function changed() {
  state.dirty = true;
  updateEditorHints();
}

async function saveReview(status) {
  if (state.saving || !state.article) return;
  if (!$("summary").reportValidity() || !$("review-notes").reportValidity())
    return;
  if (state.selectedTopics.length < 1) {
    notify("Choose at least one topic.", true);
    return;
  }
  state.saving = true;
  const articleId = state.article.id;
  const fields = [
    ...document.querySelectorAll(
      "#review-form textarea, #review-form input, #restore-original",
    ),
  ];
  fields.forEach((field) => {
    field.disabled = true;
  });
  const buttons = [
    "save-review",
    "approve-review",
    "reject-review",
    "reopen-review",
    "generate-button",
  ];
  buttons.forEach((id) => {
    $(id).disabled = true;
  });
  try {
    await api(`/api/articles/${articleId}/review`, "PATCH", {
      version: state.article.version,
      status,
      summary: $("summary").value,
      topics: state.selectedTopics,
      notes: $("review-notes").value,
    });
    state.dirty = false;
    if (state.article?.id === articleId) {
      const article = await api(`/api/articles/${articleId}`);
      state.saving = false;
      if (state.article?.id === articleId) showArticle(article);
    }
    await refresh();
    notify(
      status === "approved"
        ? "Story approved. It is ready to export."
        : status === "rejected"
          ? "Story rejected. Your notes and edits are saved."
          : "Review saved.",
    );
  } catch (error) {
    notify(error.message, true);
  } finally {
    state.saving = false;
    buttons.forEach((id) => {
      $(id).disabled = false;
    });
    document
      .querySelectorAll(
        "#review-form textarea, #review-form input, #restore-original",
      )
      .forEach((field) => {
        field.disabled = ["queued", "generating"].includes(
          state.article?.status,
        );
      });
    if (
      state.article &&
      ["approved", "rejected", "queued", "generating"].includes(
        state.article.status,
      )
    )
      $("generate-button").disabled = true;
  }
}

let aiWorker;
let cancelAI;
function showGenerationProgress(message) {
  if (!state.generating || state.article?.id !== state.generating.id) return;
  $("generation-banner").hidden = false;
  $("generation-banner").classList.remove("error");
  $("generation-banner").textContent = message;
  if (state.generating.mode === "browser") {
    const cancel = node(
      "button",
      "Cancel AI draft",
      "button subtle browser-cancel",
    );
    cancel.addEventListener("click", () => cancelAI?.());
    $("generation-banner").append(cancel);
  }
  $("generate-button").disabled = true;
  $("generate-button").textContent = "Creating your draft…";
}
async function browserSummary(body) {
  aiWorker ||= new Worker("/ai/worker.js", { type: "module" });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () =>
        cancelAI?.(
          "AI took too long on this device. Your article is saved; try Quick source extract.",
        ),
      300000,
    );
    const finish = (callback, value) => {
      clearTimeout(timeout);
      cancelAI = null;
      callback(value);
    };
    cancelAI = (message) => {
      aiWorker?.terminate();
      aiWorker = null;
      finish(
        reject,
        new Error(
          typeof message === "string"
            ? message
            : "AI draft cancelled. Your article is saved.",
        ),
      );
    };
    aiWorker.onmessage = ({ data }) => {
      if (data.type === "progress" && state.generating) {
        state.generating.message = data.message;
        showGenerationProgress(data.message);
      } else if (data.type === "done") finish(resolve, data.summary);
      else if (data.type === "error") finish(reject, new Error(data.message));
    };
    aiWorker.onerror = () =>
      cancelAI?.(
        "Browser AI could not load. Try Quick source extract; your article is saved.",
      );
    aiWorker.postMessage({ body });
  });
}
async function createDraft(article, mode) {
  if (state.generating) {
    notify(
      "Another draft is running in this tab. This article is saved; generate it afterwards.",
    );
    return;
  }
  if (state.dirty && !confirm("Discard unsaved edits and generate again?"))
    return;
  state.dirty = false;
  state.generating = {
    id: article.id,
    mode,
    message: "Creating a draft from your source…",
  };
  if (state.article?.id === article.id) showArticle(article);
  const started = performance.now();
  try {
    const summary =
      mode === "browser" ? await browserSummary(article.body) : undefined;
    await api(`/api/articles/${article.id}/generate`, "POST", {
      version: article.version,
      mode,
      summary,
      seconds: (performance.now() - started) / 1000,
    });
    state.generating = null;
    if (state.article?.id === article.id) await openArticle(article.id);
    await refresh();
    notify(
      mode === "browser"
        ? "AI draft saved. Check the source and choose your tags before approving."
        : "Source extract saved. This draft is not generated by AI; review it and its suggested tags.",
    );
  } catch (error) {
    state.generating = null;
    if (state.article?.id === article.id) {
      showArticle(state.article);
      $("generation-banner").hidden = false;
      $("generation-banner").classList.add("error");
      $("generation-banner").textContent = error.message;
    }
    notify(error.message, true);
  }
}
async function generateArticle() {
  if (!state.article || state.saving) return;
  if (
    state.article.original_summary &&
    !confirm(
      "Create a new draft? It will replace the current summary and review notes only if it succeeds. Previous saved versions stay in the activity history.",
    )
  )
    return;
  await createDraft(state.article, $("generation-mode").value);
}

function openAdd(sample = false) {
  $("add-form").reset();
  $("add-error").hidden = true;
  if (sample) {
    $("article-title").value =
      "Ferry sailings cancelled as gales hit Kauri Bay";
    $("article-body").value =
      "All 14 ferry sailings between Kauri Bay and the city were cancelled on Tuesday after wind gusts reached 95 km/h.\n\nHarbour Link, which runs the service, said the swell made it unsafe for ferries to berth. About 2,300 passengers were affected.\n\nReplacement buses ran every 20 minutes from the wharf car park. The company expects ferries to start again at 6am on Wednesday if the wind drops.\n\nThis is a fictional sample story for demonstration.";
  }
  updateArticleCount();
  $("submit-add").disabled = !state.ready;
  $("add-dialog").showModal();
  $("article-title").focus();
}

function updateArticleCount() {
  $("article-count").textContent =
    `${$("article-body").value.length.toLocaleString()} / 24,000`;
  $("submit-add").textContent = $("generate-now").checked
    ? "Add story & generate "
    : "Save draft ";
}

async function addArticle(event) {
  event.preventDefault();
  if (!state.ready) return;
  $("submit-add").disabled = true;
  $("add-error").hidden = true;
  try {
    const article = await api("/api/articles", "POST", {
      title: $("article-title").value,
      body: $("article-body").value,
      source_url: $("article-url").value,
    });
    const generateNow = $("generate-now").checked;
    const mode = $("add-mode").value;
    $("add-dialog").close();
    await openArticle(article.id);
    await refresh();
    if (generateNow) createDraft(state.article, mode);
  } catch (error) {
    $("add-error").textContent = error.message;
    $("add-error").hidden = false;
  } finally {
    $("submit-add").disabled = false;
  }
}

document
  .querySelectorAll("[data-filter]")
  .forEach((element) =>
    element.addEventListener("click", () => setFilter(element.dataset.filter)),
  );
$("status-filter").addEventListener("change", () =>
  setFilter($("status-filter").value),
);
$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.query = $("search").value;
    refresh().catch((error) => notify(error.message, true));
  }, 250);
});
$("clear-filters").addEventListener("click", () => {
  state.query = "";
  $("search").value = "";
  setFilter("all");
});
$("add-story").addEventListener("click", () => openAdd());
$("empty-add").addEventListener("click", () => openAdd());
$("try-sample").addEventListener("click", () => openAdd(true));
$("close-dialog").addEventListener("click", () => $("add-dialog").close());
$("cancel-add").addEventListener("click", () => $("add-dialog").close());
$("add-form").addEventListener("submit", addArticle);
$("article-body").addEventListener("input", updateArticleCount);
$("generate-now").addEventListener("change", updateArticleCount);
$("article-file").addEventListener("change", async () => {
  const file = $("article-file").files[0];
  if (!file) return;
  try {
    if (!file.name.toLowerCase().endsWith(".txt") || file.size > 100_000)
      throw new Error("Choose a .txt file smaller than 100 KB.");
    const content = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    if (content.length > 24_000)
      throw new Error("This article exceeds the 24,000 character limit.");
    $("article-body").value = content;
    if (!$("article-title").value)
      $("article-title").value = file.name
        .replace(/\.txt$/i, "")
        .replace(/[-_]/g, " ")
        .slice(0, 200);
    updateArticleCount();
  } catch (error) {
    notify(error.message, true);
  }
});
$("back-to-library").addEventListener("click", () => {
  if (leaveReview()) refresh().catch((error) => notify(error.message, true));
});
$("generate-button").addEventListener("click", generateArticle);
$("summary").addEventListener("input", changed);
$("review-notes").addEventListener("input", changed);
$("save-review").addEventListener("click", () =>
  saveReview(
    state.article?.status === "approved"
      ? "approved"
      : state.article?.status === "rejected"
        ? "rejected"
        : "needs_review",
  ),
);
$("reject-review").addEventListener("click", () => saveReview("rejected"));
$("review-form").addEventListener("submit", (event) => {
  event.preventDefault();
  saveReview("approved");
});
$("reopen-review").addEventListener("click", () => saveReview("needs_review"));
$("restore-original").addEventListener("click", () => {
  if (!state.article) return;
  $("summary").value = state.article.original_summary;
  state.selectedTopics = [...state.article.original_topics];
  document.querySelectorAll("#topic-options input").forEach((input) => {
    input.checked = state.selectedTopics.includes(input.value);
  });
  changed();
});
window.addEventListener("beforeunload", (event) => {
  if (state.dirty || state.generating) {
    event.preventDefault();
    event.returnValue = "";
  }
});

async function start() {
  try {
    const info = await api("/api/bootstrap");
    state.token = info.token;
    state.topics = info.topics;
    state.ready = true;
    $("provider-label").firstChild.textContent = "Free cloud workspace";
    $("model-label").textContent = "Source extract / browser AI";
    $("generation-disclosure").textContent =
      "Quick extract is instant. Browser AI downloads a free model and runs here; keep this tab open.";
    $("today").textContent = new Date()
      .toLocaleDateString(undefined, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
      .toUpperCase();
    await refresh();
  } catch (error) {
    $("library-error").textContent =
      `Could not load the workspace. ${error.message} Refresh this page to reconnect.`;
    $("library-error").hidden = false;
    notify(error.message, true);
  }
}

setInterval(async () => {
  if (
    !state.ready ||
    document.hidden ||
    state.loading ||
    state.saving ||
    state.generating
  )
    return;
  state.loading = true;
  try {
    await refresh();
    if (state.article && !state.dirty) {
      const id = state.article.id;
      const sequence = state.detailSequence;
      const current = await api(`/api/articles/${id}`);
      if (
        sequence === state.detailSequence &&
        state.article?.id === id &&
        !state.dirty &&
        !state.saving &&
        (current.version !== state.article.version ||
          current.status !== state.article.status)
      )
        showArticle(current);
    }
  } catch (error) {
    $("library-error").textContent =
      "Connection lost. Your saved work remains in your private cloud workspace. Reconnecting automatically…";
    $("library-error").hidden = false;
  } finally {
    state.loading = false;
  }
}, 2500);

start();
