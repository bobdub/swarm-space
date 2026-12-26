import { useEffect, useState } from 'react';
import { botCode } from '@/lib/hotbox/hotboxWire';

/** The short code of a bot's key, the same on the owner's screen and the bot's. */
export function BotCode({ bot }: { bot: string }) {
  const [code, setCode] = useState('');
  useEffect(() => {
    let live = true;
    void botCode(bot).then((made) => { if (live) setCode(made); });
    return () => { live = false; };
  }, [bot]);
  return <code className="whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-foreground">{code || '…'}</code>;
}
