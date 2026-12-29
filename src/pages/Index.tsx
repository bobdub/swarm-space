import { TopNavigationBar } from "@/components/TopNavigationBar";
import { HeroSection } from "@/components/HeroSection";
import { FeatureHighlights } from "@/components/FeatureHighlights";
import { SoftwareSection } from "@/components/SoftwareSection";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { RestoringSession } from "@/components/auth/RestoringSession";
import { useSession } from "@/hooks/useSession";
import { usePreview } from "@/contexts/PreviewContext";
import { SwarmApprovalCard } from "@/components/onboarding/SwarmApprovalCard";
import { SignupWizard } from "@/components/onboarding/SignupWizard";
import type { UserMeta } from "@/lib/auth";
import { getCanonicalHome, signupLanding } from "@/lib/routing/canonicalHome";
import { loadConnectionState, updateConnectionState } from "@/lib/p2p/connectionState";
import { setFeatureFlag } from "@/config/featureFlags";

export default function Index() {
  const { user, status, storageUnavailable } = useSession();
  const isReady = status !== "unknown";
  const { isPreviewMode } = usePreview();
  const [signupOpen, setSignupOpen] = useState(false);
  const navigate = useNavigate();

  // Redirect to preview page if in preview mode
  useEffect(() => {
    if (isPreviewMode) {
      navigate('/preview', { replace: true });
    }
  }, [isPreviewMode, navigate]);

  const handleSignupComplete = (_user: UserMeta) => {
    try {
      const storedConnection = loadConnectionState();
      const isBuilder = storedConnection.mode === 'builder';
      setFeatureFlag('swarmMeshMode', !isBuilder);
      updateConnectionState({
        enabled: true,
        mode: isBuilder ? 'builder' : 'swarm',
      });
    } catch (error) {
      console.warn('[Index] Failed to prime connection state after signup', error);
    }
    // The sign-up stays open until then, so the redirect below can't come first.
    navigate(signupLanding(), { replace: true });
  };

  // Single, deterministic redirect: once auth has resolved, logged-in users
  // go straight to the Brain lobby. No rAF safety nets, no double effects —
  // the session store gives every consumer the same answer on the same tick.
  if (isReady && user && !isPreviewMode && !signupOpen) {
    return <Navigate to={getCanonicalHome(user)} replace />;
  }
  // A member must not be shown the visitors' page while their account opens.
  // Storage that can't be read may stay so: a visitor still gets the page.
  if (!isReady && !storageUnavailable) return <RestoringSession />;

  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <HeroSection />
      <FeatureHighlights />
      <SoftwareSection />

      {/* SWARM Approval Card for unauthenticated visitors */}
      <div className="px-6 py-16 md:py-24 bg-gradient-to-b from-transparent via-primary/5 to-transparent">
        <div className="max-w-4xl mx-auto">
          <SwarmApprovalCard onAccept={() => setSignupOpen(true)} />
        </div>
      </div>

      {/* Footer CTA */}
      <div className="px-6 py-16 text-center">
        <div className="max-w-2xl mx-auto animate-fade-in">
          <h2 className="text-2xl md:text-3xl font-display font-bold mb-4 text-foreground">
            Ready to take control of your data?
          </h2>
          <p className="text-foreground/60 mb-8">
            Join the decentralized revolution. No servers, no tracking, just you and your creativity.
          </p>
          <Button
            size="lg"
            className="bg-gradient-to-r from-primary to-secondary hover:shadow-[0_0_30px_hsla(326,71%,62%,0.5)]"
            onClick={() => setSignupOpen(true)}
          >
            Get Started
          </Button>
        </div>
      </div>

      {/* Landing footer links */}
      <footer className="border-t border-border/30 bg-muted/10 px-6 py-8">
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-6 text-sm text-muted-foreground">
          <Link to="/terms" className="hover:text-foreground transition-colors">Terms</Link>
          <Link to="/privacy" className="hover:text-foreground transition-colors">Privacy</Link>
          <Link to="/about-network" className="hover:text-foreground transition-colors">About</Link>
          <Link to="/donate" className="hover:text-foreground transition-colors">Donate</Link>
          <Link to="/download" className="hover:text-foreground transition-colors">Desktop app</Link>
          <a
            href="https://github.com/bobdub/swarm-space/"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground transition-colors"
          >
            GitHub
          </a>
        </div>
      </footer>

      <SignupWizard
        open={signupOpen}
        onComplete={handleSignupComplete}
        onDismiss={() => setSignupOpen(false)}
      />
    </div>
  );
}
