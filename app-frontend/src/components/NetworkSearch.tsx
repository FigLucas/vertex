import { useState } from 'react';
import { countries } from '../lib/countries';
import type { SearchCriteria } from '../types/network';
import SearchEntityField, { type EntityFieldValue } from './SearchEntityField';
import SearchSelections, { MAX_FILTER_VALUES } from './SearchSelections';

type NetworkSearchProps = {
  busy: boolean;
  onGenerate: (criteria: SearchCriteria, name: string) => void;
};

const searchModes = [
  { id: 'topic', label: 'By topic' },
  { id: 'author', label: 'By author' },
  { id: 'citing', label: 'Who cites the author' },
  { id: 'citingInstitution', label: 'Who cites the institution' },
  { id: 'affiliation', label: 'By affiliation' },
] as const;

type SearchMode = typeof searchModes[number]['id'];

type SearchDraft = {
  query: string;
  authors: EntityFieldValue;
  institutions: EntityFieldValue;
  citedInstitutions: EntityFieldValue;
  selectedCountries: string[];
  address: string;
  networkType: 'citation' | 'similarity';
  yearFrom: string;
  yearTo: string;
  markovTime: string;
  similarityMethod: 'tfidf' | 'specter';
};

const emptyDraft: SearchDraft = {
  query: '', authors: { input: '', selected: [] }, institutions: { input: '', selected: [] }, citedInstitutions: { input: '', selected: [] }, selectedCountries: [], address: '', networkType: 'citation', yearFrom: '', yearTo: '', markovTime: '1', similarityMethod: 'tfidf',
};

