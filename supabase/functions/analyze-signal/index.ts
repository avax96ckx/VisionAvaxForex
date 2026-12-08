import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  resolveKeyChain,
  getApiBaseUrl,
  getVisionModel,
  buildHeaders,
  logUsage,
} from '../_shared/keyResolver.ts';
import { corsHeaders } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const { data: settingsData } = await supabaseAdmin
      .from('site_settings')
      .select('api_keys')
      .eq('id', 'main')
      .single();

    // Env vars as independent safety nets
    const envOpenrouterKey = (Deno.env.get('OPENROUTER_API_KEY') || '').trim();
    const envGroqKey = (Deno.env.get('GROQ_API_KEY') || '').trim();
    const envGeminiKey = (Deno.env.get('GEMINI_API_KEY') || '').trim();
    const dbOpenrouterKey = (settingsData?.api_keys?.openrouter || '').trim();
    const dbGroqKey = (settingsData?.api_keys?.groq || '').trim();
    const dbGeminiKey = (settingsData?.api_keys?.gemini || '').trim();

    const apiKeys: Record<string, any> = {
      ...(settingsData?.api_keys || {}),
      openrouter: dbOpenrouterKey || envOpenrouterKey,
      groq: dbGroqKey || envGroqKey,
      gemini: dbGeminiKey || envGeminiKey,
      _env_openrouter: envOpenrouterKey,
      _env_groq: envGroqKey,
      _env_gemini: envGeminiKey,
    };

    const { imageUrl, mode } = await req.json();

    if (!imageUrl) {
      return new Response(
        JSON.stringify({ error: 'imageUrl is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ── SYSTEM PROMPTS ──────────────────────────────────────────────
    const systemPrompt =
      mode === 'result'
        ? `You are a professional forex trade result analyst. Analyze this trading result screenshot.

EXTRACT:
- result: "win" if profit/green, "loss" if loss/red
- pips: exact pips with sign (e.g. "+45" or "-20"). Calculate from price difference if not shown.
- notes: One sentence describing what happened (max 12 words)

Respond ONLY with this exact JSON format — no extra text, no markdown:
{"result":"win","pips":"+45","notes":"TP hit at resistance, clean breakout entry"}

RULES:
- result must be exactly "win" or "loss"
- pips must include "+" for win, "-" for loss
- If values are unclear, use empty string ""`

        : `You are an expert TradingView chart signal extractor. Analyze this forex/gold/crypto chart screenshot.

EXTRACT ALL signal parameters with maximum accuracy.

DIRECTION DETECTION (CRITICAL):
- Green/up arrow OR "Long" OR "Buy" label = "BUY"
- Red/down arrow OR "Short" OR "Sell" label = "SELL"
- If stop_loss > entry → SELL (price must go DOWN to hit SL above entry)
- If stop_loss < entry → BUY (price must go UP, SL is below)
- Double-check: BUY means entry < take_profit, SELL means entry > take_profit

EXTRACT:
- pair: exact trading pair (e.g. "EUR/USD", "XAU/USD", "BTC/USDT")
- direction: "BUY" or "SELL"
- type: "forex" for currencies, "gold" for XAU/GOLD, "crypto" for BTC/ETH/etc
- entry: entry price as string number
- stop_loss: stop loss price as string number
- take_profit: take profit price as string number (first TP if multiple)
- notes: brief analysis in max 12 words

Respond ONLY with this exact JSON format — no extra text, no markdown:
{"pair":"XAU/USD","direction":"BUY","type":"gold","entry":"2315.50","stop_loss":"2298.00","take_profit":"2345.00","notes":"Bullish OB entry, strong momentum above key level"}

RULES:
- NEVER add text outside the JSON
- If a value is not visible, use empty string ""`;

    const userMsg = {
      role: 'user',
      content: [
        {
          type: 'text',
          text:
            mode === 'result'
              ? 'Analyze this trade result screenshot and extract the outcome:'
              : 'Analyze this TradingView chart and extract all signal parameters:',
        },
        { type: 'image_url', image_url: { url: imageUrl } },
      ],
    };

    // ── Shared vision provider chain: Gemini/OpenRouter with automatic fallback ──
    // Invalid or unsupported keys are skipped; failed providers fall through to the next key.
    const keyChain = resolveKeyChain(apiKeys, 'image', 'analyze-signal');

    if (keyChain.length === 0) {
      return new Response(
        JSON.stringify({
          error: 'No configured vision provider key found. Add a Gemini or OpenRouter key in Admin → API Keys.',
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    let rawText = '';
    let usedKeyEntry: typeof keyChain[number] | null = null;

    for (const keyEntry of keyChain) {
      // getVisionModel selects a Gemini or OpenRouter vision-capable model for this provider.
      const model = getVisionModel(keyEntry.provider);
      const apiUrl = `${getApiBaseUrl(keyEntry.provider)}/chat/completions`;
      const keyStart = Date.now();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);

      try {
        const res = await fetch(apiUrl, {
          method: 'POST',
          headers: buildHeaders(keyEntry.provider, keyEntry.key),
          signal: controller.signal,
          body: JSON.stringify({
            model,
            messages: [{ role: 'system', content: systemPrompt }, userMsg],
            temperature: 0.05,
            max_tokens: 300,
          }),
        });

        const keyLatency = Date.now() - keyStart;

        if (res.ok) {
          const data = await res.json();
          const rawCandidate = data.choices?.[0]?.message?.content ?? '';
          const candidate = typeof rawCandidate === 'string'
            ? rawCandidate.trim()
            : Array.isArray(rawCandidate)
              ? rawCandidate.map((part: any) => typeof part === 'string' ? part : (part?.text || '')).join('\n').trim()
              : '';
          if (candidate) {
            rawText = candidate;
            usedKeyEntry = keyEntry;
            logUsage(supabaseAdmin, {
              task_type: 'image', feature: 'analyze-signal',
              key_label: keyEntry.label, key_id: keyEntry.id, provider: keyEntry.provider,
              success: true, latency_ms: keyLatency,
            });
            console.log(`analyze-signal: ✅ success [${keyEntry.label}] model=${model} ${keyLatency}ms`);
            break;
          }
        } else {
          const errTxt = await res.text().catch(() => '');
          console.warn(
            `analyze-signal: ❌ [${keyEntry.label}] HTTP ${res.status} — trying next`,
            errTxt.slice(0, 150)
          );
          logUsage(supabaseAdmin, {
            task_type: 'image', feature: 'analyze-signal',
            key_label: keyEntry.label, key_id: keyEntry.id, provider: keyEntry.provider,
            success: false, latency_ms: keyLatency,
            error_msg: `HTTP ${res.status}: ${errTxt.slice(0, 100)}`,
          });
        }
      } catch (netErr) {
        const errorText = controller.signal.aborted ? 'Request timed out after 30 seconds' : String(netErr);
        console.warn(`analyze-signal: ❌ [${keyEntry.label}] network error — trying next`, errorText);
        logUsage(supabaseAdmin, {
          task_type: 'image', feature: 'analyze-signal',
          key_label: keyEntry.label, key_id: keyEntry.id, provider: keyEntry.provider,
          success: false, error_msg: (controller.signal.aborted ? 'Request timed out after 30 seconds' : String(netErr)).slice(0, 100),
        });
      } finally {
        clearTimeout(timeoutId);
      }
    }

    if (!rawText) {
      return new Response(
        JSON.stringify({
          error:
            'All configured vision providers failed or reached their limits. Add or verify a Google Gemini or OpenRouter key in Admin → API Keys.',
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // ── Parse JSON from AI response ──────────────────────────────────
    let parsed: Record<string, string> = {};
    try {
      const jsonMatch =
        rawText.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/) ||
        rawText.match(/(\{[\s\S]*?\})/);
      if (jsonMatch) {
        parsed = JSON.parse(jsonMatch[1] || jsonMatch[0]);

        // Normalize direction
        if (parsed.direction) {
          const d = parsed.direction.toUpperCase().trim();
          parsed.direction = d === 'SELL' || d === 'SHORT' || d === 'S' ? 'SELL' : 'BUY';
        }

        // Auto-correct direction based on SL vs entry
        if (parsed.entry && parsed.stop_loss) {
          const entry = parseFloat(parsed.entry);
          const sl = parseFloat(parsed.stop_loss);
          if (!isNaN(entry) && !isNaN(sl)) {
            if (sl > entry && parsed.direction === 'BUY') parsed.direction = 'SELL';
            else if (sl < entry && parsed.direction === 'SELL') parsed.direction = 'BUY';
          }
        }

        // Auto-detect type from pair
        if (parsed.pair) {
          const p = parsed.pair.toUpperCase();
          if (p.includes('XAU') || p.includes('GOLD')) parsed.type = 'gold';
          else if (['BTC', 'ETH', 'USDT', 'DOGE', 'SOL', 'BNB', 'XRP'].some((c) => p.includes(c)))
            parsed.type = 'crypto';
          else if (!parsed.type) parsed.type = 'forex';
        }
      }
    } catch (e) {
      console.error('JSON parse error:', e, 'raw:', rawText.slice(0, 200));
    }

    return new Response(
      JSON.stringify({ success: true, data: parsed, provider: usedKeyEntry?.id }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    console.error('analyze-signal error:', err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
