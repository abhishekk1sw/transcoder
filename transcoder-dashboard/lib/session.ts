// Signed session cookie for the dashboard login. Web Crypto only, so the same code
// runs in middleware (edge runtime) and in route handlers (Node 18+).
//
// Cookie value: base64url(user) . expiry (unix seconds) . base64url(HMAC-SHA256)
// Key: DASHBOARD_SECRET, or user:password when it isn't set (changing the password
// then logs everyone out).

export const COOKIE = "tx_session";

/** Session length in seconds: DASHBOARD_SESSION_HOURS (default 168 = 7 days). Every request
 *  in the second half of a session renews it, so a dashboard in daily use never logs out. */
export function sessionMaxAge(): number {
  const hours = Number(process.env.DASHBOARD_SESSION_HOURS || 168);
  return Math.round((Number.isFinite(hours) && hours > 0 ? hours : 168) * 3600);
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function authConfig() {
  const user = process.env.DASHBOARD_USER ?? "";
  const pass = process.env.DASHBOARD_PASSWORD ?? "";
  return { enabled: Boolean(user && pass), user, pass };
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function key(): Promise<CryptoKey> {
  const { user, pass } = authConfig();
  const secret = process.env.DASHBOARD_SECRET || `${user}:${pass}`;
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

export async function createSession(user: string): Promise<string> {
  const payload = `${b64url(enc.encode(user))}.${Math.floor(Date.now() / 1000) + sessionMaxAge()}`;
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(), enc.encode(payload)));
  return `${payload}.${b64url(sig)}`;
}

/** The logged-in user name, or null if the cookie is missing, expired or forged. */
export async function readSession(token: string | undefined): Promise<string | null> {
  return (await readSessionInfo(token))?.user ?? null;
}

/** User and expiry (unix seconds) of a valid session cookie, else null. */
export async function readSessionInfo(token: string | undefined): Promise<{ user: string; exp: number } | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [userPart, expPart, sigPart] = parts;
  if (!/^\d+$/.test(expPart) || Number(expPart) < Date.now() / 1000) return null;
  try {
    const ok = await crypto.subtle.verify(
      "HMAC",
      await key(),
      fromB64url(sigPart),
      enc.encode(`${userPart}.${expPart}`),
    );
    if (!ok) return null;
    const user = dec.decode(fromB64url(userPart));
    return user === authConfig().user ? { user, exp: Number(expPart) } : null;
  } catch {
    return null;
  }
}

/** Compare without leaking where the strings differ. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Cookie options shared by login and renewal. */
export function cookieOptions(https: boolean) {
  return { httpOnly: true, sameSite: "lax" as const, secure: https, path: "/", maxAge: sessionMaxAge() };
}
