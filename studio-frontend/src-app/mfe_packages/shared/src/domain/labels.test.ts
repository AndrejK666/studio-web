import { describe, expect, it } from 'vitest';
import {
  appliesTo,
  chooseOption,
  labelChanges,
  labelChips,
  labelOperations,
  labelTone,
  labelWhere,
  labelsAfter,
  labelsOf,
  optionStates,
  parseLabelId,
  typeChain,
  vocabularyIndex,
  withLabelWhere,
  type LabelEntry,
} from './labels';
import { draftDefinition, draftProblems, labelDraft } from './labelDraft';
import { modelOf } from './runtime';

const entry = (over: Partial<LabelEntry> & Pick<LabelEntry, 'id' | 'name'>): LabelEntry => {
  const [namespace, key] = over.id.split('/');
  return {
    namespace,
    key,
    source: namespace,
    level: namespace === 'org' ? 'organization' : 'project',
    project_id: null,
    state: 'active',
    kind: 'flag',
    applies_to: ['*'],
    assign: 'members',
    ...over,
  };
};

const AUDIT = entry({ id: 'org/audit', name: 'Audit', color: 'warning' });
const PII_ORG = entry({ id: 'org/pii', name: 'Personal data', color: 'danger' });
const PII_PROJECT = entry({ id: 'project/pii', name: 'PII' });
const CLIENT = entry({
  id: 'org/client',
  name: 'Client',
  kind: 'enum',
  exclusive: true,
  values: [
    { value: 'acme', name: 'Acme' },
    { value: 'globex', name: 'Globex', color: 'info' },
  ],
});
const TOPIC = entry({
  id: 'project/topic',
  name: 'Topic',
  kind: 'enum',
  values: [
    { value: 'auth', name: 'Auth' },
    { value: 'billing', name: 'Billing' },
  ],
  applies_to: ['risk'],
});
const VOCABULARY = vocabularyIndex([AUDIT, PII_ORG, CLIENT, PII_PROJECT, TOPIC]);

describe('label ids', () => {
  it('reads a flag and an enum value', () => {
    expect(parseLabelId('org/audit')).toEqual({ namespace: 'org', key: 'audit', value: null, keyId: 'org/audit' });
    expect(parseLabelId('org/client=acme')).toEqual({ namespace: 'org', key: 'client', value: 'acme', keyId: 'org/client' });
    expect(parseLabelId('audit')).toBeNull();
  });

  it('reads an object’s labels from its payload', () => {
    expect(labelsOf({ _labels: ['org/audit', 3, 'org/pii'] })).toEqual(['org/audit', 'org/pii']);
    expect(labelsOf({})).toEqual([]);
  });
});

describe('chips', () => {
  it('shows the short name and a value’s name, in the vocabulary’s order, hiding what the place does not see', () => {
    const chips = labelChips(VOCABULARY, ['org/client=globex', 'org/gone', 'org/audit', 'org/client=nobody']);
    expect(chips.map((c) => [c.id, c.text, c.color, c.source])).toEqual([
      ['org/audit', 'Audit', 'warning', null],
      ['org/client=globex', 'Client: Globex', 'info', null],
    ]);
  });

  it('names the source only when two labels on the screen share a key', () => {
    expect(labelChips(VOCABULARY, ['org/pii', 'project/pii']).map((c) => c.source)).toEqual(['org', 'project']);
    // Alone on its row, but its neighbour's row carries the other one.
    expect(labelChips(VOCABULARY, ['org/pii'], ['org/pii', 'project/pii'])[0].source).toBe('org');
    expect(labelChips(VOCABULARY, ['org/pii'])[0].source).toBeNull();
    // Two values of one key are one vocabulary's: no source.
    expect(labelChips(VOCABULARY, ['project/topic=auth', 'project/topic=billing']).map((c) => c.source)).toEqual([null, null]);
  });

  it('draws a colour token as a Badge tone, never a colour value', () => {
    expect(labelTone('danger')).toBe('danger');
    expect(labelTone('destructive')).toBe('danger');
    expect(labelTone('#ff0000')).toBe('outline');
    expect(labelTone(null)).toBe('outline');
  });
});

describe('what applies where', () => {
  const model = modelOf({
    ontology: {
      entities: [
        { id: 'managed-object' },
        { id: 'risk', extends: 'managed-object' },
        { id: 'security-risk', extends: 'risk' },
        { id: 'document', extends: 'managed-object' },
      ],
    },
    can_edit_model: false,
  });

  it('includes subtypes, and offers everything when the type is unknown', () => {
    expect(appliesTo(TOPIC, typeChain(model, 'security-risk'))).toBe(true);
    expect(appliesTo(TOPIC, typeChain(model, 'document'))).toBe(false);
    expect(appliesTo(TOPIC, typeChain(model, 'nowhere'))).toBe(true);
    expect(appliesTo(AUDIT, typeChain(model, 'document'))).toBe(true);
  });
});

