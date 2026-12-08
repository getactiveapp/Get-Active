import { Share } from 'react-native';

import { attachLikes, type PostWithContext, POST_SELECT } from '@/features/posts';
import { supabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

import { type FeedScope, type ReportReason, postShareMessage } from './labels';

export const FEED_PAGE_SIZE = 20;

type Fn = Database['public']['Functions'];
export type FriendFinderMatch = Fn['friend_finder_matches']['Returns'][number];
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
  details: string;
}): Promise<string> {
  const { data, error } = await client().rpc('report_content', {
    p_reason: input.reason,
    p_post_id: input.postId,
    p_user_id: input.userId,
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
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function loadMatches(interest: string | null, offset = 0) {
  const { data, error } = await client().rpc('friend_finder_matches', {
    p_interest: interest ?? undefined,
    p_limit: 20,
    p_offset: offset,
  });
  if (error) throw error;
  return data ?? [];
}

export async function requestConnection(userId: string) {
  const { data, error } = await client().rpc('request_connection', { p_user_id: userId });
  if (error) throw error;
  return data;
}

export async function respondConnection(connectionId: string, accept: boolean) {
  const { data, error } = await client().rpc('respond_connection', {
    p_connection_id: connectionId,
    p_accept: accept,
  });
  if (error) throw error;
  return data;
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
