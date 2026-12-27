import type { Tone } from '@/components/ui';

export const AVAILABILITY: { value: string; label: string; tone: Tone }[] = [
  { value: 'AVAILABLE_FOR_QUOTATION', label: 'Available for quotation', tone: 'ok' },
  { value: 'SUPPLIER_CONFIRMATION_REQUIRED', label: 'Supplier confirmation required', tone: 'info' },
  { value: 'TEMPORARILY_UNAVAILABLE', label: 'Temporarily unavailable', tone: 'warn' },
  { value: 'DISCONTINUED', label: 'Discontinued', tone: 'neutral' },
];
export const availabilityOf = (v: string) =>
  AVAILABILITY.find((a) => a.value === v) ?? { value: v, label: v, tone: 'neutral' as Tone };

export const SUPPLIER_AVAILABILITY: { value: string; label: string; tone: Tone }[] = [
  { value: 'CONFIRMED', label: 'Confirmed', tone: 'ok' },
  { value: 'UNCONFIRMED', label: 'Not confirmed', tone: 'info' },
  { value: 'UNAVAILABLE', label: 'Unavailable', tone: 'bad' },
];
export const supplierAvailabilityOf = (v: string) =>
  SUPPLIER_AVAILABILITY.find((a) => a.value === v) ?? { value: v, label: v, tone: 'neutral' as Tone };

export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR'];

export type CatNode = {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  sort: number;
  productCount: number;
  children: CatNode[];
};

/** Flattens the category tree into select options with indented labels. */
export function flatCategories(
  tree: CatNode[] | null | undefined,
  depth = 0,
): { id: string; label: string; depth: number; node: CatNode }[] {
  if (!tree) return [];
  return tree.flatMap((c) => [
    { id: c.id, label: `${'\u2003'.repeat(depth)}${c.name}`, depth, node: c },
    ...flatCategories(c.children, depth + 1),
  ]);
}

/** "Key: Value" lines ⇄ spec rows. */
export const specsToText = (specs: { key: string; value: string }[] | null | undefined) =>
  (specs ?? []).map((s) => `${s.key}: ${s.value}`).join('\n');
export const textToSpecs = (t: string) =>
  t
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(':');
      return i < 0 ? { key: l, value: '' } : { key: l.slice(0, i).trim(), value: l.slice(i + 1).trim() };
    })
    .filter((s) => s.key);

/** Margin chip: under the minimum is flagged, so a sale below cost is never missed. */
export function marginTone(margin: number | null | undefined, min: number): Tone {
  if (margin === null || margin === undefined) return 'neutral';
  if (margin < 0) return 'bad';
  if (margin < min) return 'warn';
  return 'ok';
}
