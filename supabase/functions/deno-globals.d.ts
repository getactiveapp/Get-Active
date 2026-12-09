// Minimal Deno declarations so `npm run typecheck` can check the Edge Functions with tsc.
// The real runtime is Supabase Edge Functions (Deno).
declare namespace Deno {
  const env: { get(name: string): string | undefined };
  function serve(handler: (req: Request) => Response | Promise<Response>): unknown;
}
