"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Suspense, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BrandMark, Icon } from "@/components/Icon";
import { Dot, Popover, ToastProvider } from "@/components/ui";
import { usePoll } from "@/lib/api";
import type { Stats } from "@/lib/types";

export const PRODUCT = "PlanetOTT Transcoder";

// ---------------------------------------------------------------------------- live stats

type Live = { stats: Stats | null; error: string | null; updatedAt: Date | null; reload: () => void };
const LiveContext = createContext<Live>({ stats: null, error: null, updatedAt: null, reload: () => undefined });
/** One /api/stats poll shared by the sidebar counters, top bar and Overview page. */
export const useLive = () => useContext(LiveContext);

function LiveProvider({ children }: { children: ReactNode }) {
  const { data, error, updatedAt, reload } = usePoll<Stats>("stats", 5000);
  return <LiveContext.Provider value={{ stats: data, error, updatedAt, reload }}>{children}</LiveContext.Provider>;
}

// ---------------------------------------------------------------------------- theme

type Theme = "light" | "dark" | "system";
function applyTheme(t: Theme) {
  const dark = t === "dark" || (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}
function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    let t: Theme = "system";
    try { t = (localStorage.getItem("theme") as Theme) || "system"; } catch { /* private mode */ }
    setTheme(t);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => { try { if ((localStorage.getItem("theme") || "system") === "system") applyTheme("system"); } catch { applyTheme("system"); } };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const set = (t: Theme) => {
    setTheme(t);
    try { localStorage.setItem("theme", t); } catch { /* ignore */ }
    applyTheme(t);
  };
  return [theme, set];
}

// ---------------------------------------------------------------------------- navigation

type NavItem = { href: string; label: string; icon: string; match: (p: string, g: string) => boolean; count?: (s: Stats) => number; tone?: "red" | "blue" };
const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: "Monitor",
    items: [
      { href: "/", label: "Overview", icon: "overview", match: (p) => p === "/" },
      { href: "/jobs", label: "All jobs", icon: "jobs", match: (p, g) => p.startsWith("/jobs") && g !== "running" && g !== "failed" },
      { href: "/jobs?group=running", label: "Running", icon: "running", match: (p, g) => p === "/jobs" && g === "running", count: (s) => s.groups.running, tone: "blue" },
      { href: "/jobs?group=failed", label: "Failed", icon: "failed", match: (p, g) => p === "/jobs" && g === "failed", count: (s) => s.groups.failed, tone: "red" },
    ],
  },
  {
    section: "Delivery",
    items: [
      { href: "/webhooks", label: "Webhooks", icon: "webhook", match: (p) => p.startsWith("/webhooks"), count: (s) => (s.webhook?.failed ?? 0) + (s.webhook?.pending ?? 0), tone: "red" },
    ],
  },
  {
    section: "Infrastructure",
    items: [
      { href: "/system", label: "System", icon: "system", match: (p) => p.startsWith("/system") },
      { href: "/settings", label: "Settings", icon: "settings", match: (p) => p.startsWith("/settings") },
    ],
  },
];

