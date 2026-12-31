"use client";

import { Icon } from "@/components/Icon";
import { useLive } from "@/components/shell/AppShell";
import { Badge, Card, Dot, ErrorBanner, Meter, PageHeader, Skeleton, UpdatedAt } from "@/components/ui";
import { bytes } from "@/lib/format";

const SERVICE_INFO: Record<string, string> = {
  "server.py": "Receives new jobs from the CMS (/add) and serves the dashboard API",
  "file_alotter.py": "Routes new jobs to GPU, CPU, repack or catchup",
  "gpu_manager.py": "Runs NVENC transcodes", "cpu_manager.py": "Runs libx264 transcodes",
  "repackager_manager.py": "Repackages existing MP4s", "catchup.py": "Packages catchup recordings",
  "upload_manager.py": "Copies staged output to the destination", "webhook_sender.py": "Delivers webhooks and moves finished rows",
};

export default function SystemPage() {
  const { stats: s, error, updatedAt, reload } = useLive();
  return (
    <div className="space-y-6">
      <PageHeader title="System" description="Hardware, disks and the transcoder's background services." actions={<UpdatedAt at={updatedAt} error={error} />} />
      {error && !s && <ErrorBanner message={error} onRetry={reload} />}
      {!s ? <Skeleton className="h-96" /> : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Compute" description={`${s.system.cpus} CPU cores`}>
              <div className="space-y-4">
                <Meter icon="cpu" label="Load (1 min)" value={s.system.load[0]} max={s.system.cpus} detail={`${s.system.load[0]?.toFixed(2)} of ${s.system.cpus}`} />
                <Meter icon="cpu" label="Load (5 min)" value={s.system.load[1]} max={s.system.cpus} detail={s.system.load[1]?.toFixed(2)} />
                <Meter icon="cpu" label="Load (15 min)" value={s.system.load[2]} max={s.system.cpus} detail={s.system.load[2]?.toFixed(2)} />
                {s.system.mem_total != null && (
                  <Meter icon="memory" label="Memory" value={s.system.mem_total - (s.system.mem_available ?? 0)} max={s.system.mem_total}
                    detail={`${bytes(s.system.mem_total - (s.system.mem_available ?? 0))} / ${bytes(s.system.mem_total)}`} />
                )}
              </div>
            </Card>
            <Card title="Disks" description="Free space where jobs read and write">
              <div className="space-y-4">
                {s.system.disks.length ? s.system.disks.map((d) => (
                  <Meter key={d.path} icon="disk" label={d.path} value={d.used} max={d.total} detail={`${bytes(d.used)} / ${bytes(d.total)} · ${bytes(d.free)} free`} />
                )) : <p className="text-sm text-ink-3">No disks reported.</p>}
              </div>
            </Card>
          </div>

          <Card title="GPUs" description={s.gpus.length ? `${s.gpus.length} NVIDIA GPU${s.gpus.length > 1 ? "s" : ""}` : undefined}>
            {s.gpus.length ? (
              <div className="grid gap-6 md:grid-cols-2">
                {s.gpus.map((g) => (
                  <div key={g.index} className="rounded-lg border border-line p-4">
                    <div className="mb-4 flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm font-medium text-ink"><Icon name="gpu" className="h-4 w-4 text-ink-3" />GPU {g.index} · {g.name}</div>
                      {g.temp != null && <Badge tone={g.temp >= 85 ? "red" : g.temp >= 75 ? "amber" : "gray"}>{g.temp}°C</Badge>}
                    </div>
                    <div className="space-y-3">
                      <Meter label="Encoder (NVENC)" value={g.enc} />
                      <Meter label="Decoder (NVDEC)" value={g.dec} />
                      <Meter label="Utilisation" value={g.util} />
                      <Meter label="Memory" value={g.mem_used} max={g.mem_total ?? 1}
                        detail={g.mem_used != null && g.mem_total ? `${(g.mem_used / 1024).toFixed(1)} / ${(g.mem_total / 1024).toFixed(1)} GB` : undefined} />
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="text-sm text-ink-3">No GPU found (nvidia-smi unavailable). Jobs run on the CPU.</p>}
          </Card>

          <Card title="Services" description="tmux sessions started by start_transcoder_tmux.sh" padded={false}>
            <ul className="divide-y divide-line">
              {s.services.map((svc) => {
                const optional = svc.name === "catchup.py" || (svc.name === "webhook_sender.py" && !s.webhook?.enabled);
                return (
                  <li key={svc.name} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div className="flex items-center gap-3">
                      <Dot tone={svc.running ? "green" : optional ? "gray" : "red"} pulse={svc.running} />
                      <div>
                        <div className="font-mono text-[13px] text-ink">{svc.name}</div>
                        <div className="text-xs text-ink-3">{SERVICE_INFO[svc.name] ?? ""}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {svc.pids.length > 0 && <span className="font-mono text-2xs text-ink-3">pid {svc.pids.join(", ")}</span>}
                      {svc.running ? <Badge tone="green">Running</Badge> : <Badge tone={optional ? "gray" : "red"}>{optional ? "Not needed" : "Stopped"}</Badge>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
