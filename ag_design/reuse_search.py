"""Rank reusable declarations and historical solutions with an offline vocabulary."""

import re
import unicodedata
from itertools import chain

from .catalog_tags import normalize_tag, normalize_tags
from .errors import DesignError
from .purpose_search import STOP, interpret, words
from .validation import IDENTIFIER, identifier, text

MAX_RESULTS = 30
MATCH_GROUPS = {
    'toolbar': 'toolbar titlebar тулбар тулбара шапка шапку шапкой',
    'panel': 'panel panels панель панели панелью панелей',
    'icon': 'icon icons иконка иконки иконку иконкой иконками иконок',
    'analysis': 'analysis анализ анализа анализу анализом анализе',
    'menu': 'menu menus меню',
    'focus': 'focus фокус фокуса фокусом фокусе',
    'filter': 'filter filters filtered filterable фильтр фильтра фильтрами фильтры фильтров отфильтрованный фильтруемый',
    'list': 'list lists список списком списка списке списки',
    'empty': 'empty пусто пустая пустое пустым пустого пустой',
    'state': 'state states состояние состояния состоянием состоянии',
}
MATCH_WORDS = {word: term for term, group in MATCH_GROUPS.items() for word in group.split()}
QUERY_STOP = STOP | {'and', 'or', 'из', 'или'}
PHRASES = (
    (r'\b(?:панел(?:ь|и|ью) действий|action bar)\b', 'toolbar'),
    (r'\b(?:пуст(?:ое|ого|ым|ом) состояни(?:е|я|ем|и)|нет данных|без результатов|empty[- ]state|no matches)\b',
     'empty'),
    # Inside a toolbar request the icons describe child actions. Standalone
    # "icon button" keeps the button type so it ranks above icon artwork.
    (r'\btoolbar(?: with)? icon[- ]buttons?\b', 'toolbar icon'),
)
LIMITATIONS = [
    'Совпадения основаны на метаданных каталога и сохранённых решениях.',
    'Ссылки на код указывают на статические записи. Текущая ревизия и поведение при запуске не проверяются.',
]


def _literal(value):
    """Keep the full identity, export or symbol available for a literal match."""
    return unicodedata.normalize('NFKC', value).strip().casefold()


def _phrases(value):
    """
    Replace known positive phrases in value before detecting ambiguous negation.

    Only the matched words are consumed, leaving any other prohibition visible.
    """
    for pattern, replacement in PHRASES:
        value = re.sub(pattern, replacement, value, flags=re.IGNORECASE)
    return value


def _terms(value):
    """Extend the catalog tokenizer with reviewed RU/EN terms for the reuse workflow."""
    value = _phrases(value)
    return list(dict.fromkeys(MATCH_WORDS.get(word, word) for word in words(value) if word not in QUERY_STOP))


def _filterable_tag(value):
    """Return a filter slug only when the catalog's tag validator accepts it."""
    try:
        return normalize_tag(value)
    except DesignError:
        return None


def _catalog_tags(values):
    """Preserve legacy labels for display and expose the tags that can round-trip as filters."""
    display = []
    filterable = []
    for value in values:
        canonical = _filterable_tag(value)
        if canonical is not None:
            filterable.append(canonical)
        display.append(canonical or value)
    return {'tags': list(dict.fromkeys(display)), 'filterableTags': list(dict.fromkeys(filterable))}


