import { Api } from '../api';
import { mkBtn, modal, openOnce, refreshEntries, toast } from '../app';
import BatchFieldsDialog, {
  type BatchBindingSectionData,
  type OutputSettingsSpec,
} from './BatchFieldsDialog.vue';
import BatchFillDialog from './BatchFillDialog.vue';
import EditFieldsDialog from './EditFieldsDialog.vue';
import PayeeEditDialog from './PayeeEditDialog.vue';
import PayeesDialog from './PayeesDialog.vue';
import RebindDialog from './RebindDialog.vue';
import {
  buildOutputSettingsSpec,
  errorMessage,
  settingApplies,
} from './logic';
import {
  getCurrentScheme,
  getSchemes,
  operation,
  payeeModes,
  refresh,
} from './schemeState';
import type {
  EntryRecord,
  MaterialRole,
  ModalApi,
  PayeeRecord,
  RebindPlan,
  SchemaField as FormField,
  SchemeDefinition,
  SettingCatalogSpec,
} from './types';

export async function editFields(
  scope: string,
  ownerId: string,
  schemeId: string | null = null,
  revisionId: string | null = null,
  onSaved: (() => Promise<void>) | null = null,
): Promise<void> {
  try {
    const description = await Api.getFormDescription(scope, ownerId, schemeId, revisionId);
    type EditFieldsExposed = {
      values: () => Record<string, unknown>;
      errors: (e: unknown) => void;
    };
    let m: ModalApi;
    const save = mkBtn('保存', 'primary', async () => {
      const body = m.getBodyComponent<EditFieldsExposed>();
      if (!body) return;
      save.disabled = true;
      try {
        await Api.saveExtensionValues(
          scope,
          ownerId,
          body.values(),
          description.scheme_id || null,
          description.version ?? null,
          description.revision_id || null,
        );
        m.close();
        if (onSaved) await onSaved();
        toast('已保存', 'ok');
      } catch (e) {
        body.errors(e);
      } finally {
        save.disabled = false;
      }
    });
    m = modal({
      title: '报账信息',
      bodyComponent: EditFieldsDialog,
      bodyProps: { description, scope, ownerId },
      footer: [mkBtn('取消', 'ghost', () => m.close()), save],
    });
  } catch (e) {
    toast(errorMessage(e), 'err');
  }
}

export function payees(
  schemeId?: string,
  onClose?: (() => void | Promise<void>) | undefined,
): Promise<unknown> {
  return openOnce(
    'payees',
    (pending) => payeesPage(schemeId, onClose, pending),
    '个人收款信息',
  );
}

async function payeesPage(
  schemeId: string | undefined = getCurrentScheme()?.id,
  onClose: (() => void | Promise<void>) | undefined,
  pending: ModalApi,
): Promise<void> {
  const targetSchemeId = schemeId || getCurrentScheme()?.id || '';
  const [initialPeople, initialScheme, initialClaimants] = await Promise.all([
    Api.listPayees(),
    Api.schemeDetails(targetSchemeId),
    Api.listProfiles(),
  ]);
  if (!pending.mask.isConnected) return;

  let m: ModalApi;
  m = modal({
    title: '个人收款信息',
    key: 'payees',
    replace: pending.mask,
    bodyComponent: PayeesDialog,
    bodyProps: {
      schemeId: targetSchemeId,
      initialPeople,
      initialScheme,
      initialClaimants,
      onEditPayee: (person: PayeeRecord | null, sid: string, onSaved: () => Promise<void>) =>
        editPayee(person, sid, onSaved),
    },
    onClose: onClose ? () => { void onClose(); } : undefined,
    footer: [
      mkBtn('新建收款对象', 'ghost', () =>
        editPayee(null, targetSchemeId, async () => {
          await m.getBodyComponent<{ reload: () => Promise<void> }>()?.reload();
        }),
      ),
      mkBtn('完成', 'primary', () => m.close()),
    ],
  });
}

