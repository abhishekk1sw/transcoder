"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ErrorPanel } from "@/components/ErrorPanel";
import { Icon } from "@/components/Icon";
import { LogViewer } from "@/components/LogViewer";
import { StageStepper } from "@/components/StageStepper";
import { Badge, Callout, Card, CopyButton, ErrorBanner, ErrorCodeBadge, KeyValue, ProgressBar, Skeleton, StatusBadge, Tabs, UpdatedAt, useToast } from "@/components/ui";
import { apiPost, usePoll } from "@/lib/api";
import { elapsed, seconds } from "@/lib/format";
import { isFailed, isRunning } from "@/lib/status";
import type { JobDetail, WebhookTarget } from "@/lib/types";

export default function JobPage() {
  // useParams works on Next 14 and 15+ (page props.params became a Promise in 15)
  const params = useParams<{ entryid: string }>();
  const entryid = decodeURIComponent(params?.entryid ?? "");
  const [fast, setFast] = useState(true);
  const { data, error, updatedAt, reload } = usePoll<JobDetail>(`jobs/${encodeURIComponent(entryid)}`, fast ? 3000 : 15000);
  const running = data ? isRunning(data.job.status) : false;
  if (data && fast !== (running || data.job.status === 0 || [10, 20, 30, 40].includes(data.job.status))) setFast(!fast);

  return (
    <div className="space-y-6">
      <nav className="flex items-center gap-1.5 text-sm text-ink-3">
        <Link href="/jobs" className="hover:text-ink">Jobs</Link>
        <Icon name="chevronRight" className="h-3.5 w-3.5" />
        <span className="truncate font-mono text-ink-2">{entryid}</span>
      </nav>
      {error && !data && <ErrorBanner message={error} onRetry={reload} />}
      {error && data && /not found/i.test(error) && (
        <Callout tone="amber" title="No longer in the queue">This job finished and was removed. What&apos;s below is the last state seen.</Callout>
      )}
      {!data ? <div className="space-y-4"><Skeleton className="h-16" /><Skeleton className="h-48" /><Skeleton className="h-64" /></div>
        : <Detail d={data} reload={reload} updatedAt={updatedAt} error={error} />}
    </div>
  );
}

type Tab = "overview" | "logs" | "webhook";

