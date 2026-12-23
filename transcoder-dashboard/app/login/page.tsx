"use client";

import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";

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
    <div className="flex min-h-[70vh] items-center justify-center">
      {/* method/action/name: the form still logs in by a normal POST if the page's JavaScript
          didn't load, and the password never ends up in the URL */}
      <form onSubmit={submit} method="post" action="/api/auth/login" className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2 font-semibold">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
            <svg viewBox="0 0 20 20" className="h-4 w-4 fill-current" aria-hidden><path d="M6 4.5v11l9-5.5-9-5.5Z" /></svg>
          </span>
          Transcoder
        </div>
        <h1 className="text-lg font-semibold">Log in</h1>
        <label className="mt-4 block text-sm text-slate-700">
          User name
          <input name="user" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoFocus required
            className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400" />
        </label>
        <label className="mt-3 block text-sm text-slate-700">
          Password
          <input type="password" name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required
            className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400" />
        </label>
        <input type="hidden" name="next" value={next} />
        {error && <p className="mt-3 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <button disabled={busy} className="mt-5 w-full rounded-lg bg-slate-900 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50">
          {busy ? "Logging in…" : "Log in"}
        </button>
      </form>
    </div>
  );
}
