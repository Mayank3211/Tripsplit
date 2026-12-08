import { cache } from 'react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';

export interface Session {
  configured: boolean;
  userId: string | null;
  displayName: string | null;
  isAnonymous: boolean;
}

export const getSession = cache(async (): Promise<Session> => {
  if (!isSupabaseConfigured()) {
    return { configured: false, userId: null, displayName: null, isAnonymous: false };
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
      isAnonymous: user?.is_anonymous === true,
    };
  } catch {
    return { configured: false, userId: null, displayName: null, isAnonymous: false };
  }
});

export async function requireUserId(): Promise<string | null> {
  const session = await getSession();
  return session.userId;
}
