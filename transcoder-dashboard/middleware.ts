// Login check for every page and API call. Active when DASHBOARD_USER and
// DASHBOARD_PASSWORD are set; leave them empty only behind a VPN or an
// authenticating proxy (the dashboard can retry jobs and change the webhook).
import { NextRequest, NextResponse } from "next/server";
import { COOKIE, authConfig, readSession } from "@/lib/session";

const PUBLIC = new Set(["/login", "/api/auth/login", "/api/auth/logout", "/api/auth/me"]);

export async function middleware(req: NextRequest) {
  if (!authConfig().enabled) return NextResponse.next();
  const path = req.nextUrl.pathname;
  if (PUBLIC.has(path)) return NextResponse.next();
  if (await readSession(req.cookies.get(COOKIE)?.value)) return NextResponse.next();

  if (path.startsWith("/api/")) {
    return NextResponse.json({ error: "Not logged in. Reload the page to log in again." }, { status: 401 });
  }
  const login = new URL("/login", req.url);
  login.searchParams.set("next", path + req.nextUrl.search);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
