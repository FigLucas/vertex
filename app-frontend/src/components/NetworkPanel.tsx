import { useEffect, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import HeliosGraph from './HeliosGraph';
import NetworkProgress from './NetworkProgress';
import NetworkAnalysis from './NetworkAnalysis';
import NetworkUsage from './NetworkUsage';
import type { HeliosGraphHandle } from './HeliosGraph';
import { networkSourceName } from '../types/network';
import type { NetworkSource, NetworkStats, SearchProgress } from '../types/network';
import { downloadBlob, exportFilename } from '../lib/networkExport';

type NetworkPanelProps = {
  status: 'empty' | 'loading' | 'ready' | 'error';
  source: NetworkSource;
  stats: NetworkStats | null;
  error: string;
  onReady: (stats: NetworkStats) => void;
  onError: (message: string) => void;
  onRetry: () => void;
  onImport: (file: File) => void;
  onCluster: (network: object, markovTime: number) => void;
  onCancel: () => void;
};

export default function NetworkPanel({ status, source, stats, error, onReady, onError, onRetry, onImport, onCluster, onCancel }: NetworkPanelProps) {
  const graph = useRef<HeliosGraphHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [markovTime, setMarkovTime] = useState('1');
  const validMarkov = markovTime.trim() !== '' && Number.isFinite(Number(markovTime)) && Number(markovTime) >= 0.01 && Number(markovTime) <= 100;
  const [importError, setImportError] = useState('');
  const [exporting, setExporting] = useState<'json' | 'png' | 'cluster' | null>(null);
  const [exportMessage, setExportMessage] = useState('');
  const [exportFailed, setExportFailed] = useState(false);
  const [progress, setProgress] = useState<SearchProgress | null>(null);

  useEffect(() => {
    if (!dragging) return;
    function cancelDrag() {
      dragDepth.current = 0;
      setDragging(false);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') cancelDrag();
    }
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('dragend', cancelDrag);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('dragend', cancelDrag);
    };
  }, [dragging]);

  const dropEvents = {
    onDragEnter(event: DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      dragDepth.current += 1;
      if (status !== 'loading') setDragging(true);
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = status === 'loading' ? 'none' : 'copy';
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes('Files')) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    },
    onDrop(event: DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      if (status === 'loading') return;
      if (event.dataTransfer.files.length !== 1) {
        setImportError('Drop one network file at a time. Use XNET, BXNET or JSON.');
        return;
      }
      setImportError('');
      onImport(event.dataTransfer.files[0]);
    },
  };

  const importControl = (
    <div className="network-import">
      <button className="import-button" type="button" disabled={status === 'loading'} onClick={() => fileInput.current?.click()}>
        <svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <path d="M3 19v6h22v-6 M14 20V3m-6 6 6-6 6 6" />
        </svg>
        Import network
      </button>
      <input
        ref={fileInput}
        className="sr-only"
        type="file"
        tabIndex={-1}
        aria-label="XNET, BXNET or JSON network file"
        accept=".xnet,.bxnet,.json,application/json"
        disabled={status === 'loading'}
        onChange={(event) => {
          const selectedFile = event.target.files?.[0];
          event.target.value = '';
          if (selectedFile && status !== 'loading') {
            setImportError('');
            onImport(selectedFile);
          }
        }}
      />
    </div>
  );

  const dropOverlay = dragging && (
    <div className="network-drop-overlay" role="status">
      <strong>Drop to import the network</strong>
      <span>XNET, BXNET or JSON</span>
    </div>
  );

  async function exportFile(format: 'json' | 'png') {
    const activeGraph = graph.current;
    if (status !== 'ready' || exporting || !activeGraph) return;
    setExporting(format);
    setExportFailed(false);
    setExportMessage(format === 'json' ? 'Preparing the network as JSON…' : 'Preparing the image as PNG…');
    try {
      const blob = await (format === 'json' ? activeGraph.exportNetwork() : activeGraph.exportImage());
      if (graph.current !== activeGraph) return;
      downloadBlob(blob, exportFilename(networkSourceName(source), format));
      setExportMessage(`${format.toUpperCase()} preparado. Download solicitado ao navegador.`);
    } catch (error) {
      if (graph.current !== activeGraph) return;
      console.error('Failed to export the network.', error);
      setExportFailed(true);
      setExportMessage(`Could not export ${format === 'json' ? 'the network' : 'the image'}. Please try again.`);
    } finally {
      setExporting(null);
    }
  }

  async function clusterCurrentNetwork() {
    const activeGraph = graph.current;
    if (!activeGraph || status !== 'ready' || exporting || !validMarkov) return;
    setExporting('cluster');
    setExportMessage('');
    try {
      const blob = await activeGraph.exportNetwork();
      const network: object = JSON.parse(await blob.text());
      if (graph.current === activeGraph) onCluster(network, Number(markovTime));
    } catch (error) {
      console.error('Failed to prepare clustering.', error);
      setExportFailed(true);
      setExportMessage('Could not prepare the network for clustering. Please try again.');
    } finally {
      setExporting(null);
    }
  }

  if (status !== 'empty') {
    return (
      <section className="network-panel has-network" aria-labelledby="network-title" aria-busy={status === 'loading'}>
        <div className="network-panel-header">
          <div className="network-panel-heading">
            <svg viewBox="0 0 40 40" fill="none" aria-hidden="true">
              <path d="m7 30 16-24 11 27-27-3Z" />
              <circle cx="7" cy="30" r="4.5" />
              <circle cx="23" cy="6" r="4.5" />
              <circle cx="34" cy="33" r="4.5" />
            </svg>
            <div>
              <h1 id="network-title">3D network</h1>
              <p>{source.kind === 'search' ? 'Search: ' : source.kind === 'cluster' ? 'Result: ' : source.kind === 'file' ? 'File: ' : 'Example: '}<strong>{networkSourceName(source)}</strong></p>
            </div>
          </div>
          <div className="network-exports" aria-label="Exports">
            <label className="markov-control" title="Values from 0.01 to 100. Default: 1.">Markov time <input aria-label="Markov time for clustering" type="number" min="0.01" max="100" step="any" value={markovTime} onChange={(event) => setMarkovTime(event.target.value)} disabled={status !== 'ready' || exporting !== null} /></label>
            <button className="export-button" type="button" disabled={status !== 'ready' || exporting !== null || !validMarkov} onClick={() => void clusterCurrentNetwork()}>
              {exporting === 'cluster' ? 'Preparing…' : 'Cluster network'}
            </button>
            <button className="export-button" type="button" disabled={status !== 'ready' || exporting !== null} onClick={() => void exportFile('json')} title="Download the network and its attributes as JSON">
              <svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <path d="M3 19v6h22v-6 M14 3v16m-6-6 6 6 6-6" />
              </svg>
              {exporting === 'json' ? 'Exporting…' : 'Export Network'}<span className="sr-only"> (JSON)</span>
            </button>
            <button className="export-button" type="button" disabled={status !== 'ready' || exporting !== null} onClick={() => void exportFile('png')} title="Download the visualization as PNG with the current background">
              <svg viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <rect x="2" y="3" width="24" height="22" rx="2" />
                <circle cx="9" cy="10" r="2" />
                <path d="m3 23 8-9 5 5 4-6 6 8" />
              </svg>
              {exporting === 'png' ? 'Exporting…' : 'Export Image'}<span className="sr-only"> (PNG, current background)</span>
            </button>
          </div>
        </div>
        {stats?.search && status === 'ready' && (
          <p className="search-network-summary" role="status">
            OpenAlex · {stats.search.totalResults.toLocaleString('en-US')} articles collected · {stats.nodeCount.toLocaleString('en-US')} in the network · collection complete · {stats.search.clusterCount.toLocaleString('en-US')} groups.
            {' '}{source.kind === 'search' && source.criteria.network_type === 'similarity' ? 'Edges: text similarity between articles.' : 'Edges: citations between the articles found by the query.'}
            {' '}Showing only the largest connected component, including all its clusters.
            {stats.search.isolatedPapers > 0 && ` ${stats.search.isolatedPapers.toLocaleString('en-US')} articles without internal connections were excluded from the visualization.`}
            {stats.search.disconnectedPapers > 0 && ` ${stats.search.disconnectedPapers.toLocaleString('en-US')} articles in smaller components were excluded from the visualization.`}
          </p>
        )}
        {exportMessage && status === 'ready' && <p className={`export-feedback${exportFailed ? ' is-error' : ''}`} role={exportFailed ? 'alert' : 'status'}>{exportMessage}</p>}
        {status === 'ready' && <NetworkUsage usage={stats?.search?.usage} />}
        {importError && <p className="import-error" role="alert">{importError}</p>}
        <div className="network-viewport" {...dropEvents}>
          {status !== 'error' && <HeliosGraph ref={graph} source={source} stats={stats} ready={status === 'ready'} onReady={onReady} onError={onError} onProgress={setProgress} />}
          {status === 'loading' && (
            <div className="graph-status" role="status">
              {source.kind === 'search' ? <>
                <NetworkProgress progress={progress} />
                <button className="retry-button" type="button" onClick={onCancel}>Cancel generation</button>
              </> : <>
                <span className="loading-indicator" aria-hidden="true" />
                <p>{source.kind === 'cluster' ? 'Clustering the network and receiving the API result…' : source.kind === 'file' ? 'Importing the network from file…' : 'Loading the demonstration network…'}</p>
              </>}
            </div>
          )}
          {status === 'error' && (
            <div className="graph-status" role="alert">
              <h2>Could not open the network</h2>
              <p>{error}</p>
              <NetworkUsage usage={progress?.usage} />
              <button className="retry-button" type="button" onClick={onRetry}>Try again</button>
            </div>
          )}
          {importControl}
          {dropOverlay}
        </div>
        {status === 'ready' && <NetworkAnalysis getNetwork={() => graph.current!.exportNetwork()} applyFilters={(rules) => graph.current?.applyFilters(rules)} />}
        <p className="graph-instructions" role="status">
          {status === 'ready' && stats ? `${stats.nodeCount.toLocaleString('en-US')} nodes · ${stats.edgeCount.toLocaleString('en-US')} edges. Drag to rotate; Shift + drag to pan; use the mouse wheel or two fingers to zoom.` : ''}
        </p>
      </section>
    );
  }

  return (
    <section className="network-panel" aria-labelledby="network-empty-title" {...dropEvents}>
      <div className="network-empty-state">
        <svg className="empty-network" viewBox="0 0 240 170" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="empty-network-edge" x1="20" y1="20" x2="220" y2="150" gradientUnits="userSpaceOnUse">
              <stop stopColor="#648dce" stopOpacity=".45" />
              <stop offset=".55" stopColor="#83bdff" stopOpacity=".85" />
              <stop offset="1" stopColor="#80aee7" stopOpacity=".35" />
            </linearGradient>
            <radialGradient id="empty-network-node" cx=".3" cy=".2" r=".9">
              <stop stopColor="#c5e4ff" />
              <stop offset=".5" stopColor="#7dbbfa" />
              <stop offset="1" stopColor="#337dcc" />
            </radialGradient>
          </defs>
          <g stroke="url(#empty-network-edge)" strokeWidth="1.2">
            <path d="m10 70 40 15 80 28 96-57 4 100-100-43-91 42 M50 85l81-65" />
          </g>
          <g fill="url(#empty-network-node)">
            <circle cx="10" cy="70" r="5.5" />
            <circle cx="50" cy="85" r="4" />
            <circle cx="131" cy="20" r="7" />
            <circle cx="226" cy="56" r="6.5" />
            <circle cx="230" cy="156" r="5" />
            <circle cx="39" cy="155" r="5.5" />
            <circle className="empty-network-center" cx="130" cy="113" r="11.5" />
          </g>
        </svg>
        <h1 id="network-empty-title">Your network will appear here</h1>
        <p className="empty-state-description">
          Search for a topic above to generate your article network.
          <br className="desktop-break" /> You can also drag and drop or import an XNET, BXNET or JSON file.
        </p>
        {importControl}
        {importError && <p className="import-error" role="alert">{importError}</p>}
        <div className="empty-state-ornament" aria-hidden="true">
          <span />
          <svg viewBox="0 0 28 28" fill="currentColor">
            <path d="M14 0c1.7 10 4 12.3 14 14-10 1.7-12.3 4-14 14C12.3 18 10 15.7 0 14 10 12.3 12.3 10 14 0Z" />
          </svg>
          <span />
        </div>
      </div>
      {dropOverlay}
    </section>
  );
}
