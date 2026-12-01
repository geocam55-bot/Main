import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Sparkles, Wand2, Target, Send, CheckCircle2, Loader2, ArrowRight, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { User } from '../../App';
import { campaignsAPI, contactsAPI } from '../../utils/api';
import { runEmailWriter, type EmailTone } from '../../utils/ai-client';

interface AIMarketingAssistantProps {
  user: User;
}

const TONE_MAP: Record<string, EmailTone> = {
  'Professional & Engaging': 'professional',
  'Urgent & Action-Oriented': 'persuasive',
  'Warm & Relationship-Driven': 'friendly',
  'Authoritative & Industry Expert': 'direct',
};

export function AIMarketingAssistant({ user }: AIMarketingAssistantProps) {
  const [prompt, setPrompt] = useState('');
  const [targetSegment, setTargetSegment] = useState('All Contacts');
  const [campaignType, setCampaignType] = useState('Promotional Email');
  const [tone, setTone] = useState('Professional & Engaging');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [generatedContent, setGeneratedContent] = useState<{
    subject: string;
    body: string;
    headline: string;
    callToAction: string;
    audienceSummary: string;
    summaryPoints?: string[];
  } | null>(null);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [contactsCount, setContactsCount] = useState(0);

  useEffect(() => {
    contactsAPI.getAll('team').then((res) => {
      setContactsCount(res?.contacts?.length || 0);
    }).catch(() => {});
  }, []);

  const handleGenerate = async () => {
    if (!prompt.trim()) return;
    setIsGenerating(true);
    setSavedSuccess(false);
    setErrorMessage(null);
    try {
      const mappedTone = TONE_MAP[tone] || 'professional';
      const data = await runEmailWriter({
        mode: 'draft',
        tone: mappedTone,
        prompt: `${campaignType} for ${targetSegment}: ${prompt.trim()}`,
        contextSummary: `Campaign Format: ${campaignType}. Target Audience Segment: ${targetSegment}. Tone Preference: ${tone}. Return polished B2B/contractor campaign email copy with a compelling subject line and concise key takeaways.`,
        organizationId: user.organizationId || user.organization_id,
        email: user.email,
      });

      if (data?.success && (data.body || data.subject)) {
        const points = Array.isArray(data.summaryPoints) ? data.summaryPoints.filter(Boolean) : [];
        setGeneratedContent({
          subject: data.subject || `${campaignType}: ${prompt.trim().slice(0, 50)}`,
          headline: points[0] || data.subject || `${campaignType} for ${targetSegment}`,
          body: data.body || '',
          callToAction: points[1] || 'View Offer & Request Quote',
          audienceSummary: points.length > 0
            ? points.join(' • ')
            : `Targeted ${campaignType.toLowerCase()} tailored for ${targetSegment}.`,
          summaryPoints: points,
        });
      } else {
        throw new Error('AI generation returned an empty response.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Failed to generate campaign copy with AI.';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveCampaign = async () => {
    if (!generatedContent) return;
    try {
      await campaignsAPI.create({
        name: generatedContent.subject,
        subject: generatedContent.subject,
        content: generatedContent.body,
        status: 'draft',
        type: campaignType,
        target_segment: targetSegment,
        organization_id: user.organizationId || user.organization_id,
      });
      setSavedSuccess(true);
      toast.success('Campaign saved as draft.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not save draft campaign.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-rose-600 via-orange-600 to-amber-600 p-8 text-white shadow-xl">
        <div className="absolute right-0 top-0 translate-x-8 -translate-y-8 opacity-10">
          <Sparkles className="h-64 w-64" />
        </div>
        <div className="relative z-10 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 backdrop-blur-md text-xs font-semibold mb-3">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Gemini AI Marketing Co-Pilot</span>
          </div>
          <h2 className="text-2xl md:text-3xl font-bold tracking-tight">
            AI Campaign &amp; Content Studio
          </h2>
          <p className="text-rose-100 text-sm mt-2 leading-relaxed">
            Generate high-converting email copy, contractor promotions, segmented newsletters, and strategic marketing outreach in seconds powered by Gemini.
          </p>
        </div>
      </div>

      {/* Generator Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1 shadow-sm">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Wand2 className="h-4 w-4 text-rose-600" />
              Campaign Parameters
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400 block mb-1.5">
                Campaign Prompt / Objective
              </label>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g. Spring lumber bulk ordering promotion for active construction accounts..."
                rows={4}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400 block mb-1.5">
                Target Audience Segment
              </label>
              <select
                value={targetSegment}
                onChange={(e) => setTargetSegment(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <option value="All Contacts">All Contacts ({contactsCount} leads)</option>
                <option value="VIP Accounts & Contractors">VIP Accounts &amp; Contractors</option>
                <option value="Building Materials Buyers">Building Materials Buyers</option>
                <option value="Inactive Accounts (Re-engagement)">Inactive Accounts (Re-engagement)</option>
                <option value="Plumbing & Hardware Buyers">Plumbing &amp; Hardware Buyers</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400 block mb-1.5">
                Campaign Format
              </label>
              <select
                value={campaignType}
                onChange={(e) => setCampaignType(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <option value="Promotional Email">Promotional Email</option>
                <option value="Newsletter">Monthly Newsletter</option>
                <option value="Re-engagement Drip">Re-engagement Drip</option>
                <option value="Product Launch Announcement">Product Launch Announcement</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400 block mb-1.5">
                Tone of Voice
              </label>
              <select
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <option value="Professional & Engaging">Professional &amp; Engaging</option>
                <option value="Urgent & Action-Oriented">Urgent &amp; Action-Oriented</option>
                <option value="Warm & Relationship-Driven">Warm &amp; Relationship-Driven</option>
                <option value="Authoritative & Industry Expert">Authoritative &amp; Industry Expert</option>
              </select>
            </div>

            <Button
              onClick={handleGenerate}
              disabled={isGenerating || !prompt.trim()}
              className="w-full bg-gradient-to-r from-rose-600 to-orange-600 text-white hover:from-rose-700 hover:to-orange-700 font-medium py-2.5 rounded-xl shadow-md cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Generating AI Campaign...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-2" />
                  Generate Campaign with AI
                </>
              )}
            </Button>
          </CardContent>
        </Card>

        {/* AI Preview Output */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <Target className="h-4 w-4 text-rose-600" />
                AI Generated Campaign Preview
              </CardTitle>
              {generatedContent && (
                <div className="flex items-center gap-2">
                  <Button
                    onClick={handleSaveCampaign}
                    disabled={savedSuccess}
                    variant="outline"
                    className="text-xs gap-1.5 border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
                  >
                    {savedSuccess ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        Saved to Campaigns
                      </>
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5" />
                        Save as Draft Campaign
                      </>
                    )}
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent>
              {errorMessage && (
                <div className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 px-4 py-3 flex items-start gap-2.5 text-sm text-red-700 dark:text-red-300">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}
              {!generatedContent && !isGenerating ? (
                <div className="text-center py-16 text-slate-400">
                  <Sparkles className="h-12 w-12 mx-auto mb-3 opacity-40 text-rose-500" />
                  <p className="text-sm font-medium">No campaign generated yet</p>
                  <p className="text-xs mt-1">Enter your objectives and parameters on the left and click Generate.</p>
                </div>
              ) : isGenerating ? (
                <div className="text-center py-20">
                  <Loader2 className="h-10 w-10 animate-spin text-rose-600 mx-auto mb-4" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Crafting high-converting contractor copy with Gemini...</p>
                  <p className="text-xs text-slate-400 mt-1">Optimizing subject lines, engagement hooks, and CTAs.</p>
                </div>
              ) : generatedContent ? (
                <div className="space-y-6">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                    <div>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400 block mb-0.5">
                        Subject Line
                      </span>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        {generatedContent.subject}
                      </p>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400 block mb-0.5">
                        Headline
                      </span>
                      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        {generatedContent.headline}
                      </p>
                    </div>
                    {generatedContent.audienceSummary && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 p-2.5 rounded-lg border border-slate-100 dark:border-slate-700 flex items-start gap-2">
                        <Target className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
                        <span><strong>Audience Strategy:</strong> {generatedContent.audienceSummary}</span>
                      </div>
                    )}
                  </div>

                  <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                      Email Body Preview
                    </span>
                    <div className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {generatedContent.body}
                    </div>

                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                      <span className="text-xs text-slate-400">Call to Action Button:</span>
                      <span className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold shadow-md flex items-center gap-1.5">
                        {generatedContent.callToAction}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
