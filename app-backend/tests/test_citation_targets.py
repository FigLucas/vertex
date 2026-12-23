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
