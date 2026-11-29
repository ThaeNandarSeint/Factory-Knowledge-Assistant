import { createWriteStream } from 'node:fs';
import PDFDocument from 'pdfkit';
import { parseBlocks, parseInline, stripInline, type Block } from './markdown.js';

type Doc = PDFKit.PDFDocument;

export interface PdfMeta {
  id: string;
  name: string;
  revision: string;
  effective: string;
  owner: string;
  appliesTo: string;
  keywords: string[];
}

const FONT = 'Helvetica';
const FONT_BOLD = 'Helvetica-Bold';
const BODY_SIZE = 10.5;
const TABLE_SIZE = 9;
const MARGIN = { top: 72, bottom: 72, left: 64, right: 64 };

/**
 * The 14 standard PDF fonts only cover WinAnsi. Map the few non-WinAnsi characters our
 * docs use to ASCII so text extraction (and citations) see exactly what is printed.
 */
const REPLACEMENTS: Record<string, string> = {
  '≤': '<=',
  '≥': '>=',
  '→': '->',
  Ω: ' Ohm',
  '²': '2',
};
export function toWinAnsi(text: string): string {
  return text.replace(/[≤≥→Ω²]/g, (c) => REPLACEMENTS[c] ?? c);
}

const contentWidth = (doc: Doc): number => doc.page.width - MARGIN.left - MARGIN.right;
const bottomLimit = (doc: Doc): number => doc.page.height - MARGIN.bottom;

function ensureSpace(doc: Doc, height: number): void {
  if (doc.y + height > bottomLimit(doc)) doc.addPage();
}

/** Writes inline-bold text starting at (x, y) and wrapping within `width`. */
function richText(doc: Doc, text: string, x: number, y: number, width: number, size: number): void {
  const spans = parseInline(toWinAnsi(text));
  spans.forEach((span, i) => {
    doc.font(span.bold ? FONT_BOLD : FONT).fontSize(size);
    const opts = { width, continued: i < spans.length - 1, lineGap: 2 };
    if (i === 0) doc.text(span.text, x, y, opts);
    else doc.text(span.text, opts);
  });
}

function renderHeading(doc: Doc, level: number, text: string): void {
  const size = level <= 2 ? 13 : 11;
  ensureSpace(doc, size * 4); // keep heading with at least a couple of body lines
  doc.moveDown(level <= 2 ? 0.8 : 0.5);
  doc
    .font(FONT_BOLD)
    .fontSize(size)
    .fillColor('#1f3a5f')
    .text(toWinAnsi(stripInline(text)), MARGIN.left, doc.y, {
      width: contentWidth(doc),
    });
  doc.fillColor('black').moveDown(0.3);
}

function renderParagraph(doc: Doc, text: string): void {
  richText(doc, text, MARGIN.left, doc.y, contentWidth(doc), BODY_SIZE);
  doc.moveDown(0.6);
}

function renderList(doc: Doc, ordered: boolean, items: readonly string[]): void {
  const indent = 18;
  items.forEach((item, i) => {
    ensureSpace(doc, BODY_SIZE * 2);
    const y = doc.y;
    doc
      .font(FONT)
      .fontSize(BODY_SIZE)
      .text(ordered ? `${i + 1}.` : '•', MARGIN.left + 2, y, { width: indent });
    richText(doc, item, MARGIN.left + indent, y, contentWidth(doc) - indent, BODY_SIZE);
    doc.moveDown(0.25);
  });
  doc.moveDown(0.4);
}

function columnWidths(doc: Doc, header: readonly string[], rows: readonly string[][]): number[] {
  const total = contentWidth(doc);
  const lengths = header.map((h, ci) =>
    Math.min(60, Math.max(h.length, ...rows.map((r) => stripInline(r[ci] ?? '').length))),
  );
  const sum = lengths.reduce((a, b) => a + b, 0) || 1;
  return lengths
    .map((l) => Math.max(50, (l / sum) * total))
    .map((w, _, all) => (w * total) / all.reduce((a, b) => a + b, 0));
}

