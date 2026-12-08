import { QUICK_RANGES, quickRange, type QuickRangeKey } from "@/components/admin/DateRangePresets";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Search, X, Download } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { AccessDenied } from "@/components/admin/AccessDenied";
import { PageShell, PageHeader } from "@/components/admin/PageShell";
import { PaymentRef } from "@/components/admin/PaymentRef";
import { SiteBadge, SiteSelect } from "@/components/admin/SiteBadge";
import { siteInfo, type SiteFilterValue } from "@/lib/sites";
import type { Application } from "@/lib/applications";
import { formatMoney, processingLabel, sumByCurrency, formatCurrencyTotals } from "@/lib/applications";

export const Route = createFileRoute("/_authenticated/payments")({
  head: () => ({ meta: [{ title: "Payments — Admin" }] }),
  component: PaymentsPage,
});

type Period = QuickRangeKey | "custom";

const PERIODS: { key: Period; label: string; sublabel: string }[] = [
  ...QUICK_RANGES.map(r => ({ key: r.key as Period, label: r.label, sublabel: r.description })),
  { key: "custom", label: "Custom Date Range", sublabel: "Pick dates" },
];

function inPeriod(d: Date, range: { from: string; to: string }): boolean {
  const k = localDateKey(d);
  return (range.from === "" || k >= range.from) && (range.to === "" || k <= range.to);
}

function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function PaymentsPage() {
  const { isSuperAdmin } = useAuth();
  return isSuperAdmin ? <PaymentsContent /> : <AccessDenied requiredRole="super admin" />;
}

