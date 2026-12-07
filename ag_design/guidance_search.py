"""Offline discovery over authored grid guidance and existing semantic color profiles."""

import re
import unicodedata

from .catalog_tags import normalize_tags
from .purpose_search import STOP, interpret, words
from .validation import text


GRID_CUES = {
    'columns': 'responsive layout columns breakpoint dashboard form adaptive колонки дашборд форма брейкпоинт адаптив',
    'modular': 'dashboard card module bento дашборд карточки модульная',
    'baseline': 'vertical rhythm type text typography baseline вертикальный ритм межстрочный текст базовые линии',
    'spacing': 'spacing controls 8px spacing tokens density отступы шаг контролы плотность',
    'golden-canon': 'hero landing slide creative composition первый экран слайд композиция',
    'thirds': 'photo image focal point photo crop фото кадр точка фокуса',
    'manuscript': 'longform reading article line length полоса статья длина строки чтение',
    'icon-keylines': 'glyph app icon favicon keyline иконка глиф пиктограмма',
}
GRID_CHAPTER_CUES = {
    'layout-grid-selection': 'page layout levels choose primary secondary grid уровни выбрать страницу',
    'nested-layout-grids': 'subgrid nested scopes inheritance axes parent child локальные вложенные сетки наследование осей',
    'layout-grid-inspection': 'numeric inspection mcp guides residual check проверка координаты направляющие',
    'grid-icon-generation': 'generate svg icon draft глиф иконка svg генерация черновик',
}
COLOR_CHAPTER_CUES = {
    'color': 'contrast readability focus wcag apca accessible color blindness semantic roles success warning error status '
             'контраст читаемость фокус семантика статус предупреждение успех ошибка',
    'color-palettes': 'palette harmony analogous complementary triadic tetradic monochromatic neutral oklch hsl tonal '
                      'split complementary square color-vision categorical sequential diverging chart палитра гармония аналоговая комплементарная триада тетрада '
                      'монохромная тональная цветовой круг базовый цвет дальтонизм категориальная последовательная расходящаяся график',
    'mesh-gradients': 'mesh gradient colored blobs background меш градиент цветные пятна фон',
    'apple-shapes-color': 'system colors icons materials apple системный иконки материалы apple',
}
VOCABULARY = {
    'grid': 'grids сетка сетки сетку сетке сеток',
    'column': 'columns колонка колонки колонок колонками столбцы',
    'dashboard': 'dashboards дашборд дашборда дашборде сводка сводки',
    'vertical': 'вертикальный вертикальная вертикального',
    'rhythm': 'ритм ритма ритмом',
    'card': 'cards карточка карточки карточек карточками',
    'responsive': 'adaptive адаптив адаптивная адаптивной адаптивные',
    'nested': 'nesting вложенные вложенных вложенная вложенной локальные',
    'inheritance': 'inherited наследование наследованием наследует',
    'axis': 'axes ось оси осей осям',
    'coordinates': 'coordinate координаты координат координатам',
    'status': 'statuses статус статусы статусов состояния состояний state states',
    'contrast': 'контраст контрастность контраста контрастные',
    'palette': 'palettes палитра палитры палитру палитрой',
    'color': 'colors colour colours цвет цвета цветов цветовая цветовой цветовых цветовую',
    'analogous': 'analogical аналоговая аналоговую аналоговой аналогичные',
    'complementary': 'complement комплементарная комплементарную комплементарные дополнительная',
    'triadic': 'triad триада триады триадная',
    'monochromatic': 'monochrome монохромная монохромную монохромный',
    'dark': 'темная тёмная темной тёмной темную тёмную темный тёмный',
    'light': 'светлая светлой светлую светлый',
    'vision': 'cvd дальтонизм дальтонизма цветослепота',
    'base': 'base базовый базового базовая',
    'chart': 'charts график графика графиков графики',
    'theme': 'themes тема темы тему темах',
    'profile': 'profiles профиль профили профиля профилем',
    'green': 'зелёная зеленая зелёную зеленую зелёный зеленый зеленого зелёного',
    'purple': 'фиолетовая фиолетовую фиолетовый',
    'cyan': 'голубая голубую голубой бирюзовая бирюзовую бирюзовый teal',
    'blue': 'синяя синюю синий',
    'icon': 'icons glyph glyphs иконка иконки иконок иконку глиф глифы пиктограмма',
    'text': 'текста текстом',
}
ALIASES = {alias: name for name, forms in VOCABULARY.items() for alias in forms.split()}
GENERIC = STOP | {'grid', 'color', 'схема', 'схемы', 'схему', 'scheme', 'schemes', 'правило', 'правила', 'rules', 'по', 'пожалуйста'}


def _tokens(value):
    """Normalize explicit bilingual vocabulary and skip common filler words."""
    value = re.sub(r'цветов(?:ая|ой|ую) слепот(?:а|ы|ой|у)|color[ -]blindness|color[ -]vision',
                   'vision', value, flags=re.IGNORECASE)
    return [term for word in words(value) if (term := ALIASES.get(word, word)) not in GENERIC]


def _fold(value):
    """Preserve exact names and catalog identifiers before token ranking."""
    return unicodedata.normalize('NFKC', value).strip().casefold()


