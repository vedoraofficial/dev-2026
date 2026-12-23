import { Loader2 } from "lucide-react"
import type { ComponentType } from "react"
import { createBrowserRouter, Navigate, useSearchParams, type RouteObject } from "react-router-dom"

import { ROUTES } from "@/app/routes"
import { RouteError } from "@/components/common/route-error"
import { AdminLayout } from "@/layouts/admin-layout"
import { AuthLayout } from "@/layouts/auth-layout"
import { PartnerLayout } from "@/layouts/partner-layout"
import { ROUTES as SITE_ROUTES } from "@/website/app/routes"
import { SiteLayout } from "@/website/layouts/site-layout"

/** Shown for the instant a lazy page's chunk is still downloading. */
function RouteLoading() {
  return (
    <div className="grid min-h-[60svh] place-items-center">
      <Loader2 className="size-6 animate-spin text-gold" aria-label="Loading" />
    </div>
  )
}

function WalletRedirect() {
  const [searchParams] = useSearchParams()
  const merchantOrderId = searchParams.get("merchantOrderId") || searchParams.get("orderId")
  if (merchantOrderId) {
    return <Navigate to={`${ROUTES.paymentStatus}?${searchParams.toString()}`} replace />
  }
  return <Navigate to={ROUTES.partner.wallet} replace />
}

function OrdersRedirect() {
  const [searchParams] = useSearchParams()
  const merchantOrderId = searchParams.get("merchantOrderId") || searchParams.get("orderId")
  if (merchantOrderId) {
    return <Navigate to={`${ROUTES.paymentStatus}?${searchParams.toString()}`} replace />
  }
  return <Navigate to={ROUTES.partner.orders} replace />
}

/** Pages are lazy-loaded so each screen is its own chunk. `name` is the page's exported component. */
const page = (load: () => Promise<Record<string, unknown>>, name: string): RouteObject => ({
  lazy: async () => ({ Component: (await load())[name] as ComponentType }),
  HydrateFallback: RouteLoading,
})

