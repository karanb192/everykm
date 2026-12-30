import { Download, FileJson, Film, Link2, MapPinned, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EXPORT_SIZES, LIMITS, cutByLimits, normalizeProject, parseGpx, serializeProject, toGpx, tripsFromGpx } from '../engine';
import { downloadText, downloadUrl, formatBytes } from '../lib/files';
import { player } from '../lib/player';
import { assets, runtime } from '../lib/runtime';
import { copyShareLink } from '../lib/share';
import { OTHER_MAP_NOW, onThisMap, useStore } from '../lib/store';
import { ExportCancelled, estimateExport, exportVideo, planExport, type ExportFps, type ExportPlan, type ExportQuality } from '../render/export';
import { Button, Section, Segmented, TextInput } from './ui';

/** A year of recorded tracks is a few megabytes. Anything far larger is not a map file. */
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'jetlagged-goose';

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
  const mapId = useStore((s) => s.mapId);
  const maps = useStore((s) => s.maps);
  const saveFailed = useStore((s) => s.saveFailed);
  const others = maps.filter((map) => map.id !== mapId);
  // Deleting a map cannot be undone, so the button asks once more before it does.
  const [deleting, setDeleting] = useState<string | null>(null);
  const { loadProject, openMap, deleteMap, addTrips, showToast, renameProject } = useStore.getState();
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
    if (file.size > MAX_IMPORT_BYTES) {
      showToast(`That file is ${formatBytes(file.size)}, more than the ${formatBytes(MAX_IMPORT_BYTES)} a map file can be.`, 'error');
      return;
    }
    const here = onThisMap();
    const text = await file.text();
    if (!here()) {
      showToast(OTHER_MAP_NOW, 'info');
      return;
    }
    if (/\.gpx$/i.test(file.name) || /<gpx[\s>]/i.test(text.slice(0, 2000))) {
      const found = tripsFromGpx(parseGpx(text));
      if (found.length === 0) {
        showToast('That GPX file has no tracks, routes or waypoints to import.', 'error');
        return;
      }
      // A route with more named stops than a trip holds is left out whole. Dropping some of its
      // stops would change the route, or leave its shape in a track that the next edit discards.
      const fits = found.filter((trip) => trip.stops.length <= LIMITS.maxStops);
      const tooLong = found.length - fits.length;
      const room = Math.max(0, LIMITS.maxTrips - project.trips.length);
      const trips = fits.slice(0, room);
      const left = fits.length - trips.length;
      const notes = [
        tooLong > 0 ? `${tooLong} route${tooLong === 1 ? ' names' : 's name'} more than ${LIMITS.maxStops} stops, which is all a trip holds, and ${tooLong === 1 ? 'was' : 'were'} left out. Remove some waypoints from the file and import it again.` : '',
        left > 0 ? `${left} more trip${left === 1 ? '' : 's'} did not fit: a map holds ${LIMITS.maxTrips}.` : '',
      ].filter(Boolean);
      if (trips.length === 0) {
        showToast(notes.length ? `Nothing was imported from ${file.name}. ${notes.join(' ')}` : `A map holds ${LIMITS.maxTrips} trips at most, and this one is full.`, 'error');
        return;
      }
      if (!addTrips(trips, false)) return;
      player.restart();
      showToast(`Added ${trips.length} trip${trips.length === 1 ? '' : 's'} from ${file.name} to this map${notes.length ? `. ${notes.join(' ')}` : ''}`, notes.length ? 'info' : 'success');
      return;
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      showToast('That file is neither a Jetlagged Goose JSON project nor a GPX file.', 'error');
      return;
    }
    const imported = normalizeProject(data);
    if (imported.trips.length === 0) {
      showToast('That JSON file has no trips in it.', 'error');
      return;
    }
    // A project file opens as a new map and is saved at once: it was brought in on purpose.
    if (!loadProject(imported, { keep: true })) return;
    player.restart();
    const cut = cutByLimits(data);
    const notes = [
      cut.trips > 0 ? `${cut.trips} trip${cut.trips === 1 ? '' : 's'} past the first ${LIMITS.maxTrips} did not fit.` : '',
      cut.stops > 0 ? `${cut.stops} stop${cut.stops === 1 ? '' : 's'} past the first ${LIMITS.maxStops} of a trip did not fit.` : '',
    ].filter(Boolean);
    // Both things can be true at once, and neither may hide the other.
    if (useStore.getState().saveFailed) {
      const unsaved = `Opened ${imported.name}, but this browser is out of storage, so it is not saved here. Delete a map under My maps to make room, or keep the file.`;
      showToast([unsaved, ...notes].join(' '), 'error');
      return;
    }
    showToast(`Opened ${imported.name}${notes.length ? `. ${notes.join(' ')}` : ''}`, notes.length ? 'info' : 'success');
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
                ? `This browser has no usable video encoder, so Jetlagged Goose records the animation in real time as ${format} instead. Keep this tab visible while it records.`
                : 'Rendered frame by frame in your browser, so the result is smooth even on a slow device. No watermark, no upload.'}
          </p>
        </div>
      </Section>

      <Section title="Share">
        <Button
          className="w-full"
          onClick={() => void copyShareLink()}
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
          <Button
            onClick={() => {
              const text = serializeProject(project);
              downloadText(text, `${slug(project.name)}.json`, 'application/json');
              const bytes = new Blob([text]).size;
              if (bytes > MAX_IMPORT_BYTES) showToast(`This file is ${formatBytes(bytes)}. Import reads files up to ${formatBytes(MAX_IMPORT_BYTES)}, so it will not open here again as it is.`, 'error');
            }}
          >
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
          A JSON project file opens as a new map and keeps every setting. A GPX file adds its routes to the map that is open; its tracks are
          simplified and play back along the recorded line.
        </p>
      </Section>

      <Section title="My maps">
        {saveFailed && (
          <p className="mb-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-xs leading-relaxed text-amber-200" data-unsaved>
            The map that is open is not saved: this browser is out of storage. Delete a map you no longer need, or use Save JSON to keep a copy. It is saved as soon
            as there is room.
          </p>
        )}
        {others.length === 0 ? (
          <p className="text-xs leading-relaxed text-zinc-500">
            Each map you edit is saved in this browser. A shared link, a preset or a project file opens as a new map, so it never replaces this one.
          </p>
        ) : (
          <>
            <ul className="space-y-1.5" data-my-maps>
              {others.map((map) => (
                <li key={map.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 px-2.5 py-1.5">
                  <span className="min-w-0 truncate text-xs text-zinc-300">
                    {map.name} · {map.trips} trip{map.trips === 1 ? '' : 's'}
                    {map.savedAt > 0 && ` · ${new Date(map.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
                  </span>
                  <span className="flex shrink-0 gap-1.5">
                    <Button
                      size="sm"
                      data-open-map={map.id}
                      onClick={() => {
                        setDeleting(null);
                        const leaving = mapId;
                        if (!openMap(map.id)) return;
                        player.restart();
                        // A link or a preset that was only looked at was never saved, so it is not promised back.
                        const kept = useStore.getState().maps.some((m) => m.id === leaving);
                        showToast(`Opened ${map.name}.${kept ? ' The map you had open is still in My maps.' : ''}`, 'success');
                      }}
                    >
                      Open
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      data-delete-map={map.id}
                      onClick={() => {
                        if (deleting !== map.id) {
                          setDeleting(map.id);
                          return;
                        }
                        const gone = deleteMap(map.id);
                        setDeleting(null);
                        if (gone) showToast(`Deleted ${map.name}.`);
                        else showToast(`${map.name} could not be deleted from this browser.`, 'error');
                      }}
                    >
                      {deleting === map.id ? 'Delete for good?' : 'Delete'}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
              Saved in this browser. A shared link, a preset or a project file opens as a new map, so it never replaces one of these.
            </p>
          </>
        )}
      </Section>
    </div>
  );
}
