"""Store imported project design books as bounded, revisioned metadata."""

import base64
import binascii
import hashlib
import json
import re
import uuid

from . import qualification
from .errors import DesignError
from .project_catalog import DEFINITION_FIELDS, normalize_definition
from .validation import encode, identifier, object_fields, text

PROJECT_BOOKS = '/api/v1/project-books'
PROJECT_BOOK_IMPORT = PROJECT_BOOKS + '/import'
PROJECT_BOOK_REVIEW = PROJECT_BOOKS + '/review'
PROJECT_BOOK_DECISION_DRAFT = PROJECT_BOOKS + '/decision-draft'
PROJECT_BOOK_DELEGATE = PROJECT_BOOKS + '/delegate'
PROJECT_BOOK_AGENT_PICK = PROJECT_BOOKS + '/agent-pick'
PROJECT_BOOK_AGENT_WRITES = {PROJECT_BOOK_IMPORT, PROJECT_BOOK_AGENT_PICK}
PROJECT_BOOK_VERSION = 'ag-design/project-book-v1'
PROJECT_BOOK_BYTES = 1900000
PROJECT_RESPONSE_BYTES = 2_000_000
PROJECT_BOOK_IMAGE_BYTES = 131072
MAX_COMPONENTS = 64
MEDIA_PANEL_EXAMPLE = 'ag-media-panel-v1'
LIVE_EXAMPLES = {
    ('ag-media-panel-pilot', 'analysis-toolbar'): MEDIA_PANEL_EXAMPLE,
    ('queue-review-fixture', 'queue-controls'): 'ag-queue-controls-v1',
}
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


def _wire_bytes(value):
    """
    Return the compact UTF-8 JSON size of a value including string escaping.
    """
    return len(encode(value).encode('utf-8'))


def _page_entries(entries, offset, capacity):
    """
    Return a prefix of entries that fits capacity bytes and the first omitted offset.

    The envelope and empty array brackets have already been accounted for.
    A page that cannot advance is rejected rather than returning a looping cursor.
    """
    selected = []
    for entry in entries:
        cost = _wire_bytes(entry) + int(bool(selected))
        if cost > capacity:
            if not selected:
                raise DesignError('too_large', 'One project entry exceeds the page budget', 413)
            return selected, offset + len(selected)
        selected.append(entry)
        capacity -= cost
    return selected, None


def _project_page(project, rows, view, offset, limit):
    """
    Bound project and registry rows by the same response budget.

    In combined view offset belongs to the registry. A book continuation is
    explicitly read with view=book. Reserve the first registry row so its own
    cursor advances even when the component checks require a second book page.
    """
    result = {} if view == 'registry' else {'project': project}
    entries = [{'id': row['component_id'], 'revision': row['revision'], **json.loads(row['definition'])}
               for row in rows[:limit]]
    if entries or view == 'registry' or (offset and view == 'combined'):
        result['registry'] = {'items': [], 'nextOffset': None}
    components = project.pop('components') if project else []
    if project:
        project['components'] = []
    # Both cursors have at most six digits. Leave room for their JSON keys.
    capacity = PROJECT_RESPONSE_BYTES - _wire_bytes(result) - 64
    if project:
        start = offset if view == 'book' else 0
        reserved = _wire_bytes(entries[0]) if entries else 0
        page, cursor = _page_entries(components[start:], start, capacity - reserved)
        project['components'] = page
        if cursor is not None:
            project['nextOffset'] = cursor
        capacity -= _wire_bytes(page) - 2
    if entries:
        page, cursor = _page_entries(entries, offset, capacity)
        if cursor is None and len(rows) > limit:
            cursor = offset + len(page)
        result['registry'] = {'items': page, 'nextOffset': cursor}
    return result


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
    """Bind a live example only to its exact project, component and installed factory version."""
    presentation = {'description', 'variants', 'liveExample'}
    fields = {'id'} | DEFINITION_FIELDS | presentation
    item = object_fields(value, fields, {'id', 'title', 'purpose'})
    component_id = identifier(item['id'], 'componentId')
    definition = {key: val for key, val in item.items() if key not in {'id'} | presentation}
    component = {'id': component_id, **normalize_definition(definition),
                 'description': text(item.get('description', ''), 'description', 5000, empty=True),
                 'variants': _variants(item['variants']) if 'variants' in item else []}
    if 'liveExample' in item:
        example = LIVE_EXAMPLES.get((project_id, component_id))
        if not example or item['liveExample'] != example or not component['variants']:
            raise DesignError('invalid_fields', 'Unsupported live design book example')
        component['liveExample'] = example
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


