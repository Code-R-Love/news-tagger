# Third-party software and AI model

This application uses the Sites Vinext starter and retains its vendored notices.

The optional browser AI feature uses Hugging Face Transformers.js 3.8.1 (Apache-2.0), ONNX Runtime Web (MIT), and the `Xenova/distilbart-cnn-6-6` summarisation model (Apache-2.0 as declared by its model card). Package licences are available in their installed npm distributions. The build retains bundled JavaScript legal notices.

- https://github.com/huggingface/transformers.js
- https://github.com/microsoft/onnxruntime
- https://huggingface.co/Xenova/distilbart-cnn-6-6

The model weights are downloaded from Hugging Face to the visitor's browser when Browser AI is selected. They are not stored in this source repository. Generated browser runtime assets are reproduced from the dependency lockfile during the build.
