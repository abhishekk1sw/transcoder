// Server-side proxy to the transcoder API. Keeps TRANSCODER_API_TOKEN out of the browser
// and avoids CORS. Only /api/* on the transcoder is reachable through it.
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BASE = (process.env.TRANSCODER_API_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");
const TOKEN = process.env.TRANSCODER_API_TOKEN ?? "";
const SAFE = /^[\w.\-]+$/;

/** Path after /api/transcoder/, read from the URL itself. Works the same on Next 14
 * (params is an object) and Next 15+ (params is a Promise), so params isn't used. */
function pathOf(req: NextRequest): string[] {
  const prefix = "/api/transcoder/";
  const at = req.nextUrl.pathname.indexOf(prefix);
  const rest = at >= 0 ? req.nextUrl.pathname.slice(at + prefix.length) : "";
  return rest.split("/").filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
}

async function forward(req: NextRequest, method: "GET" | "POST") {
  const path = pathOf(req);
  if (!path.length || !path.every((p) => SAFE.test(p))) {
    return NextResponse.json({ error: "bad path" }, { status: 400 });
  }
  const url = `${BASE}/api/${path.join("/")}${req.nextUrl.search}`;
  try {
    const body = method === "POST" ? await req.text() : undefined;
    const res = await fetch(url, {
      method,
      headers: { "X-API-Token": TOKEN, ...(body ? { "Content-Type": "application/json" } : {}) },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    return new NextResponse(text, {
      status: res.status,
      headers: { "Content-Type": res.headers.get("content-type") ?? "application/json" },
    });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: `Cannot reach the transcoder API at ${BASE} (${reason}). Is server.py running?` },
      { status: 502 },
    );
  }
}

export async function GET(req: NextRequest) {
  return forward(req, "GET");
}

export async function POST(req: NextRequest) {
  return forward(req, "POST");
}
