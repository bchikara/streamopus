import HostView from './HostView';

interface ProducerViewProps {
  sessionId: string;
}

// Producer view is same as host view for now
export default function ProducerView({ sessionId }: ProducerViewProps) {
  return <HostView sessionId={sessionId} role="producer" />;
}
