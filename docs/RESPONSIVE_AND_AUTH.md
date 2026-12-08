# Responsive layout and authentication notes

## Responsive layout

The app is a Vite + React + TypeScript SPA styled with Tailwind CSS.

- The global root now occupies the full viewport instead of imposing a fixed 1280px centered canvas.
- The document uses a 320px minimum viewport width, fluid base typography, safe image/media sizing, and horizontal overflow protection.
- Authentication screens use a centered, capped-width form and responsive spacing at tablet and phone breakpoints.
- Form controls use a 16px minimum input font size on mobile to avoid iOS browser auto-zoom.
- Reduced-motion preferences are respected.

The existing theme variables, pink brand palette, routes, and application features are preserved.

## Authentication flow

Authentication is implemented with `@supabase/supabase-js` in `src/lib/supabase.ts` and `src/contexts/AuthContext.tsx`.

1. The browser initializes one Supabase client using `VITE_SUPABASE_URL` and the public `VITE_SUPABASE_ANON_KEY`.
2. Email registration requests an OTP with `signInWithOtp`, verifies it with `verifyOtp`, then sets the account password with `updateUser`.
3. Email/password login uses `signInWithPassword`.
4. Google login uses Supabase OAuth and redirects back to the app origin.
5. Password recovery sends a reset link with `resetPasswordForEmail`; the recovery session is used to set the new password with `updateUser`.
6. On app startup, `AuthProvider` restores the persisted session with `getSession` and subscribes to `onAuthStateChange`. It updates app user state for sign-in, sign-out, and token refresh.
7. Logout calls `signOut`.

Supabase client configuration enables session persistence and automatic token refresh. The SDK stores the browser session and refreshes access tokens; application code should not implement a second refresh-token mechanism.

## Credential and token handling

- The public Supabase URL and publishable/anon key are client configuration, not secrets. Never put a Supabase `service_role` key or secret key in a `VITE_*` variable or browser bundle.
- Passwords are submitted to Supabase Auth and are not stored in the app's own profile state.
- Access tokens and refresh tokens are managed by the Supabase SDK session.
- The large-file XHR storage helper obtains the current access token from the session and sends it as a Bearer token. When no session exists, it falls back to the public anon key; the storage bucket's policies must therefore deny unauthorized writes.
- The UI's `is_admin` flag is a presentation convenience only. Admin privileges must be enforced by database RLS policies or trusted server-side checks, never by hiding/showing UI based on an email address.

## Verification limits

This change was reviewed against the repository source. A production build, browser/device visual QA, and live Supabase Auth/RLS tests still need to be run in the project's CI/deployment environment.
