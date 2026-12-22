# Unified AI Provider — Google Gemini only

VISION AVAX FOREX uses one AI provider and one administrator-managed API key.

## Provider and model

- Provider: Google Gemini Developer API (Google AI Studio)
- Model: `gemini-3.8-flash`
- Capabilities used by this website: text generation and image/chart understanding.
- Create a key: https://aistudio.google.com/apikey
- Check live model availability and quota: https://aistudio.google.com/rate-limit
- Official pricing and Free Tier details: https://ai.google.dev/gemini-api/docs/pricing

Google currently lists Gemini 3.8 Flash Standard input and output as free of charge on its Free Tier pricing table. Free access is limited by project/model quotas and may be unavailable to some accounts or projects. It is not unlimited or guaranteed. Google states Free Tier content may be used to improve its products; do not submit confidential or sensitive user data.

## Configure

1. Open Google AI Studio and create an API key under a project that has Free Tier access.
2. In VISION AVAX FOREX, sign in as an administrator.
3. Open Admin → API Keys / Unified AI Control Center.
4. Paste the key, select **Test API**, then **Hifadhi**.
5. The admin panel stores the single key in `site_settings.api_keys.gemini`. It removes legacy Groq/OpenRouter key entries, backup-key lists and per-feature provider routing.
6. The Supabase Edge Functions read the key server-side. Never put it in a `VITE_*` variable or browser code.

## Unified AI features

The shared Gemini key is used by AVAX AI Hub, Courses AI Mentor, Live Agent, signal/chart image analysis and trading challenge image analysis. Existing feature prompts and feature-specific workflows remain separate; the provider credential and model are shared.

## Deployment

The repository change does not automatically deploy Supabase Edge Functions. Deploy the updated functions to the exact Supabase/OnSpace backend project connected to this website, and confirm the deployment target before applying. The frontend admin panel is deployed through the website's normal Vercel/OnSpace pipeline.

## Troubleshooting

- `API key not valid`: create a new key in AI Studio and ensure the Generative Language API is enabled for its project.
- `403 / Free tier unavailable`: Google may not have granted Free Tier access to that account/project.
- `429 RESOURCE_EXHAUSTED`: model/project quota has been reached; wait for reset and check AI Studio Rate Limits.
- `404 model not found`: verify the current model name in Google's model documentation and update the shared model constant.
- Image analysis: image URLs must be accessible to the Edge Function and supported by the endpoint.

## Security

Restrict read/write access to `site_settings.api_keys` to administrators using database Row Level Security. The Edge Functions use the Supabase service role to read the key; do not expose the service role or Gemini key to clients.
