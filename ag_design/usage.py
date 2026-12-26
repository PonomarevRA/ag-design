"""Qualified usage writes and a bounded read-only summary of declared integration locations."""

from copy import deepcopy
import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from .catalog import Catalog, MAX_COLLECTION_ITEMS
from .config import resource_root
from .errors import DesignError
from .library import atomic_json, library_owner, library_path, read_json
from .qualification import admission_issue
from .validation import page


def _component_identity(component):
    """Group explicit library metadata across versions; never infer ownership from an ID string."""
    if component.get('libraryId') and component.get('localId'):
        return (component['libraryId'], component['localId'])
    return ('ag-core', component['id'])


def usage_summary(catalog, *, component_id=None, limit=100, offset=0):
    """Count registered consumer/component/location tuples, not runtime calls or version records.

    The dataset always covers all active component definitions before filtering and paging,
    including unused components. It lets clients normalize against one stable population.
    Only counts leave this boundary: consumer names, locations and notes remain private to
    the existing explicit usage reader. Duplicate locations across versions count once.
    """
    if type(limit) is not int or not 1 <= limit <= 100:
        raise DesignError('invalid_query', 'Invalid limit')
    if type(offset) is not int or not 0 <= offset <= 100000:
        raise DesignError('invalid_query', 'Invalid offset')
    with catalog.lock:
        if component_id is not None:
            catalog.get(component_id)
        components = sorted(catalog.sections['components'], key=lambda item: item['id'])
        identities, locations = {}, {}
        for component in components:
            identity = _component_identity(component)
            identities[component['id']] = identity
            locations.setdefault(identity, set())
        for item in catalog.sections['usage']:
            # Catalog validation guarantees each usage references an actual definition.
            # Explicit metadata aliases share one identity, while similarly named IDs do not.
            identity = identities[item['componentId']]
            locations[identity].add((item['consumerId'], item['location']))
        items, counts = [], []
        for component in components:
            count = len(locations[identities[component['id']]])
            counts.append(count)
            if component_id is None or component['id'] == component_id:
                items.append({'componentId': component['id'], 'count': count})
        result = page(items, limit, offset, catalog.revision)
        result.update({
            'dataset': {'componentCount': len(components), 'counts': counts,
                        'min': min(counts, default=0), 'max': max(counts, default=0)},
            'basis': 'unique-consumer-component-location',
            'trust': 'registered-facts-not-runtime',
        })
        return result


def register_usage(library, catalog, store, value):
    """Persist qualified usage or return its exact retry; changed fields never overwrite evidence.

    Hold library and qualification locks through admission and persistence, so competing
    writes cannot duplicate an identity or admit usage across a newly recorded failure.
    At capacity an exact retry still succeeds, while new IDs fail before any file change.
    """
    item = deepcopy(value)
    with library.writer(), store.lock:
        catalog._validate_item('usage', item)
        component = catalog.get(item['componentId'])
        if item['version'] != component['version'] or admission_issue(store, component, item['consumerId']):
            raise DesignError('consumer_check_required', 'Record current passing product verification before registering usage', 409)
        path = library.directory / 'usage.json'
        data = read_json(path)
        for existing in data['items']:
            if existing['id'] != item['id']:
                continue
            # Dict equality ignores JSON key order but preserves all observed field values.
            if existing == item:
                return deepcopy(existing)
            raise DesignError('library_conflict', 'Usage id already has different fields; read the existing usage or choose a new id', 409)
        if len(data['items']) >= MAX_COLLECTION_ITEMS:
            raise DesignError('library_full', 'Usage collection is full', 413)
        data['items'].append(item)
        catalog._validate_section('usage', data['items'])
        atomic_json(path, data)
        catalog.reload()
        return item


def recover_usage_overflow(directory, *, expected_sha256, expected_last_id):
    """Undo one confirmed legacy overflow in a stopped, external library.

    Require the operator's file hash and last appended ID. Preserve all original bytes,
    including the unacknowledged row, in a new sibling archive and return its path.
    Refuse other corruption, missing seeds or an existing archive without replacing usage.
    """
    root = library_path(directory)
    with library_owner(root):
        return _restore_confirmed_usage(root, expected_sha256, expected_last_id)


def _restore_confirmed_usage(root, expected_sha256, expected_last_id):
    """Validate, archive and atomically replace only the confirmed overflow under exclusive ownership."""
    path = root / 'usage.json'
    data = read_json(path)
    fingerprint = hashlib.sha256(path.read_bytes()).hexdigest()
    if fingerprint != expected_sha256:
        raise DesignError('library_conflict', 'Usage changed since inspection', 409)
    items = data.get('items') if isinstance(data, dict) else None
    if not isinstance(items, list) or len(items) != MAX_COLLECTION_ITEMS + 1:
        raise DesignError('invalid_library', 'Expected one excess usage entry', 503)
    last = items.pop()
    if not isinstance(last, dict) or last.get('id') != expected_last_id:
        raise DesignError('library_conflict', 'Unexpected final usage entry', 409)
    archive = root / f'usage-overflow-{fingerprint}.json'
    with TemporaryDirectory(dir=root) as staging:
        candidate = Path(staging) / 'usage.json'
        atomic_json(candidate, data)
        snapshot = Catalog.validated_snapshot(root, staged_usage=candidate)
        snapshot._validate_section('usage', [last])
        retained = {item['id'] for item in items}
        if last['id'] in retained or last['componentId'] not in snapshot.by_id:
            raise DesignError('invalid_library', 'Invalid final usage entry', 503)
        seeds = read_json(resource_root() / 'catalog' / 'usage.json')
        if any(seed['id'] not in retained for seed in seeds['items']):
            raise DesignError('invalid_library', 'Missing usage seeds would overflow on startup', 503)
        # A hard link keeps the exact original even if publication fails. Never clobber a backup.
        os.link(path, archive, follow_symlinks=False)
        if archive.is_symlink() or hashlib.sha256(archive.read_bytes()).hexdigest() != fingerprint:
            raise DesignError('library_conflict', 'Usage changed during recovery', 409)
        os.replace(candidate, path)
    return archive
