/** The picture on a launch post: the ticker as a badge on a banner coloured from the token's own id. */
import type { Manifest } from '@/lib/fileEncryption';

const WIDTH = 1200;
const HEIGHT = 400;
const FONT = '"Segoe UI", system-ui, sans-serif';

export interface LaunchArt { id: string; ticker: string; name: string; label: string }

/** A hue that is always the same for one token. */
export function hueOf(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}

/** The largest font, up to `size`, at which `text` fits; past the smallest it is cut short. */
function fitText(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, least: number, width: number): string {
  let px = size;
  const set = () => { ctx.font = `${weight} ${px}px ${FONT}`; };
  for (set(); px > least && ctx.measureText(text).width > width; set()) px -= 2;
  if (ctx.measureText(text).width <= width) return text;
  const letters = [...text];
  while (letters.length > 1 && ctx.measureText(`${letters.join('')}…`).width > width) letters.pop();
  return `${letters.join('')}…`;
}

export function drawLaunchBanner(ctx: CanvasRenderingContext2D, { id, ticker, name, label }: LaunchArt): void {
  const hue = hueOf(id);
  const back = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  back.addColorStop(0, `hsl(${hue} 60% 14%)`);
  back.addColorStop(1, `hsl(${(hue + 50) % 360} 65% 26%)`);
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const [x, y, r] = [210, HEIGHT / 2, 130];
  const coin = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
  coin.addColorStop(0, `hsl(${hue} 85% 72%)`);
  coin.addColorStop(1, `hsl(${(hue + 40) % 360} 75% 48%)`);
  ctx.fillStyle = coin;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = `hsl(${hue} 60% 14% / 0.45)`;
  ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(x, y, r - 16, 0, Math.PI * 2); ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillStyle = `hsl(${hue} 60% 12%)`;
  ctx.fillText(fitText(ctx, ticker, 800, 76, 30, (r - 28) * 2), x, y + 4);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fitText(ctx, name, 700, 72, 36, WIDTH - 460), 400, y - 26);
  ctx.fillStyle = `hsl(${hue} 80% 82%)`;
  ctx.fillText(fitText(ctx, `$${ticker} · ${label}`, 500, 36, 24, WIDTH - 460), 400, y + 46);
}

/** Draw the banner and store it like any other attachment. */
export async function makeLaunchBanner(art: LaunchArt): Promise<Manifest> {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not draw the banner.');
  drawLaunchBanner(ctx, art);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('This browser could not save the banner.');
  const { chunkAndEncryptFile, genFileKey } = await import('@/lib/fileEncryption');
  return chunkAndEncryptFile(new File([blob], `${art.ticker.toLowerCase()}-launch.png`, { type: 'image/png' }), await genFileKey());
}
