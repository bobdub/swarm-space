import { FolderPlus, PenLine, PanelsTopLeft } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { CreateProjectModal } from "@/components/CreateProjectModal";
import { TopNavigationBar } from "@/components/TopNavigationBar";
import { useAuth } from "@/hooks/useAuth";
import { getCanonicalHome } from "@/lib/routing/canonicalHome";

const CARD = "flex w-full flex-col items-start gap-2 rounded-2xl border border-primary/25 bg-card/60 p-5 text-left transition-colors hover:border-primary/60 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const Face = ({ icon: Icon, title, text }: { icon: LucideIcon; title: string; text: string }) => (
  <>
    <Icon className="h-6 w-6 text-primary" />
    <span className="font-semibold text-foreground">{title}</span>
    <span className="text-sm text-foreground/60">{text}</span>
  </>
);

/** Where every new member lands after signing up. */
export default function Welcome() {
  const { user } = useAuth();
  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="mx-auto max-w-3xl px-4 py-12">
        <h1 className="text-2xl font-display font-bold text-foreground md:text-3xl">
          Welcome{user?.displayName ? `, ${user.displayName}` : ""}
        </h1>
        <p className="mt-2 text-foreground/60">What would you like to do first?</p>
        <div className="mt-8 grid gap-4 sm:grid-cols-3">
          <Link to="/create" className={CARD}>
            <Face icon={PenLine} title="Make a post" text="Share words, pictures or a video." />
          </Link>
          <CreateProjectModal
            trigger={
              <button type="button" className={CARD}>
                <Face icon={FolderPlus} title="Start a project" text="A shared place for posts, tasks and people." />
              </button>
            }
          />
          <Link to="/sites/edit" className={CARD}>
            <Face icon={PanelsTopLeft} title="Make a page" text="Your own site, kept by the network." />
          </Link>
        </div>
        <Link to={getCanonicalHome(user)} className="mt-8 inline-block text-sm text-primary hover:underline">
          Look around first
        </Link>
      </main>
    </div>
  );
}
