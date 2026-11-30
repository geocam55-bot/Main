import React, { useState, useEffect } from 'react';
import {
  X,
  Maximize2,
  Mail,
  Phone,
  Building,
  DollarSign,
  Calendar,
  CheckSquare,
  Tag,
  MapPin,
  TrendingUp,
  ExternalLink,
  Edit,
  Save,
  Clock,
  Plus,
  Copy,
  Check,
  ChevronDown,
  User,
  ShieldCheck,
  Sparkles,
  ArrowRight,
  MessageSquare,
  Loader2,
  RefreshCw
} from 'lucide-react';
import { Button } from '../ui/button';
import { toast } from 'sonner';
import { contactsAPI, bidsAPI, notesAPI, appointmentsAPI } from '../../utils/api';
import {
  askCustomerAssistant,
  runEmailWriter,
  type CustomerAssistantResponse,
} from '../../utils/ai-client';
import { AICustomerSummaryCard } from '../crm/AICustomerSummaryCard';

interface AttioSidePeekDrawerProps {
  contact: any | null;
  isOpen: boolean;
  initialTab?: 'attributes' | 'timeline' | 'deals' | 'ai';
  onClose: () => void;
  onOpenFullDetail?: (contact: any) => void;
  onUpdateContact?: (updated: any) => void;
  user: any;
}

