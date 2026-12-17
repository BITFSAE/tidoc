<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import SelectField from '../select/SelectField.vue';
import type { SelectOptionItem } from '../select/types';
import { bindleBatchOptionLabel } from './helpers';
import type {
  BindleBatchDestMode,
  BindleBatchRecord,
  SchemeRecord,
} from './types';

const props = withDefaults(
  defineProps<{
    schemes: SchemeRecord[];
    schemeId: string;
    schemeDisabled?: boolean;
    batches: BindleBatchRecord[];
    tags: string[];
    destMode: BindleBatchDestMode;
    batchId: string;
    newBatchName: string;
    moveExisting: boolean;
    tag: string;
    disabled?: boolean;
    showMoveExisting?: boolean;
    showArchivedWarn?: boolean;
    noneHintText: string;
    batchRadioName: string;
    newBatchInputId: string;
    noneHintId: string;
    moveCheckboxId: string;
    moveTitle: string;
    tagInputId: string;
    tagDatalistId: string;
    existingSegId?: string;
    moveRowId?: string;
    optionsId?: string;
  }>(),
  {
    schemeDisabled: false,
    disabled: false,
    showMoveExisting: true,
    showArchivedWarn: false,
    existingSegId: undefined,
    moveRowId: undefined,
    optionsId: undefined,
  },
);

const emit = defineEmits<{
  changeScheme: [schemeId: string, resetSelect: () => void];
  'update:destMode': [mode: BindleBatchDestMode];
  'update:batchId': [batchId: string];
  'update:newBatchName': [name: string];
  'update:moveExisting': [move: boolean];
  'update:tag': [tag: string];
  newBatchInput: [];
}>();

const batchSelectRef = ref<InstanceType<typeof SelectField> | null>(null);
const newBatchInputRef = ref<HTMLInputElement | null>(null);
const schemeModel = ref(props.schemeId);

watch(
  () => props.schemeId,
  (value) => {
    schemeModel.value = value;
  },
);

const hasSchemeChooser = computed(() => props.schemes.length > 1);
const schemeOptions = computed<SelectOptionItem[]>(() =>
  props.schemes.map((scheme) => ({
    value: scheme.id,
    label: scheme.name,
  })),
);
const batchOptions = computed<SelectOptionItem[]>(() =>
  props.batches.map((b) => ({
    value: b.id,
    label: bindleBatchOptionLabel(b),
  })),
);
const batchModel = computed({
  get: () => props.batchId,
  set: (value: string) => emit('update:batchId', value),
});
const selectedBatchArchived = computed(() => {
  if (!props.showArchivedWarn || props.destMode !== 'existing') return false;
  return Boolean(props.batches.find((b) => b.id === props.batchId)?.archived);
});

function onSchemeSelectChange(nextValue: string): void {
  const previous = props.schemeId;
  emit('changeScheme', nextValue, () => {
    schemeModel.value = previous;
  });
}

function onNewBatchNameInput(event: Event): void {
  emit('update:newBatchName', (event.target as HTMLInputElement).value);
  emit('newBatchInput');
}

watch(
  () => props.destMode,
  async (mode) => {
    if (mode === 'none' && props.moveExisting) {
      emit('update:moveExisting', false);
    }
    if (mode === 'new') {
      await nextTick();
      newBatchInputRef.value?.focus();
    }
  },
);

function focusBatchSelect(): void {
  batchSelectRef.value?.focus();
}

function focusNewBatchInput(): void {
  newBatchInputRef.value?.focus();
}

defineExpose({ focusBatchSelect, focusNewBatchInput });
</script>

<template>
  <div
    class="bindle-import-options"
    :class="{ 'has-scheme': hasSchemeChooser }"
    :id="optionsId"
  >
    <div v-if="hasSchemeChooser" class="bindle-scheme-option">
      <label class="form-row">
        报账方案
        <SelectField
          v-model="schemeModel"
          data-import-scheme
          aria-label="报账方案"
          :options="schemeOptions"
          :disabled="disabled || schemeDisabled"
          block
          @change="onSchemeSelectChange"
        />
      </label>
    </div>

    <div class="form-row bindle-batch-option">
      <label>报账批次</label>
      <div class="bindle-batch-fields">
        <div class="bindle-segments" role="radiogroup" aria-label="报账批次">
          <label>
            <input
              type="radio"
              :name="batchRadioName"
              value="none"
              :checked="destMode === 'none'"
              :disabled="disabled"
              @change="emit('update:destMode', 'none')"
            />
            <span>不加入</span>
          </label>
          <label
            :id="existingSegId"
            :class="{ disabled: !batches.length }"
          >
            <input
              type="radio"
              :name="batchRadioName"
              value="existing"
              :checked="destMode === 'existing'"
              :disabled="disabled || !batches.length"
              @change="emit('update:destMode', 'existing')"
            />
            <span>已有批次</span>
          </label>
          <label>
            <input
              type="radio"
              :name="batchRadioName"
              value="new"
              :checked="destMode === 'new'"
              :disabled="disabled"
              @change="emit('update:destMode', 'new')"
            />
            <span>新建批次</span>
          </label>
        </div>
        <SelectField
          id="bindleBatchSelect"
          ref="batchSelectRef"
          v-model="batchModel"
          :options="batchOptions"
          :hidden="destMode !== 'existing'"
          aria-label="选择已有批次"
          :disabled="disabled"
          block
        />
        <input
          :id="newBatchInputId"
          ref="newBatchInputRef"
          :class="{ hidden: destMode !== 'new' }"
          aria-label="新批次名称"
          placeholder="输入新批次名称"
          :value="newBatchName"
          :disabled="disabled"
          @input="onNewBatchNameInput"
        />
        <span
          class="bindle-batch-none-hint"
          :class="{ hidden: destMode !== 'none' }"
          :id="noneHintId"
        >
          {{ noneHintText }}
        </span>
      </div>
      <label
        v-if="showMoveExisting"
        class="bindle-move-option"
        :id="moveRowId"
        :hidden="destMode === 'none'"
        :title="moveTitle"
      >
        <input
          type="checkbox"
          :id="moveCheckboxId"
          :checked="moveExisting"
          :disabled="disabled"
          @change="emit('update:moveExisting', ($event.target as HTMLInputElement).checked)"
        />
        已有条目也移入此批次
      </label>
      <p
        v-if="showArchivedWarn"
        class="bindle-batch-archived-warn"
        :class="{ hidden: !selectedBatchArchived }"
        id="bindleBatchArchivedWarn"
      >
        所选批次已归档，可在「已归档」查看。
      </p>
    </div>

    <div class="form-row bindle-tag-option">
      <label :for="tagInputId">统一标签</label>
      <input
        :id="tagInputId"
        :list="tagDatalistId"
        :value="tag"
        :disabled="disabled"
        placeholder="选择或输入标签（可选）"
        @input="emit('update:tag', ($event.target as HTMLInputElement).value)"
      />
      <datalist :id="tagDatalistId">
        <option v-for="t in tags" :key="t" :value="t"></option>
      </datalist>
    </div>
  </div>
</template>
