import type { Stage } from '../render/stage';

export interface PlayerSnapshot {
  time: number;
  duration: number;
  playing: boolean;
  speed: number;
  loop: boolean;
}

export const SPEEDS = [0.5, 1, 1.5, 2] as const;

/** Drives the stage clock. Lives outside React so playback does not re-render the editor. */
class Player {
  private stage: Stage | null = null;
  private snapshot: PlayerSnapshot = { time: 0, duration: 1, playing: false, speed: 1, loop: true };
  private listeners = new Set<() => void>();
  private raf = 0;
  private last = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): PlayerSnapshot => this.snapshot;

  private update(patch: Partial<PlayerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  attach(stage: Stage | null): void {
    this.stage = stage;
    if (stage) {
      this.update({ duration: stage.duration, time: Math.min(this.snapshot.time, stage.duration) });
      stage.seek(this.snapshot.time);
    }
  }

  setDuration(duration: number): void {
    if (duration === this.snapshot.duration) return;
    this.update({ duration, time: Math.min(this.snapshot.time, duration) });
  }

  play(): void {
    if (this.snapshot.playing) return;
    const restart = this.snapshot.time >= this.snapshot.duration - 0.01;
    this.update({ playing: true, time: restart ? 0 : this.snapshot.time });
    this.last = performance.now();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
  }

  pause(): void {
    cancelAnimationFrame(this.raf);
    if (this.snapshot.playing) this.update({ playing: false });
  }

  toggle(): void {
    if (this.snapshot.playing) this.pause();
    else this.play();
  }

  seek(time: number): void {
    const clamped = Math.min(this.snapshot.duration, Math.max(0, time));
    this.update({ time: clamped });
    this.stage?.seek(clamped);
  }

  restart(): void {
    this.seek(0);
    this.play();
  }

  setSpeed(speed: number): void {
    this.update({ speed });
  }

  setLoop(loop: boolean): void {
    this.update({ loop });
  }

  private tick = (now: number): void => {
    if (!this.snapshot.playing) return;
    this.raf = requestAnimationFrame(this.tick);
    // A background tab can leave seconds between frames, so one step is capped. The cap is loose
    // enough that a slow device still plays at the right speed, just with fewer frames.
    const dt = Math.min(0.25, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.stage?.isExporting) return;
    let time = this.snapshot.time + dt * this.snapshot.speed;
    if (time >= this.snapshot.duration) {
      if (this.snapshot.loop) time = 0;
      else {
        this.update({ time: this.snapshot.duration, playing: false });
        this.stage?.seek(this.snapshot.duration);
        cancelAnimationFrame(this.raf);
        return;
      }
    }
    this.update({ time });
    this.stage?.seek(time);
  };
}

export const player = new Player();
