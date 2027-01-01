import { useEffect, useState } from "react";
import { Photo } from "@/components/food";
import { errorMessage } from "@/lib/format";
import { ImageUploadControl } from "./photos";

export function StoreLogo() {
  const [url, setUrl] = useState<string | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let active = true;
    void fetch("/api/vendor/logo").then(async (response) => {
      if (!response.ok) throw new Error("The store logo did not load.");
      const body = await response.json() as { url?: string | null };
      if (active) setUrl(body.url ?? null);
    }).catch((error: unknown) => {
      if (active) setProblem(errorMessage(error, "The store logo did not load."));
    });
    return () => { active = false; };
  }, []);

  return (
    <section className="mt-5 border-y border-border py-5" aria-labelledby="store-logo-title">
      <h2 id="store-logo-title" className="text-lg font-bold">Store logo</h2>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Photo src={url} alt="Store logo preview" tone={0} className="size-20 rounded-xl" />
        <ImageUploadControl
          label={url ? "Replace logo" : "Add logo"}
          onPick={(nextUrl) => { setUrl(nextUrl); setProblem(""); }}
          testId="input-vendor-logo"
          uploadPath="/api/vendor/logo"
        />
      </div>
      {problem ? <p role="alert" className="mt-2 text-sm font-medium text-destructive">{problem}</p> : null}
    </section>
  );
}