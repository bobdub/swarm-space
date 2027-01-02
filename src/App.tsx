import { EntityGateBanner } from "@/components/agents/EntityGateBanner";
import { Suspense, useEffect } from "react";
import { Toaster } from "@/components/ui/toaster";
import { AppUpdateNotice } from "@/components/AppUpdateNotice";
import { IronyBadgeWatch } from "@/components/IronyBadgeWatch";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from "react-router-dom";
import { recordAppEvent } from "@/lib/uqrc/appHealth";
import { seedHealthBaseline } from "@/lib/uqrc/withHealth";
import { P2PProvider } from "@/contexts/P2PContext";
import { StreamingProvider } from "@/contexts/StreamingContext";
import { OnboardingProvider } from "@/contexts/OnboardingContext";
import { WalkthroughProvider } from "@/contexts/WalkthroughContext";
import { PreviewProvider } from "@/contexts/PreviewContext";
import WalkthroughModal from "@/components/onboarding/WalkthroughModal";
import CreditEventListener from "@/components/CreditEventListener";
import { WalletTipService } from "@/components/wallet/WalletTipService";
import { DBUpgradeOverlay } from "@/components/DBUpgradeOverlay";
import { StorageFullBanner } from "@/components/StorageFullBanner";
import { OtherTabBanner } from "@/components/OtherTabBanner";
import { TokenRecoveryBoot } from "@/components/TokenRecoveryBoot";

import { AutoMiningService } from "@/components/AutoMiningService";
import { initActivityMetricsListeners } from "@/lib/activityMetrics";

initActivityMetricsListeners();
import { StreamingBackgroundService } from "@/components/streaming/StreamingBackgroundService";
import { BrainChatLauncher } from "@/components/brain/BrainChatLauncher";
import { NetworkChatHost } from "@/components/chat/NetworkChatHost";
import { StreamNotificationBanner } from "@/components/streaming/StreamNotificationBanner";
import { PreJoinModal } from "@/components/streaming/PreJoinModal";
import { FloatingLiveDock } from "@/components/streaming/FloatingLiveDock";
import { LiveRoomVoiceHost } from "@/components/streaming/LiveRoomVoiceHost";
import { chooseLiveMic } from "@/lib/streaming/spectatedLiveRoomStore";
import { BrainSyncHost } from "@/components/brain/BrainSyncHost";
import { ChannelHost } from "@/components/channels/ChannelHost";
import { MeetingCallHost } from "@/components/meeting/MeetingCallHost";
import { BrainInviteConnection } from "@/components/brain/BrainInviteConnection";
import { ManualConnectionRunner } from "@/components/p2p/ManualConnectionRunner";
import { CallAfterUpdateHost } from "@/components/CallAfterUpdateHost";
import { PersistentAudioLayer } from "@/components/streaming/PersistentAudioLayer";
import { AvPriorityHost } from "@/components/streaming/AvPriorityHost";
import { LiveMirrorHost } from '@/components/LiveMirrorHost';
import { DeskShares } from "@/components/apps/DeskShares";
import { SwarmLinkInterceptor } from "@/components/routing/SwarmLinkInterceptor";
import { AppScreenErrorBoundary } from "@/components/routing/AppScreenErrorBoundary";
import { BackgroundPart, RootBoundary } from "@/components/routing/RootBoundaries";

import { MobileBottomBar } from "@/components/MobileBottomBar";
import { NodeDashboardEventBridge } from "@/components/p2p/NodeDashboardEventBridge";
import { MintMeMiningService } from "@/components/wallet/MintMeMiningService";
import { CoinEngravingService } from "@/components/wallet/CoinEngravingService";
import { PreviewBanner } from "@/components/PreviewBanner";
import { useStreaming } from "@/hooks/useStreaming";
import { useState } from "react";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { AccountChoiceDialog } from "@/components/auth/AccountChoiceDialog";
import { useAuthReady } from "@/hooks/useAuthReady";
import { lazyWithRetry as lazy, clearChunkReloadFlag } from "@/lib/utils/lazyWithRetry";

