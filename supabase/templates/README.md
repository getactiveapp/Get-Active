# Auth email templates

These include both the deep link (`{{ .ConfirmationURL }}`) and the one-time
code (`{{ .Token }}`), because Supabase's default templates only contain the
link, and a PKCE link only works on the phone that requested it. The app accepts
either (`auth-callback` route, or the code field on Confirm email / Reset password).

`config.jsonc` points local development at these files. Hosted projects (DEV,
PROD) need the same HTML pasted into Dashboard → Authentication → Emails, or
pushed with `supabase config push`.
