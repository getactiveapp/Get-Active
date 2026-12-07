import { EmptyState, Screen } from '@/components/ui';
import { phaseLabel } from '@/constants/roadmap';

export default function HypeManScreen() {
  return (
    <Screen scroll={false} edges={['left', 'right', 'bottom']}>
      <EmptyState
        icon="chatbubble-ellipses-outline"
        title="HYPE MAN is warming up"
        message={`Ask about tonight’s events, the weather, and what’s popular on campus. HYPE MAN is built in ${phaseLabel(8)}, using verified Get Active data.`}
      />
    </Screen>
  );
}
