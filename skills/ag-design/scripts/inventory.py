"""Report project UI export candidates, stale source pins and local AG packages without running code."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re

SKIP = {'.git', 'node_modules', 'dist', 'build', 'coverage', 'vendor', 'tests', 'test', 'playtests', 'benchmarks'}
EXPORT = re.compile(r'^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const)\s+'
                    r'((?:mount|render|create)[A-Z]\w*|[A-Z]\w+)\b', re.MULTILINE)
IMPORT = re.compile(r"""(?:\bfrom\s*|\bimport\s*)['"]([^'"\s]{1,256})['"]""")


def inspect_project(root):
    """Bound discovery to this checkout and report incomplete coverage explicitly."""
    if not root.is_dir():
        raise ValueError('Expected an existing project directory')
    base = root / 'design'
    report = {'candidates': [], 'stale': [], 'missingPins': [], 'bundles': [], 'externalImports': [],
              'skipped': 0, 'truncated': False, 'book': False}
    known = {}
    if not base.is_symlink() and (base / 'book.json').is_file():
        report['book'] = True
        components = base / 'components'
        if components.is_symlink():
            raise ValueError('Unsafe design directory')
        for folder in components.iterdir():
            if folder.is_symlink() or not folder.is_dir():
                continue
            path = folder / 'component.json'
            if path.is_symlink() or not path.is_file() or path.stat().st_size > 256000:
                raise ValueError('Check component metadata')
            item = json.loads(path.read_bytes())
            if not item.get('codeFacts'):
                report['missingPins'].append(folder.name)
            for fact in item.get('codeFacts', []):
                key = (fact['path'], fact['symbol'])
                known.setdefault(key, []).append((folder.name, fact.get('revision')))
    count = 0
    budget = 32 * 1024 * 1024
    external = set()
    for folder, dirs, names in os.walk(root, followlinks=False):
        dirs[:] = sorted(d for d in dirs if not d.startswith('.') and d not in SKIP)
        for name in sorted(names):
            count += 1
            if count > 6000 or budget <= 0:
                report['truncated'] = True
                break
            path = Path(folder) / name
            bundle = name.endswith('.aglib.json')
            if not bundle and path.suffix not in {'.js', '.jsx', '.mjs', '.ts', '.tsx', '.vue', '.svelte'}:
                continue
            if path.is_symlink() or not path.is_file() or path.stat().st_size > min(4_194_304, budget):
                report['skipped'] += 1
                continue
            rel = path.relative_to(root).as_posix()
            raw = path.read_bytes()
            budget -= len(raw)
            digest = hashlib.sha256(raw).hexdigest()
            if bundle:
                report['bundles'].append({'path': rel, 'sha256': digest})
                continue
            code = raw.decode('utf-8', errors='replace')
            for ref in IMPORT.findall(code):
                if ref.startswith('../') or (not ref.startswith(('.', '/')) and ':' not in ref):
                    external.add(ref.split('?')[0].split('#')[0])
            for match in EXPORT.finditer(code):
                symbol = match.group(1)
                if (rel, symbol) not in known:
                    if len(report['candidates']) == 128:
                        report['truncated'] = True
                        break
                    report['candidates'].append({'path': rel, 'symbol': symbol, 'sha256': digest})
            for key in [key for key in known if key[0] == rel]:
                for component, pin in known.pop(key):
                    if key[1] not in code or (pin and len(pin) == 64 and pin != digest):
                        report['stale'].append(component)
                    elif not pin or len(pin) != 64:
                        report['missingPins'].append(component)
        if report['truncated']:
            break
    report['unverified'] = sorted({component for refs in known.values() for component, _ in refs})
    report['externalImports'] = sorted(external)
    for key, value in report.items():
        if isinstance(value, list) and len(value) > 128:
            report[key] = value[:128]
            report['truncated'] = True
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    print(json.dumps(inspect_project(parser.parse_args().root.resolve(strict=True)), ensure_ascii=False))
