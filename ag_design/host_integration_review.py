"""Compare bounded caller measurements from a host before and after integration."""

import re

from .errors import DesignError
from .validation import finite_number, identifier, object_fields, text

ADDRESS = ('scenarioId', 'elementId', 'checkId')
RECT_FIELDS = ('x', 'y', 'width', 'height')
TYPOGRAPHY_FIELDS = ('fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing')
CHECKS = ('geometry', 'typography', 'layers', 'focus')
GEOMETRY_TOLERANCE = 1
MAX_CASES = 128
REVISION_SHA = re.compile(r'^(?:[a-f0-9]{40}|[a-f0-9]{64})$')


def host_review_contract():
    """Describe the optional comparison without changing the scored rubric."""
    return {
        'tool': 'design_evaluate_interface',
        'argument': 'host_integration_review',
        'fields': ['baselineRevision', 'revision', 'inventory', 'before', 'after'],
        'captureFields': ['revision', 'viewports', 'observations'],
        'address': list(ADDRESS),
        'checkIds': list(CHECKS),
        'coverage': 'Declare all four check IDs in every scenario. Missing checks remain unknown.',
        'maximumCases': MAX_CASES,
        'geometryToleranceCssPx': GEOMETRY_TOLERANCE,
        'geometryFields': list(RECT_FIELDS),
        'typographyFields': list(TYPOGRAPHY_FIELDS),
        'layerFields': ['x', 'y', 'stack'],
        'focusBeforeFields': ['activeElementId'],
        'focusAfterFields': ['enteredLayer', 'returnedElementId'],
        'completion': 'Resolve hostIntegrationReview.unchecked and failed cases before completion.',
        'trust': 'Caller measurements at matched viewport sizes. Compare the same theme, zoom and browser state.',
    }


def _css_coordinate(value, field):
    """Accept bounded signed CSS coordinates, including elements outside the viewport."""
    if type(value) not in (int, float):
        raise DesignError('invalid_host_review', f'Invalid CSS coordinate {field}')
    finite_number(abs(value), field)


def _revision(value, field):
    """Allow catalog-style synthetic IDs and full commit or content hashes."""
    if isinstance(value, str) and REVISION_SHA.fullmatch(value):
        return value
    return identifier(value, field)


def _address(row):
    """Resolve one declared target and check in a specific viewport scenario."""
    key = tuple(identifier(row[field], field) for field in ADDRESS)
    if key[-1] not in CHECKS:
        raise DesignError('invalid_host_review', 'Unknown host integration check')
    return key


def _rows(rows):
    """Limit capture size consistently for inventories and both phases."""
    if not isinstance(rows, list) or len(rows) > MAX_CASES:
        raise DesignError('invalid_host_review', f'Expected at most {MAX_CASES} host review cases')
    return rows


def _validate_measurement(check, value, *, baseline):
    """Validate one redacted browser measurement without accepting a caller verdict."""
    if value is None:
        return
    if check == 'geometry':
        object_fields(value, RECT_FIELDS, RECT_FIELDS)
        for field in ('x', 'y'):
            _css_coordinate(value[field], field)
        for field in ('width', 'height'):
            finite_number(value[field], field)
    elif check == 'typography':
        object_fields(value, TYPOGRAPHY_FIELDS, TYPOGRAPHY_FIELDS)
        for field in TYPOGRAPHY_FIELDS:
            text(value[field], field, 256)
    elif check == 'layers':
        fields = ('x', 'y', 'stack')
        object_fields(value, fields, fields)
        finite_number(value['x'], 'x')
        finite_number(value['y'], 'y')
        stack = value['stack']
        if not isinstance(stack, list) or not 1 <= len(stack) <= 32:
            raise DesignError('invalid_host_review', 'Expected a nonempty hit stack of at most 32 layers')
        for layer in stack:
            identifier(layer, 'layerId')
        if len(stack) != len(set(stack)):
            raise DesignError('invalid_host_review', 'Duplicate layer in a host hit stack')
    elif baseline:
        object_fields(value, ('activeElementId',), ('activeElementId',))
        if value['activeElementId'] is not None:
            identifier(value['activeElementId'], 'activeElementId')
    else:
        fields = ('enteredLayer', 'returnedElementId')
        object_fields(value, fields, fields)
        if type(value['enteredLayer']) is not bool:
            raise DesignError('invalid_host_review', 'Focus evidence requires a boolean enteredLayer')
        if value['returnedElementId'] is not None:
            identifier(value['returnedElementId'], 'returnedElementId')


