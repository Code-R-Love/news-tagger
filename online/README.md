> **Superseded:** The current online dashboard is hosted on GitHub Pages, with source in [../web/](../web/). This earlier cloud implementation is retained for reference and is not used by GitHub Pages.

# Newsroom online

A private, hosted edition of [News tagger](https://github.com/Code-R-Love/news-tagger). It works from a browser while the owner's home PC and Ollama server are off.

Live workspace: https://newsroom-editorial-desk.tsmartbrains.chatgpt.site

## Access and data

The production Site is restricted to its owner through Sign in with ChatGPT. Source code is public; article text, summaries, notes and review history are stored in the Site's separate Cloudflare D1 database and are not in GitHub. The local Python dashboard uses a separate SQLite database; records are not synchronised automatically between the two editions.

The API relies on the owner-only Sites access boundary. Do not change this Site to public without implementing server-side user ownership and permissions for every endpoint. A public GitHub repository does not change the hosted Site's access policy.

## Free drafting modes

- **Quick source extract**: immediate source-based draft using the article's opening sentences. This is deterministic extraction, not generative AI.
- **Browser AI**: Transformers.js runs `Xenova/distilbart-cnn-6-6` in a WebAssembly worker on the device visiting the dashboard. The first use downloads model assets from Hugging Face, potentially hundreds of MB. Article text is processed on that device; the resulting draft is saved to your private cloud workspace. The browser model receives only the first **3,500 characters**, which is shown in the interface. Keep the tab open until generation finishes. Performance and browser support vary; use Quick source extract if AI cannot run. A five-minute job limit and cancel control preserve the saved source if generation is interrupted.

Both modes suggest tags using an English keyword vocabulary, **not an AI topic classifier**. Review and adjust the tags, choose their priority, and check the summary against the source. Approvals are manual. No paid AI API key, GPU service or local PC connection is configured. Hosting and storage remain subject to the hosting platform's normal usage limits.

Browser AI can invent facts or write too much. Matching numbers are not evidence that a draft is accurate. The numeric checker flags numbers absent from the source; it does not validate meaning, dates, names or causality.

## Development

Requires Node.js 24 (Node's built-in SQLite is used by tests).

```
npm ci
npm run build:browser-ai
npm run build
```

The deployable Worker is built at `dist/server/index.js`. Generated AI runtime assets under `public/ai/`, all dependency directories, local auth state, preview databases, credentials and production data are excluded from Git. `npm run build` recreates the browser worker and WebAssembly assets from the lockfile.

For a local preview, apply pending SQL migrations to the separate local D1 database after the first build, using the generated `dist/server/wrangler.json`, then run `npm run dev`. The portable Sites starter provides simulated sign-in only on loopback; production access is controlled by the Sites platform. Local preview data is not uploaded during deployment.

```
npm test
node --check public/static/dashboard.js
npx tsc --noEmit
```

The test suite covers complete drafting/review/export flows, stale-write prevention, schema validation, numeric checks, cross-site write protection, source URL restrictions and CSV spreadsheet safety. Browser QA also produced a real AI summary, edited its summary/tags/notes, approved it and verified persistence after reload. Cloud deployment verification is recorded in the parent repository's README.

## Storage and deployment

- `db/schema.ts`: Drizzle schema.
- `drizzle/`: ordered, schema-only migrations applied by Sites publishing.
- `lib/newsroom-api.mjs`: stateless API using the D1 binding.
- `lib/drafts.mjs`: keyword suggestions, source extraction and numeric checks.
- `browser/ai-worker.js`: optional browser AI inference.
- `lib/dashboard.html` and `public/static/`: dashboard interface.
- `.openai/hosting.json`: Site identity and D1 binding; it contains no secret values.

Publish through the Sites source/version/deployment workflow. GitHub stores a copy of the source under `online/`; pushing to GitHub alone does not publish a new Site version.

See `THIRD_PARTY_NOTICES.md` for AI model and runtime licences.
