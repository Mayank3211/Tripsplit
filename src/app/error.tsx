'use client';

import { RotateCcw, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-5 text-center">
      <TriangleAlert className="h-8 w-8 text-amber-300" />
      <h1 className="mt-4 text-xl font-semibold text-white">Something went wrong</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-400">
        This page could not be rendered. Your trip data was not modified.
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
