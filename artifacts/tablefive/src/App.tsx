import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { ClerkProvider, SignIn, SignUp, useClerk } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { shadcn } from "@clerk/themes";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Route, Switch, useLocation, Router as WouterRouter } from "wouter";
import { ErrorBoundary } from "@/components/error-boundary";
import { Layout } from "@/components/layout";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { assetUrl } from "@/lib/format";
import { useTitle } from "@/hooks/use-session";

const AccountPage = lazy(() => import("@/pages/account"));
const AdminPage = lazy(() => import("@/pages/admin"));
const CartPage = lazy(() => import("@/pages/cart"));
const CheckoutPage = lazy(() => import("@/pages/checkout"));
const GroupCartPage = lazy(() => import("@/pages/group-cart"));
const ExplorePage = lazy(() => import("@/pages/explore"));
const HomePage = lazy(() => import("@/pages/home"));
const NotFound = lazy(() => import("@/pages/not-found"));
const OrdersPage = lazy(() => import("@/pages/orders"));
const OrderTicketPage = lazy(() => import("@/pages/order-ticket"));
const ProductPage = lazy(() => import("@/pages/product"));
const VendorInfoPage = lazy(() => import("@/pages/vendor-info"));
const VendorOnboardingPage = lazy(() => import("@/pages/vendor-onboarding"));
const VendorMenuPage = lazy(() => import("@/pages/vendor-menu"));
const VendorStorefrontPage = lazy(() => import("@/pages/vendor-storefront"));

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});

// Resolves the key from the hostname so one build serves multiple Clerk domains.
const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

// Empty in dev, set automatically in production.
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

// Clerk passes full paths, but wouter's setLocation prepends the base.
function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

if (!clerkPubKey) {
  throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY in .env file");
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo-mark.png`,
  },
  variables: {
    colorPrimary: "hsl(16 82% 42%)",
    colorForeground: "hsl(212 37% 14%)",
    colorMutedForeground: "hsl(212 13% 38%)",
    colorDanger: "hsl(356 68% 44%)",
    colorBackground: "hsl(45 33% 96%)",
    colorInput: "hsl(45 60% 99%)",
    colorInputForeground: "hsl(212 37% 14%)",
    colorNeutral: "hsl(212 37% 14%)",
    fontFamily: "'Hanken Grotesk', sans-serif",
    borderRadius: "0.875rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "bg-background !shadow-none !border-0 rounded-2xl w-[440px] max-w-full overflow-hidden",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "!font-display !text-4xl !font-extrabold !leading-none !tracking-tight text-foreground",
    headerSubtitle: "!text-base text-muted-foreground",
    socialButtonsBlockButtonText: "font-semibold text-foreground",
    formFieldLabel: "font-semibold text-foreground",
    footerActionLink: "font-semibold text-primary",
    footerActionText: "text-muted-foreground",
    dividerText: "text-muted-foreground",
    identityPreviewEditButton: "text-primary",
    formFieldSuccessText: "text-foreground",
    alertText: "text-foreground",
    logoBox: "!h-24 justify-center",
    logoImage: "!h-24 !w-auto mix-blend-multiply",
    socialButtonsBlockButton: "min-h-11 border border-input bg-card",
    formButtonPrimary: "min-h-12 !rounded-full bg-primary text-base font-semibold text-primary-foreground",
    formFieldInput: "min-h-11 border border-input bg-card text-base text-foreground",
    footerAction: "justify-center",
    dividerLine: "bg-border",
    alert: "border border-destructive/40 bg-destructive/10",
    otpCodeFieldInput: "border border-input bg-card text-foreground",
    formFieldRow: "gap-3",
    main: "gap-6",
  },
};

function AuthScreen({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-[100dvh] bg-background lg:grid-cols-[1fr_1.1fr]">
      <main className="flex items-center justify-center px-4 py-8">{children}</main>
      <div className="relative hidden overflow-hidden rounded-l-[50%_22%] bg-ink pl-3 lg:block">
        <img src={assetUrl("/art/shared-table.jpg")} alt="" className="size-full rounded-l-[50%_22%] object-cover" />
      </div>
    </div>
  );
}

function SignInPage() {
  useTitle("Sign in");
  return (
    <AuthScreen>
      <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
    </AuthScreen>
  );
}

function SignUpPage() {
  useTitle("Create your account");
  return (
    <AuthScreen>
      <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
    </AuthScreen>
  );
}

// Clears cached data when the signed-in user changes.
function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const client = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        client.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, client]);

  return null;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [location]);
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function PageLoading() {
  return <main className="shell pt-10" role="status" aria-label="Loading page"><div className="h-12 w-56 animate-pulse rounded-xl bg-secondary" /><div className="mt-8 h-64 animate-pulse rounded-3xl bg-secondary" /></main>;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: { start: { title: "Welcome back", subtitle: "Your seat at the table is still warm." } },
        signUp: { start: { title: "Save your seat", subtitle: "Create your TableFive account." } },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <TooltipProvider>
          <Layout>
            <RoutedErrorBoundary>
              <Suspense fallback={<PageLoading />}>
                <Switch>
                  <Route path="/" component={HomePage} />
                  <Route path="/explore" component={ExplorePage} />
                  <Route path="/vendors/:slug" component={VendorStorefrontPage} />
                  <Route path="/products/:id" component={ProductPage} />
                  <Route path="/sign-in/*?" component={SignInPage} />
                  <Route path="/sign-up/*?" component={SignUpPage} />
                  <Route path="/account" component={AccountPage} />
                  <Route path="/cart" component={CartPage} />
                  <Route path="/checkout" component={CheckoutPage} />
                  <Route path="/group-cart" component={GroupCartPage} />
                  <Route path="/orders/:id" component={OrderTicketPage} />
                  <Route path="/orders" component={OrdersPage} />
                  <Route path="/vendor" component={VendorInfoPage} />
                  <Route path="/vendor/onboarding" component={VendorOnboardingPage} />
                  <Route path="/vendor/menu" component={VendorMenuPage} />
                  <Route path="/admin" component={AdminPage} />
                  <Route component={NotFound} />
                </Switch>
              </Suspense>
            </RoutedErrorBoundary>
          </Layout>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}

export default App;
