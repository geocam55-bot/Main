import { getServerHeaders } from './server-headers';

export type EmailTone = 'professional' | 'friendly' | 'concise' | 'persuasive' | 'direct';

export interface PriorYearRecord {
  year: number;
  totalSales: number;
  invoiceCount: number;
  grossProfitPercent?: number | null;
}

export interface CustomerAccountSnapshot {
  customerName: string;
  contactPerson?: string;
  accountBadge: string;
  location: string | null;
  returnRateLabel: string;
  deliveryRelianceLabel: string | null;
  ytdSales: number | null;
  lyrSales: number | null;
  sixMoNetSpend: number;
  ytdGpPercent: number | null;
  lyrGpPercent: number | null;
  sixMoInvoiceCount: number;
  ordersPerMonthAvg: number;
  topCategory: {
    name: string;
    spend: number;
  } | null;
  secondaryCategories: Array<{
    name: string;
    spend: number;
    isGrowthOpportunity?: boolean;
  }>;
  priorYearsSummary: PriorYearRecord[];
  includeCostData: boolean;
}

export interface CustomerAssistantResponse {
  success: boolean;
  mode?: 'summary' | 'qa';
  answer: string;
  relationshipStatus: string;
  marginNote?: string;
  growthOpportunityCategory?: string;
  keyHighlights: string[];
  suggestedNextActions: Array<{
    title: string;
    actionType: string;
    buttonLabel?: string;
    reason: string;
    suggestedSubject?: string;
  }>;
  accountSnapshot?: CustomerAccountSnapshot;
}

export interface EmailWriterResponse {
  success: boolean;
  subject: string;
  body: string;
  summaryPoints: string[];
}

export interface SmartSearchMatch {
  contactId: string;
  reason: string;
}

export interface SmartSearchResponse {
  success: boolean;
  mode: 'smart-search';
  reply: string;
  matchedContacts: SmartSearchMatch[];
  suggestedFollowupQuery?: string;
}

export interface CustomerInsightsResponse {
  success: boolean;
  mode: 'insights';
  headline: string;
  buyingHabits: string[];
  inactiveCustomers: Array<{
    contactId: string;
    name: string;
    company?: string;
    daysInactive: number;
    reason: string;
  }>;
  opportunities: string[];
  strategicRecommendations: string[];
  totals?: {
    totalContacts: number;
    activeCount: number;
    prospectCount: number;
    inactiveOver30DaysCount: number;
    totalYtdSales: number;
    totalLyrSales: number;
    totalOpenPipelineValue: number;
  };
}

export interface FollowupAssistantResponse {
  success: boolean;
  mode: 'followup';
  summary: string;
  prioritizedFollowups: Array<{
    contactId: string;
    contactName: string;
    company?: string;
    urgency: string;
    daysInactive?: number;
    recommendedChannel: string;
    bestTimeHint: string;
    suggestedAction: string;
    emailDraftPrompt?: string;
  }>;
  totals?: CustomerInsightsResponse['totals'];
}

export interface SalesAnalysisResponse {
  success: boolean;
  mode: 'sales-analysis';
  executiveSummary: string;
  trends: string[];
  revenueOpportunities: string[];
  atRiskRevenue: string[];
  recommendedActions: string[];
  totals?: CustomerInsightsResponse['totals'];
  tradeBreakdown?: Array<{
    trade: string;
    count: number;
    ytd: number;
    lyr: number;
    open: number;
  }>;
}

export interface LogisticsAIResponse {
  success: boolean;
  mode: string;
  answer?: string;
  highlightedDeliveryIds?: string[];
  recommendedActions?: string[];
  summary?: string;
  warnings?: string[];
  recommendations?: Array<{
    deliveryId: string;
    customerName: string;
    recommendedTruck: string;
    recommendedSlot: string;
    rationale: string;
  }>;
  emailSubject?: string;
  emailBody?: string;
  smsText?: string;
  polishedNote?: string;
}

