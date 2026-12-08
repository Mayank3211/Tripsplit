import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { loadTripForRequest } from '@/server/data';
import { getSession } from '@/server/session';
import type { PackingItemRow } from '@/server/types';
import { PackingView } from './packing-view';

export const dynamic = 'force-dynamic';

export default async function PackingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const { trip } = await loadTripForRequest(id, session.userId);
  if (!trip) notFound();

  const supabase = await createClient();
  const { data: items } = await supabase
    .from('packing_items')
    .select('*')
    .eq('trip_id', id)
    .order('created_at', { ascending: true });

  return (
    <PackingView
      tripId={trip.trip.id}
      closed={trip.trip.status === 'closed'}
      viewerMemberId={trip.viewer?.id ?? null}
      members={trip.members.map((member) => ({
        id: member.id,
        name: member.displayName,
        type: member.memberType,
        leftAt: member.leftAt?.toISOString() ?? null,
      }))}
      items={((items ?? []) as PackingItemRow[]).map((item) => ({
        id: item.id,
        title: item.title,
        category: item.category,
        assignedMemberId: item.assigned_member_id,
        isPacked: item.is_packed,
        packedBy: item.packed_by,
        packedAt: item.packed_at,
        createdByMember: item.created_by_member,
        version: item.version,
        createdAt: item.created_at,
      }))}
    />
  );
}
