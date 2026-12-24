import { AssetStore } from '../render/assets';
import type { Stage } from '../render/stage';

/** Objects that live outside React: the asset cache and the single stage instance. */
export const assets = new AssetStore();

export const runtime: { stage: Stage | null } = { stage: null };
