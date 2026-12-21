"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

const LINKS = [
  { href: "/", label: "Dashboard", match: (p: string) => p === "/" },
  { href: "/jobs", label: "All jobs", match: (p: string, g: string) => p.startsWith("/jobs") && g !== "running" && g !== "failed" },
  { href: "/jobs?group=running", label: "Running", match: (p: string, g: string) => p === "/jobs" && g === "running" },
  { href: "/jobs?group=failed", label: "Failed", match: (p: string, g: string) => p === "/jobs" && g === "failed" },
  { href: "/settings", label: "Settings", match: (p: string) => p.startsWith("/settings") },
];

function Links() {
  const path = usePathname();
  const group = useSearchParams().get("group") ?? "";
  return (
    <nav className="flex gap-1 text-sm">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href}
          className={`rounded-md px-3 py-1.5 ${l.match(path, group) ? "bg-slate-100 font-medium text-slate-900" : "text-slate-600 hover:text-slate-900"}`}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}

function Account() {
  const [me, setMe] = useState<{ auth: boolean; user: string | null } | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" }).then((r) => r.json()).then(setMe).catch(() => setMe(null));
  }, []);
  if (!me?.auth || !me.user) return null;

  const logout = async () => {
    setLeaving(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/login");
  };
  return (
    <div className="ml-auto flex items-center gap-3 text-sm">
      <span className="hidden text-slate-500 sm:inline">{me.user}</span>
      <button onClick={logout} disabled={leaving}
        className="rounded-md px-3 py-1.5 font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50">
        {leaving ? "Logging out…" : "Log out"}
      </button>
    </div>
  );
}

export function Nav() {
  const path = usePathname();
  if (path === "/login") return null;
  return (
    <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2 font-semibold text-slate-900">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
            <svg viewBox="0 0 20 20" className="h-4 w-4 fill-current" aria-hidden><path d="M6 4.5v11l9-5.5-9-5.5Z" /></svg>
          </span>
          Transcoder
        </Link>
        <Suspense fallback={<nav className="text-sm text-slate-400">…</nav>}>
          <Links />
        </Suspense>
        <Account />
      </div>
    </header>
  );
}
