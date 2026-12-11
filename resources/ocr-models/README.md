# OCR models (the default OCR engine)

PaddleOCR models in ONNX form, run inside the app by onnxruntime-web (WASM, no native module) in
`src/main/extract/paddle.ts`. The default engine for scans and photos; `HEALTHLINE_OCR_ENGINE=tesseract` uses
tesseract.js instead. Only the three files below ship with the app (electron-builder.yml).
Downloaded 2026-12-11 from RapidOCR's official model hosting on ModelScope (RapidAI/RapidOCR, tag v3.10.0); the
SHA-256 values match RapidOCR's own registry (`python/rapidocr/default_models.yaml`).

Licence: Apache License 2.0 for all files (PaddleOCR models: PaddlePaddle, Apache-2.0, see the model cards at
https://huggingface.co/PaddlePaddle; ONNX conversions: RapidAI/RapidOCR, model repository licence "Apache License 2.0").

| File | What it is | Size (bytes) | SHA-256 |
|---|---|---|---|
| ch_PP-OCRv5_det_mobile.onnx | PP-OCRv5 mobile text detection (DB) | 4,819,576 | 4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae |
| latin_PP-OCRv5_rec_mobile.onnx | PP-OCRv5 Latin mobile text recognition (English, French accents and other Latin languages) | 7,904,513 | b20bd37c168a570f583afbc8cd7925603890efbcdc000a59e22c269d160b5f5a |
| ppocrv5_latin_dict.txt | its character list (502 characters; the model adds blank and space) | 1,634 | 3c0a8a79b612653c25f765271714f71281e4e955962c153e272b7b8c1d2b13ff |

Total 12.7 MB. Sources:
- https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx
- https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/latin_PP-OCRv5_rec_mobile.onnx
- https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/paddle/PP-OCRv5/rec/latin_PP-OCRv5_rec_mobile/ppocrv5_latin_dict.txt

No orientation classifier: pages are straightened first and readImagePage (scan.ts) already tries a page the
other way up when it reads poorly.

## Also measured, not kept here (31 MB): PP-OCRv6 small (HEALTHLINE_PADDLE_MODELS=v6)

Put these three files in this folder to use them (Apache-2.0, same hosting):

| File | Size (bytes) | SHA-256 |
|---|---|---|
| [PP-OCRv6_det_small.onnx](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/det/PP-OCRv6_det_small.onnx) | 9,929,594 | 090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f |
| [PP-OCRv6_rec_small.onnx](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/rec/PP-OCRv6_rec_small.onnx) | 21,234,383 | 6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884 |
| [ppocrv6_dict.txt](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/paddle/PP-OCRv6/rec/PP-OCRv6_rec_small/ppocrv6_dict.txt) | 74,947 | b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d |

The runtime itself (onnxruntime-web 1.31.1, MIT) adds `ort-wasm-simd-threaded.wasm` (14.8 MB) to the app.

## Also measured, not kept here (172 MB): PP-OCRv5 server (HEALTHLINE_PADDLE_MODELS=server | server-rec)

No Latin server recogniser is published, so two set-ups were measured: `server` = server detection with the
Latin mobile recogniser above; `server-rec` = server detection and the (Chinese, English, Japanese) server
recogniser. Apache-2.0, same hosting (RapidOCR v3.10.0 registry, SHA-256 checked on download 2026-12-11):

| File | Size (bytes) | SHA-256 |
|---|---|---|
| [ch_PP-OCRv5_det_server.onnx](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_server.onnx) | 88,118,768 | 0f8846b1d4bba223a2a2f9d9b44022fbc22cc019051a602b41a7fda9667e4cad |
| [ch_PP-OCRv5_rec_server.onnx](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_server.onnx) | 84,577,022 | e09385400eaaaef34ceff54aeb7c4f0f1fe014c27fa8b9905d4709b65746562a |
| [ppocrv5_dict.txt](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/paddle/PP-OCRv5/rec/ch_PP-OCRv5_rec_server/ppocrv5_dict.txt) | 74,012 | d1979e9f794c464c0d2e0b70a7fe14dd978e9dc644c0e71f14158cdf8342af1b |

Verdict (docs/ARCHITECTURE.md, OCR measurements): not kept. Server detection with the Latin recogniser is 7x slower
(16.4 s per page), no better on the holdout (81.4% against 83.7%); with the server recogniser too it is 40x slower and
worse (a wrong value unflagged on the tune set).
