import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Ref } from 'react';
import type { FilterRule, Helios } from 'helios-web';
import type { NodeColorMapping } from '../lib/nodeAttributes';
import { citationRoleStyles, citationTargetIndex, matchingTargetValues } from '../lib/citationDisplay';
import type { TargetIndex, TargetMode } from '../lib/citationDisplay';
import { networkSourceName } from '../types/network';
import type { NetworkSource, NetworkStats, SearchProgress } from '../types/network';
import { articleFromNode, doiUrl, openAlexWorkId, safeWebUrl } from '../lib/articleDetails';
import type { ArticleDetails } from '../lib/articleDetails';
import { exportNetworkJSON } from '../lib/networkExport';
import { retainLargestConnectedComponent } from '../lib/connectedNetwork';
import { composeNetworkImage, copyNetworkBackground, createBackgroundImage, paintNetworkBackground } from '../lib/networkBackground';
import type { NetworkBackground } from '../lib/networkBackground';

export type HeliosGraphHandle = {
  exportNetwork: () => Promise<Blob>;
  applyFilters: (rules: FilterRule[]) => void;
  exportImage: () => Promise<Blob>;
};

type HeliosGraphProps = {
  ref: Ref<HeliosGraphHandle>;
  ready: boolean;
  source: NetworkSource;
  stats: NetworkStats | null;
  onReady: (stats: NetworkStats) => void;
  onError: (message: string) => void;
  onProgress: (progress: SearchProgress) => void;
};

