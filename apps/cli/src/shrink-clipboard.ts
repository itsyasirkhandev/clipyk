import { run } from "@clipyk/core";

/**
 * Copy a file reference to the OS clipboard so the user can press Ctrl+V / Cmd+V
 * directly into Discord, WhatsApp, Slack, or email.
 */
export async function copyFileToClipboard(
  filePath: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (process.platform === "darwin") {
      const escaped = filePath.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      await run("osascript", ["-e", `set the clipboard to (POSIX file "${escaped}")`]);
      return { ok: true };
    }
    if (process.platform === "win32") {
      const escaped = filePath.replace(/'/g, "''");
      await run("powershell", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Set-Clipboard -Path '${escaped}'`,
      ]);
      return { ok: true };
    }
    // Linux: try Wayland wl-copy first, fall back to xclip
    const fileUri = `file://${encodeURI(filePath)}\n`;
    const wl = await run("wl-copy", ["--type", "text/uri-list"], {
      stdin: fileUri,
      allowNonZero: true,
    }).catch(() => null);
    if (wl && !wl.stderr.trim()) return { ok: true };

    await run("xclip", ["-selection", "clipboard", "-t", "text/uri-list"], { stdin: fileUri });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
