import type { AttributeDefinition } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import {
  buildAttributeSchema,
  describeLockedChange,
  emptyField,
  emptyOption,
  fieldToDraft,
  lockedChanges,
} from './category-draft';

const brand: AttributeDefinition = {
  key: 'brand',
  type: 'select',
  label: { en: 'Brand', hi: 'ब्रांड' },
  required: true,
  filterable: true,
  options: [
    { value: 'apple', label: { en: 'Apple' } },
    { value: 'samsung', label: { en: 'Samsung' } },
  ],
};
const category = { slug: 'mobile-phones', parentId: null, attributeSchema: [brand] };

describe('category drafts', () => {
  it('round-trips a stored field without changes', () => {
    const result = buildAttributeSchema([fieldToDraft(brand)]);
    expect(result).toEqual({ ok: true, schema: [brand] });
    if (result.ok) expect(lockedChanges(category, result.schema)).toEqual([]);
  });

  it('deprecating an option is allowed, removing it is a locked change', () => {
    const draft = fieldToDraft(brand);
    draft.options = draft.options.map((option) =>
      option.value === 'samsung' ? { ...option, deprecated: true } : option,
    );
    const deprecated = buildAttributeSchema([draft]);
    expect(deprecated.ok && lockedChanges(category, deprecated.schema)).toEqual([]);

    draft.options = draft.options.slice(0, 1);
    draft.options.push({ ...emptyOption(), value: 'nokia', label: { en: 'Nokia', hi: '' } });
    const removed = buildAttributeSchema([draft]);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    const changes = lockedChanges(category, removed.schema);
    expect(changes).toEqual([{ kind: 'option_removed', key: 'brand', value: 'samsung' }]);
    expect(changes.map(describeLockedChange)).toEqual([
      'Option "samsung" of "brand" cannot be removed: mark it deprecated instead.',
    ]);
  });

  it('reports a removed field and a changed type in plain English', () => {
    expect(describeLockedChange({ kind: 'field_removed', key: 'ram' })).toContain('"ram"');
    expect(describeLockedChange({ kind: 'field_type_changed', key: 'ram' })).toBe(
      'Field "ram" cannot change its type.',
    );
    expect(lockedChanges(category, [])).toEqual([{ kind: 'field_removed', key: 'brand' }]);
  });

  it('refuses an invalid new field with the shared schema', () => {
    const field = { ...emptyField('number'), key: 'Bad Key', min: '10', max: '5' };
    const result = buildAttributeSchema([field]);
    expect(result.ok).toBe(false);
  });
});
