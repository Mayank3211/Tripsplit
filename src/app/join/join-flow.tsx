'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { CalendarDays, Loader2, LogIn, Ticket, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Avatar, Badge, Button, Card, Field, Input, Separator } from '@/components/ui';
import { saveIdentity } from '@/lib/identities';
import { formatDate } from '@/lib/format';
import {
  claimPlaceholder,
  joinTrip,
  previewPlaceholders,
  previewTrip,
  startGuestSession,
  type TripPreview,
} from '@/server/actions';

type Step = 'code' | 'preview';

export function JoinFlow({
  signedIn,
  displayName: initialName,
  initialCode,
}: {
  signedIn: boolean;
  displayName: string;
  initialCode: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [step, setStep] = useState<Step>('code');
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState(initialName);
  const [preview, setPreview] = useState<TripPreview | null>(null);
  const [placeholders, setPlaceholders] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  function ensureSession(): Promise<boolean> {
    if (signedIn) return Promise.resolve(true);
    return startGuestSession(name).then((result) => {
      if (!result.ok) {
        setError(result.message ?? 'Could not start a session.');
        return false;
      }
      saveIdentity({
        userId: result.data.userId,
        name: result.data.name,
        accessToken: result.data.accessToken,
        refreshToken: result.data.refreshToken,
      });
      return true;
    });
  }

  function lookup(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!code.trim()) {
      setError('Enter the invite code.');
      return;
    }
    if (!signedIn && !name.trim()) {
      setError('Enter your name so the group knows who joined.');
      return;
    }

    startTransition(async () => {
      const ready = await ensureSession();
      if (!ready) return;

      const result = await previewTrip(code);
      if (!result.ok) {
        setError(result.message ?? 'Could not find that trip.');
        return;
      }
      const places = await previewPlaceholders(code);
      setPreview(result.data);
      setPlaceholders(places.ok ? places.data : []);
      setStep('preview');
    });
  }

  function join() {
    if (!preview) return;
    startTransition(async () => {
      const result = await joinTrip({ code, displayName: name || 'Guest' });
      if (!result.ok) {
        setError(result.message ?? 'Could not join.');
        return;
      }
      toast.success('You are in. Add the first expense?');
      router.push(`/trips/${result.data.tripId}`);
      router.refresh();
    });
  }

  function claim(memberId: string, placeholderName: string) {
    startTransition(async () => {
      const result = await claimPlaceholder({
        memberId,
        code,
        displayName: name || undefined,
      });
      if (!result.ok) {
        setError(result.message ?? 'Could not claim that placeholder.');
        return;
      }
      toast.success(`Welcome, ${placeholderName}. Your history is intact.`);
      router.push(`/trips/${result.data.tripId}`);
      router.refresh();
    });
  }

  if (step === 'preview' && preview) {
    return (
      <div className="mt-7 space-y-4">
        <Card className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <Badge variant="muted">Invite found</Badge>
              <h2 className="mt-2 text-xl font-semibold text-white">{preview.name}</h2>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-400">
                <CalendarDays className="h-3.5 w-3.5" />
                {formatDate(preview.startDate, preview.timezone)} –{' '}
                {formatDate(preview.endDate, preview.timezone)}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-400">
                <Users className="h-3.5 w-3.5" />
                {preview.memberCount} {preview.memberCount === 1 ? 'member' : 'members'}
              </p>
            </div>
            {preview.status === 'closed' ? <Badge variant="danger">closed</Badge> : <Badge>active</Badge>}
          </div>
        </Card>

        {placeholders.length > 0 ? (
          <Card className="p-5">
            <h3 className="text-sm font-semibold text-white">Were you already added?</h3>
            <p className="mt-1 text-xs text-slate-400">
              Claiming keeps the same member record, so every past share and payment stays attached.
            </p>
            <div className="mt-3 space-y-2">
              {placeholders.map((placeholder) => (
                <div
                  key={placeholder.id}
                  className="flex items-center justify-between rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2"
                >
                  <div className="flex items-center gap-2.5">
                    <Avatar name={placeholder.name} />
                    <div>
                      <p className="text-sm font-medium text-white">{placeholder.name}</p>
                      <p className="text-[11px] uppercase tracking-wide text-amber-300/80">
                        placeholder
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => claim(placeholder.id, placeholder.name)}
                  >
                    That&apos;s me
                  </Button>
                </div>
              ))}
            </div>
          </Card>
        ) : null}

        <Separator />

        <Button
          size="lg"
          className="w-full"
          disabled={pending || preview.status === 'closed'}
          onClick={() => join()}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
          Join as a new member
        </Button>

        <Button
          variant="ghost"
          className="w-full"
          onClick={() => {
            setStep('code');
            setPreview(null);
            setError(null);
          }}
        >
          Use a different code
        </Button>

        {error ? (
          <p className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form onSubmit={lookup} className="mt-7 space-y-4">
      <Field label="Invite code" htmlFor="code" hint="8 characters, case-insensitive.">
        <Input
          id="code"
          value={code}
          placeholder="RU363ZYE"
          autoCapitalize="characters"
          spellCheck={false}
          className="font-mono tracking-[0.2em]"
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
      </Field>

      {!signedIn ? (
        <Field label="Your name" htmlFor="join-name" hint="Shown to the rest of the group.">
          <Input
            id="join-name"
            value={name}
            placeholder="Riya"
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
      ) : (
        <p className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-300">
          Joining as <span className="font-medium text-white">{name || 'Guest'}</span>
        </p>
      )}

      {error ? (
        <p className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
          {error}
        </p>
      ) : null}

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ticket className="h-4 w-4" />}
        Find the trip
      </Button>

      {!signedIn ? (
        <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-500">
          <LogIn className="h-3.5 w-3.5" /> A guest session is created automatically.
        </p>
      ) : null}
    </form>
  );
}
