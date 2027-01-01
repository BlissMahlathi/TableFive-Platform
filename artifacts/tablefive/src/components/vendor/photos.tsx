import { useEffect, useState } from "react";
import { Photo } from "@/components/food";
import { errorMessage } from "@/lib/format";
import { smallButton } from "./shared";

export const MAX_EXTRA_PHOTOS = 5;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

async function upload(file: File, onProgress: (progress: number) => void, uploadPath: string): Promise<string> {
  if (!IMAGE_TYPES.includes(file.type.toLowerCase())) throw new Error("Choose a JPEG, PNG, WebP or AVIF image.");
  if (!file.size || file.size > MAX_FILE_BYTES) throw new Error("Choose an image smaller than 8 MB.");
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", uploadPath);
    request.setRequestHeader("Content-Type", file.type);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onerror = () => reject(new Error("The photo did not upload. Check your connection and try again."));
    request.onload = () => {
      let body: { url?: string; error?: string } = {};
      try { body = JSON.parse(request.responseText) as typeof body; } catch { /* use the fallback below */ }
      if (request.status < 200 || request.status >= 300 || !body.url) {
        reject(new Error(body.error ?? "The photo did not upload. Try again."));
        return;
      }
      resolve(body.url);
    };
    request.send(file);
  });
}

export function ImageUploadControl({ label, onPick, onBusy, testId, uploadPath = "/api/vendor/photos" }: {
  label: string;
  onPick: (url: string) => void;
  onBusy?: (busy: boolean) => void;
  testId: string;
  uploadPath?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const cancel = () => {
    setFile(null);
    setPreviewUrl(null);
    setProgress(0);
    setProblem("");
  };

  return (
    <div>
      <label className={smallButton + " cursor-pointer has-focus-visible:outline-[3px] has-focus-visible:outline-tangerine"}>
        {file ? "Choose a different photo" : label}
        <input
          type="file"
          accept={IMAGE_TYPES.join(",")}
          className="sr-only"
          disabled={busy}
          data-testid={testId}
          onChange={(e) => {
            const selected = e.target.files?.[0];
            e.target.value = "";
            if (!selected) return;
            setFile(selected);
            setPreviewUrl(URL.createObjectURL(selected));
            setProgress(0);
            setProblem("");
          }}
        />
      </label>
      {file && previewUrl ? (
        <div className="mt-3 flex max-w-md items-center gap-3 rounded-xl border border-border p-3">
          <img src={previewUrl} alt="Selected photo preview" className="size-16 shrink-0 rounded-lg object-cover" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{file.name}</p>
            {busy ? <progress className="mt-2 h-2 w-full accent-tangerine" value={progress} max={100} aria-label="Photo upload progress" /> : null}
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                className={smallButton}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  onBusy?.(true);
                  setProblem("");
                  try {
                    onPick(await upload(file, setProgress, uploadPath));
                    cancel();
                  } catch (error) {
                    setProblem(error instanceof Error ? error.message : errorMessage(error, "The photo did not upload."));
                  } finally {
                    setBusy(false);
                    onBusy?.(false);
                  }
                }}
              >
                {busy ? `Uploading${progress ? ` ${progress}%` : "..."}` : "Upload photo"}
              </button>
              <button type="button" className={smallButton} disabled={busy} onClick={cancel}>Cancel</button>
            </div>
          </div>
        </div>
      ) : null}
      {problem ? <p role="alert" className="mt-1 text-sm font-medium text-destructive">{problem}</p> : null}
    </div>
  );
}

export function PhotoFields({ main, extra, onMain, onExtra, onBusy }: {
  main: string | null;
  extra: string[];
  onMain: (url: string | null) => void;
  onExtra: (update: (urls: string[]) => string[]) => void;
  onBusy: (busy: boolean) => void;
}) {
  return (
    <fieldset className="space-y-4">
      <legend className="mb-2 font-semibold">Photos</legend>
      <div className="flex flex-wrap items-end gap-3">
        <Photo src={main} alt="Main photograph" tone={1} className="size-32 rounded-2xl" />
        <ImageUploadControl label={main ? "Replace main photo" : "Add main photo"} onPick={onMain} onBusy={onBusy} testId="input-main-photo" />
        {main ? <button type="button" className={smallButton} onClick={() => onMain(null)}>Remove</button> : null}
      </div>
      <div className="flex flex-wrap items-start gap-3">
        {extra.map((url, i) => (
          <div key={url} className="flex flex-col items-center gap-1">
            <Photo src={url} alt={`Extra photograph ${i + 1}`} tone={i} className="size-24 rounded-xl" />
            <button type="button" className={smallButton} onClick={() => onExtra((all) => all.filter((u) => u !== url))}>Remove</button>
          </div>
        ))}
        {extra.length < MAX_EXTRA_PHOTOS ? (
          <ImageUploadControl label="Add another photo" onPick={(url) => onExtra((all) => [...all, url].slice(0, MAX_EXTRA_PHOTOS))} onBusy={onBusy} testId="input-extra-photo" />
        ) : null}
      </div>
    </fieldset>
  );
}
