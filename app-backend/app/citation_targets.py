"""Associa artigos citantes aos alvos com base nas referências e autoria do OpenAlex."""

from .networks import NetworkData
from .openalex import OpenAlexWork, SearchRequest


def annotate_citation_targets(network: NetworkData, source_works: dict[str, OpenAlexWork],
                              citing_works: dict[str, OpenAlexWork], search: SearchRequest) -> None:
    targets = search.cited_institution_ids or search.cited_author_ids or ([search.cited_author_id] if search.cited_author_id else [])
    selected = list(dict.fromkeys(value.rsplit('/', 1)[-1] for value in targets))
    selected_set = set(selected)
    names: dict[str, str] = {}
    source_targets: dict[str, set[str]] = {}
    for work in source_works.values():
        matched: set[str] = set()
        for authorship in work.authorships:
            entities = authorship.institutions if search.cited_institution_ids else ([authorship.author] if authorship.author else [])
            for entity in entities:
                if not entity.id:
                    continue
                entity_id = entity.id.rsplit('/', 1)[-1]
                if entity_id in selected_set:
                    matched.add(entity_id)
                    if entity.display_name:
                        names.setdefault(entity_id, entity.display_name)
        source_targets[work.id.rsplit('/', 1)[-1]] = matched

    labels = {target: f'{names[target]} ({target})' if target in names else target for target in selected}
    for node in network.nodes:
        work = citing_works.get(str(node.id))
        source_id = str(node.id).rsplit('/', 1)[-1]
        is_source = str(node.id) in source_works
        matched_ids: set[str] = set(source_targets.get(source_id, set())) if is_source else set()
        setattr(node, 'PapelNaRede', 'Citado e citante' if is_source and work else 'Trabalho citado' if is_source else 'Artigo citante')
        if work:
            for reference in work.referenced_works:
                matched_ids.update(source_targets.get(reference.rsplit('/', 1)[-1], set()))
        selected_labels = [labels[target] for target in selected if target in matched_ids]
        setattr(node, 'AlvosCitados', ' + '.join(selected_labels) if selected_labels else 'Não identificado')
    network.graph['citation_target_note'] = ('Alvos identificados pela autoria ou afiliação dos trabalhos citados e pelas referências dos artigos citantes no OpenAlex; metadados ausentes podem impedir ou limitar a identificação.')
