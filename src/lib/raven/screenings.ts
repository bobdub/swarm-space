/**
 * The Raven · the screening wall: DWMW episodes from YouTube.
 *
 * Voluntary viewing only. Watching earns no star, credit or token and nothing
 * about it is recorded: YouTube's player rules forbid rewarding views, and the
 * plan keeps YouTube apart from any funded screening quest.
 *
 * The rest of the game never talks to a server, so the player is not loaded
 * until someone presses play. It uses YouTube's privacy-enhanced address.
 */
import type { Line } from "./crew"

export interface Episode {
  title: string
  /** The id in the episode's YouTube address, after "watch?v=". */
  videoId: string
}

export interface Channel {
  name: string
  /** The public channel page. */
  url: string
  /** Every episode the screening wall plays, oldest first, as one list. */
  episodes: readonly Episode[]
}

/**
 * Mythtropica and the main show play as one list (bobdub, 23 December 2026).
 * They are separate playlists on YouTube, and its player takes only one, so the
 * episodes are named here. Add a new episode at the end. The channel's whole
 * uploads list is no substitute: it is mostly live streams of up to 12 hours.
 */
export const DWMW_CHANNEL: Channel = {
  name: "Dude, Where’s My Wallet?",
  url: "https://www.youtube.com/@DudeWheresMyWallet",
  episodes: [
    { title: "Mythtropica Episode 1", videoId: "PpXRIBRxzaM" },
    { title: "Mythtropica Episode 2: Plato Wings", videoId: "CqZNxCr806c" },
    { title: "The Volcano of Imagination", videoId: "NieWGvLflMk" },
    { title: "Can You Hear Me?", videoId: "XLYR1Vgn0Fo" },
    { title: "Sucked into the Feed", videoId: "c1NHuY8JYFg" },
    { title: "Nothing To Trade With", videoId: "1XctRJN94N0" },
    { title: "Botty Learns Trading", videoId: "v33NXFZDOlE" },
    { title: "The Dragon's Liquidity", videoId: "T--P1ehLpvA" },
  ],
}

/**
 * The player address: starts at the first episode, then plays the rest in
 * order. The first is in the list as well, or YouTube skips to the second.
 * `autoplay` is for a click that already means “play”.
 */
export function episodesPlayerUrl(channel: Channel, autoplay = false): string {
  const ids = channel.episodes.map((e) => e.videoId)
  return `https://www.youtube-nocookie.com/embed/${ids[0]}?playlist=${ids.join(",")}&playsinline=1&rel=0${autoplay ? "&autoplay=1" : ""}`
}

export const SCREENING_LINES: Line[] = [
  { speaker: "Mike", text: "Dude, we’re on the wall." },
  { speaker: "Bob", text: "If we watch from the beginning, will we see where you put it?" },
  { speaker: "Roger", text: "I have reviewed the footage. The wallet leaves the frame early and does not return." },
]
