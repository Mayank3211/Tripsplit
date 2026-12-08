import { describe, expect, it } from 'vitest';
import { groupPacking, summarizePacking, type PackingItemLike } from '@/domain/packing';

const item = (over: Partial<PackingItemLike> = {}): PackingItemLike => ({
  id: 'i1',
  title: 'Passport',
  category: 'documents',
  isPacked: false,
  assignedMemberId: null,
  createdAt: '2026-12-01T10:00:00Z',
  ...over,
});

describe('summarizePacking', () => {
  it('handles an empty list', () => {
    const progress = summarizePacking([]);
    expect(progress).toMatchObject({ total: 0, packed: 0, percent: 0 });
    expect(progress.byCategory.clothing).toEqual({ total: 0, packed: 0 });
  });

  it('counts overall and per category', () => {
    const progress = summarizePacking([
      item({ id: 'a', category: 'documents', isPacked: true }),
      item({ id: 'b', category: 'documents' }),
      item({ id: 'c', category: 'clothing', isPacked: true }),
      item({ id: 'd', category: 'clothing' }),
      item({ id: 'e', category: 'clothing' }),
      item({ id: 'f', category: 'medicines' }),
    ]);
    expect(progress.total).toBe(6);
    expect(progress.packed).toBe(2);
    expect(progress.byCategory.documents).toEqual({ total: 2, packed: 1 });
    expect(progress.byCategory.clothing).toEqual({ total: 3, packed: 1 });
    expect(progress.byCategory.medicines).toEqual({ total: 1, packed: 0 });
  });

  it('floors the percentage so it never claims completion early', () => {
    expect(summarizePacking([item({ isPacked: true }), item({ id: 'x' }), item({ id: 'y' })]).percent).toBe(33);
  });

  it('reports 100 only when everything is packed', () => {
    expect(summarizePacking([item({ isPacked: true }), item({ id: 'x', isPacked: true })]).percent).toBe(100);
  });
});

describe('groupPacking', () => {
  const items = [
    item({ id: 'b', category: 'clothing', title: 'Socks', createdAt: '2026-12-02T00:00:00Z' }),
    item({ id: 'a', category: 'documents', title: 'Tickets', isPacked: true, createdAt: '2026-12-01T00:00:00Z' }),
    item({ id: 'c', category: 'clothing', title: 'Jacket', createdAt: '2026-12-01T00:00:00Z' }),
    item({ id: 'd', category: 'documents', title: 'Passport', createdAt: '2026-12-03T00:00:00Z' }),
  ];

  it('uses the fixed category order and drops empty groups', () => {
    const groups = groupPacking(items);
    expect(groups.map((g) => g.category)).toEqual(['clothing', 'documents']);
  });

  it('puts unpacked items before packed ones, then oldest first', () => {
    const groups = groupPacking(items);
    expect(groups[0].items.map((i) => i.title)).toEqual(['Jacket', 'Socks']);
    expect(groups[1].items.map((i) => i.title)).toEqual(['Passport', 'Tickets']);
  });

  it('filters to-do and packed', () => {
    expect(groupPacking(items, 'todo').flatMap((g) => g.items.map((i) => i.id)).sort()).toEqual([
      'b', 'c', 'd',
    ]);
    expect(groupPacking(items, 'packed').flatMap((g) => g.items.map((i) => i.id))).toEqual(['a']);
  });
});
