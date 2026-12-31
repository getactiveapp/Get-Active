import { Platform } from 'react-native';

export type PlayBillingPlan = 'active_member' | 'active_alum';

export const PLAY_PACKAGE_NAME = 'com.getactive.app';
export const PLAY_BASE_PLAN_ID = 'monthly';

export const PLAY_PRODUCT_IDS: Record<PlayBillingPlan, string> = {
  active_member: 'get_active_member_monthly',
  active_alum: 'get_active_alum_monthly',
};

/** Android uses Google Play Billing; iOS keeps Stripe external checkout unchanged. */
export function isAndroidPlayBilling(): boolean {
  return Platform.OS === 'android';
}
