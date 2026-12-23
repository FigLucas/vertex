"""Identificação dos alvos em trabalhos citados e artigos citantes."""

import json
from collections.abc import Iterable

from .networks import NetworkData
from .openalex import OpenAlexWork, SearchRequest


def selected_targets(search: SearchRequest) -> list[str]:
    targets = search.cited_institution_ids or search.cited_author_ids or ([search.cited_author_id] if search.cited_author_id else [])
    return list(dict.fromkeys(value.rsplit('/', 1)[-1] for value in targets))


def work_targets(work: OpenAlexWork, selected: set[str], institutions: bool) -> tuple[set[str], dict[str, str]]:
    matched: set[str] = set()
    names: dict[str, str] = {}
    for authorship in work.authorships:
        entities = authorship.institutions if institutions else ([authorship.author] if authorship.author else [])
        for entity in entities:
            if not entity.id:
                continue
            entity_id = entity.id.rsplit('/', 1)[-1]
            if entity_id in selected:
                matched.add(entity_id)
                if entity.display_name:
                    names.setdefault(entity_id, entity.display_name)
    return matched, names


def target_attributes(selected: list[str], labels: dict[str, str], own_targets: set[str],
                      references: Iterable[set[str]], is_source: bool, is_citer: bool) -> dict[str, str]:
    matched = set(own_targets)
    common = {frozenset(own_targets)} if len(own_targets) >= 2 else set()
    for ref_targets in references:
        matched.update(ref_targets)
        if len(ref_targets) >= 2:
            common.add(frozenset(ref_targets))
    ordered = [target for target in selected if target in matched]
    return {
        'PapelNaRede': 'Citado e citante' if is_source and is_citer else 'Trabalho citado' if is_source else 'Artigo citante',
        'AlvosCitados': ' + '.join(labels[target] for target in ordered) if ordered else 'Não identificado',
        'FiltroAlvos': json.dumps({'ids': ordered, 'comuns': sorted([sorted(group) for group in common])}, ensure_ascii=False, separators=(',', ':')),
        'AlvosCitadosDetalhes': json.dumps([{'id': target, 'label': labels[target]} for target in ordered], ensure_ascii=False),
    }


def annotate_citation_targets(network: NetworkData, source_works: dict[str, OpenAlexWork],
                              citing_works: dict[str, OpenAlexWork], search: SearchRequest) -> None:
    selected = selected_targets(search)
    names: dict[str, str] = {}
    source_targets: dict[str, set[str]] = {}
    for work in source_works.values():
        matched, work_names = work_targets(work, set(selected), bool(search.cited_institution_ids))
        source_targets[work.id.rsplit('/', 1)[-1]] = matched
        for target, name in work_names.items():
            names.setdefault(target, name)
    labels = {target: f'{names[target]} ({target})' if target in names else target for target in selected}
    for node in network.nodes:
        work = citing_works.get(str(node.id))
        source_id = str(node.id).rsplit('/', 1)[-1]
        is_source = str(node.id) in source_works
        own_targets = source_targets.get(source_id, set()) if is_source else set()
        refs = (source_targets.get(reference.rsplit('/', 1)[-1], set()) for reference in work.referenced_works) if work else ()
        for key, value in target_attributes(selected, labels, own_targets, refs, is_source, work is not None).items():
            setattr(node, key, value)
    network.graph['citation_target_note'] = ('Alvos identificados pela autoria ou afiliação dos trabalhos citados e pelas referências dos artigos citantes no OpenAlex; metadados ausentes podem impedir ou limitar a identificação.')
