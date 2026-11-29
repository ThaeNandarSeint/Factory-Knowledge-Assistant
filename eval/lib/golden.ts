import { readFile } from 'node:fs/promises';
import { z } from 'zod';

export const CATEGORIES = ['docs', 'sql', 'mixed', 'unanswerable'] as const;
export type Category = (typeof CATEGORIES)[number];

const source = z.object({
  /** Document id prefix of the title, e.g. "SOP-ST4-001". */
  doc: z.string().min(3),
  /** Pages where the answer lives (PDF only). Omit when any page of the document counts. */
  pages: z.array(z.number().int().positive()).optional(),
});

const check = z.object({
  column: z.string(),
  kind: z.enum(['number', 'percent', 'text', 'date']),
});

export const goldenItemSchema = z
  .object({
    id: z.string().regex(/^[a-z]+-\d{2}$/),
    category: z.enum(CATEGORIES),
    question: z.string().min(10),
    expected_sources: z.array(source).min(1).optional(),
    ground_truth_sql: z.string().optional(),
    checks: z.array(check).min(1).optional(),
    notes: z.string().optional(),
  })
  .superRefine((item, ctx) => {
    const needsSources = item.category === 'docs' || item.category === 'mixed';
    const needsSql = item.category === 'sql' || item.category === 'mixed';
    if (needsSources && !item.expected_sources)
      ctx.addIssue({ code: 'custom', message: `${item.id}: expected_sources required` });
    if (needsSql && (!item.ground_truth_sql || !item.checks)) {
      ctx.addIssue({ code: 'custom', message: `${item.id}: ground_truth_sql and checks required` });
    }
  });

export type GoldenItem = z.infer<typeof goldenItemSchema>;
export type ExpectedSource = z.infer<typeof source>;
export type ValueCheck = z.infer<typeof check>;

export async function loadGolden(path: string): Promise<GoldenItem[]> {
  const lines = (await readFile(path, 'utf8')).split('\n').filter((l) => l.trim());
  const items = lines.map((line, i) => {
    try {
      return goldenItemSchema.parse(JSON.parse(line));
    } catch (err) {
      throw new Error(
        `golden.jsonl line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
  });
  const ids = new Set(items.map((i) => i.id));
  if (ids.size !== items.length) throw new Error('golden.jsonl has duplicate ids');
  return items;
}
