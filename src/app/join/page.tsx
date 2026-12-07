import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { getSession } from '@/server/session';
import { JoinFlow } from './join-flow';

export default async function JoinPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const params = await searchParams;
  const session = await getSession();

  return (
    <div className="mx-auto w-full max-w-md px-5 py-6 sm:px-8">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" /> Home
      </Link>

      <h1 className="mt-5 text-2xl font-semibold tracking-tight">Join a trip</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
        Paste the invite code. If someone already added you as a placeholder, claim your name — your
        share of past expenses is already recorded.
      </p>

      <JoinFlow
        signedIn={Boolean(session.userId)}
        displayName={session.displayName ?? ''}
        initialCode={(params.code ?? '').toUpperCase()}
      />
    </div>
  );
}