export default function HeliosGraph({ ref, ready, source, stats, onReady, onError, onProgress }: HeliosGraphProps) {
  const container = useRef<HTMLDivElement>(null);
  const view = useRef<Helios | null>(null);
  const backgroundCanvas = useRef<HTMLCanvasElement>(null);
  const [article, setArticle] = useState<ArticleDetails | null>(null);
  const [articleLoading, setArticleLoading] = useState(false);
  const [articleError, setArticleError] = useState('');
  const [backgroundMode, setBackgroundMode] = useState<NetworkBackground>('default');
  const colorMappingFor = useRef<((attribute: string) => NodeColorMapping) | null>(null);
  const [nodeAttributes, setNodeAttributes] = useState<string[]>([]);
  const [nodeAttribute, setNodeAttribute] = useState('$index');
  const [nodeColors, setNodeColors] = useState<NodeColorMapping | null>(null);
  const [attributeError, setAttributeError] = useState('');
  const [targetIndex, setTargetIndex] = useState<TargetIndex | null>(null);
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [targetMode, setTargetMode] = useState<TargetMode>('any');
  const [hasRoles, setHasRoles] = useState(false);
  const analysisRules = useRef<FilterRule[]>([]);
  const targetRules = useRef<FilterRule[]>([]);

  function updateFilters() {
    if (!view.current) return;
    const rules = [...analysisRules.current, ...targetRules.current];
    if (rules.length) view.current.behavior.filters.replaceRules({ nodeRules: rules, scope: 'render' });
    else view.current.behavior.filters.clear();
  }
  function applyTargetSelection(selected: string[], mode: TargetMode) {
    setSelectedTargets(selected);
    setTargetMode(mode);
    if (!targetIndex || !selected.length) targetRules.current = [];
    else {
      const matches = matchingTargetValues(targetIndex, selected, mode);
      targetRules.current = [{type: 'categorical', attribute: targetIndex.attribute,
        values: matches.values.length ? matches.values : ['__VERTEX_SEM_CORRESPONDENCIA__']}];
    }
    updateFilters();
  }
  const targetMatches = targetIndex && selectedTargets.length ? matchingTargetValues(targetIndex, selectedTargets, targetMode) : null;
  const [edgeColorMode, setEdgeColorMode] = useState<'nodes' | 'fixed'>('nodes');
  const [fixedEdgeColor, setFixedEdgeColor] = useState('#64b5ff');
  const [edgeWidth, setEdgeWidth] = useState(1);
  const [edgeOpacity, setEdgeOpacity] = useState(.5);

  useImperativeHandle(ref, () => ({
    applyFilters(rules) {
      analysisRules.current = rules;
      updateFilters();
    },
    async exportNetwork() {
      if (!view.current?.network) throw new Error('A rede ainda não está disponível.');
      return exportNetworkJSON(view.current.network);
    },
    async exportImage() {
      if (!view.current || !backgroundCanvas.current) throw new Error('A visualização ainda não está disponível.');
      const background = copyNetworkBackground(backgroundCanvas.current);
      const network = await view.current.exportFigureBlob({
        format: 'png',
        supersampling: 1,
        includeLabels: false,
        includeLegends: view.current.behavior.legends.enabled() === true,
        includeInterface: false,
        transparentBackground: true,
      });
      return composeNetworkImage(background, network);
    },
  }), []);

  useEffect(() => {
    const canvas = backgroundCanvas.current!;
    const image = createBackgroundImage(draw);
    function draw() {
      paintNetworkBackground(canvas, image, backgroundMode);
    }
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    window.addEventListener('resize', draw);
    window.addEventListener('scroll', draw, { passive: true });
    return () => {
      image.onload = null;
      observer.disconnect();
      window.removeEventListener('resize', draw);
      window.removeEventListener('scroll', draw);
    };
  }, [backgroundMode]);

  useEffect(() => {
    const workId = article && openAlexWorkId(article.id);
    if (!workId) { setArticleLoading(false); setArticleError(''); return; }
    const controller = new AbortController();
    setArticleLoading(true);
    setArticleError('');
    const collection=source.kind==='file'?source.collection:undefined;
    const endpoint=collection?`/api/collections/${collection}/works/${workId}`:`/api/works/${workId}`;
    fetch(endpoint, { signal: controller.signal,headers:collection?{'X-Vertex-Session':localStorage.getItem('vh.session')||''}:{} })
      .then(async (response) => {
        if (!response.ok) throw new Error('Não foi possível consultar os detalhes no OpenAlex.');
        return response.json() as Promise<{ title?: string | null; doi?: string | null; abstract?: string | null; landing_page_url?: string | null }>;
      })
      .then((details) => setArticle((current) => current?.id === article.id ? { ...current, title: details.title || current.title, doi: details.doi || current.doi, abstract: details.abstract || current.abstract, landingPage: details.landing_page_url || current.landingPage } : current))
      .catch(() => { if (!controller.signal.aborted) setArticleError('Não foi possível obter os detalhes. Exibindo os dados disponíveis na rede.'); })
      .finally(() => { if (!controller.signal.aborted) setArticleLoading(false); });
    return () => controller.abort();
  }, [article?.id]);

  function applyEdgeColor(mode: 'nodes' | 'fixed', color = fixedEdgeColor) {
    view.current?.behavior.mappers.setChannelConfig('edge', 'color', mode === 'nodes'
      ? { type: 'nodeToEdge', attributes: '@node.color', endpoints: 'both' }
      : { type: 'constant', value: color });
  }

  function applyNodeAttribute(attribute: string) {
    if (!view.current || !colorMappingFor.current) return;
    try {
      const mapping = colorMappingFor.current(attribute);
      view.current.behavior.mappers.setChannelConfig('node', 'color', mapping.config);
      view.current.behavior.legends.legends({
        enabled: attribute !== '$index',
        titles: { nodeColor: attribute === 'ComunidadeInfomap' ? 'Clusters (Infomap)' : attribute },
      });
      setNodeAttribute(attribute);
      setNodeColors(mapping);
      setAttributeError('');
    } catch (error) {
      console.error('Não foi possível aplicar o atributo.', error);
      setAttributeError('Não foi possível aplicar este atributo. Escolha outro atributo.');
    }
  }

  useEffect(() => {
    const host = container.current!;
    const controller = new AbortController();
    let cancelled = false;
    let contextLost = false;
    let initialized = false;
    let networkLoaded = false;
    let instance: Helios | null = null;

    function handleContextLost(event: Event) {
      event.preventDefault();
      contextLost = true;
      if (!cancelled) onError('O navegador perdeu o contexto gráfico. Tente abrir a rede novamente.');
    }

    host.addEventListener('webglcontextlost', handleContextLost, true);

    async function mount() {
      try {
        const [{ Helios, colormapToScheme }, { createDemoNetwork, DEMO_LAYOUT, DEMO_OPTIONS }, { getNodeAttributes, getNodeColorMapping }, { importNetworkFile }, { clusterNetwork }, { searchNetwork }] = await Promise.all([
          import('helios-web'),
          import('../lib/heliosDemo'),
          import('../lib/nodeAttributes'),
          import('../lib/importNetwork'),
          import('../lib/clusterNetwork'),
          import('../lib/searchNetwork'),
        ]);
        if (cancelled) return;

        const searchResult = source.kind === 'search' ? await searchNetwork(source.criteria, onProgress, controller.signal) : null;
        const network = searchResult ? searchResult.network : source.kind === 'cluster'
          ? await clusterNetwork(source.network, controller.signal, source.markovTime)
          : source.kind === 'file' ? await importNetworkFile(source.file) : await createDemoNetwork();
        if (cancelled) {
          network.dispose();
          return;
        }
        try {
          retainLargestConnectedComponent(network, source.kind === 'file' ? source.mode : source.kind === 'search' && (source.criteria.cited_author_id || source.criteria.cited_author_ids?.length || source.criteria.cited_institution_ids?.length) ? 'connected' : 'giant');
        } catch (error) {
          network.dispose();
          throw error;
        }
        networkLoaded = true;
        if (source.kind === 'search') onProgress({ stage: 'rendering', completed: null, total: null, usage: searchResult?.summary.usage });

        try {
          instance = new Helios(network, {
            container: host,
            mode: '3d',
            projection: 'perspective',
            renderer: 'auto',
            supersampling: 1,
            layout: {
              ...DEMO_LAYOUT,
              options: {
                ...DEMO_LAYOUT.options,
                radius: 220 * Math.sqrt(network.nodeCount / 1000),
                // Spread small networks enough to keep the uniform nodes small on screen.
                outputScale: DEMO_LAYOUT.options.outputScale * Math.max(1, Math.sqrt(DEMO_OPTIONS.nodeCount / network.nodeCount)),
              },
            },
            interpolation: {
              enabled: true,
              mode: 'gpu',
              durationMode: 'adaptive',
              durationMs: 160,
              adaptiveDuration: true,
              smoothing: 6,
              minDisplacementRatio: .0005,
            },
            transparencyModeEdges: 'weighted',
            nodeOutlineUseAttributes: true,
            theme: 'dark',
            background: [0, 0, 0, 0],
            clearColor: [0, 0, 0, 0],
            ui: false,
            quickControls: false,
            legends: {
              enabled: false,
              showNodeColor: true,
              showEdgeColor: false,
              showDensity: false,
              showNodeSize: false,
              showEdgeWidth: false,
              showPanel: true,
              panelOpacity: .94,
              textOutline: false,
              interactiveCategorical: false,
              legendHoverHighlight: false,
              legendClickSelect: false,
              respectDockInsets: false,
              scalePreviewLegends: false,
              maxChars: 20,
              placements: { nodeColor: 'top-right' },
            },
            storage: false,
            session: false,
            warnOnUnsavedSessionChanges: false,
            fileDrop: false,
            autoCleanup: false,
            disposeNetworkOnDestroy: true,
            networkName: networkSourceName(source),
          });
        } catch (error) {
          network.dispose();
          host.replaceChildren();
          throw error;
        }

        // Wait before destroying: this renderer's asynchronous initialization
        // does not support cancellation partway through GPU setup.
        await instance.ready;
        initialized = true;
        if (cancelled || contextLost) {
          instance.destroy();
          return;
        }

        instance.enableNodePicking({ hoverEnabled: false });
        instance.addEventListener('node:click', (event: Event) => {
          const index = (event as CustomEvent<{ index: number }>).detail?.index;
          if (Number.isInteger(index)) {
            const selected = articleFromNode(network, index);
            setArticle((current) => selected.id && current?.id === selected.id ? current : selected);
          }
        });

        const targetOptions = citationTargetIndex(network);
        const roleStyles = citationRoleStyles(network);
        setTargetIndex(targetOptions);
        setSelectedTargets([]);
        setTargetMode('any');
        setHasRoles(Boolean(roleStyles));
        analysisRules.current = [];
        targetRules.current = [];
        instance.behavior.mappers.setChannelConfig('node', 'size', roleStyles?.size ?? { type: 'constant', value: 8 });
        if (roleStyles) {
          instance.behavior.appearance.appearance({ nodeOutlineWidthScale: 1 });
          instance.behavior.mappers.setChannelConfig('node', 'outline', roleStyles.outline);
          instance.behavior.mappers.setChannelConfig('node', 'outlineColor', { type: 'constant', value: '#ffffff' });
        }
        instance.behavior.labels.labels({ enabled: false, source: 'label' });
        instance.cameraControls({ autoFit: true, animation: false, orbit: false });
        instance.frameNetwork({ animate: false });
        const palette = (colormapToScheme('category18', 18) as number[][]).map((color) =>
          `#${color.slice(0, 3).map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join('')}`,
        );
        colorMappingFor.current = (attribute) => getNodeColorMapping(network, attribute, palette);
        const attributes = getNodeAttributes(network);
        let initialAttribute = attributes.includes('ComunidadeInfomap') && roleStyles ? 'ComunidadeInfomap' : attributes.includes('PapelNaRede') ? 'PapelNaRede' : attributes.includes('AlvosCitados') ? 'AlvosCitados' : attributes.includes('ClusterName') ? 'ClusterName' : '$index';
        let mapping; try {mapping = colorMappingFor.current(initialAttribute)} catch {initialAttribute=attributes.includes('ClusterIndex')?'ClusterIndex':'$index';mapping=colorMappingFor.current(initialAttribute)}
        setNodeAttributes(attributes);
        setNodeAttribute(initialAttribute);
        setNodeColors(mapping);
        instance.behavior.mappers.setChannelConfig('node', 'color', mapping.config);
        instance.behavior.legends.legends({
          enabled: initialAttribute !== '$index', titles: { nodeColor: initialAttribute === 'ComunidadeInfomap' ? 'Clusters (Infomap)' : initialAttribute },
        });
        view.current = instance;
        onReady({ nodeCount: network.nodeCount, edgeCount: network.edgeCount, search: searchResult?.summary });
      } catch (error) {
        instance?.destroy();
        if (!cancelled) {
          console.error('Não foi possível iniciar o Helios.', error);
          onError(source.kind !== 'demo' && !networkLoaded && error instanceof Error
            ? error.message
            : 'Não foi possível iniciar a visualização. Confira sua conexão e o suporte a WebGPU ou WebGL2.');
        }
      }
    }

    void mount();

    return () => {
      cancelled = true;
      controller.abort();
      host.removeEventListener('webglcontextlost', handleContextLost, true);
      view.current = null;
      colorMappingFor.current = null;
      if (initialized) instance?.destroy();
    };
  }, [source, onReady, onError, onProgress]);

  return (
    <>
      <canvas ref={backgroundCanvas} className="network-background" aria-hidden="true" />
      <div
        ref={container}
        className="helios-host"
        role="img"
        aria-label={`Rede 3D ${networkSourceName(source)}${stats ? `, com ${stats.nodeCount} nós e ${stats.edgeCount} arestas` : ''}`}
        aria-describedby="network-description"
      />
      <p id="network-description" className="sr-only">
        {source.kind === 'search' ? 'Rede de artigos do OpenAlex conectados e agrupados pelo modelo.' : source.kind === 'cluster' ? 'Rede clusterizada recebida pela API.' : source.kind === 'file' ? 'Rede importada do arquivo selecionado.' : 'Exemplo oficial de rede small-world.'} {hasRoles ? 'Os trabalhos selecionados têm nós maiores com contorno claro; os citantes têm nós menores.' : 'Os nós têm tamanho uniforme.'} Arraste para girar a rede em três dimensões,
        use Shift e arraste para deslocar, e use a roda do mouse ou dois dedos para ampliar. Clique em um nó para ver os detalhes do artigo.
      </p>
      {ready && !article && <p className="article-hint">Clique em um artigo para ver os detalhes.</p>}
      {targetMatches && targetMatches.count === 0 && <p className="citation-empty-notice" role="status">{targetMode === 'common' && selectedTargets.length < 2 ? 'Selecione pelo menos dois autores ou instituições para ver trabalhos em conjunto.' : 'Nenhum artigo corresponde à seleção nesta rede.'}</p>}
      {article && <aside className="article-details" aria-label="Detalhes do artigo">
        <button className="article-details-close" type="button" onClick={() => { setArticle(null); setArticleLoading(false); setArticleError(''); }} aria-label="Fechar detalhes">×</button>
        <h2>Detalhes do artigo</h2>
        <h3>{article.title || 'Título indisponível'}</h3>
        {articleLoading && <p role="status">Buscando detalhes no OpenAlex…</p>}
        {articleError && <p role="status">{articleError}</p>}
        {article.networkRole && <p><strong>Papel na rede:</strong> {article.networkRole}</p>}
        {article.citationTargets && <p><strong>Autores/instituições relacionados:</strong> {article.citationTargets}</p>}
        <p><strong>DOI:</strong> {article.doi || 'Não disponível'}</p>
        {doiUrl(article.doi) && <p><a href={doiUrl(article.doi)!} target="_blank" rel="noopener noreferrer">Abrir artigo pelo DOI ↗</a></p>}
        {safeWebUrl(article.landingPage) && <p><a href={safeWebUrl(article.landingPage)!} target="_blank" rel="noopener noreferrer">Abrir página do artigo ↗</a></p>}
        {openAlexWorkId(article.id) && <p><a href={`https://openalex.org/${openAlexWorkId(article.id)}`} target="_blank" rel="noopener noreferrer">Ver registro no OpenAlex ↗</a></p>}
        <h4>Resumo</h4><p className="article-abstract">{article.abstract || (articleLoading ? 'Buscando…' : 'Resumo não disponível.')}</p>
      </aside>}
      <details className="edge-controls" open={hasRoles || undefined}>
        <summary>Aparência</summary>
        <fieldset disabled={!ready}>
          <legend>Visualização</legend>
          <label htmlFor="network-background">
            Fundo da rede
            <select id="network-background" value={backgroundMode} onChange={(event) => setBackgroundMode(event.target.value as NetworkBackground)}>
              <option value="default">Padrão (espacial)</option>
              <option value="white">Branco</option>
            </select>
          </label>
          <p className="attribute-description">A imagem exportada usa o fundo ativo.</p>
        </fieldset>
        <fieldset disabled={!ready}>
          <legend>Nós</legend>
          <label htmlFor="node-attribute">
            Atributo dos nós
            <select id="node-attribute" value={nodeAttribute} onChange={(event) => applyNodeAttribute(event.target.value)}>
              <option value="$index">Índice (padrão Helios)</option>
              {nodeAttributes.map((attribute) => <option key={attribute} value={attribute}>{attribute === 'PapelNaRede' ? 'Papel na rede (citado ou citante)' : attribute === 'AlvosCitados' ? 'Autores/instituições relacionados' : attribute === 'ComunidadeInfomap' ? 'Cluster (Infomap)' : attribute === 'ClusterName' ? 'Nome do cluster' : attribute}</option>)}
            </select>
          </label>
          {hasRoles && <div className="citation-role-legend" aria-label="Legenda do papel dos artigos">
            <strong>Papel do artigo</strong>
            <span><i className="citation-role-source" aria-hidden="true" /> Trabalho selecionado (também pode ser citante)</span>
            <span><i className="citation-role-citer" aria-hidden="true" /> Artigo citante</span>
          </div>}
          {!!targetIndex?.targets.length && <div className="citation-target-filter">
            <strong>Mostrar artigos relacionados a</strong>
            <div className="citation-target-options" role="group" aria-label="Autores ou instituições selecionados">
              {targetIndex.targets.map(target => <label key={target.id} className="citation-target-option">
                <input type="checkbox" checked={selectedTargets.includes(target.id)} onChange={(event) => {
                  const next = event.target.checked ? [...selectedTargets, target.id] : selectedTargets.filter(id => id !== target.id);
                  applyTargetSelection(next, targetMode);
                }} /> <span>{target.label}</span>
              </label>)}
            </div>
            <label htmlFor="citation-target-mode">Combinar selecionados
              <select id="citation-target-mode" value={targetMode} onChange={(event) => applyTargetSelection(selectedTargets, event.target.value as TargetMode)}>
                <option value="any">Qualquer um dos selecionados</option>
                <option value="all">Todos os selecionados</option>
                <option value="common" disabled={!targetIndex.supportsCommon}>Trabalhos em conjunto e seus citantes</option>
              </select>
            </label>
            {!targetIndex.supportsCommon && <p className="attribute-description">Gere a rede novamente para identificar trabalhos em conjunto.</p>}
            {targetMatches && <p className="attribute-description" role="status">{targetMode === 'common' && selectedTargets.length < 2
              ? 'Selecione pelo menos dois autores ou instituições para ver trabalhos em conjunto.'
              : `${targetMatches.count.toLocaleString('pt-BR')} artigos correspondem à seleção na rede completa.`}</p>}
            <p className="attribute-description">Em “todos”, cada artigo pode estar relacionado a trabalhos diferentes. Em “trabalhos em conjunto”, ele deve ser um trabalho comum ou citá-lo. Os clusters e contagens da legenda são calculados na rede completa.</p>
          </div>}
          {nodeAttribute === 'PapelNaRede' && <p className="attribute-description">Os trabalhos dos autores ou instituições selecionados aparecem em dourado; os artigos citantes, em azul. Roxo indica trabalhos que são citados e também citantes.</p>}
          {nodeAttribute === 'AlvosCitados' && <p className="attribute-description">Cada cor identifica os alvos associados; combinações indicam trabalhos relacionados a mais de um alvo. A identificação depende dos metadados do OpenAlex. Para ver comunidades, selecione Cluster (Infomap).</p>}
          {attributeError && <p className="attribute-error" role="alert">{attributeError}</p>}
          <div className="attribute-description" role="status">
            {nodeColors?.range
              ? nodeAttribute === '$index' ? 'Cores pelo índice dos nós.' : 'Escala contínua: valores próximos recebem cores próximas.'
              : nodeColors && `${nodeColors.groupCount.toLocaleString('pt-BR')} grupos por ${nodeAttribute === 'ComunidadeInfomap' ? 'cluster do Infomap' : nodeAttribute}.`}
          </div>
          {!!nodeColors?.groups.length && (
            <>
              {nodeColors.groupCount > 18 && <p className="attribute-description">Os 18 grupos mais frequentes têm cores próprias; os demais aparecem em “Outros”.</p>}
              <ul className="group-legend" aria-label={`Grupos por ${nodeAttribute}`}>
                {nodeColors.groups.map((group, index) => (
                  <li key={index}>
                    <span className="group-swatch" style={{ backgroundColor: group.color }} aria-hidden="true" />
                    <span className="group-name">{group.label}</span>
                    <span className="group-count">{group.count.toLocaleString('pt-BR')}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {nodeAttribute !== '$index' && nodeColors?.range && (
            <p className="attribute-range">{nodeColors.range[0].toLocaleString('pt-BR', { maximumFractionDigits: 3 })} — {nodeColors.range[1].toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</p>
          )}
        </fieldset>
        <fieldset disabled={!ready}>
          <legend>Arestas</legend>
          <label>
            Cor
            <select value={edgeColorMode} onChange={(event) => {
              const mode = event.target.value as 'nodes' | 'fixed';
              setEdgeColorMode(mode);
              applyEdgeColor(mode);
            }}>
              <option value="nodes">Cores dos nós (Helios)</option>
              <option value="fixed">Cor única</option>
            </select>
          </label>
          {edgeColorMode === 'fixed' && (
            <label>
              Cor das arestas
              <input type="color" value={fixedEdgeColor} onChange={(event) => {
                setFixedEdgeColor(event.target.value);
                applyEdgeColor('fixed', event.target.value);
              }} />
            </label>
          )}
          <label htmlFor="edge-width">
            <span>Espessura <output htmlFor="edge-width">{edgeWidth.toLocaleString('pt-BR')}×</output></span>
            <input id="edge-width" type="range" min="0.25" max="4" step="0.25" value={edgeWidth} onChange={(event) => {
              const width = Number(event.target.value);
              setEdgeWidth(width);
              view.current?.behavior.appearance.appearance({ edgeWidthScale: width });
            }} />
          </label>
          <label htmlFor="edge-opacity">
            <span>Opacidade <output htmlFor="edge-opacity">{Math.round(edgeOpacity * 100)}%</output></span>
            <input id="edge-opacity" type="range" min="0" max="1" step="0.05" value={edgeOpacity} onChange={(event) => {
              const opacity = Number(event.target.value);
              setEdgeOpacity(opacity);
              view.current?.behavior.appearance.appearance({ edgeOpacityScale: opacity });
            }} />
          </label>
        </fieldset>
      </details>
      <button
        className="graph-fit-button"
        type="button"
        disabled={!ready}
        onClick={() => view.current?.frameNetwork({ animate: false })}
      >
        Enquadrar rede
      </button>
    </>
  );
}
