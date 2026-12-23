import { NextRequest, NextResponse } from "next/server";
import { COOKIE, MAX_AGE, authConfig, createSession, safeEqual } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Only same-site paths after login, so ?next= can't send someone to another website. */
function safeNext(next: unknown): string {
  const n = typeof next === "string" ? next : "";
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/login") ? n : "/";
}

/** Relative redirect: works whatever host name the browser used (EC2 DNS, IP, proxy). */
function redirect(location: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

export async function POST(req: NextRequest) {
  const cfg = authConfig();
  // The login page posts JSON; a plain HTML form post (page JavaScript not loaded) sends
  // form fields and gets redirects instead of JSON, so login still works.
  const isForm = !(req.headers.get("content-type") ?? "").includes("application/json");
  let body: { user?: string; password?: string; next?: string } = {};
  try {
    body = isForm ? Object.fromEntries(await req.formData()) as typeof body : await req.json();
  } catch {
    /* empty or bad body: treated as wrong credentials */
  }
  const next = safeNext(body.next);
  if (!cfg.enabled) return isForm ? redirect(next) : NextResponse.json({ ok: true, auth: false });

  const userOk = safeEqual(String(body.user ?? ""), cfg.user);
  const passOk = safeEqual(String(body.password ?? ""), cfg.pass);
  if (!(userOk && passOk)) {
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    return isForm
      ? redirect(`/login?error=1&next=${encodeURIComponent(next)}`)
      : NextResponse.json({ error: "Wrong user name or password" }, { status: 401 });
  }

  const https = req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const res = isForm ? redirect(next) : NextResponse.json({ ok: true, user: cfg.user });
  res.cookies.set(COOKIE, await createSession(cfg.user), {
    httpOnly: true,
    sameSite: "lax",
    secure: https,
    path: "/",
    maxAge: MAX_AGE,
  });
  return res;
}
