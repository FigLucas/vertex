"""Coleta persistente de trabalhos citados e citantes, em lotes retomáveis."""

import json
import sqlite3
from collections.abc import Callable
from contextlib import closing
from itertools import batched
from pathlib import Path
from typing import Any

from .citation_targets import selected_targets, target_attributes, work_targets
from .openalex import OpenAlexWait, OpenAlexWork, SearchRequest
from .openalex_limits import OpenAlexUsage


def citing_search(search: SearchRequest) -> bool:
    return bool(search.cited_author_id or search.cited_author_ids or search.cited_institution_ids)


async def acquire_citing(root: Path, state: dict, api_key: str, update: Callable[..., None], stop: Any,
                         iter_pages: Callable[..., Any], put: Callable[..., None], digest: Callable[..., str]) -> None:
    search = SearchRequest(**state['search'])
    targets = selected_targets(search)
    target_set = set(targets)
    usage = OpenAlexUsage()
    source_search = SearchRequest(institution_ids=search.cited_institution_ids) if search.cited_institution_ids else SearchRequest(author_ids=targets)
    citers_search = search.model_copy(update={'cited_author_id': None, 'cited_author_ids': None, 'cited_institution_ids': None})

    async def phase(folder: Path, criteria: SearchRequest, batch: list[str] | None, stage: str) -> list[dict]:
        folder.mkdir(parents=True, exist_ok=True)
        manifest = folder / 'checkpoint.json'
        # Batches are reusable only for the same source IDs after a source refresh.
        if batch is not None:
            criteria_file = folder / 'criteria.json'
            try:
                saved_batch = json.loads(criteria_file.read_text(encoding='utf8'))
            except (ValueError, OSError):
                saved_batch = None
            if saved_batch != batch:
                put(manifest, [])
                put(criteria_file, batch)
        try:
            entries = json.loads(manifest.read_text(encoding='utf8')) if manifest.exists() else []
        except (ValueError, OSError):
            entries = []
        if not isinstance(entries, list):
            entries = []
        valid: list[dict] = []
        cursor: str | None = '*'
        seen: set[str] = set()
        count = 0
        for i, entry in enumerate(entries):
            page = folder / f'{i:07}.jsonl'
            if not isinstance(entry, dict) or not {'sha', 'n', 'total', 'start', 'next'} <= entry.keys() or cursor is None or entry['start'] != cursor or not page.is_file() or digest(page) != entry['sha']:
                break
            if not isinstance(entry['n'], int) or entry['n'] < 0 or not isinstance(entry['total'], int) or entry['total'] < 0 or (entry['next'] is not None and not isinstance(entry['next'], str)):
                break
            if cursor in seen or (entry['next'] is not None and (entry['next'] == cursor or entry['next'] in seen)):
                break
            valid.append(entry)
            seen.add(cursor)
            count += entry['n']
            cursor = entry['next']
        if len(valid) != len(entries):
            put(manifest, valid)
        update(stage=stage, collected=count, total=0, pages=len(valid))
        if cursor is not None:
            async for page in iter_pages(criteria, api_key, start=cursor, abstracts=True, cited_work_ids=batch, usage=usage):
                if stop.is_set():
                    raise InterruptedError
                if isinstance(page, OpenAlexWait):
                    update(stage=f'Aguardando {page.retry_after}s', usage=page.usage.model_dump())
                    continue
                if cursor is None:
                    raise ValueError('O OpenAlex retornou páginas após o fim da coleta.')
                nxt = page.meta.next_cursor
                if nxt == cursor or (nxt is not None and nxt in seen):
                    raise ValueError('Cursor repetido; coleta interrompida sem rede parcial.')
                path = folder / f'{len(valid):07}.jsonl'
                tmp = path.with_suffix('.part')
                with tmp.open('w', encoding='utf8') as out:
                    for work in page.results:
                        out.write(work.model_dump_json() + '\n')
                tmp.replace(path)
                count += len(page.results)
                valid.append({'sha': digest(path), 'n': len(page.results), 'total': page.meta.count, 'start': cursor, 'next': nxt})
                put(manifest, valid)
                seen.add(cursor)
                cursor = nxt
                update(stage=stage, collected=count, total=0, pages=len(valid), usage=usage.model_dump())
                if stop.is_set():
                    raise InterruptedError
        if not valid or valid[-1]['next'] is not None:
            raise ValueError('A coleta terminou sem confirmação de conclusão.')
        # SQLite keeps distinct-ID verification bounded even for very large batches.
        with closing(sqlite3.connect(root / 'citing-validation.sqlite')) as check:
            check.execute('CREATE TABLE IF NOT EXISTS ids(id TEXT PRIMARY KEY) WITHOUT ROWID')
            check.execute('DELETE FROM ids')
            for i in range(len(valid)):
                with (folder / f'{i:07}.jsonl').open(encoding='utf8') as f:
                    for line in f:
                        if stop.is_set():
                            raise InterruptedError
                        check.execute('INSERT OR IGNORE INTO ids VALUES (?)', (json.loads(line)['id'],))
            distinct = check.execute('SELECT count(*) FROM ids').fetchone()[0]
        if distinct < max(entry['total'] for entry in valid):
            put(manifest, [])
            raise ValueError('Coleta incompleta no OpenAlex; retome para refazer esta etapa.')
        return valid

    source_dir = root / 'source-pages'
    source_entries = await phase(source_dir, source_search, None, 'Coletando trabalhos dos alvos')
    index_path = root / 'citing-index.sqlite'
    index_path.unlink(missing_ok=True)
    names: dict[str, str] = {}
    with closing(sqlite3.connect(index_path)) as db:
        db.executescript('CREATE TABLE sources(id TEXT PRIMARY KEY, work TEXT, targets TEXT, included INTEGER DEFAULT 0); CREATE TABLE citers(id TEXT PRIMARY KEY, work TEXT);')
        for i in range(len(source_entries)):
            with (source_dir / f'{i:07}.jsonl').open(encoding='utf8') as f:
                for line in f:
                    if stop.is_set():
                        raise InterruptedError
                    work = OpenAlexWork.model_validate_json(line)
                    members, found = work_targets(work, target_set, bool(search.cited_institution_ids))
                    for target, name in found.items():
                        names.setdefault(target, name)
                    db.execute('INSERT OR IGNORE INTO sources(id, work, targets) VALUES(?,?,?)', (work.id, line.strip(), json.dumps(sorted(members))))
        db.commit()
        source_count = db.execute('SELECT count(*) FROM sources').fetchone()[0]
        if not source_count:
            raise ValueError('Nenhum trabalho dos autores ou instituições selecionados foi encontrado no OpenAlex.')
        ids = db.execute('SELECT id FROM sources ORDER BY rowid')
        batch_count = 0
        for batch_count, batch in enumerate(batched(ids, 100), 1):
            work_ids = [row[0].rsplit('/', 1)[-1] for row in batch]
            folder = root / 'citing-pages' / f'{batch_count-1:07}'
            entries = await phase(folder, citers_search, work_ids, f'Coletando citantes · lote {batch_count}')
            for i in range(len(entries)):
                with (folder / f'{i:07}.jsonl').open(encoding='utf8') as f:
                    for line in f:
                        if stop.is_set():
                            raise InterruptedError
                        work = OpenAlexWork.model_validate_json(line)
                        db.execute('INSERT OR IGNORE INTO citers VALUES(?,?)', (work.id, line.strip()))
            db.commit()
        labels = {target: f'{names[target]} ({target})' if target in names else target for target in targets}
        citer_count = db.execute('SELECT count(*) FROM citers').fetchone()[0]
        if not citer_count:
            raise ValueError('Nenhum artigo citante corresponde aos filtros.')
        update(stage='Preparando artigos e interseções', collected=citer_count, total=0)
        for work_json, in db.execute('SELECT work FROM citers ORDER BY rowid'):
            work = OpenAlexWork.model_validate_json(work_json)
            for reference in set(work.referenced_works):
                db.execute('UPDATE sources SET included=1 WHERE id=?', (reference,))
        db.commit()
        included = db.execute('SELECT count(*) FROM sources WHERE included=1').fetchone()[0]
        rows = db.execute('SELECT id,work,1 FROM citers UNION ALL SELECT id,work,0 FROM sources WHERE included=1 AND id NOT IN (SELECT id FROM citers)')
        entries: list[dict] = []
        total = 0
        for chunk in batched(rows, 1000):
            if stop.is_set():
                raise InterruptedError
            path = root / f'{len(entries):07}.jsonl'
            tmp = path.with_suffix('.part')
            with tmp.open('w', encoding='utf8') as out:
                for work_id, work_json, is_citer in chunk:
                    work = OpenAlexWork.model_validate_json(work_json)
                    own = db.execute('SELECT targets FROM sources WHERE id=?', (work_id,)).fetchone()
                    references = []
                    if is_citer:
                        for reference in work.referenced_works:
                            found = db.execute('SELECT targets FROM sources WHERE id=?', (reference,)).fetchone()
                            if found:
                                references.append(set(json.loads(found[0])))
                    attrs = target_attributes(targets, labels, set(json.loads(own[0])) if own else set(), references, own is not None, bool(is_citer))
                    out.write(json.dumps({**work.model_dump(mode='json'), **attrs}, ensure_ascii=False) + '\n')
                    total += 1
            tmp.replace(path)
            entries.append({'sha': digest(path), 'n': len(chunk), 'total': 0, 'start': str(len(entries)), 'next': str(len(entries)+1)})
        if entries:
            entries[-1]['next'] = None
            for entry in entries:
                entry['total'] = total
        put(root / 'checkpoint.json', entries)
        update(stage='Coleta concluída', total=total, collected=total, pages=len(entries),
               source_work_count=source_count, citing_work_count=citer_count, included_cited_work_count=included,
               citing_batches=batch_count, cited_target_labels=[labels[target] for target in targets], usage=usage.model_dump())
    # These indexes are reproducible from the checkpointed pages and need not
    # double the on-disk corpus after a successful collection.
    index_path.unlink(missing_ok=True)
    (root / 'citing-validation.sqlite').unlink(missing_ok=True)
