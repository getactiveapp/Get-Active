import { EmptyState, Screen } from '@/components/ui';
import { phaseLabel } from '@/constants/roadmap';

export default function SignUpScreen() {
  return (
    <Screen scroll={false}>
      <EmptyState
        icon="person-add-outline"
        title="Create your account"
        message={`Account creation for Students, Faculty, Staff and Alumni, plus university verification, is built in ${phaseLabel(2)}.`}
      />
    </Screen>
  );
}
