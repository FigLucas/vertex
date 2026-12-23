import json
import sqlite3
import time

import pytest
from fastapi.testclient import TestClient

from app import collections_api as api, research
from app.main import app
from app.openalex import OpenAlexResponse


def make_work(number, authors, refs=()):
    return {'id': f'https://openalex.org/W{number}', 'title': 'Graph network paper',
            'abstract_inverted_index': {'graph': [0], 'network': [1]},
            'authorships': [{'author': {'id': f'https://openalex.org/{name}', 'display_name': name}} for name in authors],
            'referenced_works': [f'https://openalex.org/W{n}' for n in refs]}


@pytest.mark.parametrize('network_type', ['citation', 'similarity'])
def test_persistent_citing_full_pipeline_and_resume(tmp_path, monkeypatch, network_type):
    monkeypatch.setenv('VH_DATA', str(tmp_path))
    monkeypatch.setattr(research, 'tokenizer_input', lambda: {'ignoreSet': set()})
    monkeypatch.setattr(research, 'tokenize_string', lambda text, *args: [set(text.split())])
    source = [make_work(i, ['A1'] if i != 2 else ['A2']) for i in range(1, 101)] + [make_work(101, ['A1', 'A2'])]
    c1 = make_work(200, [], [1, 101, 201])
    c2 = make_work(201, [], [2])
    c3 = make_work(202, [], [101])
    calls = []

    async def pages(search, key, *, start='*', abstracts=False, cited_work_ids=None, usage=None):
        assert abstracts
        assert key == 'example'
        calls.append((tuple(cited_work_ids or ()), start))
        if cited_work_ids is None:
            assert search.author_ids == ['A1', 'A2']
            results = source
        elif 'W101' in cited_work_ids:
            results = [c1, c3]
        else:
            results = [c1, c2]
        assert start == '*'
        yield OpenAlexResponse.model_validate({'meta': {'count': len(results), 'next_cursor': None}, 'results': results})

    monkeypatch.setattr(api, 'iter_work_pages', pages)
    headers = {'X-Vertex-Session': 'a' * 64, 'X-OpenAlex-Key': 'example'}
    with TestClient(app, headers=headers) as client:
        response = client.post('/api/collections', json={'search': {'cited_author_ids': ['A1', 'A2'], 'network_type': network_type}, 'settings': {}})
        assert response.status_code == 200, response.text
        uid = response.json()['id']
        url = f'/api/collections/{uid}'
        def wait():
            for _ in range(400):
                state = next(x for x in client.get('/api/collections').json() if x['id'] == uid)
                if state['status'] not in ('running', 'queued'):
                    assert state['status'] == 'ready', state
                    return state
                time.sleep(.025)
            pytest.fail('Coleta não terminou')
        state = wait()
        assert state['settings']['component'] == 'connected'
        assert (state['source_work_count'], state['citing_work_count'], state['included_cited_work_count']) == (101, 3, 3)
        assert state['total'] == 6
        assert [len(batch) for batch, _ in calls] == [0, 100, 1]
        network = client.get(url + '/export/view').json()
        nodes = {item['id'].rsplit('/', 1)[-1]: item for item in network['nodes']}
        assert set(nodes) == {'W1', 'W2', 'W101', 'W200', 'W201', 'W202'}
        assert nodes['W101']['PapelNaRede'] == 'Trabalho citado'
        assert nodes['W200']['PapelNaRede'] == 'Artigo citante'
        assert json.loads(nodes['W200']['FiltroAlvos'])['comuns'] == [['A1', 'A2']]
        assert json.loads(nodes['W201']['FiltroAlvos'])['comuns'] == []
        assert nodes['W101']['ComunidadeInfomap'].startswith(str(nodes['W101']['ClusterIndex']) + ' · ')
        if network_type == 'citation':
            assert ('https://openalex.org/W200', 'https://openalex.org/W101') in {(e['source'], e['target']) for e in network['links']}
        else:
            assert any(e.get('weight', 0) > 0 for e in network['links'])
        assert client.get(url + '/works/W101').json()['abstract'] == 'graph network'
        for ext in ('json', 'csv', 'xlsx', 'sqlite', 'jsonl', 'xnet'):
            result = client.get(url + '/export/' + ext)
            assert result.status_code == 200, (ext, result.text[:100])
            assert result.content
            if ext == 'csv':
                assert 'PapelNaRede' in result.text and 'AlvosCitados' in result.text
        collection_dir = next(tmp_path.glob('*/' + uid))
        with sqlite3.connect(collection_dir / 'analysis.sqlite') as db:
            assert db.execute('SELECT count(*) FROM papers').fetchone()[0] == 6
            assert json.loads(db.execute("SELECT FiltroAlvos FROM papers WHERE id LIKE '%/W101'").fetchone()[0])['comuns'] == [['A1', 'A2']]
        assert client.post(url + '/run', json={}).status_code == 200
        wait()
        assert len(calls) == 3
        assert client.post(url + '/run?copy=true', json={}).status_code == 200
        for _ in range(400):
            states = client.get('/api/collections').json()
            child = next((x for x in states if x.get('parent') == uid), None)
            if child and child['status'] not in ('running', 'queued'):
                assert child['status'] == 'ready', child
                break
            time.sleep(.025)
        else:
            pytest.fail('Cópia não terminou')
        assert len(calls) == 3


