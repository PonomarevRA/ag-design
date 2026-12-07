"""Small bilingual index of MCP operations and their design-policy follow-through."""

from .purpose_search import interpret, words


COLOR_TOOLS = {
    'design_profiles': ('Read host color roles and light/dark profiles.', ('profile', 'semantic role', 'профил', 'цветовые роли', 'тёмная тема', 'темная тема', 'dark theme')),
    'design_palette': ('Generate harmony candidates from a base color.', ('palette', 'harmon', 'палитр', 'гармони', 'базов', 'аналогов', 'комплементар', 'analogous', 'complementary', 'triad', 'oklch')),
    'design_contrast': ('Check one opaque text/background pair, including WCAG AA.', ('contrast', 'контраст', 'читаемост', 'wcag', 'apca')),
    'design_color_scheme': ('Check 1–32 named pairs and their separate WCAG AA gates.', ('pairs', 'batch', 'multiple', 'states', 'нескольк', 'пары', 'пар', 'состояни', 'набор', 'статус', 'status', 'warning', 'предупрежден')),
    'design_rule_section': ('Read the current design-book chapter by ID.', ('gradient', 'mesh', 'blobs', 'пятна', 'градиент', 'правил', 'rules', 'дальтониз', 'цветовой слепоты', 'color blindness', 'cvd')),
}
COLOR_PROFILE = frozenset({
    *COLOR_TOOLS, 'design_find_tools', 'design_status', 'design_brief', 'design_evaluate_interface',
})
MESH_TERMS = ('mesh', 'gradient blobs', 'цветные пятна', 'градиент')


def find_color_tools(topic, query, limit):
    """Return a bounded shortlist of exact tool names and any matched chapter ID."""
    if topic.strip().lower().removeprefix('/') != 'colors':
        return {'topics': ['/colors'], 'error': {'code': 'unknown_tool_topic'}}
    if interpret(query)['ambiguousNegation']:
        return {'topic': '/colors', 'items': [], 'nextStep': 'Specify the intended action in positive terms.'}
    query_text = ' '.join(words(query))
    query_words = query_text.split()
    ranked = []
    for name, (purpose, terms) in COLOR_TOOLS.items():
        score = sum(_matches(term, query_text, query_words) for term in terms)
        if not query_text or score or query.strip().casefold() == name:
            priority = 100 if query.strip().casefold() == name else score
            ranked.append((-priority, name, purpose))
    if query_text:
        ranked.sort()
    mesh = any(_matches(term, query_text, query_words) for term in MESH_TERMS)
    if mesh:
        ranked.sort(key=lambda row: row[0] != -100 and row[1] != 'design_rule_section')
    elif any(_matches(term, query_text, query_words) for term in ('multiple', 'batch', 'нескольк', 'набор', 'pairs', 'пары', 'пар')):
        ranked.sort(key=lambda row: row[0] != -100 and row[1] != 'design_color_scheme')
    items = [{'name': name, 'purpose': purpose} for _, name, purpose in ranked[:limit]]
    response = {'topic': '/colors', 'items': items, 'chapterIds': ['mesh-gradients'] if mesh else ['color', 'color-palettes']}
    response['review'] = 'Preserve host roles. WCAG AA is a separate gate. For changed UI use design_brief and design_evaluate_interface.'
    if not items:
        response['nextStep'] = 'Open /colors without a query or use the full MCP profile for other tasks.'
    return response


def _matches(term, query_text, query_words):
    """Match whole phrases and word starts without accidentally finding terms inside unrelated words."""
    if ' ' in term:
        return f' {term} ' in f' {query_text} '
    if term in ('пар', 'pairs', 'apca', 'wcag'):
        return term in query_words
    return any(word.startswith(term) for word in query_words)
