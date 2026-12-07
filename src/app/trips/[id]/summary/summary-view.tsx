'use client';

import Link from 'next/link';
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, PieChart as PieIcon, TriangleAlert } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatPaise, percentOf, toChartNumber } from '@/domain/money';
import { formatDayLabel } from '@/lib/format';
import { CATEGORIES } from '../expenses/expense-sheet';

const COLORS = ['#34d399', '#38bdf8', '#a78bfa', '#fbbf24', '#fb7185', '#94a3b8'];

const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  CATEGORIES.map((c) => [c.value, c.label]),
);

export interface SummaryProps {
  currency: string;
  total: string;
  expenseCount: number;
  memberCount: number;
  categories: { category: string; total: string; count: number }[];
  days: { localDate: string; total: string; count: number }[];
  people: {
    id: string;
    name: string;
    paid: string;
    consumed: string;
    net: string;
  }[];
  transfers: number;
  algorithm: 'exact' | 'greedy';
  tripId: string;
}

/** Chart-only conversion with an explicit overflow signal. */
function chartSeries(values: string[]): { numbers: number[]; overflow: boolean } {
  const numbers: number[] = [];
  let overflow = false;
  for (const value of values) {
    try {
      // paise -> rupees as a Number, only after the safe-integer guard.
      numbers.push(toChartNumber(BigInt(value)) / 100);
    } catch {
      overflow = true;
      numbers.push(0);
    }
  }
  return { numbers, overflow };
}

const tooltipStyle = {
  background: '#0f1728',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: 12,
  color: '#e8edf6',
  fontSize: 12,
} as const;

function rupees(value: number): string {
  return `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export function SummaryView(props: SummaryProps) {
  const { currency, total, categories, days, people, expenseCount, memberCount } = props;

  const totalPaise = BigInt(total);
  const perHead = memberCount > 0 ? totalPaise / BigInt(memberCount) : 0n;

  const categorySeries = chartSeries(categories.map((c) => c.total));
  const daySeries = chartSeries(days.map((d) => d.total));

  const pieData = categories.map((item, index) => ({
    name: CATEGORY_LABEL[item.category] ?? item.category,
    value: categorySeries.numbers[index],
    paise: item.total,
    color: COLORS[index % COLORS.length],
  }));

  const barData = days.map((day, index) => ({
    day: formatDayLabel(day.localDate),
    value: daySeries.numbers[index],
    paise: day.total,
  }));

  const maxShare = people.reduce(
    (max, person) => (BigInt(person.consumed) > max ? BigInt(person.consumed) : max),
    1n,
  );

  const overflow = categorySeries.overflow || daySeries.overflow;

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-500">Trip total</p>
            <p className="mt-1 text-3xl font-semibold tracking-tight text-white">
              {formatPaise(totalPaise, currency)}
            </p>
            <p className="mt-1 text-sm text-slate-400">
              {expenseCount} expense{expenseCount === 1 ? '' : 's'} · {memberCount}{' '}
              {memberCount === 1 ? 'member' : 'members'} · {formatPaise(perHead, currency)} per head
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs uppercase tracking-wide text-slate-500">Settlement</p>
            <p className="mt-1 text-lg font-semibold text-white">
              {props.transfers} transfer{props.transfers === 1 ? '' : 's'}
            </p>
            <Link
              href={`/trips/${props.tripId}/balances`}
              className="inline-flex items-center gap-1 text-xs text-emerald-300 hover:underline"
            >
              {props.algorithm === 'exact' ? 'exact plan' : 'greedy plan'}{' '}
              <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
        </div>
      </Card>

      {overflow ? (
        <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Some totals exceed the safe range for charts. The exact figures are listed instead.
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-white">By category</h2>
          {categories.length === 0 ? (
            <p className="mt-6 text-sm text-slate-500">No expenses yet.</p>
          ) : (
            <>
              <div className="mt-2 h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={pieData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={44}
                      outerRadius={70}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {pieData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(value) => rupees(Number(value))}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-1 space-y-1">
                {pieData.map((entry) => (
                  <li key={entry.name} className="flex items-center gap-2 text-xs">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: entry.color }}
                    />
                    <span className="flex-1 text-slate-300">{entry.name}</span>
                    <span className="tabular-nums text-slate-500">
                      {percentOf(BigInt(entry.paise), totalPaise)}%
                    </span>
                    <span className="w-20 text-right tabular-nums text-slate-300">
                      {formatPaise(BigInt(entry.paise), currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold text-white">Spend by day</h2>
          <p className="mt-0.5 text-xs text-slate-500">Grouped by trip-local date.</p>
          {days.length === 0 ? (
            <p className="mt-6 text-sm text-slate-500">No expenses yet.</p>
          ) : (
            <div className="mt-3 h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                  <XAxis
                    dataKey="day"
                    tick={{ fill: '#64748b', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={{ fill: '#64748b', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                    formatter={(value) => rupees(Number(value))}
                  />
                  <Bar dataKey="value" fill="#34d399" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      <Card className="p-5">
        <div className="flex items-center gap-2">
          <PieIcon className="h-4 w-4 text-emerald-300" />
          <h2 className="text-sm font-semibold text-white">Per person</h2>
        </div>
        <p className="mt-0.5 text-xs text-slate-500">
          What each person paid compared with their share of the total.
        </p>
        <div className="mt-4 space-y-3">
          {people.map((person) => {
            const share = BigInt(person.consumed);
            const width = maxShare === 0n ? 0 : Number((share * 100n) / maxShare);
            const net = BigInt(person.net);
            return (
              <div key={person.id}>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-200">{person.name}</span>
                  <span className="tabular-nums text-slate-400">
                    {formatPaise(share, currency)}
                    <span
                      className={
                        net === 0n
                          ? 'ml-2 text-xs text-slate-500'
                          : net > 0n
                            ? 'ml-2 text-xs text-emerald-300'
                            : 'ml-2 text-xs text-rose-300'
                      }
                    >
                      {net > 0n ? 'is owed' : net < 0n ? 'owes' : 'settled'}
                    </span>
                  </span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/5">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-400/80 to-sky-400/80"
                    style={{ width: `${Math.max(2, width)}%` }}
                  />
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  paid {formatPaise(BigInt(person.paid), currency)}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
