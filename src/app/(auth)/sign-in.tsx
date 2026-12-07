import { EmptyState, Screen } from '@/components/ui';
import { phaseLabel } from '@/constants/roadmap';

export default function SignInScreen() {
  return (
    <Screen scroll={false}>
      <EmptyState
        icon="log-in-outline"
        title="Sign in"
        message={`Email sign-in, password recovery and secure sessions are built in ${phaseLabel(2)}.`}
      />
    </Screen>
  );
}
