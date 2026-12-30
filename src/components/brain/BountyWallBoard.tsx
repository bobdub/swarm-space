/** BountyWallBoard — the newest open bounties, painted on a board on the pub's front wall. */
import { useCallback } from 'react';
import { amountText } from '@/components/profile/holdForms';
import { boardRows, countBounties, type BountyStack } from '@/lib/tokenHolds/bountyBoard';
import { useBountyBoard } from '@/lib/tokenHolds/useBountyBoard';
import { useCanvasTexture } from './canvasTexture';

const W = 1280;
const ROWS = 6;

interface Line { name: string; reward: string; more: number }

function clip(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

const linesOf = (stacks: readonly BountyStack[]): Line[] => boardRows(stacks, ROWS).map(({ view: { campaign: b }, more }) => ({
  name: b.name, reward: amountText(b.reward, `$${b.ticker}`), more,
}));

function paint(ctx: CanvasRenderingContext2D, lines: readonly Line[], total: number): void {
  const { width: w, height: h } = ctx.canvas;
  const wood = ctx.createLinearGradient(0, 0, 0, h);
  wood.addColorStop(0, '#2b1a10');
  wood.addColorStop(1, '#1a0f08');
  ctx.fillStyle = wood;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#c9a24a';
  ctx.lineWidth = 14;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f4c46a';
  ctx.font = 'bold 84px Georgia, "Times New Roman", serif';
  ctx.fillText('Bounty Board', w / 2, 105);
  ctx.fillStyle = '#7fae5a';
  ctx.font = 'italic 38px Georgia, serif';
  ctx.fillText(total === 0 ? 'Nothing posted right now' : `${total} open · step up to see them all`, w / 2, 172);

  const top = 220;
  const rowH = (h - top - 50) / ROWS;
  lines.forEach((line, i) => {
    const y = top + rowH * (i + 0.5);
    ctx.fillStyle = i % 2 ? 'rgba(232,220,192,0.04)' : 'rgba(232,220,192,0.10)';
    ctx.fillRect(60, y - rowH / 2 + 5, w - 120, rowH - 10);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffd35a';
    ctx.font = 'bold 42px Georgia, serif';
    const reward = clip(ctx, line.reward, 420);
    ctx.fillText(reward, w - 85, y);
    const room = w - 85 - ctx.measureText(reward).width - 40 - 85;
    ctx.textAlign = 'left';
    ctx.font = 'italic 32px Georgia, serif';
    const more = line.more > 0 ? `+${line.more} more` : '';
    const moreW = more ? ctx.measureText(more).width + 24 : 0;
    ctx.fillStyle = '#f2e6c9';
    ctx.font = '44px Georgia, serif';
    const name = clip(ctx, line.name, room - moreW);
    ctx.fillText(name, 85, y);
    if (!more) return;
    const at = 85 + ctx.measureText(name).width + 24;
    ctx.fillStyle = '#b8a888';
    ctx.font = 'italic 32px Georgia, serif';
    ctx.fillText(more, at, y);
  });
}

export function BountyWallBoard({ width, height }: { width: number; height: number }) {
  const stacks = useBountyBoard();
  // The ledger is read again every half minute; the paint changes only when the words do.
  const words = JSON.stringify([linesOf(stacks), countBounties(stacks)]);
  const draw = useCallback((ctx: CanvasRenderingContext2D) => {
    const [lines, total] = JSON.parse(words) as [Line[], number];
    paint(ctx, lines, total);
  }, [words]);
  const texture = useCanvasTexture(W, Math.round(W * (height / width)), draw);
  return (
    <group>
      <mesh position={[0, 0, -0.04]} castShadow>
        <boxGeometry args={[width + 0.12, height + 0.12, 0.06]} />
        <meshStandardMaterial color="#3a2414" roughness={0.8} />
      </mesh>
      <mesh>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial map={texture} emissiveMap={texture} emissive="#ffffff" emissiveIntensity={0.35} roughness={0.7} />
      </mesh>
    </group>
  );
}
