import { PACKAGE_STAGES, TRANSCODE_STAGES, isFailed, isRunning } from "@/lib/status";
import type { Job } from "@/lib/types";

/** Pipeline steps with the current one highlighted; a failed job shows where it stopped. */
export function StageStepper({ job, sprite }: { job: Job; sprite: boolean }) {
  const packageOnly = job.worker === "repack" || job.worker === "catchup" || job.status === 40 || job.status === 41 || job.status === 30 || job.status === 31;
  let steps = packageOnly ? PACKAGE_STAGES : TRANSCODE_STAGES;
  if (!sprite) steps = steps.filter((s) => s !== "sprite");
  // S3-mounted destinations: output is copied there after packaging ("uploading")
  const uploadStep = job.stage === "uploading" || job.stage === "upload queued" || job.status === 50 || job.status === 51;
  if (uploadStep) steps = [...steps.slice(0, -1), "uploading", "done"];
  if (job.stage === "intake") steps = ["intake", ...steps.slice(1)]; // rejected at /add or by the router

  const stage = job.stage === "starting" ? steps[1] : job.stage === "upload queued" ? "uploading" : job.stage || "queued";
  const failed = isFailed(job.status);
  const done = job.status === 2;
  const current = done ? steps.length - 1 : Math.max(0, steps.indexOf(stage));

  return (
    <ol className="flex flex-wrap items-center gap-y-3">
      {steps.map((step, i) => {
        const state = done || i < current ? "done" : i === current ? (failed ? "failed" : job.status === 50 ? "waiting" : isRunning(job.status) ? "active" : "waiting") : "todo";
        const dot = {
          done: "bg-emerald-500 text-white",
          active: "bg-brand text-white ring-4 ring-brand/20",
          failed: "bg-rose-500 text-white ring-4 ring-rose-500/20",
          waiting: "bg-ink-3/60 text-white",
          todo: "bg-sunken text-ink-3 ring-1 ring-inset ring-line",
        }[state];
        return (
          <li key={step} className="flex items-center">
            <div className="flex items-center gap-2">
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${dot}`}>
                {state === "done" ? <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={3}><path d="M20 6L9 17l-5-5" /></svg> : state === "failed" ? "!" : i + 1}
              </span>
              <span className={`text-xs capitalize ${state === "todo" ? "text-ink-3" : state === "failed" ? "font-semibold text-rose-600 dark:text-rose-400" : state === "active" ? "font-semibold text-ink" : "text-ink-2"}`}>
                {step}
              </span>
            </div>
            {i < steps.length - 1 && <span className={`mx-3 h-px w-6 sm:w-10 ${i < current || done ? "bg-emerald-500/50" : "bg-line"}`} />}
          </li>
        );
      })}
    </ol>
  );
}
