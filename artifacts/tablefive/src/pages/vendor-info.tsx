import { Link } from "wouter";
import { toneStyle } from "@/components/brand";
import { Bone, ErrorState, btn } from "@/components/states";
import { assetUrl } from "@/lib/format";
import { useSession, useTitle } from "@/hooks/use-session";

export default function VendorInfoPage() {
  useTitle("For food businesses");
  const { isLoaded, isSignedIn, me } = useSession();
  const pending = !isLoaded || (isSignedIn && me.isLoading);
  const isVendor = me.data?.role === "vendor" || me.data?.role === "admin";

  return (
    <div>
      <div className="relative">
        <div className="awning absolute inset-x-0 top-0 z-10" style={toneStyle(0)} />
        <img src={assetUrl("/art/vendor-counter.jpg")} alt="A cook plating food at a small stall counter" className="tray-edge h-[42dvh] w-full bg-secondary object-cover md:h-[56dvh]" />
      </div>
      <div className="shell grid gap-10 pt-14 md:pt-20 lg:grid-cols-[1.3fr_1fr] lg:gap-20">
        {pending ? (
          <div role="status" aria-label="Loading">
            <Bone className="h-24 w-full max-w-lg" />
            <Bone className="mt-5 h-16 w-full max-w-md" />
          </div>
        ) : isSignedIn && me.isError ? (
          <ErrorState title="Your account did not load" onRetry={() => void me.refetch()} />
        ) : (
          <div>
            <h1 className="text-5xl font-extrabold leading-[0.92] tracking-tight md:text-7xl" data-testid="text-vendor-heading">
              {isVendor ? "Your kitchen, your menu" : "There is a place for your kitchen"}
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground" data-testid="status-vendor-applications">
              {isVendor
                ? "Add dishes, photos, categories and options, and mark what is available today."
                : "TableFive is for independent food businesses: the stall, the corner grill, the home kitchen with a queue. Vendor applications open in the next release."}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
              {isVendor ? (
                <Link href="/vendor/menu" className={btn.primary} data-testid="link-vendor-menu">
                  Manage your menu
                </Link>
              ) : isSignedIn ? (
                <Link href="/explore?view=vendors" className={btn.primary} data-testid="link-vendor-browse">
                  Browse vendors
                </Link>
              ) : (
                <>
                  <Link href="/sign-up" className={btn.primary} data-testid="link-vendor-sign-up">
                    Create an account
                  </Link>
                  <Link href="/explore?view=vendors" className="inline-flex min-h-11 items-center font-semibold underline decoration-2 underline-offset-4" data-testid="link-vendor-browse">
                    See how vendors look
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
        <aside className="self-start">
          <h2 className="text-2xl font-bold">How a vendor page looks</h2>
          <ul className="mt-4 border-t-2 border-ink">
            {[
              ["Your storefront", "Name, cover photo, area and opening hours."],
              ["Your menu", "Photos, ingredients, allergens and portion details."],
              ["Your options", "Sizes, sides and extras, each with its own price."],
            ].map(([t, d]) => (
              <li key={t} className="border-b border-border py-4">
                <h3 className="text-lg font-bold">{t}</h3>
                <p className="text-muted-foreground">{d}</p>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
