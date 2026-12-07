'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BadgeCheck,
  Check,
  Clock,
  Coins,
  Loader2,
  Plus,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
  Select,
} from '@/components/ui';
import { formatPaise, paiseFromMajorUnits } from '@/domain/money';
import type { Transfer } from '@/domain/types';
import { deleteSettlement, recordSettlement } from '@/server/actions';

export interface BalanceRow {
  memberId: string;
  name: string;
  paid: string;
  consumed: string;
  net: string;
}

export interface PaymentRowView {
  id: string;
  fromName: string;
  toName: string;
  amount: string;
  paidAt: string;
}

export function BalancesView({
  tripId,
  balances,
  transfers,
  algorithm,
  optimal,
  nonZeroMembers,
  reason,
  payments,
  members,
  currency,
  timezone,
  closed,
  viewerId,
}: {
  tripId: string;
  balances: BalanceRow[];
  transfers: Transfer[];
  algorithm: 'exact' | 'greedy';
  optimal: boolean;
  nonZeroMembers: number;
  reason?: string;
  payments: PaymentRowView[];
  members: { id: string; name: string }[];
  currency: string;
  timezone: string;
  closed: boolean;
  viewerId: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [manualOpen, setManualOpen] = useState(false);

  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? 'Unknown';

  function markPaid(transfer: Transfer) {
    startTransition(async () => {
      const result = await recordSettlement({
        tripId,
        fromMember: transfer.fromMemberId,
        toMember: transfer.toMemberId,
        amountPaise: transfer.amountPaise.toString(),
        note: 'Settled from the suggested plan',
      });
      if (!result.ok) {
        toast.error(result.message ?? 'Could not record the payment.');
        return;
      }
      toast.success('Payment recorded — balances updated');
      router.refresh();
    });
  }

  function removePayment(id: string) {
    if (!window.confirm('Delete this recorded settlement?')) return;
    startTransition(async () => {
      const result = await deleteSettlement(id, tripId);
      if (!result.ok) {
        toast.error(result.message ?? 'Could not delete the settlement.');
        return;
      }
      toast.success('Settlement removed');
      router.refresh();
    });
  }

  const reasonCopy =
    reason === 'size'
      ? `More than 15 non-zero balances — exact search would be exponential.`
      : reason === 'time-budget'
        ? 'Exact search hit its 250 ms budget.'
        : reason === 'precision-guard'
          ? 'Amounts exceed the safe double range used by the exact solver.'
          : null;

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">Settle up</h2>
            <p className="mt-0.5 text-sm text-slate-400">
              {transfers.length === 0
                ? 'Everyone is square.'
                : `${transfers.length} transfer${transfers.length === 1 ? '' : 's'} clears the whole trip.`}
            </p>
          </div>
          {weather(algorithm, optimal, nonZeroMembers)}
        </div>

        {algorithm === 'greedy' ? (
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-sky-400/20 bg-sky-400/[0.07] px-3 py-2 text-xs leading-relaxed text-sky-200/80">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Greedy fallback used, so this plan is <strong>not guaranteed minimal</strong>.{' '}
              {reasonCopy} It always settles every balance, in at most n−1 transfers.
            </span>
          </p>
        ) : null}

        <div className="mt-4 space-y-2">
          {transfers.map((transfer, index) => (
            <div
              key={`${transfer.fromMemberId}-${transfer.toMemberId}-${index}`}
              className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-3"
            >
              <Avatar name={nameOf(transfer.fromMemberId)} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-slate-200">
                  <span className="font-medium text-white">{nameOf(transfer.fromMemberId)}</span>{' '}
                  <ArrowRight className="mx-0.5 inline h-3 w-3 text-slate-500" />{' '}
                  {nameOf(transfer.toMemberId)}
                </p>
                <p className="text-[11px] text-slate-500">pays back</p>
              </div>
              <span className="text-sm font-semibold tabular-nums text-white">
                {formatPaise(transfer.amountPaise, currency)}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={pending || closed}
                onClick={() => markPaid(transfer)}
                title="Record this payment"
              >
                <Check className="h-3.5 w-3.5" /> Paid
              </Button>
            </div>
          ))}

          {transfers.length === 0 ? (
            <div className="rounded-xl border border-emerald-400/25 bg-emerald-400/[0.07] px-4 py-6 text-center">
              <BadgeCheck className="mx-auto h-6 w-6 text-emerald-300" />
              <p className="mt-2 text-sm font-medium text-emerald-200">All settled</p>
              <p className="text-xs text-emerald-200/60">
                Every balance is zero, so there is nothing to transfer.
              </p>
            </div>
          ) : null}
        </div>

        <Button
          variant="ghost"
          size="sm"
          className="mt-3 w-full"
          onClick={() => setManualOpen(true)}
          disabled={closed}
        >
          <Plus className="h-4 w-4" /> Record a manual payment
        </Button>
      </Card>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-white">Where everyone stands</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          paid − consumed, after recorded settlements. The column always sums to zero.
        </p>
        <div className="mt-3 space-y-1">
          {balances.map((balance) => {
            const net = BigInt(balance.net);
            return (
              <div
                key={balance.memberId}
                className="flex items-center gap-3 rounded-xl px-2 py-2 transition hover:bg-white/5"
              >
                <Avatar name={balance.name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-200">
                    {balance.name}
                    {balance.memberId === viewerId ? (
                      <span className="ml-1.5 text-[11px] text-emerald-300">you</span>
                    ) : null}
                  </p>
                  <p className="text-[11px] tabular-nums text-slate-500">
                    paid {formatPaise(BigInt(balance.paid), currency)} · share{' '}
                    {formatPaise(BigInt(balance.consumed), currency)}
                  </p>
                </div>
                <span
                  className={
                    net === 0n
                      ? 'text-sm tabular-nums text-slate-400'
                      : net > 0n
                        ? 'text-sm font-medium tabular-nums text-emerald-300'
                        : 'text-sm font-medium tabular-nums text-rose-300'
                  }
                >
                  {net > 0n ? '+' : ''}
                  {formatPaise(net, currency)}
                </span>
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-white">Recorded settlements</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Transfers are not spending — trip totals never change when you record one.
        </p>

        {payments.length === 0 ? (
          <EmptyState
            icon={<Clock className="h-6 w-6" />}
            title="Nothing recorded yet"
            description="When someone actually pays, record it here so balances stay honest."
          />
        ) : (
          <div className="mt-3 space-y-1">
            {payments.map((payment) => (
              <div
                key={payment.id}
                className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
              >
                <Coins className="h-4 w-4 text-emerald-300" />
                <p className="min-w-0 flex-1 truncate text-sm text-slate-300">
                  {payment.fromName} → {payment.toName}
                </p>
                <span className="text-sm tabular-nums text-slate-200">
                  {formatPaise(BigInt(payment.amount), currency)}
                </span>
                <button
                  type="button"
                  onClick={() => removePayment(payment.id)}
                  className="rounded-md p-1 text-slate-500 hover:bg-white/10 hover:text-rose-300"
                  title="Delete settlement"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <ManualPayment
        open={manualOpen}
        onOpenChange={setManualOpen}
        tripId={tripId}
        members={members}
        currency={currency}
        timezone={timezone}
      />
    </div>
  );
}

function weather(algorithm: 'exact' | 'greedy', optimal: boolean, nonZeroMembers: number) {
  return (
    <Badge variant={optimal ? 'default' : 'info'}>
      {optimal ? <BadgeCheck className="h-3 w-3" /> : <TriangleAlert className="h-3 w-3" />}
      {algorithm === 'exact' ? 'exact · optimal' : 'greedy · not optimal'}
      <span className="text-[10px] opacity-70">({nonZeroMembers})</span>
    </Badge>
  );
}

function ManualPayment({
  open,
  onOpenChange,
  tripId,
  members,
  currency,
  timezone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tripId: string;
  members: { id: string; name: string }[];
  currency: string;
  timezone: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [from, setFrom] = useState(members[0]?.id ?? '');
  const [to, setTo] = useState(members[1]?.id ?? members[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const paise = paiseFromMajorUnits(amount);
    if (!paise || paise <= 0n) {
      setError('Enter a positive amount.');
      return;
    }
    if (from === to) {
      setError('Pick two different people.');
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await recordSettlement({
        tripId,
        fromMember: from,
        toMember: to,
        amountPaise: paise.toString(),
        note: null,
      });
      if (!result.ok) {
        setError(result.message ?? 'Could not record the payment.');
        return;
      }
      toast.success('Payment recorded');
      onOpenChange(false);
      setAmount('');
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Record a payment" description={`Times are in ${timezone}.`}>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Who paid" htmlFor="pay-from">
              <Select id="pay-from" value={from} onChange={(e) => setFrom(e.target.value)}>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Who received" htmlFor="pay-to">
              <Select id="pay-to" value={to} onChange={(e) => setTo(e.target.value)}>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label={`Amount (${currency})`} htmlFor="pay-amount">
            <Input
              id="pay-amount"
              inputMode="decimal"
              placeholder="1500.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>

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
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Record payment
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
