import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HelmetProvider } from "react-helmet-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
const Index = lazy(() => import("./pages/Index"));
const Auth = lazy(() => import("./pages/Auth"));
const Signals = lazy(() => import("./pages/Signals"));
const Courses = lazy(() => import("./pages/Courses"));
const VIPRoom = lazy(() => import("./pages/VIPRoom"));
const Settings = lazy(() => import("./pages/Settings"));
const Admin = lazy(() => import("./pages/Admin"));
const Messenger = lazy(() => import("./pages/Messenger"));
const CoursePlayer = lazy(() => import("./pages/CoursePlayer"));
const Profile = lazy(() => import("./pages/Profile"));
const SignalDetail = lazy(() => import("./pages/SignalDetail"));
const TradingChallenge = lazy(() => import("./pages/TradingChallenge"));
const AVAXAIHub = lazy(() => import("./pages/AVAXAIHub"));
const SmartMarket = lazy(() => import("./pages/SmartMarket"));
const TradingJournal = lazy(() => import("./pages/TradingJournal"));
const Economic = lazy(() => import("./pages/Economic"));
const CoursesAIMentor = lazy(() => import("./pages/CoursesAIMentor"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Notifications = lazy(() => import("./pages/Notifications"));
import Header from "@/components/layout/Header";
import BottomNav from "@/components/layout/BottomNav";
import WhatsAppButton from "@/components/layout/WhatsAppButton";
import AdminSetup from "@/components/features/AdminSetup";
import { GlobalCallListener } from "@/components/features/WebRTCCall";
import { supabase } from "@/lib/supabase";
import { showBrowserNotification, shouldShowPermissionBanner } from "@/lib/browserNotifications";
import { playNotificationSound, playMessageSound, playVIPRoomSound, playSignalSound } from "@/lib/notificationSound";
import NotificationPermissionBanner from "@/components/features/NotificationPermissionBanner";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
    },
  },
});

function PageLoader() {
  return (
    <main className="min-h-[60vh] px-3 pt-24 pb-24 space-y-3" aria-label="Loading page">
      <div className="skeleton h-8 w-2/5 rounded-xl" />
      <div className="skeleton h-4 w-3/5 rounded-lg" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="skeleton h-28 rounded-2xl" />
        ))}
      </div>
    </main>
  );
}

