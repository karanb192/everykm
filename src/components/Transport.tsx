import { Pause, Play, Repeat, RotateCcw } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { formatClock } from '../engine';
import { SPEEDS, player } from '../lib/player';
import { IconButton, cx } from './ui';

export function Transport() {
  const { time, duration, playing, speed, loop } = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const percent = duration > 0 ? (time / duration) * 100 : 0;
  return (
    <div className="flex shrink-0 items-center gap-1.5 px-3 py-2 lg:gap-2 lg:px-5" data-transport>
      <button
        type="button"
        aria-label={playing ? 'Pause' : 'Play'}
        title={playing ? 'Pause (Space)' : 'Play (Space)'}
        onClick={() => player.toggle()}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-zinc-900 shadow transition hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
      >
        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
      </button>
      <IconButton label="Restart" onClick={() => player.restart()}>
        <RotateCcw size={16} />
      </IconButton>
      <input
        type="range"
        aria-label="Timeline"
        className="rr-range min-w-0 flex-1"
        style={{ ['--p' as string]: `${percent}%` }}
        min={0}
        max={duration}
        step={0.01}
        value={time}
        onChange={(e) => player.seek(Number(e.target.value))}
      />
      <span className="w-[86px] shrink-0 text-right text-[11px] tabular-nums text-zinc-400 sm:w-[96px] sm:text-xs" data-clock>
        {formatClock(time)} / {formatClock(duration)}
      </span>
      <IconButton label={loop ? 'Loop is on' : 'Loop is off'} active={loop} onClick={() => player.setLoop(!loop)}>
        <Repeat size={15} />
      </IconButton>
      <div role="radiogroup" aria-label="Playback speed" className="hidden rounded-lg bg-white/6 p-0.5 sm:flex">
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={s === speed}
            onClick={() => player.setSpeed(s)}
            className={cx('h-7 rounded-md px-1.5 text-[11px] font-medium tabular-nums transition', s === speed ? 'bg-white text-zinc-900' : 'text-zinc-400 hover:text-white')}
          >
            {s}×
          </button>
        ))}
      </div>
      <select
        aria-label="Playback speed"
        value={speed}
        onChange={(e) => player.setSpeed(Number(e.target.value))}
        className="h-8 rounded-lg border border-white/10 bg-zinc-900 px-1 text-xs tabular-nums text-zinc-200 sm:hidden"
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s}>
            {s}×
          </option>
        ))}
      </select>
    </div>
  );
}
