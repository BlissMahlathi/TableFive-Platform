import type { ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";

export const btn = {
  primary:
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5 active:translate-y-0 disabled:pointer-events-none disabled:opacity-60",
  ink: "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-ink px-6 font-semibold text-background transition-transform hover:-translate-y-0.5 active:translate-y-0",
  outline:
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-full border-2 border-ink px-6 font-semibold text-ink transition-transform hover:-translate-y-0.5 active:translate-y-0",
};

export function Bone({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-secondary", className)} aria-hidden="true" />;
}

/** An empty plate on the tray. */
function EmptyPlate() {
  return (
    <div className="relative mx-auto h-24 w-44" aria-hidden="true">
      <div className="absolute inset-x-0 bottom-0 h-14 rounded-[50%] bg-ink" />
      <div className="absolute inset-x-1 bottom-2.5 h-12 rounded-[50%] bg-secondary" />
      <div className="absolute bottom-6 left-1/2 h-10 w-24 -translate-x-1/2 rounded-[50%] border-4 border-card bg-background shadow-md" />
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
  heading: Heading = "h2",
}: {
  title: string;
  body: string;
  action?: ReactNode;
  heading?: "h1" | "h2";
}) {
  return (
    <div className="mx-auto max-w-md px-4 py-14 text-center" data-testid="status-empty">
      <EmptyPlate />
      <Heading className="mt-7 text-2xl font-bold">{title}</Heading>
      <p className="mt-2 text-muted-foreground">{body}</p>
      {action ? <div className="mt-6 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md px-4 py-14 text-center" data-testid="status-error">
      <EmptyPlate />
      <h2 className="mt-7 text-2xl font-bold">{title}</h2>
      <p className="mt-2 text-muted-foreground">Check your connection, then give it another go.</p>
      <button type="button" onClick={onRetry} className={cn(btn.ink, "mt-6")} data-testid="button-retry">
        <RotateCw className="size-4" aria-hidden="true" /> Try again
      </button>
    </div>
  );
}
