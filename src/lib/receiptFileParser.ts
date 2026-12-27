import type { ParsedReceiptVerificationQuery } from './receiptSecurity';

export interface ExtractedReceiptFileData {
  fileName: string;
  fileKind: 'image' | 'pdf';
  qrDecoded: boolean;
  queryInput: string;
  claimedOverrides?: Partial<ParsedReceiptVerificationQuery>;
  detectedSummary: string;
  parseFailure?: string;
}

const RECEIPT_NO_REGEX = /\b(SA-(?:DEMO-|STMT-|STD-|LN-)?\d{4,}-\d{4,}|RCP-\d{6,}-\d{3,})\b/i;
const MEMBER_ID_REGEX = /\b(SA-MEM-[A-Z0-9-]+)\b/i;

function cleanLabelValue(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * Extract structured receipt fields from text lines rendered inside a Success Allies Receipt PDF.
 * Used to cross-check visible PDF values against the QR payload and the authoritative ledger so
 * visually edited PDFs (altered KES amount, member name, or reference) are detected immediately.
 */
export function parseReceiptTextLines(rawLines: string[]): Partial<ParsedReceiptVerificationQuery> {
  const lines = rawLines.map(cleanLabelValue).filter(Boolean);
  const fullText = lines.join('\n');
  const result: Partial<ParsedReceiptVerificationQuery> = {};

  const receiptMatch = fullText.match(RECEIPT_NO_REGEX);
  if (receiptMatch) {
    result.receiptNumber = receiptMatch[1].toUpperCase();
  }

  const midMatch = fullText.match(MEMBER_ID_REGEX);
  if (midMatch) {
    result.claimedMemberCode = midMatch[1].toUpperCase();
  }

  const nextNonEmpty = (idx: number): string => {
    for (let j = idx + 1; j < Math.min(lines.length, idx + 3); j += 1) {
      const candidate = lines[j];
      if (candidate) return candidate;
    }
    return '';
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const upper = line.toUpperCase();

    if (!result.receiptNumber && (upper === 'RECEIPT NUMBER' || upper === 'DISBURSEMENT RECEIPT NUMBER')) {
      const v = nextNonEmpty(i);
      if (v && !v.toUpperCase().includes('DATE')) result.receiptNumber = v.toUpperCase();
    } else if (!result.claimedMemberName && (upper === 'MEMBER NAME' || upper === 'BORROWER FULL NAME')) {
      const v = nextNonEmpty(i);
      if (v && !v.toUpperCase().includes('MEMBER ID')) result.claimedMemberName = v;
    } else if (!result.claimedMemberCode && upper === 'MEMBER ID') {
      const v = nextNonEmpty(i);
      if (v && !v.toUpperCase().includes('PAYMENT') && !v.toUpperCase().includes('LOAN')) result.claimedMemberCode = v.toUpperCase();
    } else if (!result.claimedCategory && upper === 'PAYMENT CATEGORY') {
      const v = nextNonEmpty(i);
      if (v && !v.toUpperCase().includes('PAYMENT METHOD')) result.claimedCategory = v;
    } else if (
      !result.claimedTxId &&
      (upper === 'M-PESA TRANSACTION REFERENCE' ||
        upper === 'M-PESA TRANSACTION CODE' ||
        upper === 'PAYOUT REFERENCE CODE')
    ) {
      const v = nextNonEmpty(i);
      if (v && !v.toUpperCase().includes('PAYMENT STATUS') && !v.toUpperCase().includes('AMOUNT') && !v.toUpperCase().includes('DISBURSEMENT STATUS')) {
        result.claimedTxId = v.toUpperCase();
      }
    } else if (upper === 'AMOUNT RECEIVED' || upper === 'AMOUNT DISBURSED') {
      const amtLine = nextNonEmpty(i);
      const amtMatch = amtLine.match(/(?:KSh|KES)?\s*([\d,]+(?:\.\d{1,2})?)/i);
      if (amtMatch) {
        const num = Number(amtMatch[1].replace(/,/g, ''));
        if (!Number.isNaN(num) && num > 0) {
          result.claimedAmountKes = num;
        }
      }
    }
  }

  if (result.claimedAmountKes === undefined) {
    const globalAmt = fullText.match(/KSh\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (globalAmt) {
      const num = Number(globalAmt[1].replace(/,/g, ''));
      if (!Number.isNaN(num) && num > 0) {
        result.claimedAmountKes = num;
      }
    }
  }

  return result;
}

function tryJsQrOnRegion(
  jsQR: (data: Uint8ClampedArray, width: number, height: number, options?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' }) => { data: string } | null,
  sourceCanvas: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  targetMinDim = 640
): string | null {
  if (sw < 16 || sh < 16) return null;
  const scale = Math.max(1, Math.min(3, targetMinDim / Math.min(sw, sh)));
  const outW = Math.round(sw * scale);
  const outH = Math.round(sh * scale);
  const work = document.createElement('canvas');
  work.width = outW;
  work.height = outH;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
  const imgData = ctx.getImageData(0, 0, outW, outH);
  const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return decoded?.data?.trim() || null;
}

/**
 * Scan full image and targeted QR sub-quadrants (especially bottom-left where official
 * Success Allies receipts place the QR verification square) so compressed screenshots
 * and full-page receipts decode reliably.
 */
export async function scanQrFromCanvasMultiPass(canvas: HTMLCanvasElement): Promise<string | null> {
  const mod = await import('jsqr');
  const jsQR = mod.default;
  const w = canvas.width;
  const h = canvas.height;
  if (!w || !h) return null;

  // Pass 1: Full canvas
  const full = tryJsQrOnRegion(jsQR, canvas, 0, 0, w, h, Math.max(w, h));
  if (full) return full;

  // Pass 2: Upscaled full canvas
  if (Math.min(w, h) < 1100) {
    const upscaled = tryJsQrOnRegion(jsQR, canvas, 0, 0, w, h, 1200);
    if (upscaled) return upscaled;
  }

  // Pass 3: Bottom-left quadrant (where official Success Allies receipt renders QR code)
  const bl = tryJsQrOnRegion(
    jsQR,
    canvas,
    0,
    Math.floor(h * 0.45),
    Math.ceil(w * 0.6),
    Math.ceil(h * 0.55),
    720
  );
  if (bl) return bl;

  // Pass 4: Entire lower half
  const bottomHalf = tryJsQrOnRegion(
    jsQR,
    canvas,
    0,
    Math.floor(h * 0.45),
    w,
    Math.ceil(h * 0.55),
    900
  );
  if (bottomHalf) return bottomHalf;

  return null;
}

async function renderImageFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0);
      return canvas;
    }
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid image file.'));
    el.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Unable to initialize canvas for image verification.');
  ctx.drawImage(img, 0, 0);
  return canvas;
}

