export function seconds(value: string | number | null | undefined): string {
  const s = typeof value === "number" ? value : parseFloat(value ?? "");
  if (!isFinite(s) || s <= 0) return "—";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

export function bytes(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/** started_at / finished_at are stored as HH:MM:SS (no date). */
function clockToSeconds(t: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(t ?? "");
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null;
}

export function elapsed(started: string | null | undefined, finished?: string | null): string {
  const a = clockToSeconds(started);
  if (a == null) return "—";
  let b = clockToSeconds(finished);
  if (b == null) {
    const now = new Date();
    b = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  }
  let d = b - a;
  if (d < 0) d += 86400; // crossed midnight
  return seconds(d || 1);
}

export function hours(totalSeconds: number | null | undefined): string {
  if (totalSeconds == null) return "—";
  return `${(totalSeconds / 3600).toLocaleString(undefined, { maximumFractionDigits: 1 })} h`;
}
