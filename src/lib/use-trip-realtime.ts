'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { createClient, hasSupabaseEnv } from '@/lib/supabase/client';

/**
 * Subscribe to postgres changes for one trip and refresh the server data on
 * change. RLS applies to Realtime: a subscriber only receives rows they could
 * SELECT. Events are coalesced (300 ms) so a burst causes one refresh.
 *
 * Cleanup removes the channel on unmount; identity switches reload the page,
 * so no subscription ever survives into another identity.
 */
export function useTripRealtime(
  tripId: string,
  tables: string[],
  options: { enabled?: boolean } = {},
) {
  const router = useRouter();
  const tablesKey = tables.join(',');
  const enabled = options.enabled ?? true;
  const refreshRef = useRef<() => void>(() => {});

  refreshRef.current = () => router.refresh();

  useEffect(() => {
    if (!enabled || !hasSupabaseEnv()) return;

    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => refreshRef.current(), 300);
    };

    const channel = supabase.channel(`trip:${tripId}:${tablesKey}`);
    for (const table of tablesKey.split(',')) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `trip_id=eq.${tripId}` },
        schedule,
      );
    }
    channel.subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [tripId, tablesKey, enabled]);
}