function Detail({ d, reload, updatedAt, error }: { d: JobDetail; reload: () => void; updatedAt: Date | null; error: string | null }) {
  const { job, settings } = d;
  const running = isRunning(job.status);
  const failed = isFailed(job.status);
  const toast = useToast();
  const [tab, setTab] = useState<Tab>(failed ? "overview" : running ? "logs" : "overview");
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    const warn = job.status === 2 ? " It already finished: its HLS output will be overwritten." : "";
    if (!confirm(`Send ${job.entryid} back to the queue? It will be routed and transcoded again.${warn}`)) return;
    setRetrying(true);
    try {
      await apiPost(`jobs/${encodeURIComponent(job.entryid)}/retry`);
      toast(`${job.entryid} queued again`);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "red");
    } finally {
      setRetrying(false);
    }
  };

  const took = job.started_at ? elapsed(job.started_at, running ? null : job.finished_at) : "—";
  const length = seconds(job.duration || job.source_seconds);

  return (
    <>
      {/* header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <div className="flex items-center gap-2">
            <h1 className="truncate font-mono text-[22px] font-semibold tracking-tight text-ink">{job.entryid}</h1>
            <CopyButton text={job.entryid} />
          </div>
          {job.name && <div className="text-sm text-ink-2">{job.name}</div>}
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={job.status} />
            <ErrorCodeBadge code={job.error} />
            {settings?.is_drm && <Badge tone="violet"><Icon name="lock" className="h-3 w-3" />DRM</Badge>}
            {settings?.is_aes && !settings?.is_drm && <Badge tone="violet"><Icon name="lock" className="h-3 w-3" />AES-128</Badge>}
            {String(job.is_packing) === "1" && <Badge><Icon name="layers" className="h-3 w-3" />Repackage</Badge>}
            {job.archived && <Badge>Archived</Badge>}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <UpdatedAt at={updatedAt} error={error && !/not found/i.test(error) ? error : null} />
          {d.can_retry && (
            <button onClick={retry} disabled={retrying} className={job.status === 2 ? "btn-secondary" : "btn-primary"}>
              <Icon name="refresh" className="h-4 w-4" />
              {retrying ? "Queuing…" : job.status === 2 ? "Transcode again" : "Retry job"}
            </button>
          )}
        </div>
      </div>

      {/* summary */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Mini label="Publisher" value={job.publisherID || "—"} mono />
        <Mini label="Video length" value={length} />
        <Mini label={running ? "Running for" : "Run time"} value={took} />
        <Mini label="Worker" value={job.worker || job.srv_id || "—"} mono />
      </div>

      {/* pipeline */}
      {(!job.archived || job.status === 2) && (
        <Card title="Pipeline" description={job.stage ? `Current step: ${job.stage}` : undefined}>
          <StageStepper job={job} sprite={settings?.sprite ?? false} />
          {running && (
            <div className="mt-5 max-w-lg">
              <div className="mb-1.5 flex justify-between text-xs text-ink-2">
                <span className="capitalize">{job.stage || "starting"}{job.worker && <span className="font-mono text-ink-3"> · {job.worker}</span>}</span>
                <span className="tabular-nums">{job.progress != null ? `${job.progress}%` : "starting…"}</span>
              </div>
              <ProgressBar value={job.stage === "transcoding" ? job.progress : job.progress ?? 100} striped tone={job.stage === "transcoding" ? "blue" : "violet"} />
            </div>
          )}
        </Card>
      )}

      {job.archived && (
        <Callout tone={job.status === 2 ? "green" : "blue"} icon={job.status === 2 ? "check" : "info"}
          title={job.status === 2 ? "Delivered and archived" : "Moved to query_failed"}>
          {job.status === 2
            ? <>Finished and delivered to the CMS, then moved from the queue to <code className="font-mono text-xs">query_status</code>.</>
            : <>No longer in the queue, so it can&apos;t be retried here. Submit it again from the CMS.</>}
        </Callout>
      )}

      <ErrorPanel job={job} />

      <div>
        <Tabs value={tab} onChange={setTab} tabs={[
          { value: "overview" as Tab, label: "Details" },
          { value: "logs" as Tab, label: "Logs", count: d.logs.length },
          ...(!job.archived ? [{ value: "webhook" as Tab, label: "Webhook" }] : []),
        ]} />
        <div className="mt-5 space-y-6">
          {tab === "overview" && <Overview d={d} took={took} length={length} />}
          {tab === "logs" && <Card padded><LogViewer entryid={job.entryid} logs={d.logs} live={running} /></Card>}
          {tab === "webhook" && <WebhookCard job={job} target={d.webhook_target} reload={reload} />}
        </div>
      </div>
    </>
  );
}

function Mini({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="card px-4 py-3">
      <div className="text-xs text-ink-3">{label}</div>
      <div className={`mt-1 truncate text-base font-semibold tabular-nums text-ink ${mono ? "font-mono text-sm" : ""}`} title={value}>{value}</div>
    </div>
  );
}

