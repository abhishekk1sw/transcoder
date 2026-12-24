"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ErrorPanel } from "@/components/ErrorPanel";
import { LogViewer } from "@/components/LogViewer";
import { StageStepper } from "@/components/StageStepper";
import { Badge, Card, ErrorBanner, ErrorCodeBadge, ProgressBar, Skeleton, StatusBadge, UpdatedAt } from "@/components/ui";
import { api, apiPost, usePoll } from "@/lib/api";
import { elapsed, seconds } from "@/lib/format";
import { isRunning } from "@/lib/status";
import type { JobDetail, WebhookTarget } from "@/lib/types";

export default function JobPage() {
  // useParams works on Next 14 and 15+ (page props.params became a Promise in 15)
  const params = useParams<{ entryid: string }>();
  const entryid = decodeURIComponent(params?.entryid ?? "");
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
      {error && data && /not found/i.test(error) && (
        <div className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">
          This job is no longer in the queue (finished and removed). What&apos;s below is the last state seen.
        </div>
      )}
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
              {settings?.is_aes && !settings?.is_drm && <Badge tone="violet">AES-128</Badge>}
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

        {(!job.archived || job.status === 2) && (
          <div className="mt-5">
            <StageStepper job={job} sprite={settings?.sprite ?? false} />
          </div>
        )}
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
        {job.archived ? (
          <div className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200">
            {job.status === 2 ? (
              <>Finished and delivered to the CMS, then moved from the queue to <span className="font-mono">query_status</span> (&ldquo;delete finished jobs after delivery&rdquo;).</>
            ) : (
              <>Moved to <span className="font-mono">query_failed</span> (and <span className="font-mono">query_status</span>) after it failed:
              no longer in the queue, so it can&apos;t be retried here. Submit it again from the CMS.</>
            )}
          </div>
        ) : (
          <WebhookRow job={job} target={d.webhook_target} reload={reload} />
        )}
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

function WebhookRow({ job, target, reload }: { job: JobDetail["job"]; target?: WebhookTarget; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const state = job.webhook_status || "";
  if (!state && ![2, 5, 404].includes(job.status)) return null;

  const resend = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await apiPost(`jobs/${encodeURIComponent(job.entryid)}/webhook`);
      setMsg("Queued for delivery.");
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const text = {
    "": job.webhook_error?.startsWith("Not queued: ")
      ? `Not sent: ${job.webhook_error.slice(12)} when the job finished`
      : "Not sent (when the job finished the webhook was off, not set for this event, or had no URL for this publisher)",
    pending: job.webhook_attempts
      ? `Retrying: ${job.webhook_attempts} attempt${job.webhook_attempts > 1 ? "s" : ""} failed${job.webhook_next_at ? `, next at ${job.webhook_next_at}` : ""}`
      : "Waiting to be sent",
    sent: `Delivered${job.webhook_attempts ? ` (attempt ${job.webhook_attempts})` : ""}`,
    failed: `Gave up after ${job.webhook_attempts} attempts`,
  }[state];
  const tone = state === "failed" ? "text-rose-700" : state === "pending" ? "text-amber-700" : state === "sent" ? "text-emerald-700" : "text-slate-500";

  return (
    <div className="mt-4 border-t border-slate-100 pt-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs text-slate-500">Webhook</span>
        <span className={tone}>{text}</span>
        <button onClick={resend} disabled={busy}
          className="rounded-md px-2.5 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50">
          {busy ? "Queuing…" : state === "sent" ? "Send again" : "Send now"}
        </button>
        {msg && <span className="text-xs text-slate-600">{msg}</span>}
      </div>
      {target && (
        <div className="mt-1.5 text-xs text-slate-500">
          {target.route === "none" ? (
            <>Goes nowhere now: {target.reason}. <Link href="/settings" className="text-sky-700 hover:underline">Settings</Link></>
          ) : (
            <>
              Goes to {target.route === "publisher" ? <>the URL for publisher <span className="font-mono">{job.publisherID}</span></> : "the default URL"}:{" "}
              <span className="font-mono text-slate-700">{target.url}</span>{target.signed ? " · signed" : " · unsigned"}
            </>
          )}
        </div>
      )}
      {job.webhook_error && state !== "sent" && state !== "" && (
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-3 font-mono text-[11.5px] text-rose-100">{job.webhook_error}</pre>
      )}
    </div>
  );
}
