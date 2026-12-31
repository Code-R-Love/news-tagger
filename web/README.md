# Newsroom on GitHub Pages

Live dashboard: **https://code-r-love.github.io/news-tagger/**

This edition is hosted directly by GitHub Pages. It runs entirely in the visitor's browser, without a Python server, local Ollama, ChatGPT sign-in, cloud database or paid AI API. Your home PC can be off while you use it from another device.

## What it does

Paste an article or upload a UTF-8 text file. Create a draft, compare it with the original, edit its summary and topic tags, leave notes, then approve or reject it. Search and status filters organise your work. Approved stories can be exported as JSON or CSV.

Two drafting modes are available:

- **Quick source extract:** an immediate draft based on the opening sentences. This is deterministic extraction, not generative AI.
- **Browser AI:** a free `Xenova/distilbart-cnn-6-6` model runs through Transformers.js in a browser worker. The first use downloads model assets from Hugging Face, potentially hundreds of MB. It reads the first **3,500 characters**, shown in the interface. Keep the tab open until it finishes. A cancel button and five-minute timeout preserve your saved source if generation is interrupted. Performance and compatibility depend on the device and browser.

Both modes suggest tags using an English keyword vocabulary. Tags are editable and must be reviewed. AI summaries can invent details or reverse meaning; matching numbers do not establish factual accuracy.

## Where your articles are saved

Articles, summaries, notes and review history are saved in **IndexedDB in the browser profile on the device you are using**. The website is public, but your saved articles are not uploaded to the repository or to a shared server. Browser AI processes article text on the current device; Hugging Face provides the model downloads.

There is no sign-in or automatic cross-device synchronisation. Another browser, another device or a private-browsing window has its own workspace. Saved data is not password-protected from other people using the same browser profile. Clearing site data can erase the workspace.

Use **Backup** regularly to download a complete JSON backup containing source text, original drafts, notes, statuses and review history. On another device, use **Restore** and select that file. Restore adds missing stories and keeps existing records rather than overwriting reviews. Backups are limited to 25 MB and 2,000 articles per import. The latest 500 activity entries per article are retained. Keep backups private.

The Python dashboard's SQLite database is separate. It is not automatically imported or synchronised with the GitHub Pages workspace.

## Development

Requires Node.js 22 or newer; CI uses Node.js 24.

```
cd web
npm ci
npm test
npm run build
```

The generated site is in `web/dist/`. Serve it through a local HTTP server to preview; do not open `index.html` through a `file://` URL. Assets and the AI worker use relative paths so they work under GitHub's `/news-tagger/` project path.

Source files:

- `index.html` and `static/dashboard.css`: interface.
- `static/dashboard.js`: review workflow.
- `static/store.mjs`: transactional browser storage, validation, backups and exports.
- `static/drafts.mjs`: source extraction, keyword suggestions and numeric checks.
- `browser/ai-worker.js`: browser AI model.
- `scripts/build.mjs`: reproducible static build, including the local WebAssembly runtime.
- `tests/store.test.mjs`: persistence, concurrent-edit, backup/restore, validation and export tests.

## Publishing

The `GitHub Pages dashboard` workflow builds and tests on pushes and pull requests. Successful pushes to `main` deploy the generated artifact to GitHub Pages using GitHub's built-in workflow token. No hosting passwords or AI API keys are required. Generated assets, dependencies, local preview files and browser data are excluded from Git.

GitHub Pages hosts static files; it does not run the Python backend. GitHub hosting limits and model-download availability still apply.

## Third-party software

Browser AI uses Transformers.js 3.8.1 (Apache-2.0), ONNX Runtime Web (MIT), and the `Xenova/distilbart-cnn-6-6` model (Apache-2.0 as declared in its model card). The build retains JavaScript legal notices. Model weights are downloaded to the browser and are not committed to the repository.

- https://github.com/huggingface/transformers.js
- https://github.com/microsoft/onnxruntime
- https://huggingface.co/Xenova/distilbart-cnn-6-6
