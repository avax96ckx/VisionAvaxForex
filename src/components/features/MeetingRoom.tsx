import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Video, VideoOff, Mic, MicOff, PhoneOff, Users, X, Crown } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';

interface Meeting {
  id: string;
  host_id: string;
  title: string;
  status: string;
  participants: string[];
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
}
interface Participant {
  id: string;
  username: string;
  avatar_url: string | null;
  is_online: boolean;
}
const MEETING_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  ],
};

export function MeetingJoinButton({ meetingId, title }: { meetingId: string; title: string }) {
  const { user } = useAuth();
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [joining, setJoining] = useState(false);
  const [showRoom, setShowRoom] = useState(false);
  const handleRoomLeave = useCallback(() => setShowRoom(false), []);

  useEffect(() => {
    let alive = true;
    supabase.from('meetings').select('*').eq('id', meetingId).single()
      .then(({ data }) => { if (alive && data) setMeeting(data as Meeting); });
    const channel = supabase.channel(`meeting-invite:${meetingId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'meetings', filter: `id=eq.${meetingId}` }, payload => {
        if (alive && payload.new) setMeeting(payload.new as Meeting);
      }).subscribe();
    return () => { alive = false; void supabase.removeChannel(channel); };
  }, [meetingId]);

  async function join() {
    if (!user || !meeting || joining) return;
    setJoining(true);
    const { data, error } = await supabase.rpc('join_meeting', { p_meeting_id: meetingId });
    setJoining(false);
    if (error || !data) { toast.error(error?.message || 'Could not join meeting'); return; }
    setMeeting(data as Meeting);
    setShowRoom(true);
  }
  const isEnded = meeting?.status === 'ended';
  return (
    <>
      {showRoom && meeting && <ActiveMeetingRoom meeting={meeting} onLeave={handleRoomLeave} />}
      <div className="flex items-center gap-3 p-3 bg-primary/10 border border-primary/30 rounded-2xl min-w-[220px]">
        <div className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center flex-shrink-0"><Video className="w-5 h-5 text-primary" /></div>
        <div className="flex-1 min-w-0">
          <p className="font-bold text-foreground text-sm truncate">{title || 'VIP Meeting'}</p>
          <p className="text-xs text-muted-foreground">{isEnded ? 'Meeting ended' : 'Live video meeting'}</p>
        </div>
        {!isEnded && <button onClick={join} disabled={joining || !user} className="px-3 py-1.5 gradient-pink rounded-xl text-white text-xs font-bold press disabled:opacity-50 flex-shrink-0">{joining ? 'Joining…' : 'Join'}</button>}
      </div>
    </>
  );
}

function ActiveMeetingRoom({ meeting, onLeave }: { meeting: Meeting; onLeave: () => void }) {
  const { user, profile } = useAuth();
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [showParticipants, setShowParticipants] = useState(false);
  const [connected, setConnected] = useState(false);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const candidateQueues = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const mountedRef = useRef(true);

  const sendSignal = useCallback(async (to: string, kind: string, payload: Record<string, unknown>) => {
    const channel = channelRef.current;
    if (!channel) return;
    await channel.send({ type: 'broadcast', event: 'signal', payload: { from: user?.id, to, kind, ...payload } });
  }, [user?.id]);

  const closePeer = useCallback((peerId: string) => {
    const pc = peersRef.current.get(peerId);
    if (pc) { pc.ontrack = null; pc.onicecandidate = null; pc.close(); }
    peersRef.current.delete(peerId);
    candidateQueues.current.delete(peerId);
    setRemoteStreams(prev => { const next = { ...prev }; delete next[peerId]; return next; });
  }, []);

  const ensurePeer = useCallback((peerId: string) => {
    const existing = peersRef.current.get(peerId);
    if (existing) return existing;
    const pc = new RTCPeerConnection(MEETING_RTC_CONFIG);
    peersRef.current.set(peerId, pc);
    localStreamRef.current?.getTracks().forEach(track => pc.addTrack(track, localStreamRef.current!));
    pc.ontrack = event => {
      const stream = event.streams[0] || new MediaStream([event.track]);
      if (mountedRef.current) setRemoteStreams(prev => ({ ...prev, [peerId]: stream }));
    };
    pc.onicecandidate = event => {
      if (event.candidate) void sendSignal(peerId, 'candidate', { candidate: event.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') closePeer(peerId);
    };
    return pc;
  }, [sendSignal, closePeer]);

  const makeOffer = useCallback(async (peerId: string) => {
    try {
      const pc = ensurePeer(peerId);
      if (pc.signalingState !== 'stable') return;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendSignal(peerId, 'offer', { description: pc.localDescription });
    } catch (error) { console.error('[Meeting] offer failed', error); }
  }, [ensurePeer, sendSignal]);

  useEffect(() => {
    mountedRef.current = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    async function start() {
      if (!user) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 } },
        });
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        localStreamRef.current = stream;
        if (localVideoRef.current) { localVideoRef.current.srcObject = stream; void localVideoRef.current.play().catch(() => {}); }
      } catch (error) {
        toast.error(error instanceof Error ? `Camera/microphone error: ${error.message}` : 'Allow camera and microphone access to join');
        onLeave();
        return;
      }

      channel = supabase.channel(`meeting:${meeting.id}`, {
        config: { private: true, presence: { key: user.id } },
      });
      channelRef.current = channel;
      channel
        .on('presence', { event: 'sync' }, () => {
          const state = channel!.presenceState();
          const peerIds = Object.keys(state).filter(id => id !== user.id);
          peerIds.forEach(peerId => {
            if (user.id.localeCompare(peerId) < 0) void makeOffer(peerId);
          });
          setConnected(true);
        })
        .on('presence', { event: 'leave' }, ({ key }) => closePeer(key))
        .on('broadcast', { event: 'signal' }, async ({ payload }) => {
          if (!payload || payload.to !== user.id || typeof payload.from !== 'string') return;
          const peerId = payload.from as string;
          try {
            const pc = ensurePeer(peerId);
            if (payload.kind === 'offer' && payload.description) {
              if (pc.signalingState !== 'stable') await pc.setLocalDescription({ type: 'rollback' });
              await pc.setRemoteDescription(payload.description as RTCSessionDescriptionInit);
              const queued = candidateQueues.current.get(peerId) || [];
              for (const candidate of queued) await pc.addIceCandidate(candidate).catch(() => {});
              candidateQueues.current.delete(peerId);
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await sendSignal(peerId, 'answer', { description: pc.localDescription });
            } else if (payload.kind === 'answer' && payload.description && pc.signalingState === 'have-local-offer') {
              await pc.setRemoteDescription(payload.description as RTCSessionDescriptionInit);
              const queued = candidateQueues.current.get(peerId) || [];
              for (const candidate of queued) await pc.addIceCandidate(candidate).catch(() => {});
              candidateQueues.current.delete(peerId);
            } else if (payload.kind === 'candidate' && payload.candidate) {
              const candidate = payload.candidate as RTCIceCandidateInit;
              if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {});
              else candidateQueues.current.set(peerId, [...(candidateQueues.current.get(peerId) || []), candidate]);
            } else if (payload.kind === 'leave') closePeer(peerId);
          } catch (error) { console.error('[Meeting] signaling failed', error); }
        })
        .subscribe(async status => {
          if (status !== 'SUBSCRIBED') return;
          await channel!.track({ userId: user.id, username: profile?.username || user.email || 'Member', joinedAt: new Date().toISOString() });
          setConnected(true);
        });
    }
    void start();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (channel) void supabase.removeChannel(channel);
      channelRef.current = null;
      peersRef.current.forEach(pc => pc.close());
      peersRef.current.clear();
      localStreamRef.current?.getTracks().forEach(track => track.stop());
      localStreamRef.current = null;
    };
  }, [meeting.id, user, profile?.username, makeOffer, ensurePeer, sendSignal, closePeer, onLeave]);

  const fetchParticipants = useCallback(async () => {
    const { data: currentMeeting } = await supabase.from('meetings').select('participants').eq('id', meeting.id).single();
    const ids: string[] = Array.isArray(currentMeeting?.participants) ? currentMeeting.participants : [];
    if (!ids.length) { setParticipants([]); return; }
    const { data } = await supabase.from('user_profiles').select('id,username,avatar_url,is_online').in('id', ids);
    if (data) setParticipants(data as Participant[]);
  }, [meeting.id]);
  useEffect(() => { void fetchParticipants(); const timer = setInterval(fetchParticipants, 5000); return () => clearInterval(timer); }, [fetchParticipants]);

  function toggleMic() {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (track) { track.enabled = !track.enabled; setMicOn(track.enabled); }
  }
  function toggleCam() {
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (track) { track.enabled = !track.enabled; setCamOn(track.enabled); }
  }
  async function leaveMeeting() {
    if (user) {
      const { error } = await supabase.rpc('leave_meeting', { p_meeting_id: meeting.id });
      if (error) toast.error('Could not update meeting participant list');
    }
    if (channelRef.current) await supabase.removeChannel(channelRef.current);
    channelRef.current = null;
    peersRef.current.forEach(pc => pc.close());
    peersRef.current.clear();
    localStreamRef.current?.getTracks().forEach(t => t.stop());
    onLeave();
  }
  const remoteParticipants = participants.filter(p => p.id !== user?.id);
  const tiles = remoteParticipants.map(p => ({ id: p.id, name: p.username || 'Member', avatar: p.avatar_url, stream: remoteStreams[p.id] }));
  return (
    <div className="fixed inset-0 z-[600] flex flex-col text-white" style={{ background: 'linear-gradient(160deg,#080b16 0%,#170021 100%)' }}>
      <div className="flex items-center justify-between px-4 flex-shrink-0" style={{ paddingTop: 'max(16px, env(safe-area-inset-top))', paddingBottom: 12 }}>
        <div><p className="font-black text-sm">{meeting.title}</p><p className="text-xs text-white/55">{participants.length} participants · {connected ? 'Connected' : 'Connecting…'}</p></div>
        <button onClick={() => setShowParticipants(!showParticipants)} className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center"><Users className="w-4 h-4" /></button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto p-3">
        <div className={`grid gap-2 h-full ${tiles.length + 1 <= 1 ? 'grid-cols-1' : 'grid-cols-2 auto-rows-fr'}`}>
          <div className="relative rounded-2xl overflow-hidden bg-slate-900 border border-white/10 min-h-[180px]">
            <video ref={localVideoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
            {!camOn && <div className="absolute inset-0 flex items-center justify-center bg-slate-900"><span className="w-14 h-14 rounded-full gradient-pink flex items-center justify-center text-xl font-black">{(profile?.username || user?.email || 'Y')[0].toUpperCase()}</span></div>}
            <span className="absolute bottom-2 left-2 px-2 py-1 rounded-lg bg-black/60 text-xs font-bold">You {!micOn ? '· Muted' : ''}</span>
          </div>
          {tiles.map(tile => (
            <div key={tile.id} className="relative rounded-2xl overflow-hidden bg-slate-900 border border-white/10 min-h-[180px] flex items-center justify-center">
              {tile.stream ? <RemoteVideo stream={tile.stream} /> : <div className="w-16 h-16 rounded-full overflow-hidden gradient-pink flex items-center justify-center">{tile.avatar ? <img src={tile.avatar} alt="" className="w-full h-full object-cover" /> : <span className="text-2xl font-black">{tile.name[0].toUpperCase()}</span>}</div>}
              <span className="absolute bottom-2 left-2 px-2 py-1 rounded-lg bg-black/60 text-xs font-bold">{tile.name}</span>
              {!remoteStreams[tile.id] && <span className="absolute top-2 right-2 text-[10px] text-white/60">Connecting…</span>}
            </div>
          ))}
        </div>
      </div>
      {showParticipants && <div className="absolute top-16 right-3 w-64 max-h-64 overflow-y-auto bg-slate-900 border border-white/15 rounded-2xl shadow-2xl z-20">
        <div className="flex items-center justify-between p-3 border-b border-white/10"><p className="font-bold text-sm">Participants</p><button onClick={() => setShowParticipants(false)}><X className="w-4 h-4" /></button></div>
        {participants.map(p => <div key={p.id} className="flex items-center gap-2 p-3"><span className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-xs">{(p.username || '?')[0].toUpperCase()}</span><span className="text-sm flex-1">{p.id === user?.id ? 'You' : p.username}</span><span className={`w-2 h-2 rounded-full ${remoteStreams[p.id] ? 'bg-green-400' : 'bg-amber-400'}`} /></div>)}
      </div>}
      <div className="flex items-center justify-center gap-5 flex-shrink-0 py-4" style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}>
        <button onClick={toggleMic} className={`w-14 h-14 rounded-full flex items-center justify-center ${micOn ? 'bg-white/15' : 'bg-red-500'}`}>{micOn ? <Mic className="w-6 h-6" /> : <MicOff className="w-6 h-6" />}</button>
        <button onClick={leaveMeeting} className="w-16 h-16 rounded-full bg-red-500 flex items-center justify-center shadow-lg"><PhoneOff className="w-7 h-7" /></button>
        <button onClick={toggleCam} className={`w-14 h-14 rounded-full flex items-center justify-center ${camOn ? 'bg-white/15' : 'bg-red-500'}`}>{camOn ? <Video className="w-6 h-6" /> : <VideoOff className="w-6 h-6" />}</button>
      </div>
    </div>
  );
}

function RemoteVideo({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (ref.current) { ref.current.srcObject = stream; void ref.current.play().catch(() => {}); } }, [stream]);
  return <video ref={ref} autoPlay playsInline className="w-full h-full object-cover" />;
}

export function useCreateMeeting() {
  const { user } = useAuth();
  const [activeMeeting, setActiveMeeting] = useState<Meeting | null>(null);
  const handleMeetingLeave = useCallback(() => setActiveMeeting(null), []);
  async function createMeeting(title = 'VIP Meeting') {
    if (!user) { toast.error('Login required'); return; }
    const { data, error } = await supabase.from('meetings').insert({ host_id: user.id, title, status: 'waiting', participants: [user.id] }).select().single();
    if (error || !data) { toast.error(error?.message || 'Failed to create meeting'); return; }
    setActiveMeeting(data as Meeting);
    const meetingMsg = `**${title}** — Join the live meeting!\nmeeting_id:${data.id}`;
    const { error: messageError } = await supabase.from('vip_messages').insert({ user_id: user.id, message: meetingMsg });
    if (messageError) toast.error('Meeting created, but invite message could not be posted');
    else toast.success('Meeting created! Invite sent to VIP room.');
  }
  const MeetingComponent: React.FC = useCallback(() => {
    if (!activeMeeting) return null;
    return <ActiveMeetingRoom meeting={activeMeeting} onLeave={handleMeetingLeave} />;
  }, [activeMeeting, handleMeetingLeave]);
  return { createMeeting, MeetingComponent };
}

export default function MeetingRoom() {
  return <div className="min-h-screen bg-gray-950 text-white flex items-center justify-center"><div className="text-center"><div className="w-20 h-20 rounded-3xl gradient-pink flex items-center justify-center mx-auto mb-4"><Crown className="w-10 h-10 text-white" /></div><h1 className="text-2xl font-black">VIP Meeting Room</h1><p className="text-white/50 mt-2">Join a meeting from the VIP chat</p></div></div>;
}
