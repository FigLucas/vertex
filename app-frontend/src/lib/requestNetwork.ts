import HeliosNetwork from 'helios-network';

export async function postRequest(endpoint: string, body: object, signal?: AbortSignal, accept = 'application/json') {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: accept },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Could not connect to the backend. Check that the API is running.');
  }
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const detail = data && typeof data === 'object' && 'detail' in data ? data.detail : null;
    throw new Error(typeof detail === 'string' ? detail : 'The API could not process the network. Check the query or the nodes and edges.');
  }
  return response;
}

export async function requestNetwork(endpoint: string, body: object, signal?: AbortSignal) {
  const response = await postRequest(endpoint, body, signal);
  return readNetworkData(await response.json().catch(() => null));
}

export async function readNetworkData(data: unknown) {
  if (!data || typeof data !== 'object' || !('nodes' in data) || !Array.isArray(data.nodes)
    || !data.nodes.length || !('links' in data) || !Array.isArray(data.links)) {
    throw new Error('The API returned an invalid or empty network.');
  }
  const metadata: Record<string, unknown> = 'graph' in data && data.graph && typeof data.graph === 'object' && !Array.isArray(data.graph)
    ? data.graph as Record<string, unknown> : {};
  // Helios cannot infer the type of a graph attribute with a null value.
  const graph = Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== null));
  try {
    return { network: await HeliosNetwork.fromNodeLinkJSON({ ...data, graph }), metadata };
  } catch (error) {
    throw new Error('Could not read the network returned by the API.', { cause: error });
  }
}