def test_citing_collection_resumes_partial_batch_and_revalidates_changed_source(tmp_path):
    import asyncio
    import threading
    from app.citing_collection import acquire_citing
    from app.openalex import OpenAlexResponse

    state = {'search': {'cited_author_ids': ['A1'], 'network_type': 'citation'}}
    first_source = [make_work(1, ['A1']), make_work(2, ['A1'])]
    changed_source = [make_work(1, ['A1']), make_work(3, ['A1'])]
    source = first_source
    calls = []
    stop = threading.Event()
    current = {}
    async def pages(search, key, *, start='*', abstracts=False, cited_work_ids=None, usage=None):
        calls.append((tuple(cited_work_ids or ()), start))
        if cited_work_ids is None:
            yield OpenAlexResponse.model_validate({'meta': {'count': len(source), 'next_cursor': None}, 'results': source})
        elif start == '*':
            yield OpenAlexResponse.model_validate({'meta': {'count': 2, 'next_cursor': 'next'}, 'results': [make_work(100, [], [1])]})
            yield OpenAlexResponse.model_validate({'meta': {'count': 2, 'next_cursor': None}, 'results': [make_work(101, [], [int(cited_work_ids[-1][1:])])]})
        else:
            assert start == 'next'
            yield OpenAlexResponse.model_validate({'meta': {'count': 2, 'next_cursor': None}, 'results': [make_work(101, [], [int(cited_work_ids[-1][1:])])]})
    def update(**values):
        current.update(values)
        if values.get('stage', '').startswith('Coletando citantes') and values.get('pages') == 1:
            stop.set()
    with pytest.raises(InterruptedError):
        asyncio.run(acquire_citing(tmp_path, state, 'key', update, stop, pages, api.put, api.digest))
    stop.clear()
    asyncio.run(acquire_citing(tmp_path, state, 'key', lambda **v: current.update(v), stop, pages, api.put, api.digest))
    assert calls == [((), '*'), (('W1', 'W2'), '*'), (('W1', 'W2'), 'next')]
    assert current['total'] == 4
    # If source data changes after a corrupt checkpoint, the old batch must not be reused.
    source = changed_source
    (tmp_path / 'source-pages' / '0000000.jsonl').unlink()
    asyncio.run(acquire_citing(tmp_path, state, 'key', lambda **v: current.update(v), stop, pages, api.put, api.digest))
    assert calls[-2:] == [((), '*'), (('W1', 'W3'), '*')]
    works = [json.loads(line) for page in tmp_path.glob('???????.jsonl') for line in page.read_text().splitlines()]
    assert any(w['id'].endswith('/W3') for w in works)
    assert not any(w['id'].endswith('/W2') for w in works)


def test_exports_remain_compatible_with_old_sqlite(tmp_path):
    from app.exports import export
    with sqlite3.connect(':memory:') as db:
        db.executescript('''CREATE TABLE papers(id TEXT PRIMARY KEY,title,abstract,doi,year,citations,topic,authors,institutions);
                            CREATE TABLE selected(id TEXT PRIMARY KEY,c INTEGER);
                            CREATE TABLE links(source,target,weight);''')
        db.execute("INSERT INTO papers VALUES('W1','Title','Abstract',NULL,2020,1,'Topic','Ana','IFSC')")
        db.execute("INSERT INTO selected VALUES('W1',0)")
        path = tmp_path / 'old.json'
        export(db, path, 'view', {'id': 'old', 'relation': 'citation'}, names=[{'name': 'A - topic'}])
        node = json.loads(path.read_text())['nodes'][0]
        assert node['title'] == 'Title'
        assert node['ComunidadeInfomap'] == '0 · A - topic'
        assert 'FiltroAlvos' not in node


def test_incomplete_citing_batch_is_not_committed_and_can_be_retried(tmp_path):
    import asyncio
    import threading
    from app.citing_collection import acquire_citing
    state = {'search': {'cited_author_id': 'A1'}}
    calls = []
    complete = False
    async def pages(search, key, *, start='*', abstracts=False, cited_work_ids=None, usage=None):
        calls.append(tuple(cited_work_ids or ()))
        if cited_work_ids is None:
            works, count = [make_work(1, ['A1'])], 1
        else:
            works, count = ([make_work(100, [], [1]), make_work(101, [], [1])] if complete else [make_work(100, [], [1])]), 2
        yield OpenAlexResponse.model_validate({'meta': {'count': count, 'next_cursor': None}, 'results': works})
    with pytest.raises(ValueError, match='incompleta'):
        asyncio.run(acquire_citing(tmp_path, state, 'key', lambda **v: None, threading.Event(), pages, api.put, api.digest))
    assert not (tmp_path / 'checkpoint.json').exists()
    complete = True
    result = {}
    asyncio.run(acquire_citing(tmp_path, state, 'key', lambda **v: result.update(v), threading.Event(), pages, api.put, api.digest))
    assert calls == [(), ('W1',), ('W1',)]
    assert result['total'] == 3
    assert not (tmp_path / 'citing-index.sqlite').exists()
