import { Download, FileJson, Film, Link2, MapPinned, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EXPORT_SIZES, normalizeProject, parseGpx, serializeProject, toGpx, tripsFromGpx } from '../engine';
import { shareUrl } from '../lib/boot';
import { copyText, downloadText, downloadUrl, formatBytes } from '../lib/files';
import { player } from '../lib/player';
import { assets, runtime } from '../lib/runtime';
import { useStore } from '../lib/store';
import { ExportCancelled, estimateExport, exportVideo, planExport, type ExportFps, type ExportPlan, type ExportQuality } from '../render/export';
import { Button, Section, Segmented, TextInput } from './ui';

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'everykm';

export async function startExport(fps: ExportFps, quality: ExportQuality): Promise<void> {
  const { setExportState, exportState } = useStore.getState();
  const stage = runtime.stage;
  if (!stage || exportState.status === 'running') return;
  if (stage.getItinerary().trips.length === 0) {
    useStore.getState().showToast('Add a trip with at least two stops before exporting.', 'error');
    return;
  }
  if (exportState.status === 'done') URL.revokeObjectURL(exportState.file.url);
  player.pause();
  const controller = new AbortController();
  let lastUpdate = 0;
  setExportState({ status: 'running', controller, progress: { phase: 'preparing', frame: 0, total: 1 } });
  try {
    const result = await exportVideo(stage, assets, {
      fps,
      quality,
      signal: controller.signal,
      onProgress: (progress) => {
        const now = performance.now();
        if (now - lastUpdate < 80 && progress.frame < progress.total) return;
        lastUpdate = now;
        setExportState({ status: 'running', controller, progress });
      },
    });
    const url = URL.createObjectURL(result.blob);
    downloadUrl(url, result.filename);
    setExportState({
      status: 'done',
      file: {
        url,
        filename: result.filename,
        bytes: result.blob.size,
        format: result.format,
        width: result.width,
        height: result.height,
        fps: result.fps,
        frames: result.frames,
        frameAccurate: result.frameAccurate,
        incompleteFrames: result.incompleteFrames,
      },
    });
  } catch (error) {
    if (error instanceof ExportCancelled) setExportState({ status: 'idle' });
    else setExportState({ status: 'error', message: error instanceof Error ? error.message : 'The export failed.' });
  }
}

