import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { importNetworkFile } from '../src/lib/importNetwork';
import { getNodeAttributes, getNodeColorMapping } from '../src/lib/nodeAttributes';

function fileFromBytes(name: string, bytes: Uint8Array) {
  return { name, arrayBuffer: async () => Uint8Array.from(bytes).buffer };
}

function textFile(name: string, text: string) {
  return fileFromBytes(name, new TextEncoder().encode(text));
}

for (const extension of ['json', 'xnet', 'bxnet']) {
  test(`importa ${extension.toUpperCase()} preservando nós, arestas e atributos de grupo`, async () => {
    const bytes = await readFile(new URL(`./fixtures/rede-exemplo.${extension}`, import.meta.url));
    const network = await importNetworkFile(fileFromBytes(`rede.${extension}`, bytes));
    try {
      assert.equal(network.nodeCount, 3);
      assert.equal(network.edgeCount, 2);
      assert.ok(network.getOutNeighbors(0).nodes.includes(1));
      assert.ok(network.getOutNeighbors(1).nodes.includes(2));
      assert.ok(getNodeAttributes(network).includes('group'));
      assert.ok(getNodeAttributes(network).includes('score'));
      assert.equal(network.getNodeStringAttribute('label', 0), 'Alfa');
      const mapping = getNodeColorMapping(network, 'group', ['#ff0000', '#0000ff']);
      assert.equal(mapping.groupCount, 2);
      assert.deepEqual(mapping.groups.map(({ label, count }) => ({ label, count })), [
        { label: 'Equipe A', count: 2 }, { label: 'Equipe B', count: 1 },
      ]);
    } finally {
      network.dispose();
    }
  });
}

test('JSON aceita edges e nós isolados, e a extensão não diferencia maiúsculas', async () => {
  const network = await importNetworkFile(textFile('exemplo.JSON', JSON.stringify({
    nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    edges: [{ source: 'a', target: 'b' }],
  })));
  try {
    assert.equal(network.nodeCount, 3);
    assert.equal(network.edgeCount, 1);
  } finally {
    network.dispose();
  }
});

test('importa JSON bibliográfico antigo com atributos nulos e preserva os dados disponíveis', async () => {
  const network = await importNetworkFile(textFile('antiga.json', JSON.stringify({
    directed: true,
    graph: { query: null, source: 'OpenAlex' },
    nodes: [
      { id: 'W1', title: null, abstract: null, label: 'Artigo A' },
      { id: 'W2', title: 'Artigo B', abstract: 'Resumo disponível', label: 'Artigo B' },
    ],
    links: [{ source: 'W1', target: 'W2', weight: null }],
  })));
  try {
    assert.equal(network.nodeCount, 2);
    assert.equal(network.edgeCount, 1);
    assert.ok(network.getOutNeighbors(0).nodes.includes(1));
    assert.equal(network.getOutNeighbors(1).nodes.length, 0);
    assert.equal(network.getNodeStringAttribute('abstract', 1), 'Resumo disponível');
    assert.equal(network.getNodeStringAttribute('label', 0), 'Artigo A');
  } finally {
    network.dispose();
  }
});

test('rejeita extensão incompatível, arquivo vazio e JSON sem uma rede válida', async () => {
  await assert.rejects(importNetworkFile(textFile('rede.txt', '')), /\.xnet, \.bxnet or \.json/);
  await assert.rejects(importNetworkFile(textFile('rede.xnet', '')), /file is empty/);
  await assert.rejects(importNetworkFile(textFile('rede.json', '{')), /Invalid or incompatible JSON/);
  await assert.rejects(importNetworkFile(textFile('rede.json', '{"unrelated":true}')), /Invalid or incompatible JSON/);
  await assert.rejects(importNetworkFile(textFile('rede.json', '{"nodes":[],"links":[]}')), /contains no nodes/);
  await assert.rejects(importNetworkFile({ name: 'rede.json', arrayBuffer: async () => { throw new Error('unreadable'); } }), /select it again/);
});

test('uma falha de leitura permite importar outro arquivo válido depois', async () => {
  await assert.rejects(importNetworkFile(textFile('rede.xnet', 'não é XNET')), /Could not read/);
  await assert.rejects(importNetworkFile(textFile('rede.bxnet', 'não é BXNET')), /Could not read/);
  const bytes = await readFile(new URL('./fixtures/rede-exemplo.json', import.meta.url));
  const network = await importNetworkFile(fileFromBytes('rede.json', bytes));
  try {
    assert.equal(network.nodeCount, 3);
    assert.equal(network.edgeCount, 2);
  } finally {
    network.dispose();
  }
});
