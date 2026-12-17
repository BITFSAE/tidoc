import type {
  ParsedSchemaError,
  ParsedSchemaLink,
  SchemaDescription,
  SchemaErrorLike,
  SchemaField,
} from './types';

export function isRenderableField(field: SchemaField): boolean {
  return field.presentation !== 'hidden' && !(field.visible === false && !field.visible_when);
}

export function normalizeInitialValues(
  fields: SchemaField[],
  rawValues?: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = rawValues?.[field.id];
    if (field.type === 'boolean') {
      result[field.id] = raw == null ? null : raw === true;
    } else if (field.type === 'multiselect') {
      result[field.id] = Array.isArray(raw) ? raw.map(String) : [];
    } else {
      result[field.id] = raw == null ? '' : String(raw);
    }
  }
  return result;
}

export function initialHiddenMap(fields: SchemaField[]): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const field of fields) {
    result[field.id] = field.visible === false;
  }
  return result;
}

export function inputTypeFor(field: SchemaField): string {
  if (field.type === 'boolean') return 'checkbox';
  if (field.type === 'date') return 'date';
  if (field.type === 'integer') return 'number';
  return 'text';
}

export function isNumericField(field: SchemaField): boolean {
  return field.type === 'integer' || field.type === 'decimal' || field.type === 'money';
}

export function validateNumericValue(field: SchemaField, rawValue: unknown): string {
  const text = rawValue == null ? '' : String(rawValue);
  if (isNumericField(field) && text && !/^-?\d+(\.\d+)?$/.test(text)) {
    return '请填写有效数字。';
  }
  return '';
}

export type SchemaControlElement =
  | HTMLInputElement
  | HTMLSelectElement
  | HTMLTextAreaElement
  | HTMLButtonElement;

export function collectFieldValues(
  fields: SchemaField[],
  state: Record<string, unknown>,
  hiddenMap: Record<string, boolean>,
  controls?: Map<string, SchemaControlElement>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const control = controls?.get(field.id);
    const row = control?.closest('.form-row') as HTMLElement | null;
    if (field.editable === false || control?.disabled || hiddenMap[field.id] || row?.hidden) {
      continue;
    }
    if (field.type === 'boolean') {
      if (control instanceof HTMLInputElement) {
        result[field.id] = control.indeterminate ? null : control.checked;
      } else {
        const val = state[field.id];
        result[field.id] = val == null ? null : Boolean(val);
      }
    } else if (field.type === 'multiselect') {
      if (control instanceof HTMLSelectElement) {
        result[field.id] = [...control.selectedOptions].map((opt) => opt.value);
      } else {
        const val = state[field.id];
        result[field.id] = Array.isArray(val) ? [...val] : [];
      }
    } else if (field.type === 'select') {
      const val = state[field.id];
      result[field.id] = val === '' || val == null ? null : String(val);
    } else {
      const val =
        control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement
          ? control.value
          : state[field.id];
      result[field.id] = val === '' || val == null ? null : String(val);
    }
  }
  return result;
}

export function computeVisibilityPatch(next: SchemaDescription): Record<string, boolean> {
  const patch: Record<string, boolean> = {};
  for (const field of next.fields || []) {
    patch[field.id] = field.visible === false || field.presentation === 'hidden';
  }
  return patch;
}

export function parseSchemaError(
  error: SchemaErrorLike | unknown,
  fieldInputIds: Map<string, string>,
): ParsedSchemaError {
  const errObj: SchemaErrorLike =
    error && typeof error === 'object' ? (error as SchemaErrorLike) : {};
  const summaryMessage =
    errObj.message || (error instanceof Error ? error.message : String(error));
  const fieldErrors: Record<string, string> = {};
  const links: ParsedSchemaLink[] = [];

  for (const diagnostic of errObj.diagnostics || []) {
    const target = String(diagnostic.target || diagnostic.field || '');
    const fieldId = fieldInputIds.has(target) ? target : target.split('.').pop() || '';
    const inputId = fieldInputIds.get(fieldId);
    if (inputId) {
      const message = diagnostic.message || '';
      fieldErrors[fieldId] = message;
      links.push({ fieldId, inputId, message });
    }
  }

  return { summaryMessage, fieldErrors, links };
}
