import { useState, useEffect } from "react";
import type { SearchCriteria } from "../types/network";
import { downloadBlob, exportNetworkJSON } from "../lib/networkExport";
import "./research.css";

const defaults = {
  component: "giant",
  tfidf_threshold:0.2,specter_threshold:0.7,neighbors:10,block:128,
  text: "both",
  storage: "auto",
  flow: "undirected",
  markov: 1,
  trials: 100,
  seed: 123,
  keywords: 10,
  ngrams: 3,
  clean: true,
  stop: true,
  lemma: true,
  ignore: "",
};
type Job = {
  signature?: string;
  id: string;
  search: SearchCriteria;
  created: string;
  settings: typeof defaults;
  total: number;
  collected: number;
  stage: string;
  status: string;
  error: string;
  n: number;
  coverage: number;
  clusters: number;
  mode: string;
  processed: number;
  subset?: string;
  pages: number;
  isolates: number;
  edges: number;
  usage?: { requests: number };
  cited_target_labels?: string[];
};
type Group = { index: number; size: number; name: string };
type Paper = {
  title: string;
  abstract: string;
  doi: string;
  id: string;
  publication_year: number;
  cited_by_count: number;
};
function session() {
  let id = localStorage.getItem("vh.session");
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
    localStorage.setItem("vh.session", id);
  }
  return id;
}
const title = (s: SearchCriteria, targets?: string[]) =>
  [s.cited_institution_ids?.length ? "Who cites institutions" : (s.cited_author_id || s.cited_author_ids?.length) ? "Who cites authors" : "", targets?.length ? targets : (s.cited_author_ids || s.cited_author_id || s.cited_institution_ids),s.network_type==="similarity"?(s.similarity_method==="specter"?"SPECTER":"TF-IDF"):"Citations",s.query,s.author_ids,s.institution_ids,s.country_codes,s.address,(s.year_from||s.year_to)?(s.year_from??"…")+"–"+(s.year_to??"…"):""].flat().filter(Boolean).join(" · ");

const stageLabels: Record<string, string> = {
  'Verificação': 'Checking', 'Coleta': 'Collecting', 'Construção da rede': 'Building network',
  'Infomap': 'Infomap', 'Tokenização': 'Tokenizing', 'Atualizando palavras-chave': 'Updating keywords',
  'Concluída': 'Completed', 'Na fila': 'Queued', 'Interrompida': 'Interrupted',
  'Interrompida • retome a coleta': 'Interrupted · resume collection',
  'Coleta concluída': 'Collection complete', 'Preparando artigos e interseções': 'Preparing articles and intersections',
  'Vetorização': 'Vectorizing', 'Coleta de trabalhos citados': 'Collecting cited works',
  'Coleta de artigos citantes': 'Collecting citing articles',
};
function displayStage(stage: string): string {
  if (stage.startsWith('Aguardando ')) return stage.replace('Aguardando ', 'Waiting ');
  if (stage.startsWith('Cosseno')) return stage.replace('Cosseno', 'Cosine similarity');
  return stageLabels[stage] ?? stage;
}

