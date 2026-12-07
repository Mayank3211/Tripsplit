import Link from 'next/link';
import { Compass } from 'lucide-react';
import { Button } from '@/components/ui';

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-5 text-center">
      <Compass className="h-8 w-8 text-slate-500" />
      <h1 className="mt-4 text-xl font-semibold text-white">This trip is not available</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        Either it was deleted, or your session is not a member. Row-level security answers both cases
        the same way on purpose.
      </p>
      <Button asChild className="mt-5">
        <Link href="/trips">Back to your trips</Link>
      </Button>
    </div>
  );
}
