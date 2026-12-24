import { CheckCircle2, Download, TriangleAlert, X } from 'lucide-react';
import { downloadUrl, formatBytes } from '../lib/files';
import { useStore } from '../lib/store';
import { Button } from './ui';

const PHASES = {
  preparing: 'Loading map tiles and fonts',
  rendering: 'Rendering frames',
  recording: 'Recording in real time',
  finalizing: 'Finishing the file',
} as const;

export function ExportOverlay() {
  const state = useStore((s) => s.exportState);
  const setExportState = useStore((s) => s.setExportState);
  if (state.status === 'idle') return null;

  const close = () => {
    if (state.status === 'done') URL.revokeObjectURL(state.file.url);
    setExportState({ status: 'idle' });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-label="Video export" data-export-overlay={state.status}>
      <div className="w-full max-w-md rounded-2xl border border-white/12 bg-zinc-900 p-5 shadow-2xl">
        {state.status === 'running' && (
          <>
            <h2 className="text-lg font-bold text-white">Exporting your video</h2>
            <p className="mt-0.5 text-sm text-zinc-400">{PHASES[state.progress.phase]}</p>
            <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((state.progress.frame / state.progress.total) * 100)}>
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-cyan-400 transition-[width] duration-150"
                style={{ width: `${(state.progress.frame / Math.max(1, state.progress.total)) * 100}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-sm tabular-nums text-zinc-300">
              <span data-export-frames>
                {state.progress.phase === 'preparing' ? 'Step' : 'Frame'} {state.progress.frame} of {state.progress.total}
              </span>
              <span className="font-semibold text-white">{Math.round((state.progress.frame / Math.max(1, state.progress.total)) * 100)}%</span>
            </div>
            <p className="mt-3 text-xs text-zinc-500">Keep this tab open. The preview behind this window shows the frame being rendered.</p>
            <Button variant="danger" className="mt-4 w-full" onClick={() => state.controller.abort()}>
              <X size={15} />
              Cancel export
            </Button>
          </>
        )}

        {state.status === 'done' && (
          <>
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <CheckCircle2 className="text-emerald-400" size={22} />
              Your video is ready
            </h2>
            <p className="mt-0.5 text-sm text-zinc-400" data-export-summary>
              {state.file.width}×{state.file.height} · {state.file.fps} fps · {state.file.frames} frames · {formatBytes(state.file.bytes)} · {state.file.format}
            </p>
            <video src={state.file.url} controls loop muted playsInline autoPlay className="mx-auto mt-3 max-h-[44vh] rounded-xl bg-black" />
            {state.file.incompleteFrames > 0 && (
              <p className="mt-2 text-xs text-amber-300">
                {state.file.incompleteFrames} frame{state.file.incompleteFrames === 1 ? ' was' : 's were'} rendered before all map tiles arrived. Check your connection and export again if the map looks blurry.
              </p>
            )}
            <p className="mt-2 text-xs text-zinc-500">The download started automatically. No watermark was added.</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button variant="primary" onClick={() => downloadUrl(state.file.url, state.file.filename)}>
                <Download size={15} />
                Download again
              </Button>
              <Button onClick={close}>Close</Button>
            </div>
          </>
        )}

        {state.status === 'error' && (
          <>
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <TriangleAlert className="text-rose-400" size={22} />
              The export stopped
            </h2>
            <p className="mt-1 text-sm text-zinc-300">{state.message}</p>
            <Button className="mt-4 w-full" onClick={close}>
              Close
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