async function editPayee(
  person: PayeeRecord | null,
  schemeId: string,
  onSaved: () => Promise<void>,
): Promise<void> {
  const scheme = await Api.schemeDetails(schemeId);
  type PayeeEditExposed = {
    values: () => Record<string, unknown>;
    errors: (e: unknown) => void;
  };
  const hasPayeeFields = (scheme.definition.fields || []).some((f: FormField) => f.scope === 'payee');
  let m: ModalApi;
  const save = mkBtn('保存', 'primary', async () => {
    const body = m.getBodyComponent<PayeeEditExposed>();
    if (!body) return;
    window.TidocUI?.setBusy(save, true);
    try {
      const values = body.values();
      for (const field of ['name', 'personnel_id', 'contact', 'bank_name', 'account_number']) {
        values[field] = values[field] ?? '';
      }
      const updated = await Api.savePayee(person?.id || null, values);
      m.close();
      await onSaved();
      if (hasPayeeFields && updated.id) await editFields('payee', updated.id, schemeId);
    } catch (e) {
      body.errors(e);
    } finally {
      window.TidocUI?.setBusy(save, false);
    }
  });
  m = modal({
    title: person ? '编辑收款对象' : '新建收款对象',
    key: 'payee-edit',
    bodyComponent: PayeeEditDialog,
    bodyProps: { person, scheme },
    footer: [mkBtn('取消', 'ghost', () => m.close()), save],
  });
}

export async function rebind(ids: string[]): Promise<void> {
  await refresh();
  const entries = await Promise.all(ids.map((id) => Api.getEntry(id)));
  type RebindExposed = {
    runPreview: () => Promise<void>;
    getPlan: () => RebindPlan | null;
    setError: (e: unknown) => void;
  };
  let m: ModalApi;
  const preview = mkBtn('预览变化', 'ghost', () =>
    m.getBodyComponent<RebindExposed>()?.runPreview(),
  );
  const submit = mkBtn('应用到这些条目', 'primary', async () => {
    const body = m.getBodyComponent<RebindExposed>();
    const plan = body?.getPlan();
    if (!body || !plan) return;
    submit.disabled = true;
    try {
      await operation('应用报账方案', (id) => Api.applyRebind(plan.preview_id, id));
      m.close();
      await refreshEntries();
      toast('已应用并记录规则变化', 'ok');
    } catch (e) {
      body.setError(e);
      submit.disabled = false;
    }
  });
  submit.disabled = true;

  m = modal({
    title: '更改条目报账方案',
    bodyComponent: RebindDialog,
    bodyProps: {
      ids,
      entries,
      schemes: getSchemes(),
      onSyncButtons: ({
        previewDisabled,
        submitDisabled,
      }: {
        previewDisabled: boolean;
        submitDisabled: boolean;
      }) => {
        preview.disabled = previewDisabled;
        submit.disabled = submitDisabled;
      },
    },
    footer: [mkBtn('取消', 'ghost', () => m.close()), preview, submit],
  });
}

export async function attachRole(
  entry: EntryRecord,
  role: MaterialRole,
  onSaved: () => Promise<void>,
): Promise<void> {
  try {
    const picked = await Api.pickFiles(
      true,
      role.extensions?.length
        ? [`${role.label} (${role.extensions.map((e) => '*' + e).join(';')})`]
        : null,
    );
    const paths = picked.paths || [];
    for (const path of paths) {
      let type = role.id.startsWith('custom:') ? 'other' : role.id;
      if (role.id === 'invoice') {
        type = String(path).toLowerCase().endsWith('.xml') ? 'invoice_xml' : 'invoice_pdf';
      }
      await Api.addAttachment(entry.id, path, type, '', { role_id: role.id });
    }
    if (paths.length) await onSaved();
  } catch (e) {
    toast(errorMessage(e), 'err');
  }
}