def _component(item):
    """Create the common result with provenance for either a shared or a project component."""
    project = item.get('projectId')
    if project:
        title, summary = item['title'], item['purpose']
        reference_fields = ('baseComponentIds', 'codeFacts', 'locations', 'revision', 'hasProjectBook',
                            'source', 'bookRevision', 'reviewStatus', 'reviewRevision', 'baseChecks',
                            'readyForIntegration')
        refs = {name: item[name] for name in reference_fields if name in item}
        primary = [item['id'], title]
        supporting = [summary, project, item.get('description', ''), item.get('notes', ''), *item.get('states', []),
                      *refs.get('baseComponentIds', []), *refs.get('locations', [])]
    else:
        title, summary = item['name'], item['summary']
        refs = {name: item[name] for name in ('exportName', 'version', 'package')}
        if item.get('libraryId'):
            refs['libraryId'] = item['libraryId']
        design = item.get('design', {})
        if 'lifecycle' in design:
            refs['lifecycle'] = design['lifecycle']
        primary = [item['id'], title, refs['exportName']]
        supporting = [summary, item['category'], *item.get('anatomy', []), *item.get('variants', []),
                      *item.get('states', []), design.get('intendedUse', '')]
        # Broad rule IDs (such as all keyboard rules) are shared across unrelated components.
        if 'toolbar' in item.get('tags', []) and 'enterprise-toolbar-overflow' in item['rules']:
            supporting.append('overflow menu')
    result = {'id': item['id'], 'kind': 'component', 'title': title, 'summary': summary,
              **_catalog_tags(item.get('tags', [])), 'refs': refs}
    if project:
        result['projectId'] = project
    return result, primary, supporting


def _decision(item):
    """Index the actual problem and outcome of an accepted design decision."""
    refs = {name: item[name] for name in ('componentRefs', 'evidence', 'status', 'revision') if name in item}
    result = {'id': item['id'], 'kind': 'decision', 'title': item['title'],
              'summary': item['outcome'], **_catalog_tags(item.get('tags', [])), 'refs': refs,
              'projectId': item['projectId']}
    primary = [item['id'], item['title']]
    supporting = [item['problem'], item['outcome'], item.get('rationale', '')]
    for ref in refs.get('componentRefs', []):
        if isinstance(ref, dict) and ref.get('componentId'):
            supporting.append(ref['componentId'])
    return result, primary, supporting


def _match_reasons(result, project_id, exact_identity, exact_source, applied_tags, matching_facts):
    """
    Explain matched terms, explicit identity or source and gaps on one result.

    Include applied_tags, up to three matching_facts and project_id provenance.
    A source library or past decision does not imply admission in another project.
    """
    reasons = []
    if exact_identity:
        reasons.append('Точное совпадение по идентификатору, названию или экспорту.')
    if exact_source:
        reasons.append('Точное совпадение по пути или имени символа.')
    if applied_tags:
        reasons.append('Теги · ' + ', '.join(applied_tags))
    if result['matchedTerms']:
        reasons.append('Совпавшие термины · ' + ', '.join(result['matchedTerms']))
    if result['unmatchedTerms']:
        reasons.append('Нет подтверждения · ' + ', '.join(result['unmatchedTerms']))
    if project_id and result.get('projectId') == project_id:
        reasons.append('Из выбранного проекта.')
    elif result.get('projectId'):
        reasons.append('Источник · ' + result['projectId'] + '. Допуск в вашем проекте не подтверждён.')
    elif result['refs'].get('libraryId'):
        reasons.append('Библиотека · ' + result['refs']['libraryId'] + '. Допуск в проекте не подтверждён.')
    for fact in matching_facts[:3]:
        reasons.append(f"Статическая ссылка · {fact['symbol']} · {fact['path']}")
    return reasons


