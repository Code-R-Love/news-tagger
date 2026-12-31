import { createDeskStore } from "./store.mjs";

window.NewsroomStore = createDeskStore(globalThis.indexedDB);
await import("./dashboard.js");

function message(text, error = false) {
  window.dispatchEvent(
    new CustomEvent("newsroom-message", { detail: { text, error } }),
  );
}
function download(content, mime, filename) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
for (const format of ["json", "csv"]) {
  document
    .getElementById(`export-${format}`)
    .addEventListener("click", async (event) => {
      event.preventDefault();
      try {
        const file = await window.NewsroomStore.exportApproved(format);
        download(file.content, file.mime, file.filename);
      } catch (error) {
        message(error.message, true);
      }
    });
}
document
  .getElementById("backup-workspace")
  .addEventListener("click", async () => {
    try {
      const backup = await window.NewsroomStore.exportBackup();
      download(
        JSON.stringify(backup, null, 2),
        "application/json",
        `newsroom-backup-${new Date().toISOString().slice(0, 10)}.json`,
      );
      message(
        "Backup downloaded. Keep it safe: it contains your article text and reviews.",
      );
    } catch (error) {
      message(error.message, true);
    }
  });
document
  .getElementById("restore-file")
  .addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 25_000_000)
        throw new Error("Choose a backup smaller than 25 MB.");
      const backup = JSON.parse(await file.text());
      if (
        !confirm(
          "Restore this backup? Missing stories will be added. Existing stories and reviews will be kept.",
        )
      )
        return;
      const result = await window.NewsroomStore.restoreBackup(backup);
      message(
        `Restored ${result.imported} stories; kept ${result.skipped} existing stories.`,
      );
      window.dispatchEvent(new Event("newsroom-restored"));
    } catch (error) {
      message(error.message || "This backup could not be restored.", true);
    } finally {
      event.target.value = "";
    }
  });
