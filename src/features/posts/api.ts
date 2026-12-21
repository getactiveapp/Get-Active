import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { signedUrl } from '@/lib/signed-url';
import { supabase } from '@/lib/supabase';
import type { Post } from '@/types/database';

export const POSTS_PAGE_SIZE = 20;
export const POST_IMAGE_BUCKET = 'post-images';
export const POST_IMAGE_WIDTH = 1280;

function client() {
  if (!supabase) throw new Error('Backend not configured');
  return supabase;
}

export const POST_SELECT =
  '*, author:profiles!posts_author_id_fkey(id, display_name, avatar_path, account_type), organization:organizations(id, name, logo_path), event:events(id, title, starts_at, location_name)';

export interface PostWithContext extends Post {
  author: {
    id: string;
    display_name: string;
    avatar_path: string | null;
    account_type: string;
  } | null;
  organization: { id: string; name: string; logo_path: string | null } | null;
  event: { id: string; title: string; starts_at: string; location_name: string } | null;
  /** Did the signed-in member like it? (Only counts are public.) */
  liked: boolean;
}

type PostRow = Omit<PostWithContext, 'liked'>;

/** Adds the signed-in member's own likes to a page of posts (one round trip). */
export async function attachLikes(posts: PostRow[]): Promise<PostWithContext[]> {
  if (!posts.length) return [];
  const { data, error } = await client().rpc('my_post_likes', {
    p_post_ids: posts.map((p) => p.id),
  });
  if (error) throw error;
  const liked = new Set<string>(data ?? []);
  return posts.map((p) => ({ ...p, liked: liked.has(p.id) }));
}

export interface PostFilter {
  organizationId?: string;
  authorId?: string;
  /** Only posts not tied to an organization (an author's own posts). */
  personalOnly?: boolean;
  before?: string;
  limit?: number;
}

/** Newest first. RLS decides what you may read (alumni rule, suspended organizations). */
export async function listPosts(filter: PostFilter): Promise<PostWithContext[]> {
  let q = client().from('posts').select(POST_SELECT);
  if (filter.organizationId) q = q.eq('organization_id', filter.organizationId);
  if (filter.authorId) q = q.eq('author_id', filter.authorId);
  if (filter.personalOnly) q = q.is('organization_id', null);
  if (filter.before) q = q.lt('created_at', filter.before);
  const { data, error } = await q
    .order('created_at', { ascending: false })
    .limit(filter.limit ?? POSTS_PAGE_SIZE);
  if (error) throw error;
  return attachLikes(data as unknown as PostRow[]);
}

export async function getPost(id: string): Promise<PostWithContext | null> {
  const { data, error } = await client()
    .from('posts')
    .select(POST_SELECT)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const [post] = await attachLikes([data as unknown as PostRow]);
  return post ?? null;
}

export interface NewPost {
  body: string;
  organizationId: string | null;
  eventId: string | null;
}

