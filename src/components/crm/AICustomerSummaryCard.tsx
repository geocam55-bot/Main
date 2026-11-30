import React from 'react';
import type { CustomerAssistantResponse } from '../../utils/ai-client';

interface AICustomerSummaryCardProps {
  result: CustomerAssistantResponse;
  contact?: {
    id?: string;
    name?: string;
    company?: string;
    city?: string;
    province?: string;
    status?: string;
    ytdSales?: number;
    lyrSales?: number;
    ytdGpPercent?: number;
    lyrGpPercent?: number;
  } | null;
  includeCostData?: boolean;
  onDraftEmail: (action: {
    title: string;
    reason: string;
    suggestedSubject?: string;
  }) => void;
  onScheduleAction?: (action: {
    title: string;
    reason: string;
    suggestedSubject?: string;
  }) => void;
  compact?: boolean;
}

function formatWholeCurrency(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '$0';
  return `$${Math.round(Number(val)).toLocaleString('en-US')}`;
}

function formatCompactMoney(val: number | null | undefined): string {
  const num = Number(val || 0);
  if (Math.abs(num) >= 1000) {
    return `$${(num / 1000).toFixed(1)}k`;
  }
  return `$${Math.round(num).toLocaleString('en-US')}`;
}

function stripLeadingNumber(title: string): string {
  return String(title || '').replace(/^\s*\d+[\.\)]\s*/, '').trim();
}

function isScheduleAction(act: { actionType?: string; buttonLabel?: string; title?: string }): boolean {
  const type = String(act.actionType || '').toLowerCase();
  const label = String(act.buttonLabel || '').toLowerCase();
  const title = String(act.title || '').toLowerCase();
  if (type.includes('schedule') || type.includes('meeting') || type.includes('qbr')) return true;
  if (label.includes('schedule') || label.includes('qbr') || label.includes('calendar')) return true;
  if (title.includes('schedule') && title.includes('qbr')) return true;
  return false;
}

