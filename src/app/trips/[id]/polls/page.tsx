import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { loadTripForRequest } from '@/server/data';
import { getSession } from '@/server/session';
import type { PollOptionRow, PollRow, PollVoteRow } from '@/server/types';
import { PollsView } from './polls-view';

export const dynamic = 'force-dynamic';

export default async function PollsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const { trip } = await loadTripForRequest(id, session.userId);
  if (!trip) notFound();

  const supabase = await createClient();
  const [pollsResult, optionsResult, votesResult, resultsResult] = await Promise.all([
    supabase.from('polls').select('*').eq('trip_id', id).order('created_at', { ascending: false }),
    supabase.from('poll_options').select('*').eq('trip_id', id).order('position', { ascending: true }),
    supabase.from('poll_votes').select('*').eq('trip_id', id),
    supabase.rpc('get_poll_results', { p_trip_id: id }),
  ]);

  const polls = (pollsResult.data ?? []) as PollRow[];
  const options = (optionsResult.data ?? []) as PollOptionRow[];
  const myVotes = (votesResult.data ?? []) as PollVoteRow[];
  const counts = new Map<string, number>();
  for (const row of (resultsResult.data ?? []) as { poll_id: string; option_id: string; vote_count: number }[]) {
    counts.set(`${row.poll_id}:${row.option_id}`, row.vote_count);
  }

  const myVoteByPoll = new Map(myVotes.map((vote) => [vote.poll_id, vote.option_id]));
  const activeMembers = trip.members.filter(
    (member) => member.memberType === 'user' && !member.leftAt,
  );

  return (
    <PollsView
      tripId={trip.trip.id}
      closed={trip.trip.status === 'closed'}
      viewerMemberId={trip.viewer?.id ?? null}
      viewerLeft={Boolean(trip.viewer?.leftAt)}
      isAdmin={Boolean(trip.isAdmin)}
      memberCount={activeMembers.length}
      memberNames={Object.fromEntries(trip.members.map((m) => [m.id, m.displayName]))}
      polls={polls.map((poll) => ({
        id: poll.id,
        question: poll.question,
        status: poll.status,
        createdAt: poll.created_at,
        closedAt: poll.closed_at,
        createdByMember: poll.created_by_member,
        myOptionId: myVoteByPoll.get(poll.id) ?? null,
        options: options
          .filter((option) => option.poll_id === poll.id)
          .map((option) => ({
            id: option.id,
            label: option.label,
            position: option.position,
            voteCount: counts.get(`${poll.id}:${option.id}`) ?? 0,
          })),
      }))}
    />
  );
}
