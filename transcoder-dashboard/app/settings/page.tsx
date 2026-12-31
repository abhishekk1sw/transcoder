"use client";

import { FormEvent, useEffect, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Badge, Card, CopyButton, ErrorBanner, PageHeader, Skeleton, useToast } from "@/components/ui";
import { api, apiPost, usePoll } from "@/lib/api";
import type { PublisherWebhook, ServerConfig, WebhookSettings, WebhookTest } from "@/lib/types";

/** A publisher row being edited. secret "" = keep the saved one. */
type Row = PublisherWebhook & { key: number; id_before: string; secret: string; removeSecret: boolean };
let nextKey = 1;
const toRows = (list: PublisherWebhook[] = []): Row[] =>
  list.map((p) => ({ ...p, key: nextKey++, id_before: p.publisher_id, secret: "", removeSecret: false }));
const rowSecret = (r: Row) => (r.removeSecret ? "" : r.secret ? r.secret : null);   // null = keep

type Section = "webhook" | "encoding" | "storage" | "security";
const SECTIONS: { key: Section; label: string; icon: string; hint: string }[] = [
  { key: "webhook", label: "Webhook", icon: "webhook", hint: "Where finished jobs are sent" },
  { key: "encoding", label: "Encoding", icon: "cpu", hint: "CPU / GPU and capacity" },
  { key: "storage", label: "Storage & upload", icon: "disk", hint: "Staging and S3 upload" },
  { key: "security", label: "Encryption", icon: "lock", hint: "AES-128 HLS keys" },
];

