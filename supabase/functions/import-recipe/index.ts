import { createClient } from 'npm:@supabase/supabase-js@2.89.0';
import { approvedRecipeUrl, extractRecipe, recipeSource } from './extract.ts';

const allowedOrigins = new Set((Deno.env.get('FOODBANK_ORIGINS') || '').split(',').map(origin => origin.trim()).filter(Boolean));
const maxSize = 3_500_000;

Deno.serve(async request => {
  const origin = request.headers.get('origin');
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin' });
  const respond = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status, headers });
  if (!origin || !allowedOrigins.has(origin)) return respond(403, { message: 'This web origin is not configured for FoodBank imports.' });
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'authorization, apikey, x-client-info, content-type');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return respond(405, { message: 'Use POST to import a recipe.' });
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return respond(401, { message: 'Sign in before importing a recipe.' });
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anon) return respond(503, { message: 'Recipe import is not configured yet.' });
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error } = await client.auth.getUser(token);
  if (error || !user) return respond(401, { message: 'Sign in again to import recipes.' });

  try {
    const body = await request.text();
    if (body.length > 4096) return respond(413, { message: 'The link is too long.' });
    let input: unknown;
    try { input = JSON.parse(body)?.url; } catch { return respond(400, { message: 'Enter a recipe link.' }); }
    if (typeof input !== 'string') return respond(400, { message: 'Enter a recipe link.' });
    let target = approvedRecipeUrl(input);
    const signal = AbortSignal.timeout(9_000);
    for (let attempt = 0; attempt <= 4; attempt++) {
      const page = await fetch(target, { signal, redirect: 'manual', headers: { Accept: 'text/html' } });
      if ([301, 302, 303, 307, 308].includes(page.status)) {
        await page.body?.cancel();
        const next = page.headers.get('location');
        if (!next) break;
        target = approvedRecipeUrl(new URL(next, target).href);
        continue;
      }
      if (!page.ok || !page.headers.get('content-type')?.includes('text/html') || !page.body) {
        await page.body?.cancel();
        return respond(422, { message: 'That page could not be read. Paste a Codex batch or save the link manually.' });
      }
      const reader = page.body.getReader();
      const decoder = new TextDecoder();
      let content = '';
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > maxSize) return respond(422, { message: 'The page is too large to import here. Use a Codex batch.' });
          content += decoder.decode(value, { stream: true });
        }
        content += decoder.decode();
      } finally { await reader.cancel().catch(() => {}); }
      const recipe = extractRecipe(content);
      return recipe ? respond(200, { recipe, source: recipeSource(content, target) })
        : respond(422, { message: 'This page doesn’t have readable recipe data. Paste a Codex batch or save the link manually.' });
    }
    return respond(422, { message: 'The recipe site redirected too many times.' });
  } catch (error) {
    const detail = error instanceof Error && error.message.startsWith('Direct import') ? error.message : 'The link could not be imported. Paste a Codex batch or save the link manually.';
    return respond(422, { message: detail });
  }
});
