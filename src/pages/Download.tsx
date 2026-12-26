import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Download as DownloadIcon } from "lucide-react";
import { TopNavigationBar } from "@/components/TopNavigationBar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { version } from "../../desktop/package.json";

/** One fixed release, refreshed by .github/workflows/desktop.yml, so these links never change. */
const RELEASE = "https://github.com/bobdub/swarm-space/releases/download/swarm-browser";

interface Choice {
  computer: string;
  file: string;
  steps: ReactNode[];
  note?: string;
}

const CHOICES: Choice[] = [
  {
    computer: "Windows 10 or 11",
    file: "Swarm-Browser-Setup.exe",
    steps: [
      "Double-click the downloaded file.",
      <>Windows will say it does not know the publisher, because the app is not signed yet. Choose <strong>More info</strong>, then <strong>Run anyway</strong>.</>,
      <>Follow the installer, and <strong>Swarm Browser</strong> opens when it is done.</>,
    ],
  },
  {
    computer: "Ubuntu, Debian or Mint",
    file: "Swarm-Browser.deb",
    steps: [
      <>Double-click the downloaded file. If it does not open in your software center, right-click it and choose <strong>Open with</strong>.</>,
      <>Choose <strong>Install</strong>.</>,
      <>Open <strong>Swarm Browser</strong> from your apps.</>,
    ],
  },
  {
    computer: "Other Linux",
    file: "Swarm-Browser.AppImage",
    steps: [
      <>Right-click the downloaded file and choose <strong>Properties</strong>.</>,
      "Allow it to run as a program.",
      "Double-click it. There is nothing to install.",
    ],
    note: "On Ubuntu 24.04 or later use the .deb instead: Ubuntu switches off a safety layer for this kind of file.",
  },
];

export default function Download() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-background">
      <TopNavigationBar />
      <main className="max-w-2xl mx-auto px-4 py-8 space-y-6">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="text-muted-foreground">
          <ArrowLeft className="w-4 h-4 mr-1" /> Back
        </Button>
        <header className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">Get Swarm Browser</h1>
          <p className="text-base text-muted-foreground leading-relaxed">
            Swarm Space in a window of its own, on your computer. It opens even when the site cannot be reached.
          </p>
          <p className="text-sm text-foreground">Version {version}</p>
        </header>

        {CHOICES.map(({ computer, file, steps, note }) => (
          <Card key={file} className="p-6 space-y-4 bg-card border-border/40">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-foreground">{computer}</h2>
              <Button asChild>
                <a href={`${RELEASE}/${file}`} aria-label={`Download for ${computer}`}>
                  <DownloadIcon className="w-4 h-4 mr-2" /> Download
                </a>
              </Button>
            </div>
            <ol className="list-decimal pl-5 space-y-2 text-sm text-foreground/80 leading-relaxed">
              {steps.map((step, i) => <li key={i}>{step}</li>)}
            </ol>
            {note && <p className="text-sm text-muted-foreground">{note}</p>}
          </Card>
        ))}

        <section className="space-y-3 text-sm text-foreground/80 leading-relaxed">
          <p>
            <strong>Your account:</strong> it lives in each browser separately. To use yours in Swarm Browser, open your
            Recovery Link there, or restore a backup.
          </p>
          <p>
            These files are for 64-bit Intel and AMD computers. On Windows you can also{" "}
            <a className="text-primary underline" href={`${RELEASE}/Swarm-Browser-Portable.exe`}>run it without installing</a>.
            To check a download, compare it with the{" "}
            <a className="text-primary underline" href={`${RELEASE}/SHA256SUMS.txt`}>checksums</a>.
          </p>
          <p>
            Using it is covered by the <Link className="text-primary underline" to="/terms">Terms of Service</Link>. How your
            data is protected is on the <Link className="text-primary underline" to="/privacy">Security and Privacy</Link> page.
          </p>
        </section>
      </main>
    </div>
  );
}
