"use client";

import { useState } from "react";
import { ERROR_CODES } from "@/lib/status";
import type { Job } from "@/lib/types";

/** The exact error for a job: what the code means + the real ffmpeg/packager/Python output. */
export function ErrorPanel({ job }: { job: Job }) {
  const [copied, setCopied] = useState(false);
  const info = job.error ? ERROR_CODES[job.error] : undefined;
  const failed = job.status === 5 || job.status === 404;
  const detail = job.error_detail?.trim();
  if (!failed && !detail) return null;

  const warning = !failed; // e.g. SF: done, but a subtitle failed
  const frame = warning ? "border-amber-200 bg-amber-50" : "border-rose-200 bg-rose-50";
  const title = warning ? "text-amber-900" : "text-rose-900";

  return (
    <section className={`rounded-xl border ${frame}`}>
      <header className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4">
        <div>
          <div className={`flex items-center gap-2 text-sm font-semibold ${title}`}>
            <svg viewBox="0 0 20 20" className="h-4 w-4 fill-current" aria-hidden>
              <path d="M10 1.5 19 17H1L10 1.5Zm-.9 5.5v5h1.8V7H9.1Zm0 6.5v1.8h1.8v-1.8H9.1Z" />
            </svg>
            {info?.title ?? (failed ? "Job failed" : "Completed with warnings")}
            {job.error && <span className="rounded bg-white/70 px-1.5 py-0.5 font-mono text-xs">{job.error}</span>}
            {job.stage && failed && <span className="text-xs font-normal opacity-80">at step: {job.stage}</span>}
          </div>
          {info && <p className={`mt-1 text-xs ${warning ? "text-amber-800" : "text-rose-800"}`}>{info.hint}</p>}
        </div>
        {detail && (
          <button
            onClick={() => {
              navigator.clipboard?.writeText(detail);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
          >
            {copied ? "Copied" : "Copy error"}
          </button>
        )}
      </header>
      <div className="p-4">
        {detail ? (
          <>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-3 font-mono text-[12px] leading-relaxed text-rose-100">
              {detail.split("\n").map((line, i) => (
                <span key={i} className={line.startsWith("==") || line.startsWith("[") ? "font-semibold text-amber-300" : ""}>
                  {line}
                  {"\n"}
                </span>
              ))}
            </pre>
            {job.error_detail_source === "logs" && (
              <p className="mt-2 text-xs text-slate-500">
                Read from the log files: this job failed before error capture was added.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-rose-800">No error text was captured. Check the logs below.</p>
        )}
      </div>
    </section>
  );
}
