import { useEffect, useState } from 'react';
import { Activity, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Save, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { FunctionsHttpError } from '@supabase/supabase-js';

type TestState = { status: 'idle' | 'testing' | 'success' | 'error'; message?: string; latency?: number };

export default function AdminAPIKeys() {
  const [apiKey, setApiKey] = useState('');
  const [configured, setConfigured] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<TestState>({ status: 'idle' });

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data, error } = await supabase.from('site_settings').select('api_keys').eq('id', 'main').single();
        if (error) throw error;
        if (active) setConfigured(Boolean(data?.api_keys?.gemini));
      } catch (error: any) {
        if (active) toast.error('Imeshindikana kusoma hali ya AI key: ' + error.message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  async function testKey(value = apiKey.trim()) {
    // Test the key directly against Google's Gemini Developer API.
    // This intentionally bypasses the old hosted avax-ai Edge Function so a
    // stale Groq deployment cannot intercept or mislabel the Gemini test.
    const key = value.trim();
    // If a key is already saved, test the real deployed Edge Function instead
    // of forcing the administrator to paste the secret into the browser again.
    if (!key && configured) {
      setTest({ status: 'testing', message: 'Tunajaribu AI kupitia backend ya tovuti…' });
      const started = Date.now();
      try {
        const { data, error } = await supabase.functions.invoke('avax-ai', {
          body: { _testMode: true },
        });
        if (error) {
          let detail = error.message || 'Backend AI test failed.';
          try {
            const response = await (error as any).context?.json?.();
            if (response?.error) detail = response.error;
          } catch { /* retain the original function error */ }
          throw new Error(detail);
        }
        if (!data?.tested) throw new Error(data?.error || 'Backend haikuthibitisha Gemini API.');
        const latency = Date.now() - started;
        setTest({ status: 'success', message: 'Backend ya tovuti imewasiliana na Gemini na kupokea jibu.', latency });
        toast.success(`Gemini backend imejibu (${latency}ms).`);
        return true;
      } catch (error: any) {
        const message = error?.message || 'Backend AI test imeshindikana.';
        setTest({ status: 'error', message });
        toast.error('Gemini backend test imeshindikana: ' + message);
        return false;
      }
    }
    if (!key) {
      const message = 'Weka tena Gemini API key ili tuijaribu moja kwa moja. Kwa usalama, key iliyohifadhiwa haisomwi kutoka database kwenda browser.';
      setTest({ status: 'error', message });
      toast.error(message);
      return false;
    }
    if (key.length < 20 || (!key.startsWith('AIza') && !key.startsWith('AQ.'))) {
      toast.error('Weka Gemini API key sahihi kwanza.');
      return false;
    }

    setTest({ status: 'testing', message: 'Tunajaribu kuwasiliana moja kwa moja na Google Gemini…' });
    const started = Date.now();
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    try {
      const models = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
      let response: Response | null = null;
      let payload: any = {};
      let selectedModel = models[0];

      for (const model of models) {
        selectedModel = model;
        response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: 'POST',
            signal: controller.signal,
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': key,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'Reply with exactly: VISION AVAX AI OK' }] }],
              generationConfig: { maxOutputTokens: 24, temperature: 0 },
            }),
          },
        );
        payload = await response.json().catch(() => ({}));
        if (response.ok) break;

        if (response.status !== 503 || model === models[models.length - 1]) {
          const apiMessage = payload?.error?.message || JSON.stringify(payload).slice(0, 240);
          throw new Error(`Google Gemini ${response.status} (${model}): ${apiMessage}`);
        }
      }
      if (!response?.ok) throw new Error('Google Gemini haipatikani kwa sasa. Jaribu tena baada ya muda mfupi.');
      const text = payload?.candidates?.[0]?.content?.parts
        ?.map((part: { text?: string }) => part.text || '')
        .join('')
        .trim();
      if (!text) throw new Error('Google Gemini imepokea key lakini haijarudisha jibu la maandishi.');

      const latency = Date.now() - started;
      setTest({ status: 'success', message: `Gemini API key ni sahihi. Google ${selectedModel} imejibu moja kwa moja.`, latency });
      toast.success(`Gemini API imefanikiwa kupitia ${selectedModel} (${latency}ms).`);
      return true;
    } catch (error: any) {
      const message = error?.name === 'AbortError'
        ? 'Ombi limechukua zaidi ya sekunde 15. Angalia intaneti kisha jaribu tena.'
        : (error.message || 'Jaribio la Gemini limeshindikana.');
      setTest({ status: 'error', message });
      toast.error('Gemini test imeshindikana: ' + message);
      return false;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  async function saveKey() {
    const value = apiKey.trim();
    if (!value) { toast.error('Weka Gemini API key kwanza.'); return; }
    setSaving(true);
    try {
      const ok = await testKey(value);
      if (!ok) return;
      const { data, error: readError } = await supabase.from('site_settings').select('api_keys').eq('id', 'main').single();
      if (readError) throw readError;
      const existing = (data?.api_keys || {}) as Record<string, any>;
      // Remove legacy providers and backup/routing settings; preserve unrelated settings.
      const {
        openrouter: _oldOpenRouter, groq: _oldGroq, backup_keys: _oldBackups,
        assignments: _oldAssignments, ai_routing: _oldRouting, ...otherSettings
      } = existing;
      const { error } = await supabase.from('site_settings').update({
        api_keys: { ...otherSettings, provider: 'gemini', gemini: value, model: 'gemini-3.5-flash-lite' },
      } as any).eq('id', 'main');
      if (error) throw error;
      setConfigured(true);
      setApiKey('');
      setShowKey(false);
      toast.success('Gemini API key imehifadhiwa. AI zote sasa zinatumia key hii moja.');
    } catch (error: any) {
      toast.error('Kuhifadhi key kumeshindikana: ' + error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      <div className="overflow-hidden rounded-3xl border border-emerald-500/20 bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950/60 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-400/15 text-emerald-300"><Sparkles className="h-6 w-6" /></div>
            <div><p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-300">VISION AVAX FOREX</p><h2 className="text-xl font-black text-white sm:text-2xl">Unified AI Control Center</h2></div>
          </div>
          <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold ${configured ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-amber-400/30 bg-amber-400/10 text-amber-200'}`}>
            <span className={`h-2 w-2 rounded-full ${configured ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            {loading ? 'Inakagua…' : configured ? 'API key imewekwa' : 'API key haijawekwa'}
          </span>
        </div>
        <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-300">Usimamizi wa AI zote kutoka sehemu moja. Weka key moja ya Google Gemini; AVAX AI, mentor wa kozi, Live Agent, uchambuzi wa picha za chati, signal na challenge zitatumia huduma hiyo hiyo.</p>
      </div>

      <section className="rounded-3xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="mb-5 flex items-center gap-3"><div className="rounded-xl bg-emerald-500/10 p-2.5 text-emerald-500"><KeyRound className="h-5 w-5" /></div><div><h3 className="font-black text-foreground">Google Gemini API — key moja tu</h3><p className="text-xs text-muted-foreground">Model: gemini-3.5-flash-lite · Text + image understanding</p></div></div>
        <label className="mb-2 block text-sm font-semibold text-foreground" htmlFor="gemini-api-key">Gemini API Key</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <input id="gemini-api-key" type={showKey ? 'text' : 'password'} autoComplete="off" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder={configured ? 'Key ipo tayari — weka mpya kubadilisha' : 'Bandika Gemini API key hapa…'} className="h-12 w-full rounded-xl border border-border bg-background px-4 pr-12 text-sm text-foreground outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20" />
            <button type="button" onClick={() => setShowKey(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" aria-label={showKey ? 'Ficha key' : 'Onyesha key'}>{showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
          </div>
          <button type="button" disabled={saving || test.status === 'testing' || (!apiKey.trim() && !configured)} onClick={() => testKey()} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-emerald-500/30 px-5 text-sm font-bold text-emerald-600 transition hover:bg-emerald-500/10 disabled:cursor-not-allowed disabled:opacity-50">
            {test.status === 'testing' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4" />} Test API
          </button>
          <button type="button" disabled={saving || test.status === 'testing' || !apiKey.trim()} onClick={saveKey} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-bold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Hifadhi
          </button>
        </div>
        {test.status !== 'idle' && (
          <div className={`mt-4 flex items-start gap-3 rounded-xl border p-3 text-sm ${test.status === 'success' ? 'border-emerald-500/25 bg-emerald-500/5 text-emerald-600' : test.status === 'error' ? 'border-red-500/25 bg-red-500/5 text-red-500' : 'border-border bg-muted/40 text-muted-foreground'}`}>
            {test.status === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : test.status === 'error' ? <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />}
            <div>{test.message}{test.latency !== undefined && <span className="ml-2 font-bold">({test.latency}ms)</span>}</div>
          </div>
        )}
        {configured && <p className="mt-3 flex items-center gap-2 text-xs text-emerald-600"><ShieldCheck className="h-4 w-4" /> Key imeshawekwa. Kwa usalama, haionyeshwi tena baada ya kuhifadhi.</p>}
      </section>

      <section className="rounded-3xl border border-border bg-card p-5 sm:p-6">
        <h3 className="mb-3 font-black text-foreground">AI zinazotumia API hii</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            ['🤖','AVAX AI Hub','Maswali ya forex, SMC, market structure na trading mentorship.'],
            ['🎓','Courses AI Mentor','Kufundisha masomo, kujibu maswali na mazoezi ya mwanafunzi.'],
            ['💬','Live Agent','Msaada wa watumiaji na majibu ya kiotomatiki.'],
            ['📊','Signal & Chart Analysis','Kusoma picha za chati na kutoa taarifa za signal.'],
            ['🏆','Trading Challenge AI','Kuchambua submissions na matokeo ya challenge.'],
            ['🧠','Trading Tools','Ushauri wa risk, journal, psychology na mipango ya trading.'],
          ].map(([icon, title, description]) => <div key={title} className="rounded-2xl border border-border/70 bg-muted/20 p-4"><div className="mb-1 font-bold text-foreground">{icon} {title}</div><p className="text-xs leading-5 text-muted-foreground">{description}</p></div>)}
        </div>
      </section>

      <div className="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4 text-xs leading-5 text-muted-foreground">
        <p className="mb-1 font-bold text-amber-600">Muhimu kuhusu toleo la bure</p>
        Free tier ina mipaka ya requests na inaweza kufikia quota. Gemini API free tier inaweza kubadilishwa na Google, na Google inaeleza kuwa maudhui ya free tier yanaweza kutumika kuboresha bidhaa zake. Usitumie key ya free tier kwa taarifa nyeti za watumiaji. Hakikisha project yako inaonyesha Free Tier kabla ya kuitumia.
      </div>
    </div>
  );
}
