import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { readFileSync } from "node:fs";
import { createDeskStore } from "../static/store.mjs";

const article = {
  title: "Ferry sailings cancelled by strong winds",
  body: "All 14 ferry sailings between Kauri Bay and the city were cancelled after wind gusts reached 95 km/h. About 2,300 passengers were affected. Replacement buses were arranged.",
  source_url: "https://example.com/news",
};
const fresh = () => createDeskStore(new IDBFactory());
const add = (store, overrides = {}) =>
  store.request("/api/articles", "POST", { ...article, ...overrides });
const draft = (store, a, overrides = {}) =>
  store.request(`/api/articles/${a.id}/generate`, "POST", {
    version: a.version,
    mode: "extractive",
    ...overrides,
  });
const review = (store, a, overrides = {}) =>
  store.request(`/api/articles/${a.id}/review`, "PATCH", {
    version: a.version,
    summary: a.summary,
    topics: ["transport", "weather"],
    notes: "Checked against the source.",
    status: "approved",
    ...overrides,
  });

test("add, draft, edit, approve, history and approved export work without HTTP", async () => {
  const store = fresh();
  const a = await draft(store, await add(store));
  assert.equal(a.status, "needs_review");
  assert.match(a.model, /not generative AI/);
  const approved = await review(store, a, {
    summary:
      "All ferry sailings were cancelled by strong winds, affecting 2,300 people.",
  });
  assert.equal(approved.status, "approved");
  assert.equal(approved.original_summary, a.summary);
  assert.deepEqual(
    approved.history.map((h) => h.action),
    ["approved", "generated", "added"],
  );
  const exported = JSON.parse((await store.exportApproved()).content);
  assert.equal(exported.length, 1);
  assert.equal(exported[0].summary, approved.summary);
});
test("records persist across closing and reopening browser storage", async () => {
  const factory = new IDBFactory(),
    one = createDeskStore(factory, "persistent-test");
  const a = await add(one);
  await one.close();
  const two = createDeskStore(factory, "persistent-test");
  assert.equal((await two.request(`/api/articles/${a.id}`)).title, a.title);
  await two.close();
});
test("stale reviews cannot overwrite newer edits", async () => {
  const store = fresh(),
    a = await draft(store, await add(store));
  await review(store, a);
  await assert.rejects(() => review(store, a, { status: "rejected" }), {
    status: 409,
  });
  assert.equal(
    (await store.request(`/api/articles/${a.id}`)).status,
    "approved",
  );
});
test("concurrent windows serialize changes and reject one stale writer", async () => {
  const factory = new IDBFactory(),
    first = createDeskStore(factory, "shared"),
    second = createDeskStore(factory, "shared");
  const a = await draft(first, await add(first));
  const results = await Promise.allSettled([
    review(first, a),
    review(second, a, { status: "rejected" }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
});
test("reject and reopen preserve saved reviews", async () => {
  const store = fresh(),
    a = await draft(store, await add(store));
  const rejected = await review(store, a, { status: "rejected" });
  assert.deepEqual(JSON.parse((await store.exportApproved()).content), []);
  await assert.rejects(() => draft(store, rejected), { status: 409 });
  const reopened = await review(store, rejected, { status: "needs_review" });
  assert.equal(reopened.notes, rejected.notes);
  assert.equal(reopened.status, "needs_review");
});
test("invalid input cannot create stories or change reviews", async () => {
  const store = fresh();
  for (const overrides of [
    { body: " " },
    { title: "x" },
    { body: "x".repeat(24001) },
    { source_url: "javascript:alert(1)" },
    { source_url: "https://user:secret@example.com" },
  ])
    await assert.rejects(() => add(store, overrides));
  assert.equal((await store.request("/api/articles")).total, 0);
  const a = await draft(store, await add(store));
  for (const overrides of [
    { topics: [] },
    { topics: ["weather", "weather"] },
    { topics: ["gossip"] },
    { summary: "short" },
    { notes: "x".repeat(2001) },
    { status: "published" },
  ])
    await assert.rejects(() => review(store, a, overrides));
  assert.equal(
    (await store.request(`/api/articles/${a.id}`)).version,
    a.version,
  );
});
test("browser AI provenance and numeric checks are retained", async () => {
  const store = fresh(),
    a = await draft(
      store,
      await add(store, { body: article.body.repeat(30) }),
      {
        mode: "browser",
        summary: "Ferry services were cancelled, affecting 9,999 passengers.",
        seconds: 20.12345,
      },
    );
  assert.match(a.model, /\(browser\)/);
  assert.equal(a.usage.input_characters, 3500);
  assert.equal(a.usage.seconds, 20.12);
  assert.deepEqual(a.checks, ["9999"]);
});
test("search and status filters work on local records", async () => {
  const store = fresh(),
    a = await draft(store, await add(store));
  await review(store, a);
  await add(store, { title: "Another draft" });
  assert.equal(
    (await store.request("/api/articles?status=approved&q=PASSENGERS")).articles
      .length,
    1,
  );
  assert.equal(
    (await store.request("/api/articles?q=unmatched")).articles.length,
    0,
  );
  assert.equal(
    (await store.request("/api/articles?status=draft")).articles.length,
    1,
  );
});
test("CSV export neutralises formulas and excludes drafts", async () => {
  const store = fresh(),
    a = await draft(store, await add(store));
  await review(store, a, { notes: '=HYPERLINK("https://example.com")' });
  await add(store, { title: "Unapproved article" });
  const csv = (await store.exportApproved("csv")).content;
  assert.ok(csv.includes("'=HYPERLINK"));
  assert.ok(!csv.includes("Unapproved article"));
});
test("backup restores full source, original draft, notes and history on another device", async () => {
  const one = fresh(),
    a = await draft(one, await add(one));
  const approved = await review(one, a);
  const backup = await one.exportBackup(),
    two = fresh(),
    result = await two.restoreBackup(JSON.parse(JSON.stringify(backup)));
  assert.deepEqual(result, { imported: 1, skipped: 0 });
  const restored = await two.request(`/api/articles/${a.id}`);
  assert.equal(restored.body, approved.body);
  assert.equal(restored.notes, approved.notes);
  assert.equal(restored.original_summary, approved.original_summary);
  assert.equal(restored.history.length, 3);
  assert.equal(restored.status, "approved");
});
test("restore never overwrites an existing article or review", async () => {
  const store = fresh(),
    a = await draft(store, await add(store));
  const old = await store.exportBackup();
  const approved = await review(store, a);
  assert.deepEqual(await store.restoreBackup(old), { imported: 0, skipped: 1 });
  assert.equal(
    (await store.request(`/api/articles/${a.id}`)).status,
    approved.status,
  );
});
test("invalid backup is rejected before importing any records", async () => {
  const source = fresh();
  await add(source);
  const backup = await source.exportBackup();
  backup.articles.push({ ...backup.articles[0], id: "invalid-new", body: "" });
  const target = fresh();
  await assert.rejects(() => target.restoreBackup(backup));
  assert.equal((await target.request("/api/articles")).total, 0);
  await assert.rejects(() =>
    target.restoreBackup({ format: "other", articles: [] }),
  );
});
test("a generated story with no keyword tag can still be backed up before review", async () => {
  const store = fresh(),
    a = await draft(
      store,
      await add(store, {
        title: "A quiet day by the water",
        body: "A person watched the waves from a bench by the water. The scene was quiet and the view stretched into the distance.",
      }),
    );
  assert.deepEqual(a.topics, []);
  const target = fresh();
  assert.equal(
    (await target.restoreBackup(await store.exportBackup())).imported,
    1,
  );
});
test("the static interface uses project-relative assets and has no sign-in dependency", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(html.includes('src="./static/main.js"'));
  assert.ok(html.includes('href="./static/dashboard.css"'));
  assert.ok(!html.includes("signout-with-chatgpt"));
  assert.ok(html.includes('id="backup-workspace"'));
  assert.ok(html.includes('id="restore-file"'));
  assert.equal(
    new URL("ai/worker.js", "https://code-r-love.github.io/news-tagger/")
      .pathname,
    "/news-tagger/ai/worker.js",
  );
});
