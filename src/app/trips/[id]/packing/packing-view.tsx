'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Backpack,
  Check,
  CheckCheck,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Avatar,
  Button,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
  Select,
} from '@/components/ui';
import {
  groupPacking,
  PACKING_CATEGORIES,
  summarizePacking,
  type PackingFilter,
} from '@/domain/packing';
import type { PackingCategory } from '@/domain/types';
import { useTripRealtime } from '@/lib/use-trip-realtime';
import { cn } from '@/lib/utils';
import {
  addPackingItem,
  deletePackingItem,
  togglePackingItem,
  updatePackingItem,
} from '@/server/actions';

export interface PackingMember {
  id: string;
  name: string;
  type: 'user' | 'placeholder';
  leftAt: string | null;
}

export interface PackingItemView {
  id: string;
  title: string;
  category: PackingCategory;
  assignedMemberId: string | null;
  isPacked: boolean;
  packedBy: string | null;
  packedAt: string | null;
  createdByMember: string;
  version: number;
  createdAt: string;
}

export function PackingView({
  tripId,
  closed,
  members,
  items,
}: {
  tripId: string;
  closed: boolean;
  viewerMemberId: string | null;
  members: PackingMember[];
  items: PackingItemView[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<PackingFilter>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<PackingItemView | null>(null);

  useTripRealtime(tripId, ['packing_items'], { enabled: !closed });

  const nameOf = useMemo(
    () => new Map(members.map((member) => [member.id, member.name])),
    [members],
  );

  const progress = summarizePacking(
    items.map((item) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      isPacked: item.isPacked,
      assignedMemberId: item.assignedMemberId,
      createdAt: item.createdAt,
    })),
  );

  const groups = groupPacking(
    items.map((item) => ({
      id: item.id,
      title: item.title,
      category: item.category,
      isPacked: item.isPacked,
      assignedMemberId: item.assignedMemberId,
      createdAt: item.createdAt,
    })),
    filter,
  );

  const itemById = new Map(items.map((item) => [item.id, item]));
  const assignable = members.filter((member) => !member.leftAt);

  function toggle(item: PackingItemView) {
    setBusyId(item.id);
    startTransition(async () => {
      const result = await togglePackingItem({
        tripId,
        itemId: item.id,
        packed: !item.isPacked,
        expectedVersion: item.version,
      });
      setBusyId(null);
      if (!result.ok) {
        if (result.code === 'PACKING_CONFLICT') {
          toast.error('Someone else changed this item. Showing the latest version.');
          router.refresh();
          return;
        }
        toast.error(result.message ?? 'Could not update the item.');
        return;
      }
      router.refresh();
    });
  }

  function remove(item: PackingItemView) {
    if (!window.confirm(`Delete “${item.title}”?`)) return;
    setBusyId(item.id);
    startTransition(async () => {
      const result = await deletePackingItem({
        tripId,
        itemId: item.id,
        expectedVersion: item.version,
      });
      setBusyId(null);
      if (!result.ok) {
        if (result.code === 'PACKING_CONFLICT') {
          toast.error('Someone else changed this item. Showing the latest version.');
          router.refresh();
          return;
        }
        toast.error(result.message ?? 'Could not delete the item.');
        return;
      }
      toast.success('Item deleted');
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-white">Packing</h2>
          <p className="text-sm text-slate-400">
            {progress.total === 0
              ? 'Nothing on the list yet.'
              : `${progress.packed} of ${progress.total} packed`}
          </p>
        </div>
        <Button size="sm" onClick={() => setAddOpen(true)} disabled={closed}>
          <Plus className="h-4 w-4" /> Add item
        </Button>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <Backpack className="h-3.5 w-3.5 text-emerald-300" /> Trip readiness
          </span>
          <span className="tabular-nums text-slate-300">{progress.percent}%</span>
        </div>
        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-[width] duration-300"
            style={{ width: `${progress.percent}%` }}
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
          {PACKING_CATEGORIES.filter(({ value }) => progress.byCategory[value].total > 0).map(
            ({ value, label }) => (
              <span key={value} className="tabular-nums">
                {label} {progress.byCategory[value].packed}/{progress.byCategory[value].total}
              </span>
            ),
          )}
        </div>
      </div>

      <div className="flex gap-1.5">
        {(
          [
            ['all', 'All'],
            ['todo', 'To pack'],
            ['packed', 'Packed'],
          ] as [PackingFilter, string][]
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={cn(
              'rounded-full border px-3 py-1 text-xs transition',
              filter === value
                ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
                : 'border-white/10 text-slate-400 hover:bg-white/5',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<Backpack className="h-7 w-7" />}
          title="The checklist is empty"
          description="Add the first item and everyone on the trip will see it. Items can be assigned to a member and ticked off together."
          action={
            <Button className="mt-1" onClick={() => setAddOpen(true)} disabled={closed}>
              <Plus className="h-4 w-4" /> Add item
            </Button>
          }
        />
      ) : groups.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-slate-500">
          Nothing in this filter.
        </p>
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <section key={group.category}>
              <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
                {group.label}
              </h3>
              <div className="space-y-1.5">
                {group.items.map((entry) => {
                  const item = itemById.get(entry.id);
                  if (!item) return null;
                  const busy = busyId === item.id && pending;
                  return (
                    <div
                      key={item.id}
                      className={cn(
                        'flex items-center gap-3 rounded-xl border px-3 py-2.5 transition',
                        item.isPacked
                          ? 'border-white/5 bg-white/[0.02]'
                          : 'border-white/10 bg-white/[0.04]',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => toggle(item)}
                        disabled={busy || closed}
                        className={cn(
                          'flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition',
                          item.isPacked
                            ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300'
                            : 'border-white/20 text-transparent hover:border-emerald-400/40',
                        )}
                        aria-label={item.isPacked ? `Unpack ${item.title}` : `Pack ${item.title}`}
                        title={closed ? 'The trip is closed' : item.isPacked ? 'Mark unpacked' : 'Mark packed'}
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-300" />
                        ) : item.isPacked ? (
                          <Check className="h-4 w-4" />
                        ) : null}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p
                          className={cn(
                            'truncate text-sm',
                            item.isPacked ? 'text-slate-500 line-through' : 'text-slate-100',
                          )}
                          title={item.title}
                        >
                          {item.title}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                          <span>added by {nameOf.get(item.createdByMember) ?? 'Unknown'}</span>
                          {item.isPacked && item.packedBy ? (
                            <span className="text-emerald-300/70">
                              · packed by {nameOf.get(item.packedBy) ?? 'Unknown'}
                            </span>
                          ) : null}
                        </p>
                      </div>

                      {item.assignedMemberId ? (
                        <span className="flex items-center gap-1 text-[11px] text-slate-400">
                          <Avatar
                            name={nameOf.get(item.assignedMemberId) ?? '?'}
                            className="h-5 w-5 text-[9px]"
                          />
                          <span className="hidden max-w-20 truncate sm:inline">
                            {nameOf.get(item.assignedMemberId)}
                          </span>
                        </span>
                      ) : null}

                      <div className="flex shrink-0 items-center">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => setEditing(item)}
                          disabled={busy || closed}
                          title="Edit item"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 hover:text-rose-300"
                          onClick={() => remove(item)}
                          disabled={busy || closed}
                          title="Delete item"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <PackingDialog
        key={`add-${addOpen}`}
        open={addOpen}
        onOpenChange={setAddOpen}
        tripId={tripId}
        item={null}
        members={assignable}
        onSaved={() => router.refresh()}
      />
      <PackingDialog
        key={`edit-${editing?.id ?? 'none'}`}
        open={Boolean(editing)}
        onOpenChange={(open) => (!open ? setEditing(null) : null)}
        tripId={tripId}
        item={editing}
        members={assignable}
        onSaved={() => router.refresh()}
      />
    </div>
  );
}

function PackingDialog({
  open,
  onOpenChange,
  tripId,
  item,
  members,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tripId: string;
  item: PackingItemView | null;
  members: PackingMember[];
  onSaved: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState(item?.title ?? '');
  const [category, setCategory] = useState<PackingCategory>(item?.category ?? 'essentials');
  const [assignee, setAssignee] = useState(item?.assignedMemberId ?? '');
  const [error, setError] = useState<string | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setError('Give the item a name.');
      return;
    }
    setError(null);

    startTransition(async () => {
      const result = item
        ? await updatePackingItem({
            tripId,
            itemId: item.id,
            title,
            category,
            assignedMemberId: assignee || null,
            expectedVersion: item.version,
          })
        : await addPackingItem({
            tripId,
            title,
            category,
            assignedMemberId: assignee || null,
          });

      if (!result.ok) {
        setError(
          result.code === 'PACKING_CONFLICT'
            ? 'Someone else changed this item. Close and reopen it to see the latest version.'
            : (result.message ?? 'Could not save the item.'),
        );
        return;
      }
      toast.success(item ? 'Item updated' : 'Item added');
      onOpenChange(false);
      onSaved();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={item ? 'Edit packing item' : 'Add packing item'}
        description="Everyone on the trip sees the same checklist."
      >
        <form onSubmit={submit} className="space-y-4">
          <Field label="Item" htmlFor="packing-title">
            <Input
              id="packing-title"
              value={title}
              placeholder="Passport, power bank, sunscreen…"
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category" htmlFor="packing-category">
              <Select
                id="packing-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as PackingCategory)}
              >
                {PACKING_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Assign to" htmlFor="packing-assignee" hint="Optional.">
              <Select
                id="packing-assignee"
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
              >
                <option value="">Anyone</option>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                    {member.type === 'placeholder' ? ' (placeholder)' : ''}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {error ? (
            <p className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
              {error}
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="flex-1" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}
              {item ? 'Save' : 'Add item'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
