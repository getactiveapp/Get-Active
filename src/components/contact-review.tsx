import { useState } from 'react';
import { View } from 'react-native';

import { Button, Input, Notice, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import { reviewOrganizationContact } from '@/features/organizations';
import { logger } from '@/lib/logger';
import { useTheme } from '@/theme';

export interface ContactReviewProps {
  organizationId: string;
  contact: {
    contact_email?: string | null;
    contact_phone?: string | null;
    website_url?: string | null;
    instagram_handle?: string | null;
  };
  onReviewed: () => void;
}

export function contactLines(c: ContactReviewProps['contact']): string[] {
  return [
    c.contact_email ?? '',
    c.contact_phone ?? '',
    c.website_url ?? '',
    c.instagram_handle ? `@${c.instagram_handle}` : '',
  ].filter(Boolean);
}

/** University Admins approve or reject an organization's contact details (reason needed to reject). */
export function ContactReview({ organizationId, contact, onReviewed }: ContactReviewProps) {
  const { spacing } = useTheme();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function review(approve: boolean) {
    if (!approve && !reason.trim()) {
      setError('Give a reason for rejecting. The owner sees it.');
      return;
    }
    setBusy(approve ? 'approve' : 'reject');
    setError(null);
    try {
      await reviewOrganizationContact(organizationId, approve, reason);
      onReviewed();
    } catch (e) {
      logger.warn('Contact review failed', e);
      setError(authErrorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={{ gap: spacing.sm }}>
      {contactLines(contact).map((line) => (
        <Text key={line} selectable>
          {line}
        </Text>
      ))}
      <Input
        label="Reason (required to reject; the owner sees it)"
        value={reason}
        onChangeText={setReason}
        maxLength={300}
      />
      {error ? <Notice tone="error" message={error} /> : null}
      <Button
        label="Approve contact details"
        size="md"
        loading={busy === 'approve'}
        disabled={busy !== null}
        onPress={() => void review(true)}
      />
      <Button
        label="Reject contact details"
        size="md"
        variant="outline"
        loading={busy === 'reject'}
        disabled={busy !== null}
        onPress={() => void review(false)}
      />
    </View>
  );
}
