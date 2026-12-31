"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { ALL_COLUMNS, JobsTable, type Column } from "@/components/JobsTable";
import { useLive } from "@/components/shell/AppShell";
import { Empty, ErrorBanner, PageHeader, Popover, Segmented, Skeleton, Tabs, UpdatedAt, useToast } from "@/components/ui";
import { apiPost, usePoll } from "@/lib/api";
import { ERROR_CODES, GROUPS } from "@/lib/status";
import type { JobList } from "@/lib/types";

const DEFAULT_COLS: Column[] = ["name", "features", "publisher", "step", "worker", "created", "time", "length"];

export default function JobsPage() {
  return <Suspense fallback={<Skeleton className="h-96" />}><Jobs /></Suspense>;
}

function useColumns(): [Column[], (c: Column[]) => void] {
  const [cols, setCols] = useState<Column[]>(DEFAULT_COLS);
  useEffect(() => {
    try { const v = JSON.parse(localStorage.getItem("job-columns") || "null"); if (Array.isArray(v)) {
          const ver = localStorage.getItem("job-columns-v");
          let c = v as Column[];
          if (!ver && !c.includes("name")) c = ["name", ...c];
          if (ver !== "3" && !c.includes("features")) c = [...c.slice(0, c.indexOf("name") + 1), "features", ...c.slice(c.indexOf("name") + 1)];
          setCols(c);
        }
        localStorage.setItem("job-columns-v", "3"); } catch { /* ignore */ }
  }, []);
  const save = (c: Column[]) => { setCols(c); try { localStorage.setItem("job-columns", JSON.stringify(c)); } catch { /* ignore */ } };
  return [cols, save];
}

