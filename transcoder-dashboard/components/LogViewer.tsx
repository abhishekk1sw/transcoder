"use client";

import { useEffect, useRef, useState } from "react";
import { usePoll } from "@/lib/api";
import { bytes } from "@/lib/format";
import type { JobDetail, LogResponse } from "@/lib/types";

const ERR = /error|invalid|failed|no such file|not found|unable|cannot|could not|unsupported|permission denied|corrupt/i;

export function LogViewer({ entryid, logs, live }: { entryid: string; logs: JobDetail["logs"]; live: boolean }) {
  const [selected, setSelected] = useState(0);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const log = logs[selected];
  const path = log
    ? `jobs/${encodeURIComponent(entryid)}/logs?kind=${log.kind}&file=${encodeURIComponent(log.file)}&lines=400`
    : null;
  const { data, error } = usePoll<LogResponse>(path, live ? 3000 : 0);

  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [data, onlyErrors]);

  if (!logs.length) return <p className="text-sm text-slate-500">No log files for this job yet.</p>;
  const lines = (data?.lines ?? []).filter((l) => !onlyErrors || ERR.test(l));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {logs.map((l, i) => (
          <button
            key={l.file}
            onClick={() => setSelected(i)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${
              i === selected ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
            }`}
          >
            {l.kind === "packager" ? "Packager" : "ffmpeg"} · <span className="font-mono">{l.file}</span>
            <span className="ml-1 opacity-60">{bytes(l.size)}</span>
          </button>
        ))}
        <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-600">
          <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} />
          Only error lines
        </label>
      </div>
      {error && <p className="mb-2 text-xs text-rose-600">{error}</p>}
      <pre ref={box} className="h-80 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11.5px] leading-relaxed text-slate-300">
        {lines.length === 0 ? (
          <span className="text-slate-500">{data ? "Nothing to show." : "Loading…"}</span>
        ) : (
          lines.map((l, i) => (
            <span key={i} className={ERR.test(l) ? "text-rose-300" : ""}>
              {l}
              {"\n"}
            </span>
          ))
        )}
      </pre>
      <p className="mt-1 text-[11px] text-slate-400">Last 400 lines{live ? " · refreshing every 3 s" : ""}</p>
    </div>
  );
}