def _capture(snapshot, inventory, scenario_ids, *, baseline):
    """Validate phase revision, viewport identities and unique caller measurements."""
    fields = ('revision', 'viewports', 'observations')
    object_fields(snapshot, fields, fields)
    revision = _revision(snapshot['revision'], 'revision')
    viewports = object_fields(snapshot['viewports'], scenario_ids)
    for viewport in viewports.values():
        object_fields(viewport, ('width', 'height'), ('width', 'height'))
        for dimension in ('width', 'height'):
            if type(viewport[dimension]) is not int or not 1 <= viewport[dimension] <= 32768:
                raise DesignError('invalid_host_review', f'Invalid viewport {dimension} in CSS pixels')
    measurements = {}
    for row in _rows(snapshot['observations']):
        object_fields(row, (*ADDRESS, 'value'), (*ADDRESS, 'value'))
        key = _address(row)
        if key not in inventory or key in measurements:
            raise DesignError('invalid_host_review', 'Duplicate or undeclared host observation')
        _validate_measurement(key[-1], row['value'], baseline=baseline)
        measurements[key] = row['value']
    return revision, viewports, measurements


def _compare(key, before, after, viewport):
    """Compare like-for-like facts and expose changed properties without raw evidence."""
    _, element_id, check = key
    if check == 'geometry':
        if not before['width'] or not before['height']:
            return {'status': 'unknown', 'reason': 'baseline-not-visible'}
        residuals = {field: abs(after[field] - before[field]) for field in RECT_FIELDS}
        changed = [field for field in RECT_FIELDS if residuals[field] > GEOMETRY_TOLERANCE]
        # A previously visible element collapsing is a regression even within tolerance.
        status = 'fail' if changed or not after['width'] or not after['height'] else 'pass'
        return {'status': status, 'changedFields': changed, 'residualCssPx': residuals}
    if check == 'typography':
        changed = [field for field in TYPOGRAPHY_FIELDS if before[field] != after[field]]
        return {'status': 'fail' if changed else 'pass', 'changedFields': changed}
    if check == 'layers':
        point = (before['x'], before['y'])
        if point != (after['x'], after['y']) or point[0] >= viewport['width'] or point[1] >= viewport['height']:
            return {'status': 'unknown', 'reason': 'hit-point-mismatch'}
        changed = before['stack'] != after['stack']
        return {'status': 'fail' if changed else 'pass', 'changedFields': ['stack'] if changed else []}
    if before['activeElementId'] != element_id:
        return {'status': 'unknown', 'reason': 'baseline-focus-scenario-unverified'}
    if not after['enteredLayer'] or after['returnedElementId'] != element_id:
        return {'status': 'fail', 'reason': 'focus-flow-changed'}
    return {'status': 'pass'}


def evaluate_host_integration(value, *, revision=None):
    """Compare before/after host evidence, leaving missing or incomparable cases unresolved."""
    fields = ('baselineRevision', 'revision', 'inventory', 'before', 'after')
    object_fields(value, fields, fields)
    baseline_revision = _revision(value['baselineRevision'], 'baselineRevision')
    candidate_revision = _revision(value['revision'], 'revision')
    if baseline_revision == candidate_revision:
        raise DesignError('invalid_host_review', 'Baseline and candidate need distinct revision IDs')
    inventory, scenario_checks = {}, {}
    for row in _rows(value['inventory']):
        object_fields(row, ADDRESS, ADDRESS)
        key = _address(row)
        if key in inventory:
            raise DesignError('invalid_host_review', 'Duplicate host review case')
        inventory[key] = row
        scenario_checks.setdefault(key[0], set()).add(key[-1])
    before_revision, before_viewports, before = _capture(value['before'], inventory, scenario_checks, baseline=True)
    after_revision, after_viewports, after = _capture(value['after'], inventory, scenario_checks, baseline=False)
    stale = (before_revision != baseline_revision or after_revision != candidate_revision
             or revision is not None and revision != candidate_revision)
    cases, unchecked = [], []
    failed = passed = 0
    for key, address in inventory.items():
        scenario_id = key[0]
        viewport = before_viewports.get(scenario_id)
        if stale:
            result = {'status': 'unknown', 'reason': 'revision-mismatch'}
        elif not viewport or viewport != after_viewports.get(scenario_id):
            result = {'status': 'unknown', 'reason': 'viewport-mismatch'}
        elif before.get(key) is None or after.get(key) is None:
            result = {'status': 'unknown', 'reason': 'missing-measurement'}
        else:
            result = _compare(key, before[key], after[key], viewport)
        case = {**address, **result}
        cases.append(case)
        if result['status'] == 'unknown':
            unchecked.append(case)
        elif result['status'] == 'fail':
            failed += 1
        else:
            passed += 1
    if not scenario_checks:
        unchecked.append({'status': 'unknown', 'reason': 'missing-inventory'})
    for scenario_id, declared in scenario_checks.items():
        for check in CHECKS:
            if check in declared:
                continue
            case = {'scenarioId': scenario_id, 'checkId': check, 'status': 'unknown', 'reason': 'missing-check'}
            cases.append(case)
            unchecked.append(case)
    gate = 'fail' if failed else 'unknown' if unchecked or not passed else 'pass'
    return {'baselineRevision': baseline_revision, 'revision': candidate_revision, 'gate': gate,
            'cases': cases, 'unchecked': unchecked, 'failed': failed, 'passed': passed,
            'trust': 'caller-reported browser measurements'}
