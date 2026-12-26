import { Link } from 'react-router-dom';
import { P2PStatusIndicator } from '@/components/P2PStatusIndicator';
import { SearchHome } from '@/components/sites/SearchHome';

/** `/new-tab`, which Swarm Browser's + button and Ctrl/Cmd+T open: a search, the newest pages known here, and a way to make one. */
export default function NewTab() {
  return (
    <>
      {/* This page has no app header. A running call's bar goes right below (CallBar). */}
      <div className="fixed right-3 top-2 z-40 rounded-full border border-border bg-card/95"><P2PStatusIndicator showPeers /></div>
      <SearchHome path="/new-tab" more={<Link to="/sites" className="text-sm text-primary underline-offset-4 hover:underline">All sites</Link>} />
    </>
  );
}
