import Link from "next/link";
import type { ReactNode } from "react";
import { ERROR_CODES, statusInfo, toneClasses, type Tone } from "@/lib/status";

export function Badge({ tone = "gray", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${toneClasses[tone]}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: number }) {
  const s = statusInfo(status);
  const live = s.tone === "blue" || s.tone === "violet";
  return (
    <Badge tone={s.tone}>
      {live && (
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" />
        </span>
      )}
      {s.label}
    </Badge>
  );
}

export function ErrorCodeBadge({ code }: { code: string | null | undefined }) {
  if (!code) return null;
  const info = ERROR_CODES[code];
  return (
    <Badge tone={info?.tone ?? "red"} title={info?.hint}>
      <span className="font-mono">{code}</span>
      {info && <span className="font-normal opacity-80">· {info.title}</span>}
    </Badge>
  );
}

export function Card({ title, action, children, className = "" }: {
  title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone, href }: {
  label: string; value: ReactNode; sub?: ReactNode; tone?: "red" | "blue" | "green"; href?: string;
}) {
  const color = tone === "red" ? "text-rose-600" : tone === "blue" ? "text-sky-600" : tone === "green" ? "text-emerald-600" : "text-slate-900";
  const body = (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function ProgressBar({ value, tone = "blue", className = "" }: { value: number | null | undefined; tone?: "blue" | "amber" | "red" | "green"; className?: string }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const color = { blue: "bg-sky-500", amber: "bg-amber-500", red: "bg-rose-500", green: "bg-emerald-500" }[tone];
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-slate-100 ${className}`}>
      <div className={`h-full rounded-full ${color} transition-all duration-700`} style={{ width: `${v}%` }} />
    </div>
  );
}

export function Meter({ label, value, max = 100, unit = "%", detail }: {
  label: string; value: number | null | undefined; max?: number; unit?: string; detail?: string;
}) {
  const pct = value == null ? 0 : (value / max) * 100;
  const tone = pct >= 90 ? "red" : pct >= 70 ? "amber" : "blue";
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span className="text-slate-600">{label}</span>
        <span className="font-medium tabular-nums text-slate-800">
          {detail ?? (value == null ? "—" : `${Math.round(value)}${unit}`)}
        </span>
      </div>
      <ProgressBar value={pct} tone={tone} />
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
      <div>
        <div className="font-medium">Can&apos;t load data</div>
        <div className="mt-0.5 font-mono text-xs">{message}</div>
      </div>
      {onRetry && (
        <button onClick={onRetry} className="rounded-md bg-white px-2.5 py-1 text-xs font-medium ring-1 ring-rose-200 hover:bg-rose-100">
          Try again
        </button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-8 text-center text-sm text-slate-500">{children}</div>;
}

export function Skeleton({ className = "h-24" }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-slate-100 ${className}`} />;
}

export function UpdatedAt({ at, error }: { at: Date | null; error?: string | null }) {
  return (
    <span className={`text-xs ${error ? "text-rose-600" : "text-slate-400"}`}>
      {error ? "Connection lost — retrying" : at ? `Updated ${at.toLocaleTimeString()}` : "Loading…"}
    </span>
  );
}
