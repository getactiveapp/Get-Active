import { Share } from 'react-native';

import { attachLikes, type PostWithContext, POST_SELECT } from '@/features/posts';
import { supabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

import { type FeedScope, type ReportReason, postShareMessage } from './labels';

export const FEED_PAGE_SIZE = 20;

type Fn = Database['public']['Functions'];
export type Connection = Fn['my_connections']['Returns'][number];
export type BlockedMember = Fn['my_blocked_members']['Returns'][number];
export type OpenReport = Fn['list_open_reports']['Returns'][number];
export type FriendFinderSettings = Database['public']['Tables']['friend_finder_settings']['Row'];

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export interface FeedPost extends PostWithContext {
  /** Why it's in "For you" (e.g. "You’re going"), from the database. */
  reason: string | null;
}

/** One page of the campus feed. The database ranks and filters; RLS decides visibility. */
export async function loadFeed(scope: FeedScope, offset = 0): Promise<FeedPost[]> {
  const c = client();
  const { data: ranked, error } = await c.rpc('campus_feed', {
    p_scope: scope,
    p_limit: FEED_PAGE_SIZE,
    p_offset: offset,
  });
  if (error) throw error;
  const rows = ranked ?? [];
  if (!rows.length) return [];
  const { data, error: postsError } = await c
    .from('posts')
    .select(POST_SELECT)
    .in(
      'id',
      rows.map((r) => r.post_id),
    );
  if (postsError) throw postsError;
  const posts = await attachLikes(data as unknown as Omit<PostWithContext, 'liked'>[]);
  const byId = new Map(posts.map((p) => [p.id, p]));
  return rows.flatMap((r) => {
    const p = byId.get(r.post_id);
    return p ? [{ ...p, reason: r.reason }] : [];
  });
}

export async function likePost(postId: string, userId: string) {
  const { error } = await client().from('post_likes').insert({ post_id: postId, user_id: userId });
  if (error && error.code !== '23505') throw error;
}

export async function unlikePost(postId: string, userId: string) {
  const { error } = await client()
    .from('post_likes')
    .delete()
    .eq('post_id', postId)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function hidePost(postId: string, userId: string) {
  const { error } = await client().from('post_hides').insert({ post_id: postId, user_id: userId });
  if (error && error.code !== '23505') throw error;
}

/** System share sheet; counted only when the member actually shared. */
export async function sharePostOutside(
  post: { id: string; body: string },
  authorName: string,
): Promise<boolean> {
  const result = await Share.share({ message: postShareMessage(post, authorName) });
  if (result.action !== Share.sharedAction) return false;
  const { error } = await client().rpc('share_post', { p_post_id: post.id });
  if (error) throw error;
  return true;
}

/** Share with Friend Finder connections (they get a "Shared posts" notification). */
export async function sharePostWith(postId: string, recipientIds: string[]): Promise<number> {
  const { data, error } = await client().rpc('share_post', {
    p_post_id: postId,
    p_recipient_ids: recipientIds,
  });
  if (error) throw error;
  return data;
}

export async function reportContent(input: {
  reason: ReportReason;
  postId?: string;
  userId?: string;
  eventId?: string;
  hypeManMessageId?: string;
  details: string;
}): Promise<string> {
  const { data, error } = await client().rpc('report_content', {
    p_reason: input.reason,
    p_post_id: input.postId,
    p_user_id: input.userId,
    p_event_id: input.eventId,
    p_hype_man_message_id: input.hypeManMessageId,
    p_details: input.details.trim(),
  });
  if (error) throw error;
  return data;
}

export async function blockMember(memberId: string, me: { userId: string; universityId: string }) {
  const { error } = await client()
    .from('user_blocks')
    .insert({ blocker_id: me.userId, blocked_id: memberId, university_id: me.universityId });
  if (error && error.code !== '23505') throw error;
}

export async function unblockMember(memberId: string, userId: string) {
  const { error } = await client()
    .from('user_blocks')
    .delete()
    .eq('blocker_id', userId)
    .eq('blocked_id', memberId);
  if (error) throw error;
}

export async function listBlockedMembers(): Promise<BlockedMember[]> {
  const { data, error } = await client().rpc('my_blocked_members');
  if (error) throw error;
  return data ?? [];
}

// --- Friend Finder -------------------------------------------------------------------

export async function loadFriendFinderSettings(
  userId: string,
): Promise<FriendFinderSettings | null> {
  const { data, error } = await client()
    .from('friend_finder_settings')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export interface FriendFinderSettingsInput {
  discoverable: boolean;
  show_class_year: boolean;
  show_shared_events: boolean;
  intro: string;
  ask_me_about: string;
}

export async function saveFriendFinderSettings(
  input: FriendFinderSettingsInput,
  me: { userId: string; universityId: string },
): Promise<FriendFinderSettings> {
  const { data, error } = await client()
    .from('friend_finder_settings')
    .upsert({
      user_id: me.userId,
      university_id: me.universityId,
      ...input,
      intro: input.intro.trim(),
      ask_me_about: input.ask_me_about.trim(),
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

/** A Friend Finder card. Interests are labels with shared ones first. */
export interface FriendFinderCandidate {
  user_id: string;
  display_name: string;
  avatar_path: string | null;
  account_type: Connection['account_type'];
  major: string | null;
  university_name: string;
  class_year: number | null;
  intro: string;
  ask_me_about: string;
  interests: string[];
  shared_interests: string[];
  shared_events: string[];
  same_class_year: boolean;
  verified: boolean;
  /** Everyone you haven't answered yet (the "N new" pill). */
  remaining: number;
}

/** Next cards for Discover: opted-in, verified, same-university members you haven't answered. */
export async function loadCandidates(limit = 10): Promise<FriendFinderCandidate[]> {
  const { data, error } = await client().rpc('friend_finder_candidates', { p_limit: limit });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    ...r,
    interests: r.interests ?? [],
    shared_interests: r.shared_interests ?? [],
    shared_events: r.shared_events ?? [],
    remaining: Number(r.remaining ?? 0),
  })) as FriendFinderCandidate[];
}

export type SwipeResult = 'passed' | 'liked' | 'matched';

/**
 * Like or pass. Likes stay private until they're mutual; a mutual like creates the private
 * connection and tells the other person. The database caps likes per day.
 */
export async function swipe(
  userId: string,
  action: 'like' | 'pass',
): Promise<{ result: SwipeResult; connectionId: string | null }> {
  const { data, error } = await client().rpc('friend_finder_swipe', {
    p_user_id: userId,
    p_action: action,
  });
  if (error) throw error;
  const row = data?.[0];
  return {
    result: (row?.result ?? 'passed') as SwipeResult,
    connectionId: row?.connection_id ?? null,
  };
}

/** Counts how many profiles the current member has passed on. */
export async function countPassedProfiles(): Promise<number> {
  const { count, error } = await client()
    .from('friend_finder_swipes')
    .select('target_id', { count: 'exact', head: true })
    .eq('action', 'pass');
  if (error) throw error;
  return count ?? 0;
}

/** Brings back everyone you passed on. Returns how many. */
export async function resetPasses(): Promise<number> {
  const { data, error } = await client().rpc('friend_finder_reset_passes');
  if (error) throw error;
  return data ?? 0;
}

/** Invite matches to an event (they get an in-app notification). Returns how many were sent. */
export async function inviteToEvent(eventId: string, recipientIds: string[]): Promise<number> {
  const { data, error } = await client().rpc('invite_to_event', {
    p_event_id: eventId,
    p_recipient_ids: recipientIds,
  });
  if (error) throw error;
  return data ?? 0;
}

export async function removeConnection(connectionId: string) {
  const { data, error } = await client()
    .from('friend_connections')
    .delete()
    .eq('id', connectionId)
    .select('id');
  if (error) throw error;
  if (!data.length) throw new Error('That connection was already removed.');
}

export async function listConnections(): Promise<Connection[]> {
  const { data, error } = await client().rpc('my_connections');
  if (error) throw error;
  return data ?? [];
}

export interface ConnectionUpcomingEvent {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  location_name: string;
}

export interface ConnectionWithEvents {
  connection_id: string;
  user_id: string;
  display_name: string;
  username: string | null;
  avatar_path: string | null;
  account_type: Connection['account_type'];
  major: string | null;
  graduation_year: number | null;
  connected_at: string;
  upcoming_events: ConnectionUpcomingEvent[];
}

function parseUpcomingEvents(raw: unknown): ConnectionUpcomingEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: ConnectionUpcomingEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (
      typeof r.id === 'string' &&
      typeof r.title === 'string' &&
      typeof r.starts_at === 'string' &&
      typeof r.ends_at === 'string'
    ) {
      out.push({
        id: r.id,
        title: r.title,
        starts_at: r.starts_at,
        ends_at: r.ends_at,
        location_name: typeof r.location_name === 'string' ? r.location_name : '',
      });
    }
  }
  return out;
}

/** Mutual Friend Finder connections along with the published upcoming events each is going to. */
export async function listConnectionsWithEvents(): Promise<ConnectionWithEvents[]> {
  const { data, error } = await client().rpc('my_connections_with_events');
  if (error) throw error;
  return (data ?? []).map((row) => ({
    connection_id: row.connection_id,
    user_id: row.user_id,
    display_name: row.display_name,
    username: row.username ?? null,
    avatar_path: row.avatar_path ?? null,
    account_type: row.account_type,
    major: row.major ?? null,
    graduation_year: row.graduation_year ?? null,
    connected_at: row.connected_at,
    upcoming_events: parseUpcomingEvents(row.upcoming_events),
  }));
}

// --- Moderation ----------------------------------------------------------------------

export async function listOpenReports(): Promise<OpenReport[]> {
  const { data, error } = await client().rpc('list_open_reports');
  if (error) throw error;
  return data ?? [];
}

export type ReportAction = 'remove_post' | 'dismiss' | 'resolve';

export async function resolveReport(reportId: string, action: ReportAction, note: string) {
  const { data, error } = await client().rpc('resolve_report', {
    p_report_id: reportId,
    p_action: action,
    p_note: note.trim() || undefined,
  });
  if (error) throw error;
  return data;
}
