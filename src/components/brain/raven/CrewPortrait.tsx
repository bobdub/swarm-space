/**
 * The Raven · a crew member's portrait for HTML layers (ship log, cabin HUD).
 *
 * Shows the still first. When motion is allowed (the player's setting and the
 * system's reduced-motion preference) it plays the silent clip on a loop with
 * the still as its poster. No canvas, no network beyond the two media files.
 */
import { useEffect, useState, type CSSProperties } from "react"
import { clipFor, portraitFor, type CrewPortrait as Portrait } from "../../../lib/raven/portraits"

export interface CrewPortraitProps {
  /** A speaker or quest giver as written in crew.ts, e.g. "Roger and Mike". */
  who: string
  /** Picks a stable clip, e.g. the goal id. */
  clipKey?: string
  /** Always this one of the character's clips, by position in portraits.ts. */
  clip?: number
  /** Player's motion setting. Reduced-motion systems always get the still. */
  motion?: boolean
  /** Edge length in rem. */
  size?: number
  className?: string
}

export function CrewPortrait({ who, clipKey, clip, motion = true, size = 4, className }: CrewPortraitProps) {
  const portrait = portraitFor(who)
  const reduced = usePrefersReducedMotion()
  const [failed, setFailed] = useState(false)
  if (!portrait || failed) return null
  return <PortraitMedia portrait={portrait} clipKey={clipKey ?? who} clip={clip} animate={motion && !reduced} size={size} className={className} onError={() => setFailed(true)} />
}

function PortraitMedia({
  portrait,
  clipKey,
  clip,
  animate,
  size,
  className,
  onError,
}: {
  portrait: Portrait
  clipKey: string
  clip?: number
  animate: boolean
  size: number
  className?: string
  onError: () => void
}) {
  const c = (clip === undefined ? undefined : portrait.clips[clip]) ?? clipFor(portrait, clipKey)
  const style: CSSProperties = {
    display: "block",
    width: `${size}rem`,
    height: `${size}rem`,
    objectFit: "cover",
    objectPosition: c.focus ?? "50% 30%",
    borderRadius: "50%",
    border: "2px solid #e0a64a",
    background: "#0e0a1a",
    flex: "none",
  }
  return animate && c.video ? (
    <video
      className={className}
      style={style}
      src={c.video}
      poster={c.still}
      autoPlay
      muted
      loop
      playsInline
      preload="metadata"
      aria-label={portrait.alt}
      role="img"
      onError={onError}
      data-crew={portrait.id}
    />
  ) : (
    <img className={className} style={style} src={c.still} alt={portrait.alt} loading="lazy" decoding="async" onError={onError} data-crew={portrait.id} />
  )
}

export function usePrefersReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)"
  const get = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches
  const [reduced, setReduced] = useState(get)
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return
    const m = window.matchMedia(query)
    const on = () => setReduced(m.matches)
    m.addEventListener?.("change", on)
    return () => m.removeEventListener?.("change", on)
  }, [])
  return reduced
}
