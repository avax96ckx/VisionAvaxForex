// Single-provider AI gateway for VISION AVAX FOREX.
// All AI features use one administrator-managed Google Gemini API key.
// The key is read only by Supabase Edge Functions and never sent to browsers.

export interface KeyEntry {
  id: string;
  key: string;
  provider: 'gemini';
  label: string;
}

export function detectKeyProvider(key: string): string {
  const value = (key || '').trim();
  if (value.startsWith('AIza') || value.startsWith('AQ.')) return 'Google AI Studio';
  if (value.startsWith('sk-or-v1-')) return 'OpenRouter (legacy)';
  if (value.startsWith('gsk_')) return 'Groq (legacy)';
  return 'unknown provider';
}

export function validateKeyForProvider(key: string, provider: string): string | null {
  const value = (key || '').trim();
  if (provider.toLowerCase() !== 'gemini') {
    return 'VISION AVAX FOREX now accepts one provider only: Google Gemini API.';
  }
  if (value.length < 20 || (!value.startsWith('AIza') && !value.startsWith('AQ.'))) {
    return 'Invalid Gemini API key. Google AI Studio keys normally start with AIza or AQ.';
  }
  return null;
}

export function logUsage(
  supabaseAdmin: any,
  entry: {
    task_type: string;
    feature: string;
    key_label: string;
    key_id: string;
    provider: string;
    success: boolean;
    latency_ms?: number;
    error_msg?: string;
  },
): void {
  try {
    supabaseAdmin.from('api_usage_logs').insert(entry).then(() => {}).catch((error: any) => {
      console.warn('AI usage log skipped:', String(error).slice(0, 120));
    });
  } catch (error) {
    console.warn('AI usage logger error:', String(error).slice(0, 120));
  }
}

/** Return exactly one Gemini key; no provider or backup-key fallback is permitted. */
export function resolveKeyChain(
  apiKeys: Record<string, any>,
  _taskType: 'image' | 'text',
  featureName?: string,
): KeyEntry[] {
  const key = String(apiKeys?.gemini || apiKeys?.api_key || '').trim();
  if (!key) {
    console.warn(`No Google Gemini API key configured for ${featureName || 'AI'}.`);
    return [];
  }
  const validationError = validateKeyForProvider(key, 'gemini');
  if (validationError) {
    console.warn(validationError);
    return [];
  }
  return [{ id: 'gemini-primary', key, provider: 'gemini', label: 'Google Gemini (single key)' }];
}

export function getApiBaseUrl(_provider: string): string {
  // Google's OpenAI-compatible endpoint supports the chat-completions payload
  // used by the website's text and image-analysis Edge Functions.
  return 'https://generativelanguage.googleapis.com/v1beta/openai';
}

export function getTextModel(_provider: string): string {
  return 'gemini-3.8-flash';
}

export function getVisionModel(_provider: string): string {
  return 'gemini-3.8-flash';
}

export function buildHeaders(_provider: string, key: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${String(key || '').trim()}`,
  };
}
