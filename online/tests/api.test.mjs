import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { handle } from "../lib/newsroom-api.mjs";
import { sourceExtract, suggestTopics, numberChecks } from "../lib/drafts.mjs";

function database() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(new URL("../drizzle/", import.meta.url))
    .filter((file) => file.endsWith(".sql"))
    .sort())
    sqlite.exec(
      readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8"),
    );
  const prepare = (query, values = []) => ({
    bind(...params) {
      return prepare(query, params);
    },
    async first() {
      return sqlite.prepare(query).get(...values) ?? null;
    },
    async all() {
      return { results: sqlite.prepare(query).all(...values) };
    },
    async run() {
      return {
        meta: { changes: Number(sqlite.prepare(query).run(...values).changes) },
      };
    },
  });
  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const stmt of statements) results.push(await stmt.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      sqlite.close();
    },
  };
}

const story = {
  title: "Ferry sailings cancelled by strong winds",
  body: "All 14 ferry sailings between Kauri Bay and the city were cancelled after wind gusts reached 95 km/h. About 2,300 passengers were affected. Replacement buses were arranged.",
  source_url: "https://example.com/news",
};
const request = (db, path, method = "GET", data, headers = {}) =>
  handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        "X-Desk-Token": "same-origin",
        "Content-Type": "application/json",
        ...headers,
      },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    }),
    db,
  );
async function add(db, overrides = {}) {
  const response = await request(db, "/api/articles", "POST", {
    ...story,
    ...overrides,
  });
  assert.equal(response.status, 201);
  return response.json();
}
async function generate(db, article, overrides = {}) {
  const response = await request(
    db,
    `/api/articles/${article.id}/generate`,
    "POST",
    { version: article.version, mode: "extractive", ...overrides },
  );
  assert.equal(response.status, 200);
  return response.json();
}
async function review(db, article, overrides = {}) {
  return request(db, `/api/articles/${article.id}/review`, "PATCH", {
    version: article.version,
    summary: article.summary,
    topics: ["transport", "weather"],
    notes: "Source checked.",
    status: "approved",
    ...overrides,
  });
}

test("add, extract, edit, approve, history and approved export", async () => {
  const db = database();
  try {
    const draft = await add(db);
    assert.equal(draft.status, "draft");
    const generated = await generate(db, draft);
    assert.equal(generated.status, "needs_review");
    assert.match(generated.model, /not generative AI/);
    assert.ok(generated.topics.includes("transport"));
    assert.ok(generated.topics.includes("weather"));
    const approved = await review(db, generated, {
      summary:
        "All 14 ferry sailings were cancelled by strong winds, affecting 2,300 passengers.",
    });
    assert.equal(approved.status, 200);
    const detail = await (
      await request(db, `/api/articles/${draft.id}`)
    ).json();
    assert.equal(detail.status, "approved");
    assert.equal(detail.notes, "Source checked.");
    assert.equal(detail.original_summary, generated.summary);
    assert.deepEqual(
      detail.history.map((e) => e.action),
      ["approved", "generated", "added"],
    );
    const exported = await (await request(db, "/api/export")).json();
    assert.equal(exported.length, 1);
    assert.equal(exported[0].id, draft.id);
    const listing = await (
      await request(db, "/api/articles?status=approved&q=ferry")
    ).json();
    assert.equal(listing.articles.length, 1);
    assert.equal(listing.counts.approved, 1);
  } finally {
    db.close();
  }
});

test("browser AI drafts are saved with accurate provenance and bounded input metadata", async () => {
  const db = database();
  try {
    const draft = await add(db, { body: story.body.repeat(30) });
    const result = await generate(db, draft, {
      mode: "browser",
      summary:
        "Strong winds cancelled all ferry services, affecting about 2,300 passengers.",
      seconds: 12.5,
    });
    assert.equal(result.model, "Xenova/distilbart-cnn-6-6 (browser)");
    assert.equal(result.usage.input_characters, 3500);
    assert.equal(result.usage.tag_method, "keyword suggestions");
    assert.equal(result.usage.cost_usd, 0);
  } finally {
    db.close();
  }
});

test("stale reviews cannot overwrite a newer decision or create an audit event", async () => {
  const db = database();
  try {
    const generated = await generate(db, await add(db));
    assert.equal((await review(db, generated)).status, 200);
    assert.equal(
      (await review(db, generated, { status: "rejected" })).status,
      409,
    );
    const detail = await (
      await request(db, `/api/articles/${generated.id}`)
    ).json();
    assert.equal(detail.status, "approved");
    assert.equal(detail.history.length, 3);
  } finally {
    db.close();
  }
});

