import type { Step } from './model.ts';

// Legacy recipes get identifiers from their original order when first edited.
export function stepId(step: Step, index: number) {
  return step.id ?? 'legacy-' + index;
}

export function resumeStep(steps: Step[], index: number, id?: string) {
  const match = id === undefined ? -1 : steps.findIndex((step, position) => stepId(step, position) === id);
  return match >= 0 ? match : Math.max(0, Math.min(index, steps.length - 1));
}

export function timerStep(steps: Step[], key: string) {
  return /^\d+$/.test(key) ? Number(key) : steps.findIndex((step, index) => stepId(step, index) === key);
}
