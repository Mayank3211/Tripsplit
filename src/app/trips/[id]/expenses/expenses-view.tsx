'use client';

import { useMemo, useState } from 'react';
import { formatInTimeZone } from 'date-fns-tz';
import { Plus, ReceiptText, TriangleAlert } from 'lucide-react';
import { Avatar, Badge, Button, Card, EmptyState } from '@/components/ui';
import { formatPaise } from '@/domain/money';
import { formatDayLabel } from '@/lib/format';
import { CATEGORIES, ExpenseSheet, type SheetExpense, type SheetMember } from './expense-sheet';

export function ExpensesView({
  tripId,
  expenses,
  members,
  timezone,
  currency,
  isAdmin,
  closed,
  viewerId,
}: {
  tripId: string;
  expenses: SheetExpense[];
  members: SheetMember[];
  timezone: string;
  currency: string;
  isAdmin: boolean;
  closed: boolean;
  viewerId: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SheetExpense | null>(null);

  const nameById = useMemo(
    () => new Map(members.map((m) => [m.id, m.name])),
    [members],
  );

  const total = expenses.reduce((sum, e) => sum + BigInt(e.amount), 0n);

  const groups = useMemo(() => {
    const map = new Map<string, SheetExpense[]>();
    for (const expense of expenses) {
      const day = formatInTimeZone(new Date(expense.expenseAt), timezone, 'yyyy-MM-dd');
      const list = map.get(day) ?? [];
      list.push(expense);
      map.set(day, list);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [expenses, timezone]);

  const hasPlaceholderShares = expenses.some((expense) =>
    expense.shares.some((share) => members.find((m) => m.id === share.memberId)?.type === 'placeholder'),
  );

  function openNew() {
    setEditing(null);
    setOpen(true);
  }

  function openEdit(expense: SheetExpense) {
    setEditing(expense);
    setOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-white">Expenses</h2>
          <p className="text-sm text-slate-400">
            {formatPaise(total, currency)} across {expenses.length} record
            {expenses.length === 1 ? '' : 's'}
          </p>
        </div>
        <Button size="sm" onClick={openNew} disabled={closed}>
          <Plus className="h-4 w-4" /> Add
        </Button>
      </div>

      {hasPlaceholderShares ? (
        <p className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-xs leading-relaxed text-amber-200/80">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Some expenses include placeholder members. Their shares stay attached until someone claims
          the name.
        </p>
      ) : null}

      {expenses.length === 0 ? (
        <EmptyState
          icon={<ReceiptText className="h-7 w-7" />}
          title="No expenses yet"
          description="Add the first one — the split preview updates before anything is written to the database."
          action={
            <Button className="mt-1" onClick={openNew} disabled={closed}>
              <Plus className="h-4 w-4" /> Add expense
            </Button>
          }
        />
      ) : null}

      {groups.map(([day, items]) => (
        <div key={day} className="space-y-2">
          <div className="flex items-center gap-2 pt-1">
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">
              {formatDayLabel(day)}
            </h3>
            <span className="h-px flex-1 bg-white/10" />
            <span className="text-xs tabular-nums text-slate-500">
              {formatPaise(
                items.reduce((sum, e) => sum + BigInt(e.amount), 0n),
                currency,
              )}
            </span>
          </div>

          {items.map((expense) => {
            const meta = CATEGORIES.find((c) => c.value === expense.category) ?? CATEGORIES[5];
            const Icon = meta.icon;
            const participantCount = expense.shares.length;
            const overridden = expense.shares.some((s) => s.reason !== 'auto');
            return (
              <button
                key={expense.id}
                type="button"
                onClick={() => openEdit(expense)}
                className="block w-full text-left"
              >
                <Card className="flex items-center gap-3 p-3.5 transition hover:border-emerald-400/30 hover:bg-white/[0.06]">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/5 text-emerald-300">
                    <Icon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-sm font-medium text-white">{expense.title}</p>
                      {expense.isFixed ? <Badge variant="muted">fixed</Badge> : null}
                      {overridden ? <Badge variant="warning">override</Badge> : null}
                    </div>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                      <Avatar name={nameById.get(expense.paidBy) ?? '?'} className="h-4 w-4 text-[9px]" />
                      {nameById.get(expense.paidBy) ?? 'Unknown'} paid ·{' '}
                      {expense.splitType === 'equal' ? 'equally' : 'exact'} · {participantCount}{' '}
                      {participantCount === 1 ? 'person' : 'people'}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold tabular-nums text-white">
                      {formatPaise(BigInt(expense.amount), currency)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {formatInTimeZone(new Date(expense.expenseAt), timezone, 'h:mm a')}
                    </p>
                  </div>
                </Card>
              </button>
            );
          })}
        </div>
      ))}

      {open ? (
        <ExpenseSheet
          key={editing?.id ?? 'new'}
          tripId={tripId}
          members={members}
          timezone={timezone}
          currency={currency}
          isAdmin={isAdmin}
          closed={closed}
          viewerId={viewerId}
          expense={editing}
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setEditing(null);
          }}
        />
      ) : null}
    </div>
  );
}
