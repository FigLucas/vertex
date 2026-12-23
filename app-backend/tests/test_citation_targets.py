from app.citation_targets import annotate_citation_targets
from app.networks import NetworkData, NetworkNode
from app.openalex import OpenAlexWork, SearchRequest


def work(id, authorships=None, references=None):
    return OpenAlexWork.model_validate({'id': f'https://openalex.org/{id}', 'authorships': authorships or [],
                                        'referenced_works': [f'https://openalex.org/{r}' for r in references or []]})


def test_target_attribution_identifies_overlap_missing_and_disambiguates_ids():
    a = {'author': {'id': 'https://openalex.org/A1', 'display_name': 'Ana'}}
    b = {'author': {'id': 'https://openalex.org/A2', 'display_name': 'Ana'}}
    sources = {w.id: w for w in [work('W1', [a]), work('W2', [b]), work('W3', [a, b])]}
    citing = {w.id: w for w in [work('W10', references=['W1']), work('W11', references=['W1', 'W2']),
                                 work('W12', references=['W3']), work('W13')]}
    network = NetworkData(nodes=[NetworkNode(id=id) for id in citing], links=[])
    annotate_citation_targets(network, sources, citing, SearchRequest(cited_author_ids=['A1', 'A2', 'A1']))
    assert [n.model_dump()['AlvosCitados'] for n in network.nodes] == [
        'Ana (A1)', 'Ana (A1) + Ana (A2)', 'Ana (A1) + Ana (A2)', 'Não identificado']


def test_target_attribution_institutions_uses_source_not_citer_affiliations():
    a = {'institutions': [{'id': 'https://openalex.org/I1', 'display_name': 'Instituição A'},
                           {'id': 'https://openalex.org/I2', 'display_name': 'Instituição B'}]}
    source = work('W1', [a])
    citer = work('W2', [{'institutions': [{'id': 'https://openalex.org/I3'}]}], ['W1'])
    network = NetworkData(nodes=[NetworkNode(id=citer.id)], links=[])
    annotate_citation_targets(network, {source.id: source}, {citer.id: citer}, SearchRequest(cited_institution_ids=['I1', 'I2']))
    assert network.nodes[0].model_dump()['AlvosCitados'] == 'Instituição A (I1) + Instituição B (I2)'


def test_common_works_require_one_source_shared_by_selected_authors():
    import json
    a = {'author': {'id': 'https://openalex.org/A1', 'display_name': 'Ana'}}
    b = {'author': {'id': 'https://openalex.org/A2', 'display_name': 'Bruno'}}
    c = {'author': {'id': 'https://openalex.org/A3', 'display_name': 'Carlos'}}
    sources = {w.id: w for w in [work('W1', [a]), work('W2', [b]), work('W3', [a, b]), work('W4', [a, b, c])]}
    citing = {w.id: w for w in [work('W10', references=['W1', 'W2']), work('W11', references=['W3']),
                                 work('W12', references=['W3', 'W4']), work('W13', references=['W1'])]}
    included = {sources['https://openalex.org/W3'].id: sources['https://openalex.org/W3'], **citing}
    network = NetworkData(nodes=[NetworkNode(id=id) for id in included], links=[])
    annotate_citation_targets(network, sources, citing, SearchRequest(cited_author_ids=['A1', 'A2', 'A3']))
    groups = {node.id: json.loads(node.model_dump()['FiltroAlvos']) for node in network.nodes}
    assert groups['https://openalex.org/W10'] == {'ids': ['A1', 'A2'], 'comuns': []}
    assert groups['https://openalex.org/W11'] == {'ids': ['A1', 'A2'], 'comuns': [['A1', 'A2']]}
    assert groups['https://openalex.org/W12']['comuns'] == [['A1', 'A2'], ['A1', 'A2', 'A3']]
    assert groups['https://openalex.org/W3']['comuns'] == [['A1', 'A2']]
    assert groups['https://openalex.org/W13']['comuns'] == []


def test_common_institutions_require_same_affiliated_work():
    import json
    a = {'institutions': [{'id': 'https://openalex.org/I1'}]}
    b = {'institutions': [{'id': 'https://openalex.org/I2'}]}
    sources = {w.id: w for w in [work('W1', [a]), work('W2', [b]), work('W3', [a, b])]}
    citing = {w.id: w for w in [work('W10', references=['W1', 'W2']), work('W11', references=['W3'])]}
    network = NetworkData(nodes=[NetworkNode(id=id) for id in citing], links=[])
    annotate_citation_targets(network, sources, citing, SearchRequest(cited_institution_ids=['I1', 'I2']))
    groups = {n.id: json.loads(n.model_dump()['FiltroAlvos']) for n in network.nodes}
    assert groups['https://openalex.org/W10']['comuns'] == []
    assert groups['https://openalex.org/W11']['comuns'] == [['I1', 'I2']]
