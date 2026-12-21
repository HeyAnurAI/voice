import { execFile } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";

/**
 * Whether a folder syncs with iCloud Drive: anything under ~/Library/Mobile Documents, and
 * Desktop and Documents when macOS keeps those in iCloud ("Desktop & Documents Folders").
 */
export async function inICloud(
  folder: string,
  home: string = homedir(),
  kept: (dir: string) => Promise<boolean> = keptByICloud,
): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const p = path.resolve(folder);
  const under = (dir: string) => p === dir || p.startsWith(dir + path.sep);
  if (under(path.join(home, "Library", "Mobile Documents"))) return true;
  const dir = ["Desktop", "Documents"].map((d) => path.join(home, d)).find(under);
  return dir ? kept(dir) : false;
}

/** The file provider macOS names on a folder it keeps in iCloud Drive. */
function keptByICloud(dir: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/xattr",
      ["-p", "com.apple.file-provider-domain-id", dir],
      { timeout: 5000 },
      (e, out) => {
        resolve(!e && out.includes("com.apple.CloudDocs"));
      },
    );
  });
}
