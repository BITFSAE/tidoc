<script setup lang="ts">
import { ref } from 'vue';
import { Api } from '../api';
import { preferenceState } from '../workspace/state';
import {
  animateAppearance, applyPalette, applyTheme, paletteValue, PALETTES, PALETTE_KEY, THEME_KEY, toast,
} from '../workspace/common';

const modes = [
  { id: 'system', name: '跟随系统' },
  { id: 'light', name: '浅色' },
  { id: 'dark', name: '深色' },
] as const;
const tones = ['light', 'dark'] as const;
const saving = ref(false);

async function choose(key: string, value: string, event: MouseEvent) {
  const isMode = key === THEME_KEY;
  const previous = isMode ? preferenceState.themeMode : paletteValue();
  if (saving.value || previous === value) return;
  const apply = (next: string) => isMode ? applyTheme(next, { persist: true }) : applyPalette(next, true);
  saving.value = true;
  try {
    const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const [light, dark = light] = value.split(':');
    if (!isMode && preferenceState.palettes[current] === (current === 'dark' ? dark : light)) {
      apply(value);
    } else {
      await animateAppearance(() => apply(value), event.currentTarget as Element);
    }
    await Api.setAppPreference(key, value);
  } catch (error) {
    apply(previous);
    toast(`外观保存失败，已恢复原设置。请重试。 ${(error as Error).message}`, 'err');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="appearance" :aria-busy="saving">
    <fieldset>
      <legend>配色模式</legend>
      <div class="appearance-grid">
        <button v-for="mode in modes" :key="mode.id" type="button" class="appearance-option"
          :data-mode="mode.id" :aria-pressed="preferenceState.themeMode === mode.id"
          :aria-disabled="saving" @click="choose(THEME_KEY, mode.id, $event)">
          <span class="appearance-preview" aria-hidden="true">
            <span v-for="tone in mode.id === 'system' ? tones : [mode.id]" :key="tone"
              class="appearance-tone mini-workspace" :data-theme="tone" :data-palette="preferenceState.palettes[tone]">
              <span class="mini-bar"><i/><i/><i/></span>
              <span class="mini-folders"><i/><i/><i/></span>
              <span class="mini-entries"><i/><i/><i/></span>
            </span>
          </span>
          {{ mode.name }}
        </button>
      </div>
    </fieldset>
    <fieldset>
      <legend>主题 <small>点色球单独设置浅色或深色，点名称同时应用</small></legend>
      <div class="appearance-grid palette-grid">
        <div v-for="palette in PALETTES" :key="palette.id" class="palette-card">
          <button type="button" class="appearance-option" :data-preset="palette.id"
            :aria-label="palette.name + '，同时用于浅色和深色模式'" :aria-pressed="paletteValue() === palette.id"
            :aria-disabled="saving" @click="choose(PALETTE_KEY, palette.id, $event)">
            {{ palette.name }}
          </button>
          <div class="palette-pair">
            <button v-for="tone in tones" :key="tone" type="button" class="palette-choice"
              :title="tone === 'light' ? '仅用于浅色模式' : '仅用于深色模式'"
              :aria-label="palette.name + (tone === 'light' ? '，仅用于浅色模式' : '，仅用于深色模式')"
              :aria-pressed="preferenceState.palettes[tone] === palette.id" :aria-disabled="saving"
              @click="choose(PALETTE_KEY, paletteValue({ ...preferenceState.palettes, [tone]: palette.id }), $event)">
              <span class="appearance-tone palette-orb" :data-theme="tone" :data-palette="palette.id"/>
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path v-if="tone === 'dark'" d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>
                <template v-else>
                  <circle cx="12" cy="12" r="4"/>
                  <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/>
                </template>
              </svg>
            </button>
          </div>
        </div>
      </div>
    </fieldset>
  </div>
</template>
