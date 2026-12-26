"""Build and check the shipped rule book from this edition's local catalog."""

import argparse
import json
from pathlib import Path
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from ag_design.book_localization import project_section, source_hash
from ag_design.interface_evaluation import rubric

GROUPS = {
    'start': ('Задача и замысел', 'Task and intent'),
    'interface': ('Взаимодействие и визуальный язык', 'Interaction and visual language'),
    'inclusion': ('Доступность и языки', 'Accessibility and languages'),
    'system': ('Архитектура и дизайн-система', 'Architecture and design systems'),
    'assistants': ('Ассистенты и действия приложения', 'Assistants and application actions'),
    'delivery': ('Проверка и поставка', 'Validation and delivery'),
    'communication': ('Данные, презентации и документы', 'Data, presentations and documents'),
}


def validate_book(sections, rules):
    """Reject dangling IDs and stale human or agent prose before writing any output."""
    for rows in (sections, rules):
        if len({row['id'] for row in rows}) != len(rows):
            raise ValueError('Duplicate book ID')
    known = {rule['id'] for rule in rules}
    for section in sections:
        key = section['id']
        missing = set(section['ruleIds']) - known
        if missing:
            raise ValueError(f'{key} references unknown rules {sorted(missing)}')
        digest = source_hash(section)
        for edition in (section['localizations']['en'], section['agentInstructions']):
            if edition['sourceHash'] != digest:
                raise ValueError(f'Stale translation or instructions in {key}')
        if section['lesson']['group'] not in GROUPS:
            raise ValueError(f'No table of contents category for {key}')


def chapter(section, english):
    """Render authored instructions, citations and practice together, preserving internal links."""
    lesson = section['lesson']
    rules = ', '.join(f"`{rule}`" for rule in section['ruleIds'])
    sources = ', '.join(f"[{row['title']}]({row['url']})" for row in section['sources'])
    paragraphs = [f'<a id="{section["id"]}"></a>', '## ' + section['title'], section['body']]
    if rules:
        paragraphs.append('Rules: ' + rules + '.')
    if sources:
        paragraphs.append('Sources: ' + sources + '.')
    paragraphs.append('### In practice' if english else '### На практике')
    for field, ru, en in [('takeaway', 'Главная мысль', 'Takeaway'), ('scenario', '', ''),
                          ('before', 'До изменения', 'Before'), ('after', 'После изменения', 'After')]:
        label = en if english else ru
        paragraphs.append((f'**{label}.** ' if label else '') + lesson[field])
    paragraphs.extend([' → '.join(lesson['figure']['labels']),
                       '**Try it yourself**' if english else '**Попробуйте сами**',
                       '\n'.join('- ' + step for step in lesson['practice'])])
    return '\n\n'.join(paragraphs)


def render_book(sections, locale):
    """Generate navigation and prose from the same ordered set in each language."""
    english = locale == 'en'
    if english:
        blocks = ['# AG application design book',
                  'Start with the task, then check the interaction, implementation and evidence. '
                  'Each chapter includes a practice exercise.', f'{len(sections)} chapters. RU/EN.']
    else:
        blocks = ['# Книга проектирования приложений AG',
                  'Начните с задачи человека. Проверьте взаимодействие, реализацию и результат. '
                  'В конце каждой главы есть практическое задание.', f'Количество глав — {len(sections)}. RU/EN.']
    chapters = []
    for index, (group, labels) in enumerate(GROUPS.items(), 1):
        lines = []
        for raw in sections:
            if raw['lesson']['group'] != group:
                continue
            row = project_section(raw, audience='user', locale=locale)
            lines.append(f"- [{row['title']}](#{row['id']}) — `{row['id']}`")
            chapters.append(chapter(row, english))
        blocks.extend([f'### {index}. {labels[english]}', '\n'.join(lines)])
    return ('\n\n'.join(blocks + chapters) + '\n').encode('utf-8')


def outputs(root):
    """Share the HTTP projection for agents. Never regenerate translation approvals."""
    catalog = root / 'catalog'
    files = {target: (catalog / source).read_bytes() for source, target in [
        ('rules.json', 'guidelines.json'), ('sections.json', 'sections.json'),
        ('design-requirements.json', 'design-requirements.json')]}
    sections = json.loads(files['sections.json'])['items']
    validate_book(sections, json.loads(files['guidelines.json'])['items'])
    agent = {
        'schemaVersion': 'ag-design/agent-book-v1', 'language': 'en', 'userLocales': ['ru', 'en'],
        'instructions': 'Search by section, then read the English agent brief. Request audience=user with locale=ru or en for full details. Recheck source hashes and current requirements.',
        'sections': [project_section(row, audience='agent', locale='en') for row in sections],
    }
    files['agent-book.en.json'] = (json.dumps(agent, ensure_ascii=False, indent=2) + '\n').encode()
    files['interface-rubric.json'] = (json.dumps(rubric(), ensure_ascii=False, indent=2) + '\n').encode()
    files['design-book.md'] = render_book(sections, 'ru')
    files['design-book.en.md'] = render_book(sections, 'en')
    return files


def check_archive(path, expected, version):
    """Inspect the exact tarball without extracting paths or trusting npm's file list."""
    with tarfile.open(path, 'r:gz') as tar:
        remaining = {'package/' + name: data for name, data in expected.items()}
        remaining['package/package.json'] = None
        checked_names = set(remaining)
        for entry in tar:
            if entry.name not in checked_names:
                continue
            if entry.name not in remaining:
                raise ValueError(f'Duplicate file {entry.name}')
            content = remaining.pop(entry.name)
            if not entry.isfile():
                raise ValueError(f'Expected regular file {entry.name}')
            if entry.size > (len(content) if content is not None else 1024 * 1024):
                raise ValueError(f'Unexpected size in archive {entry.name}')
            data = tar.extractfile(entry).read()
            if content is None:
                manifest = json.loads(data)
                if manifest['version'] != version or manifest['name'] != '@ag-design/rules':
                    raise ValueError('Unexpected rules archive version or name')
            elif data != content:
                raise ValueError(f'Stale file in archive {entry.name}')
        if remaining:
            raise ValueError(f'Missing files {sorted(remaining)}')


def main():
    """Refresh only with --write. The normal build fails on divergent checked-in editions."""
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--write', action='store_true')
    mode.add_argument('--archive', type=Path)
    args = parser.parse_args()
    folder = ROOT / 'packages/rules'
    files = outputs(ROOT)
    for name, data in files.items():
        dest = folder / name
        if args.write:
            dest.write_bytes(data)
        elif dest.read_bytes() != data:
            raise ValueError(f'Out of date {name}. Run python3 tools/rules_book.py --write')
    if args.archive:
        version = json.loads((folder / 'package.json').read_bytes())['version']
        check_archive(args.archive, files, version)


if __name__ == '__main__':
    main()
