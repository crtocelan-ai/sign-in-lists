import { o as interop } from "./rolldown-runtime-C0FnF6B9.js";
import { n as basePath } from "./index-hand12.js";
import { r as parseCornerText } from "./routes-hand12.js";
import { correctDigits, findNumberBoxes } from "./ink-hand12.js";

let workerPromise = null;
let zxingReady = null;

function assetUrl(path) {
  const base = basePath(window.location.hostname, window.location.pathname) ?? "";
  const relative = path.replace(/^\//, "");
  if (base) return new URL(`${base}/${relative}`, window.location.origin).href;
  return new URL(relative, new URL("/sign-in-lists/", window.location.href)).href;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("The reader took too long to start.")), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function pdfjs() {
  return import("./pdf-hand12.js");
}

function cornerText(items, pageWidth, pageHeight, region) {
  const maxX = pageWidth * region.width;
  const minY = pageHeight * (1 - region.height);
  const lines = [];
  let lineY = Infinity;
  const picked = items
    .filter((item) => item.x <= maxX && item.y >= minY)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  for (const item of picked) {
    const line = lines.at(-1);
    if (!line || Math.abs(item.y - lineY) > 4) {
      lines.push([item.str]);
      lineY = item.y;
    } else line.push(item.str);
  }
  return lines.map((line) => line.join(" ")).join("\n");
}


async function renderSheet(page, region) {
  const viewport = page.getViewport({ scale: 3 });
  const full = document.createElement("canvas");
  full.width = Math.max(1, Math.ceil(viewport.width));
  full.height = Math.max(1, Math.ceil(viewport.height));
  const ctx = full.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error("Couldn’t draw this page.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, full.width, full.height);
  await page.render({ canvasContext: ctx, canvas: full, viewport }).promise;
  const corner = document.createElement("canvas");
  corner.width = Math.max(1, Math.ceil(full.width * region.width));
  corner.height = Math.max(1, Math.ceil(full.height * region.height));
  const cornerCtx = corner.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!cornerCtx) throw new Error("Couldn’t draw this page.");
  cornerCtx.drawImage(full, 0, 0, corner.width, corner.height, 0, 0, corner.width, corner.height);
  const thumbUrl = await jpegUrl(full, Math.max(1, Math.round(full.width * 0.28 / 3)), 0.72);
  full.width = 0;
  full.height = 0;
  return { corner, thumbUrl };
}

async function renderCorner(page, region) {
  const viewport = page.getViewport({ scale: 4 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width * region.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height * region.height));
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Error("Couldn’t draw this page.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  return canvas;
}

async function renderThumb(page) {
  const viewport = page.getViewport({ scale: 0.28 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return "";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  const url = await jpegUrl(canvas, canvas.width, 0.72);
  canvas.width = 0;
  canvas.height = 0;
  return url;
}

function jpegUrl(canvas, maxWidth, quality) {
  const scale = Math.min(1, maxWidth / canvas.width);
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(canvas.width * scale));
  out.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = out.getContext("2d");
  if (!ctx) return Promise.resolve("");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return new Promise((resolve) => {
    out.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : ""), "image/jpeg", quality);
  });
}

function barcodeNumber(text) {
  const digits = text.replace(/\D/g, "");
  if (/^0\d{6}$/.test(digits) || /^\d{7}$/.test(digits)) return digits;
  return "";
}

async function readBarcode(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || canvas.width < 40 || canvas.height < 40) return "";
  try {
    const { prepareZXingModule, readBarcodes } = await import("./reader-BGCbDmbu.js");
    zxingReady ||= prepareZXingModule({
      fireImmediately: true,
      overrides: { locateFile: (file) => assetUrl(`/zxing/${file}`) },
    });
    await zxingReady;
    const formats = ["Code93", "Code128", "Code39"];
    const hits = await readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), {
      formats,
      tryHarder: true,
      maxNumberOfSymbols: 1,
    });
    for (const hit of hits) {
      const number = barcodeNumber(hit.text);
      if (number) return number;
    }
  } catch (error) {
    console.error(error);
  }
  return "";
}

function pixels(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  const blue = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = (r * 0.299 + g * 0.587 + b * 0.114) | 0;
    gray[p] = y;
    if (b > r + 8 && b >= g - 8 && y < 220 && y > 25) blue[p] = 1;
  }
  return { gray, blue, width, height };
}

