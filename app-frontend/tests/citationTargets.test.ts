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