def _review_key(book, component, checks):
    """
    Return the identity of one visual declaration and its current dependencies.

    Book v1 declares styles globally. Every component inherits those styles, while
    checks contribute only base identity and digest. A fresh test report can
    change admission without changing what the user saw.
    """
    bases = [(check['componentId'], check['digest']) for check in checks]
    identity = ['book', book['projectId'], component, book['styles'], bases]
    return hashlib.sha256(encode(identity).encode('utf-8')).hexdigest()


def _apply_review(book, component, choice, checks):
    """
    Annotate a stored component with visual choice and independent base admission.

    choice may be an older row with just a declaration hash. Preserve its variant
    as history, never as confirmation of styles or bases it did not cover.
    """
    key = _review_key(book, component, checks)
    component.update(reviewKey=key, baseChecks=checks, reviewRevision=None, approval=None)
    if choice and component['variants']:
        stored = choice['review_key']
        revision, _, fingerprint = stored.removeprefix('stale:').partition(':')
        selection = {'variant': choice['variant'], 'origin': choice['origin']}
        if fingerprint == key and not stored.startswith('stale:'):
            component.update(approval=selection, reviewRevision=revision)
        else:
            component['previousChoice'] = {**selection, 'revision': revision if fingerprint else None}
    status = 'pending' if component['variants'] else 'documented'
    component['reviewStatus'] = 'approved' if component['approval'] else status
    admitted = bool(checks) and all(check['issue'] is None for check in checks)
    component['readyForIntegration'] = bool(component['approval']) and admitted


