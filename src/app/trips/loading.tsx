import { Skeleton } from '@/components/ui';

export default function TripsLoading() {
  return (
    <div className="mx-auto w-full max-w-3xl px-5 py-6 sm:px-8" aria-busy="true">
      <div className="flex items-center justify-between">
        <Skeleton className="h-9 w-36" />
        <Skeleton className="h-8 w-28 rounded-full" />
      </div>
      <div className="mt-8 flex items-end justify-between">
        <div className="space-y-2">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-4 w-48" />
        </div>
        <Skeleton className="h-8 w-36" />
      </div>
      <div className="mt-6 space-y-3">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
      </div>
    </div>
  );
}
