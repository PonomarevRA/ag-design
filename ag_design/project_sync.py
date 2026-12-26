"""Prepare repository design metadata and sync only explicitly scoped local projects."""

import argparse
import base64
import hashlib
import json
from pathlib import Path

from .element_bundles import MAX_BUNDLE_BYTES, bundle_hash
from .errors import DesignError
from .project_books import (MAX_COMPONENTS, PROJECT_BOOK_BYTES, PROJECT_BOOK_IMAGE_BYTES,
                            PROJECT_BOOK_IMPORT, PROJECT_BOOKS, normalize_book)
from .validation import encode, identifier

LIBRARIES = '/api/v1/libraries'
LIBRARY_IMPORT = '/api/v1/agent/libraries'


def read_file(root, relative, limit):
    """Read bounded ordinary files only. Reject symlinks in every project-owned segment."""
    path = root
    for part in Path(relative).parts:
        if part in {'.', '..'} or Path(part).anchor:
            raise ValueError('Expected a project-relative path')
        path = path / part
        if path.is_symlink():
            raise ValueError('Symlink in design input')
    if not path.is_file() or path.stat().st_size > limit:
        raise ValueError(f'Missing or oversized input: {relative}')
    with path.open('rb') as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Input size changed')
    return data


def prepare_book(root):
    """Assemble the same definitions, static previews and styles as the folder picker."""
    folder = root / 'design'
    remaining = PROJECT_BOOK_BYTES

    def load(relative, *, binary=False):
        """Share a total input budget even for incomplete or invalid folders."""
        nonlocal remaining
        data = read_file(root, Path('design') / relative, min(remaining, PROJECT_BOOK_IMAGE_BYTES) if binary else remaining)
        remaining -= len(data)
        if binary:
            return base64.b64encode(data).decode('ascii')
        return data.decode('utf-8')

    book = json.loads(load('book.json'))
    book['styles'] = json.loads(load('styles/styles.json'))
    book['components'] = []
    components = folder / 'components'
    if components.is_symlink():
        raise ValueError('Unsafe components directory')
    for entry in components.iterdir():
        if entry.is_symlink():
            raise ValueError('Unsafe component directory')
        if not entry.is_dir():
            continue
        if len(book['components']) >= MAX_COMPONENTS:
            raise ValueError('Too many components')
        key = identifier(entry.name)
        base = Path('components') / key
        component = json.loads(load(base / 'component.json'))
        if component['id'] != key:
            raise ValueError('Component ID differs from folder')
        if (entry / 'README.md').exists():
            component['description'] = load(base / 'README.md')
        for variant in component.get('variants', []):
            if variant['id'] not in ('a', 'b', 'c'):
                raise ValueError('Unknown visual variant')
            variant['preview'] = load(base / 'variants' / (variant['id'] + '.webp'), binary=True)
        book['components'].append(component)
    normalized = normalize_book(book)
    # Omit empty variants on the wire. The importer validates supplied variants as a complete A/B/C set.
    for component in normalized['components']:
        if not component['variants']:
            del component['variants']
        for fact in component.get('codeFacts', []):
            data = read_file(root, fact['path'], 4_194_304)
            if fact['symbol'].encode() not in data:
                raise ValueError(f"Missing declared symbol in {fact['path']}")
            revision = fact.get('revision', '')
            if len(revision) == 64 and hashlib.sha256(data).hexdigest() != revision:
                raise ValueError(f"Review changed source before updating {fact['path']}")
    return normalized


def checked(result):
    """Stop on service errors without retrying an ambiguous mutation."""
    if 'error' in result:
        raise ValueError(result['error']['code'])
    return result


class SyncInterrupted(ValueError):
    """Describe an interrupted apply using only operation types, library IDs and confirmed steps."""

    def __init__(self, steps, stage):
        """
        Capture confirmed steps and the stage requiring reconciliation on resume.
        Never include file paths, input payloads or transport errors in the journal.
        """
        self.progress = {'confirmed': list(steps), 'verifyOnResume': stage}
        super().__init__('Sync interrupted. Read current state and resume explicitly. ' + encode(self.progress))


