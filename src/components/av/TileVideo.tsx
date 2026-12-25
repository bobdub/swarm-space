/** One call stream in one <video>. Always muted by its callers: PersistentAudioLayer plays the sound. */
import { useEffect, useRef } from "react";
import { LOCAL_INPUT_SWITCHED_EVENT, getExistingWebRTCManager } from "@/lib/webrtc/manager";

export function TileVideo({
  stream,
  muted,
  className,
  screenOf,
  screenView = "preview",
}: {
  stream: MediaStream;
  muted: boolean;
  className?: string;
  /** Peer whose screen this shows; they are told how big it is drawn. */
  screenOf?: string;
  /** Full size, or a thumbnail / small viewer that needs far less. */
  screenView?: "full" | "preview";
}) {
  const ref = useRef<HTMLVideoElement>(null);
  // While mounted, ask the sharer for only the quality this element needs.
  useEffect(() => {
    if (!screenOf) return;
    return getExistingWebRTCManager()?.watchRemoteScreen(screenOf, screenView);
  }, [screenOf, screenView]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    // Tracks join the bound stream later; restart playback when they do.
    const kick = () => { void el.play().catch(() => {}); };
    // A camera switch swaps the track in place; re-attach so it renders.
    const rebind = () => { el.srcObject = null; el.srcObject = stream; kick(); };
    stream.addEventListener("addtrack", kick);
    stream.addEventListener(LOCAL_INPUT_SWITCHED_EVENT, rebind);
    kick();
    return () => {
      stream.removeEventListener("addtrack", kick);
      stream.removeEventListener(LOCAL_INPUT_SWITCHED_EVENT, rebind);
      // Release the decoder now rather than whenever the element is collected.
      // The tracks belong to the call, so they are not stopped here.
      el.pause();
      el.srcObject = null;
    };
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted={muted} className={className} />;
}
