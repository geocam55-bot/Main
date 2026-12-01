import {
  Type,
  ThinkingLevel,
  applyAICorsAndMethodGuard,
  parseRequestBody,
  clampText,
  canViewSensitiveCost,
  isTeamWideRole,
  requireGeminiClient,
  generateGeminiJSONWithRetry,
  handleGeminiRouteError,
  resolveCRMAuthContext,
} from '../_lib/aiHelper.js';

export default async function handler(req, res) {
  if (!applyAICorsAndMethodGuard(req, res)) return;

  try {
    const body = parseRequestBody(req);
    const ctx = await resolveCRMAuthContext(req, body);
    if (!ctx) {
      return res.status(401).json({
        error: 'Authentication required to use the AI Customer Assistant.',
        debug: { handler: 'vercel-serverless', route: '/api/ai/customer-assistant' },
      });
    }
    if (!ctx.organizationId) {
      return res.status(403).json({
        error: 'No organization context found for your account.',
        debug: { handler: 'vercel-serverless', route: '/api/ai/customer-assistant' },
      });
    }

    const contactId = clampText(body?.contactId, 120);
    const question = clampText(body?.question, 800);
    const mode = body?.mode === 'qa' ? 'qa' : 'summary';
    const includeCostData = Boolean(body?.includeCostData) && canViewSensitiveCost(ctx.userRole);

    if (!contactId) {
      return res.status(400).json({ error: 'contactId is required.' });
    }

    let { data: contactRow, error: contactErr } = await ctx.clientSb
      .from('contacts')
      .select('*')
      .eq('id', contactId)
      .eq('organization_id', ctx.organizationId)
      .maybeSingle();

    if (!contactRow) {
      const { data: fallbackContact } = await ctx.clientSb
        .from('contacts')
        .select('*')
        .eq('id', contactId)
        .maybeSingle();
      if (fallbackContact) {
        contactRow = fallbackContact;
      }
    }

    if (contactErr && !contactRow) {
      return res.status(500).json({ error: `Failed to load contact: ${contactErr.message}` });
    }
    if (!contactRow) {
      return res.status(404).json({ error: 'Contact not found.' });
    }

    if (!isTeamWideRole(ctx.userRole) && contactRow.owner_id && contactRow.owner_id !== ctx.userId) {
      return res.status(403).json({ error: 'You do not have permission to analyze this contact.' });
    }

    const activeOrgId = contactRow.organization_id || ctx.organizationId;

    const [notesRes, bidsRes, quotesRes, apptsRes, purchasesRes] = await Promise.all([
      ctx.clientSb
        .from('notes')
        .select('id, title, content, created_at')
        .eq('organization_id', activeOrgId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(20),
      ctx.clientSb
        .from('bids')
        .select('id, title, status, total, amount, created_at, updated_at, valid_until, notes')
        .eq('organization_id', activeOrgId)
        .eq('opportunity_id', contactId)
        .order('created_at', { ascending: false })
        .limit(20),
      ctx.clientSb
        .from('quotes')
        .select('id, title, status, total, subtotal, created_at, updated_at, valid_until, notes')
        .eq('organization_id', activeOrgId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(20),
      ctx.clientSb
        .from('appointments')
        .select('id, title, description, location, start_time')
        .eq('organization_id', activeOrgId)
        .eq('contact_id', contactId)
        .order('start_time', { ascending: false })
        .limit(15),
      ctx.clientSb
        .from('customer_purchases')
        .select(
          'id, invoice_number, purchase_date, subtotal, discount_amount, tax_amount, total_amount, cost_total, gross_profit, gp_percent, payment_status, fulfillment_status, branch_id, notes'
        )
        .eq('organization_id', activeOrgId)
        .eq('contact_id', contactId)
        .order('purchase_date', { ascending: false })
        .limit(250),
    ]);

    const purchaseRows = purchasesRes.data || [];
    let purchaseItems = [];
    if (purchaseRows.length > 0) {
      const recentPurchaseIds = purchaseRows.slice(0, 100).map((p) => p.id).filter(Boolean);
      if (recentPurchaseIds.length > 0) {
        try {
          const { data: itemsData } = await ctx.clientSb
            .from('customer_purchase_items')
            .select('purchase_id, sku, item_name, category, quantity, unit_of_measure, unit_price, line_total')
            .eq('organization_id', activeOrgId)
            .in('purchase_id', recentPurchaseIds)
            .limit(800);
          purchaseItems = itemsData || [];
        } catch {}
      }
    }

    const itemsByPurchaseId = new Map();
    for (const item of purchaseItems) {
      const pid = String(item.purchase_id || '');
      if (!pid) continue;
      const list = itemsByPurchaseId.get(pid) || [];
      list.push(item);
      itemsByPurchaseId.set(pid, list);
    }

    const sixMonthsAgoMs = Date.now() - 183 * 24 * 60 * 60 * 1000;
    const last6MonthsPurchases = purchaseRows.filter((p) => {
      const ts = p.purchase_date ? new Date(p.purchase_date).getTime() : NaN;
      return !Number.isNaN(ts) && ts >= sixMonthsAgoMs;
    });
    const last6MonthsIds = new Set(last6MonthsPurchases.map((p) => String(p.id)));
    const last6MonthsItems = purchaseItems.filter((it) => last6MonthsIds.has(String(it.purchase_id)));

    const sumTotal = (rows) => Number(rows.reduce((s, r) => s + Number(r.total_amount || 0), 0).toFixed(2));
    const positiveSpend6M = Number(
      last6MonthsPurchases
        .filter((r) => Number(r.total_amount || 0) > 0)
        .reduce((s, r) => s + Number(r.total_amount || 0), 0)
        .toFixed(2)
    );
    const creditsOrReturns6M = Number(
      last6MonthsPurchases
        .filter((r) => Number(r.total_amount || 0) < 0)
        .reduce((s, r) => s + Number(r.total_amount || 0), 0)
        .toFixed(2)
    );

    const categoryMap = new Map();
    const itemMap = new Map();
    const sourceItemsForHabits = last6MonthsItems.length > 0 ? last6MonthsItems : purchaseItems;

    for (const it of sourceItemsForHabits) {
      const cat = String(it.category || 'UNCATEGORIZED').trim() || 'UNCATEGORIZED';
      const prevCat = categoryMap.get(cat) || { category: cat, lineCount: 0, totalQty: 0, netSpend: 0 };
      prevCat.lineCount += 1;
      prevCat.totalQty = Number((prevCat.totalQty + Number(it.quantity || 0)).toFixed(2));
      prevCat.netSpend = Number((prevCat.netSpend + Number(it.line_total || 0)).toFixed(2));
      categoryMap.set(cat, prevCat);

      const itemKey = String(it.sku || it.item_name || '').trim().toLowerCase();
      if (itemKey) {
        const prevItem = itemMap.get(itemKey) || {
          sku: String(it.sku || ''),
          itemName: String(it.item_name || ''),
          category: cat,
          orderCount: 0,
          totalQty: 0,
          netSpend: 0,
        };
        prevItem.orderCount += 1;
        prevItem.totalQty = Number((prevItem.totalQty + Number(it.quantity || 0)).toFixed(2));
        prevItem.netSpend = Number((prevItem.netSpend + Number(it.line_total || 0)).toFixed(2));
        itemMap.set(itemKey, prevItem);
      }
    }

    const categoryBreakdown = Array.from(categoryMap.values())
      .sort((a, b) => Math.abs(b.netSpend) - Math.abs(a.netSpend))
      .slice(0, 12);
    const topPurchasedItems = Array.from(itemMap.values())
      .sort((a, b) => b.orderCount - a.orderCount || Math.abs(b.netSpend) - Math.abs(a.netSpend))
      .slice(0, 15);

    const recentInvoices = purchaseRows.slice(0, mode === 'summary' ? 5 : 15).map((p) => ({
      invoiceNumber: p.invoice_number,
      purchaseDate: p.purchase_date,
      totalAmount: Number(p.total_amount || 0),
      paymentStatus: p.payment_status,
      ...(includeCostData
        ? {
            costTotal: Number(p.cost_total || 0),
            grossProfit: Number(p.gross_profit || 0),
            gpPercent: Number(p.gp_percent || 0),
          }
        : {}),
      ...(mode === 'qa'
        ? {
            items: (itemsByPurchaseId.get(String(p.id)) || []).slice(0, 8).map((it) => ({
              sku: it.sku || '',
              itemName: clampText(it.item_name, 80),
              category: it.category || '',
              quantity: Number(it.quantity || 0),
              lineTotal: Number(it.line_total || 0),
            })),
          }
        : {}),
    }));

    const snapshotDeals = Array.isArray(body?.recentDeals) ? body.recentDeals.slice(0, 10) : [];
    const allDeals = [
      ...(bidsRes.data || []).map((b) => ({ ...b, source: 'bid' })),
      ...(quotesRes.data || []).map((q) => ({ ...q, source: 'quote' })),
    ];
    const dealsForPrompt = (allDeals.length > 0 ? allDeals : snapshotDeals).slice(0, 10).map((d) => ({
      title: clampText(d.title, 120),
      status: clampText(d.status, 40),
      amount: Number(d.total ?? d.amount ?? 0),
      date: d.updated_at || d.created_at || d.date || null,
      notes: clampText(d.notes, 160),
    }));

    const customerPayload = {
      name: contactRow.name,
      company: contactRow.company,
      legacyAccountNumber: contactRow.legacy_number || null,
      trade: contactRow.trade,
      status: contactRow.status,
      priceLevel: contactRow.price_level || contactRow.priceLevel,
      city: contactRow.city,
      province: contactRow.province,
      tags: contactRow.tags || [],
      accountNotes: clampText(contactRow.notes, 450),
      createdAt: contactRow.created_at,
      updatedAt: contactRow.updated_at,
      salesMetrics: {
        ptdSales: contactRow.ptd_sales ?? null,
        ytdSales: contactRow.ytd_sales ?? null,
        lyrSales: contactRow.lyr_sales ?? null,
        ...(includeCostData
          ? {
              ptdGpPercent: contactRow.ptd_gp_percent ?? null,
              ytdGpPercent: contactRow.ytd_gp_percent ?? null,
              lyrGpPercent: contactRow.lyr_gp_percent ?? null,
            }
          : {}),
      },
      purchaseHistory: {
        totalInvoicesRecorded: purchaseRows.length,
        allRecordedNetSpend: sumTotal(purchaseRows),
        last6MonthsSummary: {
          invoiceCount: last6MonthsPurchases.length,
          netSpend: sumTotal(last6MonthsPurchases),
          grossPurchasesTotal: positiveSpend6M,
          returnsOrCreditsTotal: creditsOrReturns6M,
          mostRecentPurchaseDate: purchaseRows[0]?.purchase_date || null,
          earliestIn6MonthsDate: last6MonthsPurchases[last6MonthsPurchases.length - 1]?.purchase_date || null,
        },
        categoryBreakdown: categoryBreakdown.slice(0, mode === 'summary' ? 8 : 12),
        topPurchasedItems: topPurchasedItems.slice(0, mode === 'summary' ? 10 : 15),
        recentInvoices,
      },
      linkedNotes: (notesRes.data || []).slice(0, 8).map((n) => ({
        title: clampText(n.title, 100),
        content: clampText(n.content, 240),
        date: n.created_at,
      })),
      appointments: (apptsRes.data || []).slice(0, 6).map((a) => ({
        title: clampText(a.title, 100),
        description: clampText(a.description, 160),
        date: a.start_time,
      })),
      dealsAndQuotes: dealsForPrompt,
    };

    const formatCategoryName = (rawCat) => {
      const cleaned = String(rawCat || '').trim();
      if (!cleaned) return 'General';
      const acronyms = new Set(['HVAC', 'PVC', 'LED', 'OSB', 'MDF', 'PPE']);
      return cleaned
        .toLowerCase()
        .split(/(\s+|\/|-)/)
        .map((part) => {
          if (!part || /^(\s+|\/|-)$/.test(part)) return part;
          if (acronyms.has(part.toUpperCase())) return part.toUpperCase();
          return part.charAt(0).toUpperCase() + part.slice(1);
        })
        .join('');
    };

    const positiveSpendAll = purchaseRows
      .filter((r) => Number(r.total_amount || 0) > 0)
      .reduce((s, r) => s + Number(r.total_amount || 0), 0);
    const creditsOrReturnsAll = purchaseRows
      .filter((r) => Number(r.total_amount || 0) < 0)
      .reduce((s, r) => s + Number(r.total_amount || 0), 0);

    const basisPositiveSpend = positiveSpend6M > 0 ? positiveSpend6M : positiveSpendAll;
    const basisReturnsAbs = Math.abs(creditsOrReturns6M !== 0 ? creditsOrReturns6M : creditsOrReturnsAll);
    const returnRatioPct = basisPositiveSpend > 0 ? (basisReturnsAbs / basisPositiveSpend) * 100 : 0;
    const returnRateLabel =
      purchaseRows.length === 0
        ? 'No Invoice History'
        : returnRatioPct <= 4
          ? 'Low Return Rate'
          : returnRatioPct <= 12
            ? 'Moderate Return Rate'
            : 'Elevated Return Rate';

    const deliveryLinesCount = sourceItemsForHabits.filter((it) =>
      /deliver|freight|shipping|boom|flatbed|cartage|unload/i.test(
        `${it.category || ''} ${it.item_name || ''} ${it.sku || ''}`
      )
    ).length;
    const deliveryRelianceLabel =
      deliveryLinesCount >= 15
        ? `High Delivery Reliance (${deliveryLinesCount} lines)`
        : deliveryLinesCount > 0
          ? `Delivery Usage (${deliveryLinesCount} lines)`
          : sourceItemsForHabits.length > 0
            ? `${sourceItemsForHabits.length} line items`
            : null;

    const meaningfulCategories = categoryBreakdown.filter(
      (c) => c.category.toUpperCase() !== 'UNCATEGORIZED' && c.netSpend > 0
    );
    const effectiveCategories = meaningfulCategories.length > 0 ? meaningfulCategories : categoryBreakdown.filter((c) => c.netSpend > 0);
    const topCategoryObj = effectiveCategories[0]
      ? {
          name: formatCategoryName(effectiveCategories[0].category),
          spend: Number(effectiveCategories[0].netSpend.toFixed(0)),
        }
      : null;

    const sixMoNetSpendVal = sumTotal(last6MonthsPurchases);
    const ordersPerMonthAvg = Number((last6MonthsPurchases.length / 6).toFixed(1));
    const ytdSalesVal = contactRow.ytd_sales != null ? Number(contactRow.ytd_sales) : null;
    const lyrSalesVal = contactRow.lyr_sales != null ? Number(contactRow.lyr_sales) : null;
    const ytdGpVal = includeCostData && contactRow.ytd_gp_percent != null ? Number(contactRow.ytd_gp_percent) : null;
    const lyrGpVal = includeCostData && contactRow.lyr_gp_percent != null ? Number(contactRow.lyr_gp_percent) : null;

    const rawStatus = String(contactRow.status || '').trim();
    const accountBadge =
      rawStatus.toLowerCase() === 'vip'
        ? 'VIP Account'
        : (ytdSalesVal ?? 0) >= 100000
          ? 'VIP Account'
          : rawStatus
            ? /account|lead|prospect|vip/i.test(rawStatus)
              ? rawStatus
              : `${rawStatus} Account`
            : 'Active Account';

    const locationLabel = [contactRow.city, contactRow.province].filter(Boolean).join(', ') || null;

    const annualMap = new Map();
    for (const p of purchaseRows) {
      const dt = p.purchase_date ? new Date(p.purchase_date) : null;
      const yr = dt && !isNaN(dt.getTime()) ? dt.getFullYear() : null;
      if (!yr) continue;
      const prev = annualMap.get(yr) || { year: yr, totalSales: 0, invoiceCount: 0, gpSum: 0, gpCount: 0 };
      prev.totalSales += Number(p.total_amount || 0);
      prev.invoiceCount += 1;
      if (p.gp_percent != null && !isNaN(Number(p.gp_percent))) {
        prev.gpSum += Number(p.gp_percent);
        prev.gpCount += 1;
      }
      annualMap.set(yr, prev);
    }
    if (lyrSalesVal != null && lyrSalesVal > 0) {
      const priorYr = new Date().getFullYear() - 1;
      if (!annualMap.has(priorYr)) {
        annualMap.set(priorYr, {
          year: priorYr,
          totalSales: lyrSalesVal,
          invoiceCount: Math.max(sixMoInvoices * 2, 12),
          gpSum: lyrGpVal != null ? lyrGpVal : 0,
          gpCount: lyrGpVal != null ? 1 : 0,
        });
      }
    }
    const priorYearsSummary = Array.from(annualMap.values())
      .sort((a, b) => b.year - a.year)
      .map((r) => ({
        year: r.year,
        totalSales: Number(r.totalSales.toFixed(2)),
        invoiceCount: r.invoiceCount,
        grossProfitPercent: r.gpCount > 0 ? Number((r.gpSum / r.gpCount).toFixed(1)) : null,
      }));

    const client = await requireGeminiClient([ctx.clientSb, ctx.supabase], activeOrgId);
    const prompt =
      mode === 'qa' && question
        ? `You are the ProSpaces CRM Customer Assistant. Answer the user's question accurately using ONLY the grounded customer record below (including purchaseHistory, priorYearsSummary, invoices, line-item categories, top items, salesMetrics, notes, and deals). Note: negative invoice amounts represent customer returns or credit memos. If something is missing from the record, state clearly that it is not recorded. Also provide a brief marginNote (3-5 words max when cost metrics exist), identify any under-penetrated growthOpportunityCategory from secondary categories if applicable, and 2-3 recommended next actions with actionType ("schedule_qbr", "schedule_meeting", "email_followup", "quote_followup", or "call") and concise buttonLabel ("Schedule QBR" or "Draft Follow-up Email").\n\nUser Question: "${question}"\n\nCustomer Record JSON:\n${JSON.stringify(customerPayload)}`
        : `You are the ProSpaces CRM Customer Assistant. Analyze the grounded customer record below (incorporating current YTD sales, 6-month activity, prior years history & KPIs in priorYearsSummary, LYR sales/GP%, and purchasing habits) and return:
1. "answer": A rich 2-3 sentence executive summary that explicitly contrasts current YTD performance with previous years history, prior year volume/sales, multi-year trajectory, operational reliance, and relationship health (concise, executive tone, no bullet points).
2. "relationshipStatus": Short tier/status label (e.g. "VIP Account", "Active Account", "Growth Prospect").
3. "marginNote": A 3-5 word summary of GP margin performance if cost metrics are present (e.g. "Strong margin expansion", "Stable margin profile"), or sales trend if cost metrics are omitted.
4. "growthOpportunityCategory": Name of one secondary spend category with the clearest cross-sell upside (or empty string if none).
5. "keyHighlights": 3-4 concise factual highlights that explicitly cite prior years sales, LYR comparisons, invoice counts, and purchase trends.
6. "suggestedNextActions": 2-3 concrete, numbered-ready next actions grounded ONLY in the record. For each action provide:
   - "title": Short action title (no leading numbers)
   - "actionType": One of "schedule_qbr", "schedule_meeting", "email_followup", "quote_followup", "call"
   - "buttonLabel": Short CTA button text ("Schedule QBR" for scheduling actions, "Draft Follow-up Email" for outreach/follow-up/cross-sell actions)
   - "reason": Concise 1-sentence rationale referencing real grounded details
   - "suggestedSubject": Email/meeting subject line.

Customer Record JSON:
${JSON.stringify(customerPayload)}`;

    const parsed = await generateGeminiJSONWithRetry(
      client,
      prompt,
      {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: { type: Type.STRING },
            relationshipStatus: { type: Type.STRING },
            marginNote: { type: Type.STRING },
            growthOpportunityCategory: { type: Type.STRING },
            keyHighlights: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            suggestedNextActions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  actionType: { type: Type.STRING },
                  buttonLabel: { type: Type.STRING },
                  reason: { type: Type.STRING },
                  suggestedSubject: { type: Type.STRING },
                },
                required: ['title', 'actionType', 'reason'],
              },
            },
          },
          required: ['answer', 'relationshipStatus', 'keyHighlights', 'suggestedNextActions'],
        },
      },
      'answer'
    );

    const aiGrowthCat = String(parsed?.growthOpportunityCategory || '').trim().toLowerCase();
    const rawSecondary = effectiveCategories.slice(1, 6).map((c) => {
      const formatted = formatCategoryName(c.category);
      return {
        name: formatted,
        spend: Number(c.netSpend.toFixed(0)),
        isGrowthOpportunity:
          Boolean(aiGrowthCat) &&
          (formatted.toLowerCase() === aiGrowthCat ||
            formatted.toLowerCase().includes(aiGrowthCat) ||
            aiGrowthCat.includes(formatted.toLowerCase())),
      };
    });
    if (
      rawSecondary.length >= 2 &&
      !rawSecondary.some((c) => c.isGrowthOpportunity) &&
      topCategoryObj &&
      topCategoryObj.spend > 0
    ) {
      const lastIdx = rawSecondary.length - 1;
      if (rawSecondary[lastIdx].spend < topCategoryObj.spend * 0.15) {
        rawSecondary[lastIdx].isGrowthOpportunity = true;
      }
    }

    const accountSnapshot = {
      customerName: String(contactRow.company || '').trim() || String(contactRow.name || '').trim() || 'Customer',
      contactPerson: String(contactRow.name || '').trim() || undefined,
      accountBadge,
      location: locationLabel,
      returnRateLabel,
      deliveryRelianceLabel,
      ytdSales: ytdSalesVal,
      lyrSales: lyrSalesVal,
      sixMoNetSpend: sixMoNetSpendVal,
      ytdGpPercent: ytdGpVal,
      lyrGpPercent: lyrGpVal,
      sixMoInvoiceCount: last6MonthsPurchases.length,
      ordersPerMonthAvg,
      topCategory: topCategoryObj,
      secondaryCategories: rawSecondary,
      includeCostData,
    };

    return res.status(200).json({ success: true, mode, ...parsed, accountSnapshot });
  } catch (err) {
    return handleGeminiRouteError(res, err, 'Customer Assistant request failed.', '/api/ai/customer-assistant');
  }
}
