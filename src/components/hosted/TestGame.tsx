import { useEffect, useRef, useState } from 'react';
import { SiteFrame } from '@/components/sites/SiteFrame';
import { GameRounds, type Outcome } from '@/lib/hosted/gameRounds';
import { resultForPage } from '@/lib/hosted/hostedWire';
import { RulesRunner } from '@/lib/hosted/rulesRunner';

interface TestGameProps {
  document: string;
  rules: string;
  onError: (message: string) => void;
}

/** A hosted draft played by its author: the real rules in the real sandbox, and no vault. Mount it once for each run. */
export function TestGame({ document, rules, onError }: TestGameProps) {
  const [result, setResult] = useState<string | null>(null);
  const [won, setWon] = useState(false);
  const game = useRef<GameRounds | null>(null);
  const report = useRef(onError);
  useEffect(() => { report.current = onError; }, [onError]);

  const show = (work: Promise<Outcome | null> | undefined) => {
    work?.then((outcome) => {
      if (!outcome) return;
      setWon(outcome.win !== null);
      setResult(resultForPage({ show: outcome.show, over: outcome.over, won: outcome.win !== null, award: null }));
    }).catch((error) => { if (game.current) report.current(`Rules: ${error instanceof Error ? error.message : String(error)}`); });
  };

  useEffect(() => {
    if (!rules.trim()) return;
    const rounds = new GameRounds(new RulesRunner(rules));
    game.current = rounds;
    show(rounds.open('author'));
    return () => { game.current = null; rounds.stop(); };
  }, [rules]);

  return (
    <div className="flex h-full flex-col">
      {won && <p role="status" className="bg-primary/15 px-3 py-1 text-xs text-foreground">A win. On the live page, this is where the Page Vault would pay.</p>}
      <SiteFrame
        document={document}
        title="Site preview"
        className="min-h-0 w-full flex-1 border-0"
        onError={onError}
        hosted={{
          result,
          onInput: (data) => show(game.current?.play('author', JSON.parse(data))),
          onRestart: () => show(game.current?.restart('author')),
        }}
      />
    </div>
  );
}
