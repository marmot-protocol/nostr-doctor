import type { ReactNode } from "react";

export type Tone = "success" | "warning" | "error" | "neutral";

const DOTS: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  error: "bg-error",
  neutral: "bg-base-content/30",
};

/** A short verdict with room for one supporting line. */
export function Status({
  tone,
  title,
  heading,
  children,
}: {
  tone: Tone;
  title: ReactNode;
  /** The verdict is the title of the page. */
  heading?: boolean;
  children?: ReactNode;
}) {
  const Title = heading ? "h1" : "p";
  return (
    <div role="status" className="flex items-start gap-2.5 min-w-0">
      <span
        aria-hidden
        className={`size-2 rounded-full shrink-0 mt-1.5 ${DOTS[tone]}`}
      />
      <div className="flex flex-col gap-1 min-w-0 text-xs text-base-content/70 break-words">
        <Title className="text-sm font-medium text-base-content">{title}</Title>
        {children}
      </div>
    </div>
  );
}

export function Loading({ text }: { text: string }) {
  return (
    <div role="status" className="flex items-center gap-3">
      <span
        aria-hidden
        className="loading loading-spinner loading-sm text-primary shrink-0"
      />
      <p className="text-sm text-base-content/60">{text}</p>
    </div>
  );
}

/** Detail that needs no action, one click away. */
export function Fold({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-base-content/60 py-1">
        {label}
      </summary>
      {children}
    </details>
  );
}

export function DraftNote() {
  return (
    <p className="text-xs text-base-content/60">
      Signed out. Changes wait until you sign in at the end.
    </p>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-xs text-error break-words">
      {children}
    </p>
  );
}
