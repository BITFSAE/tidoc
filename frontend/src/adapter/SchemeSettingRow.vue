<script setup lang="ts">
export interface SettingRowModel {
  key: string;
  label: string;
  help: string;
  locked: boolean;
  baseline: unknown;
  initial: unknown;
  kind: 'select' | 'boolean' | 'multiselect' | 'tags' | 'text';
  options?: Array<{ value: string; label: string }>;
  placeholder?: string;
  stacked: boolean;
  rawValue: unknown;
}

defineProps<{
  item: SettingRowModel;
  dirty: boolean;
  custom: boolean;
}>();

const emit = defineEmits<{
  reset: [];
  'update:rawValue': [value: unknown];
  toggleMultiselect: [value: string, checked: boolean];
}>();
</script>

<template>
  <div
    :class="[
      'settings-row',
      {
        'is-locked': item.locked,
        'is-stacked': item.stacked,
        'is-dirty': dirty,
      },
    ]"
  >
    <div class="settings-row-copy">
      <b>
        {{ item.label }}
        <small v-if="item.locked" class="setting-flag">方案固定</small>
        <small class="setting-flag is-changed" :hidden="!custom">已自定义</small>
        <button type="button" class="link-btn" :hidden="!custom" @click="emit('reset')">
          恢复默认
        </button>
      </b>
      <span>{{ item.help }}</span>
    </div>
    <div class="settings-row-control">
      <span v-if="item.kind === 'select'" style="display: contents">
        <select
          :value="String(item.rawValue ?? '')"
          class="settings-select"
          :aria-label="item.label"
          :disabled="item.locked"
          @change="emit('update:rawValue', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="opt in item.options" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </option>
        </select>
      </span>
      <label v-else-if="item.kind === 'boolean'" class="switch-line">
        <input
          type="checkbox"
          role="switch"
          :checked="item.rawValue === true"
          :aria-label="item.label"
          :disabled="item.locked"
          @change="emit('update:rawValue', ($event.target as HTMLInputElement).checked)"
        />
        <span>{{ item.rawValue ? '已开启' : '已关闭' }}</span>
      </label>
      <div
        v-else-if="item.kind === 'multiselect'"
        class="chip-group"
        role="group"
        :aria-label="item.label"
      >
        <label
          v-for="opt in item.options"
          :key="opt.value"
          :class="[
            'chip-check',
            {
              'is-on': ((item.rawValue as string[]) || []).includes(opt.value),
              'is-disabled': item.locked,
            },
          ]"
        >
          <input
            type="checkbox"
            :value="opt.value"
            :checked="((item.rawValue as string[]) || []).includes(opt.value)"
            :disabled="item.locked"
            @change="
              emit('toggleMultiselect', opt.value, ($event.target as HTMLInputElement).checked)
            "
          />
          {{ opt.label }}
        </label>
      </div>
      <input
        v-else
        type="text"
        :value="String(item.rawValue ?? '')"
        :class="item.kind === 'tags' ? 'settings-input wide' : 'settings-input'"
        :aria-label="item.label"
        :placeholder="item.placeholder || undefined"
        :disabled="item.locked"
        @input="emit('update:rawValue', ($event.target as HTMLInputElement).value)"
      />
    </div>
  </div>
</template>
