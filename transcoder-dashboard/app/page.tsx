"use client";

import Link from "next/link";
import { HistoryChart } from "@/components/HistoryChart";
import { Icon } from "@/components/Icon";
import { JobsTable } from "@/components/JobsTable";
import { useLive } from "@/components/shell/AppShell";
import { Callout, Card, Empty, ErrorBanner, ErrorCodeBadge, Meter, PageHeader, Segmented, Skeleton, Slots, Stat, UpdatedAt } from "@/components/ui";
import { usePoll } from "@/lib/api";
import { bytes, hours } from "@/lib/format";
import type { History, Stats } from "@/lib/types";
import { useState } from "react";

export default function Overview() {
  const { stats, error, updatedAt, reload } = useLive();
  return (
    <div className="space-y-6">
      <PageHeader title="Overview" description="Live queue, capacity and delivery across the transcoder." actions={<UpdatedAt at={updatedAt} error={error} />} />
      {error && !stats && <ErrorBanner message={error} onRetry={reload} />}
      {!stats ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32" />)}</div>
          <Skeleton className="h-72" />
        </div>
      ) : <Body s={stats} />}
    </div>
  );
}

function Alerts({ s }: { s: Stats }) {
  const down = s.services.filter((x) => !x.running && x.name !== "catchup.py" && (x.name !== "webhook_sender.py" || s.webhook?.enabled));
  const fullDisk = s.system.disks.find((d) => d.total && d.used / d.total >= 0.9);
  if (!down.length && !s.webhook?.failed && !fullDisk) return null;
  return (
    <div className="space-y-3">
      {down.length > 0 && (
        <Callout tone="amber" icon="system" title={`${down.length} service${down.length > 1 ? "s" : ""} not running`}
          action={<Link href="/system" className="btn-secondary btn-sm shrink-0">View system</Link>}>
          {down.map((d) => <code key={d.name} className="mr-2 font-mono text-xs">{d.name}</code>)}
          — jobs for these won&apos;t move. Start them with <code className="font-mono text-xs">./start_transcoder_tmux.sh</code>
        </Callout>
      )}
      {s.webhook?.failed > 0 && (
        <Callout tone="red" icon="webhook" title={`${s.webhook.failed} webhook deliver${s.webhook.failed > 1 ? "ies" : "y"} gave up`}
          action={<Link href="/webhooks" className="btn-secondary btn-sm shrink-0">Review</Link>}>
          Those jobs stay in the queue table until delivered. Check the URL, then resend.
        </Callout>
      )}
      {fullDisk && (
        <Callout tone="red" icon="disk" title={`Disk ${fullDisk.path} is ${Math.round((fullDisk.used / fullDisk.total) * 100)}% full`}>
          {bytes(fullDisk.free)} left. Transcodes and packaging fail when the disk fills up.
        </Callout>
      )}
    </div>
  );
}

