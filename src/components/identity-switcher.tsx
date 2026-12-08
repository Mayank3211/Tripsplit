'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { Session } from '@supabase/supabase-js';
import { Check, LogOut, Plus, RefreshCw, UserRound, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Avatar, Button, Dialog, DialogContent, DialogTrigger, Separator } from '@/components/ui';
import { createClient as createBrowserClient, hasSupabaseEnv } from '@/lib/supabase/client';
import { loadIdentities, removeIdentity, saveIdentity, type StoredIdentity } from '@/lib/identities';
import { signOut, switchSession } from '@/server/actions';

export function IdentitySwitcher({
  currentUserId,
  currentName,
  canSwitch = true,
}: {
  currentUserId: string | null;
  currentName: string | null;
  canSwitch?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [identities, setIdentities] = useState<StoredIdentity[]>([]);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const sync = () => setIdentities(loadIdentities());
    sync();
    window.addEventListener('tripsplit:identities', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('tripsplit:identities', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  // Keep the stored token pair fresh: middleware and Supabase rotate refresh
  // tokens, which would otherwise leave the saved copy unusable.
  useEffect(() => {
    if (!hasSupabaseEnv()) return;
    const supabase = createBrowserClient();
    let cancelled = false;

    const persist = (session: Session | null) => {
      if (!session?.user || !session.refresh_token || cancelled) return;
      const existing = loadIdentities().find((i) => i.userId === session.user.id);
      const name =
        existing?.name ??
        (typeof session.user.user_metadata?.display_name === 'string'
          ? session.user.user_metadata.display_name
          : 'Guest');
      setIdentities(
        saveIdentity({
          userId: session.user.id,
          name,
          accessToken: session.access_token,
          refreshToken: session.refresh_token,
        }),
      );
    };

    supabase.auth.getSession().then(({ data }) => persist(data.session));
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) =>
      persist(session),
    );

    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
    };
  }, []);

  function switchTo(identity: StoredIdentity) {
    if (identity.userId === currentUserId) {
      setOpen(false);
      return;
    }
    startTransition(async () => {
      const result = await switchSession(identity.accessToken, identity.refreshToken);
      if (!result.ok) {
        toast.error(result.message ?? 'That session expired.');
        return;
      }
      // Refresh tokens rotate on use — persist the new pair or the next
      // switch back to this identity would fail.
      setIdentities(
        saveIdentity({
          userId: identity.userId,
          name: identity.name,
          accessToken: result.data.accessToken,
          refreshToken: result.data.refreshToken,
        }),
      );
      setOpen(false);
      // Full reload guarantees no stale client state (open forms, pending
      // requests, cached data) survives an identity switch.
      window.location.reload();
    });
  }

  function handleSignOut() {
    startTransition(async () => {
      await signOut();
      setOpen(false);
      router.push('/');
      router.refresh();
    });
  }

  // The demo switcher is for anonymous guest sessions only. A real account
  // gets the normal app, not a "switch identity" toy.
  if (!canSwitch) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-full border border-white/10 bg-white/5 py-1 pl-1 pr-3 text-sm text-slate-200 transition hover:bg-white/10"
          title="Switch demo identity"
        >
          <Avatar name={currentName ?? 'Guest'} />
          <span className="max-w-24 truncate">{currentName ?? 'Guest'}</span>
          <Users className="h-3.5 w-3.5 text-slate-400" />
        </button>
      </DialogTrigger>

      <DialogContent
        title="Demo identities"
        description="Each identity is a separate anonymous session. Switching restores its own token, so trip access stays exactly as RLS allows."
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <Avatar name={currentName ?? 'Guest'} />
              <div>
                <p className="text-sm font-medium text-white">{currentName ?? 'Guest'}</p>
                <p className="text-xs text-emerald-300/80">active session</p>
              </div>
            </div>
            <Check className="h-4 w-4 text-emerald-300" />
          </div>

          {identities.filter((i) => i.userId !== currentUserId).length > 0 ? (
            <>
              <p className="pt-2 text-xs font-medium uppercase tracking-wide text-slate-500">
                Saved on this device
              </p>
              {identities
                .filter((i) => i.userId !== currentUserId)
                .map((identity) => (
                  <div
                    key={identity.userId}
                    className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
                  >
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => switchTo(identity)}
                      className="flex flex-1 items-center gap-2.5 text-left disabled:opacity-50"
                    >
                      <Avatar name={identity.name} />
                      <span className="text-sm text-slate-200">{identity.name}</span>
                      <RefreshCw className="ml-1 h-3.5 w-3.5 text-slate-500" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIdentities(removeIdentity(identity.userId))}
                      className="rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-white/10 hover:text-rose-300"
                    >
                      Forget
                    </button>
                  </div>
                ))}
            </>
          ) : (
            <p className="rounded-xl border border-dashed border-white/10 px-3 py-4 text-center text-xs text-slate-500">
              Add a second guest below to try the shared-trip flow.
            </p>
          )}
        </div>

        <Separator className="my-4" />

        <div className="flex flex-col gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              window.location.href = `/login?switch=1&next=${encodeURIComponent(window.location.pathname)}`;
            }}
          >
            <Plus className="h-4 w-4" /> Add another guest
          </Button>
          <Button variant="ghost" onClick={handleSignOut} disabled={pending}>
            <LogOut className="h-4 w-4" /> Sign out
          </Button>
        </div>

        <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-slate-500">
          <UserRound className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Demo tip: add a guest, join the trip with its invite code, then switch back. Balances
            update from real database state, not a mock.
          </span>
        </p>
      </DialogContent>
    </Dialog>
  );
}
