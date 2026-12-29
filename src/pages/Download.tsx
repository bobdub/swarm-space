import type { ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AppWindow, ArrowLeft, Download as DownloadIcon, ExternalLink, Laptop, Monitor, Smartphone, Terminal, Usb, type LucideIcon } from "lucide-react";
import { TopNavigationBar } from "@/components/TopNavigationBar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { version } from "../../desktop/package.json";
import { version as androidVersion } from "../../mobile/package.json";

/** Each build has a last number of its own, given to it when it is made (scripts/app-version.mjs). */
const line = (full: string) => full.split(".").slice(0, 2).join(".");

/** Two fixed releases. desktop.yml and android.yml refresh the first, swarmos.yml, swarmos-window.yml and swarmos-windows.yml the second. */
const BROWSER = "https://github.com/bobdub/swarm-space/releases/download/swarm-browser";
const OS = "https://github.com/bobdub/swarm-space/releases/download/swarmos";
/** The image has its version in its name and comes in parts when it is large, so only this page can be linked. */
const OS_PAGE = "https://github.com/bobdub/swarm-space/releases/tag/swarmos";

interface Option {
  id: string;
  icon: LucideIcon;
  label: string;
  hint: string;
}

interface Software extends Option {
  title: string;
  version: ReactNode;
  /** What to have or know before downloading. */
  before?: ReactNode;
  action: { label: string; href: string; page?: boolean };
  others?: { label: string; href: string }[];
  /** Which of the files to take. */
  choice?: ReactNode;
  steps: ReactNode[];
  note?: ReactNode;
  checksums: { label: string; href: string };
}

const unsigned = (
  <>Windows will say it does not know the publisher, because the app is not signed yet. Choose <strong>More info</strong>, then <strong>Run anyway</strong>.</>
);
const installDeb = [
  <>Double-click the downloaded file. If it does not open in your software center, right-click it and choose <strong>Open with</strong>.</>,
  <>Choose <strong>Install</strong>.</>,
];
/** What the files for ARM are for, where most computers are Intel or AMD. */
const forArm = "The first is for 64-bit Intel and AMD, which most computers have. Take the one for ARM if yours has an ARM processor";
const browserSums = { label: "SHA256SUMS.txt", href: `${BROWSER}/SHA256SUMS.txt` };
const osSums = { label: "SHA256SUMS.txt", href: `${OS}/SHA256SUMS.txt` };
const firstOsStart = <>Open <strong>SwarmOS</strong> from your apps. The first start installs Swarm Browser if you don't have it.</>;
const closeOs = <>The <strong>Menu</strong> button, then <strong>Close SwarmOS</strong>, brings you back to your own desktop.</>;
const osVersion = <>The newest version is named on the <a className="text-primary underline" href={OS_PAGE}>release page</a></>;

const WHAT: Option[] = [
  { id: "browser", icon: AppWindow, label: "Browser", hint: "Swarm Space as an app of its own, on your computer or Android phone" },
  { id: "os", icon: Monitor, label: "OS", hint: "SwarmOS, a whole desktop that starts straight into SWARM" },
];

const KINDS: Option[] = [
  { id: "app", icon: Laptop, label: "OS App", hint: "Opens on the Windows or Linux you have, which stays as it is" },
  { id: "bootable", icon: Usb, label: "Bootable OS", hint: "Starts a computer from a USB stick" },
];

