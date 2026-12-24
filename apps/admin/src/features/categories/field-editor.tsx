'use client';

import { ATTRIBUTE_TYPES, type AttributeType } from '@bholtav/validation';
import { Badge, Field } from '@/components/ui';
import styles from '@/features/settings/ops.module.css';
import {
  ATTRIBUTE_TYPE_LABELS,
  emptyField,
  emptyOption,
  type FieldDraft,
  type LocalizedDraft,
  type OptionDraft,
} from './category-draft';

/** English + Hindi inputs of one label. */
export function LocalizedInputs(props: {
  readonly label: string;
  readonly value: LocalizedDraft;
  readonly onChange: (next: LocalizedDraft) => void;
  readonly optional?: boolean;
}) {
  return (
    <div className="row">
      <Field label={`${props.label} (English)${props.optional === true ? ', optional' : ''}`}>
        <input
          className="input"
          value={props.value.en}
          maxLength={100}
          onChange={(event) => {
            props.onChange({ ...props.value, en: event.target.value });
          }}
        />
      </Field>
      <Field label={`${props.label} (Hindi)`}>
        <input
          className="input"
          lang="hi"
          value={props.value.hi}
          maxLength={100}
          onChange={(event) => {
            props.onChange({ ...props.value, hi: event.target.value });
          }}
        />
      </Field>
    </div>
  );
}

function NumberInput(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
}) {
  return (
    <Field label={props.label}>
      <input
        className="input"
        inputMode="decimal"
        size={10}
        value={props.value}
        onChange={(event) => {
          props.onChange(event.target.value);
        }}
      />
    </Field>
  );
}

interface FieldEditorProps {
  readonly field: FieldDraft;
  readonly index: number;
  readonly count: number;
  readonly onChange: (next: FieldDraft) => void;
  readonly onMove: (direction: -1 | 1) => void;
  readonly onRemove: () => void;
}

/**
 * One field of the attribute schema. Locked once saved (read-only here, refused by the API): the
 * key, the type and the values of saved options. Saved options are deprecated, never removed.
 */
