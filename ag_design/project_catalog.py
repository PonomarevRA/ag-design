"""Project-scoped component metadata in the existing local SQLite owner."""

import json
import re
import unicodedata
import uuid

from .catalog_tags import normalize_tags
from .errors import DesignError
from .validation import IDENTIFIER, encode, identifier, object_fields, string_list, text

PROJECT_COMPONENTS = '/api/v1/agent/project-components'
PROJECT_COMPONENT_WRITE = PROJECT_COMPONENTS + '/save'
PROJECT_COMPONENT_REMOVE = PROJECT_COMPONENTS + '/remove'
PROJECT_CATALOG_WRITES = {PROJECT_COMPONENT_WRITE: 200, PROJECT_COMPONENT_REMOVE: 200}
DEFINITION_FIELDS = frozenset({'title', 'purpose', 'locations', 'states', 'baseComponentIds', 'notes', 'tags', 'codeFacts'})
SOURCE_REVISION = re.compile(r'[a-fA-F0-9]{7,64}')
UNSAFE_PATH_CHARACTERS = re.compile(r'[:\\%?#\x00-\x1f\x7f]')
CONTROL_CHARACTERS = re.compile(r'[\x00-\x1f\x7f]')
PUBLIC_PROJECT_ERRORS = {
    'project_component_not_found': (404, 'No component with this ID in the addressed project.'),
    'project_component_conflict': (409, 'Read the addressed component and retry with its current revision.'),
    'invalid_fields': (422, 'Use the documented project component fields and limits.'),
    'invalid_id': (422, 'Use valid project and component IDs.'),
}
SCHEMA = '''
CREATE TABLE IF NOT EXISTS project_components(
    project_id TEXT NOT NULL,
    component_id TEXT NOT NULL,
    revision TEXT NOT NULL,
    definition TEXT NOT NULL,
    PRIMARY KEY(project_id, component_id)
);
'''


def normalize_code_facts(value):
    """Keep bounded literal source references without reading or evaluating repository content."""
    if not isinstance(value, list) or len(value) > 8:
        raise DesignError('invalid_fields', 'codeFacts must contain up to eight source references')
    facts = []
    seen = set()
    for fact in value:
        object_fields(fact, {'path', 'symbol', 'revision', 'evidence'}, {'path', 'symbol'})
        path = text(fact['path'], 'codeFact.path', 256)
        if (path != path.strip() or any(segment in ('', '.', '..') for segment in path.split('/'))
                or UNSAFE_PATH_CHARACTERS.search(path)):
            raise DesignError('invalid_fields', 'codeFact.path must be a repository-relative path')
        symbol = text(fact['symbol'], 'codeFact.symbol', 160)
        if CONTROL_CHARACTERS.search(symbol):
            raise DesignError('invalid_fields', 'codeFact.symbol must fit on one line')
        item = {'path': path, 'symbol': symbol.strip()}
        if 'revision' in fact:
            revision = text(fact['revision'], 'codeFact.revision', 64)
            if not SOURCE_REVISION.fullmatch(revision):
                raise DesignError('invalid_fields', 'codeFact.revision must be a commit or source hex digest')
            item['revision'] = revision.lower()
        if 'evidence' in fact:
            item['evidence'] = text(fact['evidence'], 'codeFact.evidence', 256)
        key = (path, item['symbol'], item.get('revision'))
        if key in seen:
            raise DesignError('invalid_fields', 'Duplicate code fact')
        seen.add(key)
        facts.append(item)
    return facts


def normalize_definition(value):
    """Validate reusable metadata and preserve existing definitions that omit additive fields."""
    object_fields(value, DEFINITION_FIELDS, {'title', 'purpose'})
    result = {
        'title': text(value['title'], 'title', 160),
        'purpose': text(value['purpose'], 'purpose', 512),
        'locations': string_list(value.get('locations', []), 'locations', 12),
        'states': string_list(value.get('states', []), 'states', 12),
        'baseComponentIds': [
            identifier(item, 'baseComponentId')
            for item in string_list(value.get('baseComponentIds', []), 'baseComponentIds', 12)
        ],
        'notes': text(value.get('notes', ''), 'notes', 1024, empty=True),
    }
    if 'tags' in value:
        result['tags'] = normalize_tags(value['tags'])
    if 'codeFacts' in value:
        result['codeFacts'] = normalize_code_facts(value['codeFacts'])
    return result


