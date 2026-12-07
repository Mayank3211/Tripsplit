'use client';

import { useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui';
import { rotateJoinCode } from '@/server/actions';

export function JoinCodeChip({
  code,
  tripId,
  isAdmin,
}: {
  code: string;
  tripId: string;
  isAdmin: boolean;
}) {
  const [value, setValue] = useState(code);
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success('Invite code copied');
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error('Could not copy — long-press to select the code.');
    }
  }

  async function rotate() {
    if (!isAdmin) return;
    setRotating(true);
    const result = await rotateJoinCode(tripId);
    setRotating(false);
    if (!result.ok) {
      toast.error(result.message ?? 'Could not rotate the code.');
      return;
    }
    setValue(result.data.joinCode);
    toast.success('New invite code generated');
  }

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={copy}
        className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 font-mono text-xs tracking-[0.15em] text-slate-200 transition hover:bg-white/10"
        title="Copy invite code"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
        {value}
      </button>
      {isAdmin ? (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={rotate}
          disabled={rotating}
          title="Rotate invite code"
        >
          <RefreshCw className={rotating ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
        </Button>
      ) : null}
    </div>
  );
}
