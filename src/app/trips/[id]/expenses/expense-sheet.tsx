'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRightLeft,
  BedDouble,
  Coins,
  Loader2,
  MoreHorizontal,
  ShoppingBag,
  Ticket,
  TrainFront,
  Trash2,
  TriangleAlert,
  UtensilsCrossed,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Avatar,
  Button,
  Dialog,
  DialogContent,
  Field,
  Input,
  Select,
  Separator,
  Textarea,
} from '@/components/ui';
import { allocateEqual, resolveShares } from '@/domain/split';
import { compareForSplit, isWithinWindow } from '@/domain/eligibility';
import { formatPaise, paiseFromMajorUnits, paiseToMajorUnits } from '@/domain/money';
import { formatInTimeZone } from 'date-fns-tz';
import { fromZonedInputValue } from '@/lib/format';
import type {
  ExpenseCategory,
  InclusionReason,
  Member,
  SplitType,
} from '@/domain/types';
import { deleteExpense, saveExpense } from '@/server/actions';

export interface SheetShare {
  memberId: string;
  amount: string;
  reason: InclusionReason;
}

export interface SheetExpense {
  id: string;
  title: string;
  amount: string;
  category: ExpenseCategory;
  expenseAt: string;
  paidBy: string;
  splitType: SplitType;
  isFixed: boolean;
  notes: string | null;
  version: number;
  shares: SheetShare[];
}

export interface SheetMember {
  id: string;
  name: string;
  type: 'user' | 'placeholder';
  joinedAt: string | null;
  leftAt: string | null;
}

export const CATEGORIES: { value: ExpenseCategory; label: string; icon: typeof Coins }[] = [
  { value: 'stay', label: 'Stay', icon: BedDouble },
  { value: 'food', label: 'Food', icon: UtensilsCrossed },
  { value: 'transport', label: 'Transport', icon: TrainFront },
  { value: 'activities', label: 'Activities', icon: Ticket },
  { value: 'shopping', label: 'Shopping', icon: ShoppingBag },
  { value: 'other', label: 'Other', icon: MoreHorizontal },
];

interface Row {
  selected: boolean;
  amount: string;
  reason: InclusionReason;
}

function toMember(row: SheetMember): Member {
  return {
    id: row.id,
    displayName: row.name,
    memberType: row.type,
    role: 'member',
    joinedAt: row.joinedAt ? new Date(row.joinedAt) : null,
    leftAt: row.leftAt ? new Date(row.leftAt) : null,
  };
}

function localInput(iso: string, timezone: string): string {
  return formatInTimeZone(new Date(iso), timezone, "yyyy-MM-dd'T'HH:mm");
}