export async function batchFields(batchId: string): Promise<void> {
  const batch = await Api.getBatch(batchId);
  const entries = await Promise.all((batch.entry_ids || []).map((id) => Api.getEntry(id)));
  const bindings = new Map(
    entries
      .filter((e) => Boolean(e.scheme_id))
      .map((e) => [
        `${e.scheme_id}:${e.scheme_revision_id || ''}`,
        { id: e.scheme_id as string, revision: e.scheme_revision_id || '' },
      ]),
  );
  if (!bindings.size && batch.default_scheme_id) {
    bindings.set(`${batch.default_scheme_id}:${batch.default_revision_id || ''}`, {
      id: batch.default_scheme_id,
      revision: batch.default_revision_id || '',
    });
  }
  const people = await Api.listPayees();
  const definitions: SchemeDefinition[] = [];
  const sections: BatchBindingSectionData[] = [];

  for (const { id, revision } of bindings.values()) {
    const scheme = await Api.schemeDetails(id);
    const example = entries.find((e) => e.scheme_id === id && e.scheme_revision_id === revision);
    const definition =
      (example?.adapter?.definition as SchemeDefinition | undefined | null) || scheme.definition;
    definitions.push(definition);
    sections.push({
      id,
      revision,
      scheme,
      hasBatchFields: (definition.fields || []).some((f: FormField) => f.scope === 'batch'),
      hasSinglePayee: payeeModes(definition).has('single'),
      selectedPayeeId: batch.payee_mappings?.[id]?.id || '',
    });
  }

  let outputSettingsSpec: OutputSettingsSpec | null = null;
  if (definitions.length) {
    const firstId = [...bindings.values()][0].id;
    const scheme = await Api.schemeDetails(firstId);
    const catalog: Record<string, SettingCatalogSpec> =
      scheme.settings_catalog || scheme.settings_descriptions || {};
    const combined: Pick<SchemeDefinition, 'scheme' | 'effective_settings'> = {
      scheme: { settings: {}, titles: [] },
      effective_settings: {},
    };
    for (const definition of definitions) {
      for (const [key, policy] of Object.entries(definition.scheme.settings || {})) {
        if (!combined.scheme.settings[key] || 'fixed' in policy || policy.editable === false) {
          combined.scheme.settings[key] = policy;
          combined.effective_settings[key] = definition.effective_settings[key];
        }
      }
    }
    const keys = Object.keys(catalog).filter(
      (key) =>
        (catalog[key].scopes || []).includes('batch') &&
        definitions.some((d) => settingApplies(key, d)),
    );
    outputSettingsSpec = buildOutputSettingsSpec(combined, catalog, keys, batch.output_settings || {});
  }

  let m: ModalApi;
  m = modal({
    title: '批次报账信息',
    bodyComponent: BatchFieldsDialog,
    bodyProps: {
      batch,
      sections,
      people,
      outputSettingsSpec,
      onEditFields: (scope: string, ownerId: string, schemeId: string, revisionId: string) =>
        editFields(scope, ownerId, schemeId, revisionId),
    },
    footer: [mkBtn('完成', 'primary', () => m.close())],
  });
}

export async function batchFill(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const descriptions = await Promise.all(ids.map((id) => Api.getFormDescription('entry', id)));
  const first = descriptions[0];
  const fields = (first.fields || []).filter((f: FormField) =>
    descriptions.every(
      (d) =>
        d.package_id === first.package_id &&
        (d.fields || []).some(
          (other: FormField) =>
            other.id === f.id &&
            other.type === f.type &&
            JSON.stringify(other.options || []) === JSON.stringify(f.options || []),
        ),
    ),
  );
  type BatchFillExposed = {
    getSelectedFieldId: () => string;
    getValue: () => unknown;
    errors: (e: unknown) => void;
  };
  let m: ModalApi;
  m = modal({
    title: '批量填写报账信息',
    bodyComponent: BatchFillDialog,
    bodyProps: { fields },
    footer: [
      mkBtn('取消', 'ghost', () => m.close()),
      mkBtn('保存到所选条目', 'primary', async () => {
        const body = m.getBodyComponent<BatchFillExposed>();
        if (!body) return;
        try {
          const id = body.getSelectedFieldId();
          await Api.batchSaveExtensionValues(ids, id, body.getValue());
          m.close();
          await refreshEntries();
        } catch (e) {
          body.errors(e);
        }
      }),
    ],
  });
}