describe('choosing labels', () => {
  const objects = [{ labels: ['org/audit', 'org/client=acme'] }, { labels: ['org/client=globex'] }];

  it('tells on, off and mixed across the objects', () => {
    const states = optionStates([AUDIT, CLIENT], objects);
    expect(Object.fromEntries(states)).toEqual({
      'org/audit': 'mixed',
      'org/client=acme': 'mixed',
      'org/client=globex': 'mixed',
    });
  });

  it('keeps one value of an exclusive key: choosing one clears the others', () => {
    const before = optionStates([CLIENT], objects);
    const after = chooseOption(before, CLIENT, 'org/client=acme');
    expect(after.get('org/client=acme')).toBe('on');
    expect(after.get('org/client=globex')).toBe('off');
    expect(labelChanges(before, after)).toEqual({ add: ['org/client=acme'], remove: ['org/client=globex'] });
    const none = chooseOption(after, CLIENT, null);
    expect(labelChanges(before, none)).toEqual({ add: [], remove: ['org/client=acme', 'org/client=globex'] });
  });

  it('toggles a flag and a value of a non-exclusive key on their own', () => {
    const before = optionStates([AUDIT, TOPIC], [{ labels: ['project/topic=auth'] }]);
    let after = chooseOption(before, TOPIC, 'project/topic=billing');
    after = chooseOption(after, AUDIT, 'org/audit');
    expect(after.get('project/topic=auth')).toBe('on');
    expect(labelChanges(before, after)).toEqual({ add: ['org/audit', 'project/topic=billing'], remove: [] });
  });

  it('writes the same change on every object, one label operation each', () => {
    expect(labelOperations(['o1', 'o2'], { add: ['org/audit'], remove: ['org/client'] })).toEqual([
      { op: 'label', id: 'o1', add: ['org/audit'], remove: ['org/client'] },
      { op: 'label', id: 'o2', add: ['org/audit'], remove: ['org/client'] },
    ]);
    expect(labelOperations(['o1'], { add: [], remove: [] })).toEqual([]);
  });

  it('reads what an object carries after the write from its answer', () => {
    const answer = { results: [{ op: 'label', id: 'o1', labels: ['org/audit'] }, { op: 'label', id: 'o2', labels: [] }] };
    expect(labelsAfter(answer, 'o1')).toEqual(['org/audit']);
    expect(labelsAfter(answer, 'o2')).toEqual([]);
    expect(labelsAfter(answer, 'o3')).toBeNull();
    expect(labelsAfter(null, 'o1')).toBeNull();
  });
});

describe('the label filter', () => {
  it('asks for every label chosen', () => {
    expect(labelWhere([])).toBeUndefined();
    expect(labelWhere(['org/audit'])).toEqual({ _labels: { _contains: 'org/audit' } });
    expect(labelWhere(['org/audit', 'org/client=acme', 'org/audit'])).toEqual({
      _labels: { _contains: ['org/audit', 'org/client=acme'] },
    });
  });

  it('narrows a where the screen already has', () => {
    expect(withLabelWhere(undefined, [])).toBeUndefined();
    expect(withLabelWhere({ status: { _eq: 'open' } }, ['org/audit'])).toEqual({
      _and: [{ status: { _eq: 'open' } }, { _labels: { _contains: 'org/audit' } }],
    });
  });
});

describe('a vocabulary key’s draft', () => {
  it('says what the backend would refuse', () => {
    const draft = { ...labelDraft(), name: 'Client', kind: 'enum' as const, values: [{ value: 'Acme', name: '', color: '' }] };
    expect(draftProblems(draft, { isNew: true, taken: ['client'] }).map((p) => p.key)).toEqual([
      'problem_key_taken',
      'problem_value_key',
      'problem_value_name',
    ]);
    expect(draftProblems({ ...labelDraft(), name: 'Audit', assign: 'privilege', privilege: 'nope' }, { isNew: true, taken: [] }).map((p) => p.key)).toEqual(['problem_privilege']);
  });

  it('turns into the PUT body, and an entry back into a draft', () => {
    const draft = labelDraft(CLIENT);
    expect(draft.appliesTo).toEqual(['*']);
    expect(draftDefinition({ ...draft, color: 'accent', assign: 'privilege', privilege: 'compliance.label' })).toEqual({
      name: 'Client',
      kind: 'enum',
      exclusive: true,
      values: [
        { value: 'acme', name: 'Acme' },
        { value: 'globex', name: 'Globex', color: 'info' },
      ],
      color: 'accent',
      applies_to: ['*'],
      assign: 'privilege:compliance.label',
    });
  });
});
