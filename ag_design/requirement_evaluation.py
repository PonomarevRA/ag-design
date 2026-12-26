"""Validate detailed design observations and preserve actionable failures without trusting declared measurements blindly."""

from copy import deepcopy

from .design_policy import requirements
from .errors import DesignError
from .layout_width_review import width_requirements
from .validation import finite_number, object_fields, text

STATUSES = ('pass', 'fail', 'unknown', 'not-applicable')


def _observation(value, rule):
    """Validate one caller claim; quantitative passes require a measurement in the rule's declared unit."""
    object_fields(value, {'ruleId', 'status', 'evidence', 'reason', 'measurement', 'exclusionCode'},
                  {'ruleId', 'status', 'evidence'})
    status = value['status']
    if status not in STATUSES:
        raise DesignError('invalid_requirements', 'Unknown requirement status', 422)
    text(value['evidence'], 'evidence', 4096, empty=status in ('unknown', 'not-applicable'))
    if 'reason' in value:
        text(value['reason'], 'reason', 2048, empty=status != 'not-applicable')
    if status == 'not-applicable' and not value.get('reason', '').strip():
        raise DesignError('invalid_requirements', 'A requirement exclusion needs a reason', 422)
    if 'exclusionCode' in value:
        text(value['exclusionCode'], 'exclusionCode', 80)
        if status != 'not-applicable':
            raise DesignError('invalid_requirements', 'Only exclusions carry an exclusionCode', 422)
    row = deepcopy(value)
    if status == 'not-applicable':
        exclusion = rule['exclusion']
        if not exclusion:
            row.update(status='unknown', exclusionRejected='required-evidence')
        elif value.get('exclusionCode') != exclusion['code'] or not value['evidence'].strip():
            row.update(status='unknown', exclusionRejected='missing-or-unmatched-grounds')
    measurement = value.get('measurement')
    metric = rule.get('metric')
    if measurement is not None:
        object_fields(measurement, {'value', 'unit'}, {'value', 'unit'})
        finite_number(measurement['value'], 'measurement.value')
        if not metric or measurement['unit'] != metric['unit']:
            raise DesignError('invalid_requirements', 'Measurement does not match the rule unit', 422)
        if status == 'not-applicable':
            raise DesignError('invalid_requirements', 'Excluded rules cannot supply measurements', 422)
        # A caller cannot claim pass when the actual submitted value exceeds the fixed policy.
        if measurement['value'] > metric['maximum']:
            row['status'] = 'fail'
    elif metric and status == 'pass':
        row['status'] = 'unknown'
        row['reason'] = 'Required quantitative measurement is missing'
    return row


def _index_observations(observations, rules):
    """Validate all caller rows before replacing any computed width statuses."""
    if not isinstance(observations, list) or len(observations) > len(rules):
        raise DesignError('invalid_requirements', 'Supply at most one observation per applicable rule', 422)
    supplied = {}
    for value in observations:
        if not isinstance(value, dict):
            raise DesignError('invalid_requirements', 'Requirement observations must be objects', 422)
        key = value.get('ruleId')
        if not isinstance(key, str) or key not in rules or key in supplied:
            raise DesignError('invalid_requirements', 'Unknown or repeated requirement', 422)
        supplied[key] = _observation(value, rules[key])
    return supplied


def _apply_width_review(supplied, rules, review):
    """Derive width results from submitted geometry without erasing an explicit failure."""
    for observation in width_requirements([], review):
        key = observation['ruleId']
        if supplied.get(key, {}).get('status') == 'fail':
            continue
        supplied[key] = _observation(observation, rules[key])
        supplied[key]['source'] = 'layoutWidthReview'


def evaluate_requirements(observations, component=None, *, width_review=None):
    """Evaluate the selected profile, counting only pass and fail as checked evidence.

    A validated width review owns the two geometry rules during admission and interface
    evaluation. Raw calls without that review only evaluate individual policy claims.
    """
    policy = requirements(component)
    rules = {rule['id']: rule for rule in policy['rules']}
    supplied = _index_observations(observations, rules)
    if width_review is not None:
        _apply_width_review(supplied, rules, width_review)
    rows, findings, failed, advisory, unknown = [], [], [], [], []
    measured = 0
    counts = dict.fromkeys(STATUSES, 0)
    for key, rule in rules.items():
        observation = supplied.get(key, {'ruleId': key, 'status': 'unknown', 'evidence': ''})
        source = 'caller' if key in supplied else 'missing'
        row = {**rule, 'source': source, **observation}
        rows.append(row)
        status = row['status']
        counts[status] += 1
        if status in ('pass', 'fail') and row.get('measurement') is not None:
            measured += 1
        if status == 'fail':
            findings.append({'ruleId': key, 'checkId': rule['checkId'], 'evidence': row['evidence'],
                             'fix': rule['fix'], 'sources': rule['sources'], 'mandatory': rule['mandatory']})
            if rule['mandatory']:
                failed.append(key)
            else:
                advisory.append(key)
        if status == 'unknown':
            unknown.append(key)
    checked = counts['pass'] + counts['fail']
    summary = {'total': len(rows), 'received': len(observations), 'checked': checked, 'measured': measured,
               'excluded': counts['not-applicable'], 'unknown': counts['unknown']}
    gate = 'fail' if failed else 'unknown' if unknown or not checked else 'pass'
    return {'policyVersion': policy['policyVersion'], 'policyHash': policy['policyHash'],
            'gate': gate, 'coverage': round(100 * checked / len(rows), 2) if rows else 0,
            'counts': counts, 'evidenceSummary': summary,
            'mandatoryFailures': failed, 'advisoryFailures': advisory,
            'unknownRules': unknown, 'observations': rows, 'findings': findings,
            'trust': policy['trust'], 'independentlyVerified': False, 'certification': False}


def merge_parent_observations(observations, report):
    """Lower parent scores and distinguish failures caused solely by recommendations.

    Apply mandatory failures and missing evidence before recommendations so rule
    order cannot hide an unknown or turn an existing critical failure into advice.
    """
    merged = {row['checkId']: deepcopy(row) for row in observations}
    recommendations = {}
    for rule in report['observations']:
        status, key = rule['status'], rule['checkId']
        if status not in ('fail', 'unknown'):
            continue
        if status == 'fail' and not rule['mandatory']:
            recommendations.setdefault(key, []).append(rule['id'])
            continue
        parent = merged.setdefault(key, {'checkId': key, 'status': 'unknown', 'evidence': ''})
        if parent['status'] == 'fail':
            continue
        if status == 'fail':
            parent.update(status='fail', severity=2, evidence='Requirement failed: ' + rule['id'])
        else:
            parent.update(status='unknown', severity=0)
    advisory_only = set()
    for key, recommendations_failed in recommendations.items():
        parent = merged.get(key)
        if parent and parent['status'] == 'pass':
            parent.update(status='fail', severity=2, evidence='Recommendations: ' + ', '.join(recommendations_failed))
            advisory_only.add(key)
    return list(merged.values()), advisory_only