async function postAI<T>(
  endpoint: string,
  payload: Record<string, any>,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const nextPayload = { ...payload };
  try {
    const rawUser =
      localStorage.getItem('prospaces_current_user') ||
      localStorage.getItem('prospaces_user') ||
      localStorage.getItem('currentUser');
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      if (parsed?.email && !nextPayload.email) nextPayload.email = parsed.email;
      if ((parsed?.organizationId || parsed?.organization_id) && !nextPayload.organizationId) {
        nextPayload.organizationId = parsed.organizationId || parsed.organization_id;
      }
    }
    const storedOrgId = localStorage.getItem('currentOrgId');
    if (storedOrgId && !nextPayload.organizationId) {
      nextPayload.organizationId = storedOrgId;
    }
  } catch {}

  const contextHeaders: Record<string, string> = { ...(extraHeaders || {}) };
  if (nextPayload.email) contextHeaders['X-User-Email'] = String(nextPayload.email);
  if (nextPayload.organizationId) contextHeaders['X-Organization-Id'] = String(nextPayload.organizationId);

  const headers = await getServerHeaders(contextHeaders);
  headers['Accept'] = 'application/json';

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(nextPayload),
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('AI request timed out after 45 seconds. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  const contentType = res.headers.get('content-type') || '';
  const handlerTag = res.headers.get('x-ai-handler') || 'unhandled-or-static';
  const rawText = await res.text().catch(() => '');
  let data: any = {};
  try {
    if (rawText) data = JSON.parse(rawText);
  } catch {
    data = {};
  }

  if (!res.ok) {
    const debugSummary = `[endpoint=${endpoint}, status=${res.status}, handler=${handlerTag}, contentType=${contentType || 'none'}]`;
    console.error('[AI Client Error]', debugSummary, {
      payloadKeys: Object.keys(nextPayload),
      organizationId: nextPayload.organizationId || null,
      responsePreview: rawText.slice(0, 300),
      serverDebug: data?.debug || null,
    });
    const baseMsg =
      data?.error ||
      (res.status === 405
        ? `AI endpoint returned 405 Method Not Allowed (${debugSummary}). Verify serverless API route deployment.`
        : `AI request failed with status ${res.status} (${debugSummary})`);
    throw new Error(baseMsg);
  }
  return data as T;
}

export function askCustomerAssistant(params: {
  contactId: string;
  mode: 'summary' | 'qa';
  question?: string;
  includeCostData?: boolean;
  recentDeals?: any[];
  organizationId?: string;
  email?: string;
}) {
  return postAI<CustomerAssistantResponse>('/api/ai/customer-assistant', params);
}

export function runEmailWriter(params: {
  mode: 'draft' | 'followup' | 'rewrite' | 'summarize';
  tone?: EmailTone;
  prompt?: string;
  currentSubject?: string;
  currentBody?: string;
  recipientName?: string;
  recipientCompany?: string;
  contextSummary?: string;
  contactId?: string;
  organizationId?: string;
  email?: string;
}) {
  return postAI<EmailWriterResponse>('/api/ai/email-writer', params);
}

export function runCRMIntelligence<
  T extends
    | SmartSearchResponse
    | CustomerInsightsResponse
    | FollowupAssistantResponse
    | SalesAnalysisResponse
>(params: {
  mode: 'insights' | 'followup' | 'sales-analysis' | 'smart-search';
  query?: string;
  scope?: 'personal' | 'team';
  includeCostData?: boolean;
  organizationId?: string;
  email?: string;
}) {
  return postAI<T>('/api/ai/crm-intelligence', params);
}

export function runLogisticsAI(
  params: {
    mode: 'dispatch-qa' | 'route-optimize' | 'customer-eta' | 'polish-pod';
    question?: string;
    deliveryId?: string;
    rawNotes?: string;
    delivery?: any;
    deliveries?: any[];
    trucks?: any[];
    tenantId?: string;
  },
  logisticsAuth?: { userId?: string; userEmail?: string; tenantId?: string }
) {
  const extraHeaders: Record<string, string> = {};
  if (logisticsAuth?.userId) extraHeaders['X-Logistics-User-Id'] = logisticsAuth.userId;
  if (logisticsAuth?.userEmail) extraHeaders['X-Logistics-User-Email'] = logisticsAuth.userEmail;
  if (logisticsAuth?.tenantId) extraHeaders['X-Logistics-Tenant-Id'] = logisticsAuth.tenantId;
  return postAI<LogisticsAIResponse>('/api/ai/logistics-assistant', params, extraHeaders);
}

/**
 * Safely convert plain text lines into escaped HTML paragraphs for the CRM rich-text email editor.
 */
export function plainTextToSafeEditorHtml(text: string): string {
  const escapeHtml = (input: string) =>
    input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const blocks = String(text || '')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) return '<p></p>';
  return blocks
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br/>')}</p>`)
    .join('');
}
