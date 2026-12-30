/**
 * The Final review stage split by whose turn it is. Client-safe.
 */

import {
  APPLICATION_STAGE,
  type FinalStep,
  type JobApplication,
} from '@/models/hiring';

/** In the order the board shows them; people start in the first. */
export const FINAL_STEPS: Array<{
  value: FinalStep;
  label: string;
  icon: string;
  hint: string;
  color: string;
}> = [
  {
    value: 'HR',
    label: 'HR to review',
    icon: 'edit_note',
    hint: 'Interviewed. Add the scorecard or notes, then pass them to the CEO.',
    color: '#0ea5e9',
  },
  {
    value: 'CEO',
    label: 'CEO to decide',
    icon: 'hourglass_top',
    hint: 'The CEO has everything and it’s their call.',
    color: '#d946ef',
  },
  {
    value: 'HOLD',
    label: 'On hold',
    icon: 'pause_circle',
    hint: 'A good candidate kept as a backup, or the role is paused.',
    color: '#f59e0b',
  },
];

export const isFinalStep = (value: unknown): value is FinalStep =>
  FINAL_STEPS.some((s) => s.value === value);

export const finalStepMeta = (step: FinalStep) =>
  FINAL_STEPS.find((s) => s.value === step) ?? FINAL_STEPS[0];

/** Which section of Final review they're in, or null outside that stage. */
export const finalStepOf = (
  a: Pick<JobApplication, 'stage' | 'finalStep'>,
): FinalStep | null =>
  a.stage === APPLICATION_STAGE.FINAL_REVIEW
    ? (a.finalStep ?? FINAL_STEPS[0].value)
    : null;

/** When they got to their section of Final review; null outside that stage. */
export const finalStepSince = (
  a: Pick<JobApplication, 'stage' | 'finalStep' | 'finalStepAt' | 'history'>,
): string | null => {
  if (a.stage !== APPLICATION_STAGE.FINAL_REVIEW) return null;
  if (a.finalStep && a.finalStepAt) return a.finalStepAt;
  const moves = (a.history ?? []).filter(
    (e) =>
      e.type === 'STAGE_CHANGED' && e.to === APPLICATION_STAGE.FINAL_REVIEW,
  );
  return moves[moves.length - 1]?.at ?? null;
};
