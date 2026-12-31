export type Job = {
  entryid: string;
  /** true = moved out of query_mgr (failed job in query_failed); read from query_status */
  archived?: boolean;
  name: string | null;
  publisherID: string | null;
  srv_id: string | null;
  status: number;
  error: string | null;
  stage: string | null;
  worker: string | null;
  created_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration: string | null;
  is_packing: string | number | null;
  progress?: number | null;
  error_detail?: string | null;
  error_detail_source?: "logs";
  sprite?: number | null;
  sprite_duration?: number | null;
  source_seconds?: number | null;
  webhook_status?: "" | "pending" | "sent" | "failed" | null;
  webhook_attempts?: number | null;
  webhook_next_at?: string | null;
  webhook_error?: string | null;
  /** From the job JSON; null when the JSON is gone */
  features?: JobFeatures | null;
};

export type JobFeatures = {
  drm: boolean; aes: boolean; audio: string[]; subtitles: string[];
  default_audio: string | null; repack: boolean; sprite: boolean;
};

export type QueueInfo = { queued: number; running?: number; max?: number };

export type Gpu = {
  index: number;
  name: string;
  util: number | null;
  mem_used: number | null;
  mem_total: number | null;
  temp: number | null;
  enc?: number;
  dec?: number;
  mem_util?: number;
};

export type Stats = {
  time: string;
  counts: Record<string, number>;
  groups: { queued: number; running: number; done: number; failed: number };
  queues: { gpu: QueueInfo; cpu: QueueInfo; catchup: QueueInfo; repack: QueueInfo; new: QueueInfo; upload?: QueueInfo };
  limit: { max: number; running: number; waiting: number };
  totals: { completed: number | null; failed: number | null; seconds: number | null };
  running: Job[];
  recent_failed: Job[];
  webhook: { enabled: boolean; host: string; publishers?: number; events: string[]; delete_after_delivery: boolean; pending: number; failed: number };
  gpus: Gpu[];
  system: {
    cpus: number;
    load: number[];
    mem_total?: number;
    mem_available?: number;
    disks: { path: string; total: number; used: number; free: number }[];
  };
  services: { name: string; running: boolean; pids: number[] }[];
  config: {
    cpu_mode: string;
    cpu_preset: string;
    cpu_crf: number;
    force_cpu: boolean;
    gpus: number[];
    gpu_jobs_per_gpu: number;
    gpu_usage_limit: number;
    cpu_jobs: number;
  };
};

export type JobList = { total: number; limit: number; offset: number; jobs: Job[] };

export type Rendition = {
  vbr: number;
  abr: number;
  width: number;
  height: number;
  vprofile: string;
  vlevel: string;
};

export type JobSettings = {
  video_url: string;
  dest_path: string;
  codec_name: string;
  pix_fmt: string;
  fps: string;
  ratio: string;
  resolution: string;
  file_type: string;
  catchup: string;
  is_drm: boolean;
  is_aes?: boolean;
  drm_kid: string | null;
  subtitles: string | null;
  audio_tracks: string | null;
  default_audio: string | null;
  sprite: boolean;
  renditions: Rendition[];
  default_audio_lang?: string | null;
  /** HLS audio tracks: extra language files, then the audio inside the video (source: true) */
  audio?: { lang: string; path: string; default: boolean; source?: boolean }[];
  subtitle_tracks?: { lang: string; path: string; found: boolean; default?: boolean }[];
  drm?: { kid: string | null; has_key: boolean; scheme: string; systems: string[]; key_uri: string | null } | null;
  aes?: { key_uri: string; key_saved: boolean; key_in_hls: boolean; method: string } | null;
};

export type JobDetail = {
  job: Job;
  settings: JobSettings | null;
  logs: { kind: "ffmpeg" | "packager"; file: string; size: number }[];
  webhook_target?: WebhookTarget;
  can_retry: boolean;
};

/** Where a job's webhook goes: its publisher's own URL, the default URL, or nowhere. */
export type WebhookTarget = { route: "publisher" | "default" | "none"; url: string; host: string; signed: boolean; reason?: string };

export type LogResponse = { file: string | null; lines: string[] };

export type PublisherWebhook = {
  publisher_id: string;
  name: string;
  url: string;
  enabled: boolean;
  has_secret: boolean;
};

export type WebhookSettings = {
  publishers: PublisherWebhook[];
  enabled: boolean;
  url: string;
  has_secret: boolean;
  events: ("done" | "failed")[];
  delete_after_delivery: boolean;
  max_attempts: number;
  timeout: number;
};

export type WebhookTest = { ok: boolean; status: number | null; ms: number; response: string; signed: boolean };

export type HistoryDay = { date: string; done: number; failed: number; hours: number };
export type History = { days: HistoryDay[] };

/** Read-only .env settings from /api/config (no secrets). */
export type ServerConfig = {
  encoding: { cpu_mode: string; cpu_mode_setting: string; cpu_preset: string; cpu_two_pass: boolean; cpu_crf: number; cpu_peak_ratio: number;
    cpu_threads: number; cpu_chunk_seconds: number; cpu_chunk_threads: number; force_cpu: boolean };
  capacity: { max_transcode_files: number; cpu_jobs: number; gpus: number[]; gpu_jobs_per_gpu: number; gpu_usage_limit: number; repack_jobs: number; upload_jobs: number };
  storage: { stage_output: string; local_work_dir: string; defer_upload: boolean; move_failed: boolean; packaging_log_dir: string; ffmpeg_log_dir: string };
  encryption: { aes_key_uri: string; aes_key_dir: string; aes_key_in_hls: boolean; aes_key_file_name: string };
  tools: { ffmpeg: string; packager: string; packager_drm: string };
};
