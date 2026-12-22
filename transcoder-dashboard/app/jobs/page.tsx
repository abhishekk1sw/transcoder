"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { JobsTable } from "@/components/JobsTable";
import { Card, Empty, ErrorBanner, Skeleton, UpdatedAt } from "@/components/ui";
import { usePoll } from "@/lib/api";
import { ERROR_CODES, GROUPS } from "@/lib/status";
import type { JobList } from "@/lib/types";

const PAGE = 50;

export default function JobsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Jobs />
    </Suspense>
  );
}

function Jobs() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const group = params.get("group") ?? "";
  const q = params.get("q") ?? "";
  const publisher = params.get("publisherID") ?? "";
  const error = params.get("error") ?? "";
  const page = Math.max(0, parseInt(params.get("page") ?? "0", 10) || 0);
  // failed jobs move to query_failed once the CMS has them: "moved" lists those (from query_status)
  const source = group === "failed" && params.get("source") !== "queue" ? "archive" : "";

  const [search, setSearch] = useState(q);
  const [pub, setPub] = useState(publisher);
  useEffect(() => { setSearch(q); setPub(publisher); }, [q, publisher]);

  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    Object.entries(changes).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    if (!("page" in changes)) next.delete("page");
    router.replace(`${pathname}?${next.toString()}`);
  };

  const query = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
  if (group) query.set("group", group);
  if (q) query.set("q", q);
  if (publisher) query.set("publisherID", publisher);
  if (error) query.set("error", error);
  if (source) query.set("source", source);
  const { data, error: loadError, updatedAt, reload } = usePoll<JobList>(`jobs?${query}`, group === "running" ? 3000 : 8000);
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">Jobs</h1>
          <p className="text-sm text-slate-500">{data ? `${data.total.toLocaleString()} matching` : " "}</p>
        </div>
        <UpdatedAt at={updatedAt} error={loadError} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm">
          {GROUPS.map((g) => (
            <button key={g.key} onClick={() => set({ group: g.key, source: "" })}
              className={`rounded-md px-3 py-1.5 ${group === g.key ? "bg-slate-900 font-medium text-white" : "text-slate-600 hover:text-slate-900"}`}>
              {g.label}
            </button>
          ))}
        </div>
        <form className="flex flex-1 flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); set({ q: search.trim(), publisherID: pub.trim() }); }}>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search entry id or name"
            className="min-w-[14rem] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-slate-400" />
          <input value={pub} onChange={(e) => setPub(e.target.value)} placeholder="publisherID"
            className="w-36 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-sm outline-none focus:border-slate-400" />
          <select value={error} onChange={(e) => set({ error: e.target.value })}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-700">
            <option value="">Any result</option>
            {Object.entries(ERROR_CODES).map(([code, info]) => <option key={code} value={code}>{code} · {info.title}</option>)}
          </select>
          <button className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800">Search</button>
          {(q || publisher || error) && (
            <button type="button" onClick={() => set({ q: "", publisherID: "", error: "" })} className="px-2 text-sm text-slate-500 hover:text-slate-800">Clear</button>
          )}
        </form>
      </div>

      {group === "failed" && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
            {[["", "Moved to query_failed"], ["queue", "Still in queue"]].map(([key, label]) => (
              <button key={key} onClick={() => set({ source: key })}
                className={`rounded-md px-3 py-1 ${(source === "archive") === (key === "") ? "bg-slate-100 font-medium text-slate-900" : "text-slate-500 hover:text-slate-800"}`}>
                {label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500">
            {source ? "Failed jobs leave the queue once their webhook is sent (or at once when none is due)." : "Failed jobs waiting for their webhook, or whose delivery gave up."}
          </span>
        </div>
      )}

      {loadError && !data && <ErrorBanner message={loadError} onRetry={reload} />}

      <Card>
        {!data ? <Skeleton className="h-64" /> : data.jobs.length ? <JobsTable jobs={data.jobs} /> : <Empty>No jobs match.</Empty>}
        {data && pages > 1 && (
          <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-sm">
            <button disabled={page === 0} onClick={() => set({ page: String(page - 1) })}
              className="rounded-md px-3 py-1 ring-1 ring-slate-200 disabled:opacity-40">Previous</button>
            <span className="text-slate-500">Page {page + 1} of {pages}</span>
            <button disabled={page + 1 >= pages} onClick={() => set({ page: String(page + 1) })}
              className="rounded-md px-3 py-1 ring-1 ring-slate-200 disabled:opacity-40">Next</button>
          </div>
        )}
      </Card>
    </div>
  );
}
