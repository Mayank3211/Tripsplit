import type { PackingCategory } from './types';

/**
 * Packing checklist logic. Pure: no React, no Supabase.
 * The database owns authorization and concurrency; this owns presentation
 * math (progress, grouping, ordering) so it can be tested exactly.
 */

export const PACKING_CATEGORIES: { value: PackingCategory; label: string }[] = [
  { value: 'clothing', label: 'Clothing' },
  { value: 'toiletries', label: 'Toiletries' },
  { value: 'documents', label: 'Documents' },
  { value: 'electronics', label: 'Electronics' },
  { value: 'medicines', label: 'Medicines' },
  { value: 'essentials', label: 'Essentials' },
];

export interface PackingItemLike {
  id: string;
  title: string;
  category: PackingCategory;
  isPacked: boolean;
  assignedMemberId: string | null;
  createdAt: string;
}

export interface CategoryProgress {
  total: number;
  packed: number;
}

export interface PackingProgress {
  total: number;
  packed: number;
  /** Integer 0–100, floored, so it never claims 100% early. */
  percent: number;
  byCategory: Record<PackingCategory, CategoryProgress>;
}

export function summarizePacking(items: PackingItemLike[]): PackingProgress {
  const byCategory = Object.fromEntries(
    PACKING_CATEGORIES.map(({ value }) => [value, { total: 0, packed: 0 }]),
  ) as Record<PackingCategory, CategoryProgress>;

  let packed = 0;
  for (const item of items) {
    const bucket = byCategory[item.category] ?? byCategory.essentials;
    bucket.total += 1;
    if (item.isPacked) {
      bucket.packed += 1;
      packed += 1;
    }
  }

  const total = items.length;
  return {
    total,
    packed,
    percent: total === 0 ? 0 : Math.floor((packed * 100) / total),
    byCategory,
  };
}

export type PackingFilter = 'all' | 'todo' | 'packed';

/**
 * Stable presentation order: category order from PACKING_CATEGORIES, unpacked
 * before packed, then creation time, then id.
 */
export function groupPacking(
  items: PackingItemLike[],
  filter: PackingFilter = 'all',
): { category: PackingCategory; label: string; items: PackingItemLike[] }[] {
  const visible = items.filter((item) =>
    filter === 'todo' ? !item.isPacked : filter === 'packed' ? item.isPacked : true,
  );

  return PACKING_CATEGORIES.map(({ value, label }) => ({
    category: value,
    label,
    items: visible
      .filter((item) => item.category === value)
      .sort((a, b) => {
        if (a.isPacked !== b.isPacked) return a.isPacked ? 1 : -1;
        if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
        return a.id.localeCompare(b.id);
      }),
  })).filter((group) => group.items.length > 0);
}
