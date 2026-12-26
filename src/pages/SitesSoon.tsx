import { Link } from "react-router-dom";
import { TopNavigationBar } from "@/components/TopNavigationBar";

/** Stands at /sites/* until members' sites can be opened (docs/features/swarm-browser.md). */
export default function SitesSoon() {
  return (
    <div className="min-h-screen bg-background">
      <TopNavigationBar />
      <main className="max-w-xl mx-auto px-4 py-16 space-y-4 text-center">
        <h1 className="text-2xl font-bold text-foreground">Members' sites are not open yet</h1>
        <p className="text-muted-foreground">Soon you will be able to publish a small site here and visit other people's.</p>
        <Link to="/" className="text-primary underline">Back to Swarm Space</Link>
      </main>
    </div>
  );
}
