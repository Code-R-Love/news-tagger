import { pipeline, env } from "@huggingface/transformers";

env.allowLocalModels = false;
env.backends.onnx.wasm.wasmPaths = new URL("./", self.location.href).href;
env.backends.onnx.wasm.numThreads = 1;
let summarizer;

self.onmessage = async ({ data }) => {
  try {
    if (!summarizer) {
      self.postMessage({
        type: "progress",
        message:
          "Downloading the free AI model. The first use can download hundreds of MB; keep this tab open.",
      });
      summarizer = await pipeline(
        "summarization",
        "Xenova/distilbart-cnn-6-6",
        {
          dtype: "q8",
          device: "wasm",
          progress_callback(progress) {
            if (progress.status === "progress")
              self.postMessage({
                type: "progress",
                message: `Loading AI model: ${Math.round(progress.progress || 0)}% of ${progress.file || "current file"}. First download only.`,
              });
          },
        },
      );
    }
    self.postMessage({
      type: "progress",
      message:
        "AI is reading the first 3,500 characters on this device. Keep this tab open; the article is already saved.",
    });
    const result = await summarizer(data.body.slice(0, 3500), {
      max_new_tokens: 90,
      min_new_tokens: 15,
      do_sample: false,
      num_beams: 1,
    });
    let summary = result[0]?.summary_text?.trim();
    if (!summary || summary.length < 20)
      throw new Error("No valid summary was produced.");
    if (summary.length > 500) {
      const cut = summary.slice(0, 497);
      summary = cut.slice(0, Math.max(470, cut.lastIndexOf(" "))) + "…";
    }
    self.postMessage({ type: "done", summary });
  } catch (error) {
    summarizer = null;
    self.postMessage({
      type: "error",
      message:
        "Browser AI could not run on this device or the model download failed. Your article is saved. Try Quick source extract, or retry in an up-to-date browser.",
    });
  }
};
