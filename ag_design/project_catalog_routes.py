"""Local transport for the project component registry."""

import asyncio

from fastapi import Request

from .book_decisions import propose_decision
from .errors import DesignError
from .project_catalog import PROJECT_COMPONENTS, PROJECT_COMPONENT_REMOVE, PROJECT_COMPONENT_WRITE
from .project_books import (
    PROJECT_BOOKS, PROJECT_BOOK_IMPORT, PROJECT_BOOK_BYTES, PROJECT_BOOK_REVIEW,
    PROJECT_BOOK_AGENT_PICK, PROJECT_BOOK_DELEGATE, PROJECT_BOOK_DECISION_DRAFT,
)
from .security import json_body
from .validation import object_fields, query_parameters, record_id


def install(app):
    """Register fixed endpoints so component identities are never part of the logged URL path."""
    @app.get(PROJECT_COMPONENTS)
    def project_components(request: Request):
        """Read a project index or an exact component without a shared-catalog fallback."""
        values = query_parameters(request, {'projectId', 'componentId', 'limit', 'offset'})
        return app.state.project_catalog.read(
            values.get('projectId'), values.get('componentId'),
            limit=min(values['limit'], 50), offset=values['offset'],
        )

    @app.post(PROJECT_COMPONENT_WRITE)
    async def save_project_component(request: Request):
        """Persist one bounded declaration through the owning SQLite transaction."""
        required = {'projectId', 'componentId', 'definition'}
        values = object_fields(await json_body(request), required | {'expectedRevision'}, required)
        revision = values.get('expectedRevision')
        if revision is not None:
            record_id(revision)
        return await asyncio.to_thread(
            app.state.project_catalog.save, values['projectId'], values['componentId'], values['definition'], revision,
        )

    @app.post(PROJECT_COMPONENT_REMOVE)
    async def remove_project_component(request: Request):
        """Remove one current component revision from its project catalog."""
        fields = {'projectId', 'componentId', 'expectedRevision'}
        values = object_fields(await json_body(request), fields, fields)
        return await asyncio.to_thread(
            app.state.project_catalog.remove, values['projectId'], values['componentId'],
            record_id(values['expectedRevision']),
        )

    @app.get(PROJECT_BOOKS)
    def project_books(request: Request):
        """Browse the local project index or read an explicitly selected snapshot."""
        values = query_parameters(request, {'projectId', 'limit', 'offset', 'includePreviews', 'view'})
        include_previews = values.get('includePreviews', 'true')
        if include_previews not in {'true', 'false'}:
            raise DesignError('invalid_query', 'includePreviews must be true or false')
        return app.state.project_books.read(
            values.get('projectId'), limit=min(values['limit'], 50), offset=values['offset'],
            view=values.get('view', 'combined'), include_previews=include_previews == 'true',
        )

    @app.post(PROJECT_BOOK_IMPORT)
    async def import_project_book(request: Request):
        """Publish one versioned metadata snapshot without approving its variants."""
        fields = {'book', 'expectedRevision'}
        values = object_fields(await json_body(request, maximum=PROJECT_BOOK_BYTES),
                               fields | {'expectedCatalogRevision'}, fields)
        revision = values['expectedRevision']
        if revision is not None:
            record_id(revision)
        return await asyncio.to_thread(app.state.project_books.replace, values['book'], revision,
                                       values.get('expectedCatalogRevision'))

    async def choose_variant(request, origin):
        """Use the same exact-revision contract for UI and delegated choices."""
        fields = {'projectId', 'componentId', 'variantId', 'expectedRevision'}
        value = object_fields(await json_body(request), fields | {'expectedReviewKey'}, fields)
        return await asyncio.to_thread(
            app.state.project_books.choose, value['projectId'], value['componentId'], value['variantId'],
            record_id(value['expectedRevision']), origin=origin, expected_review_key=value.get('expectedReviewKey'),
        )

    @app.post(PROJECT_BOOK_REVIEW)
    async def review_project_variant(request: Request):
        """Record the choice made in the UI session."""
        return await choose_variant(request, 'user')

    @app.post(PROJECT_BOOK_DECISION_DRAFT)
    async def draft_book_decision(request: Request):
        """Only a separate local UI action can turn a current selection into a proposal."""
        fields = {'projectId', 'componentId', 'variantId', 'expectedRevision', 'expectedReviewKey'}
        value = object_fields(await json_body(request), fields | {'rationale'}, fields)
        return await asyncio.to_thread(
            propose_decision, app.state.project_books, app.state.decision_journal, value,
        )

    @app.post(PROJECT_BOOK_AGENT_PICK)
    async def agent_project_variant(request: Request):
        """Record an agent choice only when the project owner opted in."""
        return await choose_variant(request, 'agent')

    @app.post(PROJECT_BOOK_DELEGATE)
    async def delegate_project_variants(request: Request):
        """Enable or revoke agent choice for one explicit project from the UI session."""
        fields = {'projectId', 'enabled'}
        value = object_fields(await json_body(request), fields, fields)
        return await asyncio.to_thread(app.state.project_books.set_delegation, value['projectId'], value['enabled'])
