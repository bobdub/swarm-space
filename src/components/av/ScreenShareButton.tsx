import { MonitorUp, MonitorX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { canShareScreen } from '@/lib/webrtc/shareScreen';

/** Share or stop sharing your screen from a call's small bar. Not shown where the browser cannot share. */
export function ScreenShareButton({ sharing, busy, onClick }: { sharing: boolean; busy: boolean; onClick: () => void }) {
  if (!sharing && !canShareScreen()) return null;
  const label = sharing ? 'Stop sharing your screen' : 'Share your screen';
  return (
    <Button
      type="button" size="icon" variant="ghost" className={`h-8 w-8 shrink-0 ${sharing ? 'text-primary' : ''}`}
      disabled={busy} onClick={onClick} aria-label={label} title={label}
    >
      {sharing ? <MonitorX className="h-4 w-4" /> : <MonitorUp className="h-4 w-4" />}
    </Button>
  );
}
