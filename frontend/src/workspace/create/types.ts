import type {
  MaterialRole,
  ParseFilesResult,
  Profile,
  SchemeDefinition,
  SchemeRecord,
} from '../../api';

export type {
  MaterialRole,
  ParseFilesResult,
  Profile,
  SchemeDefinition,
  SchemeRecord,
};

export type EntryMaterialPickKey = 'payment' | 'physical' | 'inspection';
export type NewEntryPickKey = 'pdf' | 'xml' | EntryMaterialPickKey;

export interface NewEntryPicks {
  xml: string | null;
  pdf: string | null;
  payments: string[];
  physical: string[];
  inspection: string | null;
}

export interface NewEntryTitleChoice {
  value: string;
  label: string;
}

export interface NewEntryFormValues {
  profileId: string;
  title: string;
  schemeId: string | null;
  picks: NewEntryPicks;
}
