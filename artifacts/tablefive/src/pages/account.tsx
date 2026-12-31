import { useClerk } from "@clerk/react";
import { Link, Redirect } from "wouter";
import { ArrowRight, LogOut } from "lucide-react";
import { Bone, ErrorState, btn } from "@/components/states";
import { basePath, formatDate, initials } from "@/lib/format";
import { useSession, useTitle } from "@/hooks/use-session";
import { cn } from "@/lib/utils";

export const ROLE_LABEL = { customer: "Customer", vendor: "Vendor", admin: "Admin" } as const;

export default function AccountPage() {
  useTitle("Your account");
  const { signOut } = useClerk();
  const { isLoaded, isSignedIn, me } = useSession();
  if (isLoaded && !isSignedIn) return <Redirect to="/" />;

  const user = me.data;
  const links = [
    { href: "/explore", label: "Explore food" },
    ...(user && user.role !== "customer" ? [{ href: "/vendor", label: "Vendor tools" }] : [{ href: "/vendor", label: "Run a food business?" }]),
    ...(user?.role === "admin" ? [{ href: "/admin", label: "Admin desk" }] : []),
  ];

  return (
    <div className="shell max-w-3xl pt-10 md:pt-16">
      {me.isError ? (
        <ErrorState title="Your account did not load" onRetry={() => void me.refetch()} />
      ) : !user ? (
        <div role="status" aria-label="Loading your account">
          <Bone className="size-24 rounded-full" />
          <Bone className="mt-6 h-12 w-3/5" />
          <Bone className="mt-8 h-40 w-full" />
        </div>
      ) : (
        <>
          <div className="grid size-24 place-items-center rounded-full border-[6px] border-ink bg-saffron font-display text-3xl font-bold" aria-hidden="true">
            {initials(user.name || user.email)}
          </div>
          <h1 className="mt-5 break-words text-4xl font-extrabold leading-none tracking-tight md:text-6xl" data-testid="text-user-name">
            {user.name || "Your account"}
          </h1>
          <dl className="mt-8 border-t-2 border-ink">
            {[
              ["Email", user.email],
              ["Account type", ROLE_LABEL[user.role]],
              ["Joined", formatDate(user.createdAt)],
            ].map(([k, v]) => (
              <div key={k} className="flex flex-wrap justify-between gap-x-6 border-b border-border py-4">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="break-all font-semibold" data-testid={`text-user-${k.toLowerCase().replace(" ", "-")}`}>{v}</dd>
              </div>
            ))}
          </dl>
          <ul className="mt-6">
            {links.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="group flex min-h-14 items-center justify-between font-display text-xl font-bold" data-testid={`link-account-${l.href.slice(1)}`}>
                  {l.label} <ArrowRight className="size-5 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {isSignedIn ? (
        <button type="button" onClick={() => void signOut({ redirectUrl: basePath || "/" })} className={cn(btn.outline, "mt-8")} data-testid="button-sign-out">
          <LogOut className="size-4" aria-hidden="true" /> Sign out
        </button>
      ) : null}
    </div>
  );
}