export function FieldEditor({ field, index, count, onChange, onMove, onRemove }: FieldEditorProps) {
  const set = (patch: Partial<FieldDraft>) => {
    onChange({ ...field, ...patch });
  };
  const setOption = (optionIndex: number, patch: Partial<OptionDraft>) => {
    set({
      options: field.options.map((option, i) =>
        i === optionIndex ? { ...option, ...patch } : option,
      ),
    });
  };
  const hasOptions = field.type === 'select' || field.type === 'multiselect';

  return (
    <fieldset className="card">
      <legend className="row">
        <strong>{field.key === '' ? `New field ${String(index + 1)}` : field.key}</strong>
        <Badge tone="neutral">{ATTRIBUTE_TYPE_LABELS[field.type]}</Badge>
        {field.isNew ? <Badge tone="warn">new</Badge> : null}
      </legend>
      <div className="stack">
        <div className="row">
          <Field label={field.isNew ? 'Key (camelCase, cannot change later)' : 'Key (locked)'}>
            <input
              className="input"
              value={field.key}
              readOnly={!field.isNew}
              maxLength={40}
              onChange={(event) => {
                set({ key: event.target.value });
              }}
            />
          </Field>
          <Field label={field.isNew ? 'Type (cannot change later)' : 'Type (locked)'}>
            <select
              className="input"
              value={field.type}
              disabled={!field.isNew}
              onChange={(event) => {
                const type = event.target.value as AttributeType;
                onChange({
                  ...emptyField(type),
                  key: field.key,
                  label: field.label,
                  hint: field.hint,
                });
              }}
            >
              {ATTRIBUTE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {ATTRIBUTE_TYPE_LABELS[type]}
                </option>
              ))}
            </select>
          </Field>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={field.required}
              onChange={(event) => {
                set({ required: event.target.checked });
              }}
            />
            Required
          </label>
          <label
            className={styles.check}
            title={field.type === 'text' ? 'Text is searched, not filtered' : undefined}
          >
            <input
              type="checkbox"
              checked={field.type !== 'text' && field.filterable}
              disabled={field.type === 'text'}
              onChange={(event) => {
                set({ filterable: event.target.checked });
              }}
            />
            Buyers can filter
          </label>
        </div>
        <LocalizedInputs
          label="Label"
          value={field.label}
          onChange={(label) => {
            set({ label });
          }}
        />
        <LocalizedInputs
          label="Hint"
          optional
          value={field.hint}
          onChange={(hint) => {
            set({ hint });
          }}
        />

        {field.type === 'number' || field.type === 'integer' ? (
          <>
            <div className="row">
              <NumberInput
                label="Minimum"
                value={field.min}
                onChange={(min) => {
                  set({ min });
                }}
              />
              <NumberInput
                label="Maximum"
                value={field.max}
                onChange={(max) => {
                  set({ max });
                }}
              />
            </div>
            <LocalizedInputs
              label="Unit"
              optional
              value={field.unit}
              onChange={(unit) => {
                set({ unit });
              }}
            />
          </>
        ) : null}
        {field.type === 'year' ? (
          <NumberInput
            label="Earliest year"
            value={field.min}
            onChange={(min) => {
              set({ min });
            }}
          />
        ) : null}
        {field.type === 'text' ? (
          <div className="row">
            <NumberInput
              label="Minimum length"
              value={field.minLength}
              onChange={(minLength) => {
                set({ minLength });
              }}
            />
            <NumberInput
              label="Maximum length"
              value={field.maxLength}
              onChange={(maxLength) => {
                set({ maxLength });
              }}
            />
          </div>
        ) : null}
        {field.type === 'multiselect' ? (
          <div className="row">
            <NumberInput
              label="Minimum choices"
              value={field.minItems}
              onChange={(minItems) => {
                set({ minItems });
              }}
            />
            <NumberInput
              label="Maximum choices"
              value={field.maxItems}
              onChange={(maxItems) => {
                set({ maxItems });
              }}
            />
          </div>
        ) : null}

        {hasOptions ? (
          <div className="stack">
            <strong>Options</strong>
            {field.options.map((option, optionIndex) => (
              <div key={optionIndex} className="row">
                <Field label={option.isNew ? 'Value (cannot change later)' : 'Value (locked)'}>
                  <input
                    className="input"
                    value={option.value}
                    readOnly={!option.isNew}
                    maxLength={64}
                    size={16}
                    onChange={(event) => {
                      setOption(optionIndex, { value: event.target.value });
                    }}
                  />
                </Field>
                <LocalizedInputs
                  label="Label"
                  value={option.label}
                  onChange={(label) => {
                    setOption(optionIndex, { label });
                  }}
                />
                {option.isNew ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      set({ options: field.options.filter((_, i) => i !== optionIndex) });
                    }}
                  >
                    Remove
                  </button>
                ) : (
                  <>
                    {option.deprecated ? <Badge tone="warn">deprecated</Badge> : null}
                    <button
                      type="button"
                      className="btn"
                      title="Deprecated options are hidden from the sell form; listings that have them keep them."
                      onClick={() => {
                        setOption(optionIndex, { deprecated: !option.deprecated });
                      }}
                    >
                      {option.deprecated ? 'Restore' : 'Deprecate'}
                    </button>
                  </>
                )}
              </div>
            ))}
            <div>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  set({ options: [...field.options, emptyOption()] });
                }}
              >
                Add option
              </button>
            </div>
          </div>
        ) : null}

        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={index === 0}
            onClick={() => {
              onMove(-1);
            }}
          >
            Move up
          </button>
          <button
            type="button"
            className="btn"
            disabled={index === count - 1}
            onClick={() => {
              onMove(1);
            }}
          >
            Move down
          </button>
          {field.isNew ? (
            <button type="button" className="btn" onClick={onRemove}>
              Remove field
            </button>
          ) : (
            <span className="muted">Saved fields cannot be removed.</span>
          )}
        </div>
      </div>
    </fieldset>
  );
}
