import { useQuery } from "@tanstack/react-query"
import { ListFilter } from "lucide-react"
import { useState } from "react"

import { DataTable, type Column } from "@/components/common/data-table"
import { FilterSelect } from "@/components/common/filter-select"
import { FilterTabs } from "@/components/common/filter-tabs"
import { MonoId } from "@/components/common/mono-id"
import { PageBody, PageHeader } from "@/components/common/page-header"
import { Panel, PanelHeader } from "@/components/common/panel"
import { QueryState } from "@/components/common/query-state"
import { StatCard, StatGrid } from "@/components/common/stat-card"
import { StatusPill } from "@/components/common/status-pill"
import { TablePagination } from "@/components/common/table-pagination"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { CancelOrderDialog } from "@/features/orders/components/cancel-order-dialog"
import { CashOrderDialog } from "@/features/orders/components/cash-order-dialog"
import { MarkDeliveredDialog } from "@/features/orders/components/mark-delivered-dialog"
import { OrderDetailDialog } from "@/features/orders/components/order-detail-dialog"
import {
  canAdminCancel,
  canMarkDelivered,
  canShip,
  hasShipment,
  orderNo,
  orderStage,
  paymentMethodLabel,
  STAGE_TABS,
  stagePill,
  type OrderStage,
} from "@/features/orders/labels"
import { deliverySla } from "@/features/orders/sla"
import { useAllOrders } from "@/features/orders/queries"
import type { ApiOrder } from "@/features/orders/types"
import { useReconcilePayments } from "@/features/payments/queries"
import { useProducts } from "@/features/products/queries"
import { getOrderTracking } from "@/features/shipping/api"
import { CreateShipmentDialog } from "@/features/shipping/components/create-shipment-dialog"
import { OrderTrackingSection } from "@/features/shipping/components/order-tracking-section"
import { mapLimit } from "@/lib/async"
import { downloadCsv } from "@/lib/csv"
import { formatDate, formatDateTime } from "@/lib/date"
import { formatCompactINR, formatINR, formatNumber } from "@/lib/format"
import { paiseToRupees } from "@/lib/money"

type Tab = "all" | OrderStage
const PAGE_SIZE = 15

const PAYMENT_OPTIONS = ["All", "Wallet", "Razorpay", "Cash"]
const PERIOD_OPTIONS = ["All", "Monthly", "Quarterly", "Financial year"]

/**
 * Start of the current period: Monthly = 1st of this month · Quarterly = this quarter
 * (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar) · Financial year = 1 April of the running FY. Null = all.
 */
function periodStart(option: string, now = new Date()): Date | null {
  const y = now.getFullYear()
  const m = now.getMonth()
  switch (option) {
    case "Monthly":
      return new Date(y, m, 1)
    case "Quarterly":
      return new Date(y, m - (m % 3), 1)
    case "Financial year":
      return m >= 3 ? new Date(y, 3, 1) : new Date(y - 1, 3, 1)
    default:
      return null
  }
}

function matchesPayment(o: ApiOrder, payment: string) {
  return payment === "All" || paymentMethodLabel[o.paymentMethod] === payment
}

function matchesPeriod(o: ApiOrder, period: string) {
  const from = periodStart(period)
  return !from || new Date(o.createdAt) >= from
}

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()
const sumRupees = (orders: ApiOrder[]) =>
  orders.reduce((sum, o) => sum + paiseToRupees(o.totalAmount), 0)

function matchesQuery(o: ApiOrder, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    orderNo(o.id).toLowerCase().includes(q) ||
    String(o.id) === q ||
    (o.user?.vedId.toLowerCase().includes(q) ?? false) ||
    (o.user?.name.toLowerCase().includes(q) ?? false) ||
    o.product.name.toLowerCase().includes(q)
  )
}

