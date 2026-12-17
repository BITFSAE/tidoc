/* Shared typed controls; backend owns validation, visibility and defaults. */
import { h, render } from 'vue';
import SchemaFormView from './schema/SchemaFormView.vue';
import { computeVisibilityPatch, parseSchemaError } from './schema/helpers';
import type {
  ParsedSchemaError,
  SchemaDescription,
  SchemaErrorLike,
  SchemaFormExposed,
  SchemaFormInstance,
} from './schema/types';

export type {
  SchemaDescription,
  SchemaDiagnostic,
  SchemaErrorLike,
  SchemaField,
  SchemaFieldOption,
  SchemaFormInstance,
} from './schema/types';

function create(description: SchemaDescription): SchemaFormInstance {
  const host = document.createElement('div');
  let exposed: (SchemaFormExposed & { inputIds: Map<string, string>; focusSummary: () => void }) | null = null;
  let externalVisibility: Record<string, boolean> | undefined;
  let externalError: ParsedSchemaError | null | undefined;

  const rerender = () => {
    const vnode = h(SchemaFormView, {
      description,
      externalVisibility,
      externalError,
      onClearExternalFieldError: (fieldId: string) => {
        if (externalError && fieldId in externalError.fieldErrors) {
          const nextErrors = { ...externalError.fieldErrors };
          delete nextErrors[fieldId];
          externalError = { ...externalError, fieldErrors: nextErrors };
          rerender();
        }
      },
      onUnhideField: (fieldId: string) => {
        if (externalVisibility) {
          externalVisibility = { ...externalVisibility, [fieldId]: false };
          rerender();
        }
      },
    });
    render(vnode, host);
    exposed = vnode.component?.exposed as typeof exposed;
  };

  rerender();
  const root = host.firstElementChild as HTMLDivElement;

  return {
    root,
    description,
    values() {
      return exposed ? exposed.values() : {};
    },
    refreshVisibility(next: SchemaDescription) {
      externalVisibility = { ...(externalVisibility || {}), ...computeVisibilityPatch(next) };
      exposed?.refreshVisibility(next);
      rerender();
    },
    errors(error: SchemaErrorLike | unknown) {
      const ids = exposed?.inputIds || new Map<string, string>();
      externalError = parseSchemaError(error, ids);
      exposed?.errors(error);
      rerender();
      exposed?.focusSummary();
    },
    destroy() {
      render(null, host);
      exposed = null;
    },
  };
}

export const SchemaForm = { create };
