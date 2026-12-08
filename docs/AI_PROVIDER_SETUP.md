# Unified AI Provider Setup

This project routes its AI features through a shared provider key chain. The browser never calls model providers directly; requests go through the existing Supabase Edge Function endpoints.

## Supported providers

| Provider | Model routing | Best use | Free-tier caveat |
| --- | --- | --- | --- |
| Google Gemini API | `gemini-3.8-flash` | Text, chart/image understanding, AVAX AI and support chat | Per-model quotas apply. Google states that free-tier content may be used to improve its products. |
| Groq | `openai/gpt-oss-20b` | Fast text fallback | Rate limits vary by model and account. |
| OpenRouter | `openrouter/free` | Dynamic text and vision fallback | The free router chooses from currently available free models. Free usage is rate-limited and availability can change. |

No provider offers a guarantee of unlimited, permanently free, zero-downtime API access.

## Configure keys

1. Create your own keys from the official provider consoles:
   - Google AI Studio: https://aistudio.google.com/apikey
   - Groq: https://console.groq.com/keys
   - OpenRouter: https://openrouter.ai/keys
2. Sign in to the website with an administrator account.
3. Open **Admin → API Keys**.
4. Add the Gemini key as the preferred text/vision provider; save and use **Test**.
5. Keep a Groq key available for text fallback and an OpenRouter key for vision/text fallback.
6. Use **AI Feature Routing → Auto** unless you have a reason to pin one provider.
7. Run the health check and review the usage log.

Never paste API keys into chat, source code, screenshots, public GitHub commits, or client-side `VITE_*` variables. The existing admin manager stores provider keys in the protected `site_settings.api_keys` configuration used by the server functions. Confirm that your database Row Level Security rules restrict this configuration to administrators. For a production deployment, prefer server-side environment secrets where the hosting platform supports them:

- `GEMINI_API_KEY`
- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`

## Automatic fallback behavior

- Text requests: selected provider first, then other configured Gemini/Groq/OpenRouter keys, then configured backup keys.
- Image requests: selected provider first, then Gemini/OpenRouter keys and image backup keys. Groq is not used as the automatic image fallback.
- A failed provider request is logged and the next configured key is tried.
- Usage logging is best-effort; a logging failure must not break a valid AI response.
- A request still fails if all configured providers are unavailable, rate-limited, invalid, or not configured.

## Important deployment note

The website repository currently points to an OnSpace-hosted backend URL in its environment file. Do not deploy these functions to an unrelated Supabase project. Deploy the updated Edge Functions through the hosting/backend project actually connected to this website, then add the provider keys there. The repository change alone does not deploy backend functions or create provider API keys.

## Verification checklist

- [ ] Save and test a Gemini key.
- [ ] Save and test a Groq key.
- [ ] Save and test an OpenRouter key.
- [ ] Test AVAX AI Hub and Courses AI Mentor.
- [ ] Test Live Agent as a normal user and as an administrator.
- [ ] Test signal screenshot analysis.
- [ ] Test challenge screenshot comparison with a real challenge containing published result images.
- [ ] Verify quota exhaustion on one provider falls through to another provider.
- [ ] Confirm API key rows are only readable/writable by authorized administrators.