export function AdminOrdersPage() {
  const orders = useAllOrders()
  const products = useProducts()
  const reconcile = useReconcilePayments()
  const [tab, setTab] = useState<Tab>("all")
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<number | null>(null)
  // Filter button: payment method and current period — narrow the list, the counts and the export
  const [payment, setPayment] = useState("All")
  const [period, setPeriod] = useState("All")
  const activeFilters = Number(payment !== "All") + Number(period !== "All")

  const allOrders = orders.data ?? []
  const list = allOrders.filter((o) => matchesPayment(o, payment) && matchesPeriod(o, period))

  // "Confirmed" orders may already have a real AWB in Shiprocket if an earlier save was
  // interrupted (saved there, but our own order status never caught up). Check each one's
  // tracking — our own DB, same endpoint the tracking section already uses — and treat it as
  // Shipped the moment the page loads, instead of waiting for a manual Refresh.
  const confirmedIds = allOrders.filter((o) => orderStage(o) === "confirmed").map((o) => o.id)
  const shippedOverride = useQuery({
    queryKey: ["admin-orders", "shipped-override", confirmedIds],
    queryFn: async () => {
      const results = await mapLimit(confirmedIds, 6, async (id) => {
        try {
          const tracking = await getOrderTracking(id)
          return [id, tracking.awbCode] as const
        } catch {
          return [id, null] as const
        }
      })
      return new Map(results.filter(([, awb]) => !!awb))
    },
    enabled: confirmedIds.length > 0,
    staleTime: 5 * 60_000,
  })
  const awbByOrderId = shippedOverride.data ?? new Map<number, string | null>()

  const stageOf = (o: ApiOrder): OrderStage => {
    const stage = orderStage(o)
    return stage === "confirmed" && awbByOrderId.has(o.id) ? "shipped" : stage
  }

  const inStage = (stage: Tab) => list.filter((o) => stage === "all" || stageOf(o) === stage)
  const rows = inStage(tab).filter((o) => matchesQuery(o, query))
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const tabs = STAGE_TABS.map((t) => ({ ...t, label: `${t.label} ${inStage(t.value).length}` }))

  const paidToday = list.filter((o) => o.paymentStatus === "PAID" && isToday(o.createdAt))
  const awaiting = inStage("awaiting")
  const confirmed = inStage("confirmed")
  const refunded = inStage("refunded")

  const filterKey = `${tab}|${query}|${payment}|${period}`
  const [syncedKey, setSyncedKey] = useState(filterKey)
  if (filterKey !== syncedKey) {
    setSyncedKey(filterKey)
    setPage(1)
  }

  const columns: Column<ApiOrder>[] = [
    {
      key: "order",
      header: "Order",
      primary: true,
      cell: (r) => (
        <div>
          <MonoId tone="gold" className="text-[0.8125rem]">
            {orderNo(r.id)}
          </MonoId>
          <p className="text-[0.6875rem] text-muted-foreground">{formatDateTime(r.createdAt)}</p>
        </div>
      ),
    },
    {
      key: "partner",
      header: "Partner",
      cell: (r) => (
        <div>
          <p className="font-medium">{r.user?.name ?? "—"}</p>
          <MonoId tone="muted" className="text-[0.6875rem]">
            {r.user?.vedId}
          </MonoId>
        </div>
      ),
    },
    {
      key: "items",
      header: "Items",
      cell: (r) => (
        <span className="text-muted-foreground">
          {r.product.name} × {r.quantity}
        </span>
      ),
    },
    {
      key: "amount",
      header: "Amount",
      cell: (r) => <span className="font-mono">{formatINR(paiseToRupees(r.totalAmount))}</span>,
    },
    {
      key: "payment",
      header: "Payment",
      cell: (r) => (
        <span className="text-muted-foreground">{paymentMethodLabel[r.paymentMethod]}</span>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <StatusPill variant={stagePill[stageOf(r)].variant}>
          {stagePill[stageOf(r)].label}
        </StatusPill>
      ),
    },
    {
      key: "actions",
      header: "Action",
      actions: true,
      cell: (r) => (
        <div className="flex items-center justify-end gap-2">
          {canMarkDelivered(r) ? (
            <MarkDeliveredDialog
              orderId={r.id}
              trigger={
                <Button variant="quiet" size="sm">
                  By hand
                </Button>
              }
            />
          ) : null}
          <Button variant="quiet" size="sm" onClick={() => setOpenId(r.id)}>
            Details
          </Button>
        </div>
      ),
    },
  ]

  const exportCsv = () =>
    downloadCsv(
      `vedora-orders-${payment}-${period}.csv`.toLowerCase().replace(/\s+/g, "-"),
      [
        "Order",
        "Date",
        "VEDORA ID",
        "Partner",
        "Product",
        "Qty",
        "Amount (₹)",
        "BV",
        "Payment",
        "Status",
      ],
      rows.map((o) => [
        orderNo(o.id),
        formatDate(o.createdAt),
        o.user?.vedId ?? "",
        o.user?.name ?? "",
        o.product.name,
        o.quantity,
        paiseToRupees(o.totalAmount),
        o.bvTotal,
        paymentMethodLabel[o.paymentMethod],
        stagePill[stageOf(o)].label,
      ]),
    )

  return (
    <>
      <PageHeader
        title="Orders"
        subtitle="Processing within 24–48 business hours of payment · prepaid or cash"
        actions={
          <>
            <Input
              type="search"
              placeholder="Order, partner, product…"
              aria-label="Search orders"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full md:w-64"
            />
            <Button
              variant="outline"
              disabled={reconcile.isPending}
              onClick={() => reconcile.mutate()}
              title="Ask Razorpay about every order, top-up and Add Partner payment still pending after 10 minutes"
            >
              {reconcile.isPending ? "Checking…" : "Re-check pending payments"}
            </Button>
            <CashOrderDialog
              products={(products.data ?? [])
                .filter((p) => p.status === "ACTIVE")
                .map((p) => ({ id: p.id, name: p.name, priceRupees: paiseToRupees(p.salePrice) }))}
            />
          </>
        }
      />
      <PageBody>
        <StatGrid cols={5} className="[&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
          <StatCard
            label="Paid today"
            value={formatNumber(paidToday.length)}
            hint={`${formatCompactINR(sumRupees(paidToday))} collected`}
          />
          <StatCard
            label="Awaiting payment"
            value={formatNumber(awaiting.length)}
            onClick={() => setTab("awaiting")}
            highlight={tab === "awaiting"}
          />
          <StatCard
            label="Confirmed"
            value={formatNumber(confirmed.length)}
            hint="Paid · to dispatch"
            onClick={() => setTab("confirmed")}
            highlight={tab === "confirmed"}
          />
          <StatCard
            label="All orders"
            value={formatNumber(list.length)}
            onClick={() => setTab("all")}
          />
          <StatCard
            label="Refunded"
            value={formatNumber(refunded.length)}
            hint={refunded.length ? formatINR(sumRupees(refunded)) : undefined}
            onClick={() => setTab("refunded")}
            highlight={tab === "refunded"}
          />
        </StatGrid>

        <Panel>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <FilterTabs
              tabs={tabs}
              value={tab}
              onValueChange={(v) => setTab(v as Tab)}
              aria-label="Order status"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline">
                    <ListFilter aria-hidden />
                    {activeFilters ? `Filter · ${activeFilters}` : "Filter"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-64 space-y-3">
                  <FilterSelect
                    label="Payment"
                    options={PAYMENT_OPTIONS}
                    defaultValue={payment}
                    onValueChange={setPayment}
                    className="w-full"
                  />
                  <FilterSelect
                    label="Period"
                    options={PERIOD_OPTIONS}
                    defaultValue={period}
                    onValueChange={setPeriod}
                    className="w-full"
                  />
                  <Button
                    variant="quiet"
                    size="sm"
                    className="w-full"
                    disabled={!activeFilters}
                    onClick={() => {
                      setPayment("All")
                      setPeriod("All")
                    }}
                  >
                    Clear filters
                  </Button>
                </PopoverContent>
              </Popover>
              <Button variant="outline" disabled={rows.length === 0} onClick={exportCsv}>
                Export
              </Button>
            </div>
          </div>
          <QueryState query={orders} rows={6}>
            <DataTable
              columns={columns}
              rows={pageRows}
              getRowKey={(r) => r.id}
              emptyMessage={allOrders.length ? "No orders match." : "No orders yet."}
            />
            <TablePagination
              key={filterKey}
              summary={`Showing ${rows.length ? (page - 1) * PAGE_SIZE + 1 : 0}–${Math.min(page * PAGE_SIZE, rows.length)} of ${rows.length} order${rows.length === 1 ? "" : "s"}`}
              pages={Math.max(1, Math.ceil(rows.length / PAGE_SIZE))}
              onPageChange={setPage}
            />
          </QueryState>
        </Panel>

        <div className="grid gap-4 md:gap-5 lg:grid-cols-2">
          <Panel>
            <PanelHeader title="Delivery SLA by zone" />
            <ul>
              {deliverySla.map((z) => (
                <li
                  key={z.zone}
                  className="flex items-center justify-between gap-3 border-b border-border/70 py-3 text-[0.8125rem] first:pt-0 last:border-b-0"
                >
                  <span className="text-foreground/85">{z.zone}</span>
                  <span className="text-right text-xs font-medium text-gold-light">{z.sla}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[0.6875rem] text-muted-foreground">
              Up to 3 delivery attempts before return to warehouse
            </p>
          </Panel>

          <Panel>
            <p className="mb-3 eyebrow text-gold">Cancellation rules</p>
            <div className="space-y-3 text-[0.8125rem] leading-relaxed text-muted-foreground">
              <p>
                Partners can cancel only before dispatch. After dispatch the order moves to the
                return route. Cancelling a paid order refunds the full amount to the partner&apos;s
                wallet straight away and reverses the uplines&apos; commissions.
              </p>
              <p>
                Admin may cancel for stock unavailability, payment verification failure, incomplete
                address or suspected fraud — prepaid customers are refunded in full.
              </p>
            </div>
          </Panel>
        </div>
      </PageBody>

      <OrderDetailDialog
        orderId={openId}
        onClose={() => setOpenId(null)}
        showCommissions
        extra={(o) => (hasShipment(o) ? <OrderTrackingSection orderId={o.id} /> : null)}
        actions={(o) => (
          <>
            {canAdminCancel(o) ? (
              <CancelOrderDialog
                order={o}
                onCancelled={() => setOpenId(null)}
                trigger={
                  <Button variant="quiet">
                    {o.paymentStatus === "PAID" ? "Cancel & refund" : "Cancel order"}
                  </Button>
                }
              />
            ) : null}
            {canShip(o) ? (
              <CreateShipmentDialog
                orderId={o.id}
                orderLabel={orderNo(o.id)}
                trigger={
                  <Button>
                    {o.orderStatus === "PROCESSING" ? "Retry shipment" : "Ship order"}
                  </Button>
                }
              />
            ) : null}
          </>
        )}
      />
    </>
  )
}
