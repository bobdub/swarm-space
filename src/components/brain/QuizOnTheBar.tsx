/**
 * QuizOnTheBar — the Quantum Quiz on the pub's counter: a sheet of the
 * tavern's own paper on a little stand, with a candle, a quill in its ink and
 * Bob's Kitty, a jar that fills with coins as people enter.
 * Stands on the counter top (y = 0) and looks south, at whoever walks up.
 */
import { useCallback, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { Lamp } from '@/components/brain/Lamp';
import { Still } from '@/components/brain/Still';
import { KITTY, kittyOf } from '@/lib/pub/quiz/quizLedger';
import { quizCloses, quizWeekAt } from '@/lib/pub/quiz/quizTime';
import { swarm, worldTime } from '@/lib/pub/quiz/quizWords';
import { useQuiz } from '@/lib/pub/quiz/useQuiz';
import { useCanvasTexture } from './canvasTexture';

const SHEET_W = 0.62;
const SHEET_H = 0.8;
/** The sheet leans back a touch, like the drinks menu beside it. */
const LEAN = -0.2;
const INK = '#3a2210';
const RED = '#8e1f1a';
/** Coins the jar shows, at most. */
const MOST_COINS = 30;
const COINS = Array.from({ length: MOST_COINS }, (_, i) => ({
  at: [Math.cos(i * 2.4) * 0.045, 0.012 + Math.floor(i / 3) * 0.012, Math.sin(i * 2.4) * 0.045] as [number, number, number],
  tilt: [0.16 * Math.sin(i * 1.7), 0, 0.16 * Math.cos(i * 2.3)] as [number, number, number],
}));

function paint(ctx: CanvasRenderingContext2D, pot: string, week: number): void {
  const { width: w, height: h } = ctx.canvas;
  const paper = ctx.createRadialGradient(w / 2, h * 0.45, w * 0.15, w / 2, h / 2, h * 0.72);
  paper.addColorStop(0, '#f6e2b0');
  paper.addColorStop(0.7, '#e8cb8b');
  paper.addColorStop(1, '#a97a3a');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 6;
  ctx.strokeRect(34, 34, w - 68, h - 68);
  ctx.lineWidth = 2;
  ctx.strokeRect(46, 46, w - 92, h - 92);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const line = (text: string, y: number, font: string, colour = INK) => {
    ctx.fillStyle = colour;
    ctx.font = `${font} Georgia, "Times New Roman", serif`;
    ctx.fillText(text, w / 2, y, w - 130);
  };
  line('This week at the bar', 104, 'italic 40px');
  line('QUANTUM', 196, 'bold 104px', RED);
  line('QUIZ', 300, 'bold 116px', RED);
  line(`~ No. ${week} ~`, 384, 'italic 38px');
  line(KITTY, 462, 'bold 62px');
  line(pot, 536, 'bold 70px', RED);
  line(`Won at ${worldTime(quizCloses(week))}`, 608, 'italic 34px');
  ctx.fillStyle = INK;
  ctx.fillRect(w / 2 - 130, 648, 260, 3);
  line('Pick me up!', 704, 'italic bold 56px');
}

function Flame({ at }: { at: [number, number, number] }) {
  const ref = useRef<Group>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    ref.current?.scale.set(1, 1 + 0.12 * Math.sin(t * 7) + 0.06 * Math.sin(t * 17), 1);
  });
  return (
    <group ref={ref} position={at}>
      <mesh position={[0, 0.028, 0]} scale={[1, 2.1, 1]}>
        <sphereGeometry args={[0.014, 10, 8]} />
        <meshStandardMaterial color="#ffd27a" emissive="#ff9d2e" emissiveIntensity={2.4} />
      </mesh>
    </group>
  );
}