function Body({ s }: { s: Stats }) {
  const limitFull = s.limit.max > 0 && s.limit.running >= s.limit.max;
  return (
    <>
      <Alerts s={s} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Transcoding now" icon="running" href="/jobs?group=running"
          value={<>{s.limit.running}{s.limit.max > 0 && <span className="text-lg font-medium text-ink-3"> / {s.limit.max}</span>}</>}
          sub={limitFull ? <span className="font-medium text-amber-600 dark:text-amber-400">File limit reached · {s.limit.waiting} waiting</span> : `${s.limit.waiting} waiting for a GPU/CPU slot`}
          footer={s.limit.max > 0 ? <Slots used={s.limit.running} max={s.limit.max} tone={limitFull ? "amber" : "blue"} /> : undefined} />
        <Stat label="Queued" icon="clock" value={s.groups.queued.toLocaleString()} href="/jobs?group=queued"
          sub={`${s.queues.gpu.queued} GPU · ${s.queues.cpu.queued} CPU · ${s.queues.repack.queued} repack · ${s.queues.new.queued} new`} />
        <Stat label="Failed in queue" icon="failed" tone={s.groups.failed ? "red" : undefined} value={s.groups.failed.toLocaleString()} href="/jobs?group=failed&source=queue"
          sub={s.totals.failed != null ? `${s.totals.failed.toLocaleString()} moved to query_failed` : "Waiting for webhook or retry"} />
        <Stat label="Completed" icon="check" tone="green" value={(s.totals.completed ?? s.groups.done).toLocaleString()} href="/jobs?group=done"
          sub={s.totals.seconds != null ? `${hours(s.totals.seconds)} of video delivered` : `${s.groups.done} done in queue`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Throughput />
        <Capacity s={s} />
      </div>

      <Card title="Running now" description={s.running.length ? `${s.running.length} job${s.running.length > 1 ? "s" : ""} in progress` : undefined} padded={false}
        action={<Link href="/jobs?group=running" className="link text-xs">View all</Link>}>
        {s.running.length ? <JobsTable jobs={s.running} compact /> : <Empty icon="running" title="Nothing running">New jobs start as soon as they are queued.</Empty>}
      </Card>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="Recent failures" padded={false}
          action={<Link href="/jobs?group=failed" className="link text-xs">View all</Link>}>
          {s.recent_failed.length ? (
            <ul className="divide-y divide-line">
              {s.recent_failed.map((j) => (
                <li key={j.entryid}>
                  <Link href={`/jobs/${encodeURIComponent(j.entryid)}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 transition hover:bg-sunken/60">
                    <span className="min-w-0">
                      <span className="font-mono text-[13px] font-medium text-ink">{j.entryid}</span>
                      <span className="ml-2 text-xs text-ink-3">{j.name ? j.name : j.stage ? `at ${j.stage}` : ""}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <ErrorCodeBadge code={j.error || (j.status === 404 ? "FNF" : null)} />
                      <span className="text-xs tabular-nums text-ink-3">{j.created_at}</span>
                      <Icon name="chevronRight" className="h-4 w-4 text-ink-3" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <Empty icon="check" title="No failures">Every recent job finished cleanly.</Empty>}
        </Card>
        <Health s={s} />
      </div>
    </>
  );
}

function Throughput() {
  const [days, setDays] = useState<"7" | "14" | "30">("14");
  const { data, error } = usePoll<History>(`history?days=${days}`, 60000);
  const total = data?.days.reduce((a, d) => ({ done: a.done + d.done, failed: a.failed + d.failed, hours: a.hours + d.hours }), { done: 0, failed: 0, hours: 0 });
  const rate = total && total.done + total.failed ? Math.round((total.done / (total.done + total.failed)) * 1000) / 10 : null;
  return (
    <Card className="xl:col-span-2" title="Throughput" description="Finished jobs per day"
      action={<Segmented size="sm" value={days} onChange={setDays} options={[{ value: "7", label: "7d" }, { value: "14", label: "14d" }, { value: "30", label: "30d" }]} />}>
      {error && !data ? <div className="py-10 text-center text-sm text-ink-3">History unavailable: {error}</div> : !data ? <Skeleton className="h-52" /> : (
        <>
          <div className="mb-4 flex flex-wrap gap-x-8 gap-y-2">
            <Figure label="Done" value={total!.done.toLocaleString()} swatch="bg-emerald-500" />
            <Figure label="Failed" value={total!.failed.toLocaleString()} swatch="bg-rose-500" />
            <Figure label="Success rate" value={rate == null ? "—" : `${rate}%`} />
            <Figure label="Video processed" value={`${total!.hours.toLocaleString(undefined, { maximumFractionDigits: 1 })} h`} />
          </div>
          <HistoryChart days={data.days} />
        </>
      )}
    </Card>
  );
}

function Figure({ label, value, swatch }: { label: string; value: string; swatch?: string }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-xs text-ink-3">{swatch && <span className={`h-2 w-2 rounded-sm ${swatch}`} />}{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{value}</div>
    </div>
  );
}

function Capacity({ s }: { s: Stats }) {
  const rows = [
    { key: "gpu", label: "GPU", icon: "gpu" }, { key: "cpu", label: "CPU", icon: "cpu" }, { key: "repack", label: "Repack", icon: "layers" },
    { key: "catchup", label: "Catchup", icon: "film" }, { key: "upload", label: "Upload", icon: "upload" },
  ] as const;
  return (
    <Card title="Workers" description="Running / slots and queue depth">
      <ul className="space-y-4">
        {rows.map((r) => {
          const q = s.queues[r.key];
          if (!q) return null;
          const max = q.max ?? 0;
          return (
            <li key={r.key}>
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 text-ink"><Icon name={r.icon} className="h-4 w-4 text-ink-3" />{r.label}</span>
                <span className="text-xs tabular-nums text-ink-3"><b className="font-semibold text-ink">{q.running ?? 0}</b>/{max || "—"} · {q.queued} queued</span>
              </div>
              {max > 0 ? <Slots used={q.running ?? 0} max={max} tone={r.key === "upload" || r.key === "repack" || r.key === "catchup" ? "violet" : "blue"} /> : <div className="h-1.5 rounded-full bg-sunken" />}
            </li>
          );
        })}
      </ul>
      <Link href="/webhooks" className="mt-5 flex items-center justify-between rounded-lg border border-line px-3 py-2.5 text-sm transition hover:bg-sunken/60">
        <span className="flex items-center gap-2 text-ink"><Icon name="webhook" className="h-4 w-4 text-ink-3" />Webhook</span>
        <span className="text-xs text-ink-3">
          {s.webhook?.enabled ? <><span className="font-medium text-emerald-600 dark:text-emerald-400">On</span> · {s.webhook.pending} waiting</> : <span className="font-medium">Off</span>}
        </span>
      </Link>
    </Card>
  );
}

function Health({ s }: { s: Stats }) {
  const mem = s.system.mem_total ? s.system.mem_total - (s.system.mem_available ?? 0) : null;
  const gpu = s.gpus[0];
  return (
    <Card title="Server health" action={<Link href="/system" className="link text-xs">Details</Link>}>
      <div className="space-y-4">
        <Meter icon="cpu" label={`CPU load · ${s.system.cpus} cores`} value={s.system.load[0]} max={s.system.cpus} detail={s.system.load[0]?.toFixed(2)} />
        {mem != null && <Meter icon="memory" label="Memory" value={mem} max={s.system.mem_total!} detail={`${bytes(mem)} / ${bytes(s.system.mem_total)}`} />}
        {gpu && <Meter icon="gpu" label={`GPU ${gpu.index} encoder`} value={gpu.enc ?? gpu.util} />}
        {s.system.disks.slice(0, 2).map((d) => <Meter key={d.path} icon="disk" label={d.path} value={d.used} max={d.total} detail={`${bytes(d.free)} free`} />)}
      </div>
    </Card>
  );
}