def _tag_slugs(tags):
    """Index punctuation-friendly legacy display labels through valid explicit search tags."""
    slugs = []
    for tag in tags:
        slug = re.sub(r'[\W_]+', '-', _fold(tag)).strip('-')
        if slug and len(slug) <= 64:
            slugs.extend(normalize_tags([slug]))
    return list(dict.fromkeys(slugs))


def _rank(records, query, tags=()):
    """Rank exact identities, then covered intent and specificity, preserving authored order on ties."""
    text(query, 'query', 256, empty=True)
    required = normalize_tags(list(tags))
    literal = _fold(query)
    terms = list(dict.fromkeys(_tokens(query)))
    policy = interpret(query)
    coverage = {'normalizedTerms': terms, 'requiredTags': required,
                'limitations': ['Поиск по опубликованным справочным материалам и профилям.']}
    if policy['ambiguousNegation']:
        coverage['limitations'].append('Переформулируйте запрос как описание желаемого результата.')
        coverage['ambiguousNegation'] = True
        return [], coverage
    hits = []
    for index, (item, identities, cues) in enumerate(records):
        filterable = item['filterableTags']
        if any(tag not in filterable for tag in required):
            continue
        exact = bool(literal) and any(literal == _fold(name) for name in identities)
        descriptive = set(_tokens(' '.join([*identities, *filterable, cues])))
        matched = [term for term in terms if term in descriptive]
        if terms and not (exact or matched):
            continue
        title_tokens = set(_tokens(' '.join(identities)))
        primary = sum(term in title_tokens for term in matched)
        reason = ['Точное совпадение по идентификатору или названию.'] if exact else []
        if matched:
            reason.append('Совпавшие термины · ' + ', '.join(matched))
        if required:
            reason.append('Теги · ' + ', '.join(required))
        hits.append(((-int(exact), -len(matched), -primary, index), {
            **item, 'matchedTerms': matched, 'unmatchedTerms': [term for term in terms if term not in matched],
            'reasons': reason,
        }))
    hits.sort(key=lambda hit: hit[0])
    return [item for _, item in hits], coverage


def _grid_record(grid):
    """Project the exact published grid and its companion rule chapters."""
    grid_id = grid['id']
    slugs = _tag_slugs(grid['tags'])
    refs = {key: grid[key] for key in ('sectionIds', 'wikiSectionId', 'defaultTarget', 'avoid')}
    item = {'id': grid_id, 'kind': 'grid', 'title': grid['nameRu'], 'summary': grid['useWhen'],
            'tags': slugs, 'filterableTags': slugs, 'refs': refs}
    names = (grid_id, grid['wikiSectionId'], grid['name'], grid['nameRu'])
    return item, names, GRID_CUES.get(grid_id, '')


def _profile_record(profile):
    """Expose the installed profile and its existing role values without applying it."""
    profile_id = profile['id']
    name = profile['name']
    projects = profile.get('projects', [])
    slugs = _tag_slugs([profile_id, *projects, *_tokens(name), 'light', 'dark'])
    roles = ('accent', 'surface', 'text', 'success', 'danger')
    modes = {}
    for mode in ('light', 'dark'):
        values = profile.get(mode, {})
        modes[mode] = {role: values[role] for role in roles if role in values}
    refs = {'profileId': profile_id, 'sectionIds': ['color'], 'projects': projects, 'roles': modes}
    item = {'id': profile_id, 'kind': 'color-profile', 'title': name,
            'summary': ', '.join(projects), 'tags': slugs, 'filterableTags': slugs, 'refs': refs}
    return item, (profile_id, name, *projects), 'light dark theme profile'


def _chapter_record(section, cues, kind):
    """Index only current authored chapter metadata in both supported languages."""
    english = section.get('localizations', {}).get('en', {})
    names = (section['id'], section['title'], english.get('title', ''))
    tags = _tag_slugs(section['tags'])
    item = {'id': section['id'], 'kind': kind, 'title': section['title'], 'summary': section['summary'],
            'tags': tags, 'filterableTags': tags, 'refs': {'sectionIds': [section['id']]}}
    return item, names, cues


def grid_profiles(grids, query):
    """Rank grid definitions for the longstanding grid API and retain their full published shape."""
    hits, coverage = _rank((_grid_record(grid) for grid in grids), query)
    by_id = {grid['id']: grid for grid in grids}
    return [{**by_id[item['id']], 'matchedTerms': item['matchedTerms'], 'unmatchedTerms': item['unmatchedTerms']}
            for item in hits], coverage


def color_profiles(profiles, query):
    """Filter existing role profiles while preserving the full light and dark definitions."""
    hits, _ = _rank((_profile_record(profile) for profile in profiles), query)
    by_id = {profile['id']: profile for profile in profiles}
    return [by_id[item['id']] for item in hits]


def find_guidance(sections, *, kind, query, tags=(), grids=(), profiles=()):
    """Search only the selected domain and link each result to a real chapter or profile."""
    if kind == 'grids':
        records = [_grid_record(grid) for grid in grids]
        cues, chapter_kind = GRID_CHAPTER_CUES, 'grid-rule'
    else:
        records = [_profile_record(profile) for profile in profiles]
        cues, chapter_kind = COLOR_CHAPTER_CUES, 'color-rule'
    for section in sections:
        if section['id'] in cues:
            records.append(_chapter_record(section, cues[section['id']], chapter_kind))
    return _rank(records, query, tags)