function PaymentsContent() {
  const [apps, setApps] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<Period>("last_month");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const range = period === "custom" ? { from: customFrom, to: customTo } : quickRange(period);
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "standard" | "express">("all");
  const [site, setSite] = useState<SiteFilterValue>("all");

  useEffect(() => {
    let on = true;
    const load = async () => {
      const { data } = await supabase.from("applications").select("*").order("paid_at", { ascending: false, nullsFirst: false });
      if (on) { setApps((data ?? []) as Application[]); setLoading(false); }
    };
    load();
    const ch = supabase.channel("pay-apps")
      .on("postgres_changes", { event: "*", schema: "public", table: "applications" }, load)
      .subscribe();
    return () => { on = false; supabase.removeChannel(ch); };
  }, []);

  // Every total, list and refund on this page follows the selected website.
  const siteApps = useMemo(() => (site === "all" ? apps : apps.filter(a => a.source_site === site)), [apps, site]);

  // All paid, filtered by type + search
  const paidAll = useMemo(() => siteApps.filter(a => {
    if (!a.paid || !a.paid_at) return false;
    return (
      (typeFilter === "all" || a.processing_speed === typeFilter) &&
      (q === "" || `${a.full_name} ${a.reference} ${a.email} ${a.nationality}`.toLowerCase().includes(q.toLowerCase()))
    );
  }), [siteApps, typeFilter, q]);

  // Active period transactions (all paid, by paid_at)
  const activeItems = useMemo(() =>
    paidAll.filter(a => inPeriod(new Date(a.paid_at!), range)),
  [paidAll, range.from, range.to]);

  // Gross revenue for active period. Fees can be charged in more than one currency
  // (Option 1/3 = GBP, Option 2 = USD), so totals are grouped per currency rather
  // than summed together as one meaningless number.
  const activeGrossByCurrency = useMemo(() => sumByCurrency(activeItems, a => Number(a.fee), a => a.currency), [activeItems]);

  // Refunds processed in active period (by refund_processed_at)
  const activeRefunds = useMemo(() =>
    siteApps.filter(a =>
      a.refund_status === "refunded" &&
      a.refund_processed_at &&
      inPeriod(new Date(a.refund_processed_at), range)
    ),
  [siteApps, range.from, range.to]);

  const activeRefundByCurrency = useMemo(() =>
    sumByCurrency(activeRefunds, a => Number(a.refund_amount ?? a.fee), a => a.currency),
  [activeRefunds]);

  const activeNetByCurrency = useMemo(() => {
    const net = { ...activeGrossByCurrency };
    for (const [currency, amount] of Object.entries(activeRefundByCurrency)) net[currency] = (net[currency] ?? 0) - amount;
    return net;
  }, [activeGrossByCurrency, activeRefundByCurrency]);

  // All-time totals (independent of the selected period), refund-aware to stay
  // consistent with the period figures above.
  const allTimeGrossByCurrency = useMemo(() => sumByCurrency(paidAll, a => Number(a.fee), a => a.currency), [paidAll]);
  const allTimeRefunds = useMemo(() => siteApps.filter(a => a.refund_status === "refunded"), [siteApps]);
  const allTimeRefundByCurrency = useMemo(() =>
    sumByCurrency(allTimeRefunds, a => Number(a.refund_amount ?? a.fee), a => a.currency),
  [allTimeRefunds]);
  const allTimeNetByCurrency = useMemo(() => {
    const net = { ...allTimeGrossByCurrency };
    for (const [currency, amount] of Object.entries(allTimeRefundByCurrency)) net[currency] = (net[currency] ?? 0) - amount;
    return net;
  }, [allTimeGrossByCurrency, allTimeRefundByCurrency]);
  const hasAnyRefunds = Object.values(activeRefundByCurrency).some(v => v > 0);
  const hasAnyAllTimeRefunds = Object.values(allTimeRefundByCurrency).some(v => v > 0);

  // For "Last Week" and "Last Month" views, group by local date for the sub-grid
  const dateBuckets = useMemo(() => {
    if (period !== "last_week" && period !== "last_month") return [];
    const map = new Map<string, { label: string; count: number; totals: Record<string, number> }>();
    for (const a of activeItems) {
      const d = new Date(a.paid_at!);
      const key = localDateKey(d);
      const label = d.toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric" });
      const b = map.get(key) ?? { label, count: 0, totals: {} };
      b.count++; b.totals[a.currency] = (b.totals[a.currency] ?? 0) + Number(a.fee);
      map.set(key, b);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [activeItems, period]);

  // Pending refund requests
  const pendingRefunds = useMemo(() => siteApps.filter(a => a.refund_status === "requested"), [siteApps]);
  const [showRefundPanel, setShowRefundPanel] = useState(false);

  const exportCsv = () => {
    const rows: string[][] = [["Reference", "Website", "Payment ID", "Applicant", "Email", "Nationality", "Processing", "Amount", "Currency", "Paid at", "Refund Status", "Refund Amount", "Refund Processed At"]];
    activeItems.forEach(a => rows.push([
      a.reference, siteInfo(a.source_site).label, a.stripe_payment_intent_id ?? "", a.full_name, a.email, a.nationality, processingLabel(a), String(a.fee), a.currency, a.paid_at ?? "",
      a.refund_status ?? "", a.refund_amount != null ? String(a.refund_amount) : "", a.refund_processed_at ?? "",
    ]));
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a"); link.href = url; link.download = `payments-${period}.csv`; link.click();
    URL.revokeObjectURL(url);
  };

  const activePeriod = PERIODS.find(p => p.key === period)!;

  return (
    <PageShell>
      <PageHeader eyebrow="Finance · Reconciliation" title="Payments" />

      {/* Period selector dropdown (#28) */}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Period</label>
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value as Period)}
          className="rounded-sm border border-input bg-background px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-accent/40"
        >
          {PERIODS.map(p => (
            <option key={p.key} value={p.key}>{p.label} — {p.sublabel}</option>
          ))}
        </select>
        {period === "custom" && (
          <>
            <input type="date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} className="rounded-sm border border-input bg-background px-2 py-1.5 text-sm" />
            <span className="text-xs text-muted-foreground">to</span>
            <input type="date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} className="rounded-sm border border-input bg-background px-2 py-1.5 text-sm" />
          </>
        )}
      </div>

      {/* Summary row */}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-sm border border-border bg-card p-4 shadow-card">
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">All-time net revenue</div>
          <div className="mt-1 font-serif text-2xl text-foreground">{formatCurrencyTotals(allTimeNetByCurrency)}</div>
          {hasAnyAllTimeRefunds && (
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {formatCurrencyTotals(allTimeGrossByCurrency)} gross − {formatCurrencyTotals(allTimeRefundByCurrency)} refunded
            </div>
          )}
        </div>
        <div className="rounded-sm border border-border bg-card p-4 shadow-card">
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Period net revenue</div>
          <div className="mt-1 font-serif text-2xl text-foreground">{formatCurrencyTotals(activeNetByCurrency)}</div>
          {hasAnyRefunds && (
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {formatCurrencyTotals(activeGrossByCurrency)} gross − {formatCurrencyTotals(activeRefundByCurrency)} refunded
            </div>
          )}
        </div>
        <button
          onClick={() => setShowRefundPanel(v => !v)}
          className={`rounded-sm border p-4 shadow-card text-left transition-colors ${pendingRefunds.length > 0 ? "border-destructive/40 bg-destructive/5 hover:bg-destructive/10" : "border-border bg-card hover:bg-secondary/40"}`}
        >
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Refund requests</div>
          <div className={`mt-1 font-serif text-2xl ${pendingRefunds.length > 0 ? "text-destructive" : "text-foreground"}`}>{pendingRefunds.length}</div>
          {pendingRefunds.length > 0 && (
            <div className="mt-0.5 text-[11px] text-destructive/80 underline">{showRefundPanel ? "Hide summary ↑" : "View summary ↓"}</div>
          )}
        </button>
      </div>

      {/* Refund requests summary panel */}
      {showRefundPanel && pendingRefunds.length > 0 && (
        <div className="mt-3 overflow-hidden rounded-sm border border-destructive/30 bg-destructive/5 shadow-card">
          <div className="border-b border-destructive/20 px-5 py-3 text-[10px] uppercase tracking-[0.2em] text-destructive">
            Pending refund requests ({pendingRefunds.length})
          </div>
          <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="border-b border-destructive/20 text-[10px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-5 py-2 text-left font-medium">Reference</th>
                <th className="px-5 py-2 text-left font-medium">Applicant</th>
                <th className="px-5 py-2 text-right font-medium">Amount</th>
                <th className="px-5 py-2 text-left font-medium">Reason</th>
                <th className="px-5 py-2 text-left font-medium">Requested</th>
                <th className="px-5 py-2 text-left font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {pendingRefunds.map(a => (
                <tr key={a.id} className="border-b border-destructive/10 last:border-0">
                  <td className="px-5 py-3">
                    <Link to="/applications/$id" params={{ id: a.id }} className="font-mono text-xs text-primary hover:text-accent">{a.reference}</Link>
                    <div className="mt-1"><SiteBadge site={a.source_site} /></div>
                  </td>
                  <td className="max-w-[140px] truncate px-5 py-3 text-foreground">{a.full_name}</td>
                  <td className="px-5 py-3 text-right font-medium">{formatMoney(Number(a.refund_amount ?? a.fee), a.currency)}</td>
                  <td className="max-w-[200px] truncate px-5 py-3 text-xs text-muted-foreground">{a.refund_reason ?? "—"}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground">
                    {a.refund_requested_at ? new Date(a.refund_requested_at).toLocaleDateString() : "—"}
                  </td>
                  <td className="px-5 py-3">
                    <Link to="/applications/$id" params={{ id: a.id }} className="inline-flex items-center rounded-sm border border-destructive/40 bg-destructive/10 px-2 py-1 text-[10px] uppercase tracking-wider text-destructive hover:bg-destructive/20">
                      Review →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="mt-5 rounded-sm border border-border bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-1 basis-full items-center gap-2 rounded-sm border border-input bg-background px-3 py-2 text-sm sm:basis-auto sm:flex-none sm:py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, reference, email…" className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/70 sm:w-56" />
          </div>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
            className="rounded-sm border border-input bg-background px-3 py-1.5 text-sm">
            <option value="all">All types</option>
            <option value="standard">Standard</option>
            <option value="express">Express</option>
          </select>
          <SiteSelect value={site} onChange={setSite} />
          {(q || typeFilter !== "all" || site !== "all") && (
            <button onClick={() => { setQ(""); setTypeFilter("all"); setSite("all"); }}
              className="inline-flex items-center gap-1 rounded-sm border border-border px-2.5 py-1 text-[11px] uppercase tracking-wider text-muted-foreground hover:border-destructive hover:text-destructive">
              <X className="h-3 w-3" /> Clear
            </button>
          )}
        </div>
      </div>

      {/* Daily breakdown grid for last7 / last30 */}
      {dateBuckets.length > 0 && (
        <div className="mt-4 grid gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {dateBuckets.map(([key, b]) => (
            <div key={key} className="rounded-sm border border-border bg-card p-3 shadow-card">
              <div className="text-[10px] uppercase tracking-[0.15em] text-muted-foreground">{b.label}</div>
              <div className="mt-1 font-serif text-base text-accent">{formatCurrencyTotals(b.totals)}</div>
              <div className="text-xs text-muted-foreground">{b.count} txn</div>
            </div>
          ))}
        </div>
      )}

      {/* Transaction table */}
      <div className="mt-5 overflow-hidden rounded-sm border border-border bg-card shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-6">
          <div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              Transactions · {activePeriod.label}
            </div>
            <div className="font-serif text-lg text-foreground">
              {activeItems.length} settled · {formatCurrencyTotals(activeGrossByCurrency)} gross
              {hasAnyRefunds && <span className="ml-2 text-sm text-destructive">− {formatCurrencyTotals(activeRefundByCurrency)} refunded = {formatCurrencyTotals(activeNetByCurrency)} net</span>}
            </div>
          </div>
          <button onClick={exportCsv} disabled={activeItems.length === 0}
            className="inline-flex items-center gap-1.5 rounded-sm border border-border px-3 py-1.5 text-[11px] uppercase tracking-[0.18em] text-foreground hover:border-accent disabled:opacity-40">
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-border bg-secondary/50 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-6 py-3 text-left font-medium">Reference</th>
                <th className="px-6 py-3 text-left font-medium">Applicant</th>
                <th className="px-6 py-3 text-left font-medium">Payment ID</th>
                <th className="px-6 py-3 text-left font-medium">Type</th>
                <th className="px-6 py-3 text-right font-medium">Amount</th>
                <th className="px-6 py-3 text-left font-medium">Paid at</th>
                <th className="px-6 py-3 text-left font-medium">Refund</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={7} className="px-6 py-10 text-center text-sm text-muted-foreground">Loading…</td></tr>
              )}
              {!loading && activeItems.length === 0 && (
                <tr><td colSpan={7} className="px-6 py-10 text-center text-sm text-muted-foreground">No transactions in this period.</td></tr>
              )}
              {activeItems.map(a => (
                <tr key={a.id} className="border-b border-border last:border-0 hover:bg-secondary/40">
                  <td className="px-6 py-4">
                    <Link to="/applications/$id" params={{ id: a.id }} className="font-mono text-xs text-primary hover:text-accent">{a.reference}</Link>
                  </td>
                  <td className="max-w-[180px] truncate px-6 py-4 text-foreground">{a.full_name}</td>
                  <td className="max-w-[230px] px-6 py-4"><PaymentRef paymentIntentId={a.stripe_payment_intent_id} compact /></td>
                  <td className="px-6 py-4 text-xs uppercase">{processingLabel(a)}</td>
                  <td className="px-6 py-4 text-right font-medium">{formatMoney(Number(a.fee), a.currency)}</td>
                  <td className="whitespace-nowrap px-6 py-4 text-xs text-muted-foreground">
                    {a.paid_at ? new Date(a.paid_at).toLocaleString() : "—"}
                  </td>
                  <td className="px-6 py-4">
                    {a.refund_status ? (
                      <span className={`inline-flex rounded-sm px-2 py-0.5 text-[10px] uppercase tracking-wider font-medium ${
                        a.refund_status === "refunded" ? "bg-success/15 text-success" :
                        a.refund_status === "approved"  ? "bg-accent/15 text-accent" :
                        a.refund_status === "rejected"  ? "bg-destructive/10 text-destructive" :
                        "bg-warning/20 text-foreground"
                      }`}>
                        {a.refund_status}
                        {a.refund_amount ? ` · ${formatMoney(Number(a.refund_amount), a.currency)}` : ""}
                      </span>
                    ) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
            {activeItems.length > 0 && (
              <tfoot>
                <tr className="bg-secondary/40">
                  <td colSpan={4} className="px-6 py-3 text-[11px] uppercase tracking-wider text-muted-foreground">Gross total</td>
                  <td className="px-6 py-3 text-right font-serif text-accent">{formatCurrencyTotals(activeGrossByCurrency)}</td>
                  <td colSpan={2} />
                </tr>
                <tr className="bg-destructive/5">
                  <td colSpan={4} className="px-6 py-3 text-[11px] uppercase tracking-wider text-muted-foreground">Refunds (this period)</td>
                  <td className="px-6 py-3 text-right font-serif text-destructive">− {formatCurrencyTotals(activeRefundByCurrency)}</td>
                  <td colSpan={2} />
                </tr>
                <tr className="bg-secondary/60 font-medium">
                  <td colSpan={4} className="px-6 py-3 text-[11px] uppercase tracking-wider text-muted-foreground">Net revenue</td>
                  <td className="px-6 py-3 text-right font-serif text-foreground">{formatCurrencyTotals(activeNetByCurrency)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </PageShell>
  );
}
