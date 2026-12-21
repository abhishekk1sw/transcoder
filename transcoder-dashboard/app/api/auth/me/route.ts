import { NextRequest, NextResponse } from "next/server";
import { COOKIE, authConfig, readSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!authConfig().enabled) return NextResponse.json({ auth: false, user: null });
  return NextResponse.json({ auth: true, user: await readSession(req.cookies.get(COOKIE)?.value) });
}