class ProjectCatalog:
    """Keep project metadata independent of shared catalog, publication and usage state."""

    def __init__(self, owner):
        """Create the additive table under the existing process lock."""
        self.owner = owner
        with owner.lock:
            owner.connection.executescript(SCHEMA)

    @staticmethod
    def _read(connection, project_id, component_id):
        """Find one row only under the exact composite identity."""
        return connection.execute(
            'SELECT * FROM project_components WHERE project_id=? AND component_id=?',
            (project_id, component_id),
        ).fetchone()

    @staticmethod
    def _item(row):
        """Return metadata and its opaque concurrency revision."""
        return {'projectId': row['project_id'], 'componentId': row['component_id'],
                'revision': row['revision'], 'definition': json.loads(row['definition'])}

    def read(self, project_id, component_id=None, *, limit=20, offset=0):
        """Read one component or a bounded index for the explicitly addressed project."""
        identifier(project_id, 'projectId')
        with self.owner.lock:
            connection = self.owner.connection
            if component_id is not None:
                row = self._read(connection, project_id, identifier(component_id, 'componentId'))
                if row is None:
                    raise DesignError('project_component_not_found', 'Project component not found', 404)
                return self._item(row)
            rows = connection.execute(
                'SELECT component_id, revision, definition FROM project_components '
                'WHERE project_id=? ORDER BY component_id LIMIT ? OFFSET ?',
                (project_id, limit + 1, offset),
            ).fetchall()
        items = []
        for row in rows[:limit]:
            definition = json.loads(row['definition'])
            item = {'componentId': row['component_id'], 'revision': row['revision'],
                    'title': definition['title'], 'purpose': definition['purpose']}
            if 'tags' in definition:
                item['tags'] = definition['tags']
            items.append(item)
        return {'projectId': project_id, 'items': items,
                'nextOffset': offset + limit if len(rows) > limit else None}

    def search_items(self, project_id, *, limit=256, query=''):
        """
        Return up to limit records from project_id and flag omitted candidates.

        Resolve a literal query by primary key before applying the browsing cap.
        Keep that row inside the cap even if it sorts after the visible prefix.
        Invalid project IDs and limits raise DesignError.
        """
        identifier(project_id, 'projectId')
        if type(limit) is not int or not 1 <= limit <= 256:
            raise DesignError('invalid_limit', 'Use a project search limit from 1 to 256')
        literal = unicodedata.normalize('NFKC', query).strip().casefold()
        with self.owner.lock:
            connection = self.owner.connection
            exact = self._read(connection, project_id, literal) if IDENTIFIER.fullmatch(literal) else None
            rows = connection.execute(
                'SELECT component_id, revision, definition FROM project_components '
                'WHERE project_id=? ORDER BY component_id LIMIT ?',
                (project_id, limit + 1),
            ).fetchall()
        if exact and len(rows) > limit and literal > rows[limit - 1]['component_id']:
            rows[limit - 1] = exact
        items = [
            {'id': row['component_id'], 'projectId': project_id, 'revision': row['revision'],
             **json.loads(row['definition'])}
            for row in rows[:limit]
        ]
        return {'items': items, 'truncated': len(rows) > limit}

    def save(self, project_id, component_id, definition, expected_revision):
        """Create or replace metadata with compare-and-set and retry-safe identical writes."""
        identifier(project_id, 'projectId')
        identifier(component_id, 'componentId')
        normalized = normalize_definition(definition)
        with self.owner.transaction() as connection:
            row = self._read(connection, project_id, component_id)
            if row is not None:
                previous = json.loads(row['definition'])
                for field in ('tags', 'codeFacts'):
                    if field not in normalized and field in previous:
                        normalized[field] = previous[field]
                if previous == normalized:
                    return self._item(row)
            self._check_revision(row, expected_revision)
            payload = encode(normalized)
            revision = uuid.uuid4().hex
            connection.execute(
                'INSERT INTO project_components (project_id, component_id, revision, definition) VALUES (?, ?, ?, ?) '
                'ON CONFLICT(project_id, component_id) DO UPDATE SET '
                'revision=excluded.revision, definition=excluded.definition',
                (project_id, component_id, revision, payload),
            )
            return self._item(self._read(connection, project_id, component_id))

    @staticmethod
    def _check_revision(row, expected_revision):
        """Reject stale mutations, including stale writes after deletion and recreation."""
        current = row['revision'] if row is not None else None
        if current != expected_revision:
            raise DesignError('project_component_conflict', 'Project component revision changed', 409)

    def remove(self, project_id, component_id, expected_revision):
        """Remove an addressed revision. Retrying a removal of an absent record is a no-op."""
        identifier(project_id, 'projectId')
        identifier(component_id, 'componentId')
        with self.owner.transaction() as connection:
            row = self._read(connection, project_id, component_id)
            if row is None:
                return {'projectId': project_id, 'componentId': component_id, 'removed': False}
            self._check_revision(row, expected_revision)
            connection.execute(
                'DELETE FROM project_components WHERE project_id=? AND component_id=?',
                (project_id, component_id),
            )
        return {'projectId': project_id, 'componentId': component_id, 'removed': True}
