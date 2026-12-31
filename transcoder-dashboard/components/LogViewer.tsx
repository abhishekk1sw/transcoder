"use client";

import { useEffect, useRef, useState } from "react";
import { usePoll } from "@/lib/api";
import { bytes } from "@/lib/format";
import type { JobDetail, LogResponse } from "@/lib/types";

const ERR = /error|invalid|failed|no such file|not found|unable|cannot|could not|unsupported|permission denied|corrupt/i;

export function LogViewer({ entryid, logs, live }: { entryid: string; logs: JobDetail["logs"]; live: boolean }) {
  // remember the chosen log by kind + file: ffmpeg and packager logs share the name <entryid>.log,
  // and the list changes when a job is transcoded again
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const keyOf = (l: JobDetail["logs"][number]) => `${l.kind}:${l.file}`;
  const selected = Math.max(0, logs.findIndex((l) => keyOf(l) === selectedKey));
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

  if (!logs.length) return <p className="text-sm text-ink-3">No log files for this job yet.</p>;
  const lines = (data?.lines ?? []).filter((l) => !onlyErrors || ERR.test(l));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {logs.map((l, i) => (
          <button
            key={keyOf(l)}
            onClick={() => setSelectedKey(keyOf(l))}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 ring-inset transition ${
              i === selected ? "bg-brand-soft text-brand-ink ring-brand/30" : "bg-surface text-ink-2 ring-line hover:bg-sunken"
            }`}
          >
            {l.kind === "packager" ? "Packager" : "ffmpeg"} · <span className="font-mono">{l.file}</span>
            <span className="ml-1 opacity-60">{bytes(l.size)}</span>
          </button>
        ))}
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-ink-2">
          <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} />
          Only error lines
        </label>
      </div>
      {error && <p className="mb-2 text-xs text-rose-600">{error}</p>}
      <pre ref={box} className="code-block h-[28rem]">
        {lines.length === 0 ? (
          <span className="opacity-60">
            {!data
              ? "Loading…"
              : onlyErrors && data.lines.length
                ? "No error lines."
                : log?.kind === "packager"
                  ? "The packager log is empty (jobs packaged before the update ran the packager with --quiet, which writes nothing on success)."
                  : "The log file is empty."}
          </span>
        ) : (
          lines.map((l, i) => (
            <span key={i} className={l.startsWith("# ") ? "text-sky-300/80" : ERR.test(l) ? "text-rose-300" : ""}>
              {l}
              {"\n"}
            </span>
          ))
        )}
      </pre>
      <p className="mt-1.5 text-2xs text-ink-3">Last 400 lines{live ? " · refreshing every 3 s" : ""}</p>
    </div>
  );
}
