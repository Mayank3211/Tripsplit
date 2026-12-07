import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSession } from '@/server/session';
import { LoginForm } from './login-form';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; switch?: string; reason?: string }>;
}) {
  const params = await searchParams;
  const next = params.next && params.next.startsWith('/') ? params.next : '/trips';
  const session = await getSession();

  if (session.userId && params.switch !== '1') {
    redirect(next);
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-12">
      <Link href="/" className="mb-8 flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-lg font-black text-emerald-950">
          ₹
        </span>
        <span className="text-lg font-semibold tracking-tight">TripSplit</span>
      </Link>

      {params.reason === 'not-configured' ? (
        <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2.5 text-sm text-amber-200">
          <strong className="font-semibold">Database not configured.</strong> Add{' '}
          <code className="rounded bg-black/30 px-1">NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
          <code className="rounded bg-black/30 px-1">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to{' '}
          <code className="rounded bg-black/30 px-1">.env.local</code>, then restart the server.
        </div>
      ) : null}

      <h1 className="text-2xl font-semibold tracking-tight">Who is travelling?</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        We start a private guest session — no email, no password, no verification email to wait
        for. Your name is what your friends see on the trip.
      </p>

      <LoginForm next={next} />
    </div>
  );
}