const BROWSERS: Software[] = [
  {
    id: "android",
    icon: Smartphone,
    label: "Android",
    hint: "Phone or tablet",
    title: "Swarm Browser for Android",
    version: `Version ${line(androidVersion)}`,
    action: { label: "Download", href: `${BROWSER}/Swarm-Browser.apk` },
    steps: [
      "Open this page on your phone and download the file there.",
      <>Open the file. Android will ask whether your browser may install apps, because this one is not from the Play Store. Choose <strong>Settings</strong>, allow it, and go back.</>,
      <>Choose <strong>Install</strong>, then open <strong>Swarm Browser</strong> from your apps.</>,
    ],
    note: "Needs Android 9 or later. Removing the app also removes the account stored in it, so keep your Recovery Link or a backup.",
    // The computers' list does not have this file: the two are built apart.
    checksums: { label: "Swarm-Browser.apk.sha256", href: `${BROWSER}/Swarm-Browser.apk.sha256` },
  },
  {
    id: "windows",
    icon: Monitor,
    label: "Windows",
    hint: "Windows 10 or 11",
    title: "Swarm Browser for Windows",
    version: `Version ${line(version)}`,
    action: { label: "Download", href: `${BROWSER}/Swarm-Browser-Setup.exe` },
    others: [
      { label: "Download portable", href: `${BROWSER}/Swarm-Browser-Portable.exe` },
      { label: "Download for ARM", href: `${BROWSER}/Swarm-Browser-Setup-arm64.exe` },
      { label: "Portable for ARM", href: `${BROWSER}/Swarm-Browser-Portable-arm64.exe` },
    ],
    choice: <>{forArm}, such as a Snapdragon: Windows names it under <strong>Settings</strong>, <strong>System</strong>, <strong>About</strong>. The portable ones run as they are, without installing.</>,
    steps: [
      "Double-click the downloaded file.",
      unsigned,
      <>Follow the installer, and <strong>Swarm Browser</strong> opens when it is done.</>,
    ],
    checksums: browserSums,
  },
  {
    id: "mac",
    icon: Laptop,
    label: "Mac",
    hint: "Apple or Intel processor",
    title: "Swarm Browser for Mac",
    version: `Version ${line(version)}`,
    action: { label: "Download for Apple", href: `${BROWSER}/Swarm-Browser-arm64.dmg` },
    others: [{ label: "Download for Intel", href: `${BROWSER}/Swarm-Browser-x64.dmg` }],
    choice: <>In the Apple menu choose <strong>About This Mac</strong>. A chip named M1, M2 or later is from Apple. Macs from before late 2020 have Intel.</>,
    steps: [
      <>Open the downloaded file and drag <strong>Swarm Browser</strong> into <strong>Applications</strong>.</>,
      "Open it from there. macOS will refuse, because the app is not signed with a certificate from Apple yet. Close the message.",
      <>Open <strong>System Settings</strong>, then <strong>Privacy &amp; Security</strong>, scroll down and choose <strong>Open Anyway</strong> next to Swarm Browser. This is needed once for each version.</>,
    ],
    checksums: browserSums,
  },
  {
    id: "linux",
    icon: Terminal,
    label: "Linux (.deb)",
    hint: "Ubuntu, Debian or Mint",
    title: "Swarm Browser for Ubuntu, Debian or Mint",
    version: `Version ${line(version)}`,
    action: { label: "Download", href: `${BROWSER}/Swarm-Browser.deb` },
    others: [{ label: "Download for ARM", href: `${BROWSER}/Swarm-Browser-arm64.deb` }],
    choice: <>{forArm}.</>,
    steps: [...installDeb, <>Open <strong>Swarm Browser</strong> from your apps.</>],
    checksums: browserSums,
  },
  {
    id: "linux-rpm",
    icon: Terminal,
    label: "Linux (.rpm)",
    hint: "Fedora or RHEL",
    title: "Swarm Browser for Fedora or RHEL",
    version: `Version ${line(version)}`,
    action: { label: "Download", href: `${BROWSER}/Swarm-Browser.rpm` },
    others: [{ label: "Download for ARM", href: `${BROWSER}/Swarm-Browser-arm64.rpm` }],
    choice: <>{forArm}.</>,
    steps: [
      "Open a terminal in the folder with the downloaded file.",
      <>Type <code>sudo dnf install ./Swarm-Browser.rpm</code>, or <code>./Swarm-Browser-arm64.rpm</code> at the end for ARM. The software center may refuse the file, because the package is not signed.</>,
      <>Open <strong>Swarm Browser</strong> from your apps.</>,
    ],
    checksums: browserSums,
  },
  {
    id: "linux-other",
    icon: Terminal,
    label: "Linux (Other)",
    hint: "Any other Linux",
    title: "Swarm Browser for other Linux",
    version: `Version ${line(version)}`,
    action: { label: "Download", href: `${BROWSER}/Swarm-Browser.AppImage` },
    others: [{ label: "Download for ARM", href: `${BROWSER}/Swarm-Browser-arm64.AppImage` }],
    choice: <>{forArm}.</>,
    steps: [
      <>Right-click the downloaded file and choose <strong>Properties</strong>.</>,
      "Allow it to run as a program.",
      "Double-click it. There is nothing to install.",
    ],
    note: "On Ubuntu 24.04 or later use the .deb instead: Ubuntu switches off a safety layer for this kind of file.",
    checksums: browserSums,
  },
];

