"""Offer a metadata-only journal draft for a previously confirmed visual choice."""

from .errors import DesignError
from .validation import identifier, record_id, text


def _selected_component(books, value):
    """
    Read the exact choice under both owner locks. Reject stale UI submissions.

    The book revision alone does not track a replacement of a shared base or a
    switch from one variant to another within the same book.
    """
    project_id = identifier(value['projectId'], 'projectId')
    component_id = identifier(value['componentId'], 'componentId')
    revision = record_id(value['expectedRevision'])
    book = books._read_project(books.owner.connection, project_id)
    if book and book['revision'] == revision:
        for item in book['components']:
            if (item['id'] == component_id and item['approval']
                    and item['approval']['variant'] == value['variantId']
                    and item['reviewKey'] == value['expectedReviewKey']):
                return item
    raise DesignError('project_book_conflict', 'Reopen the book and verify the current selection.', 409)


def _proposal(component, project_id, rationale):
    """
    Build a draft from normalized metadata and the user's optional short reason.

    Keep all declared bases within the journal's twelve-reference budget. The
    evidence path still names the exact local component when all slots are used.
    """
    variant = component['approval']['variant']
    label = next(item['label'] for item in component['variants'] if item['id'] == variant)
    refs = []
    for base in component['baseChecks']:
        ref = {'componentId': base['componentId']}
        if base['version']:
            ref['version'] = base['version']
        refs.append(ref)
    if len(refs) < 12:
        refs.insert(0, {'componentId': component['id'], 'projectId': project_id, 'version': component['reviewKey']})
    evidence = [{
        'label': f'Вариант {variant.upper()} · {component["reviewRevision"]}',
        'path': f'design/components/{component["id"]}/variants/{variant}.webp',
    }]
    for fact in component.get('codeFacts', []):
        source = {'label': fact['symbol'], 'path': fact['path']}
        if 'revision' in fact:
            source['revision'] = fact['revision']
        evidence.append(source)
    return {
        'title': component['title'], 'problem': component['purpose'], 'status': 'draft',
        'outcome': f'Вариант {variant.upper()} · {label}', 'rationale': rationale,
        'tags': component.get('tags', []), 'componentRefs': refs, 'evidence': evidence,
    }


def propose_decision(books, journal, value):
    """
    Create at most one draft per project, reviewed version and selected variant.

    The exclusive store's reentrant lock keeps review, journal and base reads
    consistent through save. Returning an existing ID preserves edits and acceptance.
    This operation cannot create, change or revoke the visual choice.
    """
    rationale = text(value.get('rationale', ''), 'rationale', 1024, empty=True)
    with books.owner.lock, books.catalog_lock:
        component = _selected_component(books, value)
        project_id = value['projectId']
        decision_id = f'book-{component["reviewKey"]}-{value["variantId"]}'
        try:
            current = journal.read(project_id, decision_id)['decision']
        except DesignError as error:
            if error.code != 'decision_not_found':
                raise
            definition = _proposal(component, project_id, rationale)
            receipt = journal.save(project_id, decision_id, definition)
            return {**receipt, 'status': 'draft', 'created': True}
        return {'projectId': project_id, 'decisionId': decision_id, 'revision': current['revision'],
                'status': current['status'], 'created': False}
