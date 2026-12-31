"use client";

import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";
import { BrandMark, Icon } from "@/components/Icon";

export default function LoginPage() {
  // The fallback is the same form, so the server-rendered page already has a working
  // form (plain POST) even before, or without, the page's JavaScript.
  return (
    <Suspense fallback={<LoginForm next="/" initialError={null} />}>
      <LoginWithParams />
    </Suspense>
  );
}

function LoginWithParams() {
  const params = useSearchParams();
  return <LoginForm next={safeNext(params.get("next"))} initialError={params.get("error") ? "Wrong user name or password" : null} />;
}

/** Only same-site paths, so ?next= can't send someone to another website. */
function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
}

function LoginForm({ next, initialError }: { next: string; initialError: string | null }) {
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      window.location.assign(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-[#0b1220] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute inset-0 opacity-40" style={{ background: "radial-gradient(60% 50% at 20% 10%, #2563eb 0%, transparent 60%), radial-gradient(50% 40% at 90% 90%, #4f46e5 0%, transparent 60%)" }} />
        <div className="relative flex items-center gap-3">
          <BrandMark className="h-9 w-9" />
          <div className="leading-tight"><div className="font-semibold">PlanetOTT</div><div className="text-2xs uppercase tracking-wider text-white/60">Transcoder</div></div>
        </div>
        <div className="relative max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">Every job, from source file to delivered HLS.</h2>
          <p className="mt-4 text-sm leading-relaxed text-white/70">Watch the GPU and CPU queues, read the exact ffmpeg and packager errors, and keep webhook delivery to your CMS on track.</p>
          <ul className="mt-8 space-y-3 text-sm text-white/80">
            {["Live queue and worker capacity", "Per-job pipeline, logs and retries", "Per-publisher webhooks with signing"].map((t) => (
              <li key={t} className="flex items-center gap-3"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/10"><Icon name="check" className="h-3 w-3" /></span>{t}</li>
            ))}
          </ul>
        </div>
        <div className="relative text-xs text-white/40">PlanetOTT Transcoder</div>
      </div>
      <div className="flex items-center justify-center px-6 py-12">
        {/* method/action/name: the form still logs in by a normal POST if the page's JavaScript
            didn't load, and the password never ends up in the URL */}
        <form onSubmit={submit} method="post" action="/api/auth/login" className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark className="h-9 w-9" />
            <div className="font-semibold text-ink">PlanetOTT Transcoder</div>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Sign in</h1>
          <p className="mt-1.5 text-sm text-ink-3">Use the dashboard account set on the server.</p>
          <div className="mt-8 space-y-4">
            <div>
              <label className="label" htmlFor="user">User name</label>
              <input id="user" name="user" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoFocus required className="input h-10" />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <input id="password" type="password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="input h-10" />
            </div>
          </div>
          <input type="hidden" name="next" value={next} />
          {error && (
            <p className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] px-3 py-2 text-sm text-rose-700 dark:text-rose-300">
              <Icon name="failed" className="h-4 w-4 shrink-0" />{error}
            </p>
          )}
          <button disabled={busy} className="btn-primary mt-6 h-10 w-full">{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </div>
    </div>
  );
}
