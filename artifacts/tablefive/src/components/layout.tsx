import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { House, Search, ShoppingBag, Store, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSession } from "@/hooks/use-session";
import { useCart } from "@/lib/cart";
import { Logo, Wordmark } from "@/components/brand";
import { NotificationsBell } from "@/components/notifications-bell";

function useIsActive() {
  const [location] = useLocation();
  return (href: string) => location === href || (href !== "/" && location.startsWith(`${href}/`));
}

function Header() {
  const isActive = useIsActive();
  const { isLoaded, isSignedIn, me } = useSession();
  const cart = useCart();
  const cartCount = cart.data?.itemCount ?? 0;
  const nav = [
    { href: "/explore", label: "Explore food" },
    { href: "/vendor", label: "For food businesses" },
    ...(me.data?.role === "admin" ? [{ href: "/admin", label: "Admin" }] : []),
  ];
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background">
      <div className="shell flex min-h-16 items-center gap-2 py-1 md:h-18 md:gap-8">
        <Logo className="shrink-0" />
        <nav aria-label="Main" className="ml-auto hidden items-center gap-7 md:flex">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={isActive(n.href) ? "page" : undefined}
              className={cn(
                "border-b-[3px] border-transparent py-1 font-medium transition-colors hover:border-saffron",
                isActive(n.href) && "border-tangerine",
              )}
              data-testid={`link-nav-${n.href.slice(1)}`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex min-w-0 shrink-0 items-center justify-end gap-1 sm:gap-2 md:ml-0">
          {!isLoaded ? null : isSignedIn ? (
            <>
              <NotificationsBell />
              <Link
                href="/cart"
                aria-label={`Cart with ${cartCount} items`}
                className="relative inline-flex min-h-11 items-center gap-2 rounded-full bg-secondary px-3.5 font-semibold"
                data-testid="link-cart"
              >
                <ShoppingBag className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">Cart</span>
                {cartCount > 0 ? (
                  <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-primary-foreground" data-testid="badge-cart-count">
                    {cartCount}
                  </span>
                ) : null}
              </Link>
              <Link
                href="/account"
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-secondary px-3 font-semibold sm:px-4"
                data-testid="link-account"
              >
                <UserRound className="size-4" aria-hidden="true" /><span className="hidden sm:inline">Account</span>
              </Link>
            </>
          ) : (
            <>
              <Link href="/sign-in" className="hidden min-h-11 items-center px-3 font-semibold sm:inline-flex" data-testid="link-sign-in">
                Sign in
              </Link>
              <Link
                href="/sign-up"
                className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 font-semibold text-background"
                data-testid="link-sign-up"
              >
                Sign up
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

function BottomNav() {
  const isActive = useIsActive();
  const { isSignedIn } = useSession();
  const items = [
    { href: "/", label: "Home", icon: House },
    { href: "/explore", label: "Explore", icon: Search },
    { href: "/vendor", label: "Sell", icon: Store },
    { href: isSignedIn ? "/account" : "/sign-in", label: isSignedIn ? "Account" : "Sign in", icon: UserRound },
  ];
  return (
    <nav
      aria-label="Quick links"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_18px_hsl(var(--ink)/0.06)] md:hidden"
    >
      {items.map(({ href, label, icon: Icon }) => {
        const active = isActive(href);
        return (
          <Link
            key={label}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn("flex min-h-16 flex-col items-center justify-center gap-1 px-1 pb-1 text-xs font-medium text-muted-foreground", active && "text-ink")}
            data-testid={`link-tab-${label.toLowerCase().replace(" ", "-")}`}
          >
            <span className={cn("grid h-7 w-12 place-items-center rounded-full", active && "bg-saffron/45")}>
              <Icon className="size-5" aria-hidden="true" />
            </span>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function Footer() {
  return (
    <footer className="tray-top mt-20 bg-ink pb-40 pt-20 text-background md:pb-12 md:pt-28">
      <div className="shell flex flex-col gap-10 md:flex-row md:items-end md:justify-between">
        <div>
          <Wordmark className="text-5xl md:text-7xl" />
          <p className="mt-3 max-w-sm text-background/75">Independent food vendors around one South African table.</p>
        </div>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-7 gap-y-1 font-medium">
          {[
            ["/explore", "Explore food"],
            ["/explore?view=vendors", "Browse vendors"],
            ["/vendor", "For food businesses"],
          ].map(([href, label]) => (
            <Link key={href} href={href} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline" data-testid={`link-footer-${label.toLowerCase().replace(/ /g, "-")}`}>
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  // Sign-in pages own the whole screen; the product page has its own bottom bar.
  if (/^\/sign-(in|up)/.test(location)) return <>{children}</>;
  const isProduct = location.startsWith("/products/");
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <a href="#main" className="sr-only z-50 rounded-full bg-ink px-5 py-3 text-background focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>
      <Header />
      <main id="main" className="flex-1">
        {children}
      </main>
      <Footer />
      {isProduct ? null : <BottomNav />}
    </div>
  );
}
