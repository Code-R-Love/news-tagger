import {
  TOPICS,
  suggestTopics,
  sourceExtract,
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
const timestamp = () => new Date().toISOString();
class Problem extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const json = (value, status = 200, extra = {}) =>
  Response.json(value, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
  });
const clean = (value, label, min = 0, max = 2000) => {
  if (
    typeof value !== "string" ||
    value.trim().length < min ||
    value.trim().length > max
  )
    throw new Problem(
      `${label} must contain ${min}–${max.toLocaleString()} characters.`,
    );
  return value.trim();
};
function topicsValid(topics) {
  if (
    !Array.isArray(topics) ||
    topics.length < 1 ||
    topics.length > 3 ||
    topics.some((t) => !TOPICS.includes(t)) ||
    new Set(topics).size !== topics.length
  )
    throw new Problem("Choose one to three different topic tags.");
  return topics;
}
function decode(row) {
  if (!row) throw new Problem("Article not found.", 404);
  const result = { ...row };
  for (const key of ["topics", "original_topics", "checks", "usage"])
    result[key] = JSON.parse(result[key]);
  return result;
}
async function read(db, id) {
  return decode(
    await db.prepare("SELECT * FROM articles WHERE id=?").bind(id).first(),
  );
}
function history(db, id, action, details, conditional = false) {
  return db
    .prepare(
      `INSERT INTO history(article_id,action,details,created_at) SELECT ?,?,?,?${conditional ? " WHERE changes()>0" : ""}`,
    )
    .bind(id, action, JSON.stringify(details), timestamp());
}
function checkVersion(data, current) {
  if (!Number.isInteger(data.version) || data.version !== current.version)
    throw new Problem(
      "This story changed in another window. Reload it before saving.",
      409,
    );
}
async function body(request) {
  if (Number(request.headers.get("Content-Length")) > 256000)
    throw new Problem("The request is too large.", 413);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 256000)
    throw new Problem("The request is too large.", 413);
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Problem("Send a JSON object.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Problem("Send a JSON object.");
  return value;
}

