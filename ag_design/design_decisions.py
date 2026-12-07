"""Durable project decisions with bounded references and explicit acceptance."""

import asyncio
import json
import re
from uuid import uuid4

from fastapi import Request

from .catalog_tags import normalize_tags
from .errors import DesignError
from .security import json_body
from .validation import encode, identifier, object_fields, page, query_parameters, record_id, string_list, text


DECISION_PATH = '/api/v1/design-decisions'
DECISION_DRAFT_PATH = DECISION_PATH + '/draft'
DECISION_STATUSES = frozenset({'draft', 'accepted'})
MAX_DECISIONS = 1024

SCHEMA = '''
CREATE TABLE IF NOT EXISTS design_decisions(
    project_id TEXT NOT NULL,
    decision_id TEXT NOT NULL,
    revision TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('draft', 'accepted')),
    definition TEXT NOT NULL,
    PRIMARY KEY(project_id, decision_id)
);
CREATE INDEX IF NOT EXISTS design_decision_status ON design_decisions(status, project_id, decision_id);
'''

DEFINITION_FIELDS = frozenset({'title', 'problem', 'outcome', 'rationale', 'tags',
                               'componentRefs', 'evidence', 'status', 'debtIds'})
SOURCE_REVISION = re.compile(r'[a-fA-F0-9]{7,64}')
COMPONENT_VERSION = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9.+_-]{0,79}')
UNSAFE_PATH_CHARACTERS = re.compile(r'[:\\%?#\x00-\x1f\x7f]')


def _status(value):
    """Require an explicit journal status."""
    if not isinstance(value, str) or value not in DECISION_STATUSES:
        raise DesignError('invalid_fields', 'Decision status must be draft or accepted')
    return value


def _references(values, name, normalize):
    """Preserve a short ordered list of distinct metadata references."""
    if not isinstance(values, list) or len(values) > 12:
        raise DesignError('invalid_fields', f'{name} must contain up to twelve references')
    result = []
    for value in values:
        reference = normalize(value)
        if reference not in result:
            result.append(reference)
    return result


def _component_reference(value):
    """Address a shared or project-scoped component without copying its implementation."""
    object_fields(value, {'componentId', 'projectId', 'version'}, {'componentId'})
    reference = {'componentId': identifier(value['componentId'], 'componentId')}
    if 'projectId' in value:
        reference['projectId'] = identifier(value['projectId'], 'component projectId')
    if 'version' in value:
        version = text(value['version'], 'component version', 80)
        if not COMPONENT_VERSION.fullmatch(version):
            raise DesignError('invalid_fields', 'Component version must be a version label or source revision')
        reference['version'] = version
    return reference


def _evidence_reference(value):
    """Keep only a label, literal repository-relative path and optional commit digest."""
    object_fields(value, {'label', 'path', 'revision'}, {'label', 'path'})
    path = text(value['path'], 'evidence path', 256)
    if (path != path.strip() or UNSAFE_PATH_CHARACTERS.search(path)
            or any(part in {'', '.', '..'} for part in path.split('/'))):
        raise DesignError('invalid_fields', 'Evidence path must be a repository-relative path')
    reference = {'label': text(value['label'], 'evidence label', 160).strip(), 'path': path}
    if 'revision' in value:
        revision = text(value['revision'], 'evidence revision', 64)
        if not SOURCE_REVISION.fullmatch(revision):
            raise DesignError('invalid_fields', 'Evidence revision must be a commit or source hex digest')
        reference['revision'] = revision.lower()
    return reference


def _definition(value):
    """Normalize metadata and require a recorded outcome for accepted decisions."""
    object_fields(value, DEFINITION_FIELDS, {'title', 'problem', 'status'})
    status = _status(value['status'])
    return {
        'title': text(value['title'], 'title', 160).strip(),
        'problem': text(value['problem'], 'problem', 1024).strip(),
        'outcome': text(value.get('outcome', ''), 'outcome', 1024, empty=status == 'draft').strip(),
        'rationale': text(value.get('rationale', ''), 'rationale', 1024, empty=True).strip(),
        'tags': normalize_tags(value.get('tags', [])),
        'componentRefs': _references(value.get('componentRefs', []), 'componentRefs', _component_reference),
        'evidence': _references(value.get('evidence', []), 'evidence', _evidence_reference),
        'status': status,
        'debtIds': list(dict.fromkeys(identifier(debt_id, 'debtId')
                                      for debt_id in string_list(value.get('debtIds', []), 'debtIds', 12))),
    }


class DecisionJournal:
    """Keep accepted decisions and proposals in the existing local SQLite owner."""

    def __init__(self, owner):
        """Create the additive schema under the storage owner lock."""
        self.owner = owner
        with owner.lock:
            owner.connection.executescript(SCHEMA)

    @staticmethod
    def _item(row):
        """Return an opaque revision and its flat metadata record."""
        return {'id': row['decision_id'], 'projectId': row['project_id'], 'revision': row['revision'],
                **json.loads(row['definition'])}

    @staticmethod
    def _find(connection, project_id, decision_id):
        """Find one decision by its full scoped identity."""
        return connection.execute(
            'SELECT * FROM design_decisions WHERE project_id=? AND decision_id=?', (project_id, decision_id),
        ).fetchone()

    def read(self, project_id=None, decision_id=None, *, status=None, limit=50, offset=0):
        """Read an exact decision or a deterministic byte-bounded list of metadata."""
        if project_id is not None:
            identifier(project_id, 'projectId')
        if status is not None:
            _status(status)
        if type(limit) is not int or type(offset) is not int or not 1 <= limit <= 100 or not 0 <= offset <= 100000:
            raise DesignError('invalid_query', 'Invalid decision pagination')
        if decision_id is not None:
            identifier(decision_id, 'decisionId')
            if project_id is None:
                raise DesignError('invalid_query', 'An exact decision lookup requires projectId')
            with self.owner.lock:
                row = self._find(self.owner.connection, project_id, decision_id)
            if row is None or (status is not None and row['status'] != status):
                raise DesignError('decision_not_found', 'Design decision not found', 404)
            return {'decision': self._item(row)}

        predicates, parameters = [], []
        for column, value in [('project_id', project_id), ('status', status)]:
            if value is not None:
                predicates.append(f'{column}=?')
                parameters.append(value)
        where = 'WHERE ' + ' AND '.join(predicates) if predicates else ''
        with self.owner.lock:
            rows = self.owner.connection.execute(
                f'SELECT * FROM design_decisions {where} ORDER BY project_id, decision_id LIMIT ? OFFSET ?',
                (*parameters, limit + 1, offset),
            ).fetchall()
        chunk = page([self._item(row) for row in rows], limit, 0)
        return {'items': chunk['items'], 'nextOffset': offset + len(chunk['items']) if chunk['hasMore'] else None}

    def search_items(self):
        """Supply every accepted record to deterministic reuse search within the journal capacity."""
        with self.owner.lock:
            rows = self.owner.connection.execute(
                "SELECT * FROM design_decisions WHERE status='accepted' ORDER BY project_id, decision_id",
            ).fetchall()
        return [self._item(row) for row in rows]

    def save(self, project_id, decision_id, definition, expected_revision=None, *, allow_accept=False):
        """Save one metadata revision atomically and protect accepted records from draft writers."""
        identifier(project_id, 'projectId')
        identifier(decision_id, 'decisionId')
        if expected_revision is not None:
            record_id(expected_revision)
        definition = _definition(definition)
        status = definition['status']
        payload = encode(definition)
        with self.owner.transaction() as connection:
            row = self._find(connection, project_id, decision_id)
            if not allow_accept and (status == 'accepted' or (row is not None and row['status'] == 'accepted')):
                raise DesignError('decision_acceptance_required', 'Use the local UI to accept or edit an accepted decision', 403)
            current_revision = row['revision'] if row is not None else None
            if row is not None and row['definition'] == payload:
                return {'projectId': project_id, 'decisionId': decision_id, 'revision': current_revision}
            if current_revision != expected_revision:
                raise DesignError('decision_conflict', 'Design decision revision changed', 409)
            if row is None and connection.execute('SELECT COUNT(*) FROM design_decisions').fetchone()[0] >= MAX_DECISIONS:
                raise DesignError('decision_capacity', 'Local design decision journal capacity reached', 409)
            revision = uuid4().hex
            connection.execute(
                'INSERT INTO design_decisions (project_id, decision_id, revision, status, definition) '
                'VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, decision_id) DO UPDATE SET '
                'revision=excluded.revision, status=excluded.status, definition=excluded.definition',
                (project_id, decision_id, revision, status, payload),
            )
        return {'projectId': project_id, 'decisionId': decision_id, 'revision': revision}


def install_decision_routes(app, journal_accessor):
    """Register fixed local endpoints under the application's read and write guards."""
    @app.get(DECISION_PATH)
    def read_decisions(request: Request):
        """List decisions or read one project decision at an exact identity."""
        values = query_parameters(request, {'projectId', 'decisionId', 'status', 'limit', 'offset'})
        return journal_accessor(app).read(
            values.get('projectId'), values.get('decisionId'),
            status=values.get('status'), limit=values['limit'], offset=values['offset'],
        )

    async def save_decision(request, *, allow_accept):
        """Decode the same bounded metadata input with authority selected by the route."""
        fields = {'projectId', 'decisionId', 'definition'}
        values = object_fields(await json_body(request), fields | {'expectedRevision'}, fields)
        journal = journal_accessor(app)
        return await asyncio.to_thread(
            journal.save, values['projectId'], values['decisionId'], values['definition'],
            values.get('expectedRevision'), allow_accept=allow_accept,
        )

    @app.post(DECISION_PATH)
    async def save_reviewed_decision(request: Request):
        """Save a decision from the authorized local UI session."""
        return await save_decision(request, allow_accept=True)

    @app.post(DECISION_DRAFT_PATH)
    async def save_draft_decision(request: Request):
        """Save a proposal without acceptance rights."""
        return await save_decision(request, allow_accept=False)
