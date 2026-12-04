'use client';

import { InputFieldType, InputSchemaFieldDto } from '@dsdukan/shared';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

interface InputSchemaBuilderProps {
  fields: InputSchemaFieldDto[];
  onChange: (fields: InputSchemaFieldDto[]) => void;
}

function validateRegex(pattern: string | undefined): { valid: boolean; regex: RegExp | null } {
  if (!pattern || !pattern.trim()) return { valid: true, regex: null };
  try {
    return { valid: true, regex: new RegExp(pattern) };
  } catch {
    return { valid: false, regex: null };
  }
}

export function InputSchemaBuilder({ fields, onChange }: InputSchemaBuilderProps) {
  const [samples, setSamples] = useState<Record<number, string>>({});

  const addField = () => {
    const nextOrder = fields.length + 1;
    onChange([
      ...fields,
      {
        key: `field_${nextOrder}`,
        label: `Step ${nextOrder}`,
        type: InputFieldType.TEXT,
        required: true,
        validationRegex: '',
        placeholder: '',
        isSensitive: false,
        stepOrder: nextOrder,
      },
    ]);
  };

  const updateField = (index: number, patch: Partial<InputSchemaFieldDto>) => {
    const next = fields.map((f, i) => (i === index ? { ...f, ...patch } : f));
    onChange(next);
  };

  const removeField = (index: number) => {
    const next = fields
      .filter((_, i) => i !== index)
      .map((f, i) => ({ ...f, stepOrder: i + 1 }));
    onChange(next);
  };

  const moveField = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= fields.length) return;
    const copy = [...fields];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChange(copy.map((f, i) => ({ ...f, stepOrder: i + 1 })));
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-[#0B1120] p-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold text-ink">Customer input steps (FSM)</p>
          <p className="text-[11px] text-muted">
            Fields collected sequentially in the Main Customer Bot before checkout.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={addField}>
          <Plus className="h-3.5 w-3.5" />
          Add step
        </Button>
      </div>

      {fields.length === 0 ? (
        <p className="text-xs text-muted">No customer inputs required (direct purchase).</p>
      ) : (
        <div className="space-y-3">
          {fields.map((field, index) => {
            const regexCheck = validateRegex(field.validationRegex);
            const sample = samples[index] ?? '';
            const sampleMatches =
              regexCheck.regex && sample.length > 0 ? regexCheck.regex.test(sample) : null;

            return (
              <div
                key={`${index}-${field.stepOrder}`}
                className="space-y-3 rounded-xl border border-border bg-surface p-3"
              >
                <div className="flex items-center justify-between">
                  <Badge variant="default">Step {index + 1}</Badge>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={index === 0}
                      onClick={() => moveField(index, -1)}
                      aria-label={`Move step ${index + 1} up`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={index === fields.length - 1}
                      onClick={() => moveField(index, 1)}
                      aria-label={`Move step ${index + 1} down`}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => removeField(index)}
                      aria-label={`Remove step ${index + 1}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor={`field-key-${index}`}
                      className="mb-1 block text-[11px] font-medium text-ink"
                    >
                      Key (snake_case)
                    </label>
                    <Input
                      id={`field-key-${index}`}
                      className="font-mono text-xs"
                      value={field.key}
                      onChange={(e) => updateField(index, { key: e.target.value })}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`field-label-${index}`}
                      className="mb-1 block text-[11px] font-medium text-ink"
                    >
                      Prompt label
                    </label>
                    <Input
                      id={`field-label-${index}`}
                      className="text-xs"
                      value={field.label}
                      onChange={(e) => updateField(index, { label: e.target.value })}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`field-type-${index}`}
                      className="mb-1 block text-[11px] font-medium text-ink"
                    >
                      Type
                    </label>
                    <Select
                      id={`field-type-${index}`}
                      className="text-xs"
                      value={field.type}
                      onChange={(e) =>
                        updateField(index, { type: e.target.value as InputFieldType })
                      }
                    >
                      {Object.values(InputFieldType).map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`field-regex-${index}`}
                      className="mb-1 block text-[11px] font-medium text-ink"
                    >
                      Validation regex (optional)
                    </label>
                    <Input
                      id={`field-regex-${index}`}
                      className="font-mono text-xs"
                      placeholder="e.g. ^[0-9]{6,12}$"
                      value={field.validationRegex ?? ''}
                      onChange={(e) => updateField(index, { validationRegex: e.target.value })}
                    />
                    {!regexCheck.valid && (
                      <p className="mt-1 text-[11px] text-rose-400">
                        Invalid regular expression syntax
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor={`field-sample-${index}`}
                      className="mb-1 block text-[11px] font-medium text-ink"
                    >
                      Test sample input
                    </label>
                    <div className="flex items-center gap-2">
                      <Input
                        id={`field-sample-${index}`}
                        className="font-mono text-xs"
                        placeholder="Type sample to test regex"
                        value={sample}
                        onChange={(e) =>
                          setSamples((prev) => ({ ...prev, [index]: e.target.value }))
                        }
                      />
                      {sampleMatches === true && <Badge variant="success">Matches</Badge>}
                      {sampleMatches === false && <Badge variant="danger">Does not match</Badge>}
                    </div>
                  </div>
                </div>

                {field.type === InputFieldType.SELECT && (
                  <div>
                    <label
                      htmlFor={`field-opts-${index}`}
                      className="mb-1 block text-[11px] font-medium text-ink"
                    >
                      Options (comma-separated)
                    </label>
                    <Input
                      id={`field-opts-${index}`}
                      className="text-xs"
                      value={(field.options ?? []).join(', ')}
                      onChange={(e) =>
                        updateField(index, {
                          options: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-6 pt-1">
                  <label className="flex items-center gap-2 text-xs text-ink">
                    <Switch
                      aria-label={`Required step ${index + 1}`}
                      checked={field.required}
                      onCheckedChange={(v) => updateField(index, { required: v })}
                    />
                    Required
                  </label>
                  <label className="flex items-center gap-2 text-xs text-ink">
                    <Switch
                      aria-label={`Sensitive step ${index + 1}`}
                      checked={field.isSensitive}
                      onCheckedChange={(v) => updateField(index, { isSensitive: v })}
                    />
                    Sensitive (encrypt + mask in group)
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
