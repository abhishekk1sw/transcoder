"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { Badge, Card, Empty, ErrorBanner, Skeleton, StatusBadge } from "@/components/ui";
import { api, apiPost, usePoll } from "@/lib/api";
import type { JobList, WebhookSettings, WebhookTest } from "@/lib/types";

const SAMPLE = `POST <your URL>
Content-Type: application/json
X-Transcoder-Event: job.done            (job.failed, job.test)
X-Transcoder-Delivery: rd_q_3nae2k0c-1  (entry id - attempt)
X-Transcoder-Signature: sha256=<HMAC-SHA256 of the raw body with your secret>

{
  "event": "job.done",
  "sent_at": "2026-12-18T10:14:37+00:00",
  "entryid": "rd_q_3nae2k0c",
  "status": 2,
  "error": "SNF",
  "error_detail": null,
  "publisherID": "pub_reeldrama",
  "srv_id": "srv1",
  "name": "Episode 1",
  "duration": 1520.4,
  "worker": "cpu",
  "stage": "done",
  "created_at": "2026-12-18 15:44:13",
  "started_at": "15:44:16",
  "finished_at": "15:59:25",
  "is_packing": 0,
  "sprite_frame": 100,
  "sprite_duration": 15,
  "drm": false,
  "output": {
    "hls": "/dest/hls/rd_q_3nae2k0c/a.m3u8",
    "renditions": [{ "vbr": 4200, "width": 1920, "height": 1080,
                     "mp4": "/dest/mp4/rd_q_3nae2k0c_4200.mp4" }],
    "thumbnail": "/thumbs/rd_q_3nae2k0c.jpg",
    "sprite": { "path": "/sprites/rd_q_3nae2k0c.webp", "frames": 100, "interval": 15 }
  }
}`;

export default function SettingsPage() {
  const [saved, setSaved] = useState<WebhookSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = () =>
    api<{ webhook: WebhookSettings }>("settings")
      .then((d) => { setSaved(d.webhook); setLoadError(null); })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-sm text-slate-500">Webhook for finished jobs. Saved on the transcoder server; no restart needed.</p>
      </div>
      {loadError && <ErrorBanner message={loadError} onRetry={load} />}
      {!saved ? (!loadError && <Skeleton className="h-96" />) : <WebhookForm saved={saved} onSaved={setSaved} />}
      <Deliveries />
      <Card title="What your endpoint receives">
        <p className="mb-3 text-sm text-slate-600">
          One POST per finished job. Reply with any 2xx status to confirm. Other replies, or no reply within the timeout,
          are retried after 1, 5, 15, 30 and then every 60 minutes until the attempt limit. A job can arrive more than
          once (for example after a resend), so make your endpoint ignore an <code className="font-mono text-xs">entryid</code> +{" "}
          <code className="font-mono text-xs">event</code> it has already processed. Check the signature with your secret
          before trusting the body.
        </p>
        <pre className="max-h-96 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11.5px] leading-relaxed text-slate-200">{SAMPLE}</pre>
      </Card>
    </div>
  );
}

