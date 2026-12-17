import { hoverRelation } from './palmMath';
import type { PalmPose } from './palmMath';

export type FSMState = 'IDLE' | 'CHARGING' | 'ACTIVE' | 'DISMISSING';
export type GestureMode = 'two-hand' | 'one-hand';

/** Thresholds and timers from CLAUDE.md "Gesture Contract". */
export const GESTURE = {
  OPEN_THRESHOLD: 1.35,
  FIST_THRESHOLD: 0.85,
  TWO_HAND: {
    /** Hand B height above Hand A's palm, along A's normal, × A.palmWidth. */
    MIN_ABOVE: 0.6,
    MAX_ABOVE: 1.8,
    /**
     * Not in CLAUDE.md: max sideways offset of B from A's normal axis
     * (× palmWidth) so a hand merely "somewhere in the slab" doesn't count.
     */
    MAX_LATERAL: 1.5,
    HOLD_MS: 250,
    CHARGE_MS: 650,
  },
  ONE_HAND: {
    HOLD_MS: 180,
    CHARGE_MS: 350,
  },
  DISMISS_HOLD_MS: 100,
  DISMISS_MS: 250,
} as const;

export interface FSMHand extends PalmPose {
  id: number;
  active: boolean;
  openness: number;
}

type Listener = (state: FSMState) => void;

/**
 * IDLE -> CHARGING -> ACTIVE -> DISMISSING -> IDLE.
 *
 * Choices for cases CLAUDE.md leaves open:
 * - Fist (< 0.85 for 100 ms) during CHARGING also dismisses.
 * - Anchor hand lost beyond the 200 ms grace window during CHARGING/ACTIVE
 *   -> DISMISSING (the effect collapses where it was last seen).
 * - Mode switch at any time -> IDLE immediately.
 * - Re-arm: after returning to IDLE the spawn condition must first be seen
 *   false, so a hand that stays open cannot instantly re-spawn.
 */
export class RasenganFSM {
  state: FSMState = 'IDLE';
  mode: GestureMode = 'two-hand';
  /** Hand the effect is locked to (CHARGING/ACTIVE/DISMISSING), else -1. */
  anchorId = -1;
  /** 0..1 within CHARGING or DISMISSING; 1 while ACTIVE; 0 in IDLE. */
  progress = 0;
  /** 0..1 progress of the spawn hold timer while IDLE (debug/HUD). */
  holdProgress = 0;
  stateStartMs = 0;

  private armed = true;
  private holdId = -1;
  private holdStartMs = 0;
  private fistStartMs = -1;
  private readonly rel = { along: 0, lateral: 0 };
  private readonly listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setMode(mode: GestureMode, now: number): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.reset(now);
  }

  /** Hard reset to IDLE (mode switch, camera flip). Requires re-arm. */
  reset(now: number): void {
    this.armed = false;
    this.holdId = -1;
    this.holdProgress = 0;
    this.enter('IDLE', now);
  }

  update(now: number, hands: readonly FSMHand[]): void {
    switch (this.state) {
      case 'IDLE':
        this.updateIdle(now, hands);
        break;
      case 'CHARGING':
      case 'ACTIVE': {
        const anchor = this.findHand(hands, this.anchorId);
        if (!anchor || this.fistHeld(now, anchor)) {
          this.enter('DISMISSING', now);
          break;
        }
        if (this.state === 'CHARGING') {
          const charge = this.mode === 'two-hand' ? GESTURE.TWO_HAND.CHARGE_MS : GESTURE.ONE_HAND.CHARGE_MS;
          this.progress = Math.min((now - this.stateStartMs) / charge, 1);
          if (this.progress >= 1) this.enter('ACTIVE', now);
        }
        break;
      }
      case 'DISMISSING':
        this.progress = Math.min((now - this.stateStartMs) / GESTURE.DISMISS_MS, 1);
        if (this.progress >= 1) {
          this.armed = false;
          this.enter('IDLE', now);
        }
        break;
    }
  }

  private updateIdle(now: number, hands: readonly FSMHand[]): void {
    const candidate = this.mode === 'two-hand' ? this.twoHandCandidate(hands) : this.oneHandCandidate(hands);
    if (!this.armed) {
      if (candidate < 0) this.armed = true;
      this.holdProgress = 0;
      return;
    }
    if (candidate < 0) {
      this.holdId = -1;
      this.holdProgress = 0;
      return;
    }
    if (candidate !== this.holdId) {
      this.holdId = candidate;
      this.holdStartMs = now;
    }
    const hold = this.mode === 'two-hand' ? GESTURE.TWO_HAND.HOLD_MS : GESTURE.ONE_HAND.HOLD_MS;
    this.holdProgress = Math.min((now - this.holdStartMs) / hold, 1);
    if (now - this.holdStartMs >= hold) {
      this.anchorId = candidate;
      this.holdId = -1;
      this.holdProgress = 0;
      this.enter('CHARGING', now);
    }
  }

  /** Id of an open hand A with another hand B hovering over its palm, else -1. */
  private twoHandCandidate(hands: readonly FSMHand[]): number {
    const T = GESTURE.TWO_HAND;
    let best = -1;
    let bestOpen = 0;
    for (let i = 0; i < hands.length; i++) {
      const a = hands[i];
      if (!a.active || a.openness <= GESTURE.OPEN_THRESHOLD) continue;
      for (let j = 0; j < hands.length; j++) {
        const b = hands[j];
        if (j === i || !b.active) continue;
        hoverRelation(a, b, this.rel);
        if (
          this.rel.along >= T.MIN_ABOVE &&
          this.rel.along <= T.MAX_ABOVE &&
          this.rel.lateral <= T.MAX_LATERAL &&
          a.openness > bestOpen
        ) {
          best = a.id;
          bestOpen = a.openness;
        }
      }
    }
    return best;
  }

  /** Id of the most open hand above the open threshold, else -1. */
  private oneHandCandidate(hands: readonly FSMHand[]): number {
    let best = -1;
    let bestOpen: number = GESTURE.OPEN_THRESHOLD;
    for (let i = 0; i < hands.length; i++) {
      const h = hands[i];
      if (h.active && h.openness > bestOpen) {
        best = h.id;
        bestOpen = h.openness;
      }
    }
    return best;
  }

  private fistHeld(now: number, anchor: FSMHand): boolean {
    if (anchor.openness >= GESTURE.FIST_THRESHOLD) {
      this.fistStartMs = -1;
      return false;
    }
    if (this.fistStartMs < 0) this.fistStartMs = now;
    return now - this.fistStartMs >= GESTURE.DISMISS_HOLD_MS;
  }

  private findHand(hands: readonly FSMHand[], id: number): FSMHand | null {
    for (let i = 0; i < hands.length; i++) {
      if (hands[i].active && hands[i].id === id) return hands[i];
    }
    return null;
  }

  private enter(state: FSMState, now: number): void {
    const changed = state !== this.state;
    this.state = state;
    this.stateStartMs = now;
    this.fistStartMs = -1;
    this.progress = state === 'ACTIVE' ? 1 : 0;
    if (state === 'IDLE') this.anchorId = -1;
    if (changed) for (const fn of this.listeners) fn(state);
  }
}
