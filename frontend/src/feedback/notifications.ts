import { reactive } from 'vue';

export interface Notice {
  id: number;
  text: string;
  kind: string;
  duration?: number;
  progress?: { done: number; total: number };
  cancel?: () => void;
  cancelling?: boolean;
}

let sequence = 0;
export const notices = reactive<Notice[]>([]);

export function dismiss(id: number) {
  const index = notices.findIndex(item => item.id === id);
  if (index >= 0) notices.splice(index, 1);
}

export function notify(text: string, kind: string, duration: number) {
  notices.push({ id: ++sequence, text, kind, duration });
}

export function beginTask(text: string) {
  const task = reactive<Notice>({ id: ++sequence, text, kind: 'working' });
  notices.push(task);
  return {
    update(next: string) { task.text = next; },
    fraction(done: number, total: number) {
      task.progress = { done, total: Math.max(1, total) };
    },
    cancelable(callback?: () => void) {
      task.cancel = callback;
      task.cancelling = false;
    },
    close() { dismiss(task.id); },
  };
}