test("approved or rejected articles must be reopened before regeneration", async () => {
  const db = database();
  try {
    const generated = await generate(db, await add(db));
    const rejected = await (
      await review(db, generated, { status: "rejected" })
    ).json();
    assert.equal(
      (
        await request(db, `/api/articles/${rejected.id}/generate`, "POST", {
          version: rejected.version,
        })
      ).status,
      409,
    );
    const reopened = await (
      await review(db, rejected, { status: "needs_review" })
    ).json();
    assert.equal(reopened.status, "needs_review");
    assert.deepEqual(await (await request(db, "/api/export")).json(), []);
  } finally {
    db.close();
  }
});

test("invalid articles and hostile source URLs create no records", async () => {
  const db = database();
  try {
    for (const override of [
      { body: " " },
      { title: "x" },
      { body: "x".repeat(24001) },
      { source_url: "javascript:alert(1)" },
      { source_url: "https://user:secret@example.com" },
    ])
      assert.equal(
        (await request(db, "/api/articles", "POST", { ...story, ...override }))
          .status,
        400,
      );
    assert.equal((await (await request(db, "/api/articles")).json()).total, 0);
  } finally {
    db.close();
  }
});

test("review validation and numeric warnings", async () => {
  const db = database();
  try {
    const generated = await generate(db, await add(db));
    for (const override of [
      { topics: [] },
      { topics: ["weather", "weather"] },
      { topics: ["unknown"] },
      { summary: "short" },
      { notes: "x".repeat(2001) },
      { status: "published" },
    ])
      assert.equal((await review(db, generated, override)).status, 400);
    const approved = await (
      await review(db, generated, {
        summary: "The cancelled ferry services affected 9,999 passengers.",
      })
    ).json();
    assert.deepEqual(approved.checks, ["9999"]);
  } finally {
    db.close();
  }
});

test("same-origin JSON write protection and bounded requests", async () => {
  const db = database();
  try {
    assert.equal(
      (
        await request(db, "/api/articles", "POST", story, {
          Origin: "https://other.example",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await request(db, "/api/articles", "POST", story, {
          "X-Desk-Token": "",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await request(db, "/api/articles", "POST", story, {
          "Content-Type": "text/plain",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await request(db, "/api/articles", "POST", {
          ...story,
          body: "x".repeat(260000),
        })
      ).status,
      413,
    );
    assert.equal((await request(db, "/api/articles", "POST", [])).status, 400);
  } finally {
    db.close();
  }
});

test("CSV export neutralises formulas and excludes unapproved drafts", async () => {
  const db = database();
  try {
    const generated = await generate(db, await add(db));
    await review(db, generated, { notes: '=HYPERLINK("https://example.com")' });
    await add(db, { title: "Unapproved draft" });
    const response = await request(db, "/api/export?format=csv");
    const csv = await response.text();
    assert.match(csv, /'=HYPERLINK/);
    assert.ok(!csv.includes("Unapproved draft"));
    assert.match(response.headers.get("Content-Disposition"), /attachment/);
  } finally {
    db.close();
  }
});

test("unknown routes and filters are rejected; no database yields a friendly error", async () => {
  const db = database();
  try {
    assert.equal((await request(db, "/api/articles/missing")).status, 404);
    assert.equal(
      (await request(db, "/api/articles?status=invalid")).status,
      400,
    );
    assert.equal((await request(db, "/api/export?format=html")).status, 400);
    assert.equal((await request(undefined, "/api/bootstrap")).status, 503);
  } finally {
    db.close();
  }
});

test("drafting helpers retain source wording and do not pretend numbers prove facts", () => {
  assert.match(
    sourceExtract(
      "Headline without punctuation\n\nThe council voted to keep three libraries open. More than 1,100 people made submissions.",
    ),
    /^The council/,
  );
  assert.ok(
    sourceExtract("Hi. No. This is enough text for a complete short article.")
      .length >= 20,
  );
  assert.ok(
    suggestTopics("The council voted to keep its libraries open.").includes(
      "politics",
    ),
  );
  assert.deepEqual(
    numberChecks("Revenue fell by 10%.", "Revenue rose by 10%."),
    [],
  );
});