def _read_book(client, project_id):
    """
    Read compact book pages through client without loading the registry.

    Return None if project_id has no book. Reject mixed revisions and stalled
    cursors with ValueError before a partial snapshot can be treated as complete.
    """
    params = {'projectId': project_id, 'view': 'book', 'includePreviews': 'false'}
    project = checked(client.read(PROJECT_BOOKS, params))['project']
    while project and project.get('nextOffset') is not None:
        offset = project['nextOffset']
        if offset != len(project['components']) or not 0 < offset < MAX_COMPONENTS:
            raise ValueError('Invalid book continuation')
        page = checked(client.read(PROJECT_BOOKS, {**params, 'offset': offset}))['project']
        if not page or page['revision'] != project['revision'] or not page['components']:
            raise ValueError('Book revision changed during read')
        project['components'].extend(page['components'])
        project['nextOffset'] = page.get('nextOffset')
    return project


def library_plan(root, client, book, trusted):
    """
    Compare book dependencies under root with current client state and trusted pins.

    Return missing bundles, catalog revision and verified existing namespaces.
    Refuse mismatched or disabled libraries with ValueError rather than switching them.
    """
    dependencies = {}
    for component in book['components']:
        for base in component['baseComponentIds']:
            namespace, separator, local = base.partition('--')
            if separator:
                dependencies.setdefault(namespace, set()).add(local)
    if not dependencies:
        return [], checked(client.read('/api/v1/status'))['catalogRevision'], []
    catalog = checked(client.read(LIBRARIES))
    installed = {item['id']: item for item in catalog['items']}
    planned = []
    for namespace, names in sorted(dependencies.items()):
        relative = Path('design/libraries') / (namespace + '.aglib.json')
        current = installed.get(namespace)
        if current and not current['enabled']:
            raise ValueError(f'Library disabled by owner: {namespace}')
        if current:
            for local in names:
                checked(client.read('/api/v1/components/' + identifier(namespace + '--' + local)))
            if not (root / relative).exists():
                continue
        raw = read_file(root, relative, MAX_BUNDLE_BYTES)
        bundle = json.loads(raw)
        if bundle['id'] != namespace or names - {item['id'] for item in bundle['components']}:
            raise ValueError(f'Library does not provide declared components: {namespace}')
        if current:
            if current['bundleHash'] != bundle_hash(bundle):
                raise ValueError(f'Active library differs: {namespace}. Review the version explicitly.')
            continue
        digest = hashlib.sha256(raw).hexdigest()
        planned.append((bundle, digest, digest in trusted))
    verified = [key for key in sorted(dependencies) if key in installed]
    return planned, catalog['catalogRevision'], verified


def _import_missing(client, planned, revision, steps):
    """
    Import planned libraries using the preceding catalog revision for each write.

    Append confirmed steps after verifying the active bundle. A missing response
    leaves this library unconfirmed and raises SyncInterrupted without retrying.
    """
    for bundle, _, _ in planned:
        step = {'kind': 'library', 'id': bundle['id']}
        try:
            catalog = checked(client.write(LIBRARY_IMPORT, {'bundle': bundle, 'expectedRevision': revision}))
            revision = catalog['catalogRevision']
            active = next((item for item in catalog['items'] if item['id'] == bundle['id']), None)
            if not active or not active['enabled'] or active['bundleHash'] != bundle_hash(bundle):
                raise ValueError('Library readback differs from the trusted bundle')
        except (OSError, ValueError, KeyError, TypeError) as error:
            raise SyncInterrupted(steps, step) from error
        steps.append({**step, 'state': 'imported'})
    return revision


