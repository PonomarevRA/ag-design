"""Small, locale-aware discovery results with an exact follow-up call for each candidate."""

import re

from .book_localization import project_section


def discovery_locale(query, locale):
    """Select Russian for a query containing Russian letters unless the caller selects a language."""
    if locale != 'auto':
        return locale
    return 'ru' if re.search(r'[а-яё]', query, re.IGNORECASE) else 'en'


def compact_candidates(domain, result, allowed, locale):
    """Keep ranked candidates, index status and only the fields needed to choose an exact read."""
    candidates = []
    for hit in result['candidates']:
        key = hit['id']
        candidate = {'id': key, 'title': hit['title'], 'summary': hit['summary']}
        if domain == 'sections':
            chapter = project_section(allowed[key], locale=locale, include_body=False)
            candidate.update(title=chapter['title'], summary=chapter['summary'], locale=chapter['locale'],
                             fallbackUsed=chapter['fallbackUsed'])
            candidate['nextCall'] = {
                'tool': 'design_rule_section',
                'arguments': {'section_id': key, 'locale': locale, 'audience': 'user'},
            }
        else:
            candidate['version'] = hit['version']
            candidate['nextCall'] = {'tool': 'design_component', 'arguments': {'component_id': key}}

        for field, maximum in (('title', 120), ('summary', 180)):
            value = candidate[field]
            if len(value) > maximum:
                candidate[field] = value[:maximum - 1].rstrip() + '…'
        candidates.append(candidate)

    status = result['status']
    compact = {'candidates': candidates, 'status': {key: status[key] for key in ('index', 'semantic') if key in status}}
    if 'abstention' in result:
        compact['abstention'] = result['abstention']
    return compact
