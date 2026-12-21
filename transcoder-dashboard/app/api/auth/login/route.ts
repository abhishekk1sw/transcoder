import { NextRequest, NextResponse } from "next/server";
import { COOKIE, MAX_AGE, authConfig, createSession, safeEqual } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const cfg = authConfig();
  if (!cfg.enabled) return NextResponse.json({ ok: true, auth: false });

  let body: { user?: string; password?: string } = {};
  try {
    body = await req.json();
  } catch {
    /* empty or bad body: treated as wrong credentials */
  }
  const userOk = safeEqual(String(body.user ?? ""), cfg.user);
  const passOk = safeEqual(String(body.password ?? ""), cfg.pass);
  if (!(userOk && passOk)) {
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    return NextResponse.json({ error: "Wrong user name or password" }, { status: 401 });
  }

  const https = req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const res = NextResponse.json({ ok: true, user: cfg.user });
  res.cookies.set(COOKIE, await createSession(cfg.user), {
    httpOnly: true,
    sameSite: "lax",
    secure: https,
    path: "/",
    maxAge: MAX_AGE,
  });
  return res;
}
