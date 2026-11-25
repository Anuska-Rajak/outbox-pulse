import React, { useEffect, useState, useRef } from 'react';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

interface Sender {
  id: string;
  email: string;
  hourlyLimit: number;
}

interface User {
  id: string;
  email: string;
  name: string;
  avatar?: string | null;
  senders: Sender[];
  slackIntegration?: { webhookUrl: string; channelName: string } | null;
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
}

function SparkleDecor() {
  const stars = [
    { top: '7%', left: '14%', size: 14, delay: '0s' },
    { top: '16%', left: '84%', size: 16, delay: '0.8s' },
    { top: '42%', left: '6%', size: 11, delay: '1.5s' },
    { top: '68%', left: '91%', size: 15, delay: '2.1s' },
    { top: '85%', left: '22%', size: 13, delay: '1.1s' },
    { top: '28%', left: '52%', size: 10, delay: '2.6s' },
  ];
  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none z-0">
      {stars.map((s, idx) => (
        <svg
          key={idx}
          style={{ top: s.top, left: s.left, width: s.size, height: s.size, animationDelay: s.delay }}
          className="absolute twinkle-star text-fuchsia-400/60"
          viewBox="0 0 24 24"
          fill="currentColor"
        >
          <path d="M12 1L14.6 9.4L23 12L14.6 14.6L12 23L9.4 14.6L1 12L9.4 9.4L12 1Z" />
        </svg>
      ))}
    </div>
  );
}

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('outbox_token'));
  const [user, setUser] = useState<User | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);

  const [activeTab, setActiveTab] = useState<'scheduled' | 'sent'>('scheduled');
  const [viewMode, setViewMode] = useState<'list' | 'compose' | 'detail'>('list');
  const [selectedJob, setSelectedJob] = useState<EmailJob | null>(null);

  const [scheduledJobs, setScheduledJobs] = useState<EmailJob[]>([]);
  const [sentJobs, setSentJobs] = useState<EmailJob[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<EmailJob[] | null>(null);
  const [starredIds, setStarredIds] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);

  // Login form state (Figma screen 1 visual parity)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginHint, setLoginHint] = useState('');

  // Compose screen state (Figma screens 3 & 4)
  const [senderId, setSenderId] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [recipientInput, setRecipientInput] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [delayBetweenSeconds, setDelayBetweenSeconds] = useState(2);
  const [hourlyLimit, setHourlyLimit] = useState(200);
  const [startTime, setStartTime] = useState('');
  const [showSendLater, setShowSendLater] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Slack modal
  const [showSlackModal, setShowSlackModal] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [channelName, setChannelName] = useState('#campaigns');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  // Capture OAuth token from /auth/callback?token=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    if (urlToken) {
      localStorage.setItem('outbox_token', urlToken);
      setToken(urlToken);
      window.history.replaceState({}, '', '/');
    }
  }, []);

  // Load current user
  useEffect(() => {
    if (!token) {
      setLoadingUser(false);
      return;
    }
    fetch(`${API_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => {
        if (!res.ok) throw new Error('Session expired');
        return res.json();
      })
      .then((data: User) => {
        setUser(data);
        if (data.senders?.[0]) {
          setSenderId(data.senders[0].id);
          setHourlyLimit(data.senders[0].hourlyLimit || 200);
        }
        if (data.slackIntegration?.webhookUrl) {
          setWebhookUrl(data.slackIntegration.webhookUrl);
          setChannelName(data.slackIntegration.channelName || '#campaigns');
        }
      })
      .catch(() => {
        localStorage.removeItem('outbox_token');
        setToken(null);
      })
      .finally(() => setLoadingUser(false));
  }, [token]);

  const fetchJobs = async (manual = false) => {
    if (!token) return;
    if (manual) setRefreshing(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [schedRes, sentRes] = await Promise.all([
        fetch(`${API_URL}/api/emails/scheduled`, { headers }),
        fetch(`${API_URL}/api/emails/sent`, { headers }),
      ]);
      if (schedRes.ok) setScheduledJobs(await schedRes.json());
      if (sentRes.ok) setSentJobs(await sentRes.json());
    } finally {
      if (manual) setTimeout(() => setRefreshing(false), 300);
    }
  };

  useEffect(() => {
    if (!token || !user) return;
    fetchJobs();
    const interval = setInterval(() => fetchJobs(), 3000);
    return () => clearInterval(interval);
  }, [token, user]);

  // Search handler
  useEffect(() => {
    if (!token || !searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      const res = await fetch(`${API_URL}/api/emails/search?q=${encodeURIComponent(searchQuery.trim())}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setSearchResults(await res.json());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, token]);

  const handleLogout = () => {
    localStorage.removeItem('outbox_token');
    setToken(null);
    setUser(null);
  };

  const addRecipientsFromText = (raw: string) => {
    const parsed = raw
      .split(/[\s,;\n\r]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));
    if (parsed.length > 0) {
      setRecipients((prev) => Array.from(new Set([...prev, ...parsed])));
    }
  };

  const handleRecipientKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (['Enter', ',', 'Tab'].includes(e.key)) {
      if (recipientInput.trim()) {
        e.preventDefault();
        addRecipientsFromText(recipientInput);
        setRecipientInput('');
      }
    } else if (e.key === 'Backspace' && !recipientInput && recipients.length > 0) {
      setRecipients((prev) => prev.slice(0, -1));
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      addRecipientsFromText(String(reader.result || ''));
      showToast(`Imported recipients from ${file.name}`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const applyPresetTime = (hoursTomorrow: number | null) => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    if (hoursTomorrow !== null) {
      d.setHours(hoursTomorrow, 0, 0, 0);
    }
    const pad = (n: number) => String(n).padStart(2, '0');
    const formatted = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    setStartTime(formatted);
  };

  const insertFormat = (prefix: string, suffix = prefix) => {
    const el = bodyRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = body.slice(start, end) || 'text';
    const next = body.slice(0, start) + prefix + selected + suffix + body.slice(end);
    setBody(next);
  };

  const handleScheduleSubmit = async () => {
    const finalRecipients = [...recipients];
    if (recipientInput.trim().includes('@')) {
      finalRecipients.push(recipientInput.trim());
    }
    if (finalRecipients.length === 0 || !subject.trim() || !body.trim()) {
      showToast('Please add at least one recipient, subject, and body.');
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
          recipients: Array.from(new Set(finalRecipients)),
          subject: subject.trim(),
          body: body.trim(),
          startTime: startTime ? new Date(startTime).toISOString() : undefined,
          delayBetweenSeconds: Number(delayBetweenSeconds) || 2,
          hourlyLimit: Number(hourlyLimit) || 200,
          senderId: senderId || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to schedule');

      showToast(`Scheduled ${data.count} email(s) ✨`);
      setRecipients([]);
      setRecipientInput('');
      setSubject('');
      setBody('');
      setStartTime('');
      setShowSendLater(false);
      setViewMode('list');
      setActiveTab('scheduled');
      fetchJobs();
    } catch (err: any) {
      showToast(err.message || 'Error scheduling campaign');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveSlack = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch(`${API_URL}/api/slack/connect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ webhookUrl, channelName }),
    });
    if (res.ok) {
      showToast('Slack webhook connected ✨');
      setShowSlackModal(false);
    }
  };

  const formatBadgeTime = (iso: string) => {
    const d = new Date(iso);
    return d.toLocaleString('en-US', {
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
    });
  };

  if (loadingUser) {
    return (
      <div className="min-h-screen starry-canvas flex items-center justify-center">
        <div className="text-purple-700 font-medium tracking-wide animate-pulse">
          ✦ Loading Outbox Pulse...
        </div>
      </div>
    );
  }

  // ==========================================
  // SCREEN 1: FIGMA LOGIN SCREEN (BABY PINK & LAVENDER)
  // ==========================================
  if (!token || !user) {
    return (
      <div className="min-h-screen starry-canvas relative flex items-center justify-center px-4">
        <SparkleDecor />
        <div className="relative z-10 w-full max-w-[420px] shimmer-card border border-pink-200/80 rounded-2xl p-9">
          <div className="text-center mb-6">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-purple-100/80 text-purple-700 border border-purple-200/70 mb-3">
              ✦ Outbox Pulse
            </span>
            <h1 className="text-[28px] font-bold text-[#2b193d] tracking-tight">Login</h1>
          </div>

          <a
            href={`${API_URL}/api/auth/google`}
            className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 rounded-lg bg-gradient-to-r from-purple-100 via-fuchsia-100 to-pink-100 hover:from-purple-200/80 hover:to-pink-200/80 border border-purple-200/80 text-[#3b1f54] font-medium text-sm transition shadow-sm"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z" />
              <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.7-.2-2.5H12v4.8h6.5c-.3 1.5-1.1 2.8-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.8z" />
              <path fill="#FBBC05" d="M5.3 14.8c-.2-.8-.4-1.6-.4-2.5s.2-1.7.4-2.5L1.6 7C.6 9 0 11.2 0 13.5s.6 4.5 1.6 6.5l3.7-2.8z" />
              <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 21.1 7.4 24 12 24z" />
            </svg>
            Login with Google
          </a>

          <div className="flex items-center gap-3 my-5">
            <div className="h-px flex-1 bg-pink-200/80" />
            <span className="text-xs text-purple-400 font-medium">or sign up through email</span>
            <div className="h-px flex-1 bg-pink-200/80" />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setLoginHint('Use "Login with Google" above to sign in with your active OAuth session.');
            }}
            className="space-y-3.5"
          >
            <input
              type="email"
              placeholder="Email ID"
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-white/85 border border-pink-200/90 text-sm text-purple-950 placeholder-purple-300 focus:outline-none focus:ring-2 focus:ring-fuchsia-300"
            />
            <input
              type="password"
              placeholder="Password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-white/85 border border-pink-200/90 text-sm text-purple-950 placeholder-purple-300 focus:outline-none focus:ring-2 focus:ring-fuchsia-300"
            />
            {loginHint && (
              <p className="text-xs text-fuchsia-700 bg-pink-50 border border-pink-200 rounded-lg px-3 py-2">
                {loginHint}
              </p>
            )}
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg shimmer-pill text-white font-semibold text-sm tracking-wide cursor-pointer"
            >
              Login
            </button>
          </form>
        </div>
      </div>
    );
  }

  const displayedJobs =
    searchResults !== null
      ? searchResults
      : activeTab === 'scheduled'
      ? scheduledJobs
      : sentJobs;

  // ==========================================
  // SCREENS 2, 3 & 4: FIGMA SIDEBAR + DASHBOARD / COMPOSE / DETAIL
  // ==========================================
  return (
    <div className="min-h-screen starry-canvas relative flex text-[#2e1a47]">
      <SparkleDecor />

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-full shimmer-pill text-white text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}

      {/* LEFT SIDEBAR (FIGMA SCREEN 2) */}
      <aside className="relative z-10 w-[250px] shrink-0 shimmer-card border-r border-pink-200/80 flex flex-col justify-between p-4">
        <div>
          {/* Brand Logo */}
          <div className="flex items-center justify-between px-1 mb-5">
            <div className="flex items-center gap-2">
              <span className="text-xl font-black tracking-tight bg-gradient-to-r from-purple-700 via-fuchsia-600 to-pink-500 bg-clip-text text-transparent">
                ONG
              </span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-pink-100 text-fuchsia-700 border border-pink-200">
                ✦ Pulse
              </span>
            </div>
            <button
              onClick={() => setShowSlackModal(true)}
              title="Slack Alerts"
              className="p-1.5 rounded-lg text-purple-500 hover:bg-pink-100/70 transition cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
              </svg>
            </button>
          </div>

          {/* User Profile Card */}
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-white/80 border border-purple-200/70 shadow-sm mb-4">
            <div className="flex items-center gap-2.5 min-w-0">
              {user.avatar ? (
                <img
                  src={user.avatar}
                  alt={user.name}
                  className="w-9 h-9 rounded-full object-cover ring-2 ring-pink-300 shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-gradient-to-br from-purple-400 to-pink-400 text-white font-bold text-sm flex items-center justify-center shrink-0">
                  {user.name?.[0] || 'U'}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-bold text-purple-950 truncate">{user.name}</p>
                <p className="text-[11px] text-purple-400 truncate">{user.email}</p>
              </div>
            </div>
            <button
              onClick={handleLogout}
              title="Sign out"
              className="text-purple-400 hover:text-pink-600 p-1 rounded transition cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
            </button>
          </div>

          {/* Outlined Pill Compose Button (Figma Exact Shape) */}
          <button
            onClick={() => {
              setViewMode('compose');
              setShowSendLater(false);
            }}
            className="w-full py-2 px-4 rounded-full border-2 border-fuchsia-400 bg-white/85 hover:bg-gradient-to-r hover:from-purple-50 hover:to-pink-50 text-fuchsia-700 font-semibold text-sm transition shadow-sm mb-6 cursor-pointer"
          >
            ✦ Compose
          </button>

          {/* CORE Navigation */}
          <div className="space-y-1">
            <p className="px-2 text-[10px] font-bold tracking-wider uppercase text-purple-400 mb-2">
              CORE
            </p>

            <button
              onClick={() => {
                setActiveTab('scheduled');
                setViewMode('list');
                setSearchResults(null);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                activeTab === 'scheduled' && viewMode !== 'compose'
                  ? 'bg-gradient-to-r from-purple-100 to-pink-100 text-purple-900 border border-purple-200/80 shadow-xs'
                  : 'text-purple-600 hover:bg-white/60'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <svg className="w-4 h-4 text-fuchsia-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="9" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 7v5l3 2" />
                </svg>
                Scheduled
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] bg-white/90 text-purple-700 font-bold">
                {scheduledJobs.length}
              </span>
            </button>

            <button
              onClick={() => {
                setActiveTab('sent');
                setViewMode('list');
                setSearchResults(null);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                activeTab === 'sent' && viewMode !== 'compose'
                  ? 'bg-gradient-to-r from-purple-100 to-pink-100 text-purple-900 border border-purple-200/80 shadow-xs'
                  : 'text-purple-600 hover:bg-white/60'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <svg className="w-4 h-4 text-pink-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
                </svg>
                Sent
              </span>
              <span className="px-2 py-0.5 rounded-full text-[11px] bg-white/90 text-purple-700 font-bold">
                {sentJobs.length}
              </span>
            </button>
          </div>
        </div>

        <div className="px-2 py-2.5 rounded-xl bg-white/70 border border-pink-200/70 text-[11px] text-purple-500 flex items-center justify-between">
          <span>Sender active</span>
          <span className="inline-flex items-center gap-1 font-semibold text-fuchsia-600">
            <span className="w-2 h-2 rounded-full bg-fuchsia-400 animate-pulse" /> Ready
          </span>
        </div>
      </aside>

      {/* RIGHT MAIN WORKSPACE */}
      <main className="relative z-10 flex-1 flex flex-col min-w-0 bg-white/55 backdrop-blur-sm">
        {/* ==========================================
            SCREEN 3 & 4: COMPOSE NEW EMAIL VIEW
           ========================================== */}
        {viewMode === 'compose' ? (
          <div className="flex-1 flex flex-col max-w-4xl w-full mx-auto p-6">
            {/* Top Compose Header Bar */}
            <div className="flex items-center justify-between pb-4 border-b border-pink-200/80">
              <button
                onClick={() => setViewMode('list')}
                className="flex items-center gap-2.5 text-base font-bold text-purple-950 hover:text-fuchsia-700 transition cursor-pointer"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
                Compose New Email
              </button>

              <div className="relative flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach / Upload CSV List"
                  className="p-2 rounded-full text-purple-500 hover:bg-pink-100/80 transition cursor-pointer"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                  </svg>
                </button>

                {/* Send Later Clock Trigger */}
                <button
                  type="button"
                  onClick={() => setShowSendLater((prev) => !prev)}
                  title="Send Later"
                  className={`p-2 rounded-full transition cursor-pointer ${
                    startTime || showSendLater
                      ? 'bg-purple-100 text-fuchsia-700 ring-2 ring-fuchsia-300'
                      : 'text-purple-500 hover:bg-pink-100/80'
                  }`}
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="9" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 7v5l3 2" />
                  </svg>
                </button>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleScheduleSubmit}
                  className="px-5 py-2 rounded-full border-2 border-fuchsia-400 bg-gradient-to-r from-purple-100 to-pink-100 hover:from-purple-500 hover:to-pink-500 text-fuchsia-800 hover:text-white font-semibold text-xs transition cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Scheduling...' : startTime ? 'Send Later ✦' : 'Send ✦'}
                </button>

                {/* FIGMA SCREEN 4: SEND LATER POPOVER */}
                {showSendLater && (
                  <div className="absolute right-0 top-12 z-30 w-72 shimmer-card border border-purple-200 rounded-2xl p-4 shadow-xl">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm font-bold text-purple-950">Send Later</span>
                      {startTime && (
                        <button
                          type="button"
                          onClick={() => setStartTime('')}
                          className="text-[11px] text-pink-600 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <input
                      type="datetime-local"
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-white border border-pink-200 text-xs text-purple-950 mb-3 focus:outline-none focus:ring-2 focus:ring-fuchsia-300"
                    />

                    <div className="space-y-1 text-xs text-purple-800 mb-4">
                      <button
                        type="button"
                        onClick={() => applyPresetTime(null)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-pink-100/80 transition cursor-pointer"
                      >
                        Tomorrow
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPresetTime(10)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-pink-100/80 transition cursor-pointer"
                      >
                        Tomorrow, 10:00 AM
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPresetTime(11)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-pink-100/80 transition cursor-pointer"
                      >
                        Tomorrow, 11:00 AM
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPresetTime(15)}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-pink-100/80 transition cursor-pointer"
                      >
                        Tomorrow, 3:00 PM
                      </button>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-pink-200/70">
                      <button
                        type="button"
                        onClick={() => setShowSendLater(false)}
                        className="px-3 py-1.5 rounded-full text-xs text-purple-600 hover:bg-purple-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSendLater(false)}
                        className="px-4 py-1.5 rounded-full shimmer-pill text-white text-xs font-semibold cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Compose Form Fields */}
            <div className="mt-4 shimmer-card border border-pink-200/80 rounded-2xl p-6 space-y-4">
              {/* From */}
              <div className="flex items-center gap-4 pb-3 border-b border-pink-100">
                <label className="w-20 text-xs font-semibold text-purple-400">From</label>
                <select
                  value={senderId}
                  onChange={(e) => setSenderId(e.target.value)}
                  className="px-3 py-1.5 rounded-lg bg-purple-50/80 border border-purple-200/70 text-xs font-medium text-purple-900 focus:outline-none"
                >
                  {user.senders?.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.email}
                    </option>
                  ))}
                </select>
              </div>

              {/* To + Upload List */}
              <div className="flex items-start justify-between gap-4 pb-3 border-b border-pink-100">
                <div className="flex items-center flex-wrap gap-1.5 flex-1">
                  <label className="w-20 text-xs font-semibold text-purple-400">To</label>
                  {recipients.map((email) => (
                    <span
                      key={email}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gradient-to-r from-purple-100 to-pink-100 border border-fuchsia-300/70 text-xs font-medium text-purple-900"
                    >
                      {email}
                      <button
                        type="button"
                        onClick={() => setRecipients((prev) => prev.filter((r) => r !== email))}
                        className="text-fuchsia-600 hover:text-pink-800 font-bold cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    type="text"
                    placeholder={recipients.length === 0 ? 'recipient@example.com (press Enter or comma)' : 'Add more...'}
                    value={recipientInput}
                    onChange={(e) => setRecipientInput(e.target.value)}
                    onKeyDown={handleRecipientKeyDown}
                    onBlur={() => {
                      if (recipientInput.trim()) {
                        addRecipientsFromText(recipientInput);
                        setRecipientInput('');
                      }
                    }}
                    className="flex-1 min-w-[180px] bg-transparent text-xs text-purple-950 placeholder-purple-300 focus:outline-none py-1"
                  />
                </div>

                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.txt"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-fuchsia-600 hover:text-purple-800 px-2.5 py-1 rounded-lg hover:bg-pink-50 transition cursor-pointer"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                    </svg>
                    Upload List
                  </button>
                </div>
              </div>

              {/* Subject */}
              <div className="flex items-center gap-4 pb-3 border-b border-pink-100">
                <label className="w-20 text-xs font-semibold text-purple-400">Subject</label>
                <input
                  type="text"
                  placeholder="Subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="flex-1 bg-transparent text-xs font-medium text-purple-950 placeholder-purple-300 focus:outline-none"
                />
              </div>

              {/* Delay between 2 emails & Hourly Limit */}
              <div className="flex flex-wrap items-center gap-6 pb-3 border-b border-pink-100 text-xs">
                <div className="flex items-center gap-2.5">
                  <span className="font-semibold text-purple-800">Delay between 2 emails</span>
                  <input
                    type="number"
                    min={1}
                    value={delayBetweenSeconds}
                    onChange={(e) => setDelayBetweenSeconds(Number(e.target.value))}
                    className="w-16 px-2.5 py-1 rounded-lg bg-white border border-pink-200 text-center font-semibold text-purple-900 focus:outline-none"
                  />
                  <span className="text-purple-400">sec</span>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="font-semibold text-purple-800">Hourly Limit</span>
                  <input
                    type="number"
                    min={1}
                    value={hourlyLimit}
                    onChange={(e) => setHourlyLimit(Number(e.target.value))}
                    className="w-20 px-2.5 py-1 rounded-lg bg-white border border-pink-200 text-center font-semibold text-purple-900 focus:outline-none"
                  />
                </div>

                {startTime && (
                  <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-700 font-medium">
                    Scheduled: {new Date(startTime).toLocaleString()}
                  </span>
                )}
              </div>

              {/* Body Editor + Formatting Toolbar */}
              <div className="rounded-xl bg-white/80 border border-pink-200/80 p-3">
                <textarea
                  ref={bodyRef}
                  rows={9}
                  placeholder="Type Your Reply..."
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="w-full bg-transparent text-sm text-purple-950 placeholder-purple-300 focus:outline-none resize-none"
                />

                {/* Formatting Bar (Figma Screen 3 & 4) */}
                <div className="flex items-center gap-3 pt-2.5 border-t border-pink-100 text-purple-400 text-xs">
                  <button type="button" onClick={() => insertFormat('**')} className="hover:text-fuchsia-600 font-bold px-1.5 py-0.5 rounded hover:bg-pink-50 cursor-pointer">
                    B
                  </button>
                  <button type="button" onClick={() => insertFormat('_')} className="hover:text-fuchsia-600 italic px-1.5 py-0.5 rounded hover:bg-pink-50 cursor-pointer">
                    I
                  </button>
                  <button type="button" onClick={() => insertFormat('<u>', '</u>')} className="hover:text-fuchsia-600 underline px-1.5 py-0.5 rounded hover:bg-pink-50 cursor-pointer">
                    U
                  </button>
                  <button type="button" onClick={() => insertFormat('~~')} className="hover:text-fuchsia-600 line-through px-1.5 py-0.5 rounded hover:bg-pink-50 cursor-pointer">
                    S
                  </button>
                  <span className="h-3.5 w-px bg-pink-200" />
                  <button type="button" onClick={() => insertFormat('\n• ', '')} className="hover:text-fuchsia-600 px-1.5 py-0.5 rounded hover:bg-pink-50 cursor-pointer">
                    • List
                  </button>
                  <button type="button" onClick={() => insertFormat('[', '](https://)')} className="hover:text-fuchsia-600 px-1.5 py-0.5 rounded hover:bg-pink-50 cursor-pointer">
                    Link
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : viewMode === 'detail' && selectedJob ? (
          /* ==========================================
             SCREEN 3B: EMAIL DETAIL VIEW
             ========================================== */
          <div className="flex-1 max-w-4xl w-full mx-auto p-6">
            <div className="flex items-center justify-between pb-4 border-b border-pink-200/80 mb-6">
              <button
                onClick={() => {
                  setSelectedJob(null);
                  setViewMode('list');
                }}
                className="flex items-center gap-2.5 text-base font-bold text-purple-950 hover:text-fuchsia-700 transition cursor-pointer"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
                {selectedJob.subject}
              </button>

              <span className="px-3 py-1 rounded-full text-xs font-semibold bg-purple-100 text-purple-800 border border-purple-200">
                {selectedJob.status}
              </span>
            </div>

            <div className="shimmer-card border border-pink-200/80 rounded-2xl p-6">
              <div className="flex items-center justify-between mb-5">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-fuchsia-400 to-purple-500 text-white font-bold flex items-center justify-center">
                    {selectedJob.recipient[0]?.toUpperCase()}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-purple-950">To: {selectedJob.recipient}</p>
                    <p className="text-xs text-purple-400">
                      From: {selectedJob.sender?.email || user.senders?.[0]?.email}
                    </p>
                  </div>
                </div>
                <span className="text-xs text-purple-400">
                  {new Date(selectedJob.sentAt || selectedJob.scheduledAt).toLocaleString()}
                </span>
              </div>

              <div className="text-sm text-purple-950 whitespace-pre-wrap leading-relaxed border-t border-pink-100 pt-4">
                {selectedJob.body}
              </div>

              {selectedJob.error && (
                <div className="mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  Error: {selectedJob.error}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ==========================================
             SCREEN 2: SEARCH BAR + EMAIL LIST TABLE
             ========================================== */
          <div className="flex-1 flex flex-col">
            {/* Top Search & Refresh Bar */}
            <header className="px-6 py-4 border-b border-pink-200/70 flex items-center gap-3">
              <div className="relative flex-1 max-w-xl">
                <svg
                  className="w-4 h-4 text-purple-400 absolute left-3.5 top-1/2 -translate-y-1/2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35" />
                </svg>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search recipient, subject, or body..."
                  className="w-full pl-10 pr-4 py-2 rounded-full bg-white/85 border border-pink-200/90 text-xs text-purple-950 placeholder-purple-300 focus:outline-none focus:ring-2 focus:ring-fuchsia-300 shadow-2xs"
                />
              </div>

              <button
                onClick={() => fetchJobs(true)}
                title="Refresh"
                className="p-2 rounded-full bg-white/85 border border-pink-200 text-purple-500 hover:text-fuchsia-600 transition cursor-pointer"
              >
                <svg
                  className={`w-4 h-4 ${refreshing ? 'animate-spin text-fuchsia-600' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </button>
            </header>

            {/* Email Rows */}
            <div className="flex-1 divide-y divide-pink-100/90">
              {displayedJobs.length === 0 ? (
                <div className="h-72 flex flex-col items-center justify-center text-center px-4">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-purple-100 to-pink-100 border border-pink-200 flex items-center justify-center text-fuchsia-500 text-lg mb-3">
                    ✦
                  </div>
                  <p className="text-sm font-semibold text-purple-900">
                    No {activeTab === 'scheduled' ? 'scheduled' : 'sent'} emails yet
                  </p>
                  <p className="text-xs text-purple-400 mt-1">
                    Click <span className="font-semibold text-fuchsia-600">✦ Compose</span> in the sidebar to schedule your next batch.
                  </p>
                </div>
              ) : (
                displayedJobs.map((job) => {
                  const isScheduledLike = ['SCHEDULED', 'SENDING', 'RATE_LIMITED'].includes(job.status);
                  return (
                    <div
                      key={job.id}
                      onClick={() => {
                        setSelectedJob(job);
                        setViewMode('detail');
                      }}
                      className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-gradient-to-r hover:from-purple-50/80 hover:to-pink-50/80 transition cursor-pointer"
                    >
                      <div className="flex items-center gap-4 min-w-0 flex-1">
                        <span className="w-48 shrink-0 text-xs font-semibold text-purple-950 truncate">
                          To: {job.recipient}
                        </span>

                        {isScheduledLike ? (
                          <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                            🕒 {formatBadgeTime(job.scheduledAt)}
                            {job.status === 'RATE_LIMITED' ? ' · Rate Limited' : ''}
                          </span>
                        ) : (
                          <span
                            className={`shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                              job.status === 'SENT'
                                ? 'bg-purple-100/80 text-purple-700 border-purple-200'
                                : 'bg-rose-100 text-rose-700 border-rose-200'
                            }`}
                          >
                            {job.status === 'SENT' ? 'Sent' : 'Failed'}
                          </span>
                        )}

                        <p className="text-xs truncate text-purple-900">
                          <span className="font-bold">{job.subject}</span>
                          <span className="text-purple-400"> - {job.body}</span>
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setStarredIds((prev) => ({ ...prev, [job.id]: !prev[job.id] }));
                        }}
                        className={`text-sm transition cursor-pointer ${
                          starredIds[job.id] ? 'text-amber-400' : 'text-purple-200 hover:text-fuchsia-400'
                        }`}
                      >
                        ★
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </main>

      {/* SLACK ALERTS MODAL */}
      {showSlackModal && (
        <div className="fixed inset-0 z-40 bg-purple-950/25 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSlack}
            className="w-full max-w-md shimmer-card border border-pink-200 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-purple-950">✦ Slack Delivery Alerts</h3>
              <button
                type="button"
                onClick={() => setShowSlackModal(false)}
                className="text-purple-400 hover:text-pink-600 cursor-pointer"
              >
                ×
              </button>
            </div>
            <input
              type="url"
              required
              placeholder="https://hooks.slack.com/services/..."
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-white border border-pink-200 text-xs text-purple-950"
            />
            <input
              type="text"
              placeholder="#campaigns"
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-white border border-pink-200 text-xs text-purple-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSlackModal(false)}
                className="px-4 py-1.5 rounded-full text-xs text-purple-600 hover:bg-purple-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-1.5 rounded-full shimmer-pill text-white text-xs font-semibold cursor-pointer"
              >
                Save Webhook
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default App;