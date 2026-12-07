"""Store imported project design books as bounded, revisioned metadata."""

import base64
import binascii
import hashlib
import json
import re
import uuid

from .errors import DesignError
from .project_catalog import DEFINITION_FIELDS, normalize_definition
from .validation import encode, identifier, object_fields, text

PROJECT_BOOKS = '/api/v1/project-books'
PROJECT_BOOK_IMPORT = PROJECT_BOOKS + '/import'
PROJECT_BOOK_REVIEW = PROJECT_BOOKS + '/review'
PROJECT_BOOK_DELEGATE = PROJECT_BOOKS + '/delegate'
PROJECT_BOOK_AGENT_PICK = PROJECT_BOOKS + '/agent-pick'
PROJECT_BOOK_AGENT_WRITES = {PROJECT_BOOK_IMPORT, PROJECT_BOOK_AGENT_PICK}
PROJECT_BOOK_VERSION = 'ag-design/project-book-v1'
PROJECT_BOOK_BYTES = 1900000
PROJECT_BOOK_IMAGE_BYTES = 131072
MAX_COMPONENTS = 64
MEDIA_PANEL_EXAMPLE = 'ag-media-panel-v1'
HEX_COLOR = re.compile(r'#[0-9a-fA-F]{6}')
SCHEMA = '''
CREATE TABLE IF NOT EXISTS project_design_books(
    project_id TEXT PRIMARY KEY,
    revision TEXT NOT NULL,
    book TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_book_delegations(project_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS project_book_choices(
    project_id TEXT NOT NULL, component_id TEXT NOT NULL, review_key TEXT NOT NULL,
    variant TEXT NOT NULL, origin TEXT NOT NULL,
    PRIMARY KEY(project_id, component_id)
);
'''


def _array(value, name, limit):
    """Require a collection within the book's browsing and storage budget."""
    if not isinstance(value, list) or len(value) > limit:
        raise DesignError('invalid_fields', f'{name} must be a bounded list')
    return value


def _unique_ids(entries, name):
    """Reject duplicate IDs that would make review or navigation ambiguous."""
    ids = {entry['id'] for entry in entries}
    if len(ids) != len(entries):
        raise DesignError('invalid_fields', f'{name} IDs must be unique')
    return sorted(entries, key=lambda entry: entry['id'])


def _style(value):
    """Keep palette colors as plain swatches and treat all source references as text."""
    allowed = {'id', 'title', 'description', 'source', 'tokens'}
    required = {'id', 'title', 'tokens'}
    item = object_fields(value, allowed, required)
    colors = item['tokens']
    if not isinstance(colors, dict) or not 1 <= len(colors) <= 40:
        raise DesignError('invalid_fields', 'Each style needs 1–40 color tokens')
    tokens = {}
    for token, color in sorted(colors.items()):
        identifier(token, 'colorToken')
        if not isinstance(color, str) or not HEX_COLOR.fullmatch(color):
            raise DesignError('invalid_fields', 'Color tokens must use #RRGGBB')
        tokens[token] = color.upper()
    return {'id': identifier(item['id'], 'styleId'), 'title': text(item['title'], 'styleTitle', 160),
            'description': text(item.get('description', ''), 'styleDescription', 1600, empty=True),
            'source': text(item.get('source', ''), 'styleSource', 256, empty=True), 'tokens': tokens}


def _component(value, project_id):
    """Share catalog metadata and accept only the installed pilot as a live example."""
    presentation = {'description', 'variants', 'liveExample'}
    fields = {'id'} | DEFINITION_FIELDS | presentation
    item = object_fields(value, fields, {'id', 'title', 'purpose'})
    component_id = identifier(item['id'], 'componentId')
    definition = {key: val for key, val in item.items() if key not in {'id'} | presentation}
    component = {'id': component_id, **normalize_definition(definition),
                 'description': text(item.get('description', ''), 'description', 5000, empty=True),
                 'variants': _variants(item['variants']) if 'variants' in item else []}
    if 'liveExample' in item:
        if (item['liveExample'] != MEDIA_PANEL_EXAMPLE or project_id != 'ag-media-panel-pilot'
                or component_id != 'analysis-toolbar' or not component['variants']):
            raise DesignError('invalid_fields', 'Unsupported live design book example')
        component['liveExample'] = MEDIA_PANEL_EXAMPLE
    return component