// ── Lazy-loaded route pages ──
const Index = lazy(() => import("./pages/Index"));
const PeerConnect = lazy(() => import("./pages/PeerConnect"));
const Auth = lazy(() => import("./pages/Auth"));
const Recover = lazy(() => import("./pages/Recover"));
const Settings = lazy(() => import("./pages/Settings"));
const Explore = lazy(() => import("./pages/Explore"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Files = lazy(() => import("./pages/Files"));
const Tasks = lazy(() => import("./pages/Tasks"));
const Planner = lazy(() => import("./pages/Planner"));
const Create = lazy(() => import("./pages/Create"));
const Profile = lazy(() => import("./pages/Profile"));
const Moderation = lazy(() => import("./pages/Moderation"));
const ProjectDetail = lazy(() => import("./pages/ProjectDetail"));
const ProjectSettings = lazy(() => import("./pages/ProjectSettings"));
const Search = lazy(() => import("./pages/Search"));
const SiteView = lazy(() => import("./pages/SiteView"));
const SwarmScan = lazy(() => import("./pages/SwarmScan"));
const TokenPage = lazy(() => import("./pages/TokenPage"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Bounties = lazy(() => import("./pages/Bounties"));
const Posts = lazy(() => import("./pages/Posts"));
const PostDetail = lazy(() => import("./pages/PostDetail"));
const BlogDetail = lazy(() => import("./pages/BlogDetail"));
const NodeDashboard = lazy(() => import("./pages/NodeDashboard"));
const Wallet = lazy(() => import("./pages/Wallet"));
const Preview = lazy(() => import("./pages/Preview"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));
const WhitepaperPage = lazy(() => import("./pages/Whitepaper"));
const PrivacyPage = lazy(() => import("./pages/Privacy"));
const AboutNetworkPage = lazy(() => import("./pages/AboutNetwork"));
const Download = lazy(() => import("./pages/Download"));
const PersonalServerGuidePage = lazy(() => import("./pages/PersonalServerGuide"));
const CustomSecureQ = lazy(() => import("./pages/CustomSecureQ"));
const ColdWalletGuide = lazy(() => import("./pages/ColdWalletGuide"));
const StorageDiagnostics = lazy(() => import("./pages/StorageDiagnostics"));
const Donate = lazy(() => import("./pages/Donate"));
const Adverts = lazy(() => import("./pages/Adverts"));
const NeuralNetworkPage = lazy(() => import("./pages/NeuralNetwork"));
const NeuralPage = lazy(() => import("./pages/Neural"));
const VirtualHub = lazy(() => import("./pages/VirtualHub"));
const BrainUniverse = lazy(() => import("./pages/BrainUniverse"));
const BrainDev = lazy(() => import("./pages/BrainDev"));
const Welcome = lazy(() => import("./pages/Welcome"));
const Meeting = lazy(() => import("./pages/Meeting"));
const OldMeetingLink = lazy(() => import("./pages/Meeting").then((m) => ({ default: m.OldMeetingLink })));
const Roleplay = lazy(() => import("./pages/Roleplay"));
const Remix = lazy(() => import("./pages/Remix"));
const Sites = lazy(() => import("./pages/Sites"));
const Arcade = lazy(() => import("./pages/Arcade"));
const NewTab = lazy(() => import("./pages/NewTab"));
const SiteEditor = lazy(() => import("./pages/SiteEditor"));
const HotBox = lazy(() => import("./pages/HotBox"));
const Agent = lazy(() => import("./pages/Agent"));
const HotBoxRequests = lazy(() => import("./components/hotbox/HotBoxRequests"));

// Preload of the Brain chunk once auth resolves with a logged-in
// user. Removes the visible "Suspense fallback → wrong page" flash some
// browsers exhibit when navigating from `/` to `/brain`.
function BrainChunkPreloader() {
  const { user, isReady } = useAuthReady();
  useEffect(() => {
    if (!isReady || !user) return;
    const load = () => { void import("./pages/BrainUniverse").catch(() => { /* the lazy route retries */ }); };
    // Behind the page being opened: the Brain is the app's largest download.
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(load, { timeout: 5000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(load, 1500);
    return () => window.clearTimeout(id);
  }, [isReady, user]);
  return null;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
    },
  },
});

function AppContent() {
  const { joinRoom, connect } = useStreaming();
  const navigate = useNavigate();
  const location = useLocation();
  const [pendingJoinRoomId, setPendingJoinRoomId] = useState<string | null>(null);

  useEffect(() => {
    clearChunkReloadFlag();
    void seedHealthBaseline();
  }, []);

  useEffect(() => {
    // Per-route navigation pulse → field. Pages that error often will
    // accumulate curvature and surface in AppHealthBadge hotspots.
    try {
      recordAppEvent("route", location.pathname || "/", { reward: 0.1 });
    } catch { /* ignore */ }
  }, [location.pathname]);

  const handleJoinStream = async (roomId: string) => {
    setPendingJoinRoomId(roomId);
  };

  const handlePreJoinComplete = async (selection: {
    audio: boolean;
    video: boolean;
    audioDeviceId?: string;
    videoDeviceId?: string;
  }) => {
    const roomId = pendingJoinRoomId;
    if (!roomId) return;
    setPendingJoinRoomId(null);
    try {
      if (typeof window !== "undefined") {
        (window as any).__swarmPreJoin = { roomId, ...selection };
        window.dispatchEvent(
          new CustomEvent("stream-prejoin-selection", {
            detail: { roomId, ...selection },
          }),
        );
      }
      await connect();
      chooseLiveMic(roomId, selection.audio);
      await joinRoom(roomId);
      navigate("/");
    } catch (error) {
      console.error("[App] Failed to join stream:", error);
    }
  };

  return (
    <>
      <PreviewBanner />
      <StorageFullBanner />
      <OtherTabBanner />
      <EntityGateBanner />
      <TokenRecoveryBoot />
      <NodeDashboardEventBridge />
      <MintMeMiningService />
      <CoinEngravingService />
      <BrainChunkPreloader />
      <ManualConnectionRunner />
      {/* A coding bot asking for a page is answered from whatever screen is open. */}
      <Suspense fallback={null}><HotBoxRequests /></Suspense>
      {/* SWARM links navigate in-app so a Brain meeting keeps running. */}
      <SwarmLinkInterceptor />
      <DeskShares />
      <LiveMirrorHost />
      <AccountChoiceDialog />

      <div className="pb-16 md:pb-0">
        <Suspense fallback={<div className="flex items-center justify-center min-h-screen"><div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full" /></div>}>
          <Routes>
            {/* Public routes — no login required */}
            <Route path="/auth" element={<Auth />} />
            <Route path="/recover" element={<Recover />} />
            <Route path="/preview" element={<Preview />} />
            <Route path="/terms" element={<TermsOfService />} />
            <Route path="/whitepaper" element={<WhitepaperPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/about-network" element={<AboutNetworkPage />} />
            <Route path="/download" element={<Download />} />
            <Route path="/downloads" element={<Navigate to="/download" replace />} />
            <Route path="/personal-server-guide" element={<PersonalServerGuidePage />} />
            <Route path="/swarm-metamask-guide" element={<Navigate to="/cold-wallet-guide" replace />} />
             <Route path="/security/custom-q" element={<CustomSecureQ />} />
             <Route path="/cold-wallet-guide" element={<ColdWalletGuide />} />
            <Route path="/storage-diagnostics" element={<StorageDiagnostics />} />
            <Route path="/neural" element={<NeuralPage />} />
            <Route path="/donate" element={<Donate />} />
            <Route path="/fundraiser" element={<Donate />} />
            <Route path="/adverts" element={<Adverts />} />
            {/* SwarmScan — public: the ledger and tokens this device holds. MetaMask adds /tx/…, /block/… and /token/… to it */}
            <Route path="/SwarmScan/:kind?/:value?" element={<SwarmScan />} />
            <Route path="/explorer" element={<Navigate to="/SwarmScan" replace />} />
            <Route path="/token/:contract" element={<TokenPage />} />
            {/* Meetings — public, so a guest with a link can walk straight in */}
            <Route path="/sites/:address/:page?" element={<SiteView />} />
            <Route path="/meetings" element={<Meeting />} />
            <Route path="/meetings/:roomName" element={<Meeting />} />
            <Route path="/meetings/:roomName/:peerId" element={<Meeting />} />
            <Route path="/chat/*" element={<OldMeetingLink />} />
            {/* Roleplay — public: guests play under their character's name */}
            <Route path="/roleplay" element={<Roleplay />} />
            {/* New tab — public: where Swarm Browser's + button lands */}
            <Route path="/new-tab" element={<NewTab />} />
            {/* Sites — public: anyone can write and preview one, publishing needs an account */}
            <Route path="/sites" element={<Sites />} />
            <Route path="/sites/edit" element={<SiteEditor />} />
            <Route path="/sites/edit/:address" element={<SiteEditor />} />
            {/* Arcade — public: anyone can play free games, adding and buying need an account */}
            <Route path="/arcade" element={<Arcade />} />
            <Route path="/arcade/:address" element={<Arcade />} />
            {/* HotBox Share — public: where a coding bot lands with its invite */}
            <Route path="/hotbox/:peerId" element={<HotBox />} />
            {/* A caretaker's bot — public: where it lands with its own link */}
            <Route path="/agent/:peerId" element={<Agent />} />
            {/* Brain dev preview — public, no auth gate. Used to QA scaffoldings. */}
            <Route path="/brain-dev" element={<BrainDev />} />

            {/* Landing page — public, no login required */}
            <Route path="/" element={<Index />} />
            <Route path="/index" element={<Index />} />

            {/* Guarded routes — require login */}
            <Route element={<AuthGuard />}>
              <Route path="/welcome" element={<Welcome />} />
              <Route path="/posts" element={<Posts />} />
              <Route path="/bounties" element={<Bounties />} />
              <Route path="/posts/:postId" element={<PostDetail />} />
              <Route path="/blog/:postId" element={<BlogDetail />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/explore" element={<Explore />} />
              <Route path="/notifications" element={<Notifications />} />
              <Route path="/moderation" element={<Moderation />} />
              <Route path="/files" element={<Files />} />
              <Route path="/tasks" element={<Tasks />} />
              <Route path="/planner" element={<Planner />} />
              <Route path="/create" element={<Create />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/u/:username" element={<Profile />} />
              <Route path="/projects/:projectId" element={<ProjectDetail />} />
              <Route path="/projects/:projectId/settings" element={<ProjectSettings />} />
              <Route path="/projects/:projectId/hub" element={<VirtualHub />} />
              <Route path="/brain" element={<BrainUniverse />} />
              <Route path="/brain/join" element={<BrainUniverse />} />
              <Route path="/connect" element={<PeerConnect />} />
              <Route path="/node-dashboard" element={<NodeDashboard />} />
              <Route path="/wallet" element={<Wallet />} />
              <Route path="/search" element={<Search />} />
              <Route path="/neural-network" element={<NeuralNetworkPage />} />
              <Route path="/remix" element={<Remix />} />
            </Route>

            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </div>

      {/* Persistent mobile bottom navigation */}
      <MobileBottomBar />

      <StreamingBackgroundService />
      <BrainChatLauncher />
      <NetworkChatHost />
      <FloatingLiveDock />
      <LiveRoomVoiceHost />
      <CallAfterUpdateHost />
      <BrainSyncHost />
      <MeetingCallHost />
      <ChannelHost />
      <PersistentAudioLayer />
      <AvPriorityHost />
      <StreamNotificationBanner onJoin={handleJoinStream} />
      <PreJoinModal
        open={pendingJoinRoomId !== null}
        roomTitle="Live room"
        onJoin={handlePreJoinComplete}
        onCancel={() => setPendingJoinRoomId(null)}
      />
    </>
  );
}

function AppScreen() {
  const location = useLocation();
  return (
    <>
      {/* Outside the screen boundary: a screen that fails (for example a
          Brain that cannot create WebGL) must not drop an invite mid-dial. */}
      <BackgroundPart name="BrainInviteConnection"><BrainInviteConnection /></BackgroundPart>
      <AppScreenErrorBoundary resetKey={location.key}>
        <AppContent />
        <WalkthroughModal />
      </AppScreenErrorBoundary>
    </>
  );
}

const App = () => (
  <RootBoundary><QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <PreviewProvider>
        <OnboardingProvider>
          <WalkthroughProvider>
            <P2PProvider>
              <StreamingProvider>
                <BackgroundPart name="CreditEventListener"><CreditEventListener /></BackgroundPart>
                <BackgroundPart name="WalletTipService"><WalletTipService /></BackgroundPart>
                <BackgroundPart name="AutoMiningService"><AutoMiningService /></BackgroundPart>
                <BackgroundPart name="DBUpgradeOverlay"><DBUpgradeOverlay /></BackgroundPart>
                <BackgroundPart name="AppUpdateNotice"><AppUpdateNotice /></BackgroundPart>
                <BackgroundPart name="IronyBadgeWatch"><IronyBadgeWatch /></BackgroundPart>
                
                
                <BackgroundPart name="Toaster"><Toaster /></BackgroundPart>
                <BackgroundPart name="Sonner"><Sonner /></BackgroundPart>
                <BrowserRouter>
                  <AppScreen />
                </BrowserRouter>
              </StreamingProvider>
            </P2PProvider>
          </WalkthroughProvider>
        </OnboardingProvider>
      </PreviewProvider>
    </TooltipProvider>
  </QueryClientProvider></RootBoundary>
);

export default App;