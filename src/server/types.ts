/** Row shapes returned by Supabase/PostgREST. Money arrives as TEXT. */

export interface TripRow {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  currency: string;
  timezone: string;
  join_code: string;
  status: 'active' | 'closed';
  closed_at: string | null;
  version: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  origin_name: string | null;
  destination_name: string | null;
  stop_count: number;
}

export interface MemberRow {
  id: string;
  trip_id: string;
  user_id: string | null;
  member_type: 'user' | 'placeholder';
  display_name: string;
  role: 'admin' | 'member';
  joined_at: string | null;
  left_at: string | null;
  claimed_at: string | null;
  created_at: string;
}

export interface StopRow {
  id: string;
  trip_id: string;
  position: number;
  name: string;
  lat: number | null;
  lng: number | null;
  arrival_at: string | null;
  departure_at: string | null;
  stay_minutes: number | null;
  notes: string | null;
  mode_from_prev: 'car' | 'bus' | 'train' | 'flight' | 'bike' | 'walking' | null;
}

export interface ExpenseRow {
  id: string;
  trip_id: string;
  title: string;
  category: 'stay' | 'food' | 'transport' | 'activities' | 'shopping' | 'other';
  expense_at: string;
  paid_by: string;
  split_type: 'equal' | 'exact';
  is_fixed: boolean;
  has_override: boolean;
  notes: string | null;
  version: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  amount_paise_text: string;
}

export interface ShareRow {
  expense_id: string;
  member_id: string;
  trip_id: string;
  inclusion_reason: 'auto' | 'override' | 'assigned_placeholder';
  member_joined_at: string | null;
  member_left_at: string | null;
  share_paise_text: string;
}

export interface PaymentRow {
  id: string;
  trip_id: string;
  from_member: string;
  to_member: string;
  paid_at: string;
  note: string | null;
  created_at: string;
  amount_paise_text: string;
}

export interface PackingItemRow {
  id: string;
  trip_id: string;
  title: string;
  category: 'clothing' | 'toiletries' | 'documents' | 'electronics' | 'medicines' | 'essentials';
  assigned_member_id: string | null;
  is_packed: boolean;
  packed_by: string | null;
  packed_at: string | null;
  created_by_member: string;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface PollRow {
  id: string;
  trip_id: string;
  question: string;
  status: 'open' | 'closed';
  created_by_member: string;
  closed_by_member: string | null;
  closed_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface PollOptionRow {
  id: string;
  poll_id: string;
  trip_id: string;
  label: string;
  position: number;
  created_at: string;
}

export interface PollVoteRow {
  poll_id: string;
  member_id: string;
  option_id: string;
  trip_id: string;
  created_at: string;
  updated_at: string;
}

export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string; data?: T };
