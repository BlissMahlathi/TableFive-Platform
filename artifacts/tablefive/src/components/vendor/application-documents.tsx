import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetVendorApplicationQueryKey } from "@workspace/api-client-react";
import { errorMessage } from "@/lib/format";

type DocumentRequirement = {
  id: number;
  label: string;
  description: string;
  isRequired: boolean;
  acceptedMimeTypes: string[];
  maxBytes: number;
};

type ApplicationDocument = {
  id: number;
  requirementId: number;
  fileName: string;
  status: "pending" | "accepted" | "rejected";
  reviewMessage: string | null;
};

export function ApplicationDocuments({ requirements, documents, beforeUpload }: {
  requirements: DocumentRequirement[];
  documents: ApplicationDocument[];
  beforeUpload?: () => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [problems, setProblems] = useState<Record<number, string>>({});

  if (!requirements.length) return null;

  return (
    <section className="mt-6 space-y-4" aria-labelledby="application-documents-title">
      <div>
        <h2 id="application-documents-title" className="text-xl font-bold">Business verification</h2>
        <p className="mt-1 text-sm text-muted-foreground">Files are private and visible only to you and the review team.</p>
      </div>
      {requirements.map((requirement) => {
        const document = documents.find((item) => item.requirementId === requirement.id);
        return (
          <div key={requirement.id} className="border-t border-border py-4">
            <h3 className="font-semibold">{requirement.label}{requirement.isRequired ? " (required)" : ""}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{requirement.description}</p>
            {document ? (
              <div className="mt-2 text-sm">
                <p>{document.fileName} · {document.status.replaceAll("_", " ")}</p>
                <a className="font-semibold text-primary underline underline-offset-4" href={`/api/vendor/application/documents/${document.id}/download`}>
                  Download uploaded file
                </a>
                {document.reviewMessage ? <p className="mt-1 text-destructive">{document.reviewMessage}</p> : null}
              </div>
            ) : null}
            <label className="mt-3 block text-sm font-medium">
              <span className="mb-1 block">{document ? "Replace file" : "Choose file"}</span>
              <input
                type="file"
                accept={requirement.acceptedMimeTypes.join(",")}
                disabled={busyId !== null}
                className="block w-full max-w-lg text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-secondary file:px-3 file:py-2 file:font-semibold"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  if (!requirement.acceptedMimeTypes.includes(file.type)) {
                    setProblems((current) => ({ ...current, [requirement.id]: "Choose one of the listed file types." }));
                    return;
                  }
                  if (!file.size || file.size > requirement.maxBytes) {
                    setProblems((current) => ({ ...current, [requirement.id]: "This file exceeds the configured size limit." }));
                    return;
                  }
                  setBusyId(requirement.id);
                  setProblems((current) => ({ ...current, [requirement.id]: "" }));
                  try {
                    await beforeUpload?.();
                    const safeHeaderName = file.name.replace(/[^\x20-\x7E]/g, "_");
                    const response = await fetch(`/api/vendor/application/documents/${requirement.id}`, {
                      method: "POST",
                      headers: { "Content-Type": file.type, "X-File-Name": safeHeaderName },
                      body: file,
                    });
                    const body = await response.json().catch(() => ({})) as { error?: string };
                    if (!response.ok) throw new Error(body.error ?? "The document did not upload.");
                    await queryClient.invalidateQueries({ queryKey: getGetVendorApplicationQueryKey() });
                  } catch (error) {
                    setProblems((current) => ({ ...current, [requirement.id]: errorMessage(error, "The document did not upload.") }));
                  } finally {
                    setBusyId(null);
                  }
                }}
              />
            </label>
            {busyId === requirement.id ? <p className="mt-2 text-sm" role="status">Uploading document...</p> : null}
            {problems[requirement.id] ? <p className="mt-2 text-sm text-destructive" role="alert">{problems[requirement.id]}</p> : null}
          </div>
        );
      })}
    </section>
  );
}
