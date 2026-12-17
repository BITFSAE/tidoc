/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

interface Window {
  ActiveBindleBatch?: import('./src/bindle/types').ActiveBindleBatchHandle | null;
  handleSecondaryLaunch?: () => void;
}