export async function createPost(
  input: NewPost,
  owner: { userId: string; universityId: string },
): Promise<Post> {
  const { data, error } = await client()
    .from('posts')
    .insert({
      body: input.body.trim(),
      organization_id: input.organizationId,
      event_id: input.eventId,
      author_id: owner.userId,
      university_id: owner.universityId,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function updatePostBody(id: string, body: string): Promise<Post> {
  const { data, error } = await client()
    .from('posts')
    .update({ body: body.trim() })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function removePostEventLink(id: string): Promise<Post> {
  const { data, error } = await client()
    .from('posts')
    .update({ event_id: null })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function deletePost(post: Pick<Post, 'id' | 'image_path'>) {
  const c = client();
  if (post.image_path) {
    const { error: removeError } = await c.storage
      .from(POST_IMAGE_BUCKET)
      .remove([post.image_path]);
    if (removeError) throw removeError;
  }
  const { data, error } = await c.from('posts').delete().eq('id', post.id).select('id');
  if (error) throw error;
  if (data.length === 0) throw new Error('You can’t remove this post.');
}

export function postImagePath(post: Pick<Post, 'id' | 'university_id'>, now = Date.now()): string {
  return `${post.university_id}/${post.id}/${now}.jpg`;
}

export async function uploadPostImage(
  post: Pick<Post, 'id' | 'university_id' | 'image_path'>,
  localUri: string,
): Promise<string> {
  const rendered = await ImageManipulator.manipulate(localUri)
    .resize({ width: POST_IMAGE_WIDTH })
    .renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  const body = await (await fetch(saved.uri)).arrayBuffer();
  const c = client();
  const path = postImagePath(post);
  const { error: uploadError } = await c.storage
    .from(POST_IMAGE_BUCKET)
    .upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (uploadError) throw uploadError;
  const { error: updateError } = await c
    .from('posts')
    .update({ image_path: path })
    .eq('id', post.id);
  if (updateError) {
    await c.storage.from(POST_IMAGE_BUCKET).remove([path]);
    throw updateError;
  }
  if (post.image_path && post.image_path !== path) {
    const { error: removeError } = await c.storage
      .from(POST_IMAGE_BUCKET)
      .remove([post.image_path]);
    if (removeError) throw removeError;
  }
  return path;
}

export async function removePostImage(post: Pick<Post, 'id' | 'image_path'>) {
  if (!post.image_path) return;
  const c = client();
  const { error } = await c.from('posts').update({ image_path: null }).eq('id', post.id);
  if (error) throw error;
  const { error: removeError } = await c.storage.from(POST_IMAGE_BUCKET).remove([post.image_path]);
  if (removeError) throw removeError;
}

export function postImageUrl(path: string): Promise<string> {
  return signedUrl(POST_IMAGE_BUCKET, path);
}

// ---------- Pre-publish safety check (Phase 15) ----------

export const POST_SUBMIT_FUNCTION = 'post-submit';

export type PostModerationStatus = 'screening' | 'pending_review' | 'published' | 'rejected';

export interface PostScreeningResult {
  status: PostModerationStatus;
  message: string | null;
}

/**
 * Runs the safety check (Edge Function post-submit) on a post that is waiting in "screening":
 * new posts, and posts whose text or photo was edited. The post is published, held for a
 * University Admin, or rejected. If the call fails the post stays hidden from other members.
 */
export async function submitPostForScreening(id: string): Promise<PostScreeningResult> {
  const { data, error } = await client().functions.invoke(POST_SUBMIT_FUNCTION, {
    body: { post_id: id },
  });
  if (error) {
    const context = (error as { context?: unknown }).context;
    if (context && typeof (context as Response).json === 'function') {
      let body: { error?: string } = {};
      try {
        body = (await (context as Response).json()) as { error?: string };
      } catch {
        // fall through to the generic message
      }
      if (body.error) throw new Error(body.error);
    }
    throw error;
  }
  return data as PostScreeningResult;
}

export interface PostReviewRow {
  post_id: string;
  body: string;
  image_path: string | null;
  moderation_status: string;
  author_id: string;
  author_name: string;
  organization_name: string | null;
  queue_reason: string;
  screening: unknown;
  rejection_reason: string | null;
  submitted_at: string | null;
  created_at: string;
}

/** Posts held for review (moderators only; the database checks the permission). */
export async function listPostReviewQueue(): Promise<PostReviewRow[]> {
  const { data, error } = await client().rpc('post_review_queue');
  if (error) throw error;
  return (data ?? []) as PostReviewRow[];
}

/** Approve (publish) or reject a held post. Rejecting needs a reason; both are audited. */
export async function moderateHeldPost(
  postId: string,
  action: 'approve' | 'reject',
  note: string,
): Promise<string> {
  const { data, error } = await client().rpc('moderate_held_post', {
    p_post_id: postId,
    p_action: action,
    p_note: note.trim() || undefined,
  });
  if (error) throw error;
  return data as string;
}

/** Plain-language status for the author (and moderators) when a post isn't live. */
export function postModerationNotice(
  post: Pick<Post, 'moderation_status' | 'rejection_reason'>,
): { title: string; message: string; tone: 'yellow' | 'danger' } | null {
  switch (post.moderation_status) {
    case 'screening':
      return {
        title: 'Checking your post',
        message:
          'Your post is getting a quick safety check. Only you can see it until it’s published. If it stays here, open it and tap “Run safety check”.',
        tone: 'yellow',
      };
    case 'pending_review':
      return {
        title: 'Waiting for review',
        message:
          'A University Admin will take a quick look at your post before it goes live. Only you can see it for now.',
        tone: 'yellow',
      };
    case 'rejected':
      return {
        title: 'Not published',
        message:
          post.rejection_reason ??
          'Your post wasn’t published because it may not follow the community rules. Edit it and try again.',
        tone: 'danger',
      };
    default:
      return null;
  }
}
