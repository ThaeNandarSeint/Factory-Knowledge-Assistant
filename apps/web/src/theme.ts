import { createTheme, type MantineColorsTuple } from '@mantine/core';

/** Safety amber: the one accent colour. Used with dark text (autoContrast), like floor signage. */
const signal: MantineColorsTuple = [
  '#fff6e8',
  '#ffeccf',
  '#fdd69e',
  '#fbbf68',
  '#f9ab3b',
  '#f89e1f',
  '#f7970f',
  '#dc8300',
  '#c47300',
  '#aa6200',
];

/** Graphite surfaces for dark mode: slightly cool, low saturation. */
const dark: MantineColorsTuple = [
  '#c9cbcf',
  '#a6a9ae',
  '#7e8289',
  '#5b5f66',
  '#3d4046',
  '#2c2f34',
  '#222428',
  '#1a1c1f',
  '#141517',
  '#0f1012',
];

export const MONO = 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace';

export const theme = createTheme({
  primaryColor: 'signal',
  primaryShade: { light: 6, dark: 5 },
  autoContrast: true,
  colors: { signal, dark },
  defaultRadius: 'md',
  fontFamily:
    'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  fontFamilyMonospace: MONO,
  headings: { fontWeight: '650' },
  cursorType: 'pointer',
});

/** Left-border colour per document type, derived from the id prefix in the title. */
export function docAccent(title: string): { color: string; kind: string } {
  if (/^SOP-/i.test(title)) return { color: 'blue', kind: 'SOP' };
  if (/^WI-/i.test(title)) return { color: 'teal', kind: 'Work instruction' };
  if (/^DR-/i.test(title)) return { color: 'orange', kind: 'Defect report' };
  return { color: 'gray', kind: 'Manual' };
}
