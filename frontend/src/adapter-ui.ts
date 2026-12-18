/* Scheme controls share the existing invoice work surface and compact dialogs. */
import {
  attachRole,
  batchFields,
  batchFill,
  editFields,
  payees,
  rebind,
} from './adapter/entryFlows';
import { jobs, print } from './adapter/exportFlows';
import {
  afterCheck,
  defaultSelected,
  exportOutputRows,
  exportRowState,
  materialSplitOutputs,
  mergeMaterialMemory,
  outputDescription,
  roleAttachments,
  runStep,
  settingApplies,
  splitDiagnostics,
} from './adapter/logic';
import {
  importPackage,
  initializeViewPreference,
  maybePromptBitfsaeRecovery,
  openSettings,
  setup,
} from './adapter/schemeFlows';
import {
  payeeModes,
  refresh,
  reviewerRequired,
  settings,
  usesPayee,
} from './adapter/schemeState';

export const AdapterUI = {
  setup,
  maybePromptBitfsaeRecovery,
  initializeViewPreference,
  refresh,
  openSettings,
  importPackage,
  reviewerRequired,
  settings,
  usesPayee,
  payeeModes,
  settingApplies,
  defaultSelected,
  exportOutputRows,
  outputDescription,
  exportRowState,
  runStep,
  afterCheck,
  splitDiagnostics,
  editFields,
  payees,
  print,
  rebind,
  batchFields,
  batchFill,
  attachRole,
  roleAttachments,
  jobs,
  materialSplitOutputs,
  mergeMaterialMemory,
};
