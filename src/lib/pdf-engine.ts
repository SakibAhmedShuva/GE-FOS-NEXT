/**
 * AMOGE PDF Engine — Playwright Headless Chromium + pdf-lib In-Memory A4 Merger
 *
 * Replaces legacy FPDF (latin-1 crash) + PyPDF2 temp-folder `temp_resized/` merger:
 * - Reusable Chromium browser singleton with safe concurrency semaphore & clean error handling
 * - Full Unicode / Bengali / `৳` rendering via Noto Sans font stack
 * - Exact A4 (595.28 × 841.89 pt) page normalization for every merged cover/body/datasheet page
 *   (proportional scale + center placement, zero temp files on disk, zero race conditions)
 */

import { chromium, type Browser, type BrowserContext } from 'playwright';
import { PDFDocument, rgb } from 'pdf-lib';

import {
  A4_HEIGHT_PT,
  A4_WIDTH_PT,
  EMPTY_PLAYWRIGHT_HEADER_TEMPLATE,
  type DocumentExportPayload,
  buildPlaywrightFooterTemplate,
} from './pdf-templates/shared';
import { renderFinancialOfferHtml } from './pdf-templates/financial-offer';
import { renderProformaInvoiceHtml } from './pdf-templates/proforma-invoice';
import { renderPurchaseOrderHtml } from './pdf-templates/purchase-order';
import { renderWorkOrderHtml } from './pdf-templates/work-order';
import { renderDeliveryChallanHtml } from './pdf-templates/delivery-challan';
import { renderDemandNoteHtml } from './pdf-templates/demand-note';

const MAX_CONCURRENT_CONTEXTS = 4;
const RENDER_TIMEOUT_MS = 30_000;

let sharedBrowser: Browser | null = null;
let browserLaunchPromise: Promise<Browser> | null = null;
let activeContexts = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeContexts < MAX_CONCURRENT_CONTEXTS) {
    activeContexts += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    waitQueue.push(() => {
      activeContexts += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeContexts = Math.max(0, activeContexts - 1);
  const next = waitQueue.shift();
  if (next) next();
}

async function getBrowser(): Promise<Browser> {
  if (sharedBrowser && sharedBrowser.isConnected()) {
    return sharedBrowser;
  }
  if (!browserLaunchPromise) {
    browserLaunchPromise = chromium
      .launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--font-render-hinting=none',
        ],
      })
      .then((browser) => {
        sharedBrowser = browser;
        browser.on('disconnected', () => {
          sharedBrowser = null;
          browserLaunchPromise = null;
        });
        return browser;
      })
      .catch((err) => {
        browserLaunchPromise = null;
        throw err;
      });
  }
  return browserLaunchPromise;
}

/**
 * Gracefully closes the pooled Chromium instance (e.g., on SIGTERM or test teardown).
 */
export async function closePdfBrowser(): Promise<void> {
  if (sharedBrowser) {
    const b = sharedBrowser;
    sharedBrowser = null;
    browserLaunchPromise = null;
    await b.close();
  }
}

export interface HtmlToPdfOptions {
  footerTemplate?: string;
  headerTemplate?: string;
  displayHeaderFooter?: boolean;
  timeoutMs?: number;
}

/**
 * Renders arbitrary HTML5 string to an A4 PDF Buffer using Playwright Chromium.
 */
export async function renderHtmlToPdfBuffer(
  html: string,
  options: HtmlToPdfOptions = {},
): Promise<Buffer> {
  await acquireSlot();
  let context: BrowserContext | null = null;
  try {
    const browser = await getBrowser();
    context = await browser.newContext({
      javaScriptEnabled: false,
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(options.timeoutMs ?? RENDER_TIMEOUT_MS);

    await page.setContent(html, {
      waitUntil: 'load',
    });

    const displayHeaderFooter = options.displayHeaderFooter ?? true;
    const pdfBytes = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter,
      headerTemplate: options.headerTemplate ?? EMPTY_PLAYWRIGHT_HEADER_TEMPLATE,
      footerTemplate: options.footerTemplate ?? '<div></div>',
      margin: {
        top: '14mm',
        right: '12mm',
        bottom: '18mm',
        left: '12mm',
      },
    });

    return Buffer.from(pdfBytes);
  } finally {
    if (context) {
      await context.close().catch(() => {
        // Ignore teardown errors to preserve original exception
      });
    }
    releaseSlot();
  }
}

