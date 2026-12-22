export async function extractTextFromUploadedFile(file: File): Promise<{
  text: string;
  sourceType: 'pdf' | 'text';
  pageCount?: number;
}> {
  const lower = file.name.toLowerCase();
  const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');

  if (!isPdf) {
    const raw = await file.text();
    return {
      text: raw.trim().slice(0, 24000),
      sourceType: 'text',
    };
  }

  const [pdfjsLib, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];
  const maxPages = Math.min(pdf.numPages, 40);

  for (let p = 1; p <= maxPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const lines = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .filter(Boolean)
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

    if (lines) {
      pageTexts.push(`# Page ${p}\n${lines}`);
    }
  }

  const combined = pageTexts.join('\n\n').trim().slice(0, 24000);
  if (!combined) {
    throw new Error(
      'No selectable text could be extracted from this PDF. If it is a scanned image PDF, please paste a text summary manually.'
    );
  }

  return {
    text: combined,
    sourceType: 'pdf',
    pageCount: pdf.numPages,
  };
}
