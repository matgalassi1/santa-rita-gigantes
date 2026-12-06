// Demonstração que roda inteira no navegador (página demo/ no GitHub Pages).
// Postgres em WebAssembly (PGlite) + as mesmas migrações + a mesma API, sem servidor.
// O site e o caixa abrem em iframes e mandam as requisições para cá (window.SRG_DEMO.fetch).
// Gerar o demo/demo.js:  veja supabase/local/build-demo.sh
// @ts-nocheck  (compilado com esbuild; o .sql entra como texto)
import migracao from '../migrations/20261206000000_reservas.sql';
import { ANON_KEY, SERVICE_KEY, criarBanco, semear, supabaseFalso } from './supabase-falso.ts';

const ORIGEM = 'https://demo.local';
const env: Record<string, string> = {
  API_SEM_SERVIDOR: '1',
  SUPABASE_URL: ORIGEM,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  SIMULADO_WEBHOOK_SECRET: 'segredo-da-demonstracao-no-navegador',
  GATEWAY: 'simulado',
  ALLOWED_ORIGINS: location.origin,
  SITE_URL: new URL('../', location.href).href,
};
// A API foi escrita para o Deno; no navegador basta isto
globalThis.Deno = { env: { get: (k: string) => env[k], set: (k: string, v: string) => { env[k] = v; }, delete: (k: string) => { delete env[k]; } } };

export async function iniciar() {
  const db = await criarBanco([migracao]);
  await semear(db);
  await db.exec(`update configuracoes set venda_hoje_ate = '23:59'`);   // na demonstração dá para reservar hoje a qualquer hora
  const falso = supabaseFalso(db);
  const fetchReal = globalThis.fetch.bind(globalThis);
  const rotear = (req: Request) => new URL(req.url).pathname.startsWith('/functions/v1/api') ? handler(req) : falso(req);
  // a API usa o supabase-js, que chama fetch para o "Supabase" falso
  globalThis.fetch = (input, init) => {
    const req = new Request(input, init);
    return new URL(req.url).origin === ORIGEM ? falso(req) : fetchReal(input, init);
  };
  const { handler } = await import('../functions/api/index.ts');

  // O que os iframes do site e do caixa usam
  globalThis.SRG_DEMO = {
    api: `${ORIGEM}/functions/v1/api`,
    config: { SUPABASE_URL: ORIGEM, SUPABASE_ANON_KEY: ANON_KEY, API_URL: `${ORIGEM}/functions/v1/api`, REALTIME: false, POLL_MS: 4000, DEMO: true },
    // Os iframes mandam {url, method, headers, body} já em texto e recebem {status, headers, texto}
    fetch: async (p: { url: string; method: string; headers: Record<string, string>; body?: string }) => {
      const r = await rotear(new Request(p.url, { method: p.method, headers: { origin: location.origin, ...p.headers }, body: p.body }));
      return { status: r.status, headers: Object.fromEntries(r.headers), texto: r.status === 204 ? '' : await r.text() };
    },
  };
}