function cropOf(source, box, padRatio) {
  const tall = Math.max(1, box.y1 - box.y0 + 1);
  const pad = Math.round(tall * padRatio);
  const x = Math.max(0, box.x0 - pad);
  const y = Math.max(0, box.y0 - pad);
  const w = Math.max(1, Math.min(source.width - x, box.x1 - box.x0 + 1 + pad * 2));
  const h = Math.max(1, Math.min(source.height - y, box.y1 - box.y0 + 1 + pad * 2));
  const scale = Math.max(1, Math.min(3, 78 / h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function binarize(source, cutoff) {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const y = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    const v = y < cutoff ? 0 : 255;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

async function startWorker() {
  const loaded = await import("./src-SuYvKHvm.js");
  const { createWorker } = interop(loaded.default, 1);
  return withTimeout(
    createWorker("eng", 1, {
      workerPath: assetUrl("/ocr/worker.min.js"),
      corePath: assetUrl("/ocr/tesseract-core.wasm.js"),
      langPath: assetUrl("/ocr"),
      workerBlobURL: false,
      gzip: true,
      cacheMethod: "write",
    }),
    45000,
  );
}

function worker() {
  workerPromise ||= startWorker().catch((error) => {
    workerPromise = null;
    console.error(error);
    return null;
  });
  return workerPromise;
}

async function recognize(engine, canvas, mode) {
  if (canvas.width < 12 || canvas.height < 12) return { number: "", confidence: 0 };
  await engine.setParameters({
    tessedit_pageseg_mode: mode,
    tessedit_char_whitelist: "0123456789",
    user_defined_dpi: "300",
  });
  const result = await engine.recognize(canvas);
  return { number: result?.data?.text ?? "", confidence: result?.data?.confidence ?? 0 };
}

function chooseReading(reads) {
  const items = [];
  for (const read of reads) {
    const number = read.number.replace(/\D/g, "").slice(0, 8);
    if (number.length >= 5) items.push({ number, confidence: read.confidence || 0 });
  }
  const exact = items.filter((item) => item.number.length === 7);
  if (exact.length) {
    const agreed = exact.find((item) => exact.filter((other) => other.number === item.number).length >= 2);
    if (agreed) return { number: agreed.number, exact: true };
    exact.sort((a, b) => b.confidence - a.confidence);
    return { number: exact[0].number, exact: true };
  }
  const partial = items
    .filter((item) => item.number.length >= 5)
    .sort((a, b) => b.number.length - a.number.length || b.confidence - a.confidence)[0];
  if (partial) return { number: partial.number.slice(0, 7), exact: false };
  return { number: "", exact: false };
}


function penGray(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  let ink = 0;
  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = (r * 0.299 + g * 0.587 + b * 0.114) | 0;
    const on = b > r + 10 && b + 8 >= g && y < 210 && y > 20;
    gray[p] = on ? 0 : 255;
    if (on) ink++;
  }
  return { gray, ink, width, height };
}

function penSignature(gray, width, box) {
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  const dens = Array(9).fill(0);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      if (gray[(box.y0 + y) * width + box.x0 + x] < 128) {
        dens[Math.min(2, Math.floor((y * 3) / bh)) * 3 + Math.min(2, Math.floor((x * 3) / bw))]++;
      }
    }
  }
  const pct = [];
  for (let gy = 0; gy < 3; gy++) {
    for (let gx = 0; gx < 3; gx++) {
      const xA = Math.floor((gx * bw) / 3);
      const xB = Math.floor(((gx + 1) * bw) / 3);
      const yA = Math.floor((gy * bh) / 3);
      const yB = Math.floor(((gy + 1) * bh) / 3);
      pct.push(Math.round((100 * dens[gy * 3 + gx]) / Math.max(1, (xB - xA) * (yB - yA))));
    }
  }
  return { aspect: bw / bh, dens: pct };
}

function classifyPen(sign) {
  const d = sign.dens;
  const aspect = sign.aspect;
  if (aspect < 0.22) return "1";
  if (d[6] < 16 && d[2] < 16 && d[3] > 24 && (d[5] > 18 || d[8] > 22) && aspect < 0.55) return "4";
  if (d[4] <= 2 && d[2] > 14 && d[6] > 12 && d[3] > 14 && d[5] > 14 && aspect > 0.48) return "0";
  if (d[0] + d[3] < 12 && d[2] > 28 && d[5] > 24 && aspect < 0.5 && d[6] < 32) return "1";
  if (d[6] >= 26 && d[6] >= d[0] + 8 && d[3] < 16 && d[4] < 32 && d[5] < 24 && d[2] < 20) return "2";
  if (d[6] >= 28 && d[2] <= 8 && d[5] <= 10 && d[1] >= 18 && d[6] >= d[0]) return "2";
  if (d[6] > 40 && d[5] < 12 && d[3] < 14 && d[6] > d[0] + 10) return "2";
  if (d[2] < 8 && d[6] > 28 && d[0] > 16 && d[5] > 12 && d[7] > 12) return "6";
  if (d[0] + d[1] + d[2] > 40 && d[5] < 16 && d[3] < 26 && d[6] < 16 && d[8] < 26) return "7";
  if (d[6] < 10 && d[5] < 20 && d[0] + d[1] + d[2] > 55 && d[8] < 18 && d[3] < 22) return "7";
  if (d[8] === 0 && d[7] < 8 && d[1] > 20 && d[6] > 12 && d[2] < 12 && d[5] < 18) return "7";
  if (d[6] === 0 && d[8] === 0 && d[1] > 20 && d[4] > 20 && d[2] < 8) return "7";
  if (d[5] > 14 && d[2] < 18 && d[6] < 28 && d[1] > 10 && d[6] + d[8] > 10) return "3";
  if (d[4] >= 30 && d[0] > 18 && d[6] > 12 && aspect > 0.5) return "8";
  if (aspect < 0.32 && d[5] + d[8] > d[0] + d[3] + d[6]) return "1";
  return "";
}

function readPenNumber(canvas) {
  const { gray, ink, width, height } = penGray(canvas);
  if (ink < 400) return "";
  const found = findNumberBoxes(gray, null, width, height);
  const boxes = (found?.boxes ?? []).filter((box) => box.x1 - box.x0 < (box.y1 - box.y0) * 1.35);
  if (boxes.length !== 7) return "";
  let number = "";
  for (const box of boxes) {
    const digit = classifyPen(penSignature(gray, width, box));
    if (!digit) return "";
    number += digit;
  }
  return number;
}

async function readHandwriting(canvas) {
  const penned = readPenNumber(canvas);
  if (/^\d{7}$/.test(penned)) return { number: penned, exact: true };
  const { gray, blue, width, height } = pixels(canvas);
  const found = findNumberBoxes(gray, blue, width, height);
  const boxes = found?.boxes ?? [];
  const row = boxes.length
    ? {
        x0: Math.min(...boxes.map((box) => box.x0)),
        y0: Math.min(...boxes.map((box) => box.y0)),
        x1: Math.max(...boxes.map((box) => box.x1)),
        y1: Math.max(...boxes.map((box) => box.y1)),
      }
    : {
        x0: 0,
        y0: 0,
        x1: Math.max(1, Math.min(width - 1, Math.floor(width * 0.92))),
        y1: Math.max(1, Math.min(height - 1, Math.floor(height * 0.55))),
      };
  const engine = await worker();
  if (!engine) return { number: "", exact: false };
  const reads = [];
  const line = cropOf(canvas, row, boxes.length ? 0.35 : 0.06);
  try {
    reads.push(await recognize(engine, line, "7"));
    let chosen = chooseReading(reads);
    if (!chosen.exact) {
      const binary = binarize(line, 150);
      reads.push(await recognize(engine, binary, "7"));
      binary.width = 0;
      binary.height = 0;
      chosen = chooseReading(reads);
    }
    return chosen.exact
      ? { number: correctDigits(chosen.number, boxes, gray, width), exact: true }
      : chosen;
  } finally {
    line.width = 0;
    line.height = 0;
  }
}

export async function readSignInPdf(data, region, hooks) {
  hooks.onStatus("Opening the PDF…");
  const pdf = await pdfjs();
  const workerSrc = (await import("./pdf.worker.min-nPT1SkGa.js")).default;
  pdf.GlobalWorkerOptions.workerSrc = workerSrc;
  const loading = pdf.getDocument({ data: data.slice(), wasmUrl: assetUrl("/pdfjs/") });
  const doc = await loading.promise;
  const pageCount = doc.numPages;
  if (pageCount === 0) {
    await loading.destroy();
    throw new Error("This PDF has no pages.");
  }
  try {
    for (let index = 0; index < pageCount && !hooks.shouldStop(); index++) {
      hooks.onStatus(`Reading page ${index + 1} of ${pageCount}…`);
      const page = await doc.getPage(index + 1);
      const viewport = page.getViewport({ scale: 1 });
      let member = "";
      let exact = false;
      let source = "none";
      if ((page.rotate ?? 0) % 360 === 0) {
        const content = await page.getTextContent();
        const items = [];
        for (const item of content.items) {
          if (!("str" in item) || !("transform" in item)) continue;
          const text = item.str;
          if (!text.trim()) continue;
          items.push({ str: text, x: item.transform[4] ?? 0, y: item.transform[5] ?? 0 });
        }
        const parsed = parseCornerText(cornerText(items, viewport.width, viewport.height, region));
        if (parsed.number) {
          member = parsed.number;
          exact = parsed.exact;
          source = "text";
        }
      }
      const sheet = await renderSheet(page, region);
      const corner = sheet.corner;
      const thumbUrl = sheet.thumbUrl;
      const cropUrl = await jpegUrl(corner, corner.width, 0.86);
      let blueInk = 0;
      if (!exact) {
        const penned = readPenNumber(corner);
        blueInk = penGray(corner).ink;
        if (/^\d{7}$/.test(penned)) {
          member = penned;
          exact = true;
          source = "scan";
        }
      }
      if (!exact) {
        const fromBarcode = await readBarcode(corner);
        if (fromBarcode) {
          member = fromBarcode;
          exact = true;
          source = "scan";
        }
      }
      if (!exact && blueInk < 700 && !hooks.shouldStop()) {
        const written = await readHandwriting(corner);
        if (written.number && (written.exact || written.number.length > member.length)) {
          member = written.number;
          exact = written.exact;
          source = "scan";
        }
      }
      corner.width = 0;
      corner.height = 0;
      page.cleanup();
      hooks.onPage({ index, member, exact, source: member ? source : "none", cropUrl, thumbUrl });
    }
  } finally {
    await loading.destroy();
  }
}
