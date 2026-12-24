type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Deep-space backdrop shown around the globe. Deterministic, so preview and export match. */
export function drawBackdrop(ctx: Ctx, width: number, height: number): void {
  const gradient = ctx.createRadialGradient(width * 0.5, height * 0.42, 0, width * 0.5, height * 0.42, Math.hypot(width, height) * 0.62);
  gradient.addColorStop(0, '#1b2233');
  gradient.addColorStop(0.55, '#0c1019');
  gradient.addColorStop(1, '#04060a');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  let seed = 20260101;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const unit = Math.min(width, height) / 1080;
  for (let i = 0; i < 170; i++) {
    const x = random() * width;
    const y = random() * height;
    const r = (0.6 + random() * 1.5) * unit;
    ctx.globalAlpha = 0.18 + random() * 0.55;
    ctx.fillStyle = random() > 0.8 ? '#cfe0ff' : '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