const working = (j: Job) => ["running", "queued"].includes(j.status);
export default function Research({
  draft,
  draftName,
  original,
  analyzed,
  close,
  view,

}: {
  draft: SearchCriteria | null;
  draftName: string;
  original: File | null;
  analyzed: (f: File) => void;
  close: () => void;
  view: (f: File,collection:string) => void;

}) {
  const [revision, revise] = useState(0);
  const [jobs, setJobs] = useState<Job[]>([]),
    [id, pick] = useState(""),
    [settings, set] = useState({...defaults,markov:draft?.markov_time??1});
  const [keys, setKeys] = useState([""]),
    [keyIndex, index] = useState(0),
    [balance, budget] = useState(""),
    [err, error] = useState(""),
    [pending, wait] = useState(false);
  const [groups, group] = useState<Group[]>([]),
    [c, select] = useState<number | null>(null),
    [papers, show] = useState<Paper[]>([]),
    [offset, page] = useState(0),
    [filter, find] = useState("");
  const job = jobs.find((j) => j.id === id),
    base = "/collections/" + id;
  const criteria=job?.search??draft;
  const similar=criteria?.network_type==="similarity";
  const semantic=criteria?.similarity_method==="specter";
  const personal = Boolean(keys[keyIndex]?.trim());
  const citing = Boolean(criteria?.cited_author_id || criteria?.cited_author_ids?.length || criteria?.cited_institution_ids?.length);
  const configuring = !id && !jobs.some(working) && Boolean(draft || original);
  async function request(
    path: string,
    body?: object,
    method = body ? "POST" : "GET",
    key = keys[keyIndex],
  ) {
    const headers: Record<string, string> = {
      "X-Vertex-Session": session(),
      "Content-Type": "application/json",
    };
    if (
      key &&
      (path.includes("usage") ||
        path.includes("estimate") ||
        path.endsWith("/run") ||
        path.includes("/run?") ||
        (path === "/collections" && method === "POST"))
    )
      headers["X-OpenAlex-Key"] = key.trim();
    const r = await fetch("/api" + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw Error(
        typeof d.detail === "string"
          ? d.detail
          : "Check the analysis parameters and server connection.",
      );
    }
    return r;
  }
  async function action(fn: () => Promise<void>) {
    error("");
    wait(true);
    try {
      await fn();
    } catch (e) {
      error(String(e));
    } finally {
      wait(false);
    }
  }
  async function refresh() {
    const list: Job[] = await (await request("/collections")).json();
    setJobs(list);
    return list;
  }
  useEffect(() => {
    const tick = () => refresh().catch((e) => error(String(e)));
    void tick();
    const t = setInterval(tick, 2500);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (job?.status !== "ready") return;
    let valid = true;
    request(base + "/data")
      .then((r) => r.json())
      .then((data) => {
        if (valid) group(data);
      })
      .catch((e) => error(String(e)));
    return () => {
      valid = false;
    };
  }, [id, job?.status, job?.settings.keywords, job?.signature, revision]);
  function choose(j?: Job) {
    pick(j?.id || "");
    budget("");
    set(j?.settings || {...defaults,markov:draft?.markov_time??1});
    if (j?.id !== id) group([]);
    select(null);
    show([]);
    find("");
    page(0);
    error("");
  }
  async function start(path: string, body: object) {
    const j = await (await request(path, body)).json();
    setJobs(old => [j, ...old.filter(x => x.id !== j.id)]);
    choose(j);
    await refresh();
    revise((x) => x + 1);
  }
  async function list(i: number, pos = 0) {
    const data = await (
      await request(base + "/data?c=" + i + "&offset=" + pos)
    ).json();
    select(i);
    page(pos);
    show(data);
  }
  async function file(ext: string, subset = false, highlight = false) {
    const r = await request(
      base + "/export/" + ext + (subset ? "?c=" + c : ""),
    );
    if (ext === "view") {
      let data: BlobPart = await r.blob();
      if (highlight) {
        const g = JSON.parse(await (data as Blob).text());
        for (const n of g.nodes)
          if (n.ClusterIndex !== c) { n.ClusterName = "Outras comunidades"; n.ComunidadeInfomap = "Outras comunidades"; }
        data = JSON.stringify(g);
      }
      view(
        new File([data], (job?.search.query || "Vertex") + ".json", {
          type: "application/json",
        }), id,
      );
    } else
      downloadBlob(
        await r.blob(),
        "vertex-" + id.slice(0, 8) + (subset ? "-" + c : "") + "." + ext,
      );
  }
  const button = (name: string, fn: () => Promise<void>) => (
    <button key={name} disabled={pending} onClick={() => void action(fn)}>
      {name}
    </button>
  );
  const menu = (
    k: "flow" | "text",
    label: string,
    opts: Record<string, string>,
  ) => (
    <label>
      {label}
      <select
        value={settings[k]}
        onChange={(e) => set({ ...settings, [k]: e.target.value })}
      >
        {Object.entries(opts).map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </label>
  );
  const num = (
    k: "markov" | "seed" | "keywords" | "tfidf_threshold" | "specter_threshold" | "neighbors" | "block",
    label: string,
    max: number,
  ) => (
    <label>
      {label}
      <input
        type="number"
        min={k.endsWith("threshold")?0.000001:k==="markov"?0.01:1}
        max={max}
        step={k.endsWith("threshold")||k==="markov"?"any":1}
        value={settings[k]}
        onChange={(e) => set({ ...settings, [k]: Number(e.target.value) })}
      />
    </label>
  );
  return (
    <div className="vh-overlay">
      <section
        className="vh"
        role="dialog"
        aria-modal="true"
        aria-label="Collections and analyses"
      >
        <header>
          <strong>Vertex / Collections and analyses</strong>
          <button onClick={close}>Close ×</button>
        </header>
        <div className="vh-body">
          <aside>
            <button className={!job ? "chosen" : ""} disabled={pending || jobs.some(working)} onClick={() => choose()}>
              Current search
            </button>
            <h3>Local history</h3>
            {!jobs.length && <p>Saved collections will appear here.</p>}
            {jobs.map((j) => (
              <button
                key={j.id}
                className={id === j.id ? "chosen" : ""}
                onClick={() => choose(j)}
              >
                {j.subset ? "Subnetwork · " : ""}
                {title(j.search, j.cited_target_labels)}
                <small>
                  {new Date(j.created).toLocaleString("en-US")} · {displayStage(j.stage)} ·{" "}
                  {j.collected}/{j.total} · t = {j.settings.markov} ·{" "}
                  {j.clusters ?? "…"} groups
                </small>
              </button>
            ))}
          </aside>
          <article>
            {!id && jobs.some(working) && <p>Select the running collection in the history to track progress.</p>}
            {err && <p role="alert">{err}</p>}
            <h2>
              {job
                ? title(job.search, job.cited_target_labels)
                : draft
                  ? draftName || title(draft)
                  : "Settings and history"}
            </h2>
            {job && (
              <>
                <p>
                  {displayStage(job.stage)} · {job.total > 0 ? `${job.collected} of ${job.total} works` : `${job.collected} works in this stage · total still unknown`} ·{" "}
                  {job.pages} {job.pages===1?"page":"pages"}
                  {job.usage?.requests != null &&
                    " · " +
                      job.usage.requests +
                      " requests this session"}
                </p>
                <progress
                  max={job.stage === "Tokenização" ? job.n : job.total || 1}
                  value={
                    job.stage === "Tokenização" ? job.processed : job.total > 0 ? job.collected : undefined
                  }
                />
                {job.error && <p role="alert">{job.error}</p>}
                {working(job)
                  ? button("Pause", async () => {
                      await request(base + "/pause", {});
                      await refresh();
                    })
                  : button("Delete collection", async () => {
                      if (confirm("Delete this collection and its files?")) {
                        await request(base, undefined, "DELETE");
                        choose();
                        await refresh();
                      }
                    })}
                {job.status === "ready" && (
                  <p>
                    {job.n} nodes analyzed · {job.clusters} {job.clusters===1?"community":"communities"} ·{" "}
                    {job.coverage} abstracts (
                    {((100 * job.coverage) / job.n).toFixed(1)}%) ·{" "}
                    {job.mode.toUpperCase()}
                    <br />
                    Original corpus with {job.edges} {similar?"similarity pairs":"internal citations"} and{" "}
                    {job.isolates} isolated nodes.
                  </p>
                )}
              </>
            )}
            {configuring && draft && <details>
              <summary>{personal ? "OpenAlex account and balance" : "OpenAlex account (optional)"}</summary>
              <fieldset disabled={pending} className="vh-accounts">
              <p>
                Leave blank to use the server key. Temporary keys are discarded when the panel closes. Use HTTPS or localhost.
              </p>
              {keys.map((k, i) => (
                <label key={i}>
                  <span>
                    <input
                      type="radio"
                      checked={keyIndex === i}
                      onChange={() => { index(i); budget(""); }}
                    />{" "}
                    Account {i + 1}
                  </span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="Server key"
                    value={k}
                    onChange={(e) => {
                      index(i);
                      budget("");
                      setKeys(keys.map((x, j) => j === i ? e.target.value : x));
                    }}
                  />
                </label>
              ))}
              <button onClick={() => setKeys([...keys, ""])}>
                Add account
              </button>
              {keys.some(k => k.trim()) && button("Check balances", async () => {
                const info = [];
                for (const [i, k] of keys.entries()) {
                  if (!k.trim()) continue;
                  try {
                    const b = await (
                      await request("/openalex/usage", undefined, "GET", k)
                    ).json();
                    info.push(
                      "Account " +
                        (i + 1) +
                        " • US$ " +
                        b.daily_remaining_usd +
                        " available of " +
                        b.daily_budget_usd +
                        " • used " +
                        b.daily_used_usd,
                    );
                  } catch {
                    info.push("Account " + (i + 1) + " unavailable");
                  }
                }
                budget(info.join("\n"));
              })}
                {draft && personal && !citing && button("Estimate cost (1 request)", async () => {
                  const x = await (
                    await request("/collections/estimate", draft)
                  ).json();
                  budget(
                    x.total +
                      " works • " +
                      x.pages +
                      " pages • ≈ US$ " +
                      x.usd +
                      " excluding retries or estimates",
                  );
                })}
              {balance && <p role="status" style={{whiteSpace:"pre-line"}}>{balance}</p>}
              </fieldset>
            </details>}
            {configuring && citing && <p>Persistent collection retrieves cited works and their citing works in resumable batches. Total cost cannot be accurately estimated before collection.</p>}
            {configuring && <details open>
              <summary>Advanced settings</summary>
              <div className="vh-grid">

                {menu("text", "Keywords", {
                  both: "Titles and abstracts",
                  title: "Titles",
                  abstract: "Abstracts",
                })}

                {similar ? <>
                  {num(semantic?"specter_threshold":"tfidf_threshold","Minimum cosine similarity",1)}
                  {num("neighbors","Neighbors per article",100)}
                  {num("block","Rows per block (max.)",2048)}
                  <small>Weighted, undirected similarity. Only works with abstracts form connections.</small>
                </> : menu("flow", "Infomap flow", {
                  undirected: "Undirected",
                  directed: "Directed",
                })}
                {num("markov", "Markov time", 100)}

                {num("seed", "Seed", 4294967295)}
                {num("keywords", "Words per group", 100)}

              </div>
              <label>
                Exclude additional terms, separated by commas
                <input
                  value={settings.ignore}
                  onChange={(e) => set({ ...settings, ignore: e.target.value })}
                />
              </label>
              {!draft && original && <p>Current file · {original.name}</p>}
              {!draft && original &&
                button("Analyze file on server", async () => {
                  const { importNetworkFile } =
                    await import("../lib/importNetwork");
                  const net = await importNetworkFile(original);
                  try {
                    const network = JSON.parse(
                      await (await exportNetworkJSON(net)).text(),
                    );
                    const r = await request("/research/import", {
                      network,
                      settings,
                    });
                    analyzed(
                      new File([await r.blob()], "Analysis.json", {
                        type: "application/json",
                      }),
                    );
                  } finally {
                    net.dispose();
                  }
                })}
            </details>}
            {configuring && draft && (
              <button className="vh-primary" disabled={pending} onClick={() => void action(() =>
                start("/collections", { search: {...draft,markov_time:settings.markov}, settings })
              )}>Start new collection</button>
            )}
            {!id && !draft && <p>Use the search on the main page to start a collection.</p>}
            {job && !working(job) && job.status !== "ready" && <>
              <label>Personal key for resuming (optional)
                <input type="password" autoComplete="off" value={keys[keyIndex]}
                  placeholder="Leave blank to use the server account"
                  onChange={e => setKeys(keys.map((x,i) => i === keyIndex ? e.target.value : x))} />
              </label>
              {button("Resume collection", () => start(base + "/run", settings))}
            </>}
            {job?.status === "ready" && (
              <>
                <button className="vh-primary" disabled={pending}
                  onClick={() => void action(() => file("view"))}>
                  View network in HeliosWeb
                </button>
                <h3>Export network</h3>
                {["json", "xnet", "csv", "xlsx", "txt", "sqlite", "jsonl"].map(
                  (k) => button(k.toUpperCase(), () => file(k)),
                )}
                <p>
                  JSONL contains collected articles. SQLite includes the corpus, frequencies and available cited-target data. PNG export is available in the visualization.
                </p>
                <h3>Communities</h3>
                <input
                  placeholder="Filter communities"
                  value={filter}
                  onChange={(e) => find(e.target.value)}
                />
                <div className="vh-list">
                  {groups
                    .filter((g) =>
                      g.name.toLowerCase().includes(filter.toLowerCase()),
                    )
                    .map((g) => (
                      <button
                        key={g.index}
                        className={c === g.index ? "chosen" : ""}
                        onClick={() => void action(() => list(g.index))}
                      >
                        <b>{g.size}</b> · {g.name}
                      </button>
                    ))}
                </div>
                {c !== null && (
                  <>
                    <h3>{groups[c]?.name}</h3>
                    {button("Highlight in Helios", () =>
                      file("view", false, true),
                    )}
                    {button("View subnetwork", () => file("view", true))}
                    {button("Recluster as a new collection", () =>
                      start(base + "/run?cluster=" + c, settings),
                    )}
                    {["txt", "csv", "json", "xnet", "xlsx"].map((k) =>
                      button("Group " + k.toUpperCase(), () => file(k, true)),
                    )}
                    <p>
                      By citations · {offset + 1} to {offset + papers.length}
                    </p>
                    {offset > 0 &&
                      button("Previous", () => list(c, offset - 50))}
                    {offset + 50 < groups[c]?.size &&
                      button("Next", () => list(c, offset + 50))}
                    {papers.map((p) => (
                      <details key={p.id}>
                        <summary>
                          {p.title || p.id} · {p.publication_year} ·{" "}
                          {p.cited_by_count} citations
                        </summary>
                        <p>{p.abstract || "No abstract"}</p>
                        <a
                          href={
                            p.doi?.startsWith("https://doi.org/") ? p.doi : p.id
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open work
                        </a>
                      </details>
                    ))}
                  </>
                )}
              </>
            )}
          </article>
        </div>
      </section>
    </div>
  );
}
