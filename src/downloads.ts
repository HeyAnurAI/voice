/**
 * The models' download as people read it, the same in the terminal and on the page: what
 * each model is for, how much is here, how long is left, what failed, and whether they can
 * talk yet.
 */
import type { Download, EngineStatus, Role } from "./catalog.ts";

/** What each role's model does, in a few words. */
export const PURPOSE: Record<Role, string> = {
  hear: "hears as you talk",
  detect: "voice or noise",
  endTurn: "hears a turn end",
  speak: "speaks the replies",
  hearTurn: "hears your turn",
};

/** Roles the conversation works without, until their model is here. */
const OPTIONAL = new Set<Role>(["hearTurn", "detect", "endTurn"]);

/** Megabytes, as people read a download; nothing for no size. */
export const mb = (bytes?: number) => (bytes ? `${String(Math.round(bytes / 1e6))} MB` : "");

/** A failure in a few words: "huggingface.co answered 404 for encoder-model.int8.onnx". */
export function failure(error: string): string {
  const m = /^https?:\/\/([^/]+)\/(?:.*\/)?([^/:]+): (\d{3})$/.exec(error.trim());
  return m ? `${m[1] ?? ""} answered ${m[3] ?? ""} for ${m[2] ?? ""}` : error.trim();
}

/** What happens while it's tried again. */
export function meanwhile(d: Download): string {
  return OPTIONAL.has(d.role)
    ? "Trying again in a while. Talking works without it."
    : "Trying again in a while.";
}

/** All of it: bytes here and in all. */
export function totals(downloads: readonly Download[]): { got: number; total: number } {
  return downloads.reduce((t, d) => ({ got: t.got + d.got, total: t.total + d.total }), {
    got: 0,
    total: 0,
  });
}

/** Whether a download is under way: anything not here that is coming or failed. */
export const downloading = (status: EngineStatus) =>
  status.on && status.downloads.some((d) => d.state === "getting" || d.state === "failed");

/** Whether they can talk yet, and what is still to come: one line. */
export function canTalk(status: EngineStatus): string {
  const of = (role: Role) => status.downloads.find((d) => d.role === role);
  if (status.parts.hear !== "ready")
    return `You can talk once ${of("hear")?.label ?? "hearing"} is here.`;
  if (status.parts.speak !== "ready")
    return `You can talk now. Replies are shown, and said once ${of("speak")?.label ?? "speaking"} is here.`;
  return "You can talk now.";
}

/**
 * How long is left, from how fast the last `samples` came: "about 2 min left", or null until
 * there is enough to go on.
 */
export function timeLeft(
  samples: readonly { at: number; got: number }[],
  left: number,
): string | null {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || last.at - first.at < 3000 || left <= 0) return null;
  const rate = (last.got - first.got) / ((last.at - first.at) / 1000);
  if (rate <= 0) return null;
  const s = left / rate;
  if (s < 60) return "under a minute left";
  return `about ${String(Math.round(s / 60))} min left`;
}

/** Keeps the last ten seconds of how much was here, for `timeLeft`. */
export function sampled(
  samples: { at: number; got: number }[],
  at: number,
  got: number,
): { at: number; got: number }[] {
  return [...samples.filter((s) => at - s.at <= 10_000), { at, got }];
}