const OS_APPS: Software[] = [
  {
    id: "windows",
    icon: Monitor,
    label: "Windows",
    hint: "Windows 10 or 11",
    title: "SwarmOS for Windows",
    version: osVersion,
    before: (
      <>
        <strong>This is the whole SwarmOS, the same system as on a USB stick,</strong> in a window of its own. The first start
        downloads it, about 2 GB. It keeps its own files, apart from those of Windows.
      </>
    ),
    action: { label: "Download", href: `${OS}/SwarmOS.exe` },
    others: [{ label: "Desktop only, for ARM", href: `${OS}/SwarmOS-Overlay-arm64.exe` }],
    choice: (
      <>
        The first is for 64-bit Intel and AMD, which most computers have. The whole SwarmOS does not run in Windows on ARM processors yet, such as a
        Snapdragon: Windows names yours under <strong>Settings</strong>, <strong>System</strong>, <strong>About</strong>. The one for ARM is
        only the SwarmOS desktop over Windows 11, without the Software Manager, the Update Manager and SwarmOS's own programs. It
        needs <Link className="text-primary underline" to="/download?what=browser&system=windows">Swarm Browser for Windows</Link> installed first.
      </>
    ),
    steps: [
      "Double-click the downloaded file. There is nothing to install.",
      unsigned,
      <>To be fast, SwarmOS needs a part of Windows named <strong>Windows Hypervisor Platform</strong>. The app offers to turn it on: Windows then asks for an administrator and restarts once.</>,
      "Wait while it downloads SwarmOS, then follow its set-up. That happens once.",
      <>Closing the window shuts SwarmOS down. So does <strong>Menu</strong>, then <strong>Turn off</strong>.</>,
    ],
    note: <>The one for ARM is checked with <a className="text-primary underline" href={`${OS}/SwarmOS-Overlay-arm64.exe.sha256`}>SwarmOS-Overlay-arm64.exe.sha256</a>.</>,
    checksums: { label: "SwarmOS.exe.sha256", href: `${OS}/SwarmOS.exe.sha256` },
  },
  {
    id: "mac",
    icon: Laptop,
    label: "Mac",
    hint: "Apple or Intel processor",
    title: "SwarmOS for Mac",
    version: osVersion,
    before: (
      <>
        <strong>Install Swarm Browser first.</strong> SwarmOS opens the one installed on your Mac.{" "}
        <Link className="text-primary underline" to="/download?what=browser&system=mac">Get Swarm Browser for Mac</Link>
      </>
    ),
    action: { label: "Download", href: `${OS}/SwarmOS.dmg` },
    steps: [
      <>Open the downloaded file and drag <strong>SwarmOS</strong> into <strong>Applications</strong>.</>,
      "Open it from there. macOS will refuse, because the app is not signed with a certificate from Apple yet. Close the message.",
      <>Open <strong>System Settings</strong>, then <strong>Privacy &amp; Security</strong>, scroll down and choose <strong>Open Anyway</strong> next to SwarmOS.</>,
      <>SwarmOS lies over your desktop and the Dock. <strong>Menu</strong>, then <strong>Close SwarmOS</strong>, brings macOS back as you left it.</>,
    ],
    note: "One file for Apple and Intel processors, on macOS 11 or later.",
    checksums: { label: "SwarmOS.dmg.sha256", href: `${OS}/SwarmOS.dmg.sha256` },
  },
  {
    id: "linux",
    icon: Terminal,
    label: "Linux (.deb)",
    hint: "Ubuntu, Debian or Mint",
    title: "SwarmOS for Ubuntu, Debian or Mint",
    version: osVersion,
    action: { label: "Download", href: `${OS}/SwarmOS.deb` },
    steps: [...installDeb, firstOsStart, closeOs],
    note: "For 64-bit Intel, AMD and ARM.",
    checksums: osSums,
  },
  {
    id: "linux-rpm",
    icon: Terminal,
    label: "Linux (.rpm)",
    hint: "Fedora",
    title: "SwarmOS for Fedora",
    version: osVersion,
    action: { label: "Download", href: `${OS}/SwarmOS.rpm` },
    others: [{ label: "Download for ARM", href: `${OS}/SwarmOS-arm64.rpm` }],
    choice: <>{forArm}.</>,
    steps: [
      "Open a terminal in the folder with the downloaded file.",
      <>Type <code>sudo dnf install ./SwarmOS.rpm</code>, or <code>./SwarmOS-arm64.rpm</code> at the end for ARM. The software center may refuse the file, because the package is not signed.</>,
      firstOsStart,
      closeOs,
    ],
    checksums: osSums,
  },
];

