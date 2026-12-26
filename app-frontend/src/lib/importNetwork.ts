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
    throw new Error('Choose an .xnet, .bxnet or .json file.');
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new Error('Could not read the selected file. Please select it again.');
  }
  if (!buffer.byteLength) throw new Error('The file is empty.');

  let network: HeliosNetwork;
  try {
    const bytes = new Uint8Array(buffer);
    if (format === 'json') {
      const json: unknown = JSON.parse(new TextDecoder().decode(bytes));
      if (!json || typeof json !== 'object' || !('nodes' in json) || !Array.isArray(json.nodes)) {
        throw new Error('JSON has no node collection.');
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
    console.error('Failed to read network file.', error);
    throw new Error(format === 'json'
      ? 'Invalid or incompatible JSON. Use a network with nodes and links (or edges).'
      : `Could not read the ${format!.toUpperCase()} file. Verify that it is a valid network in this format.`);
  }

  if (!network.nodeCount) {
    network.dispose();
    throw new Error('The file contains no nodes to display.');
  }
  return network;
}
