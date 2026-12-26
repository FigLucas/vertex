import HeliosNetwork from 'helios-network';

export type NetworkFile = Pick<File, 'name' | 'arrayBuffer'>;

// Helios cannot infer the type of null attributes. Older Vertex exports can
// contain them on the graph, nodes or links; an absent attribute is equivalent
// for display and leaves all available values untouched.
function withoutNullAttributes(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, attribute]) => attribute !== null));
}

export async function importNetworkFile(file: NetworkFile) {
  const format = file.name.split('.').at(-1)?.toLowerCase();
  if (!['xnet', 'bxnet', 'json'].includes(format ?? '')) {
    throw new Error('Escolha um arquivo .xnet, .bxnet ou .json.');
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new Error('Não foi possível ler o arquivo selecionado. Selecione-o novamente.');
  }
  if (!buffer.byteLength) throw new Error('O arquivo está vazio.');

  let network: HeliosNetwork;
  try {
    const bytes = new Uint8Array(buffer);
    if (format === 'json') {
      const json: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (!json || typeof json !== 'object' || !('nodes' in json) || !Array.isArray(json.nodes)) {
        throw new Error('JSON sem coleção de nós.');
      }
      const data = json as Record<string, unknown> & { nodes: unknown[] };
      network = await HeliosNetwork.fromNodeLinkJSON({
        ...data,
        graph: withoutNullAttributes(data.graph),
        nodes: data.nodes.map(withoutNullAttributes),
        ...(Array.isArray(data.links) ? { links: data.links.map(withoutNullAttributes) } : {}),
        ...(Array.isArray(data.edges) ? { edges: data.edges.map(withoutNullAttributes) } : {}),
      });
    } else {
      network = format === 'xnet'
        ? await HeliosNetwork.fromXNet(bytes)
        : await HeliosNetwork.fromBXNet(bytes);
    }
  } catch (error) {
    console.error('Falha ao ler arquivo de rede.', error);
    throw new Error(format === 'json'
      ? 'JSON inválido ou incompatível. Use uma rede com nodes e links (ou edges).'
      : `Não foi possível ler o arquivo ${format!.toUpperCase()}. Verifique se ele é uma rede válida nesse formato.`);
  }

  if (!network.nodeCount) {
    network.dispose();
    throw new Error('O arquivo não contém nós para exibir.');
  }
  return network;
}
