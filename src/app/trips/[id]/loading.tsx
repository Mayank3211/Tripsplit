import { Skeleton } from '@/components/ui';

export default function TripLoading() {
  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-16 sm:px-8" aria-busy="true">
      <div className="flex items-center justify-between pt-6">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-8 w-28 rounded-full" />
      </div>
      <div className="mt-5 space-y-2">
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="mt-5 flex gap-1">
        {Array.from({ length: 5 }).map((_, index) => (
          <Skeleton key={index} className="h-9 w-20" />
        ))}
      </div>
      <div className="mt-5 space-y-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    </div>
  );
}