def _publish_book(client, payload, expected_hash, steps, already_present):
    """
    Publish payload once or verify a previous application through client.

    Confirm both expected_hash and the returned revision before reporting success.
    Append only verified steps. A lost reply or conflict raises SyncInterrupted.
    """
    step = {'kind': 'book'}
    try:
        revision = payload['expectedRevision']
        if not already_present:
            revision = checked(client.write(PROJECT_BOOK_IMPORT, payload))['revision']
        actual = _read_book(client, payload['book']['projectId'])
        if not actual or actual['revision'] != revision or actual['bookHash'] != expected_hash:
            raise ValueError('Book readback differs')
        if checked(client.read('/api/v1/status'))['catalogRevision'] != payload['expectedCatalogRevision']:
            raise ValueError('Dependency revision changed during readback')
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise SyncInterrupted(steps, step) from error
    steps.append({**step, 'state': 'verified' if already_present else 'published'})
    return actual


def synchronize(root, client, *, project_id, revision=None, apply=False, trusted=(), resume=False):
    """
    Plan a repository root for project_id and apply only under explicit revision and trusted pins.

    With resume, compare the complete canonical book before accepting a lost response
    from client. A differing revision still fails. Return verified steps or raise
    SyncInterrupted with the last confirmed operations. No rollback of user libraries.
    """
    book = prepare_book(root)
    if book['projectId'] != identifier(project_id):
        raise ValueError('Unexpected project ID')
    previous = _read_book(client, project_id)
    before = previous['revision'] if previous else None
    components = {item['id'] for item in book['components']}
    if previous:
        removed = {item['id'] for item in previous['components']} - components
        old_styles = {item['id'] for item in previous['styles']}
        if removed or old_styles - {item['id'] for item in book['styles']}:
            raise ValueError('Automatic sync cannot remove components or styles. Review the folder diff.')
    planned, catalog_revision, verified = library_plan(root, client, book, trusted)
    steps = [{'kind': 'library', 'id': key, 'state': 'verified'} for key in verified]
    report = {'projectId': project_id, 'revision': before, 'components': sorted(components),
              'librariesToImport': [{'id': b['id'], 'sha256': digest} for b, digest, _ in planned],
              'applied': False, 'steps': steps}
    if not apply:
        return report
    expected_hash = hashlib.sha256(encode(normalize_book(book)).encode('utf-8')).hexdigest()
    already_present = resume and previous is not None and previous.get('bookHash') == expected_hash
    if before != revision and not already_present:
        raise ValueError('Read the current book and pass its exact revision')
    if previous:
        incoming_variants = {c['id'] for c in book['components'] if c.get('variants')}
        for entry in previous['components']:
            if entry['variants'] and entry['id'] not in incoming_variants:
                raise ValueError('Refusing to remove visual review options automatically')
    payload = {'book': book, 'expectedRevision': before, 'expectedCatalogRevision': catalog_revision}
    if len(encode(payload).encode('utf-8')) > PROJECT_BOOK_BYTES:
        raise ValueError('Book exceeds the import budget')
    if not all(pinned for _, _, pinned in planned):
        raise ValueError('New external bundles require independently verified SHA-256 pins')
    payload['expectedCatalogRevision'] = _import_missing(client, planned, catalog_revision, steps)
    actual = _publish_book(client, payload, expected_hash, steps, already_present)
    report.update(applied=True, revision=actual['revision'],
                  review={c['id']: c['reviewStatus'] for c in actual['components']})
    return report


def main():
    """Run from the trusted AG Design installation, never importing code from the inspected project."""
    from .mcp_server import DesignClient
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    parser.add_argument('--project-id', required=True)
    parser.add_argument('--revision')
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--resume', action='store_true',
                        help='With --apply, verify existing steps and resume an interrupted sync.')
    parser.add_argument('--trust-sha256', action='append', default=[])
    args = parser.parse_args()
    if args.resume and not args.apply:
        parser.error('--resume requires --apply')
    client = DesignClient()
    try:
        report = synchronize(args.root.resolve(strict=True), client, project_id=args.project_id,
                             revision=args.revision, apply=args.apply, trusted=args.trust_sha256, resume=args.resume)
        print(encode(report))
    except (DesignError, OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        parser.exit(1, f'Sync stopped: {error}\n')
    finally:
        client.client.close()


if __name__ == '__main__':
    main()
