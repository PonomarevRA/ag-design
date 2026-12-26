"""Separate shipped module identity from distribution integrity and operator claims."""

from functools import lru_cache
import hashlib
import json

from .config import resource_root


@lru_cache(maxsize=1)
def _release():
    """Read only the bundled release manifest, never a library-provided module or path."""
    root = resource_root()
    manifest = root / 'web/vendor/ag-design/manifest.json'
    if not manifest.is_file():
        return {}, {}
    data = json.loads(manifest.read_bytes())
    profiles = json.loads((root / 'catalog/profiles.json').read_bytes())
    return data, {p['id']: p for p in profiles['items']}


def binding(component):
    """Pin compiler output, shipped color definitions and the package independently."""
    archive = component.get('artifactHash')
    result = {'artifactHash': archive, 'implementationHash': None, 'profileHash': None}
    if component.get('libraryId') or component.get('package') != '@ag-design/components':
        return result
    data, profiles = _release()
    colors = [profiles.get(key) for key in component.get('colorProfiles', [])]
    result['profileHash'] = hashlib.sha256(json.dumps(colors, sort_keys=True).encode()).hexdigest()
    if archive and archive == data.get('packageSha256'):
        result['implementationHash'] = data.get('implementationHashes', {}).get(component.get('exportName'))
    return result


def changed_reason(component, claim):
    """Explain a non-current report without deriving readiness from an older receipt."""
    if claim.get('version') != component['version']:
        return 'version-mismatch'
    before = claim.get('binding') or {}
    now = binding(component)
    for field, reason in [('artifactHash', 'artifact-changed'), ('implementationHash', 'implementation-changed'),
                          ('profileHash', 'profile-changed')]:
        if field in before and before[field] != now[field]:
            return reason
    return 'definition-changed'
