<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { SchemaForm } from '../schema-form';
import type { PayeeRecord, SchemaField, SchemaFormInstance, SchemeRecord } from './types';

const props = defineProps<{
  person: PayeeRecord | null;
  scheme: SchemeRecord;
}>();

const hostRef = ref<HTMLElement | null>(null);

const fields: SchemaField[] = [
  { id: 'name', label: '收款人姓名', type: 'text' },
  {
    id: 'personnel_id',
    label: String(props.scheme.definition.effective_settings['payee.personnel_number_label'] || '人员编号'),
    type: 'text',
  },
  { id: 'contact', label: '联系方式', type: 'text' },
  {
    id: 'account_type',
    label: '账户类型',
    type: 'select',
    options: [
      { value: 'personal_bank', label: '个人银行账户' },
      { value: 'corporate_bank', label: '单位银行账户' },
      { value: 'none', label: '不使用账户' },
    ],
  },
  { id: 'bank_name', label: '开户行', type: 'text' },
  { id: 'account_number', label: '账号', type: 'text' },
];

const form: SchemaFormInstance = SchemaForm.create({
  fields,
  values: props.person ? { ...props.person } : { account_type: 'personal_bank' },
});

const typeSelect = form.root.querySelector('select') as HTMLSelectElement | null;
if (typeSelect) {
  const syncRows = () => {
    const rows = form.root.querySelectorAll('.form-row');
    for (const key of ['bank_name', 'account_number']) {
      const index = fields.findIndex((f) => f.id === key);
      const row = rows[index] as HTMLElement | undefined;
      if (row) row.hidden = typeSelect.value === 'none';
    }
  };
  typeSelect.onchange = syncRows;
  syncRows();
}

onMounted(() => {
  if (hostRef.value) hostRef.value.replaceChildren(form.root);
});

defineExpose({
  values: () => form.values(),
  errors: (e: unknown) => form.errors(e),
});
</script>

<template>
  <div ref="hostRef"></div>
</template>
