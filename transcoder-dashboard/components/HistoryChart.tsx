"use client";

import { useState } from "react";
import type { HistoryDay } from "@/lib/types";

const W = 720, H = 200, PAD_L = 32, PAD_B = 24, PAD_T = 8;

function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

/** Finished jobs per day: done (green) stacked under failed (red), one y-axis, hover tooltip. */
export function HistoryChart({ days }: { days: HistoryDay[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(1, ...days.map((d) => d.done + d.failed)));
  const plotW = W - PAD_L, plotH = H - PAD_B - PAD_T;
  const slot = plotW / days.length;
  const bw = Math.min(28, slot * 0.62);
  const y = (v: number) => PAD_T + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  const label = (d: string) => new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const h = hover != null ? days[hover] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Finished jobs per day">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD_L} x2={W} y1={y(t)} y2={y(t)} className="stroke-line" strokeDasharray={t ? "3 3" : undefined} />
            <text x={PAD_L - 8} y={y(t) + 3.5} textAnchor="end" className="fill-ink-3 text-[10px] tabular-nums">{Math.round(t)}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const cx = PAD_L + slot * i + slot / 2;
          const x = cx - bw / 2;
          const doneTop = y(d.done), failTop = y(d.done + d.failed);
          const showLabel = days.length <= 14 ? i % 2 === (days.length - 1) % 2 : i % Math.ceil(days.length / 7) === 0;
          return (
            <g key={d.date} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={PAD_L + slot * i} y={PAD_T} width={slot} height={plotH} className={hover === i ? "fill-ink/[0.04]" : "fill-transparent"} />
              {d.done > 0 && <rect x={x} y={doneTop} width={bw} height={y(0) - doneTop} rx={d.failed ? 0 : 4} className="fill-emerald-500" />}
              {d.done > 0 && !d.failed && <rect x={x} y={y(0) - Math.min(4, y(0) - doneTop)} width={bw} height={Math.min(4, y(0) - doneTop)} className="fill-emerald-500" />}
              {d.failed > 0 && (
                <>
                  <rect x={x} y={failTop} width={bw} height={Math.max(0, doneTop - failTop - (d.done ? 2 : 0))} rx={4} className="fill-rose-500" />
                  {d.done === 0 && <rect x={x} y={y(0) - Math.min(4, y(0) - failTop)} width={bw} height={Math.min(4, y(0) - failTop)} className="fill-rose-500" />}
                </>
              )}
              {showLabel && <text x={cx} y={H - 6} textAnchor="middle" className="fill-ink-3 text-[10px]">{label(d.date)}</text>}
            </g>
          );
        })}
      </svg>
      {h && hover != null && (
        <div className="pointer-events-none absolute top-0 z-10 w-44 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-pop"
          style={{ left: `${((PAD_L + slot * hover + slot / 2) / W) * 100}%` }}>
          <div className="mb-1.5 font-medium text-ink">{new Date(h.date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</div>
          <div className="flex justify-between text-ink-2"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-emerald-500" />Done</span><b className="tabular-nums text-ink">{h.done}</b></div>
          <div className="flex justify-between text-ink-2"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-rose-500" />Failed</span><b className="tabular-nums text-ink">{h.failed}</b></div>
          <div className="mt-1 flex justify-between border-t border-line pt-1 text-ink-3"><span>Video processed</span><span className="tabular-nums">{h.hours} h</span></div>
        </div>
      )}
    </div>
  );
}
