/**
 * Minimal Markdown for chat answers (no dependency): headings, paragraphs, bullet and numbered
 * lists, pipe tables, **bold**, *italic* / _italic_, `code`, and [citations]. Anything else
 * renders as plain text, which is also what happens to half-streamed syntax.
 */

export type Inline =
  | { kind: 'text'; value: string }
  | { kind: 'bold'; value: string }
  | { kind: 'italic'; value: string }
  | { kind: 'code'; value: string }
  | { kind: 'cite'; value: string };

export type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'table'; header: string[]; rows: string[][] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^(#{1,4})\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_SEP = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/;

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      blocks.push({ kind: 'heading', level: h[1]?.length ?? 1, text: h[2] ?? '' });
      i += 1;
      continue;
    }
    if (TABLE_ROW.test(line) && TABLE_SEP.test(lines[i + 1] ?? '')) {
      const header = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? '')) rows.push(cells(lines[i++] ?? ''));
      blocks.push({ kind: 'table', header, rows });
      continue;
    }
    const ordered = NUMBERED.test(line);
    if (ordered || BULLET.test(line)) {
      const pattern = ordered ? NUMBERED : BULLET;
      const items: string[] = [];
      while (i < lines.length) {
        const m = pattern.exec(lines[i] ?? '');
        if (m) {
          items.push(m[1] ?? '');
        } else if (
          (lines[i] ?? '').startsWith('  ') &&
          items.length > 0 &&
          (lines[i] ?? '').trim()
        ) {
          items[items.length - 1] += ` ${(lines[i] ?? '').trim()}`; // wrapped continuation line
        } else {
          break;
        }
        i += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length) {
      const l = lines[i] ?? '';
      if (!l.trim() || HEADING.test(l) || BULLET.test(l) || NUMBERED.test(l) || TABLE_ROW.test(l))
        break;
      para.push(l.trim());
      i += 1;
    }
    blocks.push({ kind: 'paragraph', text: para.join(' ') });
  }
  return blocks;
}

/** [Title, p. 2] / [Title, pp. 1–2] / [Title, § Section] — the formats the API produces. */
export const looksLikeCitation = (label: string): boolean => /,\s*(pp?\.\s*\d|§)/.test(label);

const INLINE =
  /\*\*(.+?)\*\*|`([^`]+)`|\[([^[\]\n]{3,200})\]|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g;

export function parseInline(
  text: string,
  isCitation: (label: string) => boolean = looksLikeCitation,
): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  const pushText = (value: string): void => {
    if (!value) return;
    const prev = out[out.length - 1];
    if (prev?.kind === 'text') prev.value += value;
    else out.push({ kind: 'text', value });
  };
  for (const m of text.matchAll(INLINE)) {
    const index = m.index ?? 0;
    pushText(text.slice(last, index));
    if (m[1] !== undefined) out.push({ kind: 'bold', value: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'code', value: m[2] });
    else if (m[3] !== undefined) {
      if (isCitation(m[3])) out.push({ kind: 'cite', value: m[3] });
      else pushText(m[0]);
    } else out.push({ kind: 'italic', value: m[4] ?? m[5] ?? '' });
    last = index + m[0].length;
  }
  pushText(text.slice(last));
  return out;
}