function Overview({ d, took, length }: { d: JobDetail; took: string; length: string }) {
  const { job, settings } = d;
  return (
    <>
      <Card title="Timeline">
        <KeyValue cols={4} items={[
          { label: "Created", value: job.created_at },
          { label: "Started", value: job.started_at },
          { label: "Finished", value: job.finished_at || (job.started_at ? "…" : null) },
          { label: "Took", value: took },
          { label: "Server", value: job.srv_id, mono: true },
          { label: "Video length", value: length },
          ...(job.sprite ? [{ label: "Sprite", value: `${job.sprite} frames, every ${job.sprite_duration}s` }] : []),
        ]} />
      </Card>
      {settings ? (
        <div className="grid gap-6 xl:grid-cols-5">
          <Card title="Source & output" className="xl:col-span-2">
            <KeyValue cols={1} items={[
              { label: "Source file", value: settings.video_url, mono: true, copy: settings.video_url },
              { label: "Codec", value: [settings.codec_name, settings.pix_fmt].filter(Boolean).join(" · "), mono: true },
              { label: "Resolution · FPS · aspect", value: `${settings.resolution || "?"} · ${settings.fps || "?"} · ${settings.ratio || "?"}`, mono: true },
              { label: "Output folder", value: settings.dest_path, mono: true, copy: settings.dest_path },
              ...(settings.subtitles && settings.subtitles !== "null" ? [{ label: "Subtitles", value: settings.subtitles, mono: true }] : []),
              ...(settings.audio_tracks && settings.audio_tracks !== "null" ? [{ label: "Audio tracks", value: settings.audio_tracks, mono: true }] : []),
              ...(settings.default_audio ? [{ label: "Default audio", value: settings.default_audio, mono: true }] : []),
              ...(settings.is_drm ? [{ label: "DRM key ID", value: settings.drm_kid ?? "—", mono: true }] : []),
            ]} />
          </Card>
          <Card title="Renditions" description={`${settings.renditions.length} ladder step${settings.renditions.length === 1 ? "" : "s"}`} className="xl:col-span-3" padded={false}>
            {settings.renditions.length ? (
              <table className="w-full text-left text-sm">
                <thead className="bg-sunken/50"><tr className="border-b border-line">
                  <th className="th pl-5">Size</th><th className="th text-right">Video</th><th className="th text-right">Audio</th><th className="th pr-5">Profile</th>
                </tr></thead>
                <tbody className="divide-y divide-line tabular-nums">
                  {[...settings.renditions].sort((a, b) => b.vbr - a.vbr).map((r) => (
                    <tr key={r.vbr}>
                      <td className="td pl-5 font-medium text-ink">{r.width}×{r.height}<span className="ml-2 text-xs font-normal text-ink-3">{r.height}p</span></td>
                      <td className="td text-right text-ink-2">{r.vbr.toLocaleString()} kbps</td>
                      <td className="td text-right text-ink-2">{r.abr} kbps</td>
                      <td className="td pr-5 font-mono text-xs text-ink-2">{r.vprofile} @ {r.vlevel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="p-5 text-sm text-rose-600 dark:text-rose-400">No renditions in the job profile: nothing would be encoded.</div>}
          </Card>
        </div>
      ) : (
        <Callout tone="amber" title="Job JSON not found">
          <code className="font-mono text-xs">json/{job.entryid}.json</code> isn&apos;t on the server, so source and rendition details aren&apos;t available.
        </Callout>
      )}
    </>
  );
}

function WebhookCard({ job, target, reload }: { job: JobDetail["job"]; target?: WebhookTarget; reload: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const state = job.webhook_status || "";
  const finished = [2, 5, 404].includes(job.status);

  const resend = async () => {
    setBusy(true);
    try {
      await apiPost(`jobs/${encodeURIComponent(job.entryid)}/webhook`);
      toast("Webhook queued for delivery");
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "red");
    } finally {
      setBusy(false);
    }
  };

  const text = {
    "": !finished ? "Sent when the job finishes"
      : job.webhook_error?.startsWith("Not queued: ") ? `Not sent: ${job.webhook_error.slice(12)} when the job finished`
      : "Not sent (when the job finished the webhook was off, not set for this event, or had no URL for this publisher)",
    pending: job.webhook_attempts
      ? `Retrying: ${job.webhook_attempts} attempt${job.webhook_attempts > 1 ? "s" : ""} failed${job.webhook_next_at ? `, next at ${job.webhook_next_at}` : ""}`
      : "Waiting to be sent",
    sent: `Delivered${job.webhook_attempts ? ` (attempt ${job.webhook_attempts})` : ""}`,
    failed: `Gave up after ${job.webhook_attempts} attempts`,
  }[state];
  const tone = state === "failed" ? "red" : state === "pending" ? "amber" : state === "sent" ? "green" : "gray";

  return (
    <Card title="Webhook delivery" action={finished ? (
      <button onClick={resend} disabled={busy} className="btn-secondary btn-sm"><Icon name="send" className="h-3.5 w-3.5" />{busy ? "Queuing…" : state === "sent" ? "Send again" : "Send now"}</button>
    ) : undefined}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <Badge tone={tone}>{state || "not sent"}</Badge>
          <span className="text-sm text-ink-2">{text}</span>
        </div>
        {target && (
          <KeyValue cols={2} items={[
            { label: "Route", value: target.route === "none" ? "Nowhere" : target.route === "publisher" ? `Publisher ${job.publisherID} URL` : "Default URL" },
            { label: "Signing", value: target.route === "none" ? "—" : target.signed ? "HMAC signed" : "Unsigned" },
            ...(target.route !== "none" ? [{ label: "URL", value: target.url, mono: true, copy: target.url }] : [{ label: "Why", value: <>{target.reason}. <Link href="/settings" className="link">Open settings</Link></> }]),
          ]} />
        )}
        {job.webhook_error && state !== "sent" && state !== "" && (
          <pre className="code-block max-h-48 whitespace-pre-wrap text-rose-200">{job.webhook_error}</pre>
        )}
      </div>
    </Card>
  );
}
