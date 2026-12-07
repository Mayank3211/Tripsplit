import Link from 'next/link';
import {
  ArrowRight,
  Calculator,
  Coins,
  Route,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui';
import { getSession } from '@/server/session';

const features = [
  {
    icon: Route,
    title: 'A real route, not two text boxes',
    body: 'Insert a stop between Jaipur and Pushkar and every leg re-links itself. Origin and destination are derived from the first and last stop.',
  },
  {
    icon: Calculator,
    title: 'Exact paise, always',
    body: 'Money is a bigint end-to-end. ₹999.99 split three ways is 33333 + 33333 + 33333 paise — never a floating-point ghost.',
  },
  {
    icon: Users,
    title: 'Time-aware participation',
    body: 'Join at 15:00 and you are not charged for the 11:00 breakfast. Placeholders only join when an admin assigns them explicitly.',
  },
  {
    icon: Coins,
    title: 'The fewest possible transfers',
    body: 'An exact subset-DP finds the minimum settlement for up to 15 non-zero balances, then says so honestly when it falls back to greedy.',
  },
  {
    icon: ShieldCheck,
    title: 'Race-safe by construction',
    body: 'Every write is an RPC. Optimistic version checks reject stale edits instead of silently overwriting a friend.',
  },
  {
    icon: Sparkles,
    title: 'A demo that seeds itself',
    body: 'One click builds a Rajasthan trip through the same RPCs the UI uses — the seed doubles as an integration test.',
  },
];

export default async function Home() {
  const session = await getSession();
  const signedIn = Boolean(session.userId);

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col px-5 pb-16 pt-6 sm:px-8">
      <header className="flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-lg font-black text-emerald-950">
            ₹
          </span>
          <span className="text-lg font-semibold tracking-tight">TripSplit</span>
        </Link>
        <div className="flex items-center gap-2">
          {signedIn ? (
            <Button asChild size="sm">
              <Link href="/trips">
                My trips <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="ghost" size="sm">
                <Link href="/join">Have a code?</Link>
              </Button>
              <Button asChild size="sm">
                <Link href="/login">Start a trip</Link>
              </Button>
            </>
          )}
        </div>
      </header>

      {!session.configured ? (
        <div className="mt-6 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          <strong className="font-semibold">Supabase is not configured.</strong> Copy{' '}
          <code className="rounded bg-black/30 px-1">.env.example</code> to{' '}
          <code className="rounded bg-black/30 px-1">.env.local</code>, add your project URL and anon
          key, then restart. The setup guide is in README.md.
        </div>
      ) : null}

      <main className="flex flex-1 flex-col justify-center py-14 sm:py-20">
        <Badge variant="muted" className="w-fit">
          GDG IIT Patna · PromptWars
        </Badge>
        <h1 className="mt-4 max-w-3xl text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
          Plan the route.
          <br />
          <span className="bg-gradient-to-r from-emerald-300 via-emerald-400 to-sky-400 bg-clip-text text-transparent">
            Split the bill.
          </span>
          <br />
          Settle in two transfers.
        </h1>
        <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-400 sm:text-lg">
          A trip planner where the route, the money and the people stay in sync. Built for groups
          who would rather argue about the itinerary than about who owes whom.
        </p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Button asChild size="lg" className="w-full sm:w-auto">
            <Link href={signedIn ? '/trips/new' : '/login?next=/trips/new'}>
              Start a trip <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="w-full sm:w-auto">
            <Link href="/join">Join with an invite code</Link>
          </Button>
        </div>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ icon: Icon, title, body }) => (
            <Card key={title} className="p-5">
              <Icon className="h-5 w-5 text-emerald-300" />
              <h2 className="mt-3 text-sm font-semibold text-white">{title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">{body}</p>
            </Card>
          ))}
        </div>
      </main>

      <footer className="mt-10 border-t border-white/10 pt-6 text-xs text-slate-500">
        TripSplit · Next.js + Supabase · every rupee stored as an integer number of paise.
      </footer>
    </div>
  );
}