def _invalidate_choices(connection, previous, replacement):
    """
    Preserve only unchanged declarations as current when replacing a project book.

    Compare the previous and replacement snapshots under the write connection.
    Mark superseded choices as historical even on a later content revert. Remove
    orphan rows to keep the retained history bounded by the book's component cap.
    """
    project_id = replacement['projectId']
    old = {item['id']: item for item in previous['components']}
    styles_changed = previous['styles'] != replacement['styles']
    changed = []
    for component in replacement['components']:
        before = old.pop(component['id'], None)
        if before != component or styles_changed:
            changed.append((project_id, component['id']))
    connection.executemany(
        "UPDATE project_book_choices SET review_key='stale:' || review_key "
        "WHERE project_id=? AND component_id=? AND review_key NOT LIKE 'stale:%'", changed,
    )
    connection.executemany(
        'DELETE FROM project_book_choices WHERE project_id=? AND component_id=?',
        ((project_id, component_id) for component_id in old),
    )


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

    def __init__(self, owner, catalog=None):
        """
        Register book storage on owner. Without a catalog all bases stay unverified.
        """
        self.owner = owner
        self.catalog = catalog
        self.catalog_lock = catalog.lock if catalog else owner.lock
        with owner.lock:
            owner.connection.executescript(SCHEMA)

    def read(self, project_id=None, *, limit=50, offset=0, view='combined', include_previews=True):
        """
        Return a project index or byte-bounded view of project_id with optional previews.

        limit bounds registry or index rows. offset addresses those rows except in
        book view where it continues project components. Unknown views raise DesignError.
        """
        if view not in ('combined', 'registry', 'book') or (project_id is None and view != 'combined'):
            raise DesignError('invalid_query', 'Select a project for book or registry view')
        if project_id is not None:
            identifier(project_id, 'projectId')
            with self.owner.lock, self.catalog_lock:
                connection = self.owner.connection
                project = None if view == 'registry' else self._read_project(connection, project_id)
                rows = [] if view == 'book' else connection.execute(
                    'SELECT component_id, revision, definition FROM project_components '
                    'WHERE project_id=? ORDER BY component_id LIMIT ? OFFSET ?',
                    (project_id, limit + 1, offset),
                ).fetchall()
            if project and not include_previews:
                for component in project['components']:
                    for variant in component['variants']:
                        variant.pop('preview')
            return _project_page(project, rows, view, offset, limit)

        with self.owner.lock:
            connection = self.owner.connection
            rows = connection.execute(
                # Keep the two stores independent even when an ID exists in both.
                "WITH records AS (SELECT project_id, count(*) AS entries FROM project_components GROUP BY project_id), "
                "projects AS (SELECT project_id FROM project_design_books UNION SELECT project_id FROM records) "
                "SELECT project_id, revision, coalesce(json_extract(book, '$.title'), project_id) AS title, "
                "coalesce(json_array_length(book, '$.components'), 0) AS components, coalesce(entries, 0) AS entries "
                "FROM projects LEFT JOIN project_design_books USING(project_id) LEFT JOIN records USING(project_id) "
                "ORDER BY project_id LIMIT ? OFFSET ?", (limit + 1, offset),
            ).fetchall()
        items = [{'projectId': row['project_id'], 'revision': row['revision'], 'title': row['title'],
                  'componentCount': row['components'], 'registryCount': row['entries']} for row in rows[:limit]]
        return {'items': items, 'nextOffset': offset + limit if len(rows) > limit else None}

    def search_items(self, project_id):
        """Return declaration metadata and exact review state without preview or choice payloads."""
        identifier(project_id, 'projectId')
        with self.owner.lock, self.catalog_lock:
            book = self._read_project(self.owner.connection, project_id)
        if book is None:
            return {'items': [], 'truncated': False}
        fields = DEFINITION_FIELDS | {'id', 'description', 'reviewStatus', 'reviewRevision',
                                      'baseChecks', 'readyForIntegration'}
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

    def _base_check(self, component_id, project_id):
        """
        Return version and admission for component_id in project_id under both locks.

        A missing declaration cannot satisfy either stage. The issue names the
        first unmet gate and remains independent of the visual choice.
        """
        base = self.catalog.by_id.get(component_id) if self.catalog else None
        if not base:
            return {'componentId': component_id, 'version': None, 'digest': None, 'issue': 'base:missing'}
        return {'componentId': component_id, 'version': base['version'], 'digest': qualification.component_digest(base),
                'issue': qualification.admission_issue(self.owner, base, project_id)}

    def _read_project(self, connection, project_id):
        """
        Return the book for project_id or None using the caller's locked connection.

        Check each unique base once per read so all variants see the same evidence.
        """
        row = connection.execute(
            'SELECT revision, book FROM project_design_books WHERE project_id=?', (project_id,),
        ).fetchone()
        if not row:
            return None
        book = {'revision': row['revision'], **json.loads(row['book'])}
        book['bookHash'] = hashlib.sha256(row['book'].encode('utf-8')).hexdigest()
        book['agentDelegation'] = self._is_delegated(connection, project_id)
        choices = {
            choice['component_id']: choice for choice in connection.execute(
                'SELECT * FROM project_book_choices WHERE project_id=?', (project_id,),
            )
        }
        bases = {}
        for component in book['components']:
            checks = []
            for base_id in component['baseComponentIds']:
                if base_id not in bases:
                    bases[base_id] = self._base_check(base_id, project_id)
                checks.append(bases[base_id])
            _apply_review(book, component, choices.get(component['id']), checks)
        return book

    def replace(self, book, expected_revision, expected_catalog_revision=None):
        """
        Publish a validated book guarded by expected_revision and optional catalog identity.

        Keep the catalog stable through commit. Raise DesignError on either conflict.
        Identical retries return the current receipt only under the requested dependency version.
        """
        normalized = normalize_book(book)
        encoded = encode(normalized)
        if len(encoded.encode('utf-8')) > PROJECT_BOOK_BYTES:
            raise DesignError('too_large', 'Design book exceeds the storage budget', 413)
        project_id = normalized['projectId']
        with self.owner.lock, self.catalog_lock, self.owner.transaction() as connection:
            if expected_catalog_revision is not None:
                if not self.catalog or self.catalog.revision != expected_catalog_revision:
                    raise DesignError('library_conflict', 'Catalog changed before project publication', 409)
            current = connection.execute(
                'SELECT revision, book FROM project_design_books WHERE project_id=?', (project_id,),
            ).fetchone()
            if current and current['book'] == encoded:
                return {'projectId': project_id, 'revision': current['revision']}
            if (current['revision'] if current else None) != expected_revision:
                raise DesignError('project_book_conflict', 'Project design book changed. Reopen the import.', 409)
            if current:
                _invalidate_choices(connection, json.loads(current['book']), normalized)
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
            if not connection.execute('SELECT 1 FROM project_design_books WHERE project_id=?', (project_id,)).fetchone():
                raise DesignError('project_book_not_found', 'Project design book not found', 404)
            if enabled:
                connection.execute('INSERT OR IGNORE INTO project_book_delegations VALUES (?)', (project_id,))
            else:
                connection.execute('DELETE FROM project_book_delegations WHERE project_id=?', (project_id,))
            return {'projectId': project_id, 'agentDelegation': enabled}

    def choose(self, project_id, component_id, variant_id, expected_revision, *, origin, expected_review_key=None):
        """
        Save variant_id for the project_id and component_id shown at expected_revision.

        Require expected_review_key for every new choice. A legacy caller may only
        replay an identical current choice without writing it. Reject stale data,
        missing variants and unauthorized agent origin with DesignError.
        """
        identifier(project_id, 'projectId')
        identifier(component_id, 'componentId')
        if variant_id not in ('a', 'b', 'c'):
            raise DesignError('invalid_fields', 'Choose variant a, b or c')
        if origin not in ('user', 'agent'):
            raise DesignError('invalid_fields', 'Unknown choice origin')
        with self.owner.transaction() as connection, self.catalog_lock:
            project = self._read_project(connection, project_id)
            if not project or project['revision'] != expected_revision:
                raise DesignError('project_book_conflict', 'Project design book changed. Reopen the review.', 409)
            if origin == 'agent' and not project['agentDelegation']:
                raise DesignError('project_book_delegation_required', 'User delegation is required', 403)
            component = next((item for item in project['components'] if item['id'] == component_id), None)
            if not component or not component['variants']:
                raise DesignError('project_book_review_not_found', 'No visual review for this component', 404)
            receipt = {'projectId': project_id, 'componentId': component_id, 'revision': expected_revision,
                       'approval': {'variant': variant_id, 'origin': origin}}
            if expected_review_key is None and component['reviewRevision'] == expected_revision:
                if component['approval'] == receipt['approval']:
                    return receipt
            if expected_review_key != component['reviewKey']:
                raise DesignError('project_book_conflict', 'Reopen the review and pass its current reviewKey.', 409)
            approval = component['approval'] or component.get('previousChoice')
            if approval and approval['origin'] == 'user' and origin == 'agent':
                raise DesignError('project_book_human_choice', 'The user already approved this component', 409)
            connection.execute(
                'INSERT INTO project_book_choices VALUES (?, ?, ?, ?, ?) '
                'ON CONFLICT(project_id, component_id) DO UPDATE SET '
                'review_key=excluded.review_key, variant=excluded.variant, origin=excluded.origin',
                (project_id, component_id, expected_revision + ':' + component['reviewKey'], variant_id, origin),
            )
        return receipt
