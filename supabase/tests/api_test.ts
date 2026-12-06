// Teste de ponta a ponta da Edge Function "api" contra o SQL real (PGlite),
// com um PostgREST/Auth falso no lugar do Supabase.
// Rodar: cd supabase/tests && deno test -A api_test.ts
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1';
import { criarBanco, SERVICE_KEY, supabaseFalso } from '../local/supabase-falso.ts';

const SUPA = 'http://supabase.teste';
Deno.env.set('API_SEM_SERVIDOR', '1');
Deno.env.set('SUPABASE_URL', SUPA);
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', SERVICE_KEY);
Deno.env.set('SIMULADO_WEBHOOK_SECRET', 'segredo-de-teste-com-tamanho');
Deno.env.set('ALLOWED_ORIGINS', 'https://matgalassi1.github.io');
Deno.env.delete('RESEND_API_KEY');

const db = await criarBanco();
const CAIXA = '11111111-1111-1111-1111-111111111111';
const ADMIN = '22222222-2222-2222-2222-222222222222';
await db.exec(`insert into auth.users (id, email, senha) values ('${CAIXA}', 'caixa@x', 'senha-caixa'), ('${ADMIN}', 'admin@x', 'senha-admin');
               insert into funcionarios (user_id, nome, papel) values ('${CAIXA}', 'Ana', 'caixa'), ('${ADMIN}', 'Vitão', 'admin');`);

const falso = supabaseFalso(db);
const fetchReal = globalThis.fetch;
globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
  const req = new Request(input, init);
  return new URL(req.url).origin === SUPA ? falso(req) : fetchReal(input, init);
};
const login = async (email: string, senha: string) =>
  (await (await falso(new Request(`${SUPA}/auth/v1/token?grant_type=password`, { method: 'POST', body: JSON.stringify({ email, password: senha }) }))).json()).access_token;

const { handler } = await import('../functions/api/index.ts');
const ORIGEM = 'https://matgalassi1.github.io';
let ip = 0;
const chamar = async (metodo: string, rota: string, body?: unknown, extra: Record<string, string> = {}) => {
  const r = await handler(new Request(`${SUPA}/functions/v1/api${rota}`, {
    method: metodo, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { origin: ORIGEM, 'x-forwarded-for': `10.0.0.${++ip}`, 'content-type': 'application/json', ...extra },
  }));
  return { status: r.status, body: r.status === 204 ? null : await r.json(), headers: r.headers };
};
const dia = async (n: number) => (await db.query<{ d: string }>(`select (hoje_sp() + ${n})::text d`)).rows[0].d;
const form = (quiosque: number, data: string, telefone: string) => ({
  quiosque, data, telefone, nome: 'Carlos Pescador', email: 'carlos@exemplo.com',
  pescadores: ['Carlos', 'Beto'], obs: 'chego às 7h', consentimento: true, site: '',
});

Deno.test('CORS: só o domínio do site', async () => {
  const ok = await handler(new Request(`${SUPA}/functions/v1/api/reservas`, { method: 'OPTIONS', headers: { origin: ORIGEM } }));
  assertEquals(ok.status, 204);
  assertEquals(ok.headers.get('access-control-allow-origin'), ORIGEM);
  const ruim = await handler(new Request(`${SUPA}/functions/v1/api/disponibilidade?data=2026-12-20`, { headers: { origin: 'https://golpe.example' } }));
  assertEquals(ruim.status, 403);
});

Deno.test('fluxo completo: disponibilidade -> reserva -> Pix -> webhook -> confirmada -> cancelamento', async () => {
  const d = await dia(10);
  let disp = await chamar('GET', `/disponibilidade?data=${d}`);
  assertEquals(disp.status, 200);
  assertEquals(disp.body.quiosques.length, 30);
  assertEquals(disp.body.quiosques[4].status, 'livre');

  const r = await chamar('POST', '/reservas', form(5, d, '(11) 98888-1111'));
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertMatch(r.body.codigo, /^SR-/);
  assert(r.body.pix.qr_svg.startsWith('<svg'));
  assertEquals(r.body.simulado, true);
  disp = await chamar('GET', `/disponibilidade?data=${d}`);
  assertEquals(disp.body.quiosques[4].status, 'ocupado');

  // o mesmo quiosque para outra pessoa: 409
  const dup = await chamar('POST', '/reservas', form(5, d, '11977770000'));
  assertEquals(dup.status, 409);
  assertEquals(dup.body.erro, 'QUIOSQUE_OCUPADO');

  // webhook com assinatura errada não confirma
  const falso = await chamar('POST', '/webhooks/pagamento', { id: 'x', tipo: 'pagamento', gateway_id: 'qualquer', status: 'pago', valor_centavos: 10000 },
    { 'x-simulado-ts': String(Math.floor(Date.now() / 1000)), 'x-simulado-assinatura': 'abc' });
  assertEquals(falso.status, 401);
  let c = await chamar('POST', '/reservas/consulta', { codigo: r.body.codigo, telefone: '11988881111' });
  assertEquals(c.body.status, 'aguardando_pagamento');
  assert(c.body.pagamento.pix_copia_cola.startsWith('PIX-SIMULADO'));

  // simulador = gateway: assina e entrega ao webhook
  const pago = await chamar('POST', '/simulador/pagar', { codigo: r.body.codigo, telefone: '11988881111' });
  assertEquals(pago.body.resultado, 'confirmada');
  c = await chamar('POST', '/reservas/consulta', { codigo: r.body.codigo, telefone: '11988881111' });
  assertEquals(c.body.status, 'confirmada');
  assertEquals(c.body.pode_cancelar, true);
  assertEquals((await chamar('POST', '/simulador/pagar', { codigo: r.body.codigo, telefone: '11988881111' })).status, 409);

  const canc = await chamar('POST', '/reservas/cancelar', { codigo: r.body.codigo, telefone: '11988881111' });
  assertEquals(canc.body.reembolso, 'solicitado');
  const pg = await db.query<{ status: string }>(`select p.status from pagamentos p join reservas r on r.id = p.reserva_id where r.codigo = $1`, [r.body.codigo]);
  assertEquals(pg.rows[0].status, 'reembolsado');
  disp = await chamar('GET', `/disponibilidade?data=${d}`);
  assertEquals(disp.body.quiosques[4].status, 'livre');
});

