import type { Json } from '@/types/database';

export interface AdminAnnouncement {
  id: string;
  title: string;
  body: string;
  audience: string[];
  authorName: string | null;
  createdAt: string;
  recipientCount: number;
  openedCount: number;
  withdrawnAt: string | null;
  withdrawReason: string | null;
  push: { delivered: number; sent: number; failed: number; pending: number; skipped: number };
}

function obj(v: Json | undefined): Record<string, Json | undefined> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
const num = (v: Json | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: Json | undefined) => (typeof v === 'string' ? v : null);

export function parseAdminAnnouncements(data: Json): AdminAnnouncement[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((raw) => {
    const o = obj(raw);
    const id = str(o.id);
    const title = str(o.title);
    const createdAt = str(o.created_at);
    if (!id || !title || !createdAt) return [];
    const push = obj(o.push);
    return [
      {
        id,
        title,
        body: str(o.body) ?? '',
        audience: Array.isArray(o.audience)
          ? o.audience.filter((a): a is string => typeof a === 'string')
          : [],
        authorName: str(o.author_name),
        createdAt,
        recipientCount: num(o.recipient_count),
        openedCount: num(o.opened_count),
        withdrawnAt: str(o.withdrawn_at),
        withdrawReason: str(o.withdraw_reason),
        push: {
          delivered: num(push.delivered),
          sent: num(push.sent) + num(push.sending),
          failed: num(push.failed),
          pending: num(push.pending),
          skipped: num(push.skipped),
        },
      },
    ];
  });
}
