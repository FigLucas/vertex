import { useMemo, useState } from 'react';
import type { FilterRule } from 'helios-web';
import { downloadBlob } from '../lib/networkExport';
import { postRequest } from '../lib/requestNetwork';
import { doiUrl } from '../lib/articleDetails';
import { analysisCsv, ARTICLE_COLUMNS } from '../lib/analysisCsv';

type Item = Record<string, unknown> & { id: string | number };
type Link = Record<string, unknown> & { source: string | number; target: string | number };
type Network = { nodes: Item[]; links: Link[]; graph?: Record<string, unknown> };
type Metrics = { id: string | number; degree: number; betweenness: number };
type Props = { getNetwork: () => Promise<Blob>; applyFilters: (rules: FilterRule[]) => void };

export default function NetworkAnalysis({ getNetwork, applyFilters }: Props) {
  const [network, setNetwork] = useState<Network | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [query, setQuery] = useState('');
  const [field, setField] = useState('title');
  const [cluster, setCluster] = useState('');
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');
  const [minimum, setMinimum] = useState('');
  const [metrics, setMetrics] = useState<Metrics[]>([]);
  const [comparison, setComparison] = useState<{ time: number; groups: number; sizes: number[] }[]>([]);
  const [times, setTimes] = useState('0.5, 1, 2');
  const [selectedCluster, setSelectedCluster] = useState('');
  async function prepare() {
    setWorking(true); setError('');
    try {
      const snapshot = JSON.parse(await (await getNetwork()).text()) as Network;
      setNetwork(snapshot);
      const saved = typeof snapshot.graph?.vertex_settings === 'string' ? JSON.parse(snapshot.graph.vertex_settings) : null;
      if (saved && typeof saved === 'object') {
        if (typeof saved.query === 'string') setQuery(saved.query);
        if (['title','doi','authors','institutions'].includes(saved.field)) setField(saved.field);
        if (typeof saved.cluster === 'string') setCluster(saved.cluster);
        if (typeof saved.yearFrom === 'string') setYearFrom(saved.yearFrom);
        if (typeof saved.yearTo === 'string') setYearTo(saved.yearTo);
        if (typeof saved.minimum === 'string') setMinimum(saved.minimum);
        if (typeof saved.times === 'string') setTimes(saved.times);
      }
    }
    catch { setError('Could not prepare network analysis.'); }
    finally { setWorking(false); }
  }
  const clusters = useMemo(() => [...new Set((network?.nodes ?? []).map((n) => String(n.ClusterName ?? '')).filter(Boolean))].sort(), [network]);
  const filtered = useMemo(() => (network?.nodes ?? []).filter((n) => {
    const year = Number(n.publication_year);
    return (!query || String(n[field] ?? '').toLocaleLowerCase().includes(query.toLocaleLowerCase()))
      && (!cluster || n.ClusterName === cluster)
      && (!yearFrom || (Number.isFinite(year) && year >= Number(yearFrom)))
      && (!yearTo || (Number.isFinite(year) && year <= Number(yearTo)))
      && (!minimum || Number(n.cited_by_count ?? -1) >= Number(minimum));
  }), [network, query, field, cluster, yearFrom, yearTo, minimum]);
  const years = useMemo(() => {
    const counts = new Map<number, number>();
    for (const node of filtered) { const year = Number(node.publication_year); if (year >= 1800 && year <= 2100) counts.set(year, (counts.get(year) ?? 0) + 1); }
    return [...counts].sort((a, b) => a[0] - b[0]);
  }, [filtered]);
  const maxYearCount = Math.max(1, ...years.map(([, count]) => count));
  const visibleIds = useMemo(() => new Set(filtered.map((node) => String(node.id))), [filtered]);
  const activeLinks = (network?.links ?? []).filter((link) => visibleIds.has(String(link.source)) && visibleIds.has(String(link.target)));
  function apply() {
    if (filtered.length === 0) { setError('No articles match the filters; adjust them before applying them to the network.'); return; }
    setError('');
    const rules: FilterRule[] = [];
    if (query) rules.push({ type: 'categorical', attribute: field, values: [...new Set(filtered.map((node) => String(node[field] ?? '')).filter(Boolean))] });
    if (cluster) rules.push({ type: 'categorical', attribute: 'ClusterName', values: [cluster] });
    if (yearFrom || yearTo) rules.push({ type: 'numeric', attribute: 'publication_year', min: Number(yearFrom || 1800), max: Number(yearTo || 2100) });
    if (minimum) rules.push({ type: 'numeric', attribute: 'cited_by_count', min: Number(minimum), max: Number.MAX_SAFE_INTEGER });
    applyFilters(rules);
  }
  async function calculate() {
    if (!network) return;
    setWorking(true); setError('');
    try {
      const response = await postRequest('/api/networks/analyze', { network });
      const data = await response.json() as { nodes: Metrics[] };
      setMetrics(data.nodes);
    } catch (e) { setError(e instanceof Error ? e.message : 'Analysis failed.'); }
    finally { setWorking(false); }
  }
  async function compare() {
    if (!network) return;
    const values = times.split(/[,;\s]+/).filter(Boolean).map(Number);
    if (!values.length || values.length > 8 || values.some((v) => !Number.isFinite(v) || v < 0.01 || v > 100)) { setError('Enter 1 to 8 comma-separated values between 0.01 and 100.'); return; }
    setWorking(true); setError(''); setComparison([]);
    try {
      const results = [];
      for (const time of values) {
        const response = await postRequest('/api/networks/cluster', { network, markov_time: time, ...(network.graph?.relation === 'similarity' ? { weights: 'weight' } : {}) });
        const result = await response.json() as Network;
        const counts = new Map<string, number>();
        for (const node of result.nodes) { const group = String(node.ClusterIndex); counts.set(group, (counts.get(group) ?? 0) + 1); }
        results.push({ time, groups: counts.size, sizes: [...counts.values()].sort((a, b) => b - a) });
      }
      setComparison(results);
    } catch (e) { setError(e instanceof Error ? e.message : 'Comparison failed.'); }
    finally { setWorking(false); }
  }
  const top = [...metrics].sort((a, b) => b.betweenness - a.betweenness).slice(0, 10);
  return <details className="analysis-panel"><summary>Explore and analyze network</summary>
    {!network ? <p><button type="button" onClick={() => void prepare()} disabled={working}>Prepare analysis</button> Uses the displayed network without querying OpenAlex.</p> : <>
      <p>Filters affect the visualization and table but do not recalculate clusters. Analysis and comparison use the full displayed network.</p>
      <div className="analysis-fields">
        <label>Search in <select value={field} onChange={(e) => setField(e.target.value)}><option value="title">Title</option><option value="doi">DOI</option><option value="authors">Authors</option><option value="institutions">Institutions</option></select></label>
        <label>Text <input value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <label>Cluster <select value={cluster} onChange={(e) => setCluster(e.target.value)}><option value="">All</option>{clusters.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>From <input type="number" value={yearFrom} onChange={(e) => setYearFrom(e.target.value)} /></label>
        <label>To <input type="number" value={yearTo} onChange={(e) => setYearTo(e.target.value)} /></label>
        <label>Minimum citations <input type="number" min="0" value={minimum} onChange={(e) => setMinimum(e.target.value)} /></label>
        <button onClick={apply} type="button">Apply to network</button>
        <button onClick={() => { setQuery(''); setCluster(''); setYearFrom(''); setYearTo(''); setMinimum(''); applyFilters([]); }} type="button">Clear filters</button>
      </div>
      <p>{filtered.length} of {network.nodes.length} articles match the filters.</p>
      <details><summary>Matching articles</summary><ul>{filtered.slice(0, 100).map((n) => <li key={String(n.id)}>{String(n.title || n.label || n.id)} {n.publication_year ? `(${n.publication_year})` : ''} {doiUrl(String(n.doi ?? '')) && <a href={doiUrl(String(n.doi))!} target="_blank" rel="noreferrer">DOI</a>}</li>)}</ul>{filtered.length > 100 && <p>Showing the first 100; export CSV for the complete list.</p>}</details>
      <details><summary>Explore clusters</summary><label>Cluster <select value={selectedCluster} onChange={(e) => setSelectedCluster(e.target.value)}><option value="">Select</option>{clusters.map((c) => <option key={c}>{c}</option>)}</select></label>{selectedCluster && <><p>{selectedCluster} · {network.nodes.filter((n) => n.ClusterName === selectedCluster).length} articles</p><ul>{network.nodes.filter((n) => n.ClusterName === selectedCluster).sort((a,b) => Number(b.cited_by_count ?? 0) - Number(a.cited_by_count ?? 0)).slice(0,20).map((n) => <li key={String(n.id)}>{String(n.title || n.label || n.id)} · {String(n.publication_year ?? 'year unavailable')} · {String(n.cited_by_count ?? 0)} citations</li>)}</ul><button type="button" onClick={() => { setQuery(''); setYearFrom(''); setYearTo(''); setMinimum(''); setCluster(selectedCluster); applyFilters([{ type:'categorical', attribute:'ClusterName', values:[selectedCluster] }]); }}>Show only this cluster</button></>}</details>
      <details className="year-chart"><summary>Publications by year</summary>{years.length ? <>
        <p className="year-chart-description">Publications in the filtered network. Select a year to populate the filter.</p>
        <ul className="year-chart-list" aria-label="Number of publications by year">
          {years.map(([year, count]) => <li key={year}>
            <button className="year-chart-row" type="button" aria-label={`${year}: ${count} ${count === 1 ? 'publication' : 'publications'}. Select year`} onClick={() => { setYearFrom(String(year)); setYearTo(String(year)); }}>
              <span className="year-chart-year">{year}</span><span className="year-chart-track" aria-hidden="true"><span className="year-chart-bar" style={{ width: `${100 * count / maxYearCount}%` }} /></span><span className="year-chart-count">{count.toLocaleString('en-US')}</span>
            </button>
          </li>)}
        </ul>
      </> : <p>No publication years are available for the filtered articles.</p>}</details>
      <details><summary>Most cited articles and bridge articles</summary><button disabled={working} onClick={() => void calculate()} type="button">Calculate metrics</button><p>Shortest-path betweenness in an undirected, unweighted graph; high values suggest possible bridges. Limited to 2,000 nodes.</p><ol>{top.map((m) => { const n = network.nodes.find((node) => String(node.id) === String(m.id)); return <li key={String(m.id)}>{String(n?.title || n?.label || m.id)} · betweenness {m.betweenness.toFixed(1)} · degree {m.degree}</li>; })}</ol><p>Most cited:</p><ol>{[...network.nodes].sort((a,b) => Number(b.cited_by_count ?? 0)-Number(a.cited_by_count ?? 0)).slice(0,10).map((n) => <li key={String(n.id)}>{String(n.title || n.label || n.id)} · {String(n.cited_by_count ?? 0)} citations</li>)}</ol></details>
      <details><summary>Compare Markov times</summary><label>Comma-separated values <input value={times} onChange={(e) => setTimes(e.target.value)} /></label><button disabled={working} onClick={() => void compare()} type="button">Compare</button><table><thead><tr><th>Time</th><th>Clusters</th><th>Sizes (largest first)</th></tr></thead><tbody>{comparison.map((r, i) => <tr key={i}><td>{r.time}</td><td>{r.groups}</td><td>{r.sizes.join(', ')}</td></tr>)}</tbody></table></details>
      <p><button type="button" onClick={() => {
        const saved = { ...network, graph: { ...network.graph, vertex_settings: JSON.stringify({query, field, cluster, yearFrom, yearTo, minimum, times}) } };
        downloadBlob(new Blob([JSON.stringify(saved, null, 2)], {type:'application/json'}), 'vertex-analise.json');
      }}>Save analysis (JSON)</button> <small>Import this file and open the analysis to restore filters; apply them to the network again.</small></p>
      <p><button type="button" onClick={() => downloadBlob(analysisCsv(filtered.map((node) => ({ ...node, degree: metrics.find((metric) => String(metric.id) === String(node.id))?.degree, betweenness: metrics.find((metric) => String(metric.id) === String(node.id))?.betweenness })), ARTICLE_COLUMNS), 'vertex-artigos.csv')}>Export articles CSV</button> <button type="button" onClick={() => downloadBlob(analysisCsv(activeLinks, ['source','target','weight']), 'vertex-conexoes.csv')}>Export edges CSV</button></p>
    </>}{working && <p role="status">Processing…</p>}{error && <p role="alert">{error}</p>}</details>;
}