export default function NetworkSearch({ busy, onGenerate }: NetworkSearchProps) {
  const [mode, setMode] = useState<SearchMode>('topic');
  const [drafts, setDrafts] = useState<Record<SearchMode, SearchDraft>>({ topic: emptyDraft, author: emptyDraft, citing: emptyDraft, citingInstitution: emptyDraft, affiliation: emptyDraft });
  const { query, authors, institutions, citedInstitutions, selectedCountries, address, networkType, yearFrom, yearTo, markovTime, similarityMethod } = drafts[mode];

  function updateDraft(changes: Partial<SearchDraft>) {
    setDrafts((current) => ({ ...current, [mode]: { ...current[mode], ...changes } }));
  }

  const criteria: SearchCriteria = {
    query: query.trim() || undefined,
    network_type: networkType,
    ...(networkType === 'similarity' ? { similarity_method: similarityMethod } : {}),
    markov_time: Number(markovTime),
    year_from: yearFrom ? Number(yearFrom) : undefined,
    year_to: yearTo ? Number(yearTo) : undefined,
    author_ids: mode !== 'citing' && authors.selected.length ? authors.selected.map(({ id }) => id) : undefined,
    cited_author_ids: mode === 'citing' && authors.selected.length ? authors.selected.map(({ id }) => id) : undefined,
    cited_institution_ids: mode === 'citingInstitution' && citedInstitutions.selected.length ? citedInstitutions.selected.map(({ id }) => id) : undefined,
    institution_ids: institutions.selected.length ? institutions.selected.map(({ id }) => id) : undefined,
    country_codes: selectedCountries.length ? selectedCountries : undefined,
    address: address.trim() || undefined,
  };
  const pendingSelection = Boolean(authors.input.trim() || institutions.input.trim() || citedInstitutions.input.trim());
  const affiliationCriteria = [criteria.institution_ids, criteria.country_codes, criteria.address];
  const primaryFilled = mode === 'topic' ? Boolean(criteria.query)
    : mode === 'author' ? Boolean(criteria.author_ids)
    : mode === 'citing' ? Boolean(criteria.cited_author_ids)
    : mode === 'citingInstitution' ? Boolean(criteria.cited_institution_ids)
    : affiliationCriteria.some(Boolean);
  const validYears = (!yearFrom || (Number(yearFrom) >= 1800 && Number(yearFrom) <= 2100)) && (!yearTo || (Number(yearTo) >= 1800 && Number(yearTo) <= 2100)) && (!yearFrom || !yearTo || Number(yearFrom) <= Number(yearTo));
  const validMarkov = markovTime.trim() !== '' && Number.isFinite(Number(markovTime)) && Number(markovTime) >= 0.01 && Number(markovTime) <= 100;
  const canGenerate = !busy && !pendingSelection && primaryFilled && validYears && validMarkov;
  const hasDraft = Boolean(query || address || authors.input || institutions.input || citedInstitutions.input
    || authors.selected.length || institutions.selected.length || citedInstitutions.selected.length || selectedCountries.length || yearFrom || yearTo || networkType !== 'citation' || markovTime !== '1');
  const optionalCount = [
    criteria.year_from, criteria.year_to, markovTime !== '1',
    mode !== 'topic' && criteria.query,
    mode !== 'author' && mode !== 'citing' && criteria.author_ids,
    ...(mode === 'affiliation' ? [] : affiliationCriteria),
  ].filter(Boolean).length;
  const countryLimitReached = selectedCountries.length >= MAX_FILTER_VALUES;

  const topicInput = (
    <input id="network-query" name="query" type="search" placeholder="Titles and abstracts"
      autoComplete="off" aria-describedby="query-help" maxLength={500} disabled={busy}
      value={query} onChange={(event) => updateDraft({ query: event.target.value })} />
  );
  const authorField = (
    <SearchEntityField entity="authors" label={mode === 'citing' ? 'Cited researchers' : 'Author'} placeholder="Name or ORCID" value={authors}
      onChange={(value) => updateDraft({ authors: value })} />
  );
  const affiliationFields = (
    <>
      <SearchEntityField entity="institutions" label="Institution" placeholder="Name or acronym" value={institutions}
        onChange={(value) => updateDraft({ institutions: value })} />
      <div className="search-filter">
        <label htmlFor="search-country">Affiliation country</label>
        <select id="search-country" value="" disabled={countryLimitReached} onChange={(event) => {
          const code = event.target.value;
          if (code && !selectedCountries.includes(code)) updateDraft({ selectedCountries: [...selectedCountries, code] });
        }}>
          <option value="" disabled>{countryLimitReached ? `Selection limit of ${MAX_FILTER_VALUES} reached` : 'Add country'}</option>
          {countries.filter(({ code }) => !selectedCountries.includes(code))
            .map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
        </select>
        <SearchSelections
          label="Selected countries"
          items={countries.filter(({ code }) => selectedCountries.includes(code)).map(({ code, name }) => ({ id: code, name }))}
          onRemove={(code) => updateDraft({ selectedCountries: selectedCountries.filter((selectedCode) => selectedCode !== code) })}
        />
      </div>
      <div className="search-filter">
        <label htmlFor="search-address">Affiliation address</label>
        <input id="search-address" type="search" placeholder="City, department or affiliation text" maxLength={500}
          value={address} onChange={(event) => updateDraft({ address: event.target.value })} />
      </div>
    </>
  );

  return (
    <div className="search-area">
      <form
        className="network-search"
        data-mode={mode}
        aria-label="Article search"
        aria-busy={busy}
        onReset={(event) => {
          event.preventDefault();
          if (busy) return;
          setDrafts((current) => ({ ...current, [mode]: emptyDraft }));
          event.currentTarget.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canGenerate) return;
          const name = [
            criteria.query,
            authors.selected.length > 1 ? `${authors.selected.length} authors` : authors.selected[0]?.display_name,
            citedInstitutions.selected.length > 1 ? `${citedInstitutions.selected.length} cited institutions` : citedInstitutions.selected[0]?.display_name,
            institutions.selected.length > 1 ? `${institutions.selected.length} institutions` : institutions.selected[0]?.display_name,
            selectedCountries.length > 1 ? `${selectedCountries.length} countries` : countries.find(({ code }) => code === selectedCountries[0])?.name,
            criteria.address,
          ].filter(Boolean).join(' · ');
          onGenerate(criteria, `${networkType === 'similarity' ? 'Text similarity' : 'Citations'} · ${mode === 'citing' || mode === 'citingInstitution' ? 'Who cites ' : ''}${name}`);
        }}
      >
        <fieldset className="search-modes" disabled={busy}>
          <legend className="sr-only">Search type</legend>
          {searchModes.map(({ id, label }) => (
            <label key={id}>
              <input className="sr-only" type="radio" name="search-mode" checked={mode === id} onChange={() => setMode(id)} />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        {mode === 'topic' && (
          <div className="search-field">
            <label className="sr-only" htmlFor="network-query">Topic (titles and abstracts)</label>
            <svg className="search-icon" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <circle cx="13.5" cy="13.5" r="10.5" />
              <path d="m21.5 21.5 8 8" />
            </svg>
            {topicInput}
          </div>
        )}
        {(mode === 'author' || mode === 'citing') && (
          <fieldset className="search-primary-author" disabled={busy}>
            {authorField}
          </fieldset>
        )}
        {mode === 'citingInstitution' && (
          <fieldset className="search-primary-affiliation search-filter-grid" disabled={busy}>
            <SearchEntityField entity="institutions" label="Cited institutions" placeholder="Name or acronym" value={citedInstitutions}
              onChange={(value) => updateDraft({ citedInstitutions: value })} />
          </fieldset>
        )}
        {mode === 'affiliation' && (
          <fieldset className="search-primary-affiliation search-filter-grid" disabled={busy}>
            <legend className="sr-only">Affiliation criteria</legend>
            {affiliationFields}
          </fieldset>
        )}
        <fieldset className="search-filter" disabled={busy}>
          <label htmlFor="network-type">Network type</label>
          <select id="network-type" value={networkType} onChange={(event) => updateDraft({ networkType: event.target.value as 'citation' | 'similarity' })}>
            <option value="citation">Citations</option>
            <option value="similarity">Text similarity</option>
          </select>
          {networkType === 'similarity' && <><label htmlFor="similarity-method">Similarity method</label><select id="similarity-method" value={similarityMethod} onChange={(event) => updateDraft({ similarityMethod: event.target.value as 'tfidf' | 'specter' })}><option value="tfidf">TF-IDF (textual)</option><option value="specter">SPECTER (semantic, additional installation required)</option></select><p>Only articles with abstracts form connections. SPECTER requires additional installation and a model download.</p></>}
        </fieldset>
        <div className="search-actions">
          <button className="generate-button" type="submit" disabled={!canGenerate}>
            <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <path d="m7 24 17-17 5 23L7 24Z" />
              <circle cx="7" cy="24" r="4" />
              <circle cx="24" cy="7" r="4" />
              <circle cx="29" cy="30" r="4" />
            </svg>
            <span>{busy ? 'Loading…' : 'Generate network'}</span>
          </button>
          <button className="clear-search-button" type="reset" disabled={busy || !hasDraft}>Clear search</button>
        </div>
        <details className="search-filters">
          <summary>Optional filters{optionalCount > 0 && ` (${optionalCount})`}</summary>
          <fieldset disabled={busy}>
            <legend className="sr-only">Search filters</legend>
            <p className="filter-instructions">Selections within the same field are alternatives (OR). Populated fields are combined with AND.{(mode === 'citing' || mode === 'citingInstitution') && ' The filters below apply to citing articles.'}</p>
            <div className="search-filter-grid">
              <div className="search-filter"><label htmlFor="markov-time">Markov time (Infomap)</label><input id="markov-time" type="number" min="0.01" max="100" step="any" value={markovTime} onChange={(event) => updateDraft({ markovTime: event.target.value })} /><small>Between 0.01 and 100. Larger values tend to produce larger groups; smaller values produce smaller groups. Default: 1.</small>{!validMarkov && <span role="alert">Enter a value between 0.01 and 100.</span>}</div>
              <div className="search-filter"><label htmlFor="year-from">Start year</label><input id="year-from" type="number" min="1800" max="2100" value={yearFrom} onChange={(event) => updateDraft({ yearFrom: event.target.value })} /></div>
              <div className="search-filter"><label htmlFor="year-to">End year</label><input id="year-to" type="number" min="1800" max="2100" value={yearTo} onChange={(event) => updateDraft({ yearTo: event.target.value })} /></div>
              {!validYears && <p role="alert">Enter years from 1800 to 2100; the start year cannot be later than the end year.</p>}
              {mode !== 'topic' && (
                <div className="search-filter">
                  <label htmlFor="network-query">Topic (titles and abstracts)</label>
                  {topicInput}
                </div>
              )}
              {mode !== 'author' && mode !== 'citing' && authorField}
              {mode !== 'affiliation' && affiliationFields}
            </div>
          </fieldset>
        </details>
      </form>
      <div className="search-options">
        <p id="search-notice" className="search-feedback" role="status">
          {mode === 'citingInstitution' && !pendingSelection ? 'Finds articles citing works affiliated with any selected OpenAlex institution, including possible self-citations. Referenced source works are included. Topic, year and other filters apply to citing articles. Collection can take time and use credits.' : mode === 'citing' && !pendingSelection ? 'Finds articles citing any selected researcher, including possible self-citations. Confirm each match identifies the intended person. Referenced source works are included. Topic, year and affiliation filters apply to citing articles; collection can take time and use credits.' : pendingSelection ? 'Select an author or institution suggestion to generate the network.' : networkType === 'similarity' ? 'OpenAlex · blockwise similarity is available in persistent collections.' : 'OpenAlex · all articles matching the query, with no count limit.'}
        </p>
      </div>
      <details className="query-help" id="query-help">
        <summary>Search syntax: AND, OR and quotation marks</summary>
        <ul>
          <li><strong>AND</strong> requires both terms: <code>cancer AND immunotherapy</code>.</li>
          <li><strong>OR</strong> matches at least one term: <code>cancer OR tumor</code>.</li>
          <li><strong>Double quotation marks</strong> match words together in the specified order: <code>"machine learning"</code>.</li>
          <li><strong>Parentheses</strong> group alternatives: <code>(cancer OR tumor) AND "machine learning"</code>.</li>
        </ul>
        <p>Write AND and OR in uppercase. OpenAlex treats words without an operator as AND. AND is evaluated before OR; use parentheses to specify another grouping.</p>
        <p>To combine a topic and address, fill in both fields. Example: <code>"machine learning"</code> in the topic field and <code>"São Paulo"</code> in the address field.</p>
        <p><a href="https://help.openalex.org/api/searching/" target="_blank" rel="noreferrer">View OpenAlex search syntax</a></p>
      </details>
    </div>
  );
}