export default function SettingsPage() {
  const [section, setSection] = useState<Section>("webhook");
  useEffect(() => {
    const h = window.location.hash.slice(1) as Section;
    if (SECTIONS.some((s) => s.key === h)) setSection(h);
  }, []);
  const go = (s: Section) => { setSection(s); history.replaceState(null, "", `#${s}`); };

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Webhook delivery is edited here and applies at once. Encoding, storage and encryption come from the server's .env." />
      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav className="flex gap-1 overflow-x-auto lg:flex-col">
          {SECTIONS.map((s) => (
            <button key={s.key} onClick={() => go(s.key)}
              className={`flex shrink-0 items-start gap-3 rounded-lg px-3 py-2.5 text-left transition ${section === s.key ? "bg-surface shadow-card ring-1 ring-line" : "hover:bg-sunken"}`}>
              <Icon name={s.icon} className={`mt-0.5 h-4 w-4 ${section === s.key ? "text-brand" : "text-ink-3"}`} />
              <span>
                <span className={`block text-sm ${section === s.key ? "font-medium text-ink" : "text-ink-2"}`}>{s.label}</span>
                <span className="hidden text-xs text-ink-3 lg:block">{s.hint}</span>
              </span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 space-y-6">
          {section === "webhook" ? <WebhookSection /> : <ConfigSection section={section} />}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ webhook

function WebhookSection() {
  const [saved, setSaved] = useState<WebhookSettings | null>(null);
  const [known, setKnown] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = () =>
    api<{ webhook: WebhookSettings; known_publishers?: string[] }>("settings")
      .then((d) => { setSaved(d.webhook); setKnown(d.known_publishers ?? []); setLoadError(null); })
      .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  useEffect(() => { load(); }, []);
  if (loadError) return <ErrorBanner message={loadError} onRetry={load} />;
  if (!saved) return <Skeleton className="h-96" />;
  return <WebhookForm saved={saved} known={known} onSaved={setSaved} />;
}

function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-6">
      <span>
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description && <span className="mt-0.5 block text-xs text-ink-3">{description}</span>}
      </span>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
        <span className="h-5 w-9 rounded-full bg-line-strong transition peer-checked:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40" />
        <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

function TestResult({ test, error }: { test: WebhookTest | null; error: string | null }) {
  if (!test && !error) return null;
  const ok = !!test?.ok && !error;
  return (
    <div className={`rounded-lg border p-3 text-sm ${ok ? "border-emerald-500/30 bg-emerald-500/[0.06]" : "border-rose-500/30 bg-rose-500/[0.06]"}`}>
      {error ? <span className="text-rose-700 dark:text-rose-300">{error}</span> : test && (
        <>
          <div className={`flex items-center gap-2 font-medium ${ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>
            <Icon name={ok ? "check" : "failed"} className="h-4 w-4" />
            {test.ok ? "Delivered" : "Not delivered"} · {test.status ? `HTTP ${test.status}` : "no response"} · {test.ms} ms · {test.signed ? "signed" : "unsigned"}
          </div>
          {test.response && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-xs text-ink-2">{test.response}</pre>}
        </>
      )}
    </div>
  );
}

function WebhookForm({ saved, known, onSaved }: { saved: WebhookSettings; known: string[]; onSaved: (s: WebhookSettings) => void }) {
  const toast = useToast();
  const [form, setForm] = useState(saved);
  const [rows, setRows] = useState<Row[]>(() => toRows(saved.publishers));
  const [secret, setSecret] = useState("");          // empty = keep the saved one
  const [removeSecret, setRemoveSecret] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<WebhookTest | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const set = <K extends keyof WebhookSettings>(k: K, v: WebhookSettings[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggleEvent = (e: "done" | "failed") =>
    set("events", form.events.includes(e) ? form.events.filter((x) => x !== e) : [...form.events, e]);
  const secretValue = removeSecret ? "" : secret ? secret : null;   // null = keep

  const save = async (ev?: FormEvent) => {
    ev?.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      const res = await apiPost<{ webhook: WebhookSettings }>("settings", {
        webhook: {
          enabled: form.enabled, url: form.url.trim(), events: form.events, secret: secretValue,
          delete_after_delivery: form.delete_after_delivery, max_attempts: form.max_attempts, timeout: form.timeout,
          publishers: rows.map((r) => ({
            publisher_id: r.publisher_id.trim(), id_before: r.id_before, name: r.name.trim(), url: r.url.trim(),
            enabled: r.enabled, secret: rowSecret(r),
          })),
        },
      });
      onSaved(res.webhook);
      setForm(res.webhook);
      setRows(toRows(res.webhook.publishers));
      setSecret("");
      setRemoveSecret(false);
      toast("Webhook settings saved");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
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

  const rowsDirty =
    JSON.stringify(rows.map(({ publisher_id, name, url, enabled }) => ({ publisher_id, name, url, enabled }))) !==
      JSON.stringify((saved.publishers ?? []).map(({ publisher_id, name, url, enabled }) => ({ publisher_id, name, url, enabled }))) ||
    rows.some((r) => r.secret !== "" || r.removeSecret);
  const dirty = JSON.stringify({ ...form, publishers: [] }) !== JSON.stringify({ ...saved, publishers: [] }) || secret !== "" || removeSecret || rowsDirty;
  const discard = () => { setForm(saved); setRows(toRows(saved.publishers)); setSecret(""); setRemoveSecret(false); setSaveError(null); };

  return (
    <form onSubmit={save} className="space-y-6 pb-16">
      <Card title="Delivery" description="Each finished job is POSTed once as JSON; non-2xx replies are retried."
        action={saved.enabled ? <Badge tone="green">On</Badge> : <Badge>Off</Badge>}>
        <div className="space-y-5">
          <Toggle checked={form.enabled} onChange={(v) => set("enabled", v)} label="Send finished jobs to the webhook"
            description="Turn off to stop all deliveries. Jobs finished while off are not sent later." />
          <div className="border-t border-line pt-5">
            <div className="label">Send when a job</div>
            <div className="flex gap-2">
              {(["done", "failed"] as const).map((e) => (
                <button type="button" key={e} onClick={() => toggleEvent(e)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition ${form.events.includes(e) ? "border-brand/40 bg-brand-soft text-brand-ink" : "border-line text-ink-2 hover:bg-sunken"}`}>
                  <Icon name={form.events.includes(e) ? "check" : "plus"} className="h-3.5 w-3.5" />{e === "done" ? "Finishes" : "Fails"}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      <Card title="Default endpoint" description="Used for publishers without their own URL below. Leave empty to send only to listed publishers.">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label className="label" htmlFor="wh-url">URL</label>
            <input id="wh-url" value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://cms.example.com/hooks/transcoder" className="input font-mono" />
          </div>
          <div>
            <label className="label" htmlFor="wh-secret">Signing secret <span className="font-normal text-ink-3">· optional</span></label>
            <input id="wh-secret" type="password" value={secret} disabled={removeSecret} onChange={(e) => setSecret(e.target.value)}
              placeholder={saved.has_secret ? "•••••••• saved · type to replace" : "signs X-Transcoder-Signature"} autoComplete="new-password" className="input font-mono" />
            {saved.has_secret && (
              <label className="hint flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" className="accent-[rgb(var(--brand))]" checked={removeSecret} onChange={(e) => setRemoveSecret(e.target.checked)} /> Remove the saved secret
              </label>
            )}
          </div>
          <div className="flex items-end">
            <button type="button" onClick={sendTest} disabled={testing || !form.url.trim()} className="btn-secondary">
              <Icon name="send" className="h-4 w-4" />{testing ? "Sending…" : "Send test event"}
            </button>
          </div>
          <div className="md:col-span-2"><TestResult test={test} error={testError} /></div>
        </div>
      </Card>

      <PublisherRows rows={rows} setRows={setRows} known={known} />

      <Card title="Retries & cleanup">
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 md:max-w-md">
            <div>
              <label className="label" htmlFor="wh-att">Attempts before giving up</label>
              <input id="wh-att" type="number" min={1} max={50} value={form.max_attempts} onChange={(e) => set("max_attempts", Number(e.target.value))} className="input" />
            </div>
            <div>
              <label className="label" htmlFor="wh-to">Timeout (seconds)</label>
              <input id="wh-to" type="number" min={2} max={60} value={form.timeout} onChange={(e) => set("timeout", Number(e.target.value))} className="input" />
            </div>
          </div>
          <p className="hint -mt-2">Retried after 1, 5, 15, 30, then every 60 minutes.</p>
          <div className="border-t border-line pt-5">
            <Toggle checked={form.delete_after_delivery} onChange={(v) => set("delete_after_delivery", v)} label="Remove finished jobs after delivery"
              description={<>After a 2xx reply the job is copied to <code className="font-mono">query_status</code> and removed from <code className="font-mono">query_mgr</code>. Failed jobs move to <code className="font-mono">query_failed</code> when MOVE_FAILED is on.</>} />
          </div>
        </div>
      </Card>

      {/* sticky save bar */}
      <div className={`fixed inset-x-0 bottom-0 z-20 transition lg:pl-60 ${dirty || saveError ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-full opacity-0"}`}>
        <div className="mx-auto max-w-[1400px] px-4 pb-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-pop">
            <Icon name="info" className="h-4 w-4 text-brand" />
            <span className="text-sm text-ink">{saveError ? <span className="text-rose-600 dark:text-rose-400">{saveError}</span> : "You have unsaved changes"}</span>
            <div className="ml-auto flex gap-2">
              <button type="button" onClick={discard} className="btn-ghost">Discard</button>
              <button disabled={saving || !dirty} className="btn-primary">{saving ? "Saving…" : "Save changes"}</button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}

function PublisherRows({ rows, setRows, known }: { rows: Row[]; setRows: (f: (r: Row[]) => Row[]) => void; known: string[] }) {
  const [tests, setTests] = useState<Record<number, { busy?: boolean; result?: WebhookTest; error?: string }>>({});
  const update = (key: number, change: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const add = () =>
    setRows((rs) => [...rs, { key: nextKey++, publisher_id: "", id_before: "", name: "", url: "", enabled: true, has_secret: false, secret: "", removeSecret: false }]);
  const remove = (key: number) => setRows((rs) => rs.filter((r) => r.key !== key));
  const listed = new Set(rows.map((r) => r.publisher_id.trim()));
  const unlisted = known.filter((k) => !listed.has(k));
  const ids = rows.map((r) => r.publisher_id.trim()).filter(Boolean);
  const dupes = new Set(ids.filter((id, i) => ids.indexOf(id) !== i));

  const test = async (r: Row) => {
    setTests((t) => ({ ...t, [r.key]: { busy: true } }));
    try {
      const result = await apiPost<WebhookTest>("webhook/test", {
        publisher_id: r.publisher_id.trim(), id_before: r.id_before, url: r.url.trim(), secret: rowSecret(r),
      });
      setTests((t) => ({ ...t, [r.key]: { result } }));
    } catch (e) {
      setTests((t) => ({ ...t, [r.key]: { error: e instanceof Error ? e.message : String(e) } }));
    }
  };

  return (
    <Card title="Publisher endpoints" padded={false}
      description="A job goes to the URL of its publisherID. A switched-off row sends that publisher nothing, even with a default URL."
      action={<button type="button" onClick={add} className="btn-secondary btn-sm shrink-0"><Icon name="plus" className="h-3.5 w-3.5" />Add publisher</button>}>
      <datalist id="known-publishers">{unlisted.map((k) => <option key={k} value={k} />)}</datalist>
      {rows.length === 0 ? (
        <div className="px-5 py-6 text-sm text-ink-3">
          No publisher URLs: every job uses the default URL.
          {unlisted.length > 0 && <> Publisher IDs in the queue now: <span className="font-mono text-xs text-ink-2">{unlisted.slice(0, 8).join(", ")}</span>{unlisted.length > 8 ? " …" : ""}</>}
        </div>
      ) : (
        <div className="divide-y divide-line">
          {rows.map((r) => {
            const t = tests[r.key];
            const dupe = dupes.has(r.publisher_id.trim());
            return (
              <div key={r.key} className={`space-y-3 px-5 py-4 ${r.enabled ? "" : "bg-sunken/50"}`}>
                <div className="grid gap-3 md:grid-cols-[minmax(0,10rem)_minmax(0,9rem)_minmax(0,1fr)_minmax(0,11rem)]">
                  <div>
                    <label className="label">Publisher ID</label>
                    <input value={r.publisher_id} list="known-publishers" onChange={(e) => update(r.key, { publisher_id: e.target.value })}
                      placeholder="pub_reeldrama" className={`input font-mono ${dupe ? "border-rose-500" : ""}`} />
                  </div>
                  <div>
                    <label className="label">Label</label>
                    <input value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} placeholder="optional" className="input" />
                  </div>
                  <div>
                    <label className="label">URL</label>
                    <input value={r.url} onChange={(e) => update(r.key, { url: e.target.value })} placeholder="https://cms.example.com/hooks/transcoder" className="input font-mono" />
                  </div>
                  <div>
                    <label className="label">Signing secret</label>
                    <input type="password" value={r.secret} disabled={r.removeSecret} autoComplete="new-password" onChange={(e) => update(r.key, { secret: e.target.value })}
                      placeholder={r.has_secret ? "•••• saved" : "optional"} className="input font-mono" />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-2">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input type="checkbox" className="accent-[rgb(var(--brand))]" checked={r.enabled} onChange={(e) => update(r.key, { enabled: e.target.checked })} /> Enabled
                  </label>
                  {r.has_secret && (
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="checkbox" className="accent-[rgb(var(--brand))]" checked={r.removeSecret} onChange={(e) => update(r.key, { removeSecret: e.target.checked })} /> Remove saved secret
                    </label>
                  )}
                  <button type="button" onClick={() => test(r)} disabled={t?.busy || !r.url.trim()} className="btn-ghost btn-sm"><Icon name="send" className="h-3.5 w-3.5" />{t?.busy ? "Sending…" : "Send test"}</button>
                  <button type="button" onClick={() => remove(r.key)} className="btn-ghost btn-sm text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"><Icon name="trash" className="h-3.5 w-3.5" />Remove</button>
                  {dupe && <span className="text-rose-600 dark:text-rose-400">This publisher ID is listed twice</span>}
                  {t?.error && <span className="text-rose-600 dark:text-rose-400">{t.error}</span>}
                  {t?.result && (
                    <span className={t.result.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                      {t.result.ok ? "Delivered" : "Not delivered"} · {t.result.status ? `HTTP ${t.result.status}` : "no response"} · {t.result.ms} ms · {t.result.signed ? "signed" : "unsigned"}
                      {!t.result.ok && t.result.response ? ` · ${t.result.response.slice(0, 120)}` : ""}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------ read-only .env

function ConfigSection({ section }: { section: Exclude<Section, "webhook"> }) {
  const { data, error, reload } = usePoll<ServerConfig>("config", 0);
  if (error) return <ErrorBanner message={error.includes("not found") ? "This transcoder API is older than the dashboard: update transcoder/api.py to see these settings." : error} onRetry={reload} />;
  if (!data) return <Skeleton className="h-80" />;
  const yes = (v: boolean) => (v ? <Badge tone="green">On</Badge> : <Badge>Off</Badge>);
  const e = data.encoding, c = data.capacity, s = data.storage, a = data.encryption;

  const groups: Record<typeof section, { title: string; description: string; rows: [string, string, ReactNode, string?][] }[]> = {
    encoding: [
      { title: "CPU encoding", description: "libx264 settings used when a job runs on the CPU", rows: [
        ["Mode", "CPU_MODE", <><b className="font-medium">{e.cpu_mode}</b>{e.cpu_mode_setting !== e.cpu_mode && <span className="text-ink-3"> (setting: {e.cpu_mode_setting})</span>}</>],
        ["Preset", "CPU_PRESET", e.cpu_preset],
        ["Two-pass", "CPU_TWO_PASS", yes(e.cpu_two_pass)],
        ["CRF", "CPU_CRF", e.cpu_crf > 0 ? String(e.cpu_crf) : "off (bitrate ladder)"],
        ["Peak ratio", "CPU_PEAK_RATIO", `${e.cpu_peak_ratio}× target bitrate`],
        ["Threads", "CPU_THREADS", e.cpu_threads ? String(e.cpu_threads) : "all cores"],
        ["Chunk length", "CPU_CHUNK_SECONDS", `${e.cpu_chunk_seconds} s`, "chunked mode"],
        ["Force CPU", "FORCE_CPU", yes(e.force_cpu), "skip GPUs entirely"],
      ] },
      { title: "Capacity", description: "How many jobs each worker runs at once", rows: [
        ["Max transcodes", "MAX_TRANSCODE_FILES", c.max_transcode_files ? String(c.max_transcode_files) : "no limit", "GPU + CPU together"],
        ["CPU jobs", "CPU_JOBS", String(c.cpu_jobs)],
        ["GPUs", "GPUS", c.gpus.length ? c.gpus.join(", ") : "none"],
        ["Jobs per GPU", "GPU_JOBS_PER_GPU", String(c.gpu_jobs_per_gpu)],
        ["GPU usage limit", "GPU_USAGE_LIMIT", `${c.gpu_usage_limit}%`],
        ["Repack jobs", "REPACK_JOBS", String(c.repack_jobs)],
        ["Upload jobs", "UPLOAD_JOBS", String(c.upload_jobs)],
      ] },
      { title: "Tools", description: "Binaries the pipeline runs", rows: [
        ["ffmpeg", "FFMPEG", <code key="f" className="font-mono text-xs">{data.tools.ffmpeg}</code>],
        ["Packager (clear)", "PACKAGER", <code key="p" className="font-mono text-xs">{data.tools.packager}</code>],
        ["Packager (DRM)", "PACKAGER_DRM", <code key="d" className="font-mono text-xs">{data.tools.packager_drm}</code>],
      ] },
    ],
    storage: [
      { title: "Output staging", description: "Encode on local disk, then copy to the destination (needed for S3 mounts)", rows: [
        ["Stage output", "STAGE_OUTPUT", s.stage_output, "auto stages only on mountpoint-s3"],
        ["Local work folder", "LOCAL_WORK_DIR", <code key="w" className="font-mono text-xs">{s.local_work_dir}</code>],
        ["Upload queue", "DEFER_UPLOAD", yes(s.defer_upload), "frees the CPU slot while copying"],
      ] },
      { title: "Queue cleanup & logs", description: "Where finished jobs and logs go", rows: [
        ["Move failed jobs", "MOVE_FAILED", yes(s.move_failed), "to query_failed"],
        ["ffmpeg logs", "FFMPEG_LOG_DIR", <code key="fl" className="font-mono text-xs">{s.ffmpeg_log_dir}</code>],
        ["Packager logs", "PACKAGING_LOG_DIR", <code key="pl" className="font-mono text-xs">{s.packaging_log_dir}</code>],
      ] },
    ],
    security: [
      { title: "AES-128 HLS", description: "Jobs with is_aes=1 get a random key per video", rows: [
        ["Key URI", "AES_KEY_URI", a.aes_key_uri ? <span key="u" className="inline-flex items-center gap-1"><code className="font-mono text-xs">{a.aes_key_uri}</code><CopyButton text={a.aes_key_uri} /></span> : <span className="text-ink-3">not set</span>],
        ["Key folder", "AES_KEY_DIR", <code key="k" className="font-mono text-xs">{a.aes_key_dir}</code>, "keep on local disk, never in the public bucket"],
        ["Key next to playlist", "AES_KEY_IN_HLS", yes(a.aes_key_in_hls), "anyone with the URL can fetch it"],
        ["Key file name", "AES_KEY_FILE_NAME", <code key="n" className="font-mono text-xs">{a.aes_key_file_name}</code>],
      ] },
    ],
  };

  return (
    <>
      <div className="flex items-start gap-3 rounded-xl border border-line bg-sunken/50 px-4 py-3 text-sm text-ink-2">
        <Icon name="info" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
        <span>Read-only. Change these in the transcoder&apos;s <code className="font-mono text-xs">.env</code>, then restart with <code className="font-mono text-xs">./start_transcoder_tmux.sh</code>.</span>
      </div>
      {groups[section].map((g) => (
        <Card key={g.title} title={g.title} description={g.description} padded={false}>
          <dl className="divide-y divide-line">
            {g.rows.map(([label, env, value, note]) => (
              <div key={env} className="grid gap-1 px-5 py-3 sm:grid-cols-[14rem_minmax(0,1fr)] sm:items-center">
                <dt>
                  <div className="text-sm text-ink">{label}</div>
                  <div className="font-mono text-2xs text-ink-3">{env}</div>
                </dt>
                <dd className="min-w-0 break-all text-sm text-ink">{value}{note && <span className="ml-2 text-xs text-ink-3">· {note}</span>}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ))}
    </>
  );
}
