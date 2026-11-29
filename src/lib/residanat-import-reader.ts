"use client";

import { parseCorrectionText, type ExtractedPage } from "@/lib/residanat-import-parser";

export const MAX_IMPORT_FILES = 15;
export const MAX_IMPORT_PAGES = 50;
export const MAX_IMPORT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_IMPORT_TOTAL_BYTES = 75 * 1024 * 1024;

type OcrWorker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;
type TextItemLike = { str: string; transform: number[]; width: number; height: number };
type Row = { y: number; parts: TextItemLike[] };
export type ImportProgress = { file: string; current: number; total: number; stage: string; fraction?: number };

export function validateImportFiles(files: File[]): string | null {
  if (!files.length) return "Choisissez au moins un PDF ou une image.";
  if (files.length > MAX_IMPORT_FILES) return `Choisissez au maximum ${MAX_IMPORT_FILES} fichiers par import.`;
  if (files.some(file => file.size < 1 || file.size > MAX_IMPORT_FILE_BYTES)) return "Chaque fichier doit peser entre 1 octet et 25 Mo.";
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_IMPORT_TOTAL_BYTES) return "Le total des fichiers ne doit pas dépasser 75 Mo.";
  if (files.some(file => !/\.(?:pdf|png|jpe?g|webp)$/i.test(file.name))) return "Formats acceptés : PDF, JPG, PNG et WebP.";
  return null;
}

const toHex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");

/** A single file uses its true SHA-256. For multiple pages, order is part of the fingerprint. */
export async function fingerprintFiles(files: File[]): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("Le navigateur ne permet pas de calculer l’empreinte du document. Utilisez une connexion HTTPS et un navigateur récent.");
  const hashes: string[] = [];
  for (const file of files) hashes.push(toHex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())));
  if (hashes.length === 1) return hashes[0];
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`SB Cards import v1\n${hashes.join("\n")}`)));
}

/** Group text-layer fragments by their PDF coordinates, retaining table gaps. */
export function textItemsToLines(items: TextItemLike[]): string {
  const rows: Row[] = [];
  for (const item of items) {
    if (!item.str || !item.transform || item.transform.length < 6) continue;
    const y = item.transform[5];
    if (!Number.isFinite(y) || !Number.isFinite(item.transform[4])) continue;
    let row = rows.find(candidate => Math.abs(candidate.y - y) <= 2.5);
    if (!row) { row = { y, parts: [] }; rows.push(row); }
    row.parts.push(item);
  }
  return rows.sort((a, b) => b.y - a.y).map(row => {
    const parts = row.parts.sort((a, b) => a.transform[4] - b.transform[4]);
    let result = "";
    let end = -Infinity;
    for (const item of parts) {
      const x = item.transform[4];
      const gap = x - end;
      const text = item.str;
      if (result && !/\s$/.test(result) && !/^\s/.test(text)) {
        if (gap > Math.max(12, (item.height || 10) * 1.2)) result += "   ";
        else if (gap > 1) result += " ";
      }
      result += text;
      end = Math.max(end, x + (item.width || 0));
    }
    return result.trim();
  }).filter(Boolean).join("\n");
}

function textLayerUsable(text: string): boolean {
  if (text.length < 90) return false;
  const hasQuestions = /(?:^|\n)\s*(?:q(?:uestion)?\s*)?\d{1,4}\s*[.)\-:]/im.test(text);
  const optionLines = [...text.matchAll(/(?:^|\n)\s*[A-F]\s*[.)\-:]/gim)].length;
  if (hasQuestions && optionLines >= 2) return true;
  return /corrig[ée]|correction|r[ée]ponses?/i.test(text) && Object.keys(parseCorrectionText(text).answers).length >= 2;
}

/** PDF and image bytes stay in the browser. Only reviewed QCM are later sent to the owner-only API. */
export async function readImportFiles(files: File[], progress: (value: ImportProgress) => void, signal?: AbortSignal): Promise<ExtractedPage[]> {
  const fileError = validateImportFiles(files);
  if (fileError) throw new Error(fileError);
  let worker: OcrWorker | undefined;
  let currentFile = "";
  let currentPage = 0;
  const pages: ExtractedPage[] = [];
  const stopIfAborted = () => { if (signal?.aborted) throw new DOMException("Lecture annulée.", "AbortError"); };
  async function ocr(image: File | HTMLCanvasElement) {
    stopIfAborted();
    if (!worker) {
      const tesseract = await import("tesseract.js");
      worker = await tesseract.createWorker("fra", tesseract.OEM.LSTM_ONLY, {
        workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr", workerBlobURL: false, cacheMethod: "write",
        logger: value => progress({ file: currentFile, current: currentPage, total: MAX_IMPORT_PAGES, stage: value.status === "recognizing text" ? "Lecture de l’image" : "Préparation du lecteur", fraction: value.progress }),
      });
      await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK, preserve_interword_spaces: "1" });
    }
    const result = await worker.recognize(image, { rotateAuto: true });
    stopIfAborted();
    return result.data.text;
  }
  try {
    for (const file of files) {
      stopIfAborted(); currentFile = file.name;
      const pdf = /\.pdf$/i.test(file.name);
      if (!pdf) {
        if (pages.length >= MAX_IMPORT_PAGES) throw new Error(`La limite est de ${MAX_IMPORT_PAGES} pages ou images par import.`);
        currentPage = pages.length + 1;
        progress({ file: file.name, current: currentPage, total: MAX_IMPORT_PAGES, stage: "Lecture de l’image" });
        pages.push({ page: currentPage, fileName: file.name, method: "ocr", text: await ocr(file) });
        continue;
      }
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = "/ocr/pdf.worker.min.mjs";
      const loading = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, stopAtErrors: true });
      const document = await loading.promise;
      try {
        if (pages.length + document.numPages > MAX_IMPORT_PAGES) throw new Error(`La limite est de ${MAX_IMPORT_PAGES} pages ou images par import.`);
        for (let n = 1; n <= document.numPages; n++) {
          stopIfAborted(); currentPage = pages.length + 1;
          progress({ file: file.name, current: n, total: document.numPages, stage: "Lecture du PDF" });
          const page = await document.getPage(n);
          const content = await page.getTextContent();
          const text = textItemsToLines(content.items.filter(item => "str" in item && "transform" in item) as TextItemLike[]);
          if (textLayerUsable(text)) pages.push({ page: currentPage, fileName: file.name, method: "text", text });
          else {
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(2.5, Math.sqrt(10_000_000 / Math.max(1, base.width * base.height)));
            const viewport = page.getViewport({ scale });
            const canvas = window.document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
            const ctx = canvas.getContext("2d", { alpha: false });
            if (!ctx) throw new Error("Impossible de lire cette page sur votre appareil.");
            await page.render({ canvasContext: ctx, viewport }).promise;
            pages.push({ page: currentPage, fileName: file.name, method: "ocr", text: await ocr(canvas) });
            canvas.width = 1; canvas.height = 1;
          }
          page.cleanup();
        }
      } finally { await document.destroy(); }
    }
    return pages;
  } finally { if (worker) await worker.terminate(); }
}