/**
 * Merges cover PDFs, generated document body PDF, and datasheet PDFs in-memory,
 * normalizing EVERY page proportionally onto an exact A4 (595.28 × 841.89 pt) canvas.
 *
 * Fixes the legacy `cover_merger.py` bug that shrank the entire A4 offer to the
 * narrowest page width across merged PDFs and used a shared `temp_resized/` folder.
 */
export async function mergePdfsNormalizedToA4(
  pdfBuffers: Array<Uint8Array | Buffer>,
): Promise<Buffer> {
  const validBuffers = pdfBuffers.filter((b) => b && b.byteLength > 0);
  if (validBuffers.length === 0) {
    throw new Error('Cannot merge PDFs: no non-empty PDF buffers supplied.');
  }

  const outputDoc = await PDFDocument.create();

  for (const buf of validBuffers) {
    const sourceDoc = await PDFDocument.load(buf, {
      ignoreEncryption: true,
    });
    const pageIndices = sourceDoc.getPageIndices();
    const embeddedPages = await outputDoc.embedPages(
      pageIndices.map((idx) => sourceDoc.getPage(idx)),
    );

    for (const embedded of embeddedPages) {
      const srcW = embedded.width;
      const srcH = embedded.height;

      const page = outputDoc.addPage([A4_WIDTH_PT, A4_HEIGHT_PT]);
      page.drawRectangle({
        x: 0,
        y: 0,
        width: A4_WIDTH_PT,
        height: A4_HEIGHT_PT,
        color: rgb(1, 1, 1),
      });

      if (srcW <= 0 || srcH <= 0) {
        continue;
      }

      // Proportional fit inside A4 canvas (no distortion, no cropping)
      const scale = Math.min(A4_WIDTH_PT / srcW, A4_HEIGHT_PT / srcH);
      const drawW = srcW * scale;
      const drawH = srcH * scale;
      const offsetX = (A4_WIDTH_PT - drawW) / 2;
      const offsetY = (A4_HEIGHT_PT - drawH) / 2;

      page.drawPage(embedded, {
        x: offsetX,
        y: offsetY,
        width: drawW,
        height: drawH,
      });
    }
  }

  const saved = await outputDoc.save({ useObjectStreams: true });
  return Buffer.from(saved);
}

/**
 * Selects the correct HTML template for any `DocumentExportPayload`.
 */
export function buildDocumentHtml(payload: DocumentExportPayload): string {
  switch (payload.docType) {
    case 'FO':
      return renderFinancialOfferHtml(payload);
    case 'PI':
      return renderProformaInvoiceHtml(payload);
    case 'PO':
      return renderPurchaseOrderHtml(payload);
    case 'WO':
      return renderWorkOrderHtml(payload);
    case 'CHALLAN':
      return renderDeliveryChallanHtml(payload);
    case 'DN':
      return renderDemandNoteHtml(payload);
    default: {
      const exhaustive: never = payload.docType;
      throw new Error(`Unsupported document type for PDF export: ${String(exhaustive)}`);
    }
  }
}

/**
 * End-to-end PDF export pipeline:
 * 1. Build HTML from typed `DocumentExportPayload`
 * 2. Render to A4 PDF via pooled Playwright Chromium
 * 3. If covers or datasheets are attached, merge & normalize every page to exact A4 in-memory
 */
export async function generateDocumentPdfBuffer(
  payload: DocumentExportPayload,
): Promise<Buffer> {
  const html = buildDocumentHtml(payload);
  const bodyPdf = await renderHtmlToPdfBuffer(html, {
    displayHeaderFooter: true,
    headerTemplate: EMPTY_PLAYWRIGHT_HEADER_TEMPLATE,
    footerTemplate: buildPlaywrightFooterTemplate(payload.company),
  });

  const covers = payload.coverPdfBuffers ?? [];
  const datasheets = payload.datasheetPdfBuffers ?? [];
  if (covers.length === 0 && datasheets.length === 0) {
    return bodyPdf;
  }

  return mergePdfsNormalizedToA4([...covers, bodyPdf, ...datasheets]);
}
