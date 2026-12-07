import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { getSession } from '@/server/session';
import { NewTripForm } from './new-trip-form';

export default async function NewTripPage() {
  const session = await getSession();
  if (session.configured && !session.userId) redirect('/login?next=/trips/new');

  return (
    <div className="mx-auto w-full max-w-xl px-5 py-6 sm:px-8">
      <Link
        href="/trips"
        className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" /> Trips
      </Link>

      <h1 className="mt-5 text-2xl font-semibold tracking-tight">Plan a new trip</h1>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
        The route starts with two stops. You can insert more later — origin and destination are
        always the first and last stop, never duplicated fields.
      </p>

      <NewTripForm defaultName={session.displayName ?? ''} />
    </div>
  );
}