export function ExpenseSheet({
  tripId,
  members,
  timezone,
  currency,
  isAdmin,
  closed,
  viewerId,
  expense,
  open,
  onOpenChange,
}: {
  tripId: string;
  members: SheetMember[];
  timezone: string;
  currency: string;
  isAdmin: boolean;
  closed: boolean;
  viewerId: string | null;
  expense: SheetExpense | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [title, setTitle] = useState(expense?.title ?? '');
  const [amount, setAmount] = useState(
    expense ? paiseToMajorUnits(BigInt(expense.amount)) : '',
  );
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? 'food');
  const [expenseAt, setExpenseAt] = useState(
    expense ? localInput(expense.expenseAt, timezone) : localInput(new Date().toISOString(), timezone),
  );
  const [paidBy, setPaidBy] = useState<string>(expense?.paidBy ?? viewerId ?? members[0]?.id ?? '');
  const [splitType, setSplitType] = useState<SplitType>(expense?.splitType ?? 'equal');
  const [isFixed, setIsFixed] = useState(expense?.isFixed ?? false);
  const [notes, setNotes] = useState(expense?.notes ?? '');
  const [conflict, setConflict] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [rows, setRows] = useState<Record<string, Row>>(() => {
    const map: Record<string, Row> = {};
    if (expense) {
      for (const share of expense.shares) {
        map[share.memberId] = {
          selected: true,
          amount: paiseToMajorUnits(BigInt(share.amount)),
          reason: share.reason,
        };
      }
      for (const member of members) {
        if (!map[member.id]) {
          map[member.id] = { selected: false, amount: '', reason: 'auto' };
        }
      }
      return map;
    }
    const at = new Date();
    for (const member of members) {
      const eligible = isWithinWindow(toMember(member), at);
      map[member.id] = {
        selected: eligible,
        amount: '',
        reason: member.type === 'placeholder' ? 'assigned_placeholder' : 'auto',
      };
    }
    return map;
  });

  const amountPaise = paiseFromMajorUnits(amount);
  // datetime-local values are trip-local; interpret them in the trip timezone,
  // never in the browser's zone.
  const at = (() => {
    if (!expenseAt) return new Date();
    const parsed = fromZonedInputValue(expenseAt, timezone);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  })();

  const people = members.filter((m) => m.type === 'user');
  const placeholders = members.filter((m) => m.type === 'placeholder');

  const selected = useMemo(
    () =>
      members
        .filter((m) => rows[m.id]?.selected)
        .map(toMember)
        .sort(compareForSplit),
    [members, rows],
  );

  const preview = useMemo(() => {
    if (!amountPaise || amountPaise <= 0n || selected.length === 0) return null;
    if (splitType === 'equal') {
      const result = allocateEqual(
        amountPaise,
        selected.map((m) => m.id),
      );
      return result.ok ? result.value : null;
    }
    return selected.map((m) => ({
      memberId: m.id,
      sharePaise: paiseFromMajorUnits(rows[m.id]?.amount ?? '') ?? 0n,
    }));
  }, [amountPaise, selected, splitType, rows]);

  const previewMap = new Map((preview ?? []).map((p) => [p.memberId, p.sharePaise]));
  const exactTotal = (preview ?? []).reduce((sum, p) => sum + p.sharePaise, 0n);
  const exactDiff = amountPaise ? amountPaise - exactTotal : 0n;

  function toggle(member: SheetMember) {
    setRows((prev) => {
      const current = prev[member.id] ?? { selected: false, amount: '', reason: 'auto' };
      const nextSelected = !current.selected;
      return {
        ...prev,
        [member.id]: {
          ...current,
          selected: nextSelected,
          reason:
            member.type === 'placeholder' ? 'assigned_placeholder' : 'auto',
        },
      };
    });
  }

  function setRowAmount(memberId: string, value: string) {
    setRows((prev) => ({
      ...prev,
      [memberId]: {
        ...(prev[memberId] ?? { selected: true, reason: 'auto' }),
        amount: value,
        selected: true,
      },
    }));
  }

  function resetToEligible() {
    const next: Record<string, Row> = {};
    for (const member of members) {
      const eligible = isWithinWindow(toMember(member), at);
      next[member.id] = {
        selected: eligible,
        amount: '',
        reason: member.type === 'placeholder' ? 'assigned_placeholder' : 'auto',
      };
    }
    setRows(next);
  }

  function fillEqually() {
    if (!amountPaise || selected.length === 0) return;
    const result = allocateEqual(
      amountPaise,
      selected.map((m) => m.id),
    );
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setRows((prev) => {
      const next = { ...prev };
      for (const share of result.value) {
        next[share.memberId] = {
          selected: true,
          amount: paiseToMajorUnits(share.sharePaise),
          reason: prev[share.memberId]?.reason ?? 'auto',
        };
      }
      return next;
    });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Give the expense a title.');
      return;
    }
    if (!amountPaise || amountPaise <= 0n) {
      setError('Enter an amount greater than zero.');
      return;
    }
    if (selected.length === 0) {
      setError('Select at least one participant.');
      return;
    }

    const participants = selected.map((member) => {
      const outside = !isWithinWindow(member, at);
      const requested: InclusionReason =
        member.memberType === 'placeholder'
          ? 'assigned_placeholder'
          : outside
            ? 'override'
            : 'auto';
      return {
        memberId: member.id,
        requested,
        amountPaise:
          splitType === 'exact'
            ? (paiseFromMajorUnits(rows[member.id]?.amount ?? '') ?? 0n)
            : undefined,
      };
    });

    if (splitType === 'exact' && exactDiff !== 0n) {
      setError(
        exactDiff > 0n
          ? `${formatPaise(exactDiff, currency)} still unassigned.`
          : `Shares exceed the total by ${formatPaise(-exactDiff, currency)}.`,
      );
      return;
    }

    if (!isAdmin) {
      const needsAdmin = participants.filter(
        (p) => p.requested !== 'auto',
      );
      if (needsAdmin.length > 0) {
        setError(
          'Only a trip admin can include someone outside their window or assign a placeholder.',
        );
        return;
      }
    }

    const resolved = resolveShares({
      amountPaise,
      members: members.map(toMember),
      expenseAt: at,
      splitType,
      participants,
    });

    if (!resolved.ok) {
      setError(resolved.message);
      return;
    }

    startTransition(async () => {
      const result = await saveExpense({
        tripId,
        expenseId: expense?.id ?? null,
        expectedVersion: expense?.version ?? null,
        title,
        amountPaise: amountPaise.toString(),
        category,
        expenseAt: at.toISOString(),
        paidBy,
        splitType,
        isFixed,
        notes: notes || null,
        shares: resolved.value.shares.map((share) => ({
          memberId: share.memberId,
          sharePaise: share.sharePaise.toString(),
          inclusionReason: share.inclusionReason,
        })),
      });

      if (!result.ok) {
        if (result.code === 'EXPENSE_CONFLICT') {
          setConflict(result.data?.currentVersion ?? null);
          return;
        }
        setError(result.message ?? 'Could not save the expense.');
        return;
      }

      toast.success(expense ? 'Expense updated' : 'Expense added');
      onOpenChange(false);
      router.refresh();
    });
  }

  function remove() {
    if (!expense) return;
    if (!window.confirm('Delete this expense? This cannot be undone.')) return;
    startTransition(async () => {
      const result = await deleteExpense(expense.id, expense.version, tripId);
      if (!result.ok) {
        if (result.code === 'EXPENSE_CONFLICT') {
          setConflict(result.data?.currentVersion ?? null);
          return;
        }
        toast.error(result.message ?? 'Could not delete the expense.');
        return;
      }
      toast.success('Expense deleted');
      onOpenChange(false);
      router.refresh();
    });
  }

  // A closed trip is fully read-only: the database rejects writes anyway, so
  // don't let the form pretend it can save.
  const disabled = closed;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={expense ? 'Edit expense' : 'Add an expense'}
        description={`Times are in ${timezone}. Participants outside their window need an explicit override.`}
      >
        {conflict !== null ? (
          <div className="space-y-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
            <p className="flex items-center gap-2 text-sm font-medium text-amber-200">
              <TriangleAlert className="h-4 w-4" /> Someone edited this expense{conflict ? ` (now version ${conflict})` : ''}.
            </p>
            <p className="text-sm text-amber-100/80">
              TripSplit never overwrites a newer version. Reload to see their changes, then reapply
              yours.
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setConflict(null);
                  onOpenChange(false);
                  router.refresh();
                }}
              >
                Reload latest
              </Button>
              <Button variant="ghost" onClick={() => setConflict(null)}>
                Keep editing mine
              </Button>
            </div>
          </div>
        ) : null}

        <form onSubmit={submit} className="space-y-4">
          <Field label="What was it?" htmlFor="exp-title">
            <Input
              id="exp-title"
              value={title}
              placeholder="Dinner at Chokhi Dhani"
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Amount (${currency})`} htmlFor="exp-amount">
              <Input
                id="exp-amount"
                inputMode="decimal"
                placeholder="2400.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field label="Category" htmlFor="exp-category">
              <Select
                id="exp-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="When" htmlFor="exp-at" hint="Instant, not just a date.">
              <Input
                id="exp-at"
                type="datetime-local"
                value={expenseAt}
                onChange={(e) => setExpenseAt(e.target.value)}
              />
            </Field>
            <Field label="Paid by" htmlFor="exp-paid-by">
              <Select id="exp-paid-by" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.type === 'placeholder' ? ' (placeholder)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Split" htmlFor="exp-split">
              <Select
                id="exp-split"
                value={splitType}
                onChange={(e) => setSplitType(e.target.value as SplitType)}
              >
                <option value="equal">Equally</option>
                <option value="exact">Exact amounts</option>
              </Select>
            </Field>
            <label className="flex items-end gap-2 pb-3 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={isFixed}
                onChange={(e) => setIsFixed(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
              Fixed cost (whole group)
            </label>
          </div>

          <Separator />

          <div>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-white">
                <Users className="mr-1.5 inline h-4 w-4 text-slate-400" />
                Participants
              </p>
              <button
                type="button"
                onClick={resetToEligible}
                className="text-xs text-emerald-300 hover:underline"
              >
                Reset to eligible
              </button>
            </div>

            <div className="mt-2 space-y-1.5">
              {people.map((member) => {
                const row = rows[member.id] ?? { selected: false, amount: '', reason: 'auto' };
                const inside = isWithinWindow(toMember(member), at);
                const share = previewMap.get(member.id);
                return (
                  <div
                    key={member.id}
                    className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
                  >
                    <input
                      type="checkbox"
                      checked={row.selected}
                      onChange={() => toggle(member)}
                      disabled={!isAdmin && !inside && !row.selected}
                      title={
                        !isAdmin && !inside
                          ? 'Only an admin can include someone outside their window'
                          : undefined
                      }
                      className="h-4 w-4 accent-emerald-500 disabled:opacity-40"
                      aria-label={`Include ${member.name}`}
                    />
                    <Avatar name={member.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-200">{member.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {inside
                          ? 'inside participation window'
                          : member.joinedAt
                            ? 'outside window — explicit override'
                            : 'left before this time'}
                      </p>
                    </div>
                    {row.selected && splitType === 'exact' ? (
                      <Input
                        className="h-8 w-24 text-right text-sm"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={row.amount}
                        onChange={(e) => setRowAmount(member.id, e.target.value)}
                        aria-label={`${member.name} share`}
                      />
                    ) : row.selected && share !== undefined ? (
                      <span className="text-sm tabular-nums text-slate-300">
                        {formatPaise(share, currency)}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {placeholders.length > 0 ? (
              <div className="mt-3 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-amber-300">
                  Placeholders — explicit assignment only
                </p>
                <p className="mt-0.5 text-[11px] text-amber-200/70">
                  They are never part of an automatic split. Assign them only if they really shared
                  this cost.
                </p>
                <div className="mt-2 space-y-1.5">
                  {placeholders.map((member) => {
                    const row = rows[member.id] ?? {
                      selected: false,
                      amount: '',
                      reason: 'assigned_placeholder' as InclusionReason,
                    };
                    const share = previewMap.get(member.id);
                    return (
                      <div
                        key={member.id}
                        className="flex items-center gap-3 rounded-lg border border-white/10 bg-black/20 px-2.5 py-1.5"
                      >
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={() => toggle(member)}
                          disabled={!isAdmin && !row.selected}
                          title={
                            !isAdmin
                              ? 'Only an admin can assign a placeholder'
                              : undefined
                          }
                          className="h-4 w-4 accent-amber-500 disabled:opacity-40"
                          aria-label={`Assign ${member.name}`}
                        />
                        <Avatar name={member.name} />
                        <p className="flex-1 truncate text-sm text-slate-200">{member.name}</p>
                        {row.selected && splitType === 'exact' ? (
                          <Input
                            className="h-8 w-24 text-right text-sm"
                            inputMode="decimal"
                            placeholder="0.00"
                            value={row.amount}
                            onChange={(e) => setRowAmount(member.id, e.target.value)}
                            aria-label={`${member.name} share`}
                          />
                        ) : row.selected && share !== undefined ? (
                          <span className="text-sm tabular-nums text-slate-300">
                            {formatPaise(share, currency)}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          {splitType === 'exact' ? (
            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm">
              <button type="button" onClick={fillEqually} className="text-emerald-300 hover:underline">
                Fill equally
              </button>
              <span
                className={
                  exactDiff === 0n
                    ? 'text-emerald-300'
                    : 'text-amber-300'
                }
              >
                {exactDiff === 0n
                  ? 'Balanced'
                  : exactDiff > 0n
                    ? `${formatPaise(exactDiff, currency)} left`
                    : `${formatPaise(-exactDiff, currency)} over`}
              </span>
            </div>
          ) : null}

          <Field label="Notes" htmlFor="exp-notes">
            <Textarea
              id="exp-notes"
              value={notes}
              placeholder="Optional context for the group"
              maxLength={500}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>

          {error ? (
            <p className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
              {error}
            </p>
          ) : null}

          <div className="flex gap-2">
            {expense ? (
              <Button
                type="button"
                variant="ghost"
                className="text-rose-300 hover:bg-rose-500/10"
                onClick={remove}
                disabled={pending || closed}
                title={closed ? 'The trip is closed' : 'Delete expense'}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            ) : null}
            <Button type="button" variant="ghost" className="flex-1" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" disabled={pending || disabled}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {expense ? 'Save changes' : 'Add expense'}
            </Button>
          </div>

          {!expense && isAdmin ? (
            <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-slate-500">
              <ArrowRightLeft className="h-3 w-3" /> Adding a placeholder share? Toggle them under
              the amber section.
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  );
}
