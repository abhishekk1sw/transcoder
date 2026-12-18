"use client";

import Link from "next/link";
import { useState } from "react";
import { ErrorPanel } from "@/components/ErrorPanel";
import { LogViewer } from "@/components/LogViewer";
import { StageStepper } from "@/components/StageStepper";
import { Badge, Card, ErrorBanner, ErrorCodeBadge, ProgressBar, Skeleton, StatusBadge, UpdatedAt } from "@/components/ui";
import { api, usePoll } from "@/lib/api";
import { elapsed, seconds } from "@/lib/format";
import { isRunning } from "@/lib/status";
import type { JobDetail } from "@/lib/types";

export default function JobPage({ params }: { params: { entryid: string } }) {
  const entryid = decodeURIComponent(params.entryid);
  const [fast, setFast] = useState(true);
  const { data, error, updatedAt, reload } = usePoll<JobDetail>(`jobs/${encodeURIComponent(entryid)}`, fast ? 3000 : 15000);
  const running = data ? isRunning(data.job.status) : false;
  if (data && fast !== (running || data.job.status === 0 || [10, 20, 30, 40].includes(data.job.status))) {
    setFast(!fast);
  }

  return (
    <div className="space-y-5">
      <div>
        <Link href="/jobs" className="text-sm text-slate-500 hover:text-slate-800">← Jobs</Link>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-mono text-xl font-semibold">{entryid}</h1>
          <UpdatedAt at={updatedAt} error={error} />
        </div>
      </div>

      {error && !data && <ErrorBanner message={error} onRetry={reload} />}
      {!data ? <Skeleton className="h-64" /> : <Detail d={data} reload={reload} />}
    </div>
  );
}

function Detail({ d, reload }: { d: JobDetail; reload: () => void }) {
  const { job, settings } = d;
  const running = isRunning(job.status);
  const [retrying, setRetrying] = useState(false);
  const [retryMsg, setRetryMsg] = useState<string | null>(null);

  const retry = async () => {
    const warn = job.status === 2 ? " It already finished: its HLS output will be overwritten." : "";
    if (!confirm(`Send ${job.entryid} back to the queue? It will be routed and transcoded again.${warn}`)) return;
    setRetrying(true);
    setRetryMsg(null);
    try {
      await api(`jobs/${encodeURIComponent(job.entryid)}/retry`, { method: "POST" });
      setRetryMsg("Queued again.");
      reload();
    } catch (e) {
      setRetryMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <>
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={job.status} />
              <ErrorCodeBadge code={job.error} />
              {settings?.is_drm && <Badge tone="violet">DRM</Badge>}
              {String(job.is_packing) === "1" && <Badge>Repackage</Badge>}
            </div>
            {job.name && <div className="text-sm text-slate-700">{job.name}</div>}
          </div>
          <div className="flex items-center gap-2">
            {retryMsg && <span className="text-xs text-slate-600">{retryMsg}</span>}
            {d.can_retry && (
              <button onClick={retry} disabled={retrying}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
                  job.status === 2
                    ? "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
                    : "bg-slate-900 text-white hover:bg-slate-800"}`}>
                {retrying ? "Queuing…" : job.status === 2 ? "Transcode again" : "Retry job"}
              </button>
            )}
          </div>
        </div>

        <div className="mt-5">
          <StageStepper job={job} sprite={settings?.sprite ?? false} />
        </div>
        {running && job.stage === "transcoding" && (
          <div className="mt-4 max-w-md">
            <div className="mb-1 flex justify-between text-xs text-slate-600">
              <span>Transcoding {job.worker && <span className="font-mono">on {job.worker}</span>}</span>
              <span className="tabular-nums">{job.progress != null ? `${job.progress}%` : "starting…"}</span>
            </div>
            <ProgressBar value={job.progress} />
          </div>
        )}

        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-slate-100 pt-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Publisher" value={job.publisherID} mono />
          <Field label="Server" value={job.srv_id} mono />
          <Field label="Worker" value={job.worker} mono />
          <Field label="Created" value={job.created_at} />
          <Field label="Started / finished" value={job.started_at ? `${job.started_at} → ${job.finished_at || "…"}` : null} />
          <Field label="Took" value={job.started_at ? elapsed(job.started_at, running ? null : job.finished_at) : null} />
          <Field label="Video length" value={seconds(job.duration || job.source_seconds)} />
          {job.sprite ? <Field label="Sprite" value={`${job.sprite} frames, every ${job.sprite_duration}s`} /> : null}
        </dl>
      </Card>

      <ErrorPanel job={job} />

      {settings && (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card title="Source" className="lg:col-span-2">
            <dl className="space-y-2.5 text-sm">
              <Row label="File" value={settings.video_url} mono />
              <Row label="Codec" value={[settings.codec_name, settings.pix_fmt].filter(Boolean).join(" · ")} mono />
              <Row label="Resolution" value={settings.resolution} mono />
              <Row label="FPS / aspect" value={`${settings.fps || "?"} · ${settings.ratio || "?"}`} mono />
              <Row label="Output" value={settings.dest_path} mono />
              {settings.subtitles && settings.subtitles !== "null" && <Row label="Subtitles" value={settings.subtitles} mono />}
              {settings.audio_tracks && settings.audio_tracks !== "null" && <Row label="Audio tracks" value={settings.audio_tracks} mono />}
              {settings.default_audio && <Row label="Default audio" value={settings.default_audio} mono />}
              {settings.is_drm && <Row label="DRM key id" value={settings.drm_kid ?? "—"} mono />}
            </dl>
          </Card>
          <Card title={`Renditions (${settings.renditions.length})`} className="lg:col-span-3">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 font-medium">Size</th><th className="py-2 font-medium">Video</th>
                  <th className="py-2 font-medium">Audio</th><th className="py-2 font-medium">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {[...settings.renditions].sort((a, b) => b.vbr - a.vbr).map((r) => (
                  <tr key={r.vbr}>
                    <td className="py-2">{r.width}×{r.height}</td>
                    <td className="py-2">{r.vbr} kbps</td>
                    <td className="py-2">{r.abr} kbps</td>
                    <td className="py-2 font-mono text-xs">{r.vprofile} @ {r.vlevel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
      {!settings && (
        <p className="text-sm text-slate-500">Job JSON not found on the server (json/{job.entryid}.json), so source and rendition details aren&apos;t available.</p>
      )}

      <Card title="Logs">
        <LogViewer entryid={job.entryid} logs={d.logs} live={running} />
      </Card>
    </>
  );
}

function Field({ label, value, mono }: { label: string; value: string | null | undefined; mono?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className={`mt-0.5 truncate text-slate-800 ${mono ? "font-mono text-[13px]" : ""}`}>{value || "—"}</dd>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className={`break-all text-slate-800 ${mono ? "font-mono text-[12.5px]" : ""}`}>{value || "—"}</dd>
    </div>
  );
}
