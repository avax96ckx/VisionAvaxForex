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


## Source-level component map

- `src/pages/Auth.tsx` owns the authentication screens and user actions: email/password sign-in, email OTP registration, Google OAuth, password-reset email, and recovery-password update.
- `src/components/GoogleLoginButton.jsx` is a reusable Google button; the current Auth page also renders its own Google button.
- `src/contexts/AuthContext.tsx` exposes the signed-in user, profile, loading state, logout, and profile refresh to the rest of the React tree. It restores the Supabase session on startup and listens for auth-state changes.
- `src/lib/supabase.ts` creates the shared Supabase client and contains the storage upload helper. XHR uploads read the current access token from `supabase.auth.getSession()` and send it as a Bearer token.
- `src/App.tsx` mounts `AuthProvider` and routes `/auth` separately from the authenticated application shell.

## Request and token lifecycle

1. The browser loads the Vite app and creates the shared Supabase client from `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
2. Login calls `signInWithPassword`; registration calls `signInWithOtp`, then `verifyOtp`, then `updateUser` to set the password. Google login calls `signInWithOAuth` and returns to the application origin.
3. Password recovery calls `resetPasswordForEmail`. The recovery link returns to `/auth?reset=1`; Supabase SDK processes the recovery session and `updateUser` sets the new password.
4. `AuthContext` calls `getSession` on startup and subscribes to `onAuthStateChange`. Supabase JS persists the session and refreshes access tokens; the app must not store or refresh refresh-tokens itself.
5. Authenticated Supabase requests use the SDK-managed session. The manual XHR storage helper obtains the current access token and attaches it as `Authorization: Bearer ...`.
6. Logout calls `signOut`, then clears the app's user and profile state.

## Security notes

- `is_admin` is derived from an email comparison in the client and is only a UI hint. Never use it as authorization. Enforce admin actions with Supabase RLS policies and trusted Edge Functions that verify the authenticated user and server-side role.
- The repository must contain only an `.env.example` with placeholders. Real `.env` files are ignored by Git. The browser anon/publishable key is intentionally public, but service-role keys, secret API keys, database passwords, and OAuth client secrets must never use a `VITE_*` variable.
- If any privileged secret was ever committed, rotate it in its provider dashboard; deleting the current file does not remove the value from Git history.
- Storage buckets must enforce authorization in Storage RLS. Falling back to the anon key does not grant upload rights by itself.

## Responsive implementation notes

The existing auth-specific responsive rules are supplemented by a global sizing guard: flex/grid children can shrink below intrinsic content widths, long unbroken strings wrap, and media remain bounded by their containers. Test at 320px, 360px, 390px, 768px, 1024px, 1366px, and 1920px. Check navigation, messenger, tables, dialogs, charts, and forms—not only the login page.

## Verification status

Source review only. Build/lint, live Supabase auth and RLS checks, and real-device visual testing must run in CI or the deployment environment before release.
