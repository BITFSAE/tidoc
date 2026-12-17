export type EntryMaterialPickKey = 'payment' | 'physical' | 'inspection';
export type NewEntryPickKey = 'pdf' | 'xml' | EntryMaterialPickKey;

export interface EntryRoleDescriptor {
  id: string;
  label?: string;
  order?: number;
  min_count?: number;
  presentation?: string;
}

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

export interface ParseFilesPreviewResult {
  parsed: {
    invoice_no?: string;
    invoice_date?: string;
    seller?: string;
    buyer_name?: string;
    total?: string | number;
    items: unknown[];
  };
  check: {
    status: string;
    message?: string;
  };
}

export interface NewEntryFormValues {
  profileId: string;
  title: string;
  schemeId: string | null;
  picks: NewEntryPicks;
}
