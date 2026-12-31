import { describe, expect, it, jest } from '@jest/globals';

import { profileUpdate } from '@/features/profile/profile-form';

import { buildAnswer } from '../../supabase/functions/hype-man/lib/answer';
import { isClearlyOffTopic } from '../../supabase/functions/hype-man/lib/safety';
import {
  handleEvent,
  type DisputeOrRefundArgs,
  type StripeEvent,
  type WebhookDeps,
} from '../../supabase/functions/stripe-webhook/lib/handler';

describe('Pre-launch audit regression tests', () => {
  describe('F-06: Stripe webhook dispute and refund handling', () => {
    function makeDeps(onDispute: (args: DisputeOrRefundArgs) => Promise<string>): WebhookDeps {
      return {
        livemode: false,
        getSubscription: jest.fn<WebhookDeps['getSubscription']>(),
        apply: jest.fn<WebhookDeps['apply']>().mockResolvedValue('applied'),
        applyDisputeOrRefund: onDispute,
        record: jest
          .fn<WebhookDeps['record']>()
          .mockImplementation((_id: string, _t: string, out: string) => Promise.resolve(out)),
      };
    }

    it('revokes entitlement on charge.dispute.created', async () => {
      const onDispute = jest
        .fn<(args: DisputeOrRefundArgs) => Promise<string>>()
        .mockResolvedValue('revoked');
      const evt: StripeEvent = {
        id: 'evt_dispute_123456',
        type: 'charge.dispute.created',
        livemode: false,
        data: { object: { customer: 'cus_abc123', reason: 'fraudulent' } },
      };
      const out = await handleEvent(evt, makeDeps(onDispute));
      expect(out).toBe('revoked');
      expect(onDispute).toHaveBeenCalledWith({
        p_event_id: 'evt_dispute_123456',
        p_event_type: 'charge.dispute.created',
        p_customer_id: 'cus_abc123',
        p_subscription_id: null,
        p_reason: 'fraudulent',
      });
    });

    it('revokes entitlement on full charge.refunded and ignores partial refunds', async () => {
      const onDispute = jest
        .fn<(args: DisputeOrRefundArgs) => Promise<string>>()
        .mockResolvedValue('revoked');
      const partial: StripeEvent = {
        id: 'evt_refund_partial',
        type: 'charge.refunded',
        livemode: false,
        data: {
          object: { customer: 'cus_abc123', refunded: false, amount: 799, amount_refunded: 200 },
        },
      };
      expect(await handleEvent(partial, makeDeps(onDispute))).toBe('ignored_partial_refund');
      expect(onDispute).not.toHaveBeenCalled();

      const full: StripeEvent = {
        id: 'evt_refund_full123',
        type: 'charge.refunded',
        livemode: false,
        data: {
          object: { customer: 'cus_abc123', refunded: true, amount: 799, amount_refunded: 799 },
        },
      };
      expect(await handleEvent(full, makeDeps(onDispute))).toBe('revoked');
      expect(onDispute).toHaveBeenCalledTimes(1);
    });
  });

  describe('F-14 & F-19: HYPE MAN grounding, off-topic guard, and link stripping', () => {
    it('blocks obvious homework, essay, and coding prompts server-side', () => {
      expect(isClearlyOffTopic('Write me an essay about the Civil War')).toBe(true);
      expect(isClearlyOffTopic('Write python code for binary search')).toBe(true);
      expect(isClearlyOffTopic('Solve this calculus integral for me')).toBe(true);
      expect(isClearlyOffTopic('What events are happening on campus tonight?')).toBe(false);
      expect(isClearlyOffTopic('Is the career fair still open?')).toBe(false);
    });

    it('strips injected external URLs from AI suggestions', () => {
      const ans = buildAnswer(
        {
          facts: [],
          suggestions: ['Check out https://evil.example/phish for free tickets!'],
          event_refs: [],
        },
        null,
        new Map(),
      );
      expect(ans).not.toBeNull();
      expect(ans!.suggestions[0]).toBe('Check out [link removed] for free tickets!');
    });
  });

  describe('F-17: Case-insensitive lowercase username normalization', () => {
    it('lowercases usernames before saving profile updates', () => {
      const update = profileUpdate(
        {
          displayName: 'Jalen Martin',
          username: '  Jalen_CSU  ',
          bio: 'Hello',
          jobTitle: '',
          graduationYear: '2026',
          major: 'Marketing',
        },
        'student',
      );
      expect(update.username).toBe('jalen_csu');
    });
  });
});