Deno.test('cancelamento depois do prazo é recusado', async () => {
  const r = await chamar('POST', '/reservas', form(6, await dia(1), '11966665555'));
  await chamar('POST', '/simulador/pagar', { codigo: r.body.codigo, telefone: '11966665555' });
  const canc = await chamar('POST', '/reservas/cancelar', { codigo: r.body.codigo, telefone: '11966665555' });
  assertEquals(canc.status, 422);
  assertEquals(canc.body.erro, 'PRAZO_ENCERRADO');
  assertMatch(canc.body.mensagem, /não há cancelamento nem reembolso/);
});

Deno.test('erros de formulário e campo-isca', async () => {
  const d = await dia(3);
  assertEquals((await chamar('POST', '/reservas', { ...form(7, d, '11955554444'), site: 'http://spam' })).status, 400);
  const semAceite = await chamar('POST', '/reservas', { ...form(7, d, '11955554444'), consentimento: false });
  assertEquals(semAceite.body.erro, 'CONSENTIMENTO');
  assertEquals((await chamar('GET', '/disponibilidade?data=ontem')).status, 400);
  assertEquals((await chamar('GET', '/nada')).status, 404);
});

Deno.test('limite de requisições', async () => {
  const st: number[] = [];
  for (let i = 0; i < 8; i++) {
    const r = await handler(new Request(`${SUPA}/functions/v1/api/reservas`, {
      method: 'POST', body: JSON.stringify({ ...form(20, await dia(4), '1194444000' + i), consentimento: false }),
      headers: { origin: ORIGEM, 'x-forwarded-for': '10.9.9.9' },
    }));
    st.push(r.status);
  }
  assertEquals(st.slice(0, 6).every(s => s === 422), true);
  assertEquals(st.slice(6), [429, 429]);
});

Deno.test('caixa: cancelar exige login de funcionário', async () => {
  const r = await chamar('POST', '/reservas', form(9, await dia(20), '11933332222'));
  await chamar('POST', '/simulador/pagar', { codigo: r.body.codigo, telefone: '11933332222' });
  const id = (await db.query<{ id: string }>('select id from reservas where codigo = $1', [r.body.codigo])).rows[0].id;
  assertEquals((await chamar('POST', '/caixa/cancelar', { reserva_id: id, motivo: 'x' })).status, 401);
  assertEquals((await chamar('POST', '/caixa/cancelar', { reserva_id: id, motivo: 'cliente ligou' }, { authorization: 'Bearer invalido' })).status, 401);
  const tok = await login('caixa@x', 'senha-caixa');
  const ok = await chamar('POST', '/caixa/cancelar', { reserva_id: id, motivo: 'cliente ligou' }, { authorization: `Bearer ${tok}` });
  assertEquals(ok.body.reembolso, 'reembolsado');
  // caixa não cria funcionário
  assertEquals((await chamar('POST', '/admin/funcionarios', { email: 'n@x', senha: '12345678', nome: 'Novo' }, { authorization: `Bearer ${tok}` })).status, 403);
});

Deno.test('admin cria funcionário, que consegue entrar e abrir o mapa', async () => {
  const tok = await login('admin@x', 'senha-admin');
  const r = await chamar('POST', '/admin/funcionarios', { email: 'bia@x', senha: 'senha-bia-123', nome: 'Bia', papel: 'caixa' }, { authorization: `Bearer ${tok}` });
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals((await chamar('POST', '/admin/funcionarios', { email: 'bia@x', senha: 'senha-bia-123', nome: 'Bia' }, { authorization: `Bearer ${tok}` })).body.erro, 'USUARIO');
  const tb = await login('bia@x', 'senha-bia-123');
  const mapa = await (await falso(new Request(`${SUPA}/rest/v1/rpc/caixa_mapa`, { method: 'POST', headers: { authorization: `Bearer ${tb}` }, body: JSON.stringify({ p_data: await dia(0) }) }))).json();
  assertEquals(mapa.length, 30);
  // desativada: perde o acesso
  await chamar('PATCH', '/admin/funcionarios', { user_id: r.body.user_id, ativo: false }, { authorization: `Bearer ${tok}` });
  const neg = await falso(new Request(`${SUPA}/rest/v1/rpc/caixa_mapa`, { method: 'POST', headers: { authorization: `Bearer ${tb}` }, body: JSON.stringify({ p_data: await dia(0) }) }));
  assertMatch((await neg.json()).message, /SEM_PERMISSAO/);
  // admin não tira o próprio acesso
  assertEquals((await chamar('PATCH', '/admin/funcionarios', { user_id: ADMIN, ativo: false }, { authorization: `Bearer ${tok}` })).body.erro, 'PROPRIO');
});