function WebhookForm({ saved, onSaved }: { saved: WebhookSettings; onSaved: (s: WebhookSettings) => void }) {
  const [form, setForm] = useState(saved);
  const [secret, setSecret] = useState("");          // empty = keep the saved one
  const [removeSecret, setRemoveSecret] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<WebhookTest | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const set = <K extends keyof WebhookSettings>(k: K, v: WebhookSettings[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggleEvent = (e: "done" | "failed") =>
    set("events", form.events.includes(e) ? form.events.filter((x) => x !== e) : [...form.events, e]);
  const secretValue = removeSecret ? "" : secret ? secret : null;   // null = keep

  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await apiPost<{ webhook: WebhookSettings }>("settings", {
        webhook: {
          enabled: form.enabled, url: form.url.trim(), events: form.events, secret: secretValue,
          delete_after_delivery: form.delete_after_delivery, max_attempts: form.max_attempts, timeout: form.timeout,
        },
      });
      onSaved(res.webhook);
      setForm(res.webhook);
      setSecret("");
      setRemoveSecret(false);
      setMessage({ ok: true, text: "Saved." });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    setTest(null);
    setTestError(null);
    try {
      setTest(await apiPost<WebhookTest>("webhook/test", { url: form.url.trim(), secret: secretValue }));
    } catch (e) {
      setTestError(e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  };

  const dirty = JSON.stringify(form) !== JSON.stringify(saved) || secret !== "" || removeSecret;

  return (
    <Card title="Webhook" action={saved.enabled ? <Badge tone="green">On</Badge> : <Badge>Off</Badge>}>
      <form onSubmit={save} className="space-y-5">
        <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} />
          Send finished jobs to this URL
        </label>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm text-slate-700 md:col-span-2">
            Webhook URL
            <input value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://cms.example.com/hooks/transcoder"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm outline-none focus:border-slate-400" />
          </label>
          <label className="block text-sm text-slate-700">
            Signing secret <span className="text-slate-400">(optional)</span>
            <input type="password" value={secret} disabled={removeSecret} onChange={(e) => setSecret(e.target.value)}
              placeholder={saved.has_secret ? "•••••••• saved · type to replace" : "used for X-Transcoder-Signature"}
              autoComplete="new-password"
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm outline-none focus:border-slate-400 disabled:bg-slate-50" />
            {saved.has_secret && (
              <span className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                <input type="checkbox" checked={removeSecret} onChange={(e) => setRemoveSecret(e.target.checked)} /> Remove the saved secret
              </span>
            )}
          </label>
          <div className="text-sm text-slate-700">
            Send when a job
            <div className="mt-2 flex gap-4">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.events.includes("done")} onChange={() => toggleEvent("done")} /> finishes</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.events.includes("failed")} onChange={() => toggleEvent("failed")} /> fails</label>
            </div>
          </div>
        </div>

        <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          <input type="checkbox" className="mt-0.5" checked={form.delete_after_delivery} onChange={(e) => set("delete_after_delivery", e.target.checked)} />
          <span>
            <span className="font-medium text-slate-800">Delete finished jobs after delivery</span>
            <span className="block text-xs text-slate-500">
              After a 2xx reply, the job is copied to <code className="font-mono">query_status</code> and removed from{" "}
              <code className="font-mono">query_mgr</code>, so it leaves this dashboard. Failed jobs are never deleted.
            </span>
          </span>
        </label>

        <div className="grid gap-4 sm:grid-cols-2 md:w-1/2">
          <label className="block text-sm text-slate-700">
            Attempts before giving up
            <input type="number" min={1} max={50} value={form.max_attempts} onChange={(e) => set("max_attempts", Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400" />
          </label>
          <label className="block text-sm text-slate-700">
            Timeout (seconds)
            <input type="number" min={2} max={60} value={form.timeout} onChange={(e) => set("timeout", Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400" />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
          <button disabled={saving || !dirty} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-40">
            {saving ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={sendTest} disabled={testing || !form.url.trim()}
            className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40">
            {testing ? "Sending…" : "Send test"}
          </button>
          {message && <span className={`text-sm ${message.ok ? "text-emerald-700" : "text-rose-700"}`}>{message.text}</span>}
        </div>

        {(test || testError) && (
          <div className={`rounded-lg border p-3 text-sm ${test?.ok ? "border-emerald-200 bg-emerald-50" : "border-rose-200 bg-rose-50"}`}>
            {testError ? (
              <span className="text-rose-800">{testError}</span>
            ) : test && (
              <>
                <div className={`font-medium ${test.ok ? "text-emerald-800" : "text-rose-800"}`}>
                  {test.ok ? "Delivered" : "Not delivered"} · {test.status ? `HTTP ${test.status}` : "no response"} · {test.ms} ms
                  {test.signed ? " · signed" : " · unsigned"}
                </div>
                {test.response && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-xs text-slate-700">{test.response}</pre>}
              </>
            )}
          </div>
        )}
      </form>
    </Card>
  );
}

function Deliveries() {
  const failed = usePoll<JobList>("jobs?webhook=failed&limit=50", 10000);
  const pending = usePoll<JobList>("jobs?webhook=pending&limit=50", 10000);
  const [busy, setBusy] = useState<string | null>(null);
  const rows = [...(failed.data?.jobs ?? []), ...(pending.data?.jobs ?? [])];

  const resend = async (id: string) => {
    setBusy(id);
    try {
      await apiPost(`jobs/${encodeURIComponent(id)}/webhook`);
      failed.reload();
      pending.reload();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title={`Deliveries waiting or failed (${rows.length})`}>
      {!failed.data && !pending.data ? <Skeleton className="h-24" /> : rows.length === 0 ? (
        <Empty>Every finished job has been delivered.</Empty>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 font-medium">Entry</th><th className="py-2 font-medium">Job</th>
              <th className="py-2 font-medium">Delivery</th><th className="py-2 font-medium">Attempts</th><th className="py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((j) => (
              <tr key={j.entryid}>
                <td className="py-2"><Link href={`/jobs/${encodeURIComponent(j.entryid)}`} className="font-mono text-[13px] hover:text-sky-700">{j.entryid}</Link></td>
                <td className="py-2"><StatusBadge status={j.status} /></td>
                <td className="py-2">{j.webhook_status === "failed" ? <Badge tone="red">gave up</Badge> : j.webhook_attempts ? <Badge tone="amber">retrying</Badge> : <Badge>waiting</Badge>}</td>
                <td className="py-2 tabular-nums text-slate-600">{j.webhook_attempts ?? 0}</td>
                <td className="py-2 text-right">
                  <button onClick={() => resend(j.entryid)} disabled={busy === j.entryid}
                    className="rounded-md px-2.5 py-1 text-xs font-medium ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40">
                    {busy === j.entryid ? "Queuing…" : "Resend now"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
