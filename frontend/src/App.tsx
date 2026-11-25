import React, { useEffect, useState, useCallback } from 'react';
import {
  Send,
  Clock,
  CheckCircle2,
  AlertCircle,
  Plus,
  Search,
  Upload,
  LogOut,
  Bell,
  X,
  RefreshCw,
  Mail,
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

interface Sender {
  id: string;
  email: string;
  hourlyLimit: number;
}

interface SlackIntegration {
  id: string;
  channelName: string;
  webhookUrl: string;
}

interface UserProfile {
  id: string;
  email: string;
  name: string;
  avatar?: string | null;
  senders: Sender[];
  slackIntegration?: SlackIntegration | null;
}

interface EmailJob {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  status: 'SCHEDULED' | 'SENDING' | 'RATE_LIMITED' | 'SENT' | 'FAILED';
  scheduledAt: string;
  sentAt?: string | null;
  error?: string | null;
  sender?: { email: string };
  senderEmail?: string;
}

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('outbox_token'));
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loadingUser, setLoadingUser] = useState<boolean>(true);

  const [activeTab, setActiveTab] = useState<'scheduled' | 'sent' | 'search'>('scheduled');
  const [scheduledEmails, setScheduledEmails] = useState<EmailJob[]>([]);
  const [sentEmails, setSentEmails] = useState<EmailJob[]>([]);
  const [searchResults, setSearchResults] = useState<EmailJob[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Compose Modal state
  const [showCompose, setShowCompose] = useState<boolean>(false);
  const [recipientsText, setRecipientsText] = useState<string>('');
  const [subject, setSubject] = useState<string>('');
  const [body, setBody] = useState<string>('');
  const [startTime, setStartTime] = useState<string>('');
  const [delaySeconds, setDelaySeconds] = useState<number>(2);
  const [hourlyLimit, setHourlyLimit] = useState<number>(200);
  const [selectedSenderId, setSelectedSenderId] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');

  // Slack Modal state
  const [showSlack, setShowSlack] = useState<boolean>(false);
  const [webhookUrl, setWebhookUrl] = useState<string>('');
  const [channelName, setChannelName] = useState<string>('#general');
  const [savingSlack, setSavingSlack] = useState<boolean>(false);

  // Capture OAuth token from callback URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    if (urlToken) {
      localStorage.setItem('outbox_token', urlToken);
      setToken(urlToken);
      window.history.replaceState({}, '', '/');
    }
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('outbox_token');
    setToken(null);
    setUser(null);
  }, []);

  // Fetch logged-in user
  useEffect(() => {
    if (!token) {
      setLoadingUser(false);
      return;
    }
    setLoadingUser(true);
    fetch(`${API_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error('Unauthorized');
        return res.json();
      })
      .then((data: UserProfile) => {
        setUser(data);
        if (data.senders?.length > 0) {
          setSelectedSenderId(data.senders[0].id);
          setHourlyLimit(data.senders[0].hourlyLimit || 200);
        }
        if (data.slackIntegration) {
          setWebhookUrl(data.slackIntegration.webhookUrl);
          setChannelName(data.slackIntegration.channelName);
        }
      })
      .catch(() => logout())
      .finally(() => setLoadingUser(false));
  }, [token, logout]);

  const fetchEmails = useCallback(async () => {
    if (!token) return;
    setRefreshing(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [schedRes, sentRes] = await Promise.all([
        fetch(`${API_URL}/api/emails/scheduled`, { headers }),
        fetch(`${API_URL}/api/emails/sent`, { headers }),
      ]);
      if (schedRes.ok) setScheduledEmails(await schedRes.json());
      if (sentRes.ok) setSentEmails(await sentRes.json());
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  // Initial load + 4s live polling
  useEffect(() => {
    if (!user) return;
    fetchEmails();
    const interval = setInterval(fetchEmails, 4000);
    return () => clearInterval(interval);
  }, [user, fetchEmails]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !searchQuery.trim()) return;
    setActiveTab('search');
    const res = await fetch(
      `${API_URL}/api/emails/search?q=${encodeURIComponent(searchQuery.trim())}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (res.ok) {
      setSearchResults(await res.json());
    }
  };

  const parseRecipients = (raw: string): string[] => {
    const matches = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
    return matches ? Array.from(new Set(matches)) : [];
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = String(event.target?.result || '');
      const extracted = parseRecipients(text);
      const existing = parseRecipients(recipientsText);
      const merged = Array.from(new Set([...existing, ...extracted]));
      setRecipientsText(merged.join('\n'));
    };
    reader.readAsText(file);
  };

  const handleScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const recipients = parseRecipients(recipientsText);
    if (recipients.length === 0) {
      setFormError('Please enter or upload at least one valid email address.');
      return;
    }
    if (!subject.trim() || !body.trim()) {
      setFormError('Subject and email body are required.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_URL}/api/emails/schedule`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          recipients,
          subject,
          body,
          startTime: startTime ? new Date(startTime).toISOString() : undefined,
          delayBetweenSeconds: Number(delaySeconds),
          hourlyLimit: Number(hourlyLimit),
          senderId: selectedSenderId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Failed to schedule emails');
        return;
      }
      setShowCompose(false);
      setRecipientsText('');
      setSubject('');
      setBody('');
      setStartTime('');
      setActiveTab('scheduled');
      fetchEmails();
    } catch {
      setFormError('Network error while scheduling emails.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveSlack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !webhookUrl.trim()) return;
    setSavingSlack(true);
    try {
      const res = await fetch(`${API_URL}/api/slack/connect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ webhookUrl: webhookUrl.trim(), channelName }),
      });
      if (res.ok) {
        const integration = await res.json();
        setUser((prev) => (prev ? { ...prev, slackIntegration: integration } : prev));
        setShowSlack(false);
      }
    } finally {
      setSavingSlack(false);
    }
  };

  const handleDisconnectSlack = async () => {
    if (!token) return;
    await fetch(`${API_URL}/api/slack/disconnect`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    setWebhookUrl('');
    setUser((prev) => (prev ? { ...prev, slackIntegration: null } : prev));
    setShowSlack(false);
  };

  if (loadingUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center">
        <RefreshCw className="w-6 h-6 animate-spin text-indigo-400" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center shadow-xl">
          <div className="w-12 h-12 rounded-xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center mx-auto mb-4">
            <Mail className="w-6 h-6 text-indigo-400" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight mb-2">Outbox Pulse</h1>
          <p className="text-sm text-slate-400 mb-6">
            Distributed email campaign scheduler with BullMQ rate limiting, Elasticsearch search, and Slack alerts.
          </p>
          <a
            href={`${API_URL}/api/auth/google`}
            className="w-full inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-medium py-2.5 px-4 rounded-lg transition"
          >
            Continue with Google
          </a>
        </div>
      </div>
    );
  }

  const parsedCount = parseRecipients(recipientsText).length;
  const displayedEmails =
    activeTab === 'scheduled'
      ? scheduledEmails
      : activeTab === 'sent'
      ? sentEmails
      : searchResults;

  const sentCount = sentEmails.filter((e) => e.status === 'SENT').length;
  const failedCount = sentEmails.filter((e) => e.status === 'FAILED').length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navbar */}
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 flex items-center justify-center">
              <Send className="w-4 h-4 text-white" />
            </div>
            <span className="font-bold text-lg tracking-tight">Outbox Pulse</span>
          </div>

          <form onSubmit={handleSearch} className="flex-1 max-w-md relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search recipient, subject, or body..."
              className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3 py-1.5 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </form>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowSlack(true)}
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border transition cursor-pointer ${
                user.slackIntegration
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              {user.slackIntegration ? `Slack (${user.slackIntegration.channelName})` : 'Slack Alerts'}
            </button>

            <div className="flex items-center gap-2 pl-2 border-l border-slate-800">
              {user.avatar && (
                <img src={user.avatar} alt={user.name} className="w-7 h-7 rounded-full" />
              )}
              <span className="text-sm text-slate-300 hidden sm:inline">{user.name}</span>
              <button
                onClick={logout}
                title="Logout"
                className="p-1.5 text-slate-400 hover:text-rose-400 transition cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 py-8">
        {/* Stats + Compose CTA */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3">
              <div className="text-xs text-slate-400">Queued</div>
              <div className="text-xl font-bold text-amber-400">{scheduledEmails.length}</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3">
              <div className="text-xs text-slate-400">Sent</div>
              <div className="text-xl font-bold text-emerald-400">{sentCount}</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3">
              <div className="text-xs text-slate-400">Failed</div>
              <div className="text-xl font-bold text-rose-400">{failedCount}</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={fetchEmails}
              className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800 transition cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-indigo-400' : ''}`} />
            </button>
            <button
              onClick={() => setShowCompose(true)}
              className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-sm px-4 py-2.5 rounded-lg transition cursor-pointer shadow-lg shadow-indigo-600/20"
            >
              <Plus className="w-4 h-4" />
              Compose Campaign
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-800 mb-4">
          <button
            onClick={() => setActiveTab('scheduled')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition cursor-pointer ${
              activeTab === 'scheduled'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Clock className="w-4 h-4" />
            Scheduled ({scheduledEmails.length})
          </button>
          <button
            onClick={() => setActiveTab('sent')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition cursor-pointer ${
              activeTab === 'sent'
                ? 'border-indigo-500 text-indigo-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            Sent & Failed ({sentEmails.length})
          </button>
          {searchResults.length > 0 && (
            <button
              onClick={() => setActiveTab('search')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition cursor-pointer ${
                activeTab === 'search'
                  ? 'border-indigo-500 text-indigo-400'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Search className="w-4 h-4" />
              Search ({searchResults.length})
            </button>
          )}
        </div>

        {/* Email Table */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
          {displayedEmails.length === 0 ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              No emails in this view yet. Click <span className="text-indigo-400 font-medium">Compose Campaign</span> to schedule your first batch.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-950/60 text-slate-400 text-xs uppercase border-b border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Recipient</th>
                    <th className="py-3 px-4">Subject</th>
                    <th className="py-3 px-4">Sender</th>
                    <th className="py-3 px-4">Time</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {displayedEmails.map((job) => (
                    <tr key={job.id} className="hover:bg-slate-800/30 transition">
                      <td className="py-3 px-4 font-medium text-slate-200">{job.recipient}</td>
                      <td className="py-3 px-4 text-slate-300 max-w-xs truncate">{job.subject}</td>
                      <td className="py-3 px-4 text-slate-400 text-xs">
                        {job.sender?.email || job.senderEmail || '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-400 text-xs whitespace-nowrap">
                        {new Date(job.sentAt || job.scheduledAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            job.status === 'SENT'
                              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                              : job.status === 'FAILED'
                              ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                              : job.status === 'RATE_LIMITED'
                              ? 'bg-orange-500/10 text-orange-400 border border-orange-500/20'
                              : 'bg-amber-500/10 text-amber-300 border border-amber-500/20'
                          }`}
                        >
                          {job.status === 'FAILED' && <AlertCircle className="w-3 h-3" />}
                          {job.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      {/* Compose / Bulk CSV Modal */}
      {showCompose && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">Schedule Email Campaign</h2>
              <button
                onClick={() => setShowCompose(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {formError}
              </div>
            )}

            <form onSubmit={handleScheduleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">From Sender</label>
                <select
                  value={selectedSenderId}
                  onChange={(e) => setSelectedSenderId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200"
                >
                  {user.senders.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.email} (Limit: {s.hourlyLimit}/hr)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-400">
                    Recipients ({parsedCount} detected)
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Upload CSV / TXT
                    <input
                      type="file"
                      accept=".csv,.txt"
                      onChange={handleCsvUpload}
                      className="hidden"
                    />
                  </label>
                </div>
                <textarea
                  rows={3}
                  value={recipientsText}
                  onChange={(e) => setRecipientsText(e.target.value)}
                  placeholder="alice@example.com, bob@example.com (or upload a CSV file)"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Subject</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Quick follow-up from ReachInbox"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Body</label>
                <textarea
                  rows={4}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Hi there, reaching out regarding..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Start Time (optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Delay Between (sec)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={delaySeconds}
                    onChange={(e) => setDelaySeconds(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Hourly Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={hourlyLimit}
                    onChange={(e) => setHourlyLimit(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCompose(false)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium text-sm px-5 py-2 rounded-lg transition cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  {submitting ? 'Scheduling...' : `Schedule (${parsedCount})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Slack Integration Modal */}
      {showSlack && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold">Slack Alert Webhook</h2>
              <button
                onClick={() => setShowSlack(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSlack} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Incoming Webhook URL
                </label>
                <input
                  type="url"
                  required
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.slack.com/services/..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Channel Name</label>
                <input
                  type="text"
                  value={channelName}
                  onChange={(e) => setChannelName(e.target.value)}
                  placeholder="#outbox-alerts"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-slate-200"
                />
              </div>
              <div className="flex items-center justify-between pt-2">
                {user.slackIntegration ? (
                  <button
                    type="button"
                    onClick={handleDisconnectSlack}
                    className="text-xs text-rose-400 hover:underline cursor-pointer"
                  >
                    Disconnect
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  disabled={savingSlack}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium px-4 py-2 rounded-lg cursor-pointer"
                >
                  {savingSlack ? 'Saving...' : 'Save Webhook'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;