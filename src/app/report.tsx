import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Button, ChoiceList, Input, Notice, Screen, Text } from '@/components/ui';
import { authErrorMessage } from '@/features/auth';
import {
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  type ReportReason,
  reportContent,
  validateReport,
} from '@/features/social';
import { logger } from '@/lib/logger';

/**
 * Spec §26, §44, §56: report a post, a member, an event or a HYPE MAN reply. University Admins
 * review reports (Yard listings have their own report screen with The Yard's reasons).
 */
export default function ReportScreen() {
  const params = useLocalSearchParams<{
    postId?: string;
    userId?: string;
    eventId?: string;
    messageId?: string;
    name?: string;
  }>();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const target = params.postId
    ? 'this post'
    : params.eventId
      ? params.name
        ? `“${params.name}”`
        : 'this event'
      : params.messageId
        ? 'this HYPE MAN reply'
        : params.name || 'this member';
  const doneMessage = params.eventId
    ? 'A University Admin will review it. If 3 members report an event, it’s hidden until they decide. Your name isn’t shown to the host.'
    : params.messageId
      ? 'A University Admin will review the reply and the question you asked, to make HYPE MAN better. Nothing else from your chats is shared.'
      : 'A University Admin will review it. We’ll let you know when they do. Your name isn’t shown to the person you reported.';

  async function submit() {
    const invalid = validateReport(reason, details);
    if (invalid || !reason) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await reportContent({
        reason,
        postId: params.postId || undefined,
        eventId: params.postId ? undefined : params.eventId || undefined,
        hypeManMessageId:
          params.postId || params.eventId ? undefined : params.messageId || undefined,
        userId: params.postId || params.eventId || params.messageId ? undefined : params.userId,
        details,
      });
      setDone(true);
    } catch (e) {
      logger.warn('Report failed', e);
      setError(authErrorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  if (done) {
    return (
      <Screen edges={['left', 'right']}>
        <Notice tone="success" title="Thanks for telling us" message={doneMessage} />
        <Button label="Done" onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Text variant="subheading">What’s wrong with {target}?</Text>
      <ChoiceList label="Reason" choices={REPORT_REASONS} value={reason} onChange={setReason} />
      <Input
        label={reason === 'other' ? 'Details' : 'Details (optional)'}
        value={details}
        onChangeText={setDetails}
        multiline
        maxLength={REPORT_DETAILS_MAX}
        style={{ minHeight: 100, textAlignVertical: 'top' }}
        hint={`${details.trim().length}/${REPORT_DETAILS_MAX}`}
      />
      <Text variant="caption" color="textMuted">
        If someone is in danger, contact campus police or call 911.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Send report" loading={saving} onPress={() => void submit()} />
    </Screen>
  );
}
