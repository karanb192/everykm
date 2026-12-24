const FLAG_URLS = import.meta.glob('/node_modules/flag-icons/flags/4x3/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const FLAG_BY_CODE = new Map<string, string>();
for (const [path, url] of Object.entries(FLAG_URLS)) {
  const code = path.match(/([a-z-]+)\.svg$/)?.[1];
  if (code && code.length === 2) FLAG_BY_CODE.set(code.toUpperCase(), url);
}

export function flagUrl(code?: string): string | undefined {
  return code ? FLAG_BY_CODE.get(code.toUpperCase()) : undefined;
}

const FLAG_WIDTH = 192;
const FLAG_HEIGHT = 144;

type Listener = () => void;

/** Loads and caches the images the HUD draws: country flags and the traveller avatar. */
export class AssetStore {
  private flags = new Map<string, HTMLCanvasElement | null>();
  private pending = new Map<string, Promise<void>>();
  private avatarSource: string | undefined;
  private avatarImage: HTMLImageElement | null = null;
  private avatarPending: Promise<void> = Promise.resolve();
  private listeners = new Set<Listener>();

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  /** Returns the flag if it is ready, and starts loading it otherwise. */
  flag(code?: string): HTMLCanvasElement | null {
    if (!code) return null;
    const key = code.toUpperCase();
    const cached = this.flags.get(key);
    if (cached !== undefined) return cached;
    void this.loadFlag(key);
    return null;
  }

  private loadFlag(key: string): Promise<void> {
    const existing = this.pending.get(key);
    if (existing) return existing;
    const url = FLAG_BY_CODE.get(key);
    if (!url) {
      this.flags.set(key, null);
      return Promise.resolve();
    }
    const task = (async () => {
      try {
        // Firefox will not draw an SVG without intrinsic dimensions to a canvas, and the flag
        // files only carry a viewBox, so the size is added before decoding.
        const text = await (await fetch(url)).text();
        const sized = text.replace('<svg ', `<svg width="${FLAG_WIDTH}" height="${FLAG_HEIGHT}" `);
        const blobUrl = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
        try {
          const img = new Image();
          img.decoding = 'async';
          img.src = blobUrl;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = FLAG_WIDTH;
          canvas.height = FLAG_HEIGHT;
          canvas.getContext('2d')!.drawImage(img, 0, 0, FLAG_WIDTH, FLAG_HEIGHT);
          this.flags.set(key, canvas);
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
      } catch {
        this.flags.set(key, null);
      }
      this.pending.delete(key);
      this.notify();
    })();
    this.pending.set(key, task);
    return task;
  }

  setAvatar(source: string | undefined): void {
    if (source === this.avatarSource) return;
    this.avatarSource = source;
    this.avatarImage = null;
    if (!source) {
      this.avatarPending = Promise.resolve();
      this.notify();
      return;
    }
    const img = new Image();
    img.src = source;
    this.avatarPending = img
      .decode()
      .then(() => {
        if (this.avatarSource === source) this.avatarImage = img;
      })
      .catch(() => undefined)
      .then(() => this.notify());
  }

  avatar(): HTMLImageElement | null {
    return this.avatarImage;
  }

  /** Resolves once every listed flag and the avatar have finished loading (or failed). */
  async ready(codes: Iterable<string | undefined>): Promise<void> {
    const tasks: Promise<void>[] = [this.avatarPending];
    for (const code of codes) {
      if (!code) continue;
      const key = code.toUpperCase();
      if (!this.flags.has(key)) tasks.push(this.loadFlag(key));
    }
    await Promise.all(tasks);
  }
}