function renderTable(doc: Doc, header: readonly string[], rows: readonly string[][]): void {
  const widths = columnWidths(doc, header, rows);
  const pad = 4;

  const rowHeight = (cells: readonly string[], bold: boolean): number => {
    doc.font(bold ? FONT_BOLD : FONT).fontSize(TABLE_SIZE);
    return (
      Math.max(
        ...cells.map((c, ci) =>
          doc.heightOfString(toWinAnsi(stripInline(c)), { width: (widths[ci] ?? 50) - 2 * pad }),
        ),
      ) +
      2 * pad
    );
  };

  const drawRow = (cells: readonly string[], isHeader: boolean): void => {
    const h = rowHeight(cells, isHeader);
    if (doc.y + h > bottomLimit(doc)) {
      doc.addPage();
      if (!isHeader) drawRow(header, true); // repeat header on the new page
    }
    const y = doc.y;
    let x = MARGIN.left;
    if (isHeader) doc.rect(x, y, contentWidth(doc), h).fill('#e8edf3').fillColor('black');
    cells.forEach((cell, ci) => {
      const w = widths[ci] ?? 50;
      doc.font(isHeader ? FONT_BOLD : FONT).fontSize(TABLE_SIZE);
      doc.text(toWinAnsi(stripInline(cell)), x + pad, y + pad, { width: w - 2 * pad });
      doc.rect(x, y, w, h).lineWidth(0.5).strokeColor('#9aa7b5').stroke();
      x += w;
    });
    doc.x = MARGIN.left;
    doc.y = y + h;
  };

  ensureSpace(doc, rowHeight(header, true) * 2);
  drawRow(header, true);
  rows.forEach((r) => drawRow(r, false));
  doc.moveDown(0.8);
}

function renderBlock(doc: Doc, block: Block): void {
  switch (block.kind) {
    case 'heading':
      return renderHeading(doc, block.level, block.text);
    case 'paragraph':
      return renderParagraph(doc, block.text);
    case 'list':
      return renderList(doc, block.ordered, block.items);
    case 'table':
      return renderTable(doc, block.header, block.rows);
  }
}

function renderTitleBlock(doc: Doc, meta: PdfMeta): void {
  doc.font(FONT_BOLD).fontSize(18).fillColor('#1f3a5f').text(meta.id, MARGIN.left, MARGIN.top);
  doc.fontSize(15).text(toWinAnsi(meta.name)).fillColor('black').moveDown(0.6);
  renderTable(
    doc,
    ['Field', 'Value'],
    [
      ['Document', meta.id],
      ['Revision', meta.revision],
      ['Effective', meta.effective],
      ['Owner', meta.owner],
      ['Applies to', meta.appliesTo],
    ],
  );
  doc
    .font('Helvetica-Oblique')
    .fontSize(9)
    .fillColor('#a33')
    .text('SYNTHETIC DOCUMENT - generated for a software demo. Not a real procedure.', {
      width: contentWidth(doc),
    })
    .fillColor('black')
    .moveDown(0.5);
}

/** Running header + "Page N of M" footer, drawn after layout so M is known. */
function stampPages(doc: Doc, meta: PdfMeta): void {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    const savedBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // allow writing inside the bottom margin
    const w = contentWidth(doc);
    doc.font(FONT).fontSize(8).fillColor('#555');
    doc.text(`${meta.id}  Rev ${meta.revision}`, MARGIN.left, 36, {
      width: w / 2,
      lineBreak: false,
    });
    doc.text(toWinAnsi(meta.name), MARGIN.left + w / 2, 36, {
      width: w / 2,
      align: 'right',
      lineBreak: false,
    });
    doc.text('Synthetic demo document', MARGIN.left, doc.page.height - 44, {
      width: w / 2,
      lineBreak: false,
    });
    doc.text(`Page ${i + 1} of ${range.count}`, MARGIN.left + w / 2, doc.page.height - 44, {
      width: w / 2,
      align: 'right',
      lineBreak: false,
    });
    doc.page.margins.bottom = savedBottom;
  }
  doc.fillColor('black');
}

/** Renders Markdown to a PDF file and resolves with the page count. */
export async function renderPdf(markdown: string, meta: PdfMeta, outPath: string): Promise<number> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: MARGIN,
    bufferPages: true,
    info: {
      Title: `${meta.id} ${meta.name}`,
      Subject: meta.appliesTo,
      Keywords: meta.keywords.join(', '),
      Author: 'Factory Knowledge Assistant (synthetic)',
      // Fixed date keeps output byte-stable across runs.
      CreationDate: new Date(`${meta.effective}T00:00:00Z`),
    },
  });
  const stream = createWriteStream(outPath);
  const done = new Promise<void>((resolve, reject) => {
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
  doc.pipe(stream);

  renderTitleBlock(doc, meta);
  for (const block of parseBlocks(markdown)) renderBlock(doc, block);
  const pages = doc.bufferedPageRange().count;
  stampPages(doc, meta);
  doc.end();
  await done;
  return pages;
}