function NavLinks({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  const group = useSearchParams().get("group") ?? "";
  const { stats } = useLive();
  return (
    <nav className="space-y-5">
      {NAV.map((sec) => (
        <div key={sec.section}>
          {!collapsed && <div className="mb-1.5 px-3 text-2xs font-semibold uppercase tracking-wider text-ink-3">{sec.section}</div>}
          <ul className="space-y-0.5">
            {sec.items.map((it) => {
              const on = it.match(path, group);
              const n = stats && it.count ? it.count(stats) : 0;
              return (
                <li key={it.href}>
                  <Link href={it.href} onClick={onNavigate} title={collapsed ? it.label : undefined}
                    className={`group flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                      on ? "bg-brand-soft font-medium text-brand-ink" : "text-ink-2 hover:bg-sunken hover:text-ink"} ${collapsed ? "justify-center px-0" : ""}`}>
                    <span className="relative">
                      <Icon name={it.icon} className={`h-[18px] w-[18px] ${on ? "" : "text-ink-3 group-hover:text-ink-2"}`} />
                      {collapsed && n > 0 && <span className={`absolute -right-1.5 -top-1.5 h-2 w-2 rounded-full ${it.tone === "red" ? "bg-rose-500" : "bg-brand"}`} />}
                    </span>
                    {!collapsed && <span className="flex-1 truncate">{it.label}</span>}
                    {!collapsed && n > 0 && (
                      <span className={`rounded-md px-1.5 py-px text-2xs font-semibold tabular-nums ${
                        it.tone === "red" ? "bg-rose-500/10 text-rose-600 dark:text-rose-400" : "bg-brand/10 text-brand-ink"}`}>{n.toLocaleString()}</span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function ServicesHealth({ collapsed }: { collapsed: boolean }) {
  const { stats, error } = useLive();
  const down = stats ? stats.services.filter((x) => !x.running && x.name !== "catchup.py" && (x.name !== "webhook_sender.py" || stats.webhook?.enabled)) : [];
  const tone = error ? "red" : !stats ? "gray" : down.length ? "amber" : "green";
  const text = error ? "API unreachable" : !stats ? "Connecting…" : down.length ? `${down.length} service${down.length > 1 ? "s" : ""} down` : "All services running";
  return (
    <Link href="/system" title={text}
      className={`flex items-center gap-2.5 rounded-lg border border-line bg-sunken/60 px-3 py-2 text-xs text-ink-2 hover:text-ink ${collapsed ? "justify-center px-0" : ""}`}>
      <Dot tone={tone} pulse={tone === "green"} />
      {!collapsed && <span className="truncate">{text}</span>}
    </Link>
  );
}

function Sidebar({ collapsed, setCollapsed, mobileOpen, setMobileOpen }: {
  collapsed: boolean; setCollapsed: (v: boolean) => void; mobileOpen: boolean; setMobileOpen: (v: boolean) => void;
}) {
  const body = (mobile: boolean) => (
    <div className="flex h-full flex-col">
      <div className={`flex h-16 items-center gap-3 border-b border-line px-4 ${collapsed && !mobile ? "justify-center px-0" : ""}`}>
        <BrandMark className="h-8 w-8 shrink-0" />
        {(!collapsed || mobile) && (
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-semibold text-ink">PlanetOTT</div>
            <div className="truncate text-2xs font-medium uppercase tracking-wider text-ink-3">Transcoder</div>
          </div>
        )}
        {mobile && <button onClick={() => setMobileOpen(false)} className="btn-ghost ml-auto p-1.5"><Icon name="x" /></button>}
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-4">
        <Suspense fallback={null}><NavLinks collapsed={collapsed && !mobile} onNavigate={() => setMobileOpen(false)} /></Suspense>
      </div>
      <div className="space-y-2 border-t border-line p-3">
        <ServicesHealth collapsed={collapsed && !mobile} />
        {!mobile && (
          <button onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={`btn-ghost w-full justify-start text-xs ${collapsed ? "justify-center px-0" : ""}`}>
            <Icon name={collapsed ? "expand" : "collapse"} className="h-4 w-4" />{!collapsed && "Collapse"}
          </button>
        )}
      </div>
    </div>
  );
  return (
    <>
      <aside className={`fixed inset-y-0 left-0 z-30 hidden border-r border-line bg-surface transition-[width] duration-200 lg:block ${collapsed ? "w-[68px]" : "w-60"}`}>
        {body(false)}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 animate-fade-in border-r border-line bg-surface">{body(true)}</aside>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------- top bar

function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        document.getElementById("global-search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = q.trim();
    if (!v) return;
    // a full entry id opens the job; anything else searches the jobs list
    router.push(/^[a-z]{1,4}_[\w-]{4,}$/i.test(v) && v.includes("_") && v.length >= 10
      ? `/jobs/${encodeURIComponent(v)}` : `/jobs?q=${encodeURIComponent(v)}`);
    setQ("");
  };
  return (
    <form onSubmit={submit} className="relative hidden w-full max-w-md md:block">
      <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
      <input id="global-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search entry ID or title…"
        className="input h-9 rounded-lg bg-sunken pl-9 pr-10 focus:bg-surface" />
      <span className="kbd absolute right-2.5 top-1/2 -translate-y-1/2">/</span>
    </form>
  );
}

function ThemeMenu() {
  const [theme, setTheme] = useTheme();
  const options: { v: Theme; label: string; icon: string }[] = [
    { v: "light", label: "Light", icon: "sun" }, { v: "dark", label: "Dark", icon: "moon" }, { v: "system", label: "System", icon: "monitor" },
  ];
  const current = options.find((o) => o.v === theme) ?? options[2];
  return (
    <Popover width="w-40" trigger={() => (
      <button className="btn-ghost h-9 w-9 p-0" title={`Theme: ${current.label}`}><Icon name={current.icon} className="h-[18px] w-[18px]" /></button>
    )}>
      {(close) => options.map((o) => (
        <button key={o.v} onClick={() => { setTheme(o.v); close(); }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm ${theme === o.v ? "bg-sunken text-ink" : "text-ink-2 hover:bg-sunken"}`}>
          <Icon name={o.icon} className="h-4 w-4" />{o.label}
          {theme === o.v && <Icon name="check" className="ml-auto h-4 w-4 text-brand" />}
        </button>
      ))}
    </Popover>
  );
}

function UserMenu() {
  const [me, setMe] = useState<{ auth: boolean; user: string | null } | null>(null);
  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" }).then((r) => r.json()).then(setMe).catch(() => setMe(null));
  }, []);
  if (!me?.auth || !me.user) return null;
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/login");
  };
  return (
    <Popover width="w-56" trigger={(open) => (
      <button className={`flex h-9 items-center gap-2 rounded-lg pl-1 pr-2 transition hover:bg-sunken ${open ? "bg-sunken" : ""}`}>
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand/15 text-xs font-semibold uppercase text-brand-ink">{me.user!.slice(0, 2)}</span>
        <span className="hidden text-sm font-medium text-ink sm:inline">{me.user}</span>
        <Icon name="chevronDown" className="h-3.5 w-3.5 text-ink-3" />
      </button>
    )}>
      <div className="border-b border-line px-2.5 pb-2 pt-1">
        <div className="text-sm font-medium text-ink">{me.user}</div>
        <div className="text-xs text-ink-3">Administrator</div>
      </div>
      <Link href="/settings" className="mt-1 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-ink-2 hover:bg-sunken"><Icon name="settings" />Settings</Link>
      <button onClick={logout} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-rose-600 hover:bg-rose-500/10 dark:text-rose-400">
        <Icon name="logout" />Log out
      </button>
    </Popover>
  );
}

function LivePill() {
  const { error, updatedAt, stats } = useLive();
  const limitFull = stats && stats.limit.max > 0 && stats.limit.running >= stats.limit.max;
  return (
    <div className="hidden items-center gap-3 xl:flex">
      {stats && (
        <span className="inline-flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink-2">
          <Icon name="running" className="h-3.5 w-3.5 text-brand" />
          <span className="tabular-nums"><b className="font-semibold text-ink">{stats.limit.running}</b>{stats.limit.max > 0 && `/${stats.limit.max}`} transcoding</span>
          {limitFull && <span className="font-medium text-amber-600 dark:text-amber-400">· limit reached</span>}
        </span>
      )}
      <span className={`inline-flex items-center gap-2 text-xs ${error ? "text-rose-600 dark:text-rose-400" : "text-ink-3"}`}>
        <Dot tone={error ? "red" : updatedAt ? "green" : "gray"} pulse={!error && !!updatedAt} />
        {error ? "Offline" : updatedAt ? "Live" : "…"}
      </span>
    </div>
  );
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-surface/80 px-4 backdrop-blur-md sm:px-6">
      <button onClick={onMenu} className="btn-ghost -ml-1 p-1.5 lg:hidden" aria-label="Menu"><Icon name="menu" className="h-5 w-5" /></button>
      <GlobalSearch />
      <div className="ml-auto flex items-center gap-2">
        <LivePill />
        <ThemeMenu />
        <UserMenu />
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------- shell

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [collapsed, setCollapsedState] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => { try { setCollapsedState(localStorage.getItem("sidebar") === "collapsed"); } catch { /* ignore */ } }, []);
  const setCollapsed = (v: boolean) => {
    setCollapsedState(v);
    try { localStorage.setItem("sidebar", v ? "collapsed" : "open"); } catch { /* ignore */ }
  };

  if (path === "/login") return <ToastProvider>{children}</ToastProvider>;
  return (
    <ToastProvider>
      <LiveProvider>
        <Sidebar collapsed={collapsed} setCollapsed={setCollapsed} mobileOpen={mobileOpen} setMobileOpen={setMobileOpen} />
        <div className={`transition-[padding] duration-200 ${collapsed ? "lg:pl-[68px]" : "lg:pl-60"}`}>
          <Topbar onMenu={() => setMobileOpen(true)} />
          <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
        </div>
      </LiveProvider>
    </ToastProvider>
  );
}