const BOOTABLE: Software = {
  ...KINDS[1],
  title: "Bootable SwarmOS",
  version: osVersion,
  before: (
    <>
      <strong>You need a USB stick of 8 GB or more, and everything on it is erased.</strong> Take a larger one if you want to
      add programs. The computer has to be 64-bit Intel or AMD, or 64-bit ARM that starts with UEFI.
    </>
  ),
  action: { label: "Open the release page", href: OS_PAGE, page: true },
  steps: [
    <>On the release page, under <strong>Assets</strong>, download the file that starts with <strong>SwarmOS-</strong> and ends in <strong>.iso</strong>. For a computer with an ARM processor, take the one that ends in <strong>-arm64.iso</strong>. For every other computer, take the one without arm64 in its name.</>,
    <>If there are files ending in <strong>.iso.00</strong> and <strong>.iso.01</strong> instead, the image comes in parts. Download them all, then join them with the line that the release page gives for your computer.</>,
    <>Write the image to the stick with <a className="text-primary underline" href="https://etcher.balena.io" target="_blank" rel="noopener noreferrer">balenaEtcher</a>, or with <a className="text-primary underline" href="https://rufus.ie" target="_blank" rel="noopener noreferrer">Rufus</a>. When Rufus asks, choose <strong>DD Image mode</strong>: a stick written in ISO mode can't keep your account.</>,
    "Restart the computer with the stick in it, and choose the stick to start from. The key for that is often F12, F9 or Esc, pressed while the computer starts.",
  ],
  checksums: { label: "SHA256SUMS.txt", href: `${OS}/SHA256SUMS.txt` },
};

/** The system this page is open on, where the browser tells. It can't tell one Linux from another. */
const thisSystem = ({ userAgent, maxTouchPoints }: Navigator) => {
  if (/Android/.test(userAgent)) return "android";
  if (/Windows NT/.test(userAgent)) return "windows";
  // An iPad says it is a Mac, but no Mac has a touch screen.
  return /Macintosh/.test(userAgent) && !maxTouchPoints ? "mac" : null;
};