export async function handle(request, db) {
  try {
    if (!db) throw new Problem("The workspace database is unavailable.", 503);
    const url = new URL(request.url);
    const method = request.method;
    if (!["GET", "POST", "PATCH"].includes(method))
      throw new Problem("Method not allowed.", 405);
    if (method !== "GET") {
      const origin = request.headers.get("Origin");
      if (
        (origin && origin !== url.origin) ||
        request.headers.get("X-Desk-Token") !== "same-origin" ||
        !request.headers.get("Content-Type")?.startsWith("application/json")
      )
        throw new Problem(
          "Refresh the page and make changes from this workspace.",
          403,
        );
    }
    const path = url.pathname;
    if (path === "/api/bootstrap" && method === "GET")
      return json({
        token: "same-origin",
        topics: TOPICS,
        max_story: 24000,
        provider: "cloud-free",
        model: "Quick source extract / optional browser AI",
      });
    if (path === "/api/articles" && method === "GET") {
      const status = url.searchParams.get("status") || "all";
      const query = (url.searchParams.get("q") || "").trim().slice(0, 200);
      if (!["all", "processing", ...STATES].includes(status))
        throw new Problem("Unknown status filter.");
      const where = [],
        values = [];
      if (status === "processing")
        where.push("status IN ('queued','generating')");
      else if (status !== "all") {
        where.push("status=?");
        values.push(status);
      }
      if (query) {
        where.push(
          "(instr(lower(title),lower(?))>0 OR instr(lower(body),lower(?))>0)",
        );
        values.push(query, query);
      }
      const rows = await db
        .prepare(
          "SELECT * FROM articles" +
            (where.length ? ` WHERE ${where.join(" AND ")}` : "") +
            " ORDER BY created_at DESC LIMIT 500",
        )
        .bind(...values)
        .all();
      const grouped = await db
        .prepare(
          "SELECT status,count(*) AS total FROM articles GROUP BY status",
        )
        .all();
      const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
      for (const row of grouped.results) counts[row.status] = row.total;
      return json({
        articles: rows.results
          .map(decode)
          .map(
            ({
              body,
              original_summary,
              original_topics,
              notes,
              checks,
              usage,
              ...row
            }) => row,
          ),
        counts,
        total: Object.values(counts).reduce((a, b) => a + b, 0),
        limit: 500,
      });
    }
    if (path === "/api/articles" && method === "POST") {
      const data = await body(request);
      const title = clean(data.title, "Headline", 3, 200),
        article = clean(data.body, "Article", 40, 24000),
        source = clean(data.source_url || "", "Source URL");
      if (source) {
        let parsed;
        try {
          parsed = new URL(source);
        } catch {
          throw new Problem("Use a valid http or https source URL.");
        }
        if (
          !["http:", "https:"].includes(parsed.protocol) ||
          parsed.username ||
          parsed.password
        )
          throw new Problem(
            "Use an http or https source URL without credentials.",
          );
      }
      const id = crypto.randomUUID(),
        created = timestamp();
      await db.batch([
        db
          .prepare(
            "INSERT INTO articles(id,title,body,source_url,created_at,updated_at) VALUES(?,?,?,?,?,?)",
          )
          .bind(id, title, article, source, created, created),
        history(db, id, "added", {}),
      ]);
      return json(await read(db, id), 201);
    }
    const match = path.match(
      /^\/api\/articles\/([a-zA-Z0-9-]+)(?:\/(generate|review))?$/,
    );
    if (match) {
      const [, id, action] = match;
      const current = await read(db, id);
      if (!action && method === "GET") {
        const audit = await db
          .prepare(
            "SELECT action,details,created_at FROM history WHERE article_id=? ORDER BY id DESC LIMIT 100",
          )
          .bind(id)
          .all();
        return json({
          ...current,
          history: audit.results.map((row) => ({
            ...row,
            details: JSON.parse(row.details),
          })),
        });
      }
      const data = await body(request);
      checkVersion(data, current);
      if (action === "generate" && method === "POST") {
        if (["approved", "rejected"].includes(current.status))
          throw new Problem("Reopen this review before generating again.", 409);
        const browserAI = data.mode === "browser";
        if (data.mode && !["browser", "extractive"].includes(data.mode))
          throw new Problem("Choose a supported drafting mode.");
        const summary = clean(
          browserAI ? data.summary : sourceExtract(current.body),
          "Summary",
          20,
          500,
        );
        // A deterministic keyword suggestion, rather than an unverified AI classification claim.
        const topics = suggestTopics(current.body, current.title);
        const model = browserAI
          ? "Xenova/distilbart-cnn-6-6 (browser)"
          : "Source extract (not generative AI)";
        const usage = {
          seconds: Number(
            Math.max(0, Math.min(Number(data.seconds) || 0, 3600)).toFixed(2),
          ),
          cost_usd: 0,
          input_characters: browserAI
            ? Math.min(current.body.length, 3500)
            : current.body.length,
          tag_method: "keyword suggestions",
        };
        const result = await db.batch([
          db
            .prepare(
              "UPDATE articles SET status='needs_review',summary=?,topics=?,original_summary=?,original_topics=?,notes='',checks=?,model=?,prompt_version=?,usage=?,error='',version=version+1,updated_at=? WHERE id=? AND version=?",
            )
            .bind(
              summary,
              JSON.stringify(topics),
              summary,
              JSON.stringify(topics),
              JSON.stringify(numberChecks(summary, current.body)),
              model,
              browserAI ? "browser-v1" : "extract-v1",
              JSON.stringify(usage),
              timestamp(),
              id,
              current.version,
            ),
          history(db, id, "generated", { summary, topics, model, usage }, true),
        ]);
        if (!result[0].meta.changes)
          throw new Problem(
            "This story changed. Reload before generating again.",
            409,
          );
        return json(await read(db, id));
      }
      if (action === "review" && method === "PATCH") {
        if (!current.original_summary)
          throw new Problem("Generate a draft before reviewing.", 409);
        if (!["needs_review", "approved", "rejected"].includes(data.status))
          throw new Problem("Choose a valid review decision.");
        const summary = clean(data.summary, "Summary", 20, 500),
          topics = topicsValid(data.topics),
          notes = clean(data.notes || "", "Notes");
        const result = await db.batch([
          db
            .prepare(
              "UPDATE articles SET status=?,summary=?,topics=?,notes=?,checks=?,version=version+1,updated_at=? WHERE id=? AND version=?",
            )
            .bind(
              data.status,
              summary,
              JSON.stringify(topics),
              notes,
              JSON.stringify(numberChecks(summary, current.body)),
              timestamp(),
              id,
              current.version,
            ),
          history(db, id, data.status, { summary, topics, notes }, true),
        ]);
        if (!result[0].meta.changes)
          throw new Problem("This review changed. Reload before saving.", 409);
        return json(await read(db, id));
      }
      throw new Problem("Method not allowed.", 405);
    }
    if (path === "/api/export" && method === "GET") {
      const format = url.searchParams.get("format") || "json";
      if (!["json", "csv"].includes(format))
        throw new Problem("Choose JSON or CSV.");
      const rows = await db
        .prepare(
          "SELECT * FROM articles WHERE status='approved' ORDER BY created_at DESC",
        )
        .all();
      const records = rows.results.map(decode);
      let content = JSON.stringify(records, null, 2),
        mime = "application/json";
      if (format === "csv") {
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
          let text = Array.isArray(value) ? value.join(", ") : String(value);
          if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
          return `"${text.replaceAll('"', '""')}"`;
        };
        content =
          "\ufeff" +
          [
            fields.map(cell).join(","),
            ...records.map((row) => fields.map((f) => cell(row[f])).join(",")),
          ].join("\r\n");
        mime = "text/csv; charset=utf-8";
      }
      return new Response(content, {
        headers: {
          "Content-Type": mime,
          "Content-Disposition": `attachment; filename="approved-news.${format}"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    throw new Problem("Not found.", 404);
  } catch (error) {
    if (error instanceof Problem)
      return json({ error: error.message }, error.status);
    console.error("Newsroom request failed", error?.name);
    return json(
      {
        error:
          "The workspace could not complete this request. Please try again.",
      },
      500,
    );
  }
}
