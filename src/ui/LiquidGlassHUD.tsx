import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { ARSession } from '../arSession';
import { GESTURE } from '../gesture/rasenganFSM';
import type { FSMState, GestureMode } from '../gesture/rasenganFSM';

interface Props {
  session: ARSession | null;
  mode: GestureMode;
  onModeChange: (mode: GestureMode) => void;
  onFlip: () => void;
  flipping: boolean;
  debugOpen: boolean;
  onToggleDebug: () => void;
}

const MODES: { value: GestureMode; label: string }[] = [
  { value: 'two-hand', label: '2-Hand' },
  { value: 'one-hand', label: '1-Hand' },
];

export function LiquidGlassHUD({
  session,
  mode,
  onModeChange,
  onFlip,
  flipping,
  debugOpen,
  onToggleDebug,
}: Props) {
  const activeIndex = MODES.findIndex((m) => m.value === mode);

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      {/* Top-right controls */}
      <div className="pointer-events-auto absolute right-[calc(env(safe-area-inset-right)+14px)] top-[calc(env(safe-area-inset-top)+14px)] flex flex-col items-end gap-2.5">
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onToggleDebug}
            aria-pressed={debugOpen}
            aria-label="Toggle debug info"
            className={`glass glass-press flex h-11 items-center rounded-full px-4 text-[13px] font-semibold tracking-wide ${
              debugOpen ? 'text-[#00d4ff]' : 'text-white'
            }`}
          >
            Debug
          </button>
          <button
            type="button"
            onClick={onFlip}
            disabled={flipping}
            aria-label="Flip camera"
            className="glass glass-press flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-50"
          >
            <FlipIcon />
          </button>
        </div>
        {debugOpen && session && <DebugPill session={session} />}
      </div>

      <StatusToast session={session} />

      {/* Bottom-centre mode switch */}
      <div className="pointer-events-auto absolute bottom-[calc(env(safe-area-inset-bottom)+22px)] left-1/2 -translate-x-1/2">
        <div role="radiogroup" aria-label="Gesture mode" className="glass relative flex rounded-full p-1">
          <span
            aria-hidden
            className="seg-thumb absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full"
            style={{ transform: `translateX(${activeIndex * 100}%)` }}
          />
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={m.value === mode}
              onClick={() => onModeChange(m.value)}
              className={`relative z-10 h-11 w-[104px] rounded-full text-[15px] font-semibold transition-colors ${
                m.value === mode ? 'text-white' : 'text-white/60'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const STATE_COLOR: Record<FSMState, string> = {
  IDLE: 'text-white/70',
  CHARGING: 'text-[#ffb020]',
  ACTIVE: 'text-[#00d4ff]',
  DISMISSING: 'text-[#ff3b7f]',
};

function useSessionStats(session: ARSession) {
  useSyncExternalStore(session.subscribe, session.getVersion);
  return session.stats;
}

function DebugPill({ session }: { session: ARSession }) {
  const s = useSessionStats(session);
  return (
    <div className="glass min-w-[188px] rounded-[20px] px-4 py-3 font-mono text-[12px] leading-[1.55] tabular-nums text-shadow-soft">
      <Row label="render" value={`${s.fps.toFixed(0)} fps`} />
      <Row label="infer" value={`${s.inferenceFps.toFixed(0)} fps`} />
      <Row label="state" value={s.state} valueClass={`font-semibold ${STATE_COLOR[s.state]}`} />
      <Row
        label="open"
        value={
          <>
            <Openness v={s.openness[0]} anchor={s.anchorSlot === 0} />
            <span className="text-white/35"> · </span>
            <Openness v={s.openness[1]} anchor={s.anchorSlot === 1} />
          </>
        }
      />
      <div className="mt-1 text-[10.5px] text-white/45">
        {s.backend} · {s.delegate} · gyro {s.gyro ? 'on' : 'off'}
      </div>
      <div className="text-[10.5px] text-white/45">model {s.model}</div>
      <div className="text-[10.5px] text-white/45">
        open &gt;{GESTURE.OPEN_THRESHOLD} · fist &lt;{GESTURE.FIST_THRESHOLD}
      </div>
    </div>
  );
}

function Row({ label, value, valueClass = '' }: { label: string; value: ReactNode; valueClass?: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-white/50">{label}</span>
      <span className={valueClass}>{value}</span>
    </div>
  );
}

function Openness({ v, anchor }: { v: number; anchor: boolean }) {
  if (Number.isNaN(v)) return <span className="text-white/35">—</span>;
  const cls =
    v > GESTURE.OPEN_THRESHOLD ? 'text-[#5dff9e]' : v < GESTURE.FIST_THRESHOLD ? 'text-[#ff6b6b]' : 'text-white';
  return (
    <span className={`${cls} ${anchor ? 'underline decoration-[#00d4ff] underline-offset-2' : ''}`}>
      {v.toFixed(2)}
    </span>
  );
}

function StatusToast({ session }: { session: ARSession | null }) {
  const version = useSyncExternalStore(session?.subscribe ?? noopSubscribe, session?.getVersion ?? zero);
  void version;
  if (!session || session.stats.status === 'running') return null;
  const text = session.stats.status === 'error' ? session.stats.error || 'Something went wrong.' : 'Loading hand model…';
  return (
    <div className="absolute left-1/2 top-[calc(env(safe-area-inset-top)+14px)] -translate-x-1/2">
      <div
        className={`glass rounded-full px-4 py-2.5 text-[13px] font-medium ${
          session.stats.status === 'error' ? 'text-[#ff8a8a]' : 'text-white/85'
        }`}
        role="status"
      >
        {text}
      </div>
    </div>
  );
}

const noopSubscribe = () => () => {};
const zero = () => 0;

function FlipIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" />
      <path d="M9.2 12.2a3 3 0 0 1 5.3-1.2l.6.8" />
      <path d="M15.4 10v1.9h-1.9" />
      <path d="M14.8 14.8a3 3 0 0 1-5.3 1.2l-.6-.8" />
      <path d="M8.6 17v-1.9h1.9" />
    </svg>
  );
}
