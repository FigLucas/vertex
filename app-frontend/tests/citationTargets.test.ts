import assert from 'node:assert/strict';
import { test } from 'node:test';
import HeliosNetwork from 'helios-network';
import { getNodeColorMapping } from '../src/lib/nodeAttributes';
import { articleFromNode } from '../src/lib/articleDetails';
import { analysisCsv, ARTICLE_COLUMNS } from '../src/lib/analysisCsv';

test('colore os alvos citados e mantém a combinação nos detalhes e no CSV', async () => {
  const network = await HeliosNetwork.fromNodeLinkJSON({ nodes: [
    { id: 'W1', AlvosCitados: 'Ana (A1)' },
    { id: 'W2', AlvosCitados: 'Ana (A1) + Bruno (A2)' },
    { id: 'W3', AlvosCitados: 'Bruno (A2)' },
  ], links: [{source:'W1', target:'W2'}, {source:'W2', target:'W3'}] });
  try {
    const mapping = getNodeColorMapping(network, 'AlvosCitados', ['#ff0000', '#00ff00', '#0000ff']);
    assert.equal(mapping.groupCount, 3);
    assert.deepEqual(new Set(mapping.groups.map((group) => group.label)), new Set(['Ana (A1)', 'Ana (A1) + Bruno (A2)', 'Bruno (A2)']));
    const indices = network.withBufferAccess(() => [...network.nodeIndices], { nodeIndices: true });
    assert.equal(articleFromNode(network, indices[1]).citationTargets, 'Ana (A1) + Bruno (A2)');
    const csv = await analysisCsv([{id: 'W2', AlvosCitados: articleFromNode(network, indices[1]).citationTargets}], ARTICLE_COLUMNS).text();
    assert.match(csv, /AlvosCitados/);
    assert.match(csv, /Ana \(A1\) \+ Bruno \(A2\)/);
  } finally { network.dispose(); }
});

test('destaca trabalhos citados com cores fixas, inclusive quando também são citantes', async () => {
  const network = await HeliosNetwork.fromNodeLinkJSON({ nodes: [
    { id: 'W1', PapelNaRede: 'Trabalho citado' },
    { id: 'W2', PapelNaRede: 'Artigo citante' },
    { id: 'W3', PapelNaRede: 'Artigo citante' },
    { id: 'W4', PapelNaRede: 'Citado e citante' },
  ], links: [{source:'W2', target:'W1'}, {source:'W3', target:'W4'}] });
  try {
    const mapping = getNodeColorMapping(network, 'PapelNaRede', ['#000001', '#000002', '#000003']);
    assert.deepEqual(Object.fromEntries(mapping.groups.map(({label, color}) => [label, color])), {
      'Trabalho citado': '#ffbe55', 'Artigo citante': '#52aaff', 'Citado e citante': '#db8cff',
    });
    const indices = network.withBufferAccess(() => [...network.nodeIndices], { nodeIndices: true });
    assert.equal(articleFromNode(network, indices[0]).networkRole, 'Trabalho citado');
    assert.equal(articleFromNode(network, indices[3]).networkRole, 'Citado e citante');
  } finally { network.dispose(); }
});

test('mostra cada autor e mantém artigos compartilhados nos dois filtros', async () => {
  const { citationTargetOptions, citationRoleStyles } = await import('../src/lib/citationDisplay');
  const ana = {id:'A1', label:'Ana (A1)'};
  const bruno = {id:'A2', label:'Bruno (A2)'};
  const network = await HeliosNetwork.fromNodeLinkJSON({ nodes: [
    { id:'W1', PapelNaRede:'Trabalho citado', AlvosCitados:'Ana (A1)', AlvosCitadosDetalhes:JSON.stringify([ana]) },
    { id:'W2', PapelNaRede:'Artigo citante', AlvosCitados:'Ana (A1) + Bruno (A2)', AlvosCitadosDetalhes:JSON.stringify([ana, bruno]) },
    { id:'W3', PapelNaRede:'Citado e citante', AlvosCitados:'Bruno (A2)', AlvosCitadosDetalhes:JSON.stringify([bruno]) },
  ], links: [{source:'W2',target:'W1'}, {source:'W2',target:'W3'}] });
  try {
    const options = citationTargetOptions(network);
    assert.deepEqual(options.find(target => target.id === 'A1')?.values, ['Ana (A1)', 'Ana (A1) + Bruno (A2)']);
    assert.deepEqual(options.find(target => target.id === 'A2')?.values, ['Ana (A1) + Bruno (A2)', 'Bruno (A2)']);
    assert.deepEqual(citationTargetOptions(network), options);
    const role = citationRoleStyles(network)!;
    const sizes = new Map((role.size.domain ?? []).map((id, index) => [id, role.size.range?.[index]]));
    const entries = network.getNodeAttributeCategoryDictionary('PapelNaRede').entries;
    assert.equal(sizes.get(entries.find(item => item.label === 'Trabalho citado')?.id!), 15);
    assert.equal(sizes.get(entries.find(item => item.label === 'Citado e citante')?.id!), 15);
    assert.equal(sizes.get(entries.find(item => item.label === 'Artigo citante')?.id!), 7);
  } finally { network.dispose(); }
});

test('distingue autores citados separadamente de trabalho em coautoria', async () => {
  const { citationTargetIndex, matchingTargetValues } = await import('../src/lib/citationDisplay');
  const a={id:'A1',label:'Ana (A1)'}, b={id:'A2',label:'Bruno (A2)'}, c={id:'A3',label:'Carlos (A3)'};
  const node = (id: string, all: typeof a[], common: string[][]) => ({id, AlvosCitados: all.map(x => x.label).join(' + '), AlvosCitadosDetalhes: JSON.stringify(all), FiltroAlvos: JSON.stringify({ids:all.map(x => x.id),comuns:common})});
  const network = await HeliosNetwork.fromNodeLinkJSON({ nodes: [node('W1',[a],[]), node('W2',[a,b],[]), node('W3',[a,b],[['A1','A2']]), node('W4',[a,b,c],[['A1','A2','A3']])], links: [{source:'W1',target:'W2'},{source:'W2',target:'W3'},{source:'W3',target:'W4'}] });
  try {
    const index = citationTargetIndex(network);
    assert.equal(index.supportsCommon, true);
    assert.equal(matchingTargetValues(index, ['A1','A2'], 'any').count, 4);
    assert.equal(matchingTargetValues(index, ['A1','A2'], 'all').count, 3);
    assert.equal(matchingTargetValues(index, ['A1','A2'], 'common').count, 2);
    assert.equal(matchingTargetValues(index, ['A1','A2','A3'], 'common').count, 1);
    assert.equal(matchingTargetValues(index, ['A2','A3'], 'common').count, 1);
    assert.equal(matchingTargetValues(index, ['A1'], 'common').count, 0);
    assert.deepEqual(citationTargetIndex(network), index);
  } finally { network.dispose(); }
});
