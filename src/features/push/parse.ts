import type { Json } from '@/types/database';

export interface PushDeliverySummary {
  days: number;
  devices: { ios: number; android: number };
  statuses: Partial<
    Record<'pending' | 'sending' | 'sent' | 'delivered' | 'failed' | 'skipped', number>
  >;
  errors: { error: string; count: number }[];
}

function obj(v: Json | undefined): Record<string, Json | undefined> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
const num = (v: Json | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function parsePushDeliverySummary(data: Json): PushDeliverySummary {
  const root = obj(data);
  const devices = obj(root.devices);
  const statuses: PushDeliverySummary['statuses'] = {};
  for (const [k, v] of Object.entries(obj(root.statuses))) {
    if (['pending', 'sending', 'sent', 'delivered', 'failed', 'skipped'].includes(k)) {
      statuses[k as keyof PushDeliverySummary['statuses']] = num(v);
    }
  }
  const errors = Array.isArray(root.errors)
    ? root.errors.flatMap((e) => {
        const o = obj(e);
        return typeof o.error === 'string' ? [{ error: o.error, count: num(o.count) }] : [];
      })
    : [];
  return {
    days: num(root.days),
    devices: { ios: num(devices.ios), android: num(devices.android) },
    statuses,
    errors,
  };
}
