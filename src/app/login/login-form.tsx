'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { Button, Field, Input } from '@/components/ui';
import { saveIdentity } from '@/lib/identities';
import { startGuestSession } from '@/server/actions';

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError('Enter a name your friends will recognise.');
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await startGuestSession(name);
      if (!result.ok) {
        setError(result.message ?? 'Could not start a session.');
        return;
      }
      saveIdentity({
        userId: result.data.userId,
        name: result.data.name,
        accessToken: result.data.accessToken,
        refreshToken: result.data.refreshToken,
      });
      router.replace(next);
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="mt-7 space-y-4">
      <Field label="Your name" htmlFor="display-name">
        <Input
          id="display-name"
          autoFocus
          autoComplete="given-name"
          placeholder="e.g. Aman"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>

      {error ? (
        <p className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
          {error}
        </p>
      ) : null}

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        Continue
      </Button>

      <p className="text-center text-xs text-slate-500">
        Already have an invite? <a className="text-emerald-300 hover:underline" href="/join">Join with a code</a>
      </p>
    </form>
  );
}
