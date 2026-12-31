import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetVendorMenuQueryKey, type VendorCategory, type VendorMenu } from "@workspace/api-client-react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { btn } from "@/components/states";
import { errorMessage } from "@/lib/format";

export const field = "h-12 w-full rounded-xl border border-input bg-card px-3 text-base";
export const smallButton =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-secondary px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";

/** Every vendor change answers with the fresh menu; public pages are refetched. */
export function useApplyMenu() {
  const client = useQueryClient();
  const key = getGetVendorMenuQueryKey();
  return (menu: VendorMenu) => {
    client.setQueryData(key, menu);
    void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== key[0] });
  };
}

export function categoryLabel(c: VendorCategory, all: VendorCategory[]): string {
  const parent = all.find((p) => p.id === c.parentId);
  return parent ? `${parent.name} / ${c.name}` : c.name;
}

export const randText = (cents: number) => (cents / 100).toFixed(cents % 100 ? 2 : 0);

/** "48,50" or "48.5" to cents; null when it is not a valid amount. */
export function parseRand(text: string): number | null {
  const value = text.trim().replace(",", ".");
  return /^\d{1,5}(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : null;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-semibold">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-sm text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="inline-flex min-h-11 items-center gap-2 font-medium">
      <input type="checkbox" className="size-5 accent-primary" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Problem({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 font-medium text-destructive">
      {typeof error === "string" ? error : errorMessage(error, "That did not save. Try again.")}
    </p>
  );
}

export function ConfirmDelete({ title, body, open, pending, error, onCancel, onConfirm }: {
  title: string; body: string; open: boolean; pending: boolean; error: unknown; onCancel: () => void; onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && !pending && onCancel()}>
      <AlertDialogContent className="rounded-3xl bg-card">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-2xl font-bold">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-base">{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <Problem error={error} />
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel disabled={pending} className="min-h-12 rounded-full px-6">Keep it</AlertDialogCancel>
          <button type="button" className={btn.primary} disabled={pending} onClick={onConfirm}>
            {pending ? "Deleting..." : "Delete"}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
