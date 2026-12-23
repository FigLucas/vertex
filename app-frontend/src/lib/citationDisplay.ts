import { AttributeType } from 'helios-network';
import type HeliosNetwork from 'helios-network';
import type { MapperChannelConfig } from 'helios-web';
import { getNodeColorMapping } from './nodeAttributes';

export type TargetOption = { id: string; label: string; values: string[] };
export type TargetGroup = { value: string; ids: string[]; common: string[][]; count: number };
export type TargetIndex = { targets: TargetOption[]; groups: TargetGroup[]; attribute: string; supportsCommon: boolean };
export type TargetMode = 'any' | 'all' | 'common';

export function matchingTargetValues(index: TargetIndex, selected: string[], mode: TargetMode): { values: string[]; count: number } {
  if (!selected.length || (mode === 'common' && (selected.length < 2 || !index.supportsCommon))) return { values: [], count: 0 };
  const matches = index.groups.filter(group => mode === 'any' ? selected.some(id => group.ids.includes(id))
    : mode === 'all' ? selected.every(id => group.ids.includes(id))
    : group.common.some(collaboration => selected.every(id => collaboration.includes(id))));
  return { values: matches.map(group => group.value), count: matches.reduce((total, group) => total + group.count, 0) };
}

/** Uses source work memberships rather than assuming two separately cited works are a collaboration. */
export function citationTargetIndex(network: HeliosNetwork): TargetIndex {
  const supportsCommon = Boolean(network.getNodeAttributeInfo('FiltroAlvos'));
  const attribute = supportsCommon ? 'FiltroAlvos' : 'AlvosCitados';
  const empty = { targets: [], groups: [], attribute, supportsCommon };
  if (!network.getNodeAttributeInfo('AlvosCitadosDetalhes') || !network.getNodeAttributeInfo(attribute)) return empty;
  const targets = new Map<string, {label: string; values: Set<string>}>();
  const groups = new Map<string, TargetGroup>();
  const textAt = (name: string, node: number) => {
    const info = network.getNodeAttributeInfo(name);
    if (info?.type === AttributeType.String) return network.getNodeStringAttribute(name, node);
    if (info?.type === AttributeType.Category) {
      const id = network.getNodeAttributeBuffer(name).view[node];
      return network.getNodeAttributeCategoryDictionary(name).entries.find(entry => entry.id === id)?.label ?? '';
    }
    return '';
  };
  network.withBufferAccess(() => {
    for (const node of network.nodeIndices) {
      const raw = textAt('AlvosCitadosDetalhes', node);
      const group = textAt(attribute, node);
      let data: unknown;
      try { data = JSON.parse(raw || '[]'); } catch { continue; }
      if (!Array.isArray(data) || !group) continue;
      const ids: string[] = [];
      for (const target of data) {
        if (!target || typeof target.id !== 'string' || typeof target.label !== 'string') continue;
        ids.push(target.id);
        const value = targets.get(target.id) ?? { label: target.label, values: new Set<string>() };
        value.values.add(group);
        targets.set(target.id, value);
      }
      let common: string[][] = [];
      if (supportsCommon) {
        try {
          const parsed: unknown = JSON.parse(group);
          if (parsed && typeof parsed === 'object' && 'comuns' in parsed && Array.isArray(parsed.comuns)) {
            common = parsed.comuns.filter((entry): entry is string[] => Array.isArray(entry) && entry.every(id => typeof id === 'string'));
          }
        } catch { /* invalid metadata cannot establish a collaboration */ }
      }
      const existing = groups.get(group);
      if (existing) existing.count += 1;
      else groups.set(group, { value: group, ids, common, count: 1 });
    }
  }, { nodeIndices: true });
  if (network.getNodeAttributeInfo(attribute)?.type === AttributeType.String) {
    network.categorizeNodeAttribute(attribute, { sortOrder: 'frequency' });
  }
  return { targets: [...targets].map(([id, entry]) => ({ id, label: entry.label, values: [...entry.values] })),
    groups: [...groups.values()], attribute, supportsCommon };
}

// Retained for callers that only need the list of target options.
export function citationTargetOptions(network: HeliosNetwork): TargetOption[] {
  return citationTargetIndex(network).targets;
}

export function citationRoleStyles(network: HeliosNetwork): {size: MapperChannelConfig; outline: MapperChannelConfig} | null {
  if (!network.getNodeAttributeInfo('PapelNaRede')) return null;
  const mapping = getNodeColorMapping(network, 'PapelNaRede', ['#ffbe55', '#52aaff', '#db8cff']);
  const domain = mapping.config.domain;
  if (!domain || domain.length !== mapping.groups.length) return null;
  const isSource = (label: string) => label === 'Trabalho citado' || label === 'Citado e citante';
  return {
    size: {type: 'categorical', attributes: 'PapelNaRede', domain, range: mapping.groups.map(group => isSource(group.label) ? 15 : 7), defaultValue: 7},
    outline: {type: 'categorical', attributes: 'PapelNaRede', domain, range: mapping.groups.map(group => isSource(group.label) ? 2 : 0), defaultValue: 0},
  };
}