def _variants(value):
    """Accept three distinct static WebP previews, with no same-origin project execution."""
    variants = []
    hashes = set()
    for item in _array(value, 'variants', 3):
        fields = {'id', 'label', 'preview'}
        variant = object_fields(item, fields, fields)
        payload = text(variant['preview'], 'variantPreview', 4 * ((PROJECT_BOOK_IMAGE_BYTES + 2) // 3))
        try:
            image = base64.b64decode(payload, validate=True)
        except (ValueError, binascii.Error) as error:
            raise DesignError('invalid_fields', 'Invalid variant preview encoding') from error
        _check_preview(image)
        hashes.add(hashlib.sha256(image).hexdigest())
        variants.append({'id': variant['id'], 'label': text(variant['label'], 'variantLabel', 160),
                         'preview': base64.b64encode(image).decode('ascii')})
    if [variant['id'] for variant in variants] != ['a', 'b', 'c'] or len(hashes) != 3:
        raise DesignError('invalid_fields', 'Supply three distinct visual variants in A/B/C order')
    return variants


def _check_preview(image):
    """Bound compressed bytes and WebP canvas dimensions before a browser loads the preview."""
    error = DesignError('invalid_fields', 'A variant needs a static WebP preview up to 128 KiB and 1600 × 1200 px')
    if (not 30 <= len(image) <= PROJECT_BOOK_IMAGE_BYTES or image[:4] != b'RIFF'
            or image[8:12] != b'WEBP' or int.from_bytes(image[4:8], 'little') != len(image) - 8):
        raise error
    size = int.from_bytes(image[16:20], 'little')
    if 20 + size + (size & 1) > len(image):
        raise error
    header = image[12:16]
    if header == b'VP8X' and size == 10 and not image[20] & 0x02:
        width = 1 + int.from_bytes(image[24:27], 'little')
        height = 1 + int.from_bytes(image[27:30], 'little')
    elif header == b'VP8L' and size > 5 and image[20] == 0x2f:
        packed = int.from_bytes(image[21:25], 'little')
        width, height = 1 + (packed & 0x3fff), 1 + ((packed >> 14) & 0x3fff)
    elif header == b'VP8 ' and size > 10 and image[23:26] == b'\x9d\x01\x2a':
        width = int.from_bytes(image[26:28], 'little') & 0x3fff
        height = int.from_bytes(image[28:30], 'little') & 0x3fff
    else:
        raise error
    if not 1 <= width <= 1600 or not 1 <= height <= 1200:
        raise error


def _review_key(component):
    """Bind a review to the full persisted component declaration, including all visual bytes."""
    return hashlib.sha256(encode(component).encode('utf-8')).hexdigest()


def normalize_book(value):
    """Validate every declaration before replacing any stored revision."""
    fields = {'schemaVersion', 'projectId', 'title', 'components', 'styles'}
    book = object_fields(value, fields, fields)
    if book['schemaVersion'] != PROJECT_BOOK_VERSION:
        raise DesignError('invalid_fields', 'Unsupported design book schema')
    project_id = identifier(book['projectId'], 'projectId')
    components = [_component(item, project_id) for item in _array(book['components'], 'components', MAX_COMPONENTS)]
    styles = [_style(item) for item in _array(book['styles'], 'styles', 12)]
    if not components:
        raise DesignError('invalid_fields', 'A design book needs at least one component')
    return {'schemaVersion': PROJECT_BOOK_VERSION, 'projectId': project_id,
            'title': text(book['title'], 'projectTitle', 160),
            'components': _unique_ids(components, 'Component'), 'styles': _unique_ids(styles, 'Style')}


class ProjectBooks:
    """Own project snapshots independently of shared catalog and manual component records."""

    def __init__(self, owner):
        """Register the additive snapshot table under the existing storage lock."""
        self.owner = owner
        with owner.lock:
            owner.connection.executescript(SCHEMA)

    def read(self, project_id=None, *, limit=50, offset=0):
        """Read one complete project or a bounded project index, sorted by project ID."""
        if project_id is not None:
            identifier(project_id, 'projectId')
            with self.owner.lock:
                return {'project': self._read_project(self.owner.connection, project_id)}

        with self.owner.lock:
            connection = self.owner.connection
            rows = connection.execute(
                "SELECT project_id, revision, json_extract(book, '$.title') AS title, "
                "json_array_length(book, '$.components') AS components FROM project_design_books "
                'ORDER BY project_id LIMIT ? OFFSET ?', (limit + 1, offset),
            ).fetchall()
        items = [{'projectId': row['project_id'], 'revision': row['revision'], 'title': row['title'],
                  'componentCount': row['components']} for row in rows[:limit]]
        return {'items': items, 'nextOffset': offset + limit if len(rows) > limit else None}

    def search_items(self, project_id):
        """Return declaration metadata and exact review state without preview or choice payloads."""
        identifier(project_id, 'projectId')
        with self.owner.lock:
            book = self._read_project(self.owner.connection, project_id)
        if book is None:
            return {'items': [], 'truncated': False}
        fields = DEFINITION_FIELDS | {'id', 'description', 'reviewStatus', 'readyForIntegration'}
        items = []
        for component in book['components']:
            item = {key: value for key, value in component.items() if key in fields}
            items.append({'projectId': project_id, 'revision': book['revision'],
                          'bookRevision': book['revision'], **item})
        return {'items': items, 'truncated': False}

    @staticmethod
    def _is_delegated(connection, project_id):
        """Read the user's current opt-in under the same lock as decision writes."""
        return connection.execute(
            'SELECT 1 FROM project_book_delegations WHERE project_id=?', (project_id,),
        ).fetchone() is not None

    def _read_project(self, connection, project_id):
        """Project current choices without treating a stale or absent choice as approval."""
        row = connection.execute(
            'SELECT revision, book FROM project_design_books WHERE project_id=?', (project_id,),
        ).fetchone()
        if not row:
            return None
        book = {'revision': row['revision'], **json.loads(row['book'])}
        book['agentDelegation'] = self._is_delegated(connection, project_id)
        choices = {
            choice['component_id']: choice for choice in connection.execute(
                'SELECT * FROM project_book_choices WHERE project_id=?', (project_id,),
            )
        }
        for component in book['components']:
            choice = choices.get(component['id'])
            component['approval'] = None
            if component['variants'] and choice and choice['review_key'] == _review_key({
                name: value for name, value in component.items() if name != 'approval'
            }):
                component['approval'] = {'variant': choice['variant'], 'origin': choice['origin']}
            component['reviewStatus'] = (
                'approved' if component['approval'] else 'pending' if component['variants'] else 'documented'
            )
            component['readyForIntegration'] = component['approval'] is not None
        return book

    def replace(self, book, expected_revision):
        """Publish an entire reviewed snapshot atomically, with compare-and-set and idempotent retry."""
        normalized = normalize_book(book)
        encoded = encode(normalized)
        if len(encoded.encode('utf-8')) > PROJECT_BOOK_BYTES:
            raise DesignError('too_large', 'Design book exceeds the storage budget', 413)
        project_id = normalized['projectId']
        with self.owner.transaction() as connection:
            current = connection.execute(
                'SELECT revision, book FROM project_design_books WHERE project_id=?', (project_id,),
            ).fetchone()
            if current and current['book'] == encoded:
                return {'projectId': project_id, 'revision': current['revision']}
            if (current['revision'] if current else None) != expected_revision:
                raise DesignError('project_book_conflict', 'Project design book changed. Reopen the import.', 409)
            if current:
                old = {item['id']: item for item in json.loads(current['book'])['components']}
                for component in normalized['components']:
                    if old.get(component['id']) == component:
                        old.pop(component['id'])
                connection.executemany(
                    'DELETE FROM project_book_choices WHERE project_id=? AND component_id=?',
                    ((project_id, component_id) for component_id in old),
                )
            revision = uuid.uuid4().hex
            connection.execute(
                'INSERT INTO project_design_books VALUES (?, ?, ?) '
                'ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision, book=excluded.book',
                (project_id, revision, encoded),
            )
            return {'projectId': project_id, 'revision': revision}

    def set_delegation(self, project_id, enabled):
        """Change a project's user-controlled approval mode for subsequent choices."""
        identifier(project_id, 'projectId')
        if type(enabled) is not bool:
            raise DesignError('invalid_fields', 'Delegation must be true or false')
        with self.owner.transaction() as connection:
            if not self._read_project(connection, project_id):
                raise DesignError('project_book_not_found', 'Project design book not found', 404)
            if enabled:
                connection.execute('INSERT OR IGNORE INTO project_book_delegations VALUES (?)', (project_id,))
            else:
                connection.execute('DELETE FROM project_book_delegations WHERE project_id=?', (project_id,))
            return {'projectId': project_id, 'agentDelegation': enabled}

    def choose(self, project_id, component_id, variant_id, expected_revision, *, origin):
        """Record an exact choice; delegated calls cannot override a current human choice."""
        identifier(project_id, 'projectId')
        identifier(component_id, 'componentId')
        if variant_id not in ('a', 'b', 'c'):
            raise DesignError('invalid_fields', 'Choose variant a, b or c')
        with self.owner.transaction() as connection:
            project = self._read_project(connection, project_id)
            if not project or project['revision'] != expected_revision:
                raise DesignError('project_book_conflict', 'Project design book changed. Reopen the review.', 409)
            if origin == 'agent' and not project['agentDelegation']:
                raise DesignError('project_book_delegation_required', 'User delegation is required', 403)
            component = next((item for item in project['components'] if item['id'] == component_id), None)
            if not component or not component['variants']:
                raise DesignError('project_book_review_not_found', 'No visual review for this component', 404)
            approval = component.pop('approval')
            component.pop('reviewStatus')
            component.pop('readyForIntegration')
            if approval and approval['origin'] == 'user' and origin == 'agent':
                raise DesignError('project_book_human_choice', 'The user already approved this component', 409)
            connection.execute(
                'INSERT INTO project_book_choices VALUES (?, ?, ?, ?, ?) '
                'ON CONFLICT(project_id, component_id) DO UPDATE SET '
                'review_key=excluded.review_key, variant=excluded.variant, origin=excluded.origin',
                (project_id, component_id, _review_key(component), variant_id, origin),
            )
        return {'projectId': project_id, 'componentId': component_id, 'revision': expected_revision,
                'approval': {'variant': variant_id, 'origin': origin}}
