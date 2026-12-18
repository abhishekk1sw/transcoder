// Server-side proxy to the transcoder API. Keeps TRANSCODER_API_TOKEN out of the browser
// and avoids CORS. Only /api/* on the transcoder is reachable through it.
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const BASE = (process.env.TRANSCODER_API_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");
const TOKEN = process.env.TRANSCODER_API_TOKEN ?? "";
const SAFE = /^[\w.\-]+$/;

async function forward(req: NextRequest, path: string[], method: "GET" | "POST") {
  if (!path.length || !path.every((p) => SAFE.test(p))) {
    return NextResponse.json({ error: "bad path" }, { status: 400 });
  }
  const url = `${BASE}/api/${path.join("/")}${req.nextUrl.search}`;
  try {
    const res = await fetch(url, {
      method,
      headers: { "X-API-Token": TOKEN },
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    const body = await res.text();
    return new NextResponse(body, {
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

export async function GET(req: NextRequest, { params }: { params: { path: string[] } }) {
  return forward(req, params.path, "GET");
}

export async function POST(req: NextRequest, { params }: { params: { path: string[] } }) {
  return forward(req, params.path, "POST");
}