export function QuizOnTheBar() {
  const { nights, now } = useQuiz();
  const week = quizWeekAt(now);
  const night = nights.get(week);
  const held = night ? kittyOf(night) : 0;
  const pot = held > 0 ? swarm(held) : 'Be the first in!';
  const draw = useCallback((ctx: CanvasRenderingContext2D) => paint(ctx, pot, week), [pot, week]);
  const sheet = useCanvasTexture(600, 774, draw);
  const coins = Math.min(MOST_COINS, Math.ceil(held));
  return (
    // Turned like the sign on the wall to face south; +X is now to the right of whoever reads it.
    <group rotation={[0, Math.PI, 0]}>
      <group position={[0, 0.05, 0]} rotation={[LEAN, 0, 0]}>
        <mesh position={[0, SHEET_H / 2, 0.012]}>
          <planeGeometry args={[SHEET_W, SHEET_H]} />
          <meshStandardMaterial map={sheet} emissiveMap={sheet} emissive="#ffffff" emissiveIntensity={0.08} roughness={0.9} />
        </mesh>
      </group>
      <Still>
        <group position={[0, 0.05, 0]} rotation={[LEAN, 0, 0]}>
          <mesh position={[0, SHEET_H / 2, -0.005]} castShadow>
            <boxGeometry args={[SHEET_W + 0.06, SHEET_H + 0.06, 0.03]} />
            <meshStandardMaterial color="#5b3518" roughness={0.7} />
          </mesh>
          {/* The wax seal, pressed on the corner. */}
          <mesh position={[SHEET_W / 2 - 0.07, 0.07, 0.018]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.045, 0.05, 0.014, 18]} />
            <meshStandardMaterial color="#9c1f1a" roughness={0.35} />
          </mesh>
        </group>
        <mesh position={[0, 0.025, 0.03]} castShadow>
          <boxGeometry args={[SHEET_W + 0.12, 0.05, 0.14]} />
          <meshStandardMaterial color="#5b3518" roughness={0.7} />
        </mesh>
        {/* The candle, in its dish. */}
        <mesh position={[-0.46, 0.012, 0.12]} castShadow>
          <cylinderGeometry args={[0.075, 0.06, 0.024, 18]} />
          <meshStandardMaterial color="#b08a3c" metalness={0.7} roughness={0.35} />
        </mesh>
        <mesh position={[-0.46, 0.12, 0.12]} castShadow>
          <cylinderGeometry args={[0.032, 0.036, 0.2, 14]} />
          <meshStandardMaterial color="#f3e6c4" roughness={0.6} />
        </mesh>
        {/* Ink, and the quill standing in it. */}
        <mesh position={[-0.64, 0.035, 0.1]} castShadow>
          <cylinderGeometry args={[0.03, 0.042, 0.07, 14]} />
          <meshStandardMaterial color="#15202e" roughness={0.25} />
        </mesh>
        <group position={[-0.64, 0.06, 0.1]} rotation={[0.15, 0, 0.4]}>
          <mesh position={[0, 0.11, 0]}>
            <cylinderGeometry args={[0.003, 0.003, 0.22, 6]} />
            <meshStandardMaterial color="#efe6d0" />
          </mesh>
          <mesh position={[0, 0.19, 0]} scale={[0.34, 1, 0.08]}>
            <sphereGeometry args={[0.1, 12, 10]} />
            <meshStandardMaterial color="#2f7a46" roughness={0.9} />
          </mesh>
        </group>
      </Still>
      <Flame at={[-0.46, 0.22, 0.12]} />
      <Lamp position={[-0.46, 0.36, 0.2]} color="#ffb45a" intensity={0.8} distance={2.6} />
      {/* Bob's Kitty. */}
      <group position={[0.5, 0, 0.1]}>
        {COINS.slice(0, coins).map((c, i) => (
          <mesh key={i} position={c.at} rotation={c.tilt}>
            <cylinderGeometry args={[0.034, 0.034, 0.009, 14]} />
            <meshStandardMaterial color="#e9b93c" emissive="#7a4f08" emissiveIntensity={0.5} metalness={0.6} roughness={0.3} />
          </mesh>
        ))}
        <mesh position={[0, 0.1, 0]}>
          <cylinderGeometry args={[0.095, 0.088, 0.2, 20, 1, true]} />
          <meshStandardMaterial color="#d8ecf2" transparent opacity={0.28} roughness={0.1} depthWrite={false} />
        </mesh>
        <mesh position={[0, 0.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.095, 0.008, 8, 24]} />
          <meshStandardMaterial color="#b08a3c" metalness={0.7} roughness={0.3} />
        </mesh>
      </group>
    </group>
  );
}
