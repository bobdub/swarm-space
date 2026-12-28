import { AppWindow, Download } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { version } from "../../desktop/package.json";
import { version as androidVersion } from "../../mobile/package.json";

/** The landing page's software area: Swarm Browser. */
export function SoftwareSection() {
  return (
    <section id="software" aria-labelledby="software-title" className="px-6 py-16">
      <div className="max-w-4xl mx-auto">
        <h2 id="software-title" className="text-3xl md:text-4xl font-display font-bold mb-8 text-center text-foreground">
          Software
        </h2>
        <Card className="flex flex-col sm:flex-row sm:items-center gap-6 border-primary/20 bg-gradient-to-br from-primary/20 to-secondary/5 backdrop-blur-sm p-6 md:p-8">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[hsla(245,70%,10%,0.75)]">
            <AppWindow className="h-8 w-8 text-secondary" aria-hidden />
          </div>
          <div className="flex-1 space-y-2">
            <h3 className="text-xl font-semibold text-foreground">Swarm Browser</h3>
            <p className="text-sm text-foreground/70 leading-relaxed">
              Swarm Space as an app on your computer or Android phone. Find and publish members' sites, and open it even when
              this site cannot be reached.
            </p>
            <p className="text-sm text-foreground/60">Version {version} for Windows and Linux, {androidVersion} for Android</p>
          </div>
          <Button asChild size="lg">
            <Link to="/download?what=browser"><Download className="w-4 h-4 mr-2" /> Get Swarm Browser</Link>
          </Button>
        </Card>
      </div>
    </section>
  );
}
