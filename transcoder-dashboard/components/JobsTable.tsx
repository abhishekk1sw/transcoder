"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { elapsed, seconds } from "@/lib/format";
import { isRunning } from "@/lib/status";
import type { Job } from "@/lib/types";
import { FeatureChips } from "./Features";
import { CopyButton, ErrorCodeBadge, ProgressBar, StatusBadge } from "./ui";

export type Column = "name" | "features" | "publisher" | "step" | "worker" | "created" | "time" | "length" | "webhook";
export const ALL_COLUMNS: { key: Column; label: string }[] = [
  { key: "name", label: "VOD name" }, { key: "features", label: "DRM / audio / subtitles" }, { key: "publisher", label: "Publisher" }, { key: "step", label: "Step / result" }, { key: "worker", label: "Worker" },
  { key: "created", label: "Created" }, { key: "time", label: "Run time" }, { key: "length", label: "Video length" }, { key: "webhook", label: "Webhook" },
];
const COMPACT: Column[] = ["name", "features", "step", "worker", "time"];

const WEBHOOK_TONE: Record<string, string> = {
  sent: "text-emerald-600 dark:text-emerald-400", pending: "text-amber-600 dark:text-amber-400", failed: "text-rose-600 dark:text-rose-400",
};

export function JobsTable({ jobs, compact = false, columns, selected, onSelect }: {
  jobs: Job[]; compact?: boolean; columns?: Column[];
  selected?: Set<string>; onSelect?: (ids: string[], on: boolean) => void;
}) {
  const router = useRouter();
  const cols = new Set(columns ?? (compact ? COMPACT : ALL_COLUMNS.map((c) => c.key).filter((k) => k !== "webhook")));
  const selectable = jobs.filter((j) => !j.archived);
  const allOn = !!selected && selectable.length > 0 && selectable.every((j) => selected.has(j.entryid));
  const open = (id: string) => router.push(`/jobs/${encodeURIComponent(id)}`);

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="bg-sunken/50">
          <tr className="border-b border-line">
            {onSelect && (
              <th className="th w-10 pl-5">
                <input type="checkbox" checked={allOn} onChange={(e) => onSelect(selectable.map((j) => j.entryid), e.target.checked)}
                  className="h-4 w-4 rounded border-line-strong accent-[rgb(var(--brand))]" aria-label="Select all" />
              </th>
            )}
            <th className={`th ${onSelect ? "" : "pl-5"}`}>Entry</th>
            {cols.has("name") && <th className="th">VOD name</th>}
            <th className="th">Status</th>
            {cols.has("features") && <th className="th">Features</th>}
            {cols.has("publisher") && <th className="th">Publisher</th>}
            {cols.has("step") && <th className="th">Step / result</th>}
            {cols.has("worker") && <th className="th">Worker</th>}
            {cols.has("created") && <th className="th">Created</th>}
            {cols.has("time") && <th className="th text-right">Run time</th>}
            {cols.has("length") && <th className="th text-right">Length</th>}
            {cols.has("webhook") && <th className="th">Webhook</th>}
            <th className="th w-8 pr-5" />
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {jobs.map((j) => {
            const on = selected?.has(j.entryid);
            return (
              <tr key={j.entryid} onClick={() => open(j.entryid)}
                className={`group cursor-pointer transition ${on ? "bg-brand/[0.05]" : "hover:bg-sunken/60"}`}>
                {onSelect && (
                  <td className="td pl-5" onClick={(e) => e.stopPropagation()}>
                    {!j.archived && <input type="checkbox" checked={!!on} onChange={(e) => onSelect([j.entryid], e.target.checked)}
                      className="h-4 w-4 rounded border-line-strong accent-[rgb(var(--brand))]" aria-label={`Select ${j.entryid}`} />}
                  </td>
                )}
                <td className={`td whitespace-nowrap ${onSelect ? "" : "pl-5"}`}>
                  <div className="flex items-center gap-1">
                    <Link href={`/jobs/${encodeURIComponent(j.entryid)}`} onClick={(e) => e.stopPropagation()}
                      className="font-mono text-[13px] font-medium text-ink group-hover:text-brand-ink">{j.entryid}</Link>
                    <CopyButton text={j.entryid} className="opacity-0 group-hover:opacity-100" />
                  </div>
                  {!cols.has("name") && j.name && <div className="max-w-[16rem] truncate text-xs text-ink-3" title={j.name}>{j.name}</div>}
                </td>
                {cols.has("name") && (
                  <td className="td max-w-[20rem]">
                    {j.name ? <div className="truncate text-sm text-ink" title={j.name}>{j.name}</div> : <span className="text-xs text-ink-3">—</span>}
                  </td>
                )}
                <td className="td"><StatusBadge status={j.status} /></td>
                {cols.has("features") && <td className="td min-w-[14rem]"><FeatureChips f={j.features} /></td>}
                {cols.has("publisher") && <td className="td font-mono text-xs text-ink-2">{j.publisherID || "—"}</td>}
                {cols.has("step") && (
                  <td className="td">
                    {isRunning(j.status) ? (
                      <div className="w-40">
                        <div className="mb-1 flex justify-between text-xs">
                          <span className="capitalize text-ink-2">{j.stage || "starting"}</span>
                          {j.progress != null && <span className="tabular-nums text-ink-3">{j.progress}%</span>}
                        </div>
                        <ProgressBar value={j.stage === "transcoding" ? j.progress : j.progress ?? 100} striped tone={j.stage === "transcoding" ? "blue" : "violet"} />
                      </div>
                    ) : j.error ? <ErrorCodeBadge code={j.error} />
                      : <span className="text-xs capitalize text-ink-3">{j.stage || "—"}</span>}
                  </td>
                )}
                {cols.has("worker") && <td className="td font-mono text-xs text-ink-2">{j.worker || j.srv_id || "—"}</td>}
                {cols.has("created") && <td className="td whitespace-nowrap text-xs tabular-nums text-ink-3">{j.created_at || "—"}</td>}
                {cols.has("time") && (
                  <td className="td whitespace-nowrap text-right text-xs tabular-nums text-ink-2">
                    {j.started_at ? elapsed(j.started_at, isRunning(j.status) ? null : j.finished_at) : "—"}
                  </td>
                )}
                {cols.has("length") && <td className="td text-right text-xs tabular-nums text-ink-2">{seconds(j.duration)}</td>}
                {cols.has("webhook") && (
                  <td className={`td text-xs capitalize ${WEBHOOK_TONE[j.webhook_status ?? ""] ?? "text-ink-3"}`} title={j.webhook_error ?? undefined}>
                    {j.webhook_status || "—"}{j.webhook_attempts ? <span className="text-ink-3"> · {j.webhook_attempts}×</span> : null}
                  </td>
                )}
                <td className="td pr-5 text-ink-3">
                  <svg viewBox="0 0 24 24" className="h-4 w-4 opacity-0 transition group-hover:opacity-100" fill="none" stroke="currentColor" strokeWidth={2}><path d="M9 18l6-6-6-6" /></svg>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
