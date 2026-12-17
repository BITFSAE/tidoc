import type {
  SchemaDescription,
  SchemaField,
  SchemaFieldOption,
} from '../api/adapters';
import type { Diagnostic } from '../api/common';

export type SchemaDiagnostic = Diagnostic;

export type {
  SchemaDescription,
  SchemaField,
  SchemaFieldOption,
};

export interface SchemaErrorLike {
  message?: string;
  diagnostics?: SchemaDiagnostic[];
}

export interface SchemaFormInstance {
  root: HTMLDivElement;
  description: SchemaDescription;
  values(): Record<string, unknown>;
  refreshVisibility(next: SchemaDescription): void;
  errors(error: SchemaErrorLike | unknown): void;
  destroy?: () => void;
}

export interface ParsedSchemaLink {
  fieldId: string;
  inputId: string;
  message: string;
}

export interface ParsedSchemaError {
  summaryMessage: string;
  fieldErrors: Record<string, string>;
  links: ParsedSchemaLink[];
}

export interface SchemaFormExposed {
  values: () => Record<string, unknown>;
  refreshVisibility: (next: SchemaDescription) => void;
  errors: (error: SchemaErrorLike | unknown) => void;
}
