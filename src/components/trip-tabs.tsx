'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Backpack, Coins, LayoutList, PieChart, ReceiptText, Users, Vote } from 'lucide-react';
import { cn } from '@/lib/utils';

const TABS = [
  { slug: '', label: 'Route', icon: LayoutList },
  { slug: 'packing', label: 'Packing', icon: Backpack },
  { slug: 'polls', label: 'Polls', icon: Vote },
  { slug: 'expenses', label: 'Expenses', icon: ReceiptText },
  { slug: 'balances', label: 'Balances', icon: Coins },
  { slug: 'summary', label: 'Summary', icon: PieChart },
  { slug: 'members', label: 'Members', icon: Users },
];

export function TripTabs({ tripId }: { tripId: string }) {
  const pathname = usePathname();
  const base = `/trips/${tripId}`;

  return (
    <nav className="sticky top-0 z-20 -mx-5 border-b border-white/10 bg-[#070b12]/85 px-5 backdrop-blur sm:-mx-8 sm:px-8">
      <ul className="flex gap-1 overflow-x-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {TABS.map(({ slug, label, icon: Icon }) => {
          const href = slug ? `${base}/${slug}` : base;
          const active = slug ? pathname.startsWith(href) : pathname === base;
          return (
            <li key={slug}>
              <Link
                href={href}
                className={cn(
                  'flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition',
                  active
                    ? 'bg-emerald-400/15 text-emerald-200'
                    : 'text-slate-400 hover:bg-white/5 hover:text-white',
                )}
              >
                <Icon className="h-4 w-4" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
