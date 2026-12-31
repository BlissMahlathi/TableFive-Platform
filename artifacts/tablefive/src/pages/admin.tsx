import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Search } from "lucide-react";
import {
  Role,
  getGetAdminOverviewQueryKey,
  getGetMeQueryKey,
  getListAuditLogQueryKey,
  getListUsersQueryKey,
  useGetAdminOverview,
  useListAuditLog,
  useListUsers,
  useUpdateUserRole,
  type AdminOverview,
  type User,
} from "@workspace/api-client-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { errorMessage, formatDate, sentence } from "@/lib/format";
import { useSession, useTitle } from "@/hooks/use-session";
import { useToast } from "@/hooks/use-toast";
import { ROLE_LABEL } from "@/pages/account";

const COUNTS: [keyof AdminOverview, string][] = [
  ["customers", "Customers"],
  ["vendorUsers", "Vendor users"],
  ["admins", "Admins"],
  ["approvedStores", "Approved stores"],
  ["sampleStores", "Sample stores"],
  ["products", "Products"],
  ["categories", "Categories"],
];

function Overview() {
  const { data, isLoading, isError, refetch } = useGetAdminOverview();
  if (isError) return <ErrorState title="Counts did not load" onRetry={() => void refetch()} />;
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-4 lg:grid-cols-7" aria-busy={isLoading}>
      {COUNTS.map(([key, label]) => (
        <div key={key} className="flex flex-col-reverse justify-end bg-card p-4 last:col-span-2 lg:last:col-span-1">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="font-mono text-3xl tabular-nums" data-testid={`text-count-${key}`}>
            {data ? data[key] : <Bone className="my-1 h-7 w-12" />}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Users({ myId }: { myId: number }) {
  const { data, isLoading, isError, refetch } = useListUsers();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const update = useUpdateUserRole();
  const [filter, setFilter] = useState("");
  const [change, setChange] = useState<{ user: User; role: Role } | null>(null);

  const close = () => {
    if (update.isPending) return;
    setChange(null);
    update.reset();
  };
  const confirm = () => {
    if (!change) return;
    const { user, role } = change;
    update.mutate(
      { id: user.id, data: { role } },
      {
        onSuccess: () => {
          for (const queryKey of [getListUsersQueryKey(), getGetAdminOverviewQueryKey(), getListAuditLogQueryKey(), getGetMeQueryKey()])
            void queryClient.invalidateQueries({ queryKey });
          toast({ title: "Role changed", description: `${user.name || user.email} is now ${ROLE_LABEL[role].toLowerCase()}.` });
          setChange(null);
        },
      },
    );
  };

  const t = filter.trim().toLowerCase();
  const shown = (data ?? []).filter((u) => !t || `${u.name ?? ""} ${u.email} ${u.role}`.toLowerCase().includes(t));

  return (
    <section aria-labelledby="users-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="users-title" className="text-2xl font-bold">
          People
        </h2>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2" aria-hidden="true" />
          <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter people" placeholder="Name, email or role" className="h-11 w-full rounded-full border border-input bg-card pl-10 pr-4 placeholder:text-muted-foreground" data-testid="input-filter-users" />
        </div>
      </div>
      {isError ? (
        <ErrorState title="People did not load" onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="space-y-2" role="status" aria-label="Loading people">
          {Array.from({ length: 5 }, (_, i) => (
            <Bone key={i} className="h-16" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState title={t ? "No match" : "No people yet"} body={t ? "Try a different name or email." : "Accounts appear here after sign up."} />
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {shown.map((u) => {
            const isMe = u.id === myId;
            return (
              <li key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid={`row-user-${u.id}`}>
                <div className="min-w-0 flex-1 basis-52">
                  <p className="truncate font-semibold">
                    {u.name || u.email}
                    {isMe ? <span className="ml-2 font-normal text-muted-foreground">You</span> : null}
                  </p>
                  <p className="truncate text-sm text-muted-foreground">
                    {u.name ? `${u.email}, joined ` : "Joined "}
                    {formatDate(u.createdAt)}
                  </p>
                </div>
                <select
                  value={u.role}
                  disabled={isMe}
                  title={isMe ? "You cannot change your own role" : undefined}
                  aria-label={isMe ? "Your role, which you cannot change" : `Role for ${u.name || u.email}`}
                  onChange={(e) => {
                    const role = Object.values(Role).find((r) => r === e.target.value);
                    if (role && role !== u.role) setChange({ user: u, role });
                  }}
                  className="h-11 rounded-full border border-input bg-background px-4 font-medium disabled:cursor-not-allowed disabled:opacity-60"
                  data-testid={`select-role-${u.id}`}
                >
                  {Object.values(Role).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              </li>
            );
          })}
        </ul>
      )}

      <AlertDialog open={!!change} onOpenChange={(open) => !open && close()}>
        <AlertDialogContent className="rounded-3xl bg-card">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-2xl font-bold">Change this role?</AlertDialogTitle>
            <AlertDialogDescription className="text-base">
              {change ? `${change.user.name || change.user.email} will change from ${ROLE_LABEL[change.user.role].toLowerCase()} to ${ROLE_LABEL[change.role].toLowerCase()}.` : ""}
              {change?.role === "admin" ? " Admins can see everyone's account and change roles." : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {update.isError ? (
            <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 font-medium text-destructive" data-testid="text-role-error">
              {errorMessage(update.error, "The role did not change. Try again.")}
            </p>
          ) : null}
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel disabled={update.isPending} className="min-h-12 rounded-full px-6" data-testid="button-cancel-role">
              Keep as is
            </AlertDialogCancel>
            <button type="button" onClick={confirm} disabled={update.isPending} className={btn.primary} data-testid="button-confirm-role">
              {update.isPending ? "Changing..." : "Change role"}
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function Audit() {
  const { data, isLoading, isError, refetch } = useListAuditLog();
  return (
    <section aria-labelledby="audit-title">
      <h2 id="audit-title" className="mb-4 flex min-h-11 items-center text-2xl font-bold">
        Recent activity
      </h2>
      {isError ? (
        <ErrorState title="Activity did not load" onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="space-y-2" role="status" aria-label="Loading activity">
          {Array.from({ length: 4 }, (_, i) => (
            <Bone key={i} className="h-20" />
          ))}
        </div>
      ) : !data?.length ? (
        <EmptyState title="Quiet so far" body="Role changes and other admin actions are recorded here." />
      ) : (
        <ol className="border-t-2 border-ink">
          {data.map((a) => (
            <li key={a.id} className="border-b border-border py-3.5" data-testid={`row-audit-${a.id}`}>
              <p className="font-semibold">{sentence(a.action.replace(/\./g, " "))}</p>
              <p className="break-words">{a.detail}</p>
              <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                {a.actorEmail}, {formatDate(a.createdAt, true)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function AdminPage() {
  useTitle("Admin");
  const { isLoaded, isSignedIn, me } = useSession();

  if (!isLoaded || (isSignedIn && me.isLoading))
    return (
      <div className="shell pt-10" role="status" aria-label="Checking access">
        <Bone className="h-12 w-56" />
        <Bone className="mt-8 h-24" />
        <Bone className="mt-8 h-72" />
      </div>
    );
  if (isSignedIn && me.isError) return <ErrorState title="Your access could not be checked" onRetry={() => void me.refetch()} />;
  if (!isSignedIn || me.data?.role !== "admin")
    return (
      <div data-testid="status-access-denied">
        <EmptyState
          heading="h1"
          title="This table is reserved"
          body={isSignedIn ? "Your account does not have admin access." : "Sign in with an admin account to see this page."}
          action={
            <Link href={isSignedIn ? "/" : "/sign-in"} className={btn.ink} data-testid="link-access-denied">
              {isSignedIn ? "Back to the food" : "Sign in"}
            </Link>
          }
        />
      </div>
    );

  return (
    <div className="shell pt-8 md:pt-12">
      <h1 className="mb-6 text-4xl font-extrabold tracking-tight md:text-5xl">Admin desk</h1>
      <Overview />
      <div className="mt-10 grid gap-12 lg:grid-cols-[1.7fr_1fr]">
        <Users myId={me.data.id} />
        <Audit />
      </div>
    </div>
  );
}
