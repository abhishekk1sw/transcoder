"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

const LINKS = [
  { href: "/", label: "Dashboard", match: (p: string) => p === "/" },
  { href: "/jobs", label: "All jobs", match: (p: string, g: string) => p.startsWith("/jobs") && g !== "running" && g !== "failed" },
  { href: "/jobs?group=running", label: "Running", match: (p: string, g: string) => p === "/jobs" && g === "running" },
  { href: "/jobs?group=failed", label: "Failed", match: (p: string, g: string) => p === "/jobs" && g === "failed" },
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

export function Nav() {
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
      </div>
    </header>
  );
}
