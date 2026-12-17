/* Shared typed controls; backend owns validation, visibility and defaults. */
import { el } from './app';
import type {
  SchemaDescription,
  SchemaErrorLike,
  SchemaField,
  SchemaFormInstance,
} from './adapter/types';

export type {
  SchemaDescription,
  SchemaDiagnostic,
  SchemaErrorLike,
  SchemaField,
  SchemaFieldOption,
  SchemaFormInstance,
} from './adapter/types';

interface ControlRecord {
  input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  error: HTMLElement;
  field: SchemaField;
  row: HTMLElement;
}

let sequence = 0;

function create(description: SchemaDescription): SchemaFormInstance {
  const root = el('div', 'schema-form') as HTMLDivElement;
  const summary = el('div', 'schema-errors hidden');
  summary.tabIndex = -1;
  summary.setAttribute('role', 'alert');
  root.append(summary);

  const controls = new Map<string, ControlRecord>();

  for (const field of description.fields || []) {
    const value = description.values?.[field.id];
    if (field.presentation === 'hidden' || (field.visible === false && !field.visible_when)) continue;

    const row = el('div', 'form-row');
    row.hidden = field.visible === false;
    const id = `adapter-field-${++sequence}`;

    const label = el('label') as HTMLLabelElement;
    label.htmlFor = id;
    label.textContent = field.label + (field.required_at?.length ? ' *' : '');
    row.append(label);

    let input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    if (field.type === 'select' || field.type === 'multiselect') {
      const select = el('select') as HTMLSelectElement;
      select.multiple = field.type === 'multiselect';
      if (!select.multiple) {
        const empty = el('option') as HTMLOptionElement;
        empty.value = '';
        empty.textContent = '请选择';
        select.append(empty);
      }
      const multiValues = Array.isArray(value) ? value.map(String) : [];
      for (const choice of field.options || []) {
        const option = el('option') as HTMLOptionElement;
        option.value = choice.value;
        option.textContent = choice.label;
        option.selected = select.multiple
          ? multiValues.includes(choice.value)
          : value === choice.value;
        select.append(option);
      }
      input = select;
    } else if (field.type === 'multiline') {
      const textarea = el('textarea') as HTMLTextAreaElement;
      textarea.rows = 3;
      textarea.value = value == null ? '' : String(value);
      input = textarea;
    } else {
      const textInput = el('input') as HTMLInputElement;
      textInput.type =
        field.type === 'boolean'
          ? 'checkbox'
          : field.type === 'date'
            ? 'date'
            : field.type === 'integer'
              ? 'number'
              : 'text';
      if (field.type === 'boolean') {
        textInput.indeterminate = value == null;
        textInput.checked = value === true;
        textInput.onchange = () => {
          textInput.indeterminate = false;
        };
      } else {
        textInput.value = value == null ? '' : String(value);
      }
      if (['decimal', 'money'].includes(field.type)) textInput.inputMode = 'decimal';
      if (field.type === 'integer') textInput.step = '1';
      if (field.max_length) textInput.maxLength = field.max_length;
      input = textInput;
    }

    input.id = id;
    input.disabled = field.editable === false;
    row.append(input);

    // 说明与错误是辅助文字，不用 .hint 的提示框样式；没有内容时 :empty 规则会把它们收起。
    const help = el('small', 'field-help');
    help.id = `${id}-help`;
    help.textContent = field.help || '';
    row.append(help);

    const error = el('small', 'field-error');
    error.id = `${id}-error`;
    row.append(error);

    input.setAttribute('aria-describedby', `${help.id} ${error.id}`);
    if (field.presentation === 'advanced') {
      let advanced = root.querySelector('details.schema-advanced') as HTMLDetailsElement | null;
      if (!advanced) {
        advanced = el('details', 'schema-advanced') as HTMLDetailsElement;
        advanced.innerHTML = '<summary>高级选项</summary>';
        root.append(advanced);
      }
      advanced.append(row);
    } else {
      root.append(row);
    }

    controls.set(field.id, { input, error, field, row });
    input.addEventListener('blur', () => {
      const currentVal = input instanceof HTMLSelectElement ? input.value : input.value;
      if (
        ['integer', 'decimal', 'money'].includes(field.type) &&
        currentVal &&
        !/^-?\d+(\.\d+)?$/.test(currentVal)
      ) {
        error.textContent = '请填写有效数字。';
      } else {
        error.textContent = '';
      }
      input.setAttribute('aria-invalid', error.textContent ? 'true' : 'false');
    });
  }

  return {
    root,
    description,
    values() {
      const result: Record<string, unknown> = {};
      for (const [id, { input, field, row }] of controls) {
        if (input.disabled || row.hidden) continue;
        if (field.type === 'boolean' && input instanceof HTMLInputElement) {
          result[id] = input.indeterminate ? null : input.checked;
        } else if (field.type === 'multiselect' && input instanceof HTMLSelectElement) {
          result[id] = [...input.selectedOptions].map((x) => x.value);
        } else {
          result[id] = input.value === '' ? null : input.value;
        }
      }
      return result;
    },
    refreshVisibility(next: SchemaDescription) {
      for (const field of next.fields || []) {
        const control = controls.get(field.id);
        if (control) {
          control.row.hidden = field.visible === false || field.presentation === 'hidden';
        }
      }
    },
    errors(error: SchemaErrorLike | unknown) {
      for (const control of controls.values()) {
        control.error.textContent = '';
        control.input.removeAttribute('aria-invalid');
      }
      summary.classList.remove('hidden');
      summary.replaceChildren();
      const errObj: SchemaErrorLike =
        error && typeof error === 'object' ? (error as SchemaErrorLike) : {};
      const text = el('p');
      text.textContent = errObj.message || (error instanceof Error ? error.message : String(error));
      summary.append(text);
      for (const diagnostic of errObj.diagnostics || []) {
        const target = String(diagnostic.target || diagnostic.field || '');
        const id = controls.has(target) ? target : target.split('.').pop() || '';
        const control = controls.get(id);
        if (control) {
          const message = diagnostic.message || '';
          control.error.textContent = message;
          control.input.setAttribute('aria-invalid', 'true');
          const link = el('a') as HTMLAnchorElement;
          link.href = `#${control.input.id}`;
          link.textContent = message;
          link.onclick = (e) => {
            e.preventDefault();
            control.row.hidden = false;
            const advanced = control.row.closest('details');
            if (advanced) advanced.open = true;
            control.input.focus();
          };
          summary.append(link);
        }
      }
      summary.focus();
    },
  };
}

export const SchemaForm = { create };
