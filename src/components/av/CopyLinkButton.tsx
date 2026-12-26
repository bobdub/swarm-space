import { useEffect, useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

export function CopyLinkButton({ url, label = 'Copy invite link', hint = 'Copy this link to invite people' }: { url: string; label?: string; hint?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      toast(hint, { description: url, duration: 20_000 });
    }
  };
  return (
    <Button size="sm" variant="outline" className="shrink-0 gap-2" onClick={() => void copy()}>
      {copied ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
      {copied ? 'Link copied' : label}
    </Button>
  );
}
