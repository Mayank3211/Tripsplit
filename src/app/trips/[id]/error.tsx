'use client';

import { RotateCcw, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui';

export default function TripError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-5 py-20 text-center">
      <TriangleAlert className="h-7 w-7 text-amber-300" />
      <h1 className="mt-4 text-lg font-semibold text-white">This trip failed to load</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        The connection to the database may have dropped. Nothing was changed by a failed read.
      </p>
      {error.digest ? (
        <p className="mt-2 font-mono text-[11px] text-slate-600">ref {error.digest}</p>
      ) : null}
      <Button className="mt-5" onClick={reset}>
        <RotateCcw className="h-4 w-4" /> Try again
      </Button>
    </div>
  );
}
