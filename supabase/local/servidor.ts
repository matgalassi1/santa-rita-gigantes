// Demonstração 100% local, sem conta no Supabase:
//   deno run -A supabase/local/servidor.ts
// Abre o site em http://localhost:8000/ e o caixa em http://localhost:8000/sistema/
// Banco em memória (PGlite) com as mesmas migrações; os dados somem ao parar o servidor.
import { criarBanco, ANON_KEY, SERVICE_KEY, supabaseFalso } from './supabase-falso.ts';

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
await semear();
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

// Dados de exemplo para a demonstração
async function semear() {
  await db.exec(`
    insert into auth.users (id, email, senha) values
      ('a0000000-0000-0000-0000-000000000001', 'admin@local.test', 'demo1234'),
      ('a0000000-0000-0000-0000-000000000002', 'caixa@local.test', 'demo1234');
    insert into funcionarios (user_id, nome, papel) values
      ('a0000000-0000-0000-0000-000000000001', 'Administrador', 'admin'),
      ('a0000000-0000-0000-0000-000000000002', 'Caixa 1', 'caixa');
    update configuracoes set venda_hoje_ate = '23:59';`);
  const nomes = ['João Batista', 'Marcos Oliveira', 'Carlos Henrique', 'Paulo Sérgio', 'Ricardo Lima', 'Ana Paula Rocha',
    'Roberto Souza', 'Fernando Costa', 'José Carlos', 'Luiz Fernando', 'Edson Pereira', 'Márcio Alves', 'Tiago Ramos'];
  let i = 0;
  const site = async (q: number, dias: number, pagar: boolean) => {
    const nome = nomes[i % nomes.length], tel = `119${String(80000000 + i * 7919).slice(0, 8)}`; i++;
    const r = (await db.query<{ r: any }>(`select site_criar_reserva($1, hoje_sp() + $2::int, $3, $4, $5, $6, null, true) r`,
      [q, dias, nome, tel, `${nome.split(' ')[0].toLowerCase()}@exemplo.com`, [nome.split(' ')[0], 'Amigo']])).rows[0].r;
    await db.query(`select registrar_cobranca($1, 'simulado', $2, 'pix', 'PIX-SIMULADO', now() + interval '15 min')`, [r.id, 'sim_seed_' + r.codigo]);
    if (pagar) await db.query(`select processar_pagamento('simulado', $1, $2, 'pago', 10000, '{}')`, ['seed-' + r.codigo, 'sim_seed_' + r.codigo]);
    return r;
  };
  const balcao = async (q: number, dias: number, metodo: string) => {
    const nome = nomes[i % nomes.length], tel = `119${String(80000000 + i * 7919).slice(0, 8)}`; i++;
    await db.exec(`select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000002', false)`);
    await db.query(`select caixa_reserva_balcao($1, hoje_sp() + $2::int, $3, $4, null, '{}', null, $5)`, [q, dias, nome, tel, metodo]);
    await db.exec(`select set_config('request.jwt.claim.sub', '', false)`);
  };
  for (const q of [2, 5, 9, 14, 21, 25]) await site(q, 0, true);
  for (const [q, m] of [[7, 'dinheiro'], [18, 'pix'], [12, 'cartao']] as const) await balcao(q, 0, m);
  await site(11, 0, false);                                               // aguardando pagamento
  await db.exec(`update reservas set status = 'checkin', checkin_em = now() - interval '2 hours'
                 where data = hoje_sp() and quiosque in (2, 7, 14)`);    // já chegaram
  await db.exec(`insert into bloqueios (quiosque, data_inicio, data_fim, motivo) values (30, hoje_sp(), hoje_sp() + 7, 'Manutenção do deck')`);
  for (const q of [1, 3, 4, 8, 15, 16, 22, 23, 29]) await site(q, 6 - new Date().getDay() || 7, true); // próximo sábado
  await db.exec(`update configuracoes set venda_hoje_ate = '18:00'`);
}
