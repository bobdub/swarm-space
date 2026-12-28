import { useEffect, useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { InviteLinkMenu } from '@/components/routing/InviteLinkChoice';

/** `url` is the https link; in Swarm Browser the button offers the swarm:// one too. */
export function CopyLinkButton({ url, label = 'Copy invite link', hint = 'Copy this link to invite people', compact = false }: {
  url: string;
  label?: string;
  hint?: string;
  /** On phones, the icon alone. */
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      toast(hint, { description: link, duration: 20_000 });
    }
  };
  return (
    <InviteLinkMenu url={url} onPick={(link) => void copy(link)}>
      <Button size="sm" variant="outline" className="shrink-0 gap-2">
        {copied ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
        <span className={compact ? 'sr-only sm:not-sr-only' : undefined}>{copied ? 'Link copied' : label}</span>
      </Button>
    </InviteLinkMenu>
  );
}
