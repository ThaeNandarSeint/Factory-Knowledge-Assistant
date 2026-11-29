import type { ParsedDocument, Segment } from '../types.js';

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const TABLE_SEPARATOR = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/;

/** Flat `key: value` front matter; values may be JSON-quoted. `null` becomes an empty string. */
export function parseFrontMatter(source: string): { data: Record<string, string>; body: string } {
  const match = FRONT_MATTER.exec(source);
  if (!match) return { data: {}, body: source };
  const data: Record<string, string> = {};
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value) as string;
      } catch {
        value = value.slice(1, -1);
      }
    }
    data[key] = value === 'null' ? '' : value;
  }
  return { data, body: source.slice(match[0].length) };
}

const stripInline = (s: string): string =>
  s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');

export function parseMarkdown(source: string): ParsedDocument {
  const { data, body } = parseFrontMatter(source);
  const segments: Segment[] = [];
  let inFence = false;

  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && (line.trim() === '' || TABLE_SEPARATOR.test(line))) continue;

    const heading = inFence ? null : HEADING.exec(line);
    if (heading) {
      segments.push({
        text: stripInline(heading[2] ?? ''),
        page: 1,
        // "# Title" is level 1; "##" sections are level 2, matching the PDF parser.
        headingLevel: Math.min(heading[1]?.length ?? 1, 3),
      });
    } else {
      segments.push({ text: stripInline(line.replace(/^>\s?/, '')).trim(), page: 1 });
    }
  }

  return { segments: segments.filter((s) => s.text.length > 0), pageCount: null, embedded: data };
}
