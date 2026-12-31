"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { useLive } from "@/components/shell/AppShell";
import { Badge, Card, CopyButton, Empty, PageHeader, Segmented, Skeleton, Stat, StatusBadge, useToast } from "@/components/ui";
import { apiPost, usePoll } from "@/lib/api";
import type { JobList } from "@/lib/types";
import { SAMPLE } from "@/lib/webhookSample";

export default function WebhooksPage() {
  const { stats } = useLive();
  const toast = useToast();
  const failed = usePoll<JobList>("jobs?webhook=failed&limit=100", 10000);
  const pending = usePoll<JobList>("jobs?webhook=pending&limit=100", 10000);
  const [filter, setFilter] = useState<"all" | "failed" | "pending">("all");
  const [busy, setBusy] = useState<string | null>(null);
  const rows = [...(filter !== "pending" ? failed.data?.jobs ?? [] : []), ...(filter !== "failed" ? pending.data?.jobs ?? [] : [])];
  const wh = stats?.webhook;

  const resend = async (ids: string[]) => {
    setBusy(ids.length > 1 ? "all" : ids[0]);
    let ok = 0;
    for (const id of ids) { try { await apiPost(`jobs/${encodeURIComponent(id)}/webhook`); ok++; } catch (e) { toast(`${id}: ${e instanceof Error ? e.message : e}`, "red"); } }
    setBusy(null);
    failed.reload();
    pending.reload();
    if (ok) toast(`Queued ${ok} deliver${ok > 1 ? "ies" : "y"}`);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Webhook deliveries" description="Finished jobs waiting to reach your CMS, and deliveries that gave up."
        actions={<Link href="/settings#webhook" className="btn-secondary"><Icon name="settings" className="h-4 w-4" />Webhook settings</Link>} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="Webhook" icon="webhook" value={wh ? (wh.enabled ? "On" : "Off") : "—"} tone={wh?.enabled ? "green" : undefined}
          sub={wh ? (wh.host ? <>Default → <span className="font-mono">{wh.host}</span>{wh.publishers ? ` · ${wh.publishers} publisher URL${wh.publishers > 1 ? "s" : ""}` : ""}</> : wh.publishers ? `${wh.publishers} publisher URLs, no default` : "No URL set") : undefined} />
        <Stat label="Waiting / retrying" icon="clock" value={wh?.pending ?? "—"} tone={wh?.pending ? "amber" : undefined} sub="Sent by webhook_sender.py" />
        <Stat label="Gave up" icon="failed" value={wh?.failed ?? "—"} tone={wh?.failed ? "red" : undefined} sub="Resend after fixing the endpoint" />
      </div>

      <Card padded={false} title="Delivery queue"
        action={
          <div className="flex items-center gap-2">
            <Segmented size="sm" value={filter} onChange={setFilter} options={[
              { value: "all", label: "All" }, { value: "failed", label: "Gave up", count: failed.data?.total ?? null }, { value: "pending", label: "Waiting", count: pending.data?.total ?? null },
            ]} />
            {rows.length > 1 && <button onClick={() => resend(rows.map((r) => r.entryid))} disabled={!!busy} className="btn-secondary btn-sm"><Icon name="send" className="h-3.5 w-3.5" />Resend all</button>}
          </div>
        }>
        {!failed.data && !pending.data ? <div className="p-5"><Skeleton className="h-32" /></div> : rows.length === 0 ? (
          <Empty icon="check" title="All caught up">Every finished job has been delivered.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-sunken/50"><tr className="border-b border-line">
                <th className="th pl-5">Entry</th><th className="th">Publisher</th><th className="th">Job</th><th className="th">Delivery</th>
                <th className="th">Last error</th><th className="th text-right">Attempts</th><th className="th pr-5" />
              </tr></thead>
              <tbody className="divide-y divide-line">
                {rows.map((j) => (
                  <tr key={j.entryid} className="hover:bg-sunken/60">
                    <td className="td pl-5"><Link href={`/jobs/${encodeURIComponent(j.entryid)}`} className="font-mono text-[13px] font-medium text-ink hover:text-brand-ink">{j.entryid}</Link></td>
                    <td className="td font-mono text-xs text-ink-2">{j.publisherID || "—"}</td>
                    <td className="td"><StatusBadge status={j.status} /></td>
                    <td className="td">{j.webhook_status === "failed" ? <Badge tone="red">Gave up</Badge> : j.webhook_attempts ? <Badge tone="amber">Retrying{j.webhook_next_at ? ` · ${j.webhook_next_at}` : ""}</Badge> : <Badge>Waiting</Badge>}</td>
                    <td className="td max-w-xs truncate font-mono text-xs text-ink-3" title={j.webhook_error ?? undefined}>{j.webhook_error?.split("\n")[0] || "—"}</td>
                    <td className="td text-right tabular-nums text-ink-2">{j.webhook_attempts ?? 0}</td>
                    <td className="td pr-5 text-right">
                      <button onClick={() => resend([j.entryid])} disabled={!!busy} className="btn-secondary btn-sm">{busy === j.entryid ? "Queuing…" : "Resend"}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="What your endpoint receives" action={<CopyButton text={SAMPLE} label="Copy" />}>
        <p className="mb-4 max-w-3xl text-sm text-ink-2">
          One POST per finished job; reply with any 2xx to confirm. A job can arrive more than once (after a resend, say), so ignore an
          {" "}<code className="font-mono text-xs">entryid</code> + <code className="font-mono text-xs">event</code> you have already processed, and check the signature with your secret before trusting the body.
        </p>
        <pre className="code-block max-h-[32rem] text-slate-200">{SAMPLE}</pre>
      </Card>
    </div>
  );
}