export function AttioSidePeekDrawer({
  contact,
  isOpen,
  initialTab = 'attributes',
  onClose,
  onOpenFullDetail,
  onUpdateContact,
  user
}: AttioSidePeekDrawerProps) {
  const [activeTab, setActiveTab] = useState<'attributes' | 'timeline' | 'deals' | 'ai'>('attributes');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [status, setStatus] = useState<string>(contact?.status || 'Prospect');
  const [notes, setNotes] = useState<any[]>([]);
  const [newNoteText, setNewNoteText] = useState('');
  const [isAddingNote, setIsAddingNote] = useState(false);
  const [deals, setDeals] = useState<any[]>([]);
  const [isLoadingDeals, setIsLoadingDeals] = useState(false);
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [contactNotes, setContactNotes] = useState('');
  const [aiResult, setAiResult] = useState<CustomerAssistantResponse | null>(null);
  const [isLoadingAI, setIsLoadingAI] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiQuestion, setAiQuestion] = useState('');
  const [draftedEmail, setDraftedEmail] = useState<{ subject: string; body: string } | null>(null);
  const [isDraftingEmail, setIsDraftingEmail] = useState(false);
  const [qbrAction, setQbrAction] = useState<{ title: string; reason: string; date: string; time: string } | null>(null);
  const [isSavingQBR, setIsSavingQBR] = useState(false);

  // Sync internal state when contact changes
  useEffect(() => {
    if (contact) {
      setActiveTab(initialTab);
      setStatus(contact.status || 'Prospect');
      setContactNotes(contact.notes || '');
      setAiResult(null);
      setAiError(null);
      setDraftedEmail(null);
      setQbrAction(null);

      // Load deals for contact
      setIsLoadingDeals(true);
      bidsAPI.getAll('team')
        .then(res => {
          if (res?.bids) {
            const contactId = contact.id?.toLowerCase();
            const contactEmail = contact.email?.toLowerCase();
            const contactName = contact.name?.toLowerCase();
            const matched = res.bids.filter((b: any) => {
              const bId = (b.contactId || b.customerId || '').toLowerCase();
              const bEmail = (b.contactEmail || b.email || '').toLowerCase();
              const bName = (b.contactName || b.customerName || '').toLowerCase();
              return (contactId && bId === contactId) || (contactEmail && bEmail === contactEmail) || (contactName && bName === contactName);
            });
            setDeals(matched);
          }
        })
        .catch(() => {})
        .finally(() => setIsLoadingDeals(false));
    }
  }, [contact, initialTab]);

  // Auto-load AI summary when opened directly on the AI Summary tab
  useEffect(() => {
    if (isOpen && contact && initialTab === 'ai' && !aiResult && !isLoadingAI) {
      handleRunSidePeekAI('summary');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, contact?.id, initialTab]);

  // Handle ESC key to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !contact) return null;

  const handleCopy = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    toast.success(`Copied ${fieldName} to clipboard`);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleStatusChange = async (newStatus: string) => {
    setStatus(newStatus);
    try {
      const updated = { ...contact, status: newStatus };
      await contactsAPI.update(contact.id, { status: newStatus });
      toast.success(`Status updated to "${newStatus}"`);
      if (onUpdateContact) onUpdateContact(updated);
    } catch (err: any) {
      toast.error('Failed to update status');
      setStatus(contact.status);
    }
  };

  const handleAddQuickNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteText.trim()) return;
    setIsAddingNote(true);
    try {
      const updatedNotes = contactNotes
        ? `${newNoteText}\n---\n${contactNotes}`
        : newNoteText;
      
      await contactsAPI.update(contact.id, { notes: updatedNotes });
      setContactNotes(updatedNotes);
      setNewNoteText('');
      toast.success('Note added to timeline');
      if (onUpdateContact) onUpdateContact({ ...contact, notes: updatedNotes });
    } catch (err) {
      toast.error('Failed to save note');
    } finally {
      setIsAddingNote(false);
    }
  };

  const includeCostData = ['admin', 'super_admin', 'director', 'manager'].includes(
    String(user?.role || '').toLowerCase()
  );

  const handleRunSidePeekAI = async (mode: 'summary' | 'qa', customQ?: string) => {
    const q = (customQ ?? aiQuestion).trim();
    if (mode === 'qa' && !q) {
      toast.error('Enter a question to ask AI.');
      return;
    }
    setActiveTab('ai');
    setIsLoadingAI(true);
    setAiError(null);
    setDraftedEmail(null);
    setQbrAction(null);
    try {
      const res = await askCustomerAssistant({
        contactId: contact.id,
        mode,
        question: mode === 'qa' ? q : undefined,
        includeCostData,
        organizationId: user?.organizationId || user?.organization_id,
        email: user?.email,
        recentDeals: deals.slice(0, 10).map((d) => ({
          title: d.title || d.projectName,
          status: d.status,
          amount: Number(d.amount || d.total || 0),
          date: d.created_at || d.createdAt,
          notes: d.notes || '',
        })),
      });
      setAiResult(res);
    } catch (err: any) {
      const msg = err?.message || 'Unable to load AI customer summary.';
      setAiError(msg);
      toast.error(msg);
    } finally {
      setIsLoadingAI(false);
    }
  };

  const handleDraftFollowupFromSidePeek = async (act: { title: string; reason: string; suggestedSubject?: string }) => {
    setIsDraftingEmail(true);
    try {
      const res = await runEmailWriter({
        mode: 'followup',
        tone: 'professional',
        prompt: act.reason || act.title,
        currentSubject: act.suggestedSubject || `Follow-up: ${contact.company || contact.name}`,
        recipientName: contact.name,
        recipientCompany: contact.company,
        contactId: contact.id,
      });
      setDraftedEmail({
        subject: res.subject || act.suggestedSubject || `Follow-up: ${contact.company || contact.name}`,
        body: res.body || '',
      });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to draft follow-up email.');
    } finally {
      setIsDraftingEmail(false);
    }
  };

  const handleScheduleQBRFromSidePeek = (act: { title: string; reason: string }) => {
    const defaultDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    setQbrAction({
      title: `${act.title.replace(/^\s*\d+[\.\)]\s*/, '')} — ${contact.company || contact.name}`,
      reason: act.reason,
      date: defaultDate,
      time: '10:00',
    });
  };

  const handleConfirmSidePeekQBR = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qbrAction) return;
    setIsSavingQBR(true);
    try {
      const start = new Date(`${qbrAction.date}T${qbrAction.time || '10:00'}`);
      const end = new Date(start.getTime() + 60 * 60 * 1000);
      await appointmentsAPI.create({
        title: qbrAction.title,
        description: qbrAction.reason,
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        location: [contact.address, contact.city, contact.province].filter(Boolean).join(', ') || 'Office / Video Call',
        contact_id: contact.id,
      });
      toast.success('Appointment scheduled and linked to contact!');
      setQbrAction(null);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to schedule appointment.');
    } finally {
      setIsSavingQBR(false);
    }
  };

  const statusColors: Record<string, { bg: string; text: string; dot: string; border: string }> = {
    Active: { bg: 'bg-emerald-50 dark:bg-emerald-950/60', text: 'text-emerald-700 dark:text-emerald-300', dot: 'bg-emerald-500', border: 'border-emerald-200 dark:border-emerald-800' },
    Prospect: { bg: 'bg-blue-50 dark:bg-blue-950/60', text: 'text-blue-700 dark:text-blue-300', dot: 'bg-blue-500', border: 'border-blue-200 dark:border-blue-800' },
    Lead: { bg: 'bg-purple-50 dark:bg-purple-950/60', text: 'text-purple-700 dark:text-purple-300', dot: 'bg-purple-500', border: 'border-purple-200 dark:border-purple-800' },
    VIP: { bg: 'bg-amber-50 dark:bg-amber-950/60', text: 'text-amber-700 dark:text-amber-300', dot: 'bg-amber-500', border: 'border-amber-200 dark:border-amber-800' },
    Inactive: { bg: 'bg-slate-100 dark:bg-slate-800', text: 'text-slate-600 dark:text-slate-400', dot: 'bg-slate-400', border: 'border-slate-200 dark:border-slate-700' }
  };

  const currentStatusTheme = statusColors[status] || statusColors.Prospect;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-slate-950/40 backdrop-blur-[2px] flex justify-end animate-in fade-in duration-200 select-text">
      {/* Click outside backdrop */}
      <div className="flex-1" onClick={onClose} />

      {/* Attio-Style Side Peek Panel */}
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col animate-in slide-in-from-right duration-250 ease-out">
        
        {/* ── Top Bar with Actions & Mode Switcher ── */}
        <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-slate-900 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-slate-700 dark:text-slate-200">Contact Record</span>
            <span>/</span>
            <span className="font-mono text-[11px] text-slate-400">ID: {contact.id?.slice(0, 8)}</span>
          </div>

          <div className="flex items-center gap-1.5">
            {onOpenFullDetail && (
              <button
                type="button"
                onClick={() => onOpenFullDetail(contact)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                title="Expand to Full Page"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Full Peek</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              title="Close (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* ── Attio Profile Header ── */}
        <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/20 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-700 dark:from-slate-800 dark:to-slate-950 text-white font-bold text-lg flex items-center justify-center shadow-md border border-slate-700/50 shrink-0">
                {(contact.name || contact.company || 'C').charAt(0).toUpperCase()}
              </div>

              <div>
                <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
                  {contact.name}
                </h2>
                <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 flex-wrap">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {contact.company || 'Direct Client'}
                  </span>
                  {contact.trade && (
                    <>
                      <span>·</span>
                      <span>{contact.trade}</span>
                    </>
                  )}
                  {contact.priceLevel && (
                    <>
                      <span>·</span>
                      <span className="font-mono text-blue-600 dark:text-blue-400">{contact.priceLevel}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Attio Status Dropdown Pill */}
            <div className="relative shrink-0">
              <select
                value={status}
                onChange={(e) => handleStatusChange(e.target.value)}
                className={`text-xs font-semibold px-3 py-1.5 rounded-full border cursor-pointer appearance-none pr-7 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-all ${currentStatusTheme.bg} ${currentStatusTheme.text} ${currentStatusTheme.border}`}
              >
                <option value="Prospect">● Prospect</option>
                <option value="Active">● Active Customer</option>
                <option value="VIP">● VIP Account</option>
                <option value="Lead">● Warm Lead</option>
                <option value="Inactive">● Inactive</option>
              </select>
              <ChevronDown className="h-3 w-3 absolute right-2.5 top-2.5 pointer-events-none opacity-60" />
            </div>
          </div>

          {/* Attio Quick Action Bar */}
          <div className="flex items-center gap-2 mt-4 pt-4 border-t border-slate-200/60 dark:border-slate-800/60 flex-wrap">
            {contact.email && (
              <a
                href={`mailto:${contact.email}`}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium shadow-xs transition-colors"
              >
                <Mail className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                <span>Email</span>
              </a>
            )}

            {contact.phone && (
              <a
                href={`tel:${contact.phone}`}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium shadow-xs transition-colors"
              >
                <Phone className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Call</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => handleCopy(`${window.location.origin}/contacts?id=${contact.id}`, 'Contact Link')}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium shadow-xs transition-colors cursor-pointer"
            >
              {copiedField === 'Contact Link' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-slate-400" />}
              <span>Copy Link</span>
            </button>

            <button
              type="button"
              onClick={() => handleRunSidePeekAI('summary')}
              disabled={isLoadingAI}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-medium shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              {isLoadingAI ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              <span>AI Summary</span>
            </button>
          </div>
        </div>

        {/* ── Attio Segmented View Tabs ── */}
        <div className="px-6 border-b border-slate-200 dark:border-slate-800 flex items-center gap-6 text-xs font-semibold bg-white dark:bg-slate-900 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('attributes')}
            className={`py-3 relative cursor-pointer transition-colors ${
              activeTab === 'attributes'
                ? 'text-blue-600 dark:text-blue-400 border-b-2 border-blue-600 dark:border-blue-400'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Attributes & Info
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('timeline')}
            className={`py-3 relative cursor-pointer transition-colors flex items-center gap-1.5 ${
              activeTab === 'timeline'
                ? 'text-blue-600 dark:text-blue-400 border-b-2 border-blue-600 dark:border-blue-400'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span>Timeline & Notes</span>
            {contactNotes && <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('deals')}
            className={`py-3 relative cursor-pointer transition-colors flex items-center gap-1.5 ${
              activeTab === 'deals'
                ? 'text-blue-600 dark:text-blue-400 border-b-2 border-blue-600 dark:border-blue-400'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span>Deals & Quotes</span>
            {deals.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {deals.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('ai');
              if (!aiResult && !isLoadingAI) {
                handleRunSidePeekAI('summary');
              }
            }}
            className={`py-3 relative cursor-pointer transition-colors flex items-center gap-1.5 ${
              activeTab === 'ai'
                ? 'text-indigo-600 dark:text-indigo-400 border-b-2 border-indigo-600 dark:border-indigo-400'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>AI Summary</span>
          </button>
        </div>

        {/* ── Tab Content Container ── */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          
          {/* 1. ATTRIBUTES TAB (Attio 2-Column Key-Value Grid) */}
          {activeTab === 'attributes' && (
            <div className="space-y-6">
              
              {/* Sales & Metric Highlights */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl">
                  <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">YTD Sales</span>
                  <span className="text-base font-bold text-slate-900 dark:text-white mt-0.5 block">
                    {contact.ytdSales ? `$${Number(contact.ytdSales).toLocaleString()}` : '$0.00'}
                  </span>
                </div>

                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl">
                  <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">YTD GP %</span>
                  <span className="text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5 block">
                    {contact.ytdGpPercent ? `${contact.ytdGpPercent}%` : '—'}
                  </span>
                </div>

                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl col-span-2 sm:col-span-1">
                  <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">Pricing Tier</span>
                  <span className="text-base font-bold text-blue-600 dark:text-blue-400 mt-0.5 block">
                    {contact.priceLevel || 'Tier 1 Standard'}
                  </span>
                </div>
              </div>

              {/* Attio Key-Value Attributes Grid */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                
                {/* Email Attribute */}
                <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors group">
                  <span className="text-xs text-slate-400 font-medium w-36 shrink-0 flex items-center gap-2">
                    <Mail className="h-3.5 w-3.5" />
                    <span>Email Address</span>
                  </span>
                  <div className="flex items-center gap-2 min-w-0 flex-1 justify-end">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate font-mono">
                      {contact.email || '—'}
                    </span>
                    {contact.email && (
                      <button
                        type="button"
                        onClick={() => handleCopy(contact.email, 'Email')}
                        className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded transition-opacity"
                        title="Copy Email"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Phone Attribute */}
                <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors group">
                  <span className="text-xs text-slate-400 font-medium w-36 shrink-0 flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5" />
                    <span>Phone Number</span>
                  </span>
                  <div className="flex items-center gap-2 min-w-0 flex-1 justify-end">
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate font-mono">
                      {contact.phone || '—'}
                    </span>
                    {contact.phone && (
                      <button
                        type="button"
                        onClick={() => handleCopy(contact.phone, 'Phone')}
                        className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded transition-opacity"
                        title="Copy Phone"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Company Attribute */}
                <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <span className="text-xs text-slate-400 font-medium w-36 shrink-0 flex items-center gap-2">
                    <Building className="h-3.5 w-3.5" />
                    <span>Company Name</span>
                  </span>
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {contact.company || 'Direct Customer'}
                  </span>
                </div>

                {/* Trade Attribute */}
                <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <span className="text-xs text-slate-400 font-medium w-36 shrink-0 flex items-center gap-2">
                    <Tag className="h-3.5 w-3.5" />
                    <span>Trade / Specialization</span>
                  </span>
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {contact.trade || 'General Building'}
                  </span>
                </div>

                {/* Address Attribute */}
                <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <span className="text-xs text-slate-400 font-medium w-36 shrink-0 flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5" />
                    <span>Location</span>
                  </span>
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 text-right truncate max-w-[260px]">
                    {[contact.address, contact.city, contact.province, contact.postalCode].filter(Boolean).join(', ') || 'No address logged'}
                  </span>
                </div>

                {/* Account Owner */}
                <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <span className="text-xs text-slate-400 font-medium w-36 shrink-0 flex items-center gap-2">
                    <User className="h-3.5 w-3.5" />
                    <span>Account Owner</span>
                  </span>
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 font-mono">
                    {contact.accountOwnerNumber || user.email || 'Unassigned'}
                  </span>
                </div>

                {/* Legacy Number */}
                <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                  <span className="text-xs text-slate-400 font-medium w-36 shrink-0 flex items-center gap-2">
                    <Clock className="h-3.5 w-3.5" />
                    <span>Legacy ID</span>
                  </span>
                  <span className="text-xs font-medium text-slate-500 font-mono">
                    {contact.legacyNumber || '—'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* 2. TIMELINE & NOTES TAB */}
          {activeTab === 'timeline' && (
            <div className="space-y-5">
              
              {/* Quick Note Composer */}
              <form onSubmit={handleAddQuickNote} className="space-y-2.5">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                  Add Activity Note
                </label>
                <div className="relative">
                  <textarea
                    rows={3}
                    value={newNoteText}
                    onChange={(e) => setNewNoteText(e.target.value)}
                    placeholder="Log a call summary, quote requirement, or client update..."
                    className="w-full p-3 text-xs bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-slate-900 dark:text-white placeholder:text-slate-400 resize-none"
                  />
                  <div className="flex justify-end mt-2">
                    <button
                      type="submit"
                      disabled={isAddingNote || !newNoteText.trim()}
                      className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl text-xs transition-colors shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{isAddingNote ? 'Saving...' : 'Log Note'}</span>
                    </button>
                  </div>
                </div>
              </form>

              {/* Timeline Stream */}
              <div className="space-y-3 pt-2">
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                  Activity History
                </span>

                {contactNotes ? (
                  <div className="p-4 bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800 rounded-2xl text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed font-sans">
                    {contactNotes}
                  </div>
                ) : (
                  <div className="py-8 text-center text-slate-400 text-xs">
                    No notes logged yet. Use the composer above to log the first update.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. DEALS & QUOTES TAB */}
          {activeTab === 'deals' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Associated Deals & Estimates
                </span>
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 font-mono">
                  Total: ${deals.reduce((sum, d) => sum + Number(d.total || d.amount || 0), 0).toLocaleString()}
                </span>
              </div>

              {isLoadingDeals ? (
                <div className="py-8 text-center text-slate-400 text-xs">
                  Loading deals pipeline...
                </div>
              ) : deals.length > 0 ? (
                <div className="space-y-2.5">
                  {deals.map((deal) => (
                    <div
                      key={deal.id}
                      className="p-3.5 bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 rounded-2xl hover:border-blue-400 transition-colors shadow-xs flex items-center justify-between"
                    >
                      <div>
                        <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                          {deal.projectName || deal.title || 'Untitled Deal'}
                        </h4>
                        <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                          <span>{deal.date || deal.createdAt || 'Recent'}</span>
                          {deal.status && (
                            <>
                              <span>·</span>
                              <span className="text-blue-600 dark:text-blue-400 font-medium">{deal.status}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-xs font-bold font-mono text-slate-900 dark:text-white block">
                          ${Number(deal.total || deal.amount || 0).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-10 text-center text-slate-400 text-xs bg-slate-50/50 dark:bg-slate-900/50 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                  <DollarSign className="h-8 w-8 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
                  <p>No active deals or estimates associated with this contact.</p>
                </div>
              )}
            </div>
          )}

          {/* 4. AI SUMMARY TAB */}
          {activeTab === 'ai' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={aiQuestion}
                  onChange={(e) => setAiQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleRunSidePeekAI('qa');
                    }
                  }}
                  placeholder={`Ask AI about ${contact.company || contact.name}...`}
                  className="flex-1 px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
                <button
                  type="button"
                  onClick={() => handleRunSidePeekAI('qa')}
                  disabled={isLoadingAI}
                  className="px-3 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition cursor-pointer disabled:opacity-50"
                >
                  Ask
                </button>
                <button
                  type="button"
                  onClick={() => handleRunSidePeekAI('summary')}
                  disabled={isLoadingAI}
                  className="px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
                  title="Refresh Summary"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isLoadingAI ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {isLoadingAI && (
                <div className="py-12 text-center text-slate-500 text-xs flex flex-col items-center gap-2">
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
                  <span>Analyzing purchase history, margin profile &amp; recommended actions...</span>
                </div>
              )}

              {aiError && !isLoadingAI && (
                <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs">
                  {aiError}
                </div>
              )}

              {aiResult && !isLoadingAI && (
                <AICustomerSummaryCard
                  result={aiResult}
                  contact={contact}
                  includeCostData={includeCostData}
                  compact
                  onDraftEmail={handleDraftFollowupFromSidePeek}
                  onScheduleAction={handleScheduleQBRFromSidePeek}
                />
              )}

              {qbrAction && (
                <form
                  onSubmit={handleConfirmSidePeekQBR}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-blue-600" />
                      Schedule Appointment
                    </span>
                    <button
                      type="button"
                      onClick={() => setQbrAction(null)}
                      className="text-xs text-slate-400 hover:text-slate-700"
                    >
                      Cancel
                    </button>
                  </div>
                  <input
                    type="text"
                    value={qbrAction.title}
                    onChange={(e) => setQbrAction({ ...qbrAction, title: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                    required
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="date"
                      value={qbrAction.date}
                      onChange={(e) => setQbrAction({ ...qbrAction, date: e.target.value })}
                      className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      required
                    />
                    <input
                      type="time"
                      value={qbrAction.time}
                      onChange={(e) => setQbrAction({ ...qbrAction, time: e.target.value })}
                      className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg"
                      required
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={isSavingQBR}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                    >
                      {isSavingQBR ? 'Saving...' : 'Confirm Meeting'}
                    </button>
                  </div>
                </form>
              )}

              {(isDraftingEmail || draftedEmail) && (
                <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-blue-600" />
                      AI Follow-up Email Draft
                    </span>
                    <button
                      type="button"
                      onClick={() => setDraftedEmail(null)}
                      className="text-xs text-slate-400 hover:text-slate-700"
                    >
                      Dismiss
                    </button>
                  </div>
                  {isDraftingEmail ? (
                    <div className="py-4 text-xs text-slate-500 flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                      <span>Drafting personalized email...</span>
                    </div>
                  ) : draftedEmail && (
                    <>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Subject: {draftedEmail.subject}
                      </p>
                      <pre className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-sans bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                        {draftedEmail.body}
                      </pre>
                      <div className="flex items-center gap-2 justify-end">
                        <button
                          type="button"
                          onClick={() => handleCopy(`Subject: ${draftedEmail.subject}\n\n${draftedEmail.body}`, 'Email Draft')}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          Copy Draft
                        </button>
                        {contact.email && (
                          <a
                            href={`mailto:${encodeURIComponent(contact.email)}?subject=${encodeURIComponent(draftedEmail.subject)}&body=${encodeURIComponent(draftedEmail.body)}`}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                          >
                            Open in Mail App
                          </a>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

        </div>

        {/* ── Attio Footer ── */}
        <div className="px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex items-center justify-between text-xs text-slate-400 shrink-0">
          <span>Created: {contact.createdAt ? new Date(contact.createdAt).toLocaleDateString() : 'Active'}</span>
          {onOpenFullDetail && (
            <button
              type="button"
              onClick={() => onOpenFullDetail(contact)}
              className="text-blue-600 dark:text-blue-400 font-semibold hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>Open Full Record</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>

      </div>
    </div>
  );
}
