import { formatInTimeZone } from 'date-fns-tz';
import { computeBalances, totalSpend } from './balances';
import { simplifyDebts } from './settlement';
import type {
  Balance,
  Expense,
  ExpenseCategory,
  Member,
  Paise,
  SettlementPayment,
  SettlementPlan,
} from './types';

export interface CategoryTotal {
  category: ExpenseCategory;
  totalPaise: Paise;
  count: number;
}

export interface DayTotal {
  /** Trip-local calendar date, derived from expense_at + trip timezone. */
  localDate: string;
  totalPaise: Paise;
  count: number;
}

export interface Summary {
  totalPaise: Paise;
  expenseCount: number;
  balances: Balance[];
  categories: CategoryTotal[];
  days: DayTotal[];
  settlement: SettlementPlan;
}

/**
 * End-of-trip analytics.
 *
 * Trip-local dates are DERIVED here from `expenseAt` + the trip timezone.
 * There is no stored local-date column, so changing the timezone can never
 * leave stale aggregates behind.
 */
export function buildSummary(params: {
  members: Member[];
  expenses: Expense[];
  payments?: SettlementPayment[];
  timezone: string;
}): Summary {
  const { members, expenses, payments = [], timezone } = params;

  const balances = computeBalances(members, expenses, payments);

  const categoryMap = new Map<ExpenseCategory, { total: Paise; count: number }>();
  const dayMap = new Map<string, { total: Paise; count: number }>();

  for (const expense of expenses) {
    const category = categoryMap.get(expense.category) ?? { total: 0n, count: 0 };
    category.total += expense.amountPaise;
    category.count += 1;
    categoryMap.set(expense.category, category);

    const localDate = formatInTimeZone(expense.expenseAt, timezone, 'yyyy-MM-dd');
    const day = dayMap.get(localDate) ?? { total: 0n, count: 0 };
    day.total += expense.amountPaise;
    day.count += 1;
    dayMap.set(localDate, day);
  }

  const categories = [...categoryMap.entries()]
    .map(([category, v]) => ({ category, totalPaise: v.total, count: v.count }))
    .sort((a, b) =>
      a.totalPaise === b.totalPaise
        ? a.category.localeCompare(b.category)
        : a.totalPaise > b.totalPaise
          ? -1
          : 1,
    );

  const days = [...dayMap.entries()]
    .map(([localDate, v]) => ({ localDate, totalPaise: v.total, count: v.count }))
    .sort((a, b) => a.localDate.localeCompare(b.localDate));

  const settlement = simplifyDebts(
    balances.map((b) => ({ memberId: b.memberId, netPaise: b.netPaise })),
  );

  return {
    totalPaise: totalSpend(expenses),
    expenseCount: expenses.length,
    balances,
    categories,
    days,
    settlement,
  };
}
