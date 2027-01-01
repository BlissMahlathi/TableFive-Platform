import { Link, Redirect } from "wouter";
import { getGetVendorMenuQueryKey, useGetVendorMenu } from "@workspace/api-client-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Categories } from "@/components/vendor/categories";
import { Dishes } from "@/components/vendor/dishes";
import { OptionGroups } from "@/components/vendor/option-groups";
import { VendorOrdersPanel } from "@/components/vendor/orders";
import { StoreProfilePanel } from "@/components/vendor/store-profile";
import { StoreShare } from "@/components/vendor/store-share";
import { VendorAnalytics } from "@/components/vendor/analytics";
import { useSession, useTitle } from "@/hooks/use-session";
import { errorMessage, errorStatus } from "@/lib/format";

const TABS = [
  ["dishes", "Dishes", Dishes],
  ["categories", "Categories", Categories],
  ["options", "Option groups", OptionGroups],
] as const;

export default function VendorMenuPage() {
  useTitle("Your menu");
  const { isLoaded, isSignedIn } = useSession();
  const menu = useGetVendorMenu({
    query: {
      queryKey: getGetVendorMenuQueryKey(),
      enabled: isLoaded && isSignedIn,
      retry: (count, error) => errorStatus(error) !== 403 && count < 2,
    },
  });
  if (isLoaded && !isSignedIn) return <Redirect to="/sign-in" />;

  if (errorStatus(menu.error) === 403)
    return (
      <EmptyState
        heading="h1"
        title="No menu to manage"
        body={errorMessage(menu.error, "This account cannot manage a menu.")}
        action={<Link href="/vendor" className={btn.ink}>Back</Link>}
      />
    );
  if (menu.isError && !menu.data) return <ErrorState title="Your menu did not load" onRetry={() => void menu.refetch()} />;
  if (!menu.data)
    return (
      <div className="shell max-w-3xl pt-10" role="status" aria-label="Loading your menu">
        <Bone className="h-12 w-56" />
        <Bone className="mt-8 h-72" />
      </div>
    );

  return (
    <div className="shell max-w-3xl pt-8 md:pt-12">
      <h1 className="break-words text-4xl font-extrabold tracking-tight md:text-5xl">{menu.data.storeName}</h1>
      <div className="flex flex-wrap gap-4">
        <Link href={`/vendors/${menu.data.storeSlug}`} className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4">
          View your storefront
        </Link>
        <Link href="/vendor/onboarding" className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4">
          Store setup and activation
        </Link>
      </div>
      <div className="mt-5">
        <StoreShare slug={menu.data.storeSlug} name={menu.data.storeName} />
      </div>
      <Tabs defaultValue="dishes" className="mt-4">
        <TabsList className="h-auto flex-wrap justify-start rounded-2xl">
          {TABS.map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="min-h-11 px-4 text-base" data-testid={`tab-${value}`}>{label}</TabsTrigger>
          ))}
          <TabsTrigger value="orders" className="min-h-11 px-4 text-base" data-testid="tab-orders">Orders</TabsTrigger>
          <TabsTrigger value="store" className="min-h-11 px-4 text-base" data-testid="tab-store">Store profile</TabsTrigger>
          <TabsTrigger value="analytics" className="min-h-11 px-4 text-base" data-testid="tab-analytics">Analytics</TabsTrigger>
        </TabsList>
        {TABS.map(([value, , Panel]) => (
          <TabsContent key={value} value={value} className="mt-6">
            <Panel menu={menu.data} />
          </TabsContent>
        ))}
        <TabsContent value="orders" className="mt-6">
          <VendorOrdersPanel />
        </TabsContent>
        <TabsContent value="store" className="mt-6">
          <StoreProfilePanel />
        </TabsContent>
        <TabsContent value="analytics" className="mt-6">
          <VendorAnalytics />
        </TabsContent>
      </Tabs>
    </div>
  );
}
