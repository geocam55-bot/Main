// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AICustomerSummaryCard } from './AICustomerSummaryCard';
import type { CustomerAssistantResponse } from '../../utils/ai-client';

afterEach(() => {
  cleanup();
});

const sampleResult: CustomerAssistantResponse = {
  success: true,
  mode: 'summary',
  relationshipStatus: 'VIP Account',
  marginNote: 'Strong margin expansion',
  growthOpportunityCategory: 'Tools',
  answer:
    'Highly active, high-volume account with strong operational reliance on ProSpaces for ongoing structural and project supply. Purchase patterns center heavily on core building materials with frequent job-site deliveries.',
  keyHighlights: [
    'YTD sales at $242,908 with 20.2% gross profit margin',
    '233 invoices in the past 6 months',
  ],
  suggestedNextActions: [
    {
      title: 'Schedule Quarterly Business Review (QBR)',
      actionType: 'schedule_qbr',
      buttonLabel: 'Schedule QBR',
      reason: 'Solidify VIP status and map upcoming seasonal project pipelines following their recent margin growth.',
      suggestedSubject: 'QBR & Upcoming Project Pipeline',
    },
    {
      title: 'Proactive Inventory Consultation',
      actionType: 'email_followup',
      buttonLabel: 'Draft Follow-up Email',
      reason: 'Pitch bulk stocking agreements for high-velocity insulation and specialized lumber to streamline procurement.',
      suggestedSubject: 'Bulk Stocking Options for Upcoming Projects',
    },
    {
      title: 'Incentivize Tool Upgrades',
      actionType: 'email_followup',
      buttonLabel: 'Draft Follow-up Email',
      reason: 'Cross-sell pro-grade equipment—current tool spend ($1,467) significantly lags their material volume.',
      suggestedSubject: 'Pro-Grade Tool Upgrade Offer',
    },
  ],
  accountSnapshot: {
    customerName: 'Harbourtown Construction Mgmt',
    contactPerson: 'Mark',
    accountBadge: 'VIP Account',
    location: 'Dartmouth, NS',
    returnRateLabel: 'Low Return Rate',
    deliveryRelianceLabel: 'High Delivery Reliance (53 lines)',
    ytdSales: 242908,
    lyrSales: 210000,
    sixMoNetSpend: 283200,
    ytdGpPercent: 20.2,
    lyrGpPercent: 10.4,
    sixMoInvoiceCount: 233,
    ordersPerMonthAvg: 38.8,
    topCategory: {
      name: 'Building Materials',
      spend: 87762,
    },
    secondaryCategories: [
      { name: 'Plumbing', spend: 15181, isGrowthOpportunity: false },
      { name: 'Hardware', spend: 10379, isGrowthOpportunity: false },
      { name: 'Tools', spend: 1467, isGrowthOpportunity: true },
    ],
    includeCostData: true,
  },
};

describe('AICustomerSummaryCard', () => {
  it('renders executive header, KPI grid, secondary spend pills, and wired next actions', () => {
    const onDraftEmail = vi.fn();
    const onScheduleAction = vi.fn();

    render(
      <AICustomerSummaryCard
        result={sampleResult}
        includeCostData={true}
        onDraftEmail={onDraftEmail}
        onScheduleAction={onScheduleAction}
      />,
    );

    expect(screen.getByText('Harbourtown Construction Mgmt')).toBeInTheDocument();
    expect(screen.getByText('VIP Account')).toBeInTheDocument();
    expect(screen.getByText('📍 Dartmouth, NS')).toBeInTheDocument();
    expect(screen.getByText('Low Return Rate')).toBeInTheDocument();
    expect(screen.getByText('High Delivery Reliance (53 lines)')).toBeInTheDocument();

    expect(screen.getByText('$242,908')).toBeInTheDocument();
    expect(screen.getByText('$283.2k 6-mo net spend')).toBeInTheDocument();
    expect(screen.getByText('20.2%')).toBeInTheDocument();
    expect(screen.getByText('↑ vs 10.4% LYR')).toBeInTheDocument();
    expect(screen.getByText('233')).toBeInTheDocument();
    expect(screen.getByText('$87,762')).toBeInTheDocument();
    expect(screen.getByText('Building Materials')).toBeInTheDocument();

    expect(screen.getByText(/Plumbing:/)).toBeInTheDocument();
    expect(screen.getByText(/Tools \(Growth Opp\):/)).toBeInTheDocument();

    expect(screen.getByText('1. Schedule Quarterly Business Review (QBR)')).toBeInTheDocument();
    expect(screen.getByText('2. Proactive Inventory Consultation')).toBeInTheDocument();
    expect(screen.getByText('3. Incentivize Tool Upgrades')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Schedule QBR' }));
    expect(onScheduleAction).toHaveBeenCalledTimes(1);
    expect(onScheduleAction).toHaveBeenCalledWith(sampleResult.suggestedNextActions[0]);

    const emailButtons = screen.getAllByRole('button', { name: /Draft Follow-up Email/ });
    expect(emailButtons).toHaveLength(2);
    fireEvent.click(emailButtons[0]);
    expect(onDraftEmail).toHaveBeenCalledTimes(1);
    expect(onDraftEmail).toHaveBeenCalledWith(sampleResult.suggestedNextActions[1]);
  });

  it('hides YTD Gross Profit percentage when includeCostData is false', () => {
    const restrictedResult: CustomerAssistantResponse = {
      ...sampleResult,
      accountSnapshot: {
        ...sampleResult.accountSnapshot!,
        ytdGpPercent: null,
        lyrGpPercent: null,
        includeCostData: false,
      },
    };

    render(
      <AICustomerSummaryCard
        result={restrictedResult}
        includeCostData={false}
        onDraftEmail={vi.fn()}
        onScheduleAction={vi.fn()}
      />,
    );

    expect(screen.queryByText('YTD Gross Profit')).not.toBeInTheDocument();
    expect(screen.queryByText('20.2%')).not.toBeInTheDocument();
    expect(screen.getByText('Prior Year Sales')).toBeInTheDocument();
    expect(screen.getByText('$210,000')).toBeInTheDocument();
  });
});
