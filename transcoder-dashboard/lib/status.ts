// Mirrors transcoder/statuses.py — the values stored in query_mgr.

export type Tone = "gray" | "blue" | "amber" | "green" | "red" | "violet";

export const STATUS: Record<number, { label: string; tone: Tone }> = {
  0: { label: "New", tone: "gray" },
  10: { label: "GPU queued", tone: "gray" },
  11: { label: "GPU transcoding", tone: "blue" },
  20: { label: "CPU queued", tone: "gray" },
  21: { label: "CPU transcoding", tone: "blue" },
  30: { label: "Catchup queued", tone: "gray" },
  31: { label: "Catchup packaging", tone: "violet" },
  40: { label: "Repack queued", tone: "gray" },
  41: { label: "Repackaging", tone: "violet" },
  50: { label: "Upload queued", tone: "gray" },
  51: { label: "Uploading to S3", tone: "violet" },
  2: { label: "Done", tone: "green" },
  5: { label: "Failed", tone: "red" },
  404: { label: "File not found", tone: "red" },
};

export function statusInfo(status: number) {
  return STATUS[status] ?? { label: `Status ${status}`, tone: "gray" as Tone };
}

export const ERROR_CODES: Record<string, { title: string; hint: string; tone: Tone }> = {
  TF: {
    title: "Transcode failed",
    hint: "ffmpeg exited with an error. The lines below come from its report log.",
    tone: "red",
  },
  PF: {
    title: "Packaging failed",
    hint: "Shaka Packager could not build the HLS output. The renditions were encoded.",
    tone: "red",
  },
  TPNM: {
    title: "Resolution not allowed",
    hint: "The source size isn't in the allowed list for this client (VOD_ALLOWED_PIXELS or server_config.yaml).",
    tone: "red",
  },
  FNF: { title: "Source file not found", hint: "video_url doesn't exist on the transcoder server.", tone: "red" },
  JNF: { title: "Job JSON missing", hint: "json/<entryid>.json could not be read.", tone: "red" },
  UFT: { title: "Unsupported file type", hint: "Only file_type \"file\" can be transcoded.", tone: "red" },
  SF: {
    title: "Done, a subtitle failed",
    hint: "The video is live; one or more subtitles could not be converted and were left out.",
    tone: "amber",
  },
  SNF: { title: "Done, no subtitles", hint: "Completed. The job had no subtitles.", tone: "green" },
  RD: { title: "Done with subtitles", hint: "Completed, subtitles included.", tone: "green" },
};

export const TRANSCODE_STAGES = ["queued", "transcoding", "thumbnail", "subtitles", "packaging", "sprite", "done"];
export const PACKAGE_STAGES = ["queued", "thumbnail", "subtitles", "packaging", "sprite", "done"];

export const GROUPS = [
  { key: "", label: "All jobs" },
  { key: "running", label: "Running" },
  { key: "queued", label: "Queued" },
  { key: "failed", label: "Failed" },
  { key: "done", label: "Done" },
] as const;

export const toneClasses: Record<Tone, string> = {
  gray: "bg-slate-500/10 text-slate-600 ring-slate-500/20 dark:text-slate-300",
  blue: "bg-blue-500/10 text-blue-700 ring-blue-500/25 dark:text-blue-300",
  amber: "bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300",
  green: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
  red: "bg-rose-500/10 text-rose-700 ring-rose-500/25 dark:text-rose-300",
  violet: "bg-violet-500/10 text-violet-700 ring-violet-500/25 dark:text-violet-300",
};

/** Solid colour for dots, bars and chart marks. */
export const toneSolid: Record<Tone, string> = {
  gray: "bg-slate-400", blue: "bg-blue-500", amber: "bg-amber-500",
  green: "bg-emerald-500", red: "bg-rose-500", violet: "bg-violet-500",
};

export const isRunning = (s: number) => s === 11 || s === 21 || s === 31 || s === 41 || s === 50 || s === 51;
export const isFailed = (s: number) => s === 5 || s === 404;
