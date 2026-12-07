"""Canonical catalog tags shared by declaration, journal and discovery."""

import re
import unicodedata

from .errors import DesignError
from .validation import string_list, text


MAX_TAG_LENGTH = 64
MAX_TAGS = 16

TAG_ALIASES = {
    'overflow': 'overflow-menu', 'more-menu': 'overflow-menu', 'меню-действий': 'overflow-menu',
    'restore-focus': 'focus-return', 'возврат-фокуса': 'focus-return',
    'filters': 'filter', 'фильтр': 'filter', 'фильтры': 'filter',
    'empty': 'empty-state', 'пустое-состояние': 'empty-state',
    'панель-действий': 'toolbar', 'тулбар': 'toolbar',
    'icon-button': 'icon-only', 'кнопка-иконка': 'icon-only',
    'список': 'list',
}


def normalize_tag(value):
    """Convert text to a bounded Unicode slug and resolve common catalog aliases."""
    raw = text(value, 'tag', MAX_TAG_LENGTH)
    slug = re.sub(r'[\s_-]+', '-', unicodedata.normalize('NFKC', raw).strip().casefold())
    if len(slug) > MAX_TAG_LENGTH or not all(part.isalnum() for part in slug.split('-')):
        raise DesignError('invalid_fields', 'Tags must contain words separated by spaces or hyphens')
    return TAG_ALIASES.get(slug, slug)


def normalize_tags(values):
    """Normalize at most sixteen tags, keeping the first occurrence of each slug."""
    ordered = (normalize_tag(value) for value in string_list(values, 'tags', MAX_TAGS))
    return list(dict.fromkeys(ordered))
