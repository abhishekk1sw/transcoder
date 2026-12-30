"use client";

import Link from "next/link";
import { JobsTable } from "@/components/JobsTable";
import { Badge, Card, Empty, ErrorBanner, ErrorCodeBadge, Meter, ProgressBar, Skeleton, Stat, UpdatedAt } from "@/components/ui";
import { usePoll } from "@/lib/api";
import { bytes, hours } from "@/lib/format";
import type { Stats } from "@/lib/types";

export default function Dashboard() {
  const { data, error, updatedAt, reload } = usePoll<Stats>("stats", 5000);

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">Dashboard</h1>
          <p className="text-sm text-slate-500">Queues, workers and errors, refreshed every 5 seconds.</p>
        </div>
        <UpdatedAt at={updatedAt} error={error} />
      </div>

      {error && !data && <ErrorBanner message={error} onRetry={reload} />}
      {!data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} />)}</div>
      ) : (
        <Body s={data} />
      )}
    </div>
  );
}

function Body({ s }: { s: Stats }) {
  const limitFull = s.limit.max > 0 && s.limit.running >= s.limit.max;
  const down = s.services.filter((x) => !x.running && x.name !== "catchup.py" && (x.name !== "webhook_sender.py" || s.webhook?.enabled));

  return (
    <>
      {s.webhook?.failed > 0 && (
        <Link href="/settings" className="block rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 hover:bg-rose-100">
          <span className="font-medium">{s.webhook.failed} webhook deliver{s.webhook.failed > 1 ? "ies" : "y"} gave up.</span>{" "}
          Those jobs stay in the queue table until delivered. Open Settings to check the URL and resend.
        </Link>
      )}

      {down.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="font-medium">Not running:</span>{" "}
          {down.map((d) => <code key={d.name} className="mr-2 font-mono text-xs">{d.name}</code>)}
          <span className="text-amber-800">— jobs for these won&apos;t move. Start them with ./start_transcoder_tmux.sh</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Transcoding now" tone="blue" href="/jobs?group=running"
          value={<>{s.limit.running}{s.limit.max > 0 && <span className="text-base text-slate-400"> / {s.limit.max}</span>}</>}
          sub={limitFull ? <span className="font-medium text-amber-700">Max file limit reached · {s.limit.waiting} waiting</span> : `${s.limit.waiting} queued for GPU/CPU`} />
        <Stat label="Queued" value={s.groups.queued} href="/jobs?group=queued"
          sub={`${s.queues.gpu.queued} GPU · ${s.queues.cpu.queued} CPU · ${s.queues.repack.queued} repack · ${s.queues.new.queued} new`} />
        <Stat label="Failed" tone={s.groups.failed ? "red" : undefined} value={s.groups.failed} href="/jobs?group=failed"
          sub={s.totals.failed != null ? `${s.totals.failed.toLocaleString()} in query_failed` : undefined} />
        <Stat label="Done" tone="green" value={s.groups.done} href="/jobs?group=done"
          sub={s.totals.completed != null ? `${s.totals.completed.toLocaleString()} completed · ${hours(s.totals.seconds)}` : undefined} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title={`Running (${s.running.length})`}
          action={<Link href="/jobs?group=running" className="text-xs text-sky-700 hover:underline">View all</Link>}>
          {s.running.length ? <JobsTable jobs={s.running} compact /> : <Empty>Nothing transcoding right now.</Empty>}
        </Card>

        <Card title="Workers">
          <div className="space-y-4">
            {s.limit.max > 0 && (
              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-slate-600">Shared limit (GPU + CPU)</span>
                  <span className="font-medium tabular-nums">{s.limit.running} / {s.limit.max}</span>
                </div>
                <ProgressBar value={(s.limit.running / s.limit.max) * 100} tone={limitFull ? "amber" : "blue"} />
              </div>
            )}
            {(["gpu", "cpu", "repack", "catchup", "upload"] as const).map((q) => {
              const info = s.queues[q];
              if (!info) return null;
              return (
                <div key={q} className="flex items-center justify-between text-sm">
                  <span className="uppercase text-slate-700">{q}</span>
                  <span className="tabular-nums text-slate-600">
                    <span className="font-medium text-slate-900">{info.running ?? 0}</span>/{info.max ?? "—"} running · {info.queued} queued
                  </span>
                </div>
              );
            })}
            <Link href="/settings" className="flex items-center justify-between border-t border-slate-100 pt-3 text-sm hover:text-sky-700">
              <span className="text-slate-700">WEBHOOK</span>
              <span className="text-slate-600">
                {s.webhook?.enabled ? (
                  <>
                    on → <span className="font-mono text-xs">{s.webhook.host || "no default URL"}</span>
                    {s.webhook.publishers ? ` + ${s.webhook.publishers} publisher URL${s.webhook.publishers > 1 ? "s" : ""}` : ""} · {s.webhook.pending} waiting
                  </>
                ) : "off"}
              </span>
            </Link>
            <div className="border-t border-slate-100 pt-3 text-xs text-slate-500">
              CPU mode <b className="text-slate-700">{s.config.cpu_mode}</b> · preset <b className="text-slate-700">{s.config.cpu_preset}</b>
              {s.config.cpu_crf > 0 && <> · CRF <b className="text-slate-700">{s.config.cpu_crf}</b></>}
              {s.config.force_cpu && <> · <Badge tone="amber">FORCE_CPU on</Badge></>}
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Recent failures"
          action={<Link href="/jobs?group=failed" className="text-xs text-sky-700 hover:underline">View all</Link>}>
          {s.recent_failed.length ? (
            <ul className="divide-y divide-slate-100">
              {s.recent_failed.map((j) => (
                <li key={j.entryid}>
                  <Link href={`/jobs/${encodeURIComponent(j.entryid)}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 hover:bg-slate-50">
                    <span>
                      <span className="font-mono text-[13px] font-medium">{j.entryid}</span>
                      {j.stage && <span className="ml-2 text-xs text-slate-500">at {j.stage}</span>}
                    </span>
                    <span className="flex items-center gap-3">
                      <ErrorCodeBadge code={j.error || (j.status === 404 ? "FNF" : null)} />
                      <span className="text-xs text-slate-400">{j.created_at}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No failed jobs.</Empty>
          )}
        </Card>

        <Card title="Server">
          <div className="space-y-4">
            {s.gpus.length ? (
              s.gpus.map((g) => (
                <div key={g.index} className="space-y-2">
                  <div className="text-xs font-medium text-slate-700">GPU {g.index} · {g.name}{g.temp != null && <span className="font-normal text-slate-500"> · {g.temp}°C</span>}</div>
                  <Meter label="Encoder" value={g.enc} />
                  <Meter label="Decoder" value={g.dec} />
                  <Meter label="Memory" value={g.mem_used} max={g.mem_total ?? 1}
                    detail={g.mem_used != null && g.mem_total ? `${(g.mem_used / 1024).toFixed(1)} / ${(g.mem_total / 1024).toFixed(1)} GB` : undefined} />
                </div>
              ))
            ) : (
              <p className="text-xs text-slate-500">No GPU found (nvidia-smi unavailable).</p>
            )}
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <Meter label={`CPU load (${s.system.cpus} cores)`} value={s.system.load[0]} max={s.system.cpus}
                detail={`${s.system.load.join(" · ")}`} />
              {s.system.mem_total && (
                <Meter label="Memory" value={s.system.mem_total - (s.system.mem_available ?? 0)} max={s.system.mem_total}
                  detail={`${bytes(s.system.mem_total - (s.system.mem_available ?? 0))} / ${bytes(s.system.mem_total)}`} />
              )}
              {s.system.disks.map((d) => (
                <Meter key={d.path} label={`Disk ${d.path}`} value={d.used} max={d.total} detail={`${bytes(d.free)} free`} />
              ))}
            </div>
            <div className="border-t border-slate-100 pt-3">
              <div className="mb-2 text-xs font-medium text-slate-700">Services</div>
              <ul className="grid grid-cols-1 gap-1 text-xs">
                {s.services.map((svc) => (
                  <li key={svc.name} className="flex items-center justify-between">
                    <span className="font-mono text-slate-700">{svc.name}</span>
                    {svc.running ? <Badge tone="green">running</Badge> : <Badge tone={svc.name === "catchup.py" ? "gray" : "red"}>stopped</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
