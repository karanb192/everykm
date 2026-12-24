import { CheckCircle2, Download, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { downloadUrl, formatBytes } from '../lib/files';
import { useStore } from '../lib/store';
import { Button } from './ui';

const PHASES = {
  preparing: 'Loading map tiles and fonts',
  rendering: 'Rendering frames',
  recording: 'Recording in real time',
  finalizing: 'Finishing the file',
} as const;

/**
 * Export progress and result. A native modal dialog keeps keyboard focus inside it and makes
 * the editor behind it inert, which a styled div cannot do.
 */
export function ExportOverlay() {
  const state = useStore((s) => s.exportState);
  const setExportState = useStore((s) => s.setExportState);
  const dialog = useRef<HTMLDialogElement>(null);
  const open = state.status !== 'idle';

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  const close = () => {
    if (state.status === 'done') URL.revokeObjectURL(state.file.url);
    setExportState({ status: 'idle' });
  };

  const percent = state.status === 'running' ? Math.round((state.progress.frame / Math.max(1, state.progress.total)) * 100) : 0;

  return (
    <dialog
      ref={dialog}
      className="rr-dialog"
      aria-label="Video export"
      data-export-overlay={state.status}
      onCancel={(event) => {
        // Escape closes a finished export. A running one needs the explicit Cancel button.
        event.preventDefault();
        if (state.status === 'done' || state.status === 'error') close();
      }}
    >
      {open && (
        <div className="rounded-2xl border border-white/12 bg-zinc-900 p-5 text-zinc-100 shadow-2xl">
          {state.status === 'running' && (
            <>
              <h2 className="text-lg font-bold text-white">Exporting your video</h2>
              <p className="mt-0.5 text-sm text-zinc-400" aria-live="polite">
                {PHASES[state.progress.phase]}
              </p>
              <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <div className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-cyan-400 transition-[width] duration-150" style={{ width: `${percent}%` }} />
              </div>
              <div className="mt-2 flex items-center justify-between text-sm tabular-nums text-zinc-300">
                <span data-export-frames>
                  {state.progress.phase === 'preparing' ? 'Step' : 'Frame'} {state.progress.frame} of {state.progress.total}
                </span>
                <span className="font-semibold text-white">{percent}%</span>
              </div>
              <p className="mt-3 text-xs text-zinc-500">Keep this tab open. The preview behind this window shows the frame being rendered.</p>
              <Button variant="danger" className="mt-4 w-full" autoFocus onClick={() => state.controller.abort()}>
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
                {state.file.width}×{state.file.height} · {state.file.frameAccurate ? `${state.file.fps} fps · ${state.file.frames} frames` : `target ${state.file.fps} fps`} · {formatBytes(state.file.bytes)} · {state.file.format}
              </p>
              <video src={state.file.url} controls loop muted playsInline autoPlay className="mx-auto mt-3 max-h-[44vh] rounded-xl bg-black" />
              {state.file.incompleteFrames > 0 && (
                <p className="mt-2 text-xs text-amber-300" data-export-warning>
                  {state.file.frameAccurate
                    ? `${state.file.incompleteFrames} of ${state.file.frames} frames were rendered with map tiles missing, so parts of the map may look blank or blurry. Check your connection and export again.`
                    : 'Some map tiles could not be loaded ahead of the recording, so parts of the map may look blank or blurry. Check your connection and export again.'}
                </p>
              )}
              <p className="mt-2 text-xs text-zinc-500">The download started automatically. No watermark was added.</p>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <Button variant="primary" autoFocus onClick={() => downloadUrl(state.file.url, state.file.filename)}>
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
              <p className="mt-1 text-sm text-zinc-300" role="alert">
                {state.message}
              </p>
              <Button className="mt-4 w-full" autoFocus onClick={close}>
                Close
              </Button>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
