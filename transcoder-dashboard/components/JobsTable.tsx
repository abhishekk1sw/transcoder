import Link from "next/link";
import { elapsed, seconds } from "@/lib/format";
import { isRunning } from "@/lib/status";
import type { Job } from "@/lib/types";
import { ErrorCodeBadge, ProgressBar, StatusBadge } from "./ui";

export function JobsTable({ jobs, compact = false }: { jobs: Job[]; compact?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            <th className="py-2 pr-4 font-medium">Entry</th>
            <th className="py-2 pr-4 font-medium">Status</th>
            {!compact && <th className="py-2 pr-4 font-medium">Publisher</th>}
            <th className="py-2 pr-4 font-medium">Step / result</th>
            <th className="py-2 pr-4 font-medium">Worker</th>
            {!compact && <th className="py-2 pr-4 font-medium">Created</th>}
            <th className="py-2 pr-4 font-medium">Time</th>
            {!compact && <th className="py-2 font-medium">Length</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {jobs.map((j) => (
            <tr key={j.entryid} className="group hover:bg-slate-50">
              <td className="py-2.5 pr-4">
                <Link href={`/jobs/${encodeURIComponent(j.entryid)}`} className="font-mono text-[13px] font-medium text-slate-900 group-hover:text-sky-700">
                  {j.entryid}
                </Link>
                {j.name && <div className="max-w-[16rem] truncate text-xs text-slate-500">{j.name}</div>}
              </td>
              <td className="py-2.5 pr-4"><StatusBadge status={j.status} /></td>
              {!compact && <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{j.publisherID || "—"}</td>}
              <td className="py-2.5 pr-4">
                {isRunning(j.status) ? (
                  <div className="w-40">
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="capitalize text-slate-600">{j.stage || "starting"}</span>
                      {j.progress != null && <span className="tabular-nums text-slate-500">{j.progress}%</span>}
                    </div>
                    {j.stage === "transcoding" && <ProgressBar value={j.progress} />}
                  </div>
                ) : j.error ? (
                  <ErrorCodeBadge code={j.error} />
                ) : (
                  <span className="text-xs capitalize text-slate-500">{j.stage || "—"}</span>
                )}
              </td>
              <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{j.worker || "—"}</td>
              {!compact && <td className="whitespace-nowrap py-2.5 pr-4 text-xs text-slate-500">{j.created_at || "—"}</td>}
              <td className="whitespace-nowrap py-2.5 pr-4 text-xs tabular-nums text-slate-600">
                {j.started_at ? elapsed(j.started_at, isRunning(j.status) ? null : j.finished_at) : "—"}
              </td>
              {!compact && <td className="py-2.5 text-xs tabular-nums text-slate-600">{seconds(j.duration)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
