import {
  TOPICS,
  sourceExtract,
  suggestTopics,
  numberChecks,
} from "./drafts.mjs";

const STATES = [
  "draft",
  "queued",
  "generating",
  "needs_review",
  "approved",
  "rejected",
  "failed",
];
const now = () => new Date().toISOString();
class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
function text(value, label, min = 0, max = 2000) {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max
  )
    throw new Problem(
      `${label} must contain ${min}–${max.toLocaleString()} characters.`,
    );
  return value.trim();
}
function topics(value, empty = false) {
  if (
    !Array.isArray(value) ||
    value.length > 3 ||
    (!empty && !value.length) ||
    value.some((t) => !TOPICS.includes(t)) ||
    new Set(value).size !== value.length
  )
    throw new Problem("Choose one to three different topic tags.");
  return [...value];
}
function sourceURL(value = "") {
  const result = text(value, "Source URL");
  if (result) {
    let parsed;
    try {
      parsed = new URL(result);
    } catch {
      throw new Problem("Use a valid http or https source URL.");
    }
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    )
      throw new Problem("Use an http or https source URL without credentials.");
  }
  return result;
}
function event(article, action, details = {}) {
  article.history = [
    { action, details: structuredClone(details), created_at: now() },
    ...(article.history || []),
  ].slice(0, 500);
}
function mustExist(article) {
  if (!article) throw new Problem("Article not found.", 404);
  return article;
}
function checkVersion(article, version) {
  mustExist(article);
  if (!Number.isInteger(version) || article.version !== version)
    throw new Problem(
      "This story changed in another window. Reload it before saving.",
      409,
    );
}
function storageError(error) {
  return error instanceof Problem
    ? error
    : new Problem(
        error?.name === "QuotaExceededError"
          ? "Browser storage is full. Download a backup and free some browser storage."
          : "Browser storage is unavailable. Allow site storage, or use a normal browser window instead of private browsing.",
        503,
      );
}

