'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui';
import { seedDemoTrip } from '@/server/actions';

export function SeedDemoButton({
  size = 'default',
  label = 'Try the demo trip',
}: {
  size?: 'sm' | 'default' | 'lg';
  label?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      variant="secondary"
      size={size}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await seedDemoTrip();
          if (!result.ok) {
            toast.error(result.message ?? 'Could not seed the demo.');
            return;
          }
          toast.success('Demo trip ready');
          router.push(`/trips/${result.data.tripId}`);
          router.refresh();
        })
      }
    >
      <Sparkles className="h-4 w-4" />
      {pending ? 'Building demo…' : label}
    </Button>
  );
}
