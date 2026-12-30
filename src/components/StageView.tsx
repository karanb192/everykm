import { MapPinPlus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EXPORT_SIZES, MAP_SCALE } from '../engine';
import { countryName } from '../lib/places';
import { player } from '../lib/player';
import { assets, runtime } from '../lib/runtime';
import { useStore } from '../lib/store';
import { Stage } from '../render/stage';

/** Hosts the stage and scales it to fit the available space while keeping the chosen aspect ratio. */
export function StageView() {
  const project = useStore((s) => s.project);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ width: 0, height: 0, scale: 1 });
  const [failure, setFailure] = useState('');
  const aspect = project.settings.aspect;
  const hasRoute = project.trips.some((t) => t.stops.length >= 2);

  useEffect(() => {
    const host = frame.current;
    if (!host) return;
    let stage: Stage;
    try {
      stage = new Stage(host, useStore.getState().project, { assets, countryName: (code) => countryName(code) ?? code });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'The map could not start.');
      return;
    }
    runtime.stage = stage;
    player.attach(stage);
    const { pauseAt } = useStore.getState();
    if (pauseAt === null) player.play();
    else player.seek(pauseAt * stage.duration);
    return () => {
      player.pause();
      player.attach(null);
      runtime.stage = null;
      stage.destroy();
    };
  }, []);

  useEffect(() => {
    const stage = runtime.stage;
    if (!stage) return;
    stage.setProject(project);
    player.setDuration(stage.duration);
    if (!player.getSnapshot().playing) stage.seek(player.getSnapshot().time);
  }, [project]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      const logical = { width: EXPORT_SIZES[aspect].width / MAP_SCALE, height: EXPORT_SIZES[aspect].height / MAP_SCALE };
      const availableW = element.clientWidth;
      const availableH = element.clientHeight;
      if (availableW <= 0 || availableH <= 0) return;
      const scale = Math.min(availableW / logical.width, availableH / logical.height);
      setFit({ width: logical.width * scale, height: logical.height * scale, scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [aspect]);

  useLayoutEffect(() => {
    const stage = runtime.stage;
    if (!stage || fit.scale <= 0) return;
    stage.element.style.transform = `scale(${fit.scale})`;
    stage.setDisplayScale(fit.scale);
  }, [fit.scale, aspect]);

  return (
    <div ref={box} className="relative flex min-h-0 flex-1 items-center justify-center">
      <div
        ref={frame}
        data-stage
        className="relative overflow-hidden rounded-2xl bg-black shadow-2xl shadow-black/70 ring-1 ring-white/12 transition-[width,height] duration-200"
        style={{ width: fit.width, height: fit.height }}
      />
      {!hasRoute && !failure && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="max-w-[240px] rounded-2xl bg-black/60 px-5 py-4 text-center backdrop-blur">
            <MapPinPlus className="mx-auto mb-2 text-cyan-300" size={26} />
            <p className="text-sm font-semibold text-white">Your map is empty</p>
            <p className="mt-1 text-xs text-zinc-300">Pick a preset, paste an itinerary, or add a trip with two stops.</p>
          </div>
        </div>
      )}
      {failure && (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div className="max-w-sm rounded-2xl border border-rose-400/30 bg-rose-950/60 p-5 text-center">
            <p className="font-semibold text-rose-100">The map could not start</p>
            <p className="mt-1 text-sm text-rose-200/80">Jetlagged Goose needs WebGL. Turn on hardware acceleration or try another browser.</p>
            <p className="mt-2 text-xs text-rose-200/50">{failure}</p>
          </div>
        </div>
      )}
    </div>
  );
}
