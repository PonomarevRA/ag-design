"""Expose the same local reuse search to the UI and MCP."""

from fastapi import Request

from .catalog_tags import MAX_TAG_LENGTH, MAX_TAGS
from .errors import DesignError
from .guidance_search import find_guidance
from .layout_grids import grid_catalog
from .reuse_search import MAX_RESULTS, find_reuse
from .validation import identifier, query_parameters, text

REUSE_PATH = '/api/v1/reuse'


def project_items(state, project_id):
    """Merge matching local declarations and the connected book without sending previews."""
    if project_id is None:
        return [], False
    local = state.project_catalog.search_items(project_id)
    book = state.project_books.search_items(project_id)
    by_id = {item['id']: {**item, 'hasProjectBook': True} for item in book['items']}
    for component in local['items']:
        book_item = by_id.get(component['id'])
        if book_item is None:
            by_id[component['id']] = component
            continue
        combined = {**book_item, **component}
        for field in ('tags', 'baseComponentIds'):
            combined[field] = list(dict.fromkeys([*book_item.get(field, []), *component.get(field, [])]))
        for field in ('codeFacts', 'locations'):
            combined[field] = list(book_item.get(field, []))
            for fact in component.get(field, []):
                if fact not in combined[field]:
                    combined[field].append(fact)
        by_id[component['id']] = combined
    return list(by_id.values()), local['truncated'] or book['truncated']


def install_reuse_routes(app, catalog, library=None):
    """Register a bounded read against the catalog and its local metadata owners."""
    @app.get(REUSE_PATH)
    def reuse(request: Request):
        """Search metadata, source evidence and accepted decisions with deterministic ranking."""
        values = query_parameters(request, {'q', 'projectId', 'tags', 'limit', 'kind'},
                                  maximum_lengths={'tags': MAX_TAGS * (MAX_TAG_LENGTH + 1) - 1})
        query = text(values.get('q', ''), 'query', 256, empty=True)
        project_id = values.get('projectId')
        if project_id is not None:
            identifier(project_id, 'projectId')
        tags = values['tags'].split(',') if values.get('tags') else []
        limit = min(values['limit'], MAX_RESULTS) if 'limit' in request.query_params else 12
        kind = values.get('kind', 'reuse')
        if kind not in {'reuse', 'grids', 'colors'}:
            raise DesignError('invalid_fields', 'Use reuse, grids or colors')
        if kind != 'reuse':
            with catalog.lock:
                sections = catalog.sections.get('sections', [])
                revision = catalog.revision
            grids = grid_catalog()['items'] if kind == 'grids' else []
            profiles = library.collection('profiles') if kind == 'colors' and library else []
            results, coverage = find_guidance(sections, kind=kind, query=query, tags=tags,
                                              grids=grids, profiles=profiles)
            return {'items': results[:limit], 'total': len(results), 'truncated': len(results) > limit,
                    'searchMode': 'lexical', 'catalogRevision': revision, 'coverage': coverage}
        items, truncated = project_items(app.state, project_id)
        result = find_reuse(catalog, items, app.state.decision_journal.search_items(),
                            query=query, project_id=project_id, tags=tags, limit=limit)
        return {**result, 'projectItemsTruncated': truncated}