function Picker({ step, question, options, picked, onPick }: {
  step: number;
  question: string;
  options: Option[];
  picked?: string;
  onPick: (id: string) => void;
}) {
  return (
    <section aria-labelledby={`step-${step}`} className="space-y-3">
      <h2 id={`step-${step}`} className="text-lg font-bold text-foreground">
        <span className="text-primary">{step}.</span> {question}
      </h2>
      <div role="group" aria-labelledby={`step-${step}`} className="grid gap-3 sm:grid-cols-2">
        {options.map(({ id, icon: Icon, label, hint }) => (
          <button
            key={id}
            type="button"
            aria-pressed={picked === id}
            onClick={() => onPick(id)}
            className={cn(
              "flex items-center gap-4 rounded-xl border p-4 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              picked === id ? "border-primary bg-primary/15" : "border-border/40 bg-card hover:border-primary/50 hover:bg-muted/40",
            )}
          >
            <Icon className={cn("h-7 w-7 shrink-0", picked === id ? "text-primary" : "text-muted-foreground")} aria-hidden />
            <span className="min-w-0">
              <span className="block font-semibold text-foreground">{label}</span>
              <span className="block text-sm text-muted-foreground">{hint}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function SoftwareCard({ software: { title, version, before, action, others, choice, steps, note, checksums } }: { software: Software }) {
  const Icon = action.page ? ExternalLink : DownloadIcon;
  return (
    <Card role="region" aria-label={title} className="p-6 space-y-4 bg-card border-border/40">
      <div className="space-y-1">
        <h2 className="text-xl font-bold text-foreground">{title}</h2>
        <p className="text-sm text-muted-foreground">{version}</p>
      </div>
      {before && <p className="rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm text-foreground leading-relaxed">{before}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild>
          <a href={action.href} {...(action.page && { target: "_blank", rel: "noopener noreferrer" })}>
            <Icon className="w-4 h-4 mr-2" /> {action.label}
          </a>
        </Button>
        {others?.map(({ label, href }) => <Button key={href} asChild variant="outline"><a href={href}>{label}</a></Button>)}
      </div>
      {choice && <p className="text-sm text-muted-foreground">{choice}</p>}
      <ol className="list-decimal pl-5 space-y-2 text-sm text-foreground/80 leading-relaxed">
        {steps.map((step, i) => <li key={i}>{step}</li>)}
      </ol>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      <p className="text-sm text-muted-foreground">
        To check a download, compare it with <a className="text-primary underline" href={checksums.href}>{checksums.label}</a>.
      </p>
    </Card>
  );
}

export default function Download() {
  const navigate = useNavigate();
  // The choices are in the address, so a link can lead straight to one of them.
  const [params, setParams] = useSearchParams();
  const pick = (choices: Record<string, string>) => setParams(choices, { replace: true });

  const what = WHAT.find(({ id }) => id === params.get("what"))?.id;
  const kind = what === "os" ? KINDS.find(({ id }) => id === params.get("kind"))?.id : undefined;
  const systems = what === "browser" ? BROWSERS : kind === "app" ? OS_APPS : null;
  const wanted = params.get("system") ?? thisSystem(navigator);
  const system = systems?.find(({ id }) => id === wanted);
  const software = kind === "bootable" ? BOOTABLE : system;

  return (
    <div className="min-h-screen bg-background">
      <TopNavigationBar />
      <main className="max-w-2xl mx-auto px-4 py-8 space-y-8">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="text-muted-foreground">
          <ArrowLeft className="w-4 h-4 mr-1" /> Back
        </Button>
        <header className="space-y-2">
          <h1 className="text-3xl font-bold text-foreground">SWARM Software</h1>
          <p className="text-base text-muted-foreground leading-relaxed">Install Swarm software for your device</p>
        </header>

        <Picker step={1} question="What are you looking for?" options={WHAT} picked={what} onPick={(id) => pick({ what: id })} />
        {what === "os" && (
          <Picker step={2} question="How do you want to run it?" options={KINDS} picked={kind} onPick={(id) => pick({ what, kind: id })} />
        )}
        {systems && (
          <Picker
            step={kind ? 3 : 2}
            question="Which system do you have?"
            options={systems}
            picked={system?.id}
            onPick={(id) => pick({ ...(kind ? { what: "os", kind } : { what: "browser" }), system: id })}
          />
        )}
        {software && <SoftwareCard software={software} />}

        <section className="space-y-3 text-sm text-foreground/80 leading-relaxed">
          {software && what === "browser" && (
            <>
              <p>
                <strong>Updates:</strong> Swarm Browser keeps itself up to date from then on. The .deb and .rpm ask for your
                password first, and an Android phone asks you to agree. On a Mac it tells you about a new version, and you
                download it here.
              </p>
              <p>
                <strong>Your account:</strong> it lives in each browser separately. To use yours in Swarm Browser, open your
                Recovery Link there, or restore a backup. On Android, share the link to Swarm Browser.
              </p>
            </>
          )}
          {software && kind === "app" && system?.id === "windows" && (
            <p>
              <strong>Your account:</strong> it is kept inside SwarmOS, apart from Windows. To use yours there, open your Recovery
              Link in SwarmOS, or restore a backup. The one for ARM uses the account that Swarm Browser has on that computer.
            </p>
          )}
          {software && kind === "app" && system?.id !== "windows" && (
            <p><strong>Your account:</strong> SwarmOS uses the one that Swarm Browser has on that computer.</p>
          )}
          {software && kind === "bootable" && (
            <p>
              <strong>Your account:</strong> it is kept on the stick. To use yours there, open your Recovery Link in SwarmOS, or
              restore a backup.
            </p>
          )}
          <p>
            Using the software is covered by the <Link className="text-primary underline" to="/terms">Terms of Service</Link>. How your
            data is protected is on the <Link className="text-primary underline" to="/privacy">Security and Privacy</Link> page.
          </p>
        </section>
      </main>
    </div>
  );
}