export function ExportPanel() {
  const project = useStore((s) => s.project);
  const earlier = useStore((s) => s.earlier);
  const { loadProject, openEarlier, removeEarlier, addTrips, showToast, renameProject } = useStore.getState();
  const [fps, setFps] = useState<ExportFps>(30);
  const [quality, setQuality] = useState<ExportQuality>('high');
  const fileInput = useRef<HTMLInputElement>(null);
  const size = EXPORT_SIZES[project.settings.aspect];
  const frames = Math.round(project.settings.duration * fps);
  const estimate = estimateExport(project.settings.aspect, project.settings.duration, fps, quality);
  // Null until the device has answered what it can encode.
  const [plan, setPlan] = useState<ExportPlan | null>(null);
  const aspect = project.settings.aspect;
  useEffect(() => {
    let current = true;
    setPlan(null);
    void planExport(aspect, fps, quality).then((found) => {
      if (current) setPlan(found);
    });
    return () => {
      current = false;
    };
  }, [aspect, fps, quality]);
  const format = plan?.container === 'mp4' ? 'MP4' : plan?.container === 'webm' ? 'WebM' : 'video';
  const cannotExport = plan !== null && plan.container === null;

  const importFile = async (file: File) => {
    const text = await file.text();
    if (/\.gpx$/i.test(file.name) || /<gpx[\s>]/i.test(text.slice(0, 2000))) {
      const trips = tripsFromGpx(parseGpx(text));
      if (trips.length === 0) {
        showToast('That GPX file has no tracks, routes or waypoints to import.', 'error');
        return;
      }
      addTrips(trips, false);
      player.restart();
      showToast(`Imported ${trips.length} trip${trips.length === 1 ? '' : 's'} from ${file.name}`, 'success');
      return;
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      showToast('That file is neither a EveryKM JSON project nor a GPX file.', 'error');
      return;
    }
    const imported = normalizeProject(data);
    if (imported.trips.length === 0) {
      showToast('That JSON file has no trips in it.', 'error');
      return;
    }
    loadProject(imported);
    player.restart();
    showToast(`Opened ${imported.name}`, 'success');
  };

  return (
    <div>
      <Section title="Video">
        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-lg font-bold tabular-nums text-white">
              {size.width}×{size.height}
            </span>
            <span className="text-xs text-zinc-400">
              {project.settings.aspect} · {project.settings.duration}s · {frames} frames
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div>
              <span className="mb-1 block text-xs text-zinc-400">Frame rate</span>
              <Segmented
                label="Frame rate"
                value={fps}
                options={[
                  { value: 30, label: '30 fps' },
                  { value: 60, label: '60 fps' },
                ]}
                onChange={setFps}
              />
            </div>
            <div>
              <span className="mb-1 block text-xs text-zinc-400">Quality</span>
              <Segmented
                label="Quality"
                value={quality}
                options={[
                  { value: 'standard', label: 'Std' },
                  { value: 'high', label: 'High' },
                  { value: 'max', label: 'Max' },
                ]}
                onChange={setQuality}
              />
            </div>
          </div>
          <Button variant="primary" size="lg" className="mt-3 w-full" data-action="export-video" disabled={estimate.tooLarge || cannotExport} onClick={() => void startExport(fps, quality)}>
            <Film size={17} />
            Export {format}
          </Button>
          <p className={estimate.tooLarge ? 'mt-2 text-xs text-amber-300' : 'mt-2 text-xs text-zinc-400'} data-export-estimate>
            {estimate.tooLarge
              ? `About ${formatBytes(estimate.bytes)}, which is more than this device can safely build in memory (${formatBytes(estimate.limitBytes)}). Lower the quality, use 30 fps or shorten the video.`
              : `File size: about ${formatBytes(estimate.bytes)}`}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-zinc-500">
            {cannotExport
              ? 'This browser cannot encode or record video. Try a current Chrome, Edge, Safari or Firefox.'
              : plan && !plan.frameByFrame
                ? `This browser has no usable video encoder, so EveryKM records the animation in real time as ${format} instead. Keep this tab visible while it records.`
                : 'Rendered frame by frame in your browser, so the result is smooth even on a slow device. No watermark, no upload.'}
          </p>
        </div>
      </Section>

      <Section title="Share">
        <Button
          className="w-full"
          onClick={async () => {
            const link = shareUrl(project);
            const ok = await copyText(link);
            const long = link.length > 8000 ? ` It is long (${Math.round(link.length / 1000)}k characters), so some chat apps may cut it short; Save JSON is safer for big maps.` : '';
            showToast(ok ? `Share link copied. The whole map is stored in the link.${long}` : 'Could not copy the link.', ok ? 'success' : 'error');
          }}
        >
          <Link2 size={15} />
          Copy share link
        </Button>
        <p className="mt-1.5 text-xs text-zinc-500">Anyone with the link opens an editable copy. Nothing is stored on a server.</p>
      </Section>

      <Section title="Project files">
        <label className="mb-2 block">
          <span className="mb-1 block text-xs text-zinc-400">Project name</span>
          <TextInput value={project.name} maxLength={80} onChange={(e) => renameProject(e.target.value)} />
        </label>
        <input
          ref={fileInput}
          type="file"
          accept=".json,.gpx,application/json,application/gpx+xml"
          className="hidden"
          data-action="import-file"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await importFile(file);
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => fileInput.current?.click()} className="col-span-2">
            <Upload size={15} />
            Import GPX or JSON
          </Button>
          <Button onClick={() => downloadText(serializeProject(project), `${slug(project.name)}.json`, 'application/json')}>
            <FileJson size={15} />
            Save JSON
          </Button>
          <Button onClick={() => downloadText(toGpx(project), `${slug(project.name)}.gpx`, 'application/gpx+xml')}>
            <MapPinned size={15} />
            Save GPX
          </Button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-zinc-500">
          <Download size={12} className="mr-1 inline" />
          GPX tracks are simplified on import and play back along the recorded line. JSON keeps every setting.
        </p>
        {earlier.length > 0 && (
          <div className="mt-3" data-earlier-maps>
            <span className="mb-1 block text-xs text-zinc-400">Earlier maps</span>
            <ul className="space-y-1.5">
              {earlier.map((entry) => (
                <li key={entry.savedAt} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 px-2.5 py-1.5">
                  <span className="min-w-0 truncate text-xs text-zinc-300">
                    {entry.project.name} · {entry.project.trips.length} trip{entry.project.trips.length === 1 ? '' : 's'} ·{' '}
                    {new Date(entry.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                  </span>
                  <span className="flex shrink-0 gap-1.5">
                    <Button
                      size="sm"
                      onClick={() => {
                        const kept = openEarlier(entry.savedAt);
                        player.restart();
                        if (kept) showToast(`Opened ${entry.project.name}.`, 'success');
                        else showToast(`Opened ${entry.project.name}. This device is out of storage, so the map you had open could not be kept. Undo brings it back for now.`, 'error');
                      }}
                    >
                      Open
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`Delete ${entry.project.name} for good`} onClick={() => removeEarlier(entry.savedAt)}>
                      Delete
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs text-zinc-500">
              Kept on this device when a link, a preset, an import or Clear all replaced the map you had open. Delete removes one for good.
            </p>
          </div>
        )}
      </Section>
    </div>
  );
}