function Jobs() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const { stats } = useLive();
  const group = params.get("group") ?? "";
  const q = params.get("q") ?? "";
  const publisher = params.get("publisherID") ?? "";
  const error = params.get("error") ?? "";
  const size = [25, 50, 100].includes(+(params.get("size") ?? "")) ? +(params.get("size") as string) : 50;
  const page = Math.max(0, parseInt(params.get("page") ?? "0", 10) || 0);
  // done / failed include jobs already moved to query_status; source=queue / archive narrows it
  const sourceParam = params.get("source") ?? "";
  const source = (group === "failed" || group === "done") && (sourceParam === "queue" || sourceParam === "archive") ? sourceParam : "";

  const [search, setSearch] = useState(q);
  const [pub, setPub] = useState(publisher);
  const [cols, setCols] = useColumns();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSearch(q); setPub(publisher); }, [q, publisher]);
  useEffect(() => { setSelected(new Set()); }, [group, q, publisher, error, page, source]);

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    if (!("page" in changes)) next.delete("page");
    router.replace(`${pathname}?${next.toString()}`);
  };

  const query = new URLSearchParams({ limit: String(size), offset: String(page * size) });
  if (group) query.set("group", group);
  if (q) query.set("q", q);
  if (publisher) query.set("publisherID", publisher);
  if (error) query.set("error", error);
  if (source) query.set("source", source);
  const { data, error: loadError, updatedAt, reload } = usePoll<JobList>(`jobs?${query}`, group === "running" ? 3000 : 8000);
  const pages = data ? Math.max(1, Math.ceil(data.total / size)) : 1;
  const archived = source === "archive";
  const finished = group === "failed" || group === "done";

  const filtered = !!(q || publisher || error);
  const counts: Record<string, number | null> = stats
    ? { "": null, running: stats.groups.running, queued: stats.groups.queued,
        failed: stats.totals.failed ?? stats.groups.failed, done: stats.totals.completed ?? stats.groups.done }
    : {};
  // the open tab's own list is the most exact count: use it when no filter narrows the list
  if (data && group && !q && !publisher && !error && !source) counts[group] = data.total;
  const publishers = useMemo(() => Array.from(new Set((data?.jobs ?? []).map((j) => j.publisherID).filter(Boolean))) as string[], [data]);

  const onSelect = (ids: string[], on: boolean) => setSelected((s) => {
    const n = new Set(s);
    ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
    return n;
  });

  const bulk = async (action: "retry" | "webhook") => {
    const ids = Array.from(selected);
    setBusy(true);
    let ok = 0;
    const fails: string[] = [];
    for (const id of ids) {
      try { await apiPost(`jobs/${encodeURIComponent(id)}/${action}`); ok++; } catch (e) { fails.push(`${id}: ${e instanceof Error ? e.message : e}`); }
    }
    setBusy(false);
    setSelected(new Set());
    reload();
    if (ok) toast(`${action === "retry" ? "Re-queued" : "Webhook queued for"} ${ok} job${ok > 1 ? "s" : ""}`);
    if (fails.length) toast(fails.slice(0, 2).join(" · ") + (fails.length > 2 ? ` (+${fails.length - 2} more)` : ""), "red");
  };

  const title = GROUPS.find((g) => g.key === group)?.label ?? "Jobs";
  return (
    <div className="space-y-5">
      <PageHeader title={group ? `${title} jobs` : "Jobs"}
        description={data ? `${data.total.toLocaleString()} ${filtered ? "matching" : "total"}${archived ? " · moved out of the queue" : source === "queue" ? " · still in the queue" : ""}` : "Loading…"}
        actions={<UpdatedAt at={updatedAt} error={loadError} />} />

      <Tabs value={group} onChange={(g) => set({ group: g, source: "" })}
        tabs={GROUPS.map((g) => ({ value: g.key as string, label: g.label, count: counts[g.key] ?? null }))} />

      <div className="flex flex-wrap items-center gap-2">
        <form className="flex flex-1 flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); set({ q: search.trim(), publisherID: pub.trim() }); }}>
          <div className="relative min-w-[15rem] flex-1">
            <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search entry ID or title" className="input pl-9" />
          </div>
          <input value={pub} onChange={(e) => setPub(e.target.value)} placeholder="Publisher ID" list="publishers" className="input w-36 font-mono" />
          <datalist id="publishers">{publishers.map((p) => <option key={p} value={p} />)}</datalist>
          <select value={error} onChange={(e) => set({ error: e.target.value })} className="input w-auto pr-8">
            <option value="">Any result</option>
            {Object.entries(ERROR_CODES).map(([code, info]) => <option key={code} value={code}>{code} · {info.title}</option>)}
          </select>
          <button className="btn-primary">Apply</button>
          {filtered && <button type="button" onClick={() => set({ q: "", publisherID: "", error: "" })} className="btn-ghost"><Icon name="x" className="h-4 w-4" />Clear</button>}
        </form>
        <Popover width="w-52" trigger={() => <button className="btn-secondary"><Icon name="columns" className="h-4 w-4" />Columns</button>}>
          <div className="px-2 pb-1.5 pt-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">Show columns</div>
          {ALL_COLUMNS.map((c) => (
            <label key={c.key} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm text-ink-2 hover:bg-sunken">
              <input type="checkbox" checked={cols.includes(c.key)} className="h-4 w-4 accent-[rgb(var(--brand))]"
                onChange={(e) => setCols(e.target.checked ? [...cols, c.key] : cols.filter((x) => x !== c.key))} />
              {c.label}
            </label>
          ))}
        </Popover>
      </div>

      {finished && (
        <div className="flex flex-wrap items-center gap-3">
          <Segmented size="sm" value={source || "all"} onChange={(v) => set({ source: v === "all" ? "" : v })}
            options={[
              { value: "all", label: "All" },
              { value: "queue", label: "Still in queue", count: stats ? (group === "failed" ? stats.groups.failed : stats.groups.done) : null },
              { value: "archive", label: group === "failed" ? "Moved to query_failed" : "Delivered & removed" },
            ]} />
          <span className="text-xs text-ink-3">
            {source === "queue"
              ? group === "failed" ? "Failed jobs waiting for their webhook, or whose delivery gave up. Retry re-queues them." : "Done jobs still in query_mgr (webhook pending, or delete after delivery is off)."
              : source === "archive" ? "Read from query_status: these left query_mgr after delivery and can't be retried here."
              : "Jobs still in query_mgr plus the ones already moved to query_status."}
          </span>
        </div>
      )}

      {loadError && !data && <ErrorBanner message={loadError} onRetry={reload} />}

      <div className="card overflow-hidden">
        {selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand/[0.06] px-5 py-2.5 text-sm">
            <span className="font-medium text-ink">{selected.size} selected</span>
            <span className="mx-1 h-4 w-px bg-line" />
            {!archived && <button disabled={busy} onClick={() => bulk("retry")} className="btn-secondary btn-sm"><Icon name="refresh" className="h-3.5 w-3.5" />Retry</button>}
            {!archived && <button disabled={busy} onClick={() => bulk("webhook")} className="btn-secondary btn-sm"><Icon name="send" className="h-3.5 w-3.5" />Resend webhook</button>}
            <button onClick={() => { navigator.clipboard?.writeText(Array.from(selected).join("\n")); toast(`Copied ${selected.size} entry IDs`, "blue"); }}
              className="btn-secondary btn-sm"><Icon name="copy" className="h-3.5 w-3.5" />Copy IDs</button>
            <button onClick={() => setSelected(new Set())} className="btn-ghost btn-sm ml-auto">Clear selection</button>
          </div>
        )}
        {!data ? <div className="p-5"><Skeleton className="h-64" /></div>
          : data.jobs.length ? <JobsTable jobs={data.jobs} columns={cols} selected={selected} onSelect={onSelect} />
          : <Empty icon={filtered ? "search" : "jobs"} title={filtered ? "No jobs match these filters" : "No jobs here"}>
              {filtered ? "Try a different search or clear the filters." : "Jobs show up here as the CMS queues them."}
            </Empty>}
        {data && data.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm">
            <div className="flex items-center gap-3 text-ink-3">
              <span className="tabular-nums">{(page * size + 1).toLocaleString()}–{Math.min(data.total, (page + 1) * size).toLocaleString()} of {data.total.toLocaleString()}</span>
              <select value={size} onChange={(e) => set({ size: e.target.value })} className="input h-8 w-auto py-0 pr-8 text-xs">
                {[25, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}
              </select>
            </div>
            <div className="flex items-center gap-1">
              <button disabled={page === 0} onClick={() => set({ page: String(page - 1) })} className="btn-secondary btn-sm"><Icon name="chevronLeft" className="h-4 w-4" />Previous</button>
              <span className="px-2 text-xs tabular-nums text-ink-3">Page {page + 1} of {pages}</span>
              <button disabled={page + 1 >= pages} onClick={() => set({ page: String(page + 1) })} className="btn-secondary btn-sm">Next<Icon name="chevronRight" className="h-4 w-4" /></button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
