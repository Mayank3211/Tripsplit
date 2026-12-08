'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  BarChart3,
  Check,
  CircleDot,
  Loader2,
  Lock,
  Plus,
  Trash2,
  Vote,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
} from '@/components/ui';
import { participation, tallyOptions, type PollOptionTally } from '@/domain/polls';
import { useTripRealtime } from '@/lib/use-trip-realtime';
import { cn } from '@/lib/utils';
import { castVote, closePoll, createPoll } from '@/server/actions';

export interface PollView {
  id: string;
  question: string;
  status: 'open' | 'closed';
  createdAt: string;
  closedAt: string | null;
  createdByMember: string;
  myOptionId: string | null;
  options: PollOptionTally[];
}

const PAGE_SIZE = 20;

export function PollsView({
  tripId,
  closed,
  viewerMemberId,
  viewerLeft,
  isAdmin,
  memberCount,
  memberNames,
  polls,
}: {
  tripId: string;
  closed: boolean;
  viewerMemberId: string | null;
  viewerLeft: boolean;
  isAdmin: boolean;
  memberCount: number;
  memberNames: Record<string, string>;
  polls: PollView[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [visible, setVisible] = useState(PAGE_SIZE);

  useTripRealtime(tripId, ['polls', 'poll_options'], { enabled: !closed });

  // Vote counts are private aggregates: other members' vote events are not
  // broadcast. Refreshing when the tab regains focus keeps them current.
  useEffect(() => {
    const onFocus = () => router.refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [router]);

  const canVote = Boolean(viewerMemberId) && !viewerLeft && !closed;

  function vote(poll: PollView, optionId: string) {
    if (!canVote || poll.status !== 'open' || poll.myOptionId === optionId) return;
    setBusyKey(`${poll.id}:${optionId}`);
    startTransition(async () => {
      const result = await castVote({ tripId, pollId: poll.id, optionId });
      setBusyKey(null);
      if (!result.ok) {
        if (result.code === 'POLL_CLOSED') {
          toast.error('This poll was just closed.');
          router.refresh();
          return;
        }
        toast.error(result.message ?? 'Could not save your vote.');
        return;
      }
      router.refresh();
    });
  }

  function close(poll: PollView) {
    if (!window.confirm(`Close “${poll.question}”? No more votes can be cast.`)) return;
    setBusyKey(`${poll.id}:close`);
    startTransition(async () => {
      const result = await closePoll({ tripId, pollId: poll.id });
      setBusyKey(null);
      if (!result.ok) {
        toast.error(result.message ?? 'Could not close the poll.');
        return;
      }
      toast.success('Poll closed');
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-white">Polls</h2>
          <p className="text-sm text-slate-400">
            {polls.length === 0
              ? 'Settle the group decisions with a vote.'
              : `${polls.length} poll${polls.length === 1 ? '' : 's'} · results are anonymous`}
          </p>
        </div>
        <Button size="sm" onClick={() => setCreateOpen(true)} disabled={closed || viewerLeft}>
          <Plus className="h-4 w-4" /> New poll
        </Button>
      </div>

      {polls.length === 0 ? (
        <EmptyState
          icon={<Vote className="h-7 w-7" />}
          title="No polls yet"
          description="Ask the group where to stay, what to eat or which activity wins. Everyone gets one vote, results are shown as totals."
          action={
            <Button className="mt-1" onClick={() => setCreateOpen(true)} disabled={closed}>
              <Plus className="h-4 w-4" /> Create the first poll
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {polls.slice(0, visible).map((poll) => (
            <PollCard
              key={poll.id}
              poll={poll}
              memberCount={memberCount}
              creatorName={memberNames[poll.createdByMember] ?? 'Unknown'}
              viewerMemberId={viewerMemberId}
              canVote={canVote}
              canClose={!closed && poll.status === 'open' && (isAdmin || poll.createdByMember === viewerMemberId)}
              busyKey={busyKey}
              pending={pending}
              onVote={(optionId) => vote(poll, optionId)}
              onClose={() => close(poll)}
            />
          ))}

          {polls.length > visible ? (
            <Button variant="ghost" className="w-full" onClick={() => setVisible((n) => n + PAGE_SIZE)}>
              Show older polls ({polls.length - visible} more)
            </Button>
          ) : null}
        </div>
      )}

      <CreatePollDialog
        key={createOpen ? 'open' : 'closed'}
        open={createOpen}
        onOpenChange={setCreateOpen}
        tripId={tripId}
        onCreated={() => router.refresh()}
      />
    </div>
  );
}

function PollCard({
  poll,
  memberCount,
  creatorName,
  viewerMemberId,
  canVote,
  canClose,
  busyKey,
  pending,
  onVote,
  onClose,
}: {
  poll: PollView;
  memberCount: number;
  creatorName: string;
  viewerMemberId: string | null;
  canVote: boolean;
  canClose: boolean;
  busyKey: string | null;
  pending: boolean;
  onVote: (optionId: string) => void;
  onClose: () => void;
}) {
  const tally = useMemo(() => tallyOptions(poll.options), [poll.options]);
  const part = participation(tally.totalVotes, memberCount);
  const isOpen = poll.status === 'open';

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold leading-snug text-white">{poll.question}</h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            by {creatorName} · {part.voted} of {Math.max(part.eligible, part.voted)} voted
            {poll.myOptionId ? ' · you voted' : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isOpen ? <Badge>open</Badge> : <Badge variant="muted">closed</Badge>}
          {canClose ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={pending}
              onClick={onClose}
              title="Close this poll"
            >
              {busyKey === `${poll.id}:close` ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              Close
            </Button>
          ) : null}
        </div>
      </div>

      <div className="mt-3 space-y-1.5">
        {tally.results.map((option) => {
          const mine = poll.myOptionId === option.id;
          const busy = busyKey === `${poll.id}:${option.id}`;
          const interactive = canVote && isOpen && !mine;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => onVote(option.id)}
              disabled={!interactive || pending}
              className={cn(
                'relative flex w-full items-center gap-2 overflow-hidden rounded-xl border px-3 py-2 text-left text-sm transition',
                mine
                  ? 'border-emerald-400/50 bg-emerald-400/10'
                  : 'border-white/10 bg-white/[0.02]',
                interactive ? 'hover:border-emerald-400/40 hover:bg-emerald-400/5' : 'cursor-default',
              )}
            >
              <span
                className={cn(
                  'absolute inset-y-0 left-0 -z-0 transition-[width] duration-300',
                  option.leading ? 'bg-emerald-400/15' : 'bg-white/5',
                )}
                style={{ width: `${option.voteCount === 0 ? 0 : Number(option.percent)}%` }}
              />
              <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-300" />
                ) : mine ? (
                  <Check className="h-4 w-4 text-emerald-300" />
                ) : (
                  <CircleDot className="h-3.5 w-3.5 text-slate-600" />
                )}
              </span>
              <span className={cn('relative flex-1 truncate', mine ? 'text-emerald-100' : 'text-slate-200')}>
                {option.label}
              </span>
              <span className="relative tabular-nums text-xs text-slate-400">
                {option.voteCount} · {option.percent}%
              </span>
            </button>
          );
        })}
      </div>

      {!isOpen ? (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
          <Lock className="h-3 w-3" /> Voting is closed.
        </p>
      ) : !viewerMemberId ? (
        <p className="mt-2 text-[11px] text-slate-500">Join the trip to vote.</p>
      ) : (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
          <BarChart3 className="h-3 w-3" /> Tap an option to vote. You can change it while the poll
          is open. Individual votes stay private.
        </p>
      )}
    </div>
  );
}

function CreatePollDialog({
  open,
  onOpenChange,
  tripId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tripId: string;
  onCreated: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [error, setError] = useState<string | null>(null);

  function setOption(index: number, value: string) {
    setOptions((prev) => prev.map((o, i) => (i === index ? value : o)));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = options.map((o) => o.trim()).filter(Boolean);
    if (!question.trim()) {
      setError('Ask a question.');
      return;
    }
    if (cleaned.length < 2) {
      setError('Add at least two options.');
      return;
    }
    setError(null);

    startTransition(async () => {
      const result = await createPoll({ tripId, question, options: cleaned });
      if (!result.ok) {
        setError(result.message ?? 'Could not create the poll.');
        return;
      }
      toast.success('Poll created');
      onOpenChange(false);
      onCreated();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="New poll"
        description="Single choice: every member gets one vote and can change it until the poll closes."
      >
        <form onSubmit={submit} className="space-y-4">
          <Field label="Question" htmlFor="poll-question">
            <Input
              id="poll-question"
              value={question}
              placeholder="Where should we stay in Jaipur?"
              maxLength={200}
              onChange={(e) => setQuestion(e.target.value)}
            />
          </Field>

          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Options</p>
            {options.map((option, index) => (
              <div key={index} className="flex gap-2">
                <Input
                  value={option}
                  placeholder={`Option ${index + 1}`}
                  maxLength={80}
                  aria-label={`Option ${index + 1}`}
                  onChange={(e) => setOption(index, e.target.value)}
                />
                {options.length > 2 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="shrink-0 hover:text-rose-300"
                    onClick={() => setOptions((prev) => prev.filter((_, i) => i !== index))}
                    title="Remove option"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                ) : null}
              </div>
            ))}
            {options.length < 10 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setOptions((prev) => [...prev, ''])}
              >
                <Plus className="h-4 w-4" /> Add option
              </Button>
            ) : null}
          </div>

          {error ? (
            <p className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-sm text-rose-200">
              {error}
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="flex-1" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Vote className="h-4 w-4" />}
              Create poll
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