def _matches(result, primary, supporting, literal, query_tag, terms, required_tags, project_id):
    """
    Return a rank tuple for result or None if it does not meet the required_tags or query.

    Compare literal text and query_tag first, then score terms from primary
    identity, tags and supporting fields. Prefer project_id on coverage ties.
    """
    tags = result['tags']
    filterable = result['filterableTags']
    if not set(required_tags).issubset(filterable):
        return None
    facts = result['refs'].get('codeFacts', [])
    exact_id = literal == _literal(result['id'])
    exact_identity = bool(literal) and any(literal == _literal(value) for value in primary)
    exact_source = bool(literal) and any(
        literal in (_literal(fact['symbol']), _literal(fact['path'])) for fact in facts
    )
    exact = int(exact_identity or exact_source)
    matched_tag = None
    if literal:
        matched_tag = query_tag if query_tag in filterable else next(
            (tag for tag in tags if literal == _literal(tag)), None,
        )
    exact_tag = int(matched_tag is not None)
    primary_terms = set(_terms(' '.join(primary)))
    tag_terms = set(_terms(' '.join(tags)))
    supporting_terms = set(_terms(' '.join(supporting)))
    matching_facts = []
    for fact in facts:
        address_terms = set(_terms(f"{fact['symbol']} {fact['path']}"))
        evidence_terms = set(_terms(fact.get('evidence', '')))
        if address_terms.intersection(terms) or evidence_terms.intersection(terms):
            matching_facts.append(fact)
            tag_terms.update(address_terms)
            supporting_terms.update(evidence_terms)
    available = primary_terms | tag_terms | supporting_terms
    matched = [term for term in terms if term in available]
    if literal and not (exact or exact_tag or matched):
        return None
    strength = 0
    for term in matched:
        if term in primary_terms:
            strength += 4
        elif term in tag_terms:
            strength += 3
    result['matchedTerms'] = matched
    result['unmatchedTerms'] = [term for term in terms if term not in matched]
    if IDENTIFIER.fullmatch(literal) and any(term.isdecimal() for term in result['unmatchedTerms']):
        # A similarly named numbered component cannot satisfy a different literal ID.
        return None
    result['matchStatus'] = 'partial' if result['unmatchedTerms'] else 'complete'
    applied_tags = required_tags or ([matched_tag] if exact_tag else [])
    result['reasons'] = _match_reasons(result, project_id, exact_identity, exact_source, applied_tags, matching_facts)
    from_selected_project = project_id is not None and result.get('projectId') == project_id
    return int(exact_id), exact, exact_tag, len(matched), int(from_selected_project), strength


def find_reuse(catalog, project_items, decisions, *, query='', project_id=None, tags=(), limit=12):
    """Return inspectable lexical matches for shared, project and accepted decision records."""
    text(query, 'query', 256, empty=True)
    if project_id is not None:
        identifier(project_id, 'projectId')
    if type(limit) is not int or not 1 <= limit <= MAX_RESULTS:
        raise DesignError('invalid_limit', f'Use a reuse search limit from 1 to {MAX_RESULTS}')
    tag_values = list(tags) if isinstance(tags, tuple) else tags
    required_tags = normalize_tags(tag_values)
    terms = _terms(query)
    literal = _literal(query)
    coverage = {'normalizedTerms': terms, 'requiredTags': required_tags, 'limitations': LIMITATIONS.copy()}
    negative = interpret(_phrases(query))['ambiguousNegation']
    if negative:
        coverage['ambiguousNegation'] = True
        coverage['limitations'].append('Уточните запрос. Метаданные не подтверждают отсутствие свойства.')
    query_tag = _filterable_tag(query) if literal else None
    with catalog.lock:
        revision = catalog.revision
        shared_components = catalog.sections['components']
    components = (_component(item) for item in chain(shared_components, project_items))
    accepted = (_decision(item) for item in decisions if item.get('status') == 'accepted')
    ranked = []
    for result, primary, supporting in chain(components, accepted):
        if negative and _literal(result['id']) != literal:
            continue
        relevance = _matches(result, primary, supporting, literal, query_tag, terms, required_tags, project_id)
        if relevance is not None:
            ranked.append((tuple(-part for part in relevance), result.get('projectId', ''),
                           result['kind'], result['id'], result))
    ranked.sort(key=lambda hit: hit[:-1])
    return {'searchMode': 'lexical', 'catalogRevision': revision, 'total': len(ranked),
            'truncated': len(ranked) > limit, 'items': [hit[-1] for hit in ranked[:limit]],
            'coverage': coverage}
