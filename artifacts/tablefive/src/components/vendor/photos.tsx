import { useState } from "react";
import { Photo } from "@/components/food";
import { errorMessage } from "@/lib/format";
import { smallButton } from "./shared";

const MAX_EDGE = 1400;
export const MAX_EXTRA_PHOTOS = 5;

/** Downsizes to a JPEG in the browser, then uploads it to the vendor's store. */
async function upload(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("That file could not be read as a photo.");
  });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob) throw new Error("That photo could not be processed.");
  const response = await fetch("/api/vendor/photos", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
  const body = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!response.ok || !body.url) throw new Error(body.error ?? "The photo did not upload. Try again.");
  return body.url;
}

function PickButton({ label, onPick, onBusy, testId }: { label: string; onPick: (url: string) => void; onBusy: (busy: boolean) => void; testId: string }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <div>
      <label className={smallButton + " cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-tangerine"}>
        {busy ? "Uploading..." : label}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          disabled={busy}
          data-testid={testId}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setBusy(true);
            onBusy(true);
            setProblem("");
            try {
              onPick(await upload(file));
            } catch (error) {
              setProblem(error instanceof Error ? error.message : errorMessage(error, "The photo did not upload."));
            } finally {
              setBusy(false);
              onBusy(false);
            }
          }}
        />
      </label>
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
        <PickButton label={main ? "Replace main photo" : "Add main photo"} onPick={onMain} onBusy={onBusy} testId="input-main-photo" />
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
          <PickButton label="Add another photo" onPick={(url) => onExtra((all) => [...all, url].slice(0, MAX_EXTRA_PHOTOS))} onBusy={onBusy} testId="input-extra-photo" />
        ) : null}
      </div>
    </fieldset>
  );
}
