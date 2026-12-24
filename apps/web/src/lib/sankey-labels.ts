import type { TFunction } from 'i18next';
import type { SankeyNodeId } from '../workers/worker-types';

export function sankeyNodeLabel(t: TFunction<'translation'>, id: SankeyNodeId): string {
  return t(`sankey.node.${id}`);
}

export function sankeyLinkTooltip(
  t: TFunction<'translation'>,
  sourceId: SankeyNodeId,
  targetId: SankeyNodeId,
  power: string,
): string {
  return t('sankey.linkTooltip', {
    source: sankeyNodeLabel(t, sourceId),
    target: sankeyNodeLabel(t, targetId),
    power,
  });
}

export function sankeyNodeTooltip(
  t: TFunction<'translation'>,
  id: SankeyNodeId,
  power: string,
): string {
  return t('sankey.nodeTooltip', {
    name: sankeyNodeLabel(t, id),
    power,
  });
}

export function sankeyNodeDisplay(
  t: TFunction<'translation'>,
  id: SankeyNodeId,
  power: string,
  compact: boolean,
): string {
  const name = sankeyNodeLabel(t, id);
  if (compact) return name;
  return t('sankey.nodeWithPower', { name, power });
}