export async function extractReceiptPayloadFromFile(file: File): Promise<ExtractedReceiptFileData> {
  const name = file.name || 'uploaded-receipt';
  const isPdf =
    file.type === 'application/pdf' || name.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    try {
      const [buffer, pdfjsLib, workerModule] = await Promise.all([
        file.arrayBuffer(),
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      if (workerModule?.default) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      }

      const loadingTask = pdfjsLib.getDocument({ data: buffer });
      const pdfDoc = await loadingTask.promise;
      const page = await pdfDoc.getPage(1);

      const viewport = page.getViewport({ scale: 2.6 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let qrPayload: string | null = null;
      if (ctx) {
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        qrPayload = await scanQrFromCanvasMultiPass(canvas);
      }

      const textContent = await page.getTextContent();
      const rawLines: string[] = [];
      let currentLine = '';
      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const text = item.str || '';
        currentLine += text;
        if (item.hasEOL) {
          if (currentLine.trim()) rawLines.push(currentLine.trim());
          currentLine = '';
        } else {
          currentLine += ' ';
        }
      }
      if (currentLine.trim()) rawLines.push(currentLine.trim());

      const textOverrides = parseReceiptTextLines(rawLines);
      if (!qrPayload && !textOverrides.receiptNumber) {
        return {
          fileName: name,
          fileKind: 'pdf',
          qrDecoded: false,
          queryInput: '',
          detectedSummary: 'No official Success Allies receipt number or QR code found in this PDF.',
          parseFailure:
            'No valid Success Allies receipt QR code or receipt number was found in the uploaded PDF.',
        };
      }

      const queryInput = qrPayload || textOverrides.receiptNumber || '';
      return {
        fileName: name,
        fileKind: 'pdf',
        qrDecoded: Boolean(qrPayload),
        queryInput,
        claimedOverrides: Object.keys(textOverrides).length > 0 ? textOverrides : undefined,
        detectedSummary: qrPayload
          ? `Decoded PDF QR + receipt fields${textOverrides.receiptNumber ? ` (${textOverrides.receiptNumber})` : ''}`
          : `Extracted receipt number ${textOverrides.receiptNumber} from PDF text`,
      };
    } catch {
      return {
        fileName: name,
        fileKind: 'pdf',
        qrDecoded: false,
        queryInput: '',
        detectedSummary: 'Could not read this PDF as an official receipt.',
        parseFailure: 'The uploaded PDF could not be decoded as an official Success Allies receipt.',
      };
    }
  }

  // Image / Screenshot upload
  try {
    const canvas = await renderImageFileToCanvas(file);
    const qrPayload = await scanQrFromCanvasMultiPass(canvas);
    if (!qrPayload) {
      return {
        fileName: name,
        fileKind: 'image',
        qrDecoded: false,
        queryInput: '',
        detectedSummary: 'No readable Success Allies QR code detected in the uploaded image.',
        parseFailure:
          'No authentic Success Allies QR verification code was found in this image. Suspect counterfeit or incomplete screenshot.',
      };
    }

    return {
      fileName: name,
      fileKind: 'image',
      qrDecoded: true,
      queryInput: qrPayload,
      detectedSummary: `Decoded QR payload from image (${name})`,
    };
  } catch {
    return {
      fileName: name,
      fileKind: 'image',
      qrDecoded: false,
      queryInput: '',
      detectedSummary: 'Unsupported or unreadable receipt image file.',
      parseFailure: 'The uploaded file could not be opened as a valid receipt image.',
    };
  }
}
