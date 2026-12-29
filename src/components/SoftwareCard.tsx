import type { ReactNode } from "react";
import { Download as DownloadIcon, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export interface Software {
  title: string;
  version: ReactNode;
  /** What to have or know before downloading. */
  before?: ReactNode;
  /** Without `href` the button waits, disabled. */
  action?: { label: string; href?: string; page?: boolean };
  others?: { label: string; href: string }[];
  /** Which of the files to take. */
  choice?: ReactNode;
  steps: ReactNode[];
  note?: ReactNode;
  checksums?: { label: string; href: string };
}

export function SoftwareCard({ software: { title, version, before, action, others, choice, steps, note, checksums } }: { software: Software }) {
  const Icon = action?.page ? ExternalLink : DownloadIcon;
  return (
    <Card role="region" aria-label={title} className="p-6 space-y-4 bg-card border-border/40">
      <div className="space-y-1">
        <h2 className="text-xl font-bold text-foreground">{title}</h2>
        <p className="text-sm text-muted-foreground">{version}</p>
      </div>
      {before && <p className="rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm text-foreground leading-relaxed">{before}</p>}
      {action && (
        <div className="flex flex-wrap items-center gap-3">
          {action.href ? (
            <Button asChild>
              <a href={action.href} {...(action.page && { target: "_blank", rel: "noopener noreferrer" })}>
                <Icon className="w-4 h-4 mr-2" /> {action.label}
              </a>
            </Button>
          ) : (
            <Button disabled>
              <Icon className="w-4 h-4 mr-2" /> {action.label}
            </Button>
          )}
          {others?.map(({ label, href }) => <Button key={href} asChild variant="outline"><a href={href}>{label}</a></Button>)}
        </div>
      )}
      {choice && <p className="text-sm text-muted-foreground">{choice}</p>}
      {steps.length > 0 && (
        <ol className="list-decimal pl-5 space-y-2 text-sm text-foreground/80 leading-relaxed">
          {steps.map((step, i) => <li key={i}>{step}</li>)}
        </ol>
      )}
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {checksums && (
        <p className="text-sm text-muted-foreground">
          To check a download, compare it with <a className="text-primary underline" href={checksums.href}>{checksums.label}</a>.
        </p>
      )}
    </Card>
  );
}