export function createDeskStore(
  indexedDB,
  databaseName = "newsroom-news-tagger-v1",
) {
  let opening;
  function open() {
    opening ||= new Promise((resolve, reject) => {
      if (!indexedDB) return reject(storageError());
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("articles", { keyPath: "id" });
      request.onerror = () => reject(storageError(request.error));
      request.onblocked = () =>
        reject(
          new Problem(
            "Close other Newsroom tabs and reload to update storage.",
            503,
          ),
        );
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
    });
    return opening;
  }
  async function all() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("articles", "readonly");
      const request = transaction.objectStore("articles").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(storageError(request.error));
    });
  }
  async function get(id) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const request = db
        .transaction("articles", "readonly")
        .objectStore("articles")
        .get(id);
      request.onsuccess = () => {
        try {
          resolve(mustExist(request.result));
        } catch (error) {
          reject(error);
        }
      };
      request.onerror = () => reject(storageError(request.error));
    });
  }
  async function write(id, change) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("articles", "readwrite"),
        store = transaction.objectStore("articles"),
        request = store.get(id);
      let result, failure;
      request.onsuccess = () => {
        try {
          result = change(request.result);
          store.put(result);
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve(structuredClone(result));
      transaction.onabort = () =>
        reject(storageError(failure || transaction.error));
      transaction.onerror = () => {
        failure ||= transaction.error;
      };
    });
  }
  async function exportApproved(format = "json") {
    if (!["json", "csv"].includes(format))
      throw new Problem("Choose JSON or CSV.");
    const records = (await all())
      .filter((a) => a.status === "approved")
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (format === "json")
      return {
        content: JSON.stringify(records, null, 2),
        mime: "application/json",
        filename: "approved-news.json",
      };
    const fields = [
      "title",
      "source_url",
      "summary",
      "topics",
      "status",
      "notes",
      "model",
      "updated_at",
    ];
    const cell = (value) => {
      let s = Array.isArray(value) ? value.join(", ") : String(value);
      if (/^\s*[=+\-@]|^[\t\r\n]/.test(s)) s = "'" + s;
      return '"' + s.replaceAll('"', '""') + '"';
    };
    return {
      content:
        "\ufeff" +
        [
          fields.map(cell).join(","),
          ...records.map((r) => fields.map((f) => cell(r[f])).join(",")),
        ].join("\r\n"),
      mime: "text/csv;charset=utf-8",
      filename: "approved-news.csv",
    };
  }
  async function exportBackup() {
    return {
      format: "newsroom-backup",
      schema_version: 1,
      exported_at: now(),
      articles: await all(),
    };
  }
  function normaliseBackupArticle(raw) {
    if (!raw || typeof raw !== "object")
      throw new Problem("This backup contains an invalid article.");
    const id = text(raw.id, "Article ID", 1, 100);
    if (!/^[a-zA-Z0-9-]+$/.test(id) || !STATES.includes(raw.status))
      throw new Problem(
        "This backup contains an invalid article ID or status.",
      );
    const article = {
      id,
      title: text(raw.title, "Headline", 3, 200),
      body: text(raw.body, "Article", 40, 24000),
      source_url: sourceURL(raw.source_url),
      status: raw.status,
      summary: text(raw.summary, "Summary", 0, 500),
      topics: topics(raw.topics, true),
      original_summary: text(raw.original_summary, "Original summary", 0, 500),
      original_topics: topics(raw.original_topics, true),
      notes: text(raw.notes, "Notes"),
      checks: [],
      model: text(raw.model, "Model", 0, 150),
      prompt_version: text(raw.prompt_version, "Prompt", 0, 100),
      usage: {},
      error: "",
      version: Math.max(1, Number.isInteger(raw.version) ? raw.version : 1),
      created_at: raw.created_at,
      updated_at: raw.updated_at,
      history: [],
    };
    if (
      !Number.isFinite(Date.parse(article.created_at)) ||
      !Number.isFinite(Date.parse(article.updated_at))
    )
      throw new Problem("This backup contains invalid timestamps.");
    if (
      ["approved", "rejected", "needs_review"].includes(article.status) &&
      (article.summary.length < 20 ||
        article.original_summary.length < 20 ||
        (["approved", "rejected"].includes(article.status) &&
          !article.topics.length))
    )
      throw new Problem("This backup contains an incomplete review.");
    if (["queued", "generating"].includes(article.status)) {
      article.status = "draft";
      article.error = "Generation was interrupted. Create a new draft.";
    }
    article.checks = numberChecks(article.summary, article.body);
    if (raw.usage && typeof raw.usage === "object")
      article.usage = {
        seconds: Number.isFinite(raw.usage.seconds) ? raw.usage.seconds : 0,
        cost_usd: 0,
        tag_method: "keyword suggestions",
      };
    if (!Array.isArray(raw.history) || raw.history.length > 500)
      throw new Problem("This backup contains invalid review history.");
    article.history = raw.history.map((entry) => {
      if (
        !entry ||
        typeof entry.action !== "string" ||
        !Number.isFinite(Date.parse(entry.created_at))
      )
        throw new Problem("This backup contains invalid review history.");
      const details = {};
      for (const key of ["summary", "notes", "model"])
        if (entry.details?.[key] !== undefined)
          details[key] = text(
            entry.details[key],
            key,
            0,
            key === "summary" ? 500 : 2000,
          );
      if (entry.details?.topics)
        details.topics = topics(entry.details.topics, true);
      return {
        action: text(entry.action, "Activity", 1, 50),
        details,
        created_at: entry.created_at,
      };
    });
    return article;
  }
  async function restoreBackup(backup) {
    if (
      backup?.format !== "newsroom-backup" ||
      backup.schema_version !== 1 ||
      !Array.isArray(backup.articles) ||
      backup.articles.length > 2000
    )
      throw new Problem("Choose a Newsroom backup with up to 2,000 articles.");
    const records = backup.articles.map(normaliseBackupArticle);
    if (new Set(records.map((a) => a.id)).size !== records.length)
      throw new Problem("This backup contains repeated article IDs.");
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("articles", "readwrite"),
        store = transaction.objectStore("articles");
      let imported = 0,
        skipped = 0;
      for (const article of records) {
        const request = store.get(article.id);
        request.onsuccess = () => {
          if (request.result) skipped++;
          else {
            store.add(article);
            imported++;
          }
        };
      }
      transaction.oncomplete = () => resolve({ imported, skipped });
      transaction.onabort = () => reject(storageError(transaction.error));
    });
  }

  async function request(path, method = "GET", data) {
    const url = new URL(path, "https://newsroom.invalid"),
      route = url.pathname;
    if (route === "/api/bootstrap" && method === "GET")
      return {
        token: "browser-storage",
        topics: TOPICS,
        max_story: 24000,
        provider: "github-pages",
        model: "Source extract / browser AI",
      };
    if (route === "/api/articles" && method === "GET") {
      const status = url.searchParams.get("status") || "all",
        query = (url.searchParams.get("q") || "").toLowerCase().slice(0, 200);
      if (!["all", "processing", ...STATES].includes(status))
        throw new Problem("Unknown status filter.");
      const records = await all(),
        counts = Object.fromEntries(STATES.map((s) => [s, 0]));
      records.forEach((r) => counts[r.status]++);
      return {
        articles: records
          .filter(
            (r) =>
              (status === "all" ||
                r.status === status ||
                (status === "processing" &&
                  ["queued", "generating"].includes(r.status))) &&
              (!query ||
                r.title.toLowerCase().includes(query) ||
                r.body.toLowerCase().includes(query)),
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 500),
        counts,
        total: records.length,
        limit: 500,
      };
    }
    if (route === "/api/articles" && method === "POST") {
      if (!data || typeof data !== "object")
        throw new Problem("Enter a news article.");
      const article = {
        id: crypto.randomUUID(),
        title: text(data.title, "Headline", 3, 200),
        body: text(data.body, "Article", 40, 24000),
        source_url: sourceURL(data.source_url),
        status: "draft",
        summary: "",
        topics: [],
        original_summary: "",
        original_topics: [],
        notes: "",
        checks: [],
        model: "",
        prompt_version: "",
        usage: {},
        error: "",
        version: 1,
        created_at: now(),
        updated_at: now(),
        history: [],
      };
      event(article, "added");
      return write(article.id, () => article);
    }
    const match = route.match(
      /^\/api\/articles\/([a-zA-Z0-9-]+)(?:\/(generate|review))?$/,
    );
    if (match) {
      const [, id, action] = match;
      if (!action && method === "GET") return get(id);
      if (!data || typeof data !== "object")
        throw new Problem("Enter a valid review.");
      if (action === "generate" && method === "POST")
        return write(id, (article) => {
          checkVersion(article, data.version);
          if (["approved", "rejected"].includes(article.status))
            throw new Problem(
              "Reopen this review before generating again.",
              409,
            );
          if (data.mode && !["browser", "extractive"].includes(data.mode))
            throw new Problem("Choose a supported drafting mode.");
          const browser = data.mode === "browser";
          const summary = text(
              browser ? data.summary : sourceExtract(article.body),
              "Summary",
              20,
              500,
            ),
            tags = suggestTopics(article.body, article.title);
          Object.assign(article, {
            summary,
            topics: tags,
            original_summary: summary,
            original_topics: [...tags],
            notes: "",
            checks: numberChecks(summary, article.body),
            status: "needs_review",
            model: browser
              ? "Xenova/distilbart-cnn-6-6 (browser)"
              : "Source extract (not generative AI)",
            prompt_version: browser ? "browser-v1" : "extract-v1",
            usage: {
              seconds: Number(
                Math.max(0, Math.min(Number(data.seconds) || 0, 3600)).toFixed(
                  2,
                ),
              ),
              cost_usd: 0,
              input_characters: browser
                ? Math.min(article.body.length, 3500)
                : article.body.length,
              tag_method: "keyword suggestions",
            },
            error: "",
            version: article.version + 1,
            updated_at: now(),
          });
          event(article, "generated", {
            summary,
            topics: tags,
            model: article.model,
          });
          return article;
        });
      if (action === "review" && method === "PATCH")
        return write(id, (article) => {
          checkVersion(article, data.version);
          if (!article.original_summary)
            throw new Problem("Create a draft before reviewing.", 409);
          if (!["needs_review", "approved", "rejected"].includes(data.status))
            throw new Problem("Choose a valid review decision.");
          const summary = text(data.summary, "Summary", 20, 500),
            tags = topics(data.topics),
            notes = text(data.notes || "", "Notes");
          Object.assign(article, {
            summary,
            topics: tags,
            notes,
            status: data.status,
            checks: numberChecks(summary, article.body),
            version: article.version + 1,
            updated_at: now(),
          });
          event(article, data.status, { summary, topics: tags, notes });
          return article;
        });
    }
    if (route === "/api/export" && method === "GET")
      return exportApproved(url.searchParams.get("format") || "json");
    throw new Problem("Not found.", 404);
  }
  return {
    request,
    exportApproved,
    exportBackup,
    restoreBackup,
    async close() {
      const db = await open();
      db.close();
      opening = null;
    },
  };
}
