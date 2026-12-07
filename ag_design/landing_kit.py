"""Build a bounded, editable landing-page starter from the live AG catalog."""

import re

from .composition_model import normalize_document
from .composition_store import pin_components
from .design_policy import requirements
from .errors import DesignError
from .rule_sections import section_detail
from .validation import text

CHAPTERS = ('landing-page-workflow', 'layout-grid-selection', 'navigation',
            'form-row-layout', 'secure-web-actions', 'component-width-audit')
COMPONENTS = ('section-stack', 'button', 'segmented-choice', 'field', 'notice')
COPY = {
    'ru': {
        'title': 'Посадочная страница',
        'hero': 'Предложение',
        'heroCta': 'Перейти к заявке',
        'application': 'Заявка',
        'choice': 'Выберите вариант',
        'options': ('Первый вариант', 'Второй вариант'),
        'email': 'Электронная почта',
        'submit': 'Отправить заявку',
        'confirmation': 'Состояние после отправки',
        'confirmationText': 'Пример подтверждения. Письмо не отправляется.',
        'checks': (
            ('hero-to-form', 'Пройти с клавиатуры от предложения до формы, включая мобильную навигацию.'),
            ('visible-choice', 'Выбрать вариант и проверить, что он сохраняется при переходе к форме.'),
            ('invalid-email', 'Отправить неверный адрес, проверить сообщение об ошибке и фокус.'),
            ('confirmation', 'Исправить адрес, повторить отправку и проверить вариант и статус доставки в подтверждении.'),
            ('page-reflow', 'Проверить весь лендинг до подвала при 320 CSS px, при 200% текста и в обоих условиях одновременно.'),
        ),
        'boundary': 'Редактируемый каркас. Свяжите навигацию, выбор, форму и подтверждение при реализации сайта.',
    },
    'en': {
        'title': 'Landing page',
        'hero': 'Offer',
        'heroCta': 'Go to signup',
        'application': 'Signup',
        'choice': 'Choose an option',
        'options': ('First option', 'Second option'),
        'email': 'Email address',
        'submit': 'Submit signup',
        'confirmation': 'After submission',
        'confirmationText': 'Confirmation preview. No email is sent.',
        'checks': (
            ('hero-to-form', 'Use the keyboard from the offer to the form, including mobile navigation.'),
            ('visible-choice', 'Select an option and verify it carries into the form.'),
            ('invalid-email', 'Submit an invalid address and inspect the error and focus.'),
            ('confirmation', 'Correct the address, submit again and check the option and delivery status.'),
            ('page-reflow', 'Review the whole page to the footer at 320 CSS px, at 200% text and under both conditions.'),
        ),
        'boundary': 'Editable starter. Wire navigation, choice, form and confirmation when implementing the site.',
    },
}


def _node(node_id, title, parent=None, component=None, props=None, **layout):
    """Create one editable frame or catalog component with a fluid width."""
    node = {'id': node_id, 'title': title, 'parentId': parent,
            'kind': 'component' if component else 'frame',
            'layout': {'width': 'fill', 'height': 'hug', **layout}}
    if component:
        node.update(component=component, props=props)
    return node


def _document(copy, title, brief, first_option, second_option):
    """Use the editor's normal frame and factory contract for the signup scenario."""
    nodes = [
        _node('landing', title, padding=16, gap=28),
        _node('hero', copy['hero'], 'landing', gap=12),
        _node('offer', title, 'hero', 'section-stack', {'title': title, 'description': '', 'text': brief}),
        _node('hero-action', copy['heroCta'], 'hero', 'button', {'label': copy['heroCta']}, width='hug'),
        _node('signup', copy['application'], 'landing', gap=12),
        _node('offer-choice', copy['choice'], 'signup', 'segmented-choice',
              {'label': copy['choice'], 'firstLabel': first_option, 'secondLabel': second_option}),
        _node('email', copy['email'], 'signup', 'field',
              {'label': copy['email'], 'type': 'email', 'hint': '', 'placeholder': ''}),
        _node('submit', copy['submit'], 'signup', 'button', {'label': copy['submit']}, width='hug'),
        _node('confirmation', copy['confirmation'], 'landing', gap=8),
        _node('confirmation-message', copy['confirmation'], 'confirmation', 'notice',
              {'text': copy['confirmationText'], 'tone': 'neutral'}),
    ]
    scenarios = [('desktop', 1280, 900, 1), ('narrow', 320, 780, 1),
                 ('large-text', 1280, 900, 2), ('narrow-large-text', 320, 780, 2)]
    return {'version': 2, 'title': title, 'viewport': {'width': 1280, 'height': 900},
            'nodes': nodes, 'scenarios': [
                {'id': key, 'viewport': {'width': width, 'height': height, 'textScale': scale}}
                for key, width, height, scale in scenarios]}


def _component(catalog, key):
    """Return the exact component identity and the call to read its current contract."""
    item = catalog.get(key)
    return {'id': key, 'version': item['version'],
            'nextCall': {'tool': 'design_component', 'arguments': {'component_id': key}}}


def landing_kit(catalog, brief, *, locale='auto', title=None, first_option=None, second_option=None):
    """Return one draft and its rules without creating a document or executing a site."""
    brief = text(brief, 'brief', 512).strip()
    if locale == 'auto':
        locale = 'ru' if re.search(r'[А-Яа-яЁё]', brief) else 'en'
    if locale not in COPY:
        raise DesignError('invalid_fields', 'Use auto, ru or en for locale', 422)
    copy = COPY[locale]
    title = copy['title'] if title is None else text(title, 'title', 120).strip()
    if (first_option is None) != (second_option is None):
        raise DesignError('invalid_fields', 'Supply both option labels or omit both', 422)
    if first_option is None:
        first_option, second_option = copy['options']
    else:
        first_option = text(first_option, 'firstOption', 60).strip()
        second_option = text(second_option, 'secondOption', 60).strip()
        if first_option.casefold() == second_option.casefold():
            raise DesignError('invalid_fields', 'Option labels must be distinct', 422)
    policy = requirements()
    with catalog.lock:
        components = [_component(catalog, key) for key in COMPONENTS]
        chapters = []
        for key in CHAPTERS:
            section = section_detail(catalog, key, locale=locale, audience='user')
            chapters.append({'id': key, 'title': section['title'], 'ruleIds': section['ruleIds'],
                             'nextCall': {'tool': 'design_rule_section',
                                          'arguments': {'section_id': key, 'locale': locale, 'audience': 'user'}}})
        revision = catalog.revision
        draft = _document(copy, title, brief, first_option, second_option)
        document = pin_components(catalog, normalize_document(draft, set(catalog.by_id)))
    return {'schemaVersion': 'ag-design/landing-kit-v1', 'locale': locale, 'catalogRevision': revision,
            'policyVersion': policy['policyVersion'], 'policyHash': policy['policyHash'],
            'document': document, 'components': components, 'chapters': chapters,
            'checks': [{'id': key, 'description': description} for key, description in copy['checks']],
            'nextCall': {'tool': 'prepare_composition', 'documentFrom': 'document', 'requiredArgument': 'author_id'},
            'boundary': copy['boundary']}