export function AICustomerSummaryCard({
  result,
  contact,
  includeCostData = false,
  onDraftEmail,
  onScheduleAction,
  compact = false,
}: AICustomerSummaryCardProps) {
  const snap = result.accountSnapshot;

  const customerName =
    snap?.customerName ||
    contact?.company?.trim() ||
    contact?.name?.trim() ||
    'Customer Account';

  const accountBadge =
    snap?.accountBadge ||
    result.relationshipStatus ||
    (contact?.status ? `${contact.status} Account` : 'Active Account');

  const location =
    snap?.location ||
    [contact?.city, contact?.province].filter(Boolean).join(', ') ||
    null;

  const metadataItems: string[] = [];
  if (location) metadataItems.push(`📍 ${location}`);
  if (snap?.returnRateLabel) metadataItems.push(snap.returnRateLabel);
  if (snap?.deliveryRelianceLabel) metadataItems.push(snap.deliveryRelianceLabel);

  const ytdSales = snap?.ytdSales ?? (contact?.ytdSales != null ? Number(contact.ytdSales) : null);
  const lyrSales = snap?.lyrSales ?? (contact?.lyrSales != null ? Number(contact.lyrSales) : null);
  const sixMoNetSpend = snap?.sixMoNetSpend ?? 0;

  const showGp = Boolean(snap ? snap.includeCostData : includeCostData);
  const ytdGp = showGp ? (snap?.ytdGpPercent ?? (contact?.ytdGpPercent != null ? Number(contact.ytdGpPercent) : null)) : null;
  const lyrGp = showGp ? (snap?.lyrGpPercent ?? (contact?.lyrGpPercent != null ? Number(contact.lyrGpPercent) : null)) : null;

  const gpDelta = ytdGp !== null && lyrGp !== null ? Number((ytdGp - lyrGp).toFixed(1)) : null;
  const gpImproved = gpDelta === null ? true : gpDelta >= 0;

  const defaultMarginNote =
    gpDelta === null
      ? ytdGp !== null
        ? 'Current YTD margin'
        : 'Margin tracking active'
      : gpDelta >= 1.5
        ? 'Strong margin expansion'
        : gpDelta <= -1.5
          ? 'Margin compression vs LYR'
          : 'Consistent margin profile';

  const salesYoYDelta =
    ytdSales !== null && lyrSales !== null && lyrSales > 0
      ? Number((((ytdSales - lyrSales) / lyrSales) * 100).toFixed(1))
      : null;

  const sixMoInvoices = snap?.sixMoInvoiceCount ?? 0;
  const ordersPerMonth = snap?.ordersPerMonthAvg ?? 0;
  const ordersPerMonthLabel =
    ordersPerMonth >= 1
      ? `~${Math.round(ordersPerMonth)} order${Math.round(ordersPerMonth) === 1 ? '' : 's'} per month`
      : sixMoInvoices > 0
        ? `~${ordersPerMonth.toFixed(1)} orders per month`
        : 'No recent 6-mo orders';

  const topCategory = snap?.topCategory || null;
  const secondaryCategories = snap?.secondaryCategories || [];
  const actions = result.suggestedNextActions || [];

  const tierBadgeUpper = accountBadge.toLowerCase();
  const badgeClasses = tierBadgeUpper.includes('vip')
    ? 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
    : tierBadgeUpper.includes('inactive') || tierBadgeUpper.includes('risk')
      ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
      : 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';

  return (
    <div className="max-w-4xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm overflow-hidden font-sans text-slate-800 dark:text-slate-100">
      {/* Header */}
      <div className={`${compact ? 'p-4' : 'p-6'} border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-slate-50/50 dark:bg-slate-800/40`}>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className={`${compact ? 'text-lg' : 'text-xl'} font-bold text-slate-900 dark:text-white`}>
              {customerName}
            </h2>
            <span className={`px-2.5 py-0.5 text-xs font-semibold tracking-wide uppercase rounded-full border ${badgeClasses}`}>
              {accountBadge}
            </span>
          </div>
          {metadataItems.length > 0 && (
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2">
              {metadataItems.map((item, idx) => (
                <React.Fragment key={`${item}-${idx}`}>
                  {idx > 0 && <span aria-hidden="true">•</span>}
                  <span>{item}</span>
                </React.Fragment>
              ))}
            </p>
          )}
        </div>
      </div>

      {/* Executive Summary */}
      {result.answer?.trim() && (
        <div className={`${compact ? 'px-4 pt-4 pb-1' : 'px-6 pt-5 pb-2'}`}>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
            {result.answer}
          </p>
        </div>
      )}

      {/* KPI Grid */}
      <div className={`grid grid-cols-2 ${compact ? 'gap-3 p-4' : 'lg:grid-cols-4 gap-4 p-6'}`}>
        {/* YTD Sales */}
        <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">YTD Sales</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {ytdSales !== null ? formatWholeCurrency(ytdSales) : formatWholeCurrency(sixMoNetSpend)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {sixMoNetSpend > 0
              ? `${formatCompactMoney(sixMoNetSpend)} 6-mo net spend`
              : lyrSales !== null
                ? `${formatCompactMoney(lyrSales)} LYR sales`
                : 'No 6-mo invoice spend'}
          </p>
        </div>

        {/* YTD Gross Profit (or LYR Sales when cost data restricted) */}
        {showGp ? (
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">YTD Gross Profit</p>
            <div className="flex flex-wrap items-baseline gap-2 mt-1">
              <p
                className={`text-2xl font-bold tabular-nums ${
                  ytdGp === null
                    ? 'text-slate-900 dark:text-white'
                    : gpImproved
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {ytdGp !== null ? `${ytdGp.toFixed(1)}%` : '—'}
              </p>
              {lyrGp !== null && ytdGp !== null && (
                <span
                  className={`text-xs font-medium px-1.5 py-0.5 rounded tabular-nums ${
                    gpImproved
                      ? 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/60'
                      : 'text-rose-700 bg-rose-50 dark:text-rose-300 dark:bg-rose-950/60'
                  }`}
                >
                  {gpImproved ? '↑' : '↓'} vs {lyrGp.toFixed(1)}% LYR
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {result.marginNote?.trim() || defaultMarginNote}
            </p>
          </div>
        ) : (
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Prior Year Sales</p>
            <div className="flex flex-wrap items-baseline gap-2 mt-1">
              <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                {lyrSales !== null ? formatWholeCurrency(lyrSales) : '—'}
              </p>
              {salesYoYDelta !== null && (
                <span
                  className={`text-xs font-medium px-1.5 py-0.5 rounded tabular-nums ${
                    salesYoYDelta >= 0
                      ? 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/60'
                      : 'text-rose-700 bg-rose-50 dark:text-rose-300 dark:bg-rose-950/60'
                  }`}
                >
                  {salesYoYDelta >= 0 ? '↑' : '↓'} {Math.abs(salesYoYDelta)}% YoY
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {result.marginNote?.trim() || 'Year-over-year volume'}
            </p>
          </div>
        )}

        {/* 6-Mo Activity */}
        <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">6-Mo Activity</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {sixMoInvoices}{' '}
            <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
              {sixMoInvoices === 1 ? 'invoice' : 'invoices'}
            </span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {ordersPerMonthLabel}
          </p>
        </div>

        {/* Top Category */}
        <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">Top Category</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {topCategory ? formatWholeCurrency(topCategory.spend) : '—'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate" title={topCategory?.name || ''}>
            {topCategory ? topCategory.name : 'No item breakdown'}
          </p>
        </div>
      </div>

      {/* Category Spend Pills */}
      {secondaryCategories.length > 0 && (
        <div className={`${compact ? 'px-4 pb-4' : 'px-6 pb-6'}`}>
          <p className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2.5">
            Secondary Spend Breakdown
          </p>
          <div className="flex flex-wrap gap-2 text-xs">
            {secondaryCategories.map((cat) =>
              cat.isGrowthOpportunity ? (
                <span
                  key={cat.name}
                  className="px-3 py-1.5 rounded-md bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-100 dark:border-rose-900 font-medium tabular-nums"
                >
                  {cat.name} (Growth Opp): <strong>{formatWholeCurrency(cat.spend)}</strong>
                </span>
              ) : (
                <span
                  key={cat.name}
                  className="px-3 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium tabular-nums"
                >
                  {cat.name}: <strong className="text-slate-900 dark:text-white">{formatWholeCurrency(cat.spend)}</strong>
                </span>
              )
            )}
          </div>
        </div>
      )}

      {/* Prior Years & Multi-Year History */}
      {snap?.priorYearsSummary && snap.priorYearsSummary.length > 0 && (
        <div className={`${compact ? 'px-4 pb-4' : 'px-6 pb-6'}`}>
          <p className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-2.5">
            Prior Years History &amp; KPIs
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {snap.priorYearsSummary.map((yr) => (
              <div
                key={yr.year}
                className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 rounded-lg flex items-center justify-between"
              >
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{yr.year} Annual</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {yr.invoiceCount} invoices logged
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatWholeCurrency(yr.totalSales)}
                  </p>
                  {yr.grossProfitPercent !== null && yr.grossProfitPercent !== undefined && showGp && (
                    <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {yr.grossProfitPercent.toFixed(1)}% GP
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recommended Actions */}
      {actions.length > 0 && (
        <div className={`${compact ? 'p-4' : 'p-6'} bg-slate-50 dark:bg-slate-950/50 border-t border-slate-200 dark:border-slate-800`}>
          <h3 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-4">
            Recommended Next Actions
          </h3>
          <div className="space-y-3">
            {actions.map((act, idx) => {
              const scheduleMode = isScheduleAction(act) && Boolean(onScheduleAction);
              const cleanTitle = stripLeadingNumber(act.title);
              const buttonText =
                act.buttonLabel?.trim() ||
                (scheduleMode ? 'Schedule QBR' : 'Draft Follow-up Email');

              return (
                <div
                  key={`${cleanTitle}-${idx}`}
                  className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {idx + 1}. {cleanTitle}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      {act.reason}
                    </p>
                  </div>
                  {scheduleMode ? (
                    <button
                      type="button"
                      onClick={() => onScheduleAction?.(act)}
                      className="shrink-0 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer"
                    >
                      {buttonText}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onDraftEmail(act)}
                      className="shrink-0 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition cursor-pointer"
                    >
                      ✉️ {buttonText.replace(/^✉️\s*/, '')}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
