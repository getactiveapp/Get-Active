import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Button, ChoiceList, Input, Notice, Screen, Text } from '@/components/ui';
import {
  YARD,
  YARD_REPORT_REASONS,
  reportListing,
  validateYardReport,
  yardErrorMessage,
} from '@/features/yard';
import { logger } from '@/lib/logger';
import type { YardReportReason } from '@/types/database';

/** Spec §40: report a Yard listing. Three reports from different members hide it for review. */
export default function ReportYardListingScreen() {
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const [reason, setReason] = useState<YardReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  async function submit() {
    const invalid = validateYardReport(reason, details);
    if (invalid || !reason || !id) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await reportListing(id, reason, details);
      setDone(true);
    } catch (e) {
      logger.warn('Yard report failed', e);
      setError(yardErrorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  if (done) {
    return (
      <Screen edges={['left', 'right']}>
        <Notice
          tone="success"
          title="Thanks for telling us"
          message="A University Admin will review it. The seller isn’t told who reported the listing."
        />
        <Button label="Done" onPress={() => router.back()} />
      </Screen>
    );
  }
  return (
    <Screen edges={['left', 'right']} keyboardAware>
      <Text variant="subheading">What’s wrong with {title ? `“${title}”` : 'this listing'}?</Text>
      <ChoiceList
        label="Reason"
        choices={YARD_REPORT_REASONS}
        value={reason}
        onChange={setReason}
      />
      <Input
        label={reason === 'other' ? 'Details' : 'Details (optional)'}
        value={details}
        onChangeText={setDetails}
        multiline
        maxLength={YARD.reportDetailsMax}
        style={{ minHeight: 100, textAlignVertical: 'top' }}
        hint={`${details.trim().length}/${YARD.reportDetailsMax}`}
      />
      <Text variant="caption" color="textMuted">
        If someone is in danger, contact campus police or call 911.
      </Text>
      {error ? <Notice tone="error" message={error} /> : null}
      <Button label="Send report" loading={saving} onPress={() => void submit()} />
    </Screen>
  );
}
