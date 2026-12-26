import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Download as DownloadIcon } from "lucide-react";
import { TopNavigationBar } from "@/components/TopNavigationBar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { version } from "../../desktop/package.json";
import { version as androidVersion } from "../../mobile/package.json";

/** Each build has a last number of its own, given to it when it is made (scripts/app-version.mjs). */
const line = (full: string) => full.split(".").slice(0, 2).join(".");

/** One fixed release, refreshed by .github/workflows/desktop.yml and android.yml, so these links never change. */
const RELEASE = "https://github.com/bobdub/swarm-space/releases/download/swarm-browser";

interface Choice {
  device: string;
  file: string;
  steps: ReactNode[];
  note?: string;
}

const CHOICES: Choice[] = [
  {
    device: "Windows 10 or 11",
    file: "Swarm-Browser-Setup.exe",
    steps: [
      "Double-click the downloaded file.",
      <>Windows will say it does not know the publisher, because the app is not signed yet. Choose <strong>More info</strong>, then <strong>Run anyway</strong>.</>,
      <>Follow the installer, and <strong>Swarm Browser</strong> opens when it is done.</>,
    ],
  },
  {
    device: "Ubuntu, Debian or Mint",
    file: "Swarm-Browser.deb",
    steps: [
      <>Double-click the downloaded file. If it does not open in your software center, right-click it and choose <strong>Open with</strong>.</>,
      <>Choose <strong>Install</strong>.</>,
      <>Open <strong>Swarm Browser</strong> from your apps.</>,
    ],
  },
  {
    device: "Other Linux",
    file: "Swarm-Browser.AppImage",
    steps: [
      <>Right-click the downloaded file and choose <strong>Properties</strong>.</>,
      "Allow it to run as a program.",
      "Double-click it. There is nothing to install.",
    ],
    note: "On Ubuntu 24.04 or later use the .deb instead: Ubuntu switches off a safety layer for this kind of file.",
  },
  {
    device: "Android phone or tablet",
    file: "Swarm-Browser.apk",
    steps: [
      "Open this page on your phone and download the file there.",
      <>Open the file. Android will ask whether your browser may install apps, because this one is not from the Play Store. Choose <strong>Settings</strong>, allow it, and go back.</>,
      <>Choose <strong>Install</strong>, then open <strong>Swarm Browser</strong> from your apps.</>,
    ],
    note: "Needs Android 9 or later. Removing the app also removes the account stored in it, so keep your Recovery Link or a backup.",
  },
];

/** Someone on a phone should not have to scroll past the computers. */
const choicesFor = (userAgent: string) =>
  /Android/.test(userAgent) ? [...CHOICES].sort((a, b) => Number(b.file.endsWith(".apk")) - Number(a.file.endsWith(".apk"))) : CHOICES;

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
            Swarm Space as an app of its own, on your computer or Android phone. It opens even when the site cannot be reached.
          </p>
          <p className="text-sm text-foreground">Version {line(version)} for computers, {line(androidVersion)} for Android</p>
          <p className="text-sm text-muted-foreground">
            It keeps itself up to date from then on. The .deb asks for your password first, and an Android phone asks you to agree.
          </p>
        </header>

        {choicesFor(navigator.userAgent).map(({ device, file, steps, note }) => (
          <Card key={file} className="p-6 space-y-4 bg-card border-border/40">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-foreground">{device}</h2>
              <Button asChild>
                <a href={`${RELEASE}/${file}`} aria-label={`Download for ${device}`}>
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
            Recovery Link there, or restore a backup. On Android, share the link to Swarm Browser.
          </p>
          <p>
            The computer files are for 64-bit Intel and AMD. On Windows you can also{" "}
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
