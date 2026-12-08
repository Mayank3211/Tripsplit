import { notFound } from 'next/navigation';
import { loadTripForRequest } from '@/server/data';
import { getSession } from '@/server/session';
import { MembersView } from './members-view';

export const dynamic = 'force-dynamic';

export default async function MembersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const { trip } = await loadTripForRequest(id, session.userId);
  if (!trip) notFound();

  return (
    <MembersView
      tripId={trip.trip.id}
      tripName={trip.trip.name}
      startDate={trip.trip.start_date}
      endDate={trip.trip.end_date}
      timezone={trip.trip.timezone}
      currency={trip.trip.currency}
      version={trip.trip.version}
      isAdmin={Boolean(trip.isAdmin)}
      closed={trip.trip.status === 'closed'}
      joinCode={trip.trip.join_code}
      members={trip.members.map((member) => ({
        id: member.id,
        name: member.displayName,
        type: member.memberType,
        role: member.role,
        joinedAt: member.joinedAt?.toISOString() ?? null,
        leftAt: member.leftAt?.toISOString() ?? null,
        isViewer: member.id === trip.viewer?.id,
      }))}
    />
  );
}
