import { cache } from 'react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';

export interface Session {
  configured: boolean;
  userId: string | null;
  displayName: string | null;
}

export const getSession = cache(async (): Promise<Session> => {
  if (!isSupabaseConfigured()) {
    return { configured: false, userId: null, displayName: null };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    return {
      configured: true,
      userId: user?.id ?? null,
      displayName:
        (user?.user_metadata?.display_name as string | undefined) ?? user?.email ?? null,
    };
  } catch {
    return { configured: false, userId: null, displayName: null };
  }
});

export async function requireUserId(): Promise<string | null> {
  const session = await getSession();
  return session.userId;
}
