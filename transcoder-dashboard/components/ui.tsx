"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ERROR_CODES, statusInfo, toneClasses, toneSolid, type Tone } from "@/lib/status";
import { Icon } from "./Icon";

// ---------------------------------------------------------------------------------- badges

export function Badge({ tone = "gray", children, title, className = "" }: { tone?: Tone; children: ReactNode; title?: string; className?: string }) {
  return (
    <span title={title}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${toneClasses[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function Dot({ tone = "gray", pulse = false }: { tone?: Tone; pulse?: boolean }) {
  return (
    <span className="relative flex h-1.5 w-1.5 shrink-0">
      {pulse && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${toneSolid[tone]}`} />}
      <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${toneSolid[tone]}`} />
    </span>
  );
}

export function StatusBadge({ status }: { status: number }) {
  const s = statusInfo(status);
  const live = s.tone === "blue" || s.tone === "violet";
  return (
    <Badge tone={s.tone}>
      <Dot tone={s.tone} pulse={live} />
      {s.label}
    </Badge>
  );
}

export function ErrorCodeBadge({ code, short = false }: { code: string | null | undefined; short?: boolean }) {
  if (!code) return null;
  const info = ERROR_CODES[code];
  return (
    <Badge tone={info?.tone ?? "red"} title={info ? `${info.title}: ${info.hint}` : undefined}>
      <span className="font-mono font-semibold">{code}</span>
      {info && !short && <span className="font-normal opacity-80">{info.title}</span>}
    </Badge>
  );
}

// ---------------------------------------------------------------------------------- layout

export function PageHeader({ title, description, actions, eyebrow }: {
  title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs text-ink-3">{eyebrow}</div>}
        <h1 className="truncate text-[22px] font-semibold tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-1 text-sm text-ink-2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, description, action, children, className = "", padded = true }: {
  title?: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; padded?: boolean;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-ink-3">{description}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={padded ? "p-5" : ""}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone, href, icon, footer }: {
  label: string; value: ReactNode; sub?: ReactNode; tone?: "red" | "blue" | "green" | "amber"; href?: string; icon?: string; footer?: ReactNode;
}) {
  const color = { red: "text-rose-600 dark:text-rose-400", blue: "text-brand-ink", green: "text-emerald-600 dark:text-emerald-400", amber: "text-amber-600 dark:text-amber-400" }[tone ?? "blue"];
  const body = (
    <div className={`card group h-full p-4 transition ${href ? "hover:border-line-strong hover:shadow-pop" : ""}`}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-2">{label}</span>
        {icon && <span className="rounded-md bg-sunken p-1.5 text-ink-3 transition group-hover:text-ink-2"><Icon name={icon} className="h-3.5 w-3.5" /></span>}
      </div>
      <div className={`mt-2 text-[28px] font-semibold leading-none tracking-tight tabular-nums ${tone ? color : "text-ink"}`}>{value}</div>
      {sub && <div className="mt-2 text-xs text-ink-3">{sub}</div>}
      {footer && <div className="mt-3">{footer}</div>}
    </div>
  );
  return href ? <Link href={href} className="block">{body}</Link> : body;
}

// ---------------------------------------------------------------------------------- meters

export function ProgressBar({ value, tone = "blue", className = "", striped = false }: {
  value: number | null | undefined; tone?: "blue" | "amber" | "red" | "green" | "violet"; className?: string; striped?: boolean;
}) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const color = { blue: "bg-brand", amber: "bg-amber-500", red: "bg-rose-500", green: "bg-emerald-500", violet: "bg-violet-500" }[tone];
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-sunken ${className}`}>
      <div className={`relative h-full overflow-hidden rounded-full ${color} transition-all duration-700`} style={{ width: `${v}%` }}>
        {striped && <span className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/30 to-transparent" />}
      </div>
    </div>
  );
}

export function Meter({ label, value, max = 100, unit = "%", detail, icon }: {
  label: string; value: number | null | undefined; max?: number; unit?: string; detail?: string; icon?: string;
}) {
  const pct = value == null ? 0 : (value / max) * 100;
  const tone = pct >= 90 ? "red" : pct >= 75 ? "amber" : "blue";
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 text-ink-2">{icon && <Icon name={icon} className="h-3.5 w-3.5 text-ink-3" />}{label}</span>
        <span className="font-medium tabular-nums text-ink">{detail ?? (value == null ? "—" : `${Math.round(value)}${unit}`)}</span>
      </div>
      <ProgressBar value={pct} tone={tone} />
    </div>
  );
}

/** Capacity as segmented blocks: used / max, e.g. 3 of 4 transcode slots. */
export function Slots({ used, max, tone = "blue" }: { used: number; max: number; tone?: "blue" | "violet" | "amber" }) {
  const color = { blue: "bg-brand", violet: "bg-violet-500", amber: "bg-amber-500" }[tone];
  const n = Math.max(1, Math.min(max || 1, 24));
  return (
    <div className="flex gap-1">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={`h-1.5 flex-1 rounded-full ${i < used ? color : "bg-sunken"}`} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------- feedback

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-rose-500/25 bg-rose-500/5 px-4 py-3 text-sm">
      <div className="flex gap-3">
        <Icon name="failed" className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
        <div>
          <div className="font-medium text-rose-700 dark:text-rose-300">Can&apos;t load data</div>
          <div className="mt-0.5 font-mono text-xs text-rose-700/80 dark:text-rose-300/80">{message}</div>
        </div>
      </div>
      {onRetry && <button onClick={onRetry} className="btn-secondary btn-sm"><Icon name="refresh" className="h-3.5 w-3.5" />Try again</button>}
    </div>
  );
}

export function Callout({ tone = "amber", icon = "info", title, children, action }: {
  tone?: "amber" | "red" | "blue" | "green"; icon?: string; title?: ReactNode; children?: ReactNode; action?: ReactNode;
}) {
  const t = {
    amber: "border-amber-500/25 bg-amber-500/5 text-amber-800 dark:text-amber-200 [&_svg]:text-amber-500",
    red: "border-rose-500/25 bg-rose-500/5 text-rose-800 dark:text-rose-200 [&_svg]:text-rose-500",
    blue: "border-brand/25 bg-brand/5 text-ink [&_svg]:text-brand",
    green: "border-emerald-500/25 bg-emerald-500/5 text-emerald-800 dark:text-emerald-200 [&_svg]:text-emerald-500",
  }[tone];
  return (
    <div className={`flex items-start justify-between gap-4 rounded-xl border px-4 py-3 text-sm ${t}`}>
      <div className="flex min-w-0 gap-3">
        <Icon name={icon} className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0">
          {title && <div className="font-medium">{title}</div>}
          {children && <div className={`${title ? "mt-0.5" : ""} opacity-90`}>{children}</div>}
        </div>
      </div>
      {action}
    </div>
  );
}

export function Empty({ children, icon = "layers", title }: { children?: ReactNode; icon?: string; title?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <span className="mb-3 rounded-xl bg-sunken p-3 text-ink-3"><Icon name={icon} className="h-5 w-5" /></span>
      {title && <div className="text-sm font-medium text-ink">{title}</div>}
      {children && <div className="mt-1 max-w-sm text-sm text-ink-3">{children}</div>}
    </div>
  );
}

export function Skeleton({ className = "h-24" }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-sunken ${className}`} />;
}

export function UpdatedAt({ at, error }: { at: Date | null; error?: string | null }) {
  return (
    <span className={`inline-flex items-center gap-2 text-xs ${error ? "text-rose-600 dark:text-rose-400" : "text-ink-3"}`}>
      <Dot tone={error ? "red" : at ? "green" : "gray"} pulse={!error && !!at} />
      {error ? "Connection lost · retrying" : at ? `Live · ${at.toLocaleTimeString()}` : "Connecting…"}
    </span>
  );
}

// ---------------------------------------------------------------------------------- controls

export function Segmented<T extends string>({ value, onChange, options, size = "md" }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number | null }[]; size?: "sm" | "md";
}) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-sunken p-0.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" onClick={() => onChange(o.value)}
            className={`flex items-center gap-1.5 rounded-md font-medium transition ${size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"} ${
              on ? "bg-surface text-ink shadow-card" : "text-ink-2 hover:text-ink"}`}>
            {o.label}
            {o.count != null && <span className={`rounded px-1.5 text-2xs tabular-nums ${on ? "bg-sunken text-ink-2" : "text-ink-3"}`}>{o.count.toLocaleString()}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: {
  value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; count?: number | null }[];
}) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => {
        const on = t.value === value;
        return (
          <button key={t.value} type="button" onClick={() => onChange(t.value)}
            className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition ${
              on ? "border-brand text-ink" : "border-transparent text-ink-3 hover:text-ink-2"}`}>
            {t.label}
            {t.count != null && <span className="rounded-md bg-sunken px-1.5 py-px text-2xs tabular-nums text-ink-2">{t.count.toLocaleString()}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function CopyButton({ text, label, className = "" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" title="Copy"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400); }}
      className={`inline-flex items-center gap-1 rounded-md p-1 text-ink-3 transition hover:bg-sunken hover:text-ink ${className}`}>
      <Icon name={done ? "check" : "copy"} className={`h-3.5 w-3.5 ${done ? "text-emerald-500" : ""}`} />
      {label && <span className="text-xs">{done ? "Copied" : label}</span>}
    </button>
  );
}

/** Small popover menu anchored to its trigger; closes on outside click and Escape. */
export function Popover({ trigger, children, align = "right", width = "w-56" }: {
  trigger: (open: boolean) => ReactNode; children: ReactNode | ((close: () => void) => ReactNode); align?: "left" | "right"; width?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <div ref={ref} className="relative">
      <div onClick={() => setOpen((o) => !o)}>{trigger(open)}</div>
      {open && (
        <div className={`absolute z-40 mt-1.5 ${width} animate-fade-in rounded-xl border border-line bg-surface p-1.5 shadow-pop ${align === "right" ? "right-0" : "left-0"}`}>
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </div>
  );
}

export function KeyValue({ items, cols = 2 }: { items: { label: string; value: ReactNode; mono?: boolean; copy?: string | null }[]; cols?: 1 | 2 | 3 | 4 }) {
  const grid = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[cols];
  return (
    <dl className={`grid gap-x-8 gap-y-4 ${grid}`}>
      {items.map((it) => (
        <div key={it.label} className="min-w-0">
          <dt className="text-xs text-ink-3">{it.label}</dt>
          <dd className={`mt-1 flex items-start gap-1 text-sm text-ink ${it.mono ? "font-mono text-[12.5px]" : ""}`}>
            <span className="min-w-0 break-all">{it.value ?? "—"}</span>
            {it.copy && <CopyButton text={it.copy} className="-my-1 shrink-0" />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------------------------- toasts

type Toast = { id: number; tone: "green" | "red" | "blue"; text: string };
const ToastContext = createContext<(text: string, tone?: Toast["tone"]) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast["tone"] = "green") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto flex animate-fade-in items-start gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm shadow-pop">
            <Icon name={t.tone === "red" ? "failed" : t.tone === "blue" ? "info" : "check"}
              className={`mt-0.5 h-4 w-4 shrink-0 ${t.tone === "red" ? "text-rose-500" : t.tone === "blue" ? "text-brand" : "text-emerald-500"}`} />
            <span className="text-ink">{t.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
