import type { AnnouncementRef } from "@/lib/announcements/tags";
import { BountyPostEmbed } from "./BountyPostEmbed";
import { LaunchPostEmbed } from "./LaunchPostEmbed";

/** The live card under a post that announces a token, a sub-chain or a bounty. Loaded only when a post has one. */
export default function AnnouncementEmbed({ news, authorId, viewerId }: { news: AnnouncementRef; authorId: string; viewerId: string | null }) {
  return news.kind === "bounty"
    ? <BountyPostEmbed bountyId={news.id} authorId={authorId} viewerId={viewerId} />
    : <LaunchPostEmbed kind={news.kind} id={news.id} authorId={authorId} />;
}
