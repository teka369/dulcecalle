/**
 * B4.2 §5.1 — hand the generated image to the OS share sheet (Web Share with files)
 * or, when the browser cannot share files, download it. A cancelled share is not an error.
 */
export type ShareOutcome = "shared" | "downloaded" | "cancelled";

type ShareNav = {
  canShare?: (data: { files: File[] }) => boolean;
  share?: (data: { files: File[]; title?: string }) => Promise<void>;
};

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function shareOrDownload(
  file: File,
  title: string,
  deps: { nav?: ShareNav | null; download?: (f: File) => void } = {},
): Promise<ShareOutcome> {
  const nav = deps.nav === undefined ? (typeof navigator === "undefined" ? null : (navigator as unknown as ShareNav)) : deps.nav;
  const download = deps.download ?? downloadFile;
  if (nav?.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
      // any other share failure: fall back to the download
    }
  }
  download(file);
  return "downloaded";
}
