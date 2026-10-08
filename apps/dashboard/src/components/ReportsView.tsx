"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useHasPermission } from "@/components/CurrentUserProvider";
import { ReportChart } from "@/components/ReportChart";
import {
  PERIODS,
  TONE_LABEL,
  availabilityTone,
  costCsv,
  downloadCsv,
  formatDurationShort,
  formatMoney,
  formatMs,
  formatPct,
  summaryCsv,
  trendText,
  type ApplicationReport,
  type AvailabilityReport,
  type CostReport,
  type CostServer,
  type ReportSummary,
  type ServerCapacity,
  type Tone,
} from "@/lib/reports";
import styles from "./reports.module.css";

type Tab = "overview" | "availability" | "capacity" | "cost";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "availability", label: "Availability" },
  { id: "capacity", label: "Capacity" },
  { id: "cost", label: "Cost" },
];

function isTab(v: string | null): v is Tab {
  return TABS.some((t) => t.id === v);
}

interface Fetched<T> {
  data: T | null;
  error: boolean;
  loading: boolean;
  reload: () => void;
}

function useReport<T>(path: string | null): Fetched<T> {
  const [state, setState] = useState<{ data: T | null; error: boolean; loading: boolean }>({
    data: null,
    error: false,
    loading: path !== null,
  });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (path === null) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: false }));
    (async () => {
      try {
        const res = await apiFetch(path);
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as T;
        if (!cancelled) setState({ data: body, error: false, loading: false });
      } catch {
        if (!cancelled) setState({ data: null, error: true, loading: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [path, nonce]);

  const loading = path !== null && (state.loading || (!state.data && !state.error));
  return { ...state, loading, reload: () => setNonce((n) => n + 1) };
}

function Loading() {
  return (
    <div role="status" aria-live="polite">
      <span className="healer-visually-hidden">Loading report…</span>
      <div className={styles.skeleton} aria-hidden="true" />
      <div className={styles.skeleton} aria-hidden="true" />
      <div className={styles.skeleton} aria-hidden="true" />
    </div>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="healer-error" role="alert">
      Could not load report.{" "}
      <button type="button" className="healer-btn-secondary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

function ToneMark({ tone }: { tone: Tone }) {
  const glyph = tone === "good" ? "●" : tone === "warn" ? "▲" : tone === "bad" ? "■" : "○";
  const cls =
    tone === "good"
      ? styles.good
      : tone === "warn"
        ? styles.warn
        : tone === "bad"
          ? styles.bad
          : "";
  return (
    <span className={cls}>
      <span aria-hidden="true">{glyph}</span>
      <span className="healer-visually-hidden">{TONE_LABEL[tone]}</span>
    </span>
  );
}

function Stat({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: string;
  tone?: Tone;
}) {
  return (
    <div className={styles.stat} role="group" aria-label={label}>
      <p className={styles.statLabel}>{label}</p>
      <p className={styles.statValue}>
        {tone && <ToneMark tone={tone} />} {value}
      </p>
      {note && <p className={styles.statNote}>{note}</p>}
    </div>
  );
}

// --- Overview -------------------------------------------------------------

type SortKey = "name" | "availability_pct" | "incidents" | "mttr_seconds" | "failed_deployments";

function Overview({ summary }: { summary: ReportSummary }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const { incidents: inc, deployments: dep, approvals: apr } = summary;

  const rows = useMemo(() => {
    const list = [...summary.applications];
    list.sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === "string" && typeof bv === "string") return av.localeCompare(bv) * sort.dir;
      return ((av as number) - (bv as number)) * sort.dir;
    });
    return list;
  }, [summary.applications, sort]);

  const noData =
    summary.applications.length === 0 || summary.applications.every((a) => a.checks === 0);

  function header(key: SortKey, label: string, numeric = false) {
    const active = sort.key === key;
    return (
      <th
        scope="col"
        className={numeric ? styles.num : undefined}
        aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
      >
        <button
          type="button"
          className={styles.sortButton}
          onClick={() => setSort({ key, dir: active && sort.dir === 1 ? -1 : 1 })}
        >
          {label}
          <span aria-hidden="true">{active ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</span>
        </button>
      </th>
    );
  }

  return (
    <>
      <div className={styles.stats}>
        <Stat
          label="Availability"
          value={formatPct(summary.overall_availability_pct)}
          tone={availabilityTone(summary.overall_availability_pct)}
          note="Share of health checks that passed"
        />
        <Stat
          label="Incidents"
          value={String(inc.total)}
          note={`${inc.open} open · ${inc.by_severity.critical} critical`}
        />
        <Stat
          label="Avg time to recover"
          value={formatDurationShort(inc.mttr_seconds)}
          note={`Longest ${formatDurationShort(inc.longest_seconds)}`}
        />
        <Stat
          label="Auto-recovery rate"
          value={formatPct(inc.auto_recovery_rate_pct, 0)}
          note={`${inc.auto_recovered} of ${inc.resolved} resolved`}
        />
        <Stat
          label="Deployments"
          value={String(dep.total)}
          note={`${formatPct(dep.failure_rate_pct, 1)} failed · avg ${formatDurationShort(dep.avg_duration_seconds)}`}
        />
        <Stat
          label="Approval wait"
          value={formatDurationShort(apr.avg_wait_seconds)}
          note={`${apr.total} requests`}
        />
      </div>

      <section className={styles.section} aria-labelledby="reports-apps-h">
        <div className={styles.sectionHead}>
          <h2 id="reports-apps-h">Applications</h2>
          <button
            type="button"
            className="healer-btn-secondary"
            disabled={summary.applications.length === 0}
            onClick={() => downloadCsv("healer-report.csv", summaryCsv(summary))}
          >
            Download CSV
          </button>
        </div>
        {noData ? (
          <div className="healer-empty-state">
            No health checks recorded yet — numbers appear once applications are deployed and
            monitored.
          </div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="healer-visually-hidden">
                Per-application availability, incidents and deployments
              </caption>
              <thead>
                <tr>
                  {header("name", "Application")}
                  {header("availability_pct", "Availability")}
                  {header("incidents", "Incidents", true)}
                  {header("mttr_seconds", "Avg recovery", true)}
                  {header("failed_deployments", "Failed deploys", true)}
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <ApplicationRow key={a.id} app={a} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function ApplicationRow({ app }: { app: ApplicationReport }) {
  const tone = availabilityTone(app.availability_pct);
  const width = Math.max(0, Math.min(100, app.availability_pct ?? 0));
  return (
    <tr>
      <th scope="row">{app.name}</th>
      <td>
        <div className={styles.availCell}>
          <ToneMark tone={tone} />
          <span>{formatPct(app.availability_pct)}</span>
          {app.availability_pct !== null && (
            <span className={styles.barTrack} aria-hidden="true">
              <span className={styles.barFill} style={{ width: `${width}%` }} />
            </span>
          )}
        </div>
      </td>
      <td className={styles.num}>
        {app.incidents}
        {app.open_incidents > 0 ? ` (${app.open_incidents} open)` : ""}
      </td>
      <td className={styles.num}>{formatDurationShort(app.mttr_seconds)}</td>
      <td className={styles.num}>
        {app.failed_deployments} / {app.deployments}
      </td>
    </tr>
  );
}

// --- Availability ---------------------------------------------------------

function AvailabilityTab({ days, summary }: { days: number; summary: ReportSummary | null }) {
  const report = useReport<AvailabilityReport>(`/reports/availability?days=${days}`);
  if (report.loading) return <Loading />;
  if (report.error || !report.data) return <LoadError onRetry={report.reload} />;

  const names = new Map((summary?.applications ?? []).map((a) => [a.id, a.name]));
  const entries = Object.entries(report.data);
  if (entries.length === 0) {
    return (
      <div className="healer-empty-state">
        No health checks recorded yet — numbers appear once applications are deployed and monitored.
      </div>
    );
  }

  return (
    <div className={styles.rows}>
      {entries.map(([id, e]) => {
        const name = names.get(id) ?? id;
        const known = e.series
          .map((d) => d.availability_pct)
          .filter((v): v is number => v !== null);
        const low = known.length && Math.min(...known) >= 95 ? 95 : 0;
        return (
          <div key={id} className={styles.rowCard}>
            <div>
              <h3>{name}</h3>
              <p className={styles.meta}>
                <ToneMark tone={availabilityTone(e.availability_pct)} />{" "}
                {formatPct(e.availability_pct)} available
              </p>
              <p className={styles.meta}>
                {e.checks} checks · avg response {formatMs(e.avg_response_ms)}
              </p>
            </div>
            <ReportChart
              title={`Daily availability for ${name}`}
              series={e.series.map((d) => ({ label: d.day, value: d.availability_pct }))}
              unit="%"
              domain={[low, 100]}
              kind="bar"
              color="var(--healer-info)"
              digits={low ? 1 : 0}
            />
          </div>
        );
      })}
    </div>
  );
}

// --- Capacity -------------------------------------------------------------

function CapacityTab({ days }: { days: number }) {
  const report = useReport<ServerCapacity[]>(`/reports/capacity?days=${days}`);
  if (report.loading) return <Loading />;
  if (report.error || !report.data) return <LoadError onRetry={report.reload} />;
  if (report.data.length === 0) {
    return (
      <div className="healer-empty-state">
        No server metrics recorded yet — capacity trends appear once servers report in.
      </div>
    );
  }
  return (
    <div className={styles.rows}>
      {report.data.map((s) => {
        const charts: { key: "cpu" | "memory" | "disk"; label: string }[] = [
          { key: "cpu", label: "CPU" },
          { key: "memory", label: "Memory" },
          { key: "disk", label: "Disk" },
        ];
        return (
          <section key={s.server_id} className={styles.rowCard} style={{ display: "block" }}>
            <h3 style={{ marginTop: 0 }}>{s.name}</h3>
            <div className={styles.chartGrid}>
              {charts.map((c) => (
                <div key={c.key}>
                  <p className={styles.chartTitle}>
                    {c.label}
                    {s.latest?.[`${c.key}_avg`] != null
                      ? ` — latest ${s.latest[`${c.key}_avg`]!.toFixed(1)}%`
                      : ""}
                  </p>
                  <ReportChart
                    title={`${c.label} usage for ${s.name}`}
                    series={s.series.map((d) => ({ label: d.day, value: d[`${c.key}_avg`] }))}
                    markers={s.series.map((d) => ({ label: d.day, value: d[`${c.key}_max`] }))}
                    markersLabel="max"
                    unit="%"
                    domain={[0, 100]}
                    kind="line"
                    digits={0}
                  />
                </div>
              ))}
            </div>
            <ul className={styles.trends}>
              <li>{trendText("CPU", s.cpu_trend_per_day)}</li>
              <li>{trendText("Memory", s.memory_trend_per_day)}</li>
              <li>{trendText("Disk", s.disk_trend_per_day, s.disk_days_to_full)}</li>
            </ul>
            {s.warnings.map((w, i) => (
              <div key={i} className={styles.alert} role="alert">
                {w}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

// --- Cost -----------------------------------------------------------------

function CostDialog({
  server,
  defaultCurrency,
  onClose,
  onSaved,
}: {
  server: CostServer;
  defaultCurrency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(
    server.monthly_cost === null ? "" : String(server.monthly_cost),
  );
  const [currency, setCurrency] = useState(server.currency ?? defaultCurrency);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ref.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = amount.trim();
    const value = trimmed === "" ? null : Number(trimmed);
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      setError("Enter a valid, non-negative amount.");
      return;
    }
    if (!/^[A-Za-z]{3}$/.test(currency.trim())) {
      setError("Currency must be a 3-letter code such as USD.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/reports/costs/servers/${server.server_id}`, {
        method: "PUT",
        body: JSON.stringify({ monthly_cost: value, currency: currency.trim().toUpperCase() }),
      });
      if (!res.ok) {
        setError(
          res.status === 422
            ? "The amount or currency was not accepted."
            : "Could not save the cost.",
        );
        setBusy(false);
        return;
      }
      onSaved();
    } catch {
      setError("Could not save the cost.");
      setBusy(false);
    }
  }

  return (
    <div className="healer-modal-overlay" role="presentation" onClick={onClose}>
      <form
        className="healer-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cost-dialog-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <h3 id="cost-dialog-title">Monthly cost for {server.name}</h3>
        <label className={styles.field}>
          Monthly cost
          <input
            ref={ref}
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label className={styles.field}>
          Currency
          <input
            type="text"
            maxLength={3}
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
          />
        </label>
        <p className={styles.help}>Leave the amount empty to clear the cost.</p>
        {error && (
          <div className="healer-error" role="alert">
            {error}
          </div>
        )}
        <div className="healer-modal-actions">
          <button type="button" className="healer-btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save cost"}
          </button>
        </div>
      </form>
    </div>
  );
}

function CostTab() {
  const report = useReport<CostReport>("/reports/costs");
  const canEdit = useHasPermission("manage_servers");
  const [editing, setEditing] = useState<CostServer | null>(null);
  if (report.loading) return <Loading />;
  if (report.error || !report.data) return <LoadError onRetry={report.reload} />;
  const data = report.data;
  const cur = data.currency;

  return (
    <>
      {data.mixed_currencies && (
        <div className={styles.alert} role="note">
          Servers use more than one currency, so totals and shares are not added together.
        </div>
      )}
      <section className={styles.section} aria-labelledby="cost-servers-h">
        <div className={styles.sectionHead}>
          <h2 id="cost-servers-h">Servers</h2>
          <button
            type="button"
            className="healer-btn-secondary"
            onClick={() => downloadCsv("healer-costs.csv", costCsv(data))}
          >
            Download CSV
          </button>
        </div>
        {data.servers.length === 0 ? (
          <div className="healer-empty-state">No servers registered yet.</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="healer-visually-hidden">Monthly cost per server</caption>
              <thead>
                <tr>
                  <th scope="col">Server</th>
                  <th scope="col" className={styles.num}>
                    Monthly cost
                  </th>
                  <th scope="col" className={styles.num}>
                    Running instances
                  </th>
                  <th scope="col">Status</th>
                  {canEdit && (
                    <th scope="col">
                      <span className="healer-visually-hidden">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {data.servers.map((s) => (
                  <tr key={s.server_id}>
                    <th scope="row">{s.name}</th>
                    <td className={styles.num}>{formatMoney(s.monthly_cost, s.currency ?? cur)}</td>
                    <td className={styles.num}>{s.running_instances}</td>
                    <td>
                      {s.idle ? (
                        <span className={styles.idle}>Idle — no running instances</span>
                      ) : (
                        "In use"
                      )}
                    </td>
                    {canEdit && (
                      <td>
                        <button
                          type="button"
                          className="healer-btn-secondary"
                          onClick={() => setEditing(s)}
                          aria-label={`Edit cost for ${s.name}`}
                        >
                          Edit
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className={styles.total}>Total per month: {formatMoney(data.total_monthly_cost, cur)}</p>
      </section>

      <section className={styles.section} aria-labelledby="cost-apps-h">
        <div className={styles.sectionHead}>
          <h2 id="cost-apps-h">Share by application</h2>
        </div>
        <p className={styles.help}>
          A server&apos;s cost is split across the applications running on it.
        </p>
        {data.applications.length === 0 ? (
          <div className="healer-empty-state">No application costs yet.</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <caption className="healer-visually-hidden">Monthly cost per application</caption>
              <thead>
                <tr>
                  <th scope="col">Application</th>
                  <th scope="col" className={styles.num}>
                    Monthly cost
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.applications.map((a) => (
                  <tr key={a.id}>
                    <th scope="row">{a.name}</th>
                    <td className={styles.num}>{formatMoney(a.monthly_cost, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <CostDialog
          server={editing}
          defaultCurrency={cur ?? "USD"}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            report.reload();
          }}
        />
      )}
    </>
  );
}

// --- Shell ----------------------------------------------------------------

export function ReportsView() {
  const [days, setDays] = useState<number>(30);
  const [tab, setTab] = useState<Tab>("overview");
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (isTab(t)) setTab(t);
  }, []);

  const selectTab = useCallback((t: Tab) => {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t);
    window.history.replaceState({}, "", url);
  }, []);

  const summary = useReport<ReportSummary>(
    tab === "overview" || tab === "availability" ? `/reports/summary?days=${days}` : null,
  );

  function onTabKey(e: React.KeyboardEvent, index: number) {
    let next = index;
    if (e.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    else return;
    e.preventDefault();
    const target = TABS[next]!;
    selectTab(target.id);
    tabRefs.current[target.id]?.focus();
  }

  return (
    <div>
      <div className={styles.toolbar}>
        <label className={styles.period}>
          Period
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                Last {p} days
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className={styles.help}>
        Availability is the share of health checks that passed — what Healer could see, not
        necessarily what every user experienced.
      </p>

      <div className={styles.tabs} role="tablist" aria-label="Report sections">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`reports-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="reports-panel"
            tabIndex={tab === t.id ? 0 : -1}
            className={styles.tab}
            onClick={() => selectTab(t.id)}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div id="reports-panel" role="tabpanel" aria-labelledby={`reports-tab-${tab}`}>
        {tab === "overview" &&
          (summary.loading ? (
            <Loading />
          ) : summary.error || !summary.data ? (
            <LoadError onRetry={summary.reload} />
          ) : (
            <Overview summary={summary.data} />
          ))}
        {tab === "availability" && <AvailabilityTab days={days} summary={summary.data} />}
        {tab === "capacity" && <CapacityTab days={days} />}
        {tab === "cost" && <CostTab />}
      </div>
    </div>
  );
}
