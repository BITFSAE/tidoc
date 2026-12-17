<script setup lang="ts">
import { computed, ref } from 'vue';
import SchemaFormView from '../schema/SchemaFormView.vue';
import type { SchemaFormExposed } from '../schema/types';
import type { PayeeRecord, SchemaDescription, SchemaField, SchemeRecord } from './types';

const props = defineProps<{
  person: PayeeRecord | null;
  scheme: SchemeRecord;
}>();

const formRef = ref<SchemaFormExposed | null>(null);
const accountType = ref<string>(
  props.person ? String(props.person.account_type || '') : 'personal_bank',
);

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

const description: SchemaDescription = {
  fields,
  values: props.person ? { ...props.person } : { account_type: 'personal_bank' },
};

const hiddenOverrides = computed<Record<string, boolean>>(() => {
  const hideBank = accountType.value === 'none';
  return { bank_name: hideBank, account_number: hideBank };
});

function onFormChange(values: Record<string, unknown>): void {
  accountType.value = String(values.account_type ?? '');
}

defineExpose({
  values: () => formRef.value?.values() || {},
  errors: (e: unknown) => formRef.value?.errors(e),
});
</script>

<template>
  <SchemaFormView
    ref="formRef"
    :description="description"
    :hidden-overrides="hiddenOverrides"
    @change="onFormChange"
  />
</template>
