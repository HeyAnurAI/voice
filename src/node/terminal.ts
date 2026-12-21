import { spawn } from "node:child_process";

/**
 * Colour and links for the CLI's own lines: in a terminal, and not where NO_COLOR asks for
 * none; plain text when piped or in CI logs.
 */
export function styler(out: NodeJS.WriteStream = process.stdout) {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion -- piped, out has no isTTY
  const on = !!out.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
  const c = (code: string) => (s: string) => (on ? `\x1b[${code}m${s}\x1b[0m` : s);
  return {
    on,
    bold: c("1"),
    dim: c("2"),
    green: c("32"),
    yellow: c("33"),
    cyan: c("36"),
    /**
     * A link a terminal makes clickable (OSC 8), underlined so it is seen; the address itself
     * stays in the text, for terminals that don't take OSC 8 and for copying.
     */
    link: (url: string) => (on ? `\x1b]8;;${url}\x1b\\\x1b[4;36m${url}\x1b[0m\x1b]8;;\x1b\\` : url),
  };
}

/** Opens `url` in the default browser; quietly does nothing where it can't. */
export function openBrowser(url: string): void {
  const [program, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(program, args, {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // No browser to open: the address is printed.
  }
}