// ── Global background polling for notifications, signals, messages ──
function BackgroundPoller() {
  const { user } = useAuth();
  const lastSignalIdRef = useRef<string | null>(null);
  const lastVipMsgIdRef = useRef<string | null>(null);
  const lastMeetingIdRef = useRef<string | null>(null);
  const lastChallengeIdRef = useRef<string | null>(null);
  const lastChallengeStatusRef = useRef<string | null>(null);
  const initializedRef = useRef(false);
  // Track already-notified IDs to prevent duplicates
  const notifiedVipRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!user) return;

    async function poll() {
      // ── 1. New signals ──
      const { data: latestSignal } = await supabase
        .from('signals')
        .select('id, title, pair, direction')
        .order('created_at', { ascending: false })
        .limit(1)
        .single();

      if (latestSignal) {
        if (!initializedRef.current) {
          lastSignalIdRef.current = latestSignal.id;
        } else if (latestSignal.id !== lastSignalIdRef.current) {
          lastSignalIdRef.current = latestSignal.id;
          const title = `📈 New Signal: ${latestSignal.pair}`;
          const body = `${latestSignal.direction} — ${latestSignal.title}`;
          showBrowserNotification(title, { body, tag: `signal_${latestSignal.id}`, data: { url: '/signals' } });
          playSignalSound();
        }
      }

      // ── 2. New VIP Room messages ──
      const { data: latestVip } = await supabase
        .from('vip_messages')
        .select('id, message, user_profiles(username)')
        .eq('is_deleted', false)
        .neq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();

      const vipOpen = window.location.pathname === '/vip';
      if (latestVip) {
        if (!initializedRef.current) {
          lastVipMsgIdRef.current = latestVip.id;
          notifiedVipRef.current.add(latestVip.id);
        } else if (latestVip.id !== lastVipMsgIdRef.current && !notifiedVipRef.current.has(latestVip.id) && !vipOpen) {
          lastVipMsgIdRef.current = latestVip.id;
          notifiedVipRef.current.add(latestVip.id);
          const sender = (latestVip as any).user_profiles?.username || 'VIP Member';
          const preview = latestVip.message || '📎 Media';
          showBrowserNotification(`👑 VIP Room: ${sender}`, {
            body: preview,
            tag: `vip_${latestVip.id}`,
            data: { url: '/vip' },
          });
          playVIPRoomSound();
        } else {
          lastVipMsgIdRef.current = latestVip.id;
        }
      }

      // ── 5. New meeting started in VIP Room ──
      const { data: latestMeeting } = await supabase
        .from('meetings')
        .select('id, title, status')
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(1)
        .single();

      if (latestMeeting) {
        if (!initializedRef.current) {
          lastMeetingIdRef.current = latestMeeting.id;
        } else if (latestMeeting.id !== lastMeetingIdRef.current) {
          lastMeetingIdRef.current = latestMeeting.id;
          showBrowserNotification(`🎥 Meeting Started: ${latestMeeting.title}`, {
            body: 'A live meeting is happening in the VIP Room. Tap to join!',
            tag: `meeting_${latestMeeting.id}`,
            data: { url: '/vip' },
          });
        }
      }

      // ── 6. Trading Challenge started or results published ──
      const { data: latestChallenge } = await supabase
        .from('trading_challenges')
        .select('id, title, status, is_published, prize_value')
        .eq('is_published', true)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();

      if (latestChallenge) {
        if (!initializedRef.current) {
          lastChallengeIdRef.current = latestChallenge.id;
          lastChallengeStatusRef.current = latestChallenge.status;
        } else {
          // New challenge published
          if (latestChallenge.id !== lastChallengeIdRef.current) {
            lastChallengeIdRef.current = latestChallenge.id;
            lastChallengeStatusRef.current = latestChallenge.status;
            showBrowserNotification(`🏆 New Trading Challenge!`, {
              body: `${latestChallenge.title} — Prize: ${latestChallenge.prize_value}. Join now and compete!`,
              tag: `challenge_${latestChallenge.id}`,
              data: { url: '/challenge' },
            });
          }
          // Challenge ended (results published)
          else if (latestChallenge.status === 'ended' && lastChallengeStatusRef.current !== 'ended') {
            lastChallengeStatusRef.current = 'ended';
            showBrowserNotification(`🏆 Challenge Results Are In!`, {
              body: `${latestChallenge.title} has ended. Check the leaderboard to see who won!`,
              tag: `challenge_ended_${latestChallenge.id}`,
              data: { url: '/challenge' },
            });
          }
        }
      }

      initializedRef.current = true;
    }

    // Initial call to set baselines (no notifications)
    poll();
    const interval = setInterval(poll, 30000);
    return () => clearInterval(interval);
  }, [user]);

  // Direct messages and personal notifications arrive over Realtime instead of 30-second polling.
  useEffect(() => {
    if (!user) return;
    const channel = supabase.channel('global-user-events:' + user.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'direct_messages' }, async payload => {
        const msg = payload.new as { id: string; sender_id: string; conversation_id: string; message?: string | null; media_type?: string | null };
        if (!msg?.id || msg.sender_id === user.id) return;
        let activeConversationId: string | null = null;
        try {
          const activeChat = JSON.parse(localStorage.getItem('vaf_active_dm_conversation') || 'null');
          if (activeChat?.id && activeChat.focused === true && Date.now() - Number(activeChat.updatedAt) < 10000) activeConversationId = activeChat.id;
        } catch {}
        if (activeConversationId === msg.conversation_id) return;
        const { data: sender } = await supabase.from('user_profiles').select('username,name').eq('id', msg.sender_id).maybeSingle();
        const senderName = sender?.username || sender?.name || 'New message';
        const preview = msg.message || (msg.media_type === 'audio' ? '🎤 Voice message' : '📎 Media attachment');
        showBrowserNotification('💬 ' + senderName, {
          body: preview.length > 90 ? preview.slice(0, 90) + '…' : preview,
          tag: 'dm_' + msg.id,
          data: { url: '/messenger' },
        });
        playMessageSound();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, payload => {
        const n = payload.new as { id: string; target_user_id?: string | null; title?: string; body?: string; type?: string };
        if (!n?.id || (n.target_user_id && n.target_user_id !== user.id)) return;
        if (window.location.pathname === '/notifications') return;
        showBrowserNotification(n.title || 'VISION AVAX FOREX', {
          body: n.body || 'You have a new notification',
          tag: 'notif_' + n.id,
          data: { url: '/notifications' },
        });
        playNotificationSound();
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [user?.id]);

  return null;
}

// Keep the browser tab title and supported installed-app badge in sync with unread DMs.
function UnreadAppBadge() {
  const { user } = useAuth();

  useEffect(() => {
    const baseTitle = document.title.replace(/^\(\d+\+?\)\s*/, '') || 'VISION AVAX FOREX';
    const appNavigator = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    let alive = true;

    const refresh = async () => {
      if (!user) {
        document.title = baseTitle;
        void appNavigator.clearAppBadge?.().catch(() => {});
        return;
      }
      const { data: conversations, error: conversationError } = await supabase.from('conversations')
        .select('id,participant_one,participant_two,participant_one_hidden,participant_two_hidden')
        .or('participant_one.eq.' + user.id + ',participant_two.eq.' + user.id);
      if (!alive || conversationError) return;
      const visibleIds = (conversations || [])
        .filter(c => c.participant_one === user.id ? !c.participant_one_hidden : !c.participant_two_hidden)
        .map(c => c.id);
      let unread = 0;
      if (visibleIds.length) {
        const result = await supabase.from('direct_messages')
          .select('id', { count: 'exact', head: true })
          .in('conversation_id', visibleIds)
          .neq('sender_id', user.id)
          .eq('is_read', false)
          .eq('is_deleted', false);
        if (result.error) return;
        unread = result.count || 0;
      }
      if (!alive) return;
      document.title = unread > 0 ? '(' + (unread > 99 ? '99+' : unread) + ') ' + baseTitle : baseTitle;
      if (unread > 0) void appNavigator.setAppBadge?.(unread).catch(() => {});
      else void appNavigator.clearAppBadge?.().catch(() => {});
    };

    if (!user) {
      document.title = baseTitle;
      void appNavigator.clearAppBadge?.().catch(() => {});
      return;
    }
    void refresh();
    const channel = supabase.channel('browser-unread-badge:' + user.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages' }, () => { void refresh(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, () => { void refresh(); })
      .subscribe();
    const onFocus = () => { void refresh(); };
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      void supabase.removeChannel(channel);
      document.title = baseTitle;
    };
  }, [user?.id]);

  return null;
}

function NotificationBannerWrapper() {
  const { user } = useAuth();
  const [showBanner, setShowBanner] = useState(false);

  useEffect(() => {
    if (!user) return;
    // Delay check — let page render first
    const t = setTimeout(() => {
      setShowBanner(shouldShowPermissionBanner());
    }, 3000);
    return () => clearTimeout(t);
  }, [user]);

  if (!showBanner) return null;
  return <NotificationPermissionBanner onDone={() => setShowBanner(false)} />;
}

function AppLayout() {
  return (
    <div className="min-h-screen bg-background">
      <BackgroundPoller />
      <UnreadAppBadge />
      <GlobalCallListener />
      <NotificationBannerWrapper />
      <Header />
      <Routes>
        <Route path="/" element={<Index />} />
        <Route path="/signals" element={<Signals />} />
        <Route path="/signals/:id" element={<SignalDetail />} />
        <Route path="/courses" element={<Courses />} />
        <Route path="/courses/:courseId" element={<CoursePlayer />} />
        <Route path="/vip" element={<VIPRoom />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/messenger" element={<Messenger />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/profile/:userId" element={<Profile />} />
        <Route path="/challenge" element={<TradingChallenge />} />
        <Route path="/avax-ai" element={<AVAXAIHub />} />
        <Route path="/smart-market" element={<SmartMarket />} />
        <Route path="/trading-journal" element={<TradingJournal />} />
        <Route path="/economic" element={<Economic />} />
        <Route path="/courses-ai" element={<CoursesAIMentor />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <BottomNav />
      <WhatsAppButton />
    </div>
  );
}

const App = () => (
  <HelmetProvider>
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner position="top-center" richColors />
      <AdminSetup />
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/auth" element={<Auth />} />
              <Route path="/*" element={<AppLayout />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
  </HelmetProvider>
);

export default App;
