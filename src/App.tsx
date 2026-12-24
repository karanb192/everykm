import { Download, Earth, Maximize2, Minimize2, Mountain, Redo2, Share2, Undo2 } from 'lucide-react';
import { useEffect } from 'react';
import { ExportOverlay } from './components/ExportOverlay';
import { ExportPanel } from './components/ExportPanel';
import { Logo } from './components/icons';
import { StageView } from './components/StageView';
import { StylePanel } from './components/StylePanel';
import { Transport } from './components/Transport';
import { TripsPanel } from './components/TripsPanel';
import { Button, IconButton, cx } from './components/ui';
import { shareUrl } from './lib/boot';
import { copyText } from './lib/files';
import { player } from './lib/player';
import { useStore, type Tab } from './lib/store';
import { PRESETS } from './presets';
import { MAP_STYLE_INFO } from './render/mapStyles';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'trips', label: 'Trips' },
  { id: 'style', label: 'Style' },
  { id: 'export', label: 'Export' },
];

function Header() {
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const { undo, redo, loadProject, setTab, setFocusMode, showToast } = useStore.getState();
  return (
    <header className="flex h-14 shrink-0 items-center gap-1.5 border-b border-white/10 bg-zinc-950 px-3 lg:gap-2 lg:px-5">
      <Logo />
      <h1 className="text-[17px] font-extrabold tracking-tight text-white">RouteReel</h1>
      <span className="ml-1 hidden rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300 sm:inline">
        Free · No watermark · MIT
      </span>
      <div className="flex-1" />
      <div className="hidden items-center gap-1.5 xl:flex">
        {PRESETS.map((preset) => (
          <Button
            key={preset.id}
            size="sm"
            onClick={() => {
              loadProject(preset.build());
              player.restart();
            }}
          >
            {preset.id === 'globe' ? <Earth size={14} /> : <Mountain size={14} />}
            {preset.name}
          </Button>
        ))}
      </div>
      <IconButton label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton label="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo} className="hidden sm:inline-flex">
        <Redo2 size={16} />
      </IconButton>
      <IconButton
        label="Copy share link"
        onClick={async () => {
          const ok = await copyText(shareUrl(useStore.getState().project));
          showToast(ok ? 'Share link copied.' : 'Could not copy the link.', ok ? 'success' : 'error');
        }}
      >
        <Share2 size={16} />
      </IconButton>
      <Button
        variant="primary"
        size="sm"
        className="!h-9 !px-3 !text-sm"
        onClick={() => {
          setFocusMode(false);
          setTab('export');
        }}
      >
        <Download size={15} />
        Export
      </Button>
    </header>
  );
}

function Toast() {
  const toast = useStore((s) => s.toast);
  if (!toast) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex justify-center px-4" role="status" aria-live="polite">
      <div
        className={cx(
          'max-w-md rounded-xl border px-3.5 py-2.5 text-sm shadow-2xl backdrop-blur',
          toast.tone === 'error' && 'border-rose-400/40 bg-rose-950/90 text-rose-100',
          toast.tone === 'success' && 'border-emerald-400/40 bg-emerald-950/90 text-emerald-100',
          toast.tone === 'info' && 'border-white/15 bg-zinc-900/95 text-zinc-100',
        )}
      >
        {toast.message}
      </div>
    </div>
  );
}

export default function App() {
  const tab = useStore((s) => s.tab);
  const focusMode = useStore((s) => s.focusMode);
  const mapStyle = useStore((s) => s.project.settings.mapStyle);
  const { setTab, setFocusMode } = useStore.getState();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (useStore.getState().exportState.status !== 'idle') return;
      const target = event.target as HTMLElement | null;
      const field = target?.closest('input, textarea, select, [contenteditable="true"]') as HTMLInputElement | null;
      const typing = !!field && field.type !== 'range';
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        if (typing) return;
        event.preventDefault();
        if (event.shiftKey) useStore.getState().redo();
        else useStore.getState().undo();
        return;
      }
      // Space belongs to whatever control has focus. It only drives playback from the page itself.
      const interactive = target?.closest('button, a, input, textarea, select, summary, [role="button"], [role="radio"], [role="tab"], [role="switch"], [role="option"]');
      if (event.code === 'Space' && !interactive) {
        event.preventDefault();
        player.toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="rr-app flex flex-col bg-zinc-950 text-zinc-100">
      <Header />
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section
          className={cx(
            'rr-preview relative flex min-h-0 flex-col lg:order-2 lg:h-auto lg:flex-1',
            focusMode ? 'flex-1' : 'rr-preview-split shrink-0 lg:shrink',
          )}
        >
          <div className="flex min-h-0 flex-1 px-3 pt-3 lg:px-8 lg:pt-6">
            <StageView />
          </div>
          <IconButton
            label={focusMode ? 'Show the editor' : 'Enlarge the preview'}
            onClick={() => setFocusMode(!focusMode)}
            className="absolute right-3 top-3 bg-black/40 backdrop-blur lg:hidden"
          >
            {focusMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </IconButton>
          <Transport />
          <p className="hidden shrink-0 px-5 pb-2 text-center text-[11px] text-zinc-600 lg:block">Map data: {MAP_STYLE_INFO[mapStyle].credit}</p>
        </section>

        <aside
          className={cx(
            'min-h-0 flex-col border-t border-white/10 bg-zinc-950 lg:order-1 lg:flex lg:w-[400px] lg:shrink-0 lg:border-r lg:border-t-0',
            focusMode ? 'hidden' : 'flex flex-1',
          )}
        >
          <nav className="flex shrink-0 gap-1 border-b border-white/10 px-3 py-2" role="tablist" aria-label="Editor sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                data-tab={t.id}
                onClick={() => setTab(t.id)}
                className={cx(
                  'h-9 flex-1 rounded-lg text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-cyan-400',
                  tab === t.id ? 'bg-white/12 text-white' : 'text-zinc-400 hover:bg-white/6 hover:text-white',
                )}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="rr-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain" role="tabpanel">
            {tab === 'trips' && <TripsPanel />}
            {tab === 'style' && <StylePanel />}
            {tab === 'export' && <ExportPanel />}
            <p className="px-4 py-4 text-[11px] leading-relaxed text-zinc-600 lg:hidden">Map data: {MAP_STYLE_INFO[mapStyle].credit}</p>
          </div>
        </aside>
      </main>
      <ExportOverlay />
      <Toast />
    </div>
  );
}
