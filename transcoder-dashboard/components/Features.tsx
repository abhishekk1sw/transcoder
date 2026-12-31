"use client";

import type { JobFeatures } from "@/lib/types";
import { Icon } from "./Icon";

const LANGS: Record<string, string> = {
  en: "English", hi: "Hindi", ta: "Tamil", te: "Telugu", ml: "Malayalam", kn: "Kannada", bn: "Bengali", mr: "Marathi",
  gu: "Gujarati", pa: "Punjabi", ur: "Urdu", or: "Odia", as: "Assamese", ar: "Arabic", es: "Spanish", fr: "French",
  de: "German", ja: "Japanese", ko: "Korean", zh: "Chinese", ru: "Russian", pt: "Portuguese", it: "Italian",
  eng: "English", hin: "Hindi", tam: "Tamil", tel: "Telugu", mal: "Malayalam", kan: "Kannada", ben: "Bengali", mar: "Marathi",
};
export const langName = (code: string) => LANGS[code.toLowerCase()] ?? code;

function Chip({ children, title, tone }: { children: React.ReactNode; title?: string; tone: "violet" | "sky" | "teal" | "gray" }) {
  const t = {
    violet: "bg-violet-500/10 text-violet-700 ring-violet-500/20 dark:text-violet-300",
    sky: "bg-sky-500/10 text-sky-700 ring-sky-500/20 dark:text-sky-300",
    teal: "bg-teal-500/10 text-teal-700 ring-teal-500/20 dark:text-teal-300",
    gray: "bg-sunken text-ink-2 ring-line",
  }[tone];
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-2xs font-semibold ring-1 ring-inset ${t}`}>
      {children}
    </span>
  );
}

const list = (codes: string[]) => codes.map((c) => c.toUpperCase()).join(" · ");

/** Compact chips: DRM / AES, audio languages, subtitle languages, repack. */
export function FeatureChips({ f, max = 3 }: { f: JobFeatures | null | undefined; max?: number }) {
  if (!f) return <span className="text-xs text-ink-3">—</span>;
  const audio = f.audio.length > max ? `${f.audio.length}` : list(f.audio);
  const subs = f.subtitles.length > max ? `${f.subtitles.length}` : list(f.subtitles);
  const none = !f.drm && !f.aes && !f.audio.length && !f.subtitles.length && !f.repack;
  if (none) return <span className="text-xs text-ink-3">Clear</span>;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {f.drm && <Chip tone="violet" title="DRM: Widevine + FairPlay (cbcs)"><Icon name="lock" className="h-3 w-3" />DRM</Chip>}
      {f.aes && <Chip tone="violet" title="AES-128 HLS encryption"><Icon name="lock" className="h-3 w-3" />AES</Chip>}
      {f.audio.length > 0 && (
        <Chip tone="sky" title={`${f.audio.length} audio track${f.audio.length > 1 ? "s" : ""}: ${f.audio.map((a) => langName(a) + (a === f.default_audio ? " (default)" : "")).join(", ")}`}>
          <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.2}><path d="M3 14v-2a9 9 0 0118 0v2M3 14a2 2 0 012-2h1v7H5a2 2 0 01-2-2v-3zm18 0a2 2 0 00-2-2h-1v7h1a2 2 0 002-2v-3z" /></svg>
          {audio}{f.audio.length > max && " audio"}
        </Chip>
      )}
      {f.subtitles.length > 0 && (
        <Chip tone="teal" title={`${f.subtitles.length} subtitle${f.subtitles.length > 1 ? "s" : ""}: ${f.subtitles.map(langName).join(", ")}`}>
          <span className="text-[9px] font-bold">CC</span>{subs}{f.subtitles.length > max && " subs"}
        </Chip>
      )}
      {f.repack && <Chip tone="gray" title="Repackage existing MP4s">Repack</Chip>}
    </div>
  );
}
