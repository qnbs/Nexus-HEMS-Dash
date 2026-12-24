import { useNumberFormat } from '../../lib/use-number-format';
export function LatencyLabel({ latencyMs }: { latencyMs: number }) {
  const { num } = useNumberFormat();
  if (latencyMs <= 0) return null;
  return <span className="font-mono text-(--color-muted) text-[10px]">{num(latencyMs, 0)}ms</span>;
}
