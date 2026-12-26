import { Link } from "react-router-dom";
import { TopNavigationBar } from "@/components/TopNavigationBar";

/** Stands at /sites/* until the pages for making and listing sites are in (docs/features/swarm-browser.md). */
export default function SitesSoon() {
  return (
    <div className="min-h-screen bg-background">
      <TopNavigationBar />
      <main className="max-w-xl mx-auto px-4 py-16 space-y-4 text-center">
        <h1 className="text-2xl font-bold text-foreground">Making sites is not open yet</h1>
        <p className="text-muted-foreground">You can already visit a member's site by its address. Soon you will be able to publish your own here.</p>
        <Link to="/" className="text-primary underline">Back to Swarm Space</Link>
      </main>
    </div>
  );
}
