import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSession } from '@/server/session';
import { LoginForm } from './login-form';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; switch?: string }>;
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

      <h1 className="text-2xl font-semibold tracking-tight">Who is travelling?</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        We start a private guest session — no email, no password, no verification email to wait
        for. Your name is what your friends see on the trip.
      </p>

      <LoginForm next={next} />
    </div>
  );
}
