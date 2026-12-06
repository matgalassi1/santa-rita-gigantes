// Demonstração 100% local, sem conta no Supabase:
//   deno run -A supabase/local/servidor.ts
// Abre o site em http://localhost:8000/ e o caixa em http://localhost:8000/sistema/
// Banco em memória (PGlite) com as mesmas migrações; os dados somem ao parar o servidor.
import { criarBanco, ANON_KEY, SERVICE_KEY, semear, supabaseFalso } from './supabase-falso.ts';

const PORTA = Number(Deno.env.get('PORTA') ?? 8000);
const BASE = `http://localhost:${PORTA}`;
const RAIZ = new URL('../../', import.meta.url);

Deno.env.set('API_SEM_SERVIDOR', '1');
Deno.env.set('SUPABASE_URL', BASE);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', SERVICE_KEY);
Deno.env.set('SIMULADO_WEBHOOK_SECRET', Deno.env.get('SIMULADO_WEBHOOK_SECRET') ?? 'segredo-local-de-demonstracao');
Deno.env.set('ALLOWED_ORIGINS', `${BASE},http://127.0.0.1:${PORTA}`);
Deno.env.set('SITE_URL', `${BASE}/`);

const db = await criarBanco();
await semear(db);
const falso = supabaseFalso(db);
const fetchReal = globalThis.fetch;
globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  return new URL(req.url).origin === BASE ? falso(req) : fetchReal(input, init);
};
const { handler } = await import('../functions/api/index.ts');

const TIPOS: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css', png: 'image/png',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', webp: 'image/webp', ico: 'image/x-icon', json: 'application/json',
};

Deno.serve({ port: PORTA, onListen: () => {
  console.log(`\n  Site:   ${BASE}/#vip\n  Caixa:  ${BASE}/sistema/\n  Logins: admin@local.test / demo1234  (administrador)\n          caixa@local.test / demo1234  (caixa)\n`);
} }, async req => {
  const u = new URL(req.url);
  if (u.pathname.startsWith('/functions/v1/api')) return handler(req);
  if (/^\/(rest|auth)\/v1\//.test(u.pathname)) {
    const h = new Headers({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const r = await falso(req);
    h.set('Content-Type', r.headers.get('Content-Type') ?? 'application/json');
    return new Response(r.body, { status: r.status, headers: h });
  }
  if (u.pathname.startsWith('/realtime/')) return new Response('Realtime não existe no modo local', { status: 404 });
  if (u.pathname === '/sistema/config.js') {
    return new Response(`window.SRG = ${JSON.stringify({ SUPABASE_URL: BASE, SUPABASE_ANON_KEY: ANON_KEY, API_URL: `${BASE}/functions/v1/api`, REALTIME: false })};`,
      { headers: { 'Content-Type': TIPOS.js } });
  }
  // arquivos do site
  let caminho = decodeURIComponent(u.pathname);
  if (caminho.endsWith('/')) caminho += 'index.html';
  if (caminho.includes('..') || /\/\.|node_modules/.test(caminho)) return new Response('Proibido', { status: 403 });
  try {
    let corpo: BodyInit = await Deno.readFile(new URL('.' + caminho, RAIZ));
    if (caminho === '/index.html') {   // aponta o site para a API local
      corpo = new TextDecoder().decode(corpo as Uint8Array).replace(/const API = '[^']*';/, `const API = '${BASE}/functions/v1/api';`);
    }
    return new Response(corpo, { headers: { 'Content-Type': TIPOS[caminho.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' } });
  } catch {
    return new Response('Não encontrado', { status: 404 });
  }
});
