import { useEffect, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { SiteWorkspace } from '@/components/sites/editor/SiteWorkspace';
import { TopNavigationBar } from '@/components/TopNavigationBar';
import { useAuth } from '@/hooks/useAuth';
import { canUseMemberFeatures } from '@/lib/preview/guestAccess';
import { GUEST_DRAFTS, adoptGuestDraft } from '@/lib/sites/siteDrafts';

/**
 * `/sites/edit`: write a one-page site, see it live and publish it. `?new`
 * starts another one instead of opening the last draft.
 * `/sites/edit/<address>` opens one of your published sites, and `?draft=<id>`
 * brings along the draft a guest was on when they went to make an account.
 */
export default function SiteEditor() {
  const { user, isLoading } = useAuth();
  const { address } = useParams();
  const [params] = useSearchParams();
  const member = canUseMemberFeatures(user);
  const account = member && user ? user.id : GUEST_DRAFTS;
  const guestDraft = member ? params.get('draft') : null;
  const [broughtFor, setBroughtFor] = useState('');

  useEffect(() => {
    if (!guestDraft) return;
    let live = true;
    adoptGuestDraft(account, guestDraft)
      .catch((error) => console.warn('[Sites] the guest draft could not be moved', error))
      .finally(() => { if (live) setBroughtFor(account); });
    return () => { live = false; };
  }, [account, guestDraft]);

  const ready = !isLoading && (!guestDraft || broughtFor === account);
  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto w-full max-w-[110rem] px-3 pb-24 pt-4">
        <Link to="/sites" className="mb-1 inline-flex items-center gap-1 text-sm text-foreground/70 hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" /> Sites
        </Link>
        <h1 className="mb-3 text-lg font-semibold tracking-tight">Site editor</h1>
        {ready
          ? <SiteWorkspace key={`${account}|${address ?? ''}`} account={account} member={member} address={address} startNew={params.has('new')} />
          : <Loader2 aria-label="Opening the editor" className="mx-auto mt-20 h-6 w-6 animate-spin text-primary" />}
      </main>
    </div>
  );
}