export const router = createBrowserRouter([
  // Portal branch: opening the site directly ("/") goes to /login, not the marketing home page.
  // The other website pages (about, products, register, contact...) still work by direct URL.
  { path: SITE_ROUTES.home, element: <Navigate to={ROUTES.login} replace /> },
  // Public website (static, src/website) — reachable by direct URL; "Partner Login" goes to /login.
  {
    element: <SiteLayout />,
    ErrorBoundary: RouteError,
    children: [
      { path: SITE_ROUTES.about, ...page(() => import("@/website/pages/about-page"), "AboutPage") },
      {
        path: SITE_ROUTES.products,
        ...page(() => import("@/website/pages/products-page"), "ProductsPage"),
      },
      {
        path: SITE_ROUTES.register,
        ...page(() => import("@/website/pages/register-page"), "RegisterPage"),
      },
      // The Business Opportunity page is hidden — its old link opens registration.
      {
        path: SITE_ROUTES.oldBusiness,
        element: <Navigate to={SITE_ROUTES.register} replace />,
      },
      {
        path: SITE_ROUTES.contact,
        ...page(() => import("@/website/pages/contact-page"), "ContactPage"),
      },
      {
        path: SITE_ROUTES.privacy,
        ...page(() => import("@/website/pages/privacy-page"), "PrivacyPage"),
      },
      {
        path: SITE_ROUTES.cancellation,
        ...page(() => import("@/website/pages/cancellation-page"), "CancellationPage"),
      },
    ],
  },
  { path: "/wallet", element: <WalletRedirect />, ErrorBoundary: RouteError },
  { path: "/orders", element: <OrdersRedirect />, ErrorBoundary: RouteError },
  { path: "/dashboard", element: <Navigate to={ROUTES.partner.dashboard} replace /> },
  {
    element: <AuthLayout />,
    ErrorBoundary: RouteError,
    children: [
      { path: ROUTES.login, ...page(() => import("@/pages/auth/login-page"), "LoginPage") },
      {
        path: ROUTES.forgotPassword,
        ...page(() => import("@/pages/auth/forgot-password-page"), "ForgotPasswordPage"),
      },
      // Referral link — public, no sign-in needed.
      { path: `${ROUTES.join}/:ref`, ...page(() => import("@/pages/auth/join-page"), "JoinPage") },
      { path: ROUTES.join, ...page(() => import("@/pages/auth/join-page"), "JoinPage") },
      // Parcel tracking by AWB — public, no sign-in needed.
      {
        path: `${ROUTES.track}/:awb`,
        ...page(() => import("@/pages/auth/track-page"), "TrackPage"),
      },
      { path: ROUTES.track, ...page(() => import("@/pages/auth/track-page"), "TrackPage") },
      // Old separate admin sign-in link — everyone signs in at /login now.
      { path: ROUTES.adminLogin, element: <Navigate to={ROUTES.login} replace /> },
    ],
  },
  {
    path: ROUTES.admin.root,
    element: <AdminLayout />,
    ErrorBoundary: RouteError,
    children: [
      { index: true, element: <Navigate to={ROUTES.admin.overview} replace /> },
      {
        path: "overview",
        ...page(() => import("@/pages/admin/overview-page"), "AdminOverviewPage"),
      },
      {
        path: "partners",
        ...page(() => import("@/pages/admin/partners-page"), "AdminPartnersPage"),
      },
      {
        path: "founders",
        ...page(() => import("@/pages/admin/founders-page"), "AdminFoundersPage"),
      },
      {
        path: "genealogy",
        ...page(() => import("@/pages/admin/genealogy-page"), "AdminGenealogyPage"),
      },
      {
        path: "products",
        ...page(() => import("@/pages/admin/products-page"), "AdminProductsPage"),
      },
      { path: "stock", ...page(() => import("@/pages/admin/stock-page"), "AdminStockPage") },
      {
        path: "enquiries",
        ...page(() => import("@/pages/admin/enquiries-page"), "AdminEnquiriesPage"),
      },
      { path: "orders", ...page(() => import("@/pages/admin/orders-page"), "AdminOrdersPage") },
      { path: "wallet", ...page(() => import("@/pages/admin/wallet-page"), "AdminWalletPage") },
      {
        path: "withdrawals",
        ...page(() => import("@/pages/admin/withdrawals-page"), "AdminWithdrawalsPage"),
      },
      {
        path: "income-reports",
        ...page(() => import("@/pages/admin/income-reports-page"), "AdminIncomeReportsPage"),
      },
      {
        path: "transactions",
        ...page(() => import("@/pages/admin/transactions-page"), "AdminTransactionsPage"),
      },
      {
        path: "settings",
        ...page(() => import("@/pages/admin/settings-page"), "AdminSettingsPage"),
      },
      { path: "profile", ...page(() => import("@/pages/admin/profile-page"), "AdminProfilePage") },
    ],
  },
  {
    path: ROUTES.partner.root,
    element: <PartnerLayout />,
    ErrorBoundary: RouteError,
    children: [
      { index: true, element: <Navigate to={ROUTES.partner.dashboard} replace /> },
      {
        path: "dashboard",
        ...page(() => import("@/pages/partner/dashboard-page"), "PartnerDashboardPage"),
      },
      {
        path: "genealogy",
        ...page(() => import("@/pages/partner/genealogy-page"), "PartnerGenealogyPage"),
      },
      {
        path: "manual-placement",
        ...page(
          () => import("@/pages/partner/manual-placement-page"),
          "PartnerManualPlacementPage",
        ),
      },
      { path: "team", ...page(() => import("@/pages/partner/team-page"), "PartnerTeamPage") },
      { path: "wallet", ...page(() => import("@/pages/partner/wallet-page"), "PartnerWalletPage") },
      {
        path: "srp-wallet",
        ...page(() => import("@/pages/partner/srp-wallet-page"), "PartnerSrpWalletPage"),
      },
      {
        path: "income-reports",
        ...page(() => import("@/pages/partner/income-reports-page"), "PartnerIncomeReportsPage"),
      },
      {
        path: "products",
        ...page(() => import("@/pages/partner/products-page"), "PartnerProductsPage"),
      },
      { path: "orders", ...page(() => import("@/pages/partner/orders-page"), "PartnerOrdersPage") },
      {
        path: "profile",
        ...page(() => import("@/pages/partner/profile-page"), "PartnerProfilePage"),
      },
      {
        path: "policies",
        ...page(() => import("@/pages/partner/policies-page"), "PartnerPoliciesPage"),
      },
      {
        path: "settings",
        ...page(() => import("@/pages/partner/settings-page"), "PartnerSettingsPage"),
      },
    ],
  },
  {
    // Outside /partner for standalone payment return verification, but inside the partner shell.
    element: <PartnerLayout />,
    ErrorBoundary: RouteError,
    children: [
      {
        path: ROUTES.paymentStatus,
        ...page(() => import("@/pages/partner/payment-status-page"), "PaymentStatusPage"),
      },
    ],
  },
])
