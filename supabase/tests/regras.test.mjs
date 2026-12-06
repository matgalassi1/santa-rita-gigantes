// Testa as regras de negócio da migração num Postgres 17 em memória (PGlite).
// Rodar: cd supabase/tests && npm install && npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const dir = new URL('../migrations/', import.meta.url);
const db = new PGlite();

// O mínimo do ambiente Supabase que a migração usa
const SUPABASE_STUB = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  create publication supabase_realtime;
`;

const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => Object.values((await q(sql, params))[0])[0];
const erroDe = async (sql, params) => {
  try { await db.query(sql, params); } catch (e) { return e.message.split('|')[0]; }
  return null;
};
const comoUsuario = async (uid, fn) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role authenticated;`);
  try { return await fn(); } finally { await db.exec('reset role;'); }
};
const hoje = async () => one('select hoje_sp()::text');
const dia = async n => one(`select (hoje_sp() + ${n})::text`);
const criar = (quiosque, data, tel, extra = {}) => q(
  `select site_criar_reserva($1, $2::date, $3, $4, $5, $6, $7, $8) r`,
  [quiosque, data, extra.nome ?? 'Fulano de Tal', tel, extra.email ?? 'fulano@exemplo.com',
   extra.pescadores ?? ['A', 'B'], extra.obs ?? null, extra.consent ?? true]).then(r => r[0].r);
const status = (n, data) => one(`select disponibilidade($1::date)->'quiosques'->($2 - 1)->>'status'`, [data, n]);
const pagar = async (res, evento, valor = 10000) => {
  await q(`select registrar_cobranca($1, 'simulado', $2, 'pix', 'PIX-COPIA-COLA', now() + interval '15 min')`, [res.id, 'tx-' + res.codigo]);
  return (await q(`select processar_pagamento('simulado', $1, $2, 'pago', $3, '{}') r`, [evento, 'tx-' + res.codigo, valor]))[0].r;
};

const CAIXA = '11111111-1111-1111-1111-111111111111';
const ADMIN = '22222222-2222-2222-2222-222222222222';
const ESTRANHO = '33333333-3333-3333-3333-333333333333';

before(async () => {
  await db.exec(SUPABASE_STUB);
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
  await db.exec(`
    insert into auth.users values ('${CAIXA}', 'caixa@x'), ('${ADMIN}', 'admin@x'), ('${ESTRANHO}', 'x@x');
    insert into funcionarios (user_id, nome, papel) values ('${CAIXA}', 'Ana Caixa', 'caixa'), ('${ADMIN}', 'Vitão', 'admin');`);
});

test('30 quiosques nas mesmas posições do mapa do site', async () => {
  const k = await q('select numero, x, y from quiosques order by numero');
  assert.equal(k.length, 30);
  assert.deepEqual(k[0], { numero: 1, x: 99, y: 95 });
  assert.deepEqual(k[14], { numero: 15, x: 901, y: 95 });
  assert.deepEqual(k[15], { numero: 16, x: 901, y: 505 });
  assert.deepEqual(k[29], { numero: 30, x: 99, y: 505 });
});

test('prazo de cancelamento: sábado 19/12 -> quarta 16/12 às 23:59:59 de Brasília', async () => {
  const p = await one(`select to_char(calc_prazo_cancelamento('2026-12-19') at time zone 'America/Sao_Paulo', 'Dy DD/MM HH24:MI:SS')`);
  assert.equal(p, 'Wed 16/12 23:59:59');
});

test('disponibilidade começa toda livre e não expõe clientes', async () => {
  const d = await one('select disponibilidade(hoje_sp() + 10)');
  assert.equal(d.quiosques.length, 30);
  assert.ok(d.quiosques.every(k => k.status === 'livre' && Object.keys(k).join() === 'n,status'));
  assert.equal(d.valor_centavos, 10000);
  assert.equal(d.vendavel, true);
  assert.equal((await one('select disponibilidade(hoje_sp() + 61)')).vendavel, false);
});

test('reserva segura o quiosque e bloqueia a segunda reserva no mesmo dia', async () => {
  const d = await dia(5);
  const r = await criar(1, d, '(11) 99999-0001');
  assert.match(r.codigo, /^SR-[2-9A-Z]{6}$/);
  assert.equal(await status(1, d), 'ocupado');
  assert.equal(await erroDe(`select site_criar_reserva(1, $1::date, 'Outro', '11999990002', 'o@o.com', '{}', null, true)`, [d]), 'QUIOSQUE_OCUPADO');
  // outra data, mesmo quiosque: ok
  await criar(1, await dia(6), '11999990002');
});

test('validações do formulário', async () => {
  const d = await dia(7);
  assert.equal(await erroDe(`select site_criar_reserva(2, $1::date, 'Ze', '123', 'z@z.com', '{}', null, true)`, [d]), 'TELEFONE_INVALIDO');
  assert.equal(await erroDe(`select site_criar_reserva(2, $1::date, 'Ze', '11999990003', 'sem-arroba', '{}', null, true)`, [d]), 'EMAIL_INVALIDO');
  assert.equal(await erroDe(`select site_criar_reserva(2, $1::date, 'Ze', '11999990003', 'z@z.com', '{}', null, false)`, [d]), 'CONSENTIMENTO');
  assert.equal(await erroDe(`select site_criar_reserva(2, $1::date, 'Ze', '11999990003', 'z@z.com', '{a,b,c}', null, true)`, [d]), 'PESCADORES');
  assert.equal(await erroDe(`select site_criar_reserva(2, hoje_sp() - 1, 'Ze', '11999990003', 'z@z.com', '{}', null, true)`), 'DATA_INVALIDA');
  assert.equal(await erroDe(`select site_criar_reserva(2, hoje_sp() + 61, 'Ze', '11999990003', 'z@z.com', '{}', null, true)`), 'DATA_INVALIDA');
  assert.equal(await erroDe(`select site_criar_reserva(31, $1::date, 'Ze', '11999990003', 'z@z.com', '{}', null, true)`, [d]), 'QUIOSQUE_INDISPONIVEL');
  // +55 e máscara viram o mesmo telefone
  const r = await criar(2, d, '+55 (11) 99999-0003');
  assert.equal(await one(`select c.telefone from reservas r join clientes c on c.id = r.cliente_id where r.id = $1`, [r.id]), '11999990003');
});

test('limite de 2 quiosques por cliente no mesmo dia', async () => {
  const d = await dia(8);
  await criar(3, d, '11999990004');
  await criar(4, d, '11999990004');
  assert.equal(await erroDe(`select site_criar_reserva(5, $1::date, 'Ze', '11999990004', 'z@z.com', '{}', null, true)`, [d]), 'LIMITE_CLIENTE');
});

test('webhook confirma, é idempotente e o navegador não confirma nada sozinho', async () => {
  const r = await criar(6, await dia(9), '11999990005');
  assert.equal(await one('select status from reservas where id = $1', [r.id]), 'aguardando_pagamento');
  assert.equal((await pagar(r, 'ev-1')).resultado, 'confirmada');
  assert.equal(await one('select status from reservas where id = $1', [r.id]), 'confirmada');
  assert.equal(await one('select status from pagamentos where reserva_id = $1', [r.id]), 'pago');
  assert.equal((await q(`select processar_pagamento('simulado', 'ev-1', $1, 'pago', 10000, '{}') r`, ['tx-' + r.codigo]))[0].r.resultado, 'duplicado');
  assert.equal((await q(`select processar_pagamento('simulado', 'ev-2', $1, 'pago', 10000, '{}') r`, ['tx-' + r.codigo]))[0].r.resultado, 'duplicado');
  assert.equal((await q(`select processar_pagamento('simulado', 'ev-3', 'tx-inexistente', 'pago', 10000, '{}') r`))[0].r.resultado, 'ignorado');
});

test('reserva expira em 15 min e o quiosque volta a ficar livre', async () => {
  const d = await dia(10);
  const r = await criar(7, d, '11999990006');
  const min = await one(`select round(extract(epoch from expira_em - now()) / 60) from reservas where id = $1`, [r.id]);
  assert.equal(Number(min), 15);
  await q(`update reservas set expira_em = now() - interval '1 s' where id = $1`, [r.id]);
  assert.equal(await status(7, d), 'livre');
  assert.equal(await one('select status from reservas where id = $1', [r.id]), 'expirada');
  // pagou atrasado e o quiosque continuava livre: confirma
  assert.equal((await pagar(r, 'ev-tarde-1')).resultado, 'confirmada');
  assert.equal(await status(7, d), 'ocupado');
});

test('pagou depois de expirar e outro já pegou o quiosque: fica para reembolso', async () => {
  const d = await dia(11);
  const a = await criar(8, d, '11999990007');
  await q(`update reservas set expira_em = now() - interval '1 s' where id = $1`, [a.id]);
  const b = await criar(8, d, '11999990008');
  assert.equal(b.quiosque, 8);
  const res = await pagar(a, 'ev-conflito');
  assert.equal(res.resultado, 'conflito');
  assert.equal(await one('select status from pagamentos where reserva_id = $1', [a.id]), 'reembolso_pendente');
  assert.equal(await one('select status from reservas where id = $1', [a.id]), 'expirada');
});

test('cliente consulta e cancela dentro do prazo, com reembolso', async () => {
  const r = await criar(9, await dia(12), '11999990009');
  await pagar(r, 'ev-cancel');
  assert.equal(await erroDe(`select site_consultar_reserva($1, '11999990000')`, [r.codigo]), 'NAO_ENCONTRADA');
  const c = await one(`select site_consultar_reserva(lower($1), '(11) 99999-0009')`, [r.codigo]);
  assert.equal(c.status, 'confirmada');
  assert.equal(c.pode_cancelar, true);
  assert.equal(c.pagamento.pix_copia_cola, null);
  const x = await one(`select site_cancelar_reserva($1, '11999990009')`, [r.codigo]);
  assert.equal(x.reembolso.gateway, 'simulado');
  assert.equal(await one('select status from pagamentos where reserva_id = $1', [r.id]), 'reembolso_pendente');
  await q(`select registrar_reembolso($1, true, null, 'ok')`, [x.reembolso.pagamento_id]);
  assert.equal(await one('select status from pagamentos where reserva_id = $1', [r.id]), 'reembolsado');
  assert.equal(await status(9, await dia(12)), 'livre');
  assert.equal(await erroDe(`select site_cancelar_reserva($1, '11999990009')`, [r.codigo]), 'NAO_CANCELAVEL');
});

test('depois do prazo o cliente não cancela', async () => {
  const r = await criar(10, await dia(2), '11999990010');
  await pagar(r, 'ev-prazo');
  // dia(2) já está dentro dos 3 dias: o prazo calculado já passou
  assert.equal((await one(`select site_consultar_reserva($1, '11999990010')`, [r.codigo])).pode_cancelar, false);
  assert.equal(await erroDe(`select site_cancelar_reserva($1, '11999990010')`, [r.codigo]), 'PRAZO_ENCERRADO');
});

test('anônimo e usuário que não é funcionário não leem nada', async () => {
  await db.exec('set role anon;');
  try {
    assert.match(await erroDe('select * from reservas'), /permission denied/);
    assert.match(await erroDe('select disponibilidade(hoje_sp())'), /permission denied/);
  } finally { await db.exec('reset role;'); }
  await comoUsuario(ESTRANHO, async () => {
    assert.equal((await q('select * from reservas')).length, 0);
    assert.equal(await erroDe('select caixa_mapa(hoje_sp())'), 'SEM_PERMISSAO');
  });
});

test('caixa: mapa, reserva de balcão, check-in, busca', async () => {
  const h = await hoje();
  await comoUsuario(CAIXA, async () => {
    const r = await one(`select caixa_reserva_balcao(11, hoje_sp(), 'Seu Jorge', '11988887777', null, '{Jorge,Pedro}', 'chega 7h', 'dinheiro')`);
    const mapa = await one('select caixa_mapa(hoje_sp())');
    assert.equal(mapa.length, 30);
    assert.equal(mapa[10].reserva.status, 'confirmada');
    assert.equal(mapa[10].reserva.nome, 'Seu Jorge');
    await q('select caixa_checkin($1)', [r.id]);
    assert.equal(await erroDe('select caixa_checkin($1)', [r.id]), 'STATUS');
    const det = await one('select caixa_reserva($1)', [r.id]);
    assert.equal(det.status, 'checkin');
    assert.equal(det.pagamentos[0].metodo, 'dinheiro');
    assert.deepEqual(det.historico.map(h => h.acao), ['criada', 'checkin']);
    assert.equal(det.historico[1].quem, 'Ana Caixa');
    const busca = await one(`select caixa_buscar('jorge')`);
    assert.equal(busca[0].codigo, r.codigo);
    assert.equal((await one(`select caixa_buscar('8888-7777')`))[0].codigo, r.codigo);
    // check-in só no dia
    const fut = await one(`select caixa_reserva_balcao(12, hoje_sp() + 1, 'Maria', '11977776666', null, '{}', null, 'pix')`);
    assert.equal(await erroDe('select caixa_checkin($1)', [fut.id]), 'DATA');
    // caixa não é admin
    assert.equal(await erroDe(`select admin_bloquear(null, hoje_sp(), hoje_sp(), 'teste')`), 'SEM_PERMISSAO');
    assert.match(await erroDe(`select staff_cancelar($1, $2, 'teste')`, [fut.id, CAIXA]), /permission denied/);
  });
  assert.equal(h, await hoje());
});

test('cancelamento pelo caixa só no prazo; admin cancela qualquer uma com motivo', async () => {
  const perto = await criar(13, await dia(1), '11999990013');
  await pagar(perto, 'ev-staff');
  assert.equal(await erroDe(`select staff_cancelar($1, $2, 'cliente pediu')`, [perto.id, CAIXA]), 'SEM_PERMISSAO');
  assert.equal(await erroDe(`select staff_cancelar($1, $2, '')`, [perto.id, ADMIN]), 'MOTIVO');
  assert.equal(await erroDe(`select staff_cancelar($1, $2, 'motivo')`, [perto.id, ESTRANHO]), 'SEM_PERMISSAO');
  const x = await one(`select staff_cancelar($1, $2, 'chuva forte, pesqueiro fechou')`, [perto.id, ADMIN]);
  assert.equal(x.reembolso.valor_centavos, 10000);
  const longe = await criar(14, await dia(20), '11999990014');
  await pagar(longe, 'ev-staff2');
  assert.equal((await one(`select staff_cancelar($1, $2, 'cliente ligou')`, [longe.id, CAIXA])).codigo, longe.codigo);
});

test('admin bloqueia quiosque/data e o site não vende', async () => {
  const d = await dia(15);
  const r = await criar(15, d, '11999990015');
  const b = await comoUsuario(ADMIN, () => one(`select admin_bloquear(null, $1::date, $1::date, 'Torneio')`, [d]));
  assert.equal(b.reservas_afetadas, 1);
  assert.equal(await status(1, d), 'bloqueado');
  assert.equal(await erroDe(`select site_criar_reserva(16, $1::date, 'Ze', '11999990016', 'z@z.com', '{}', null, true)`, [d]), 'QUIOSQUE_INDISPONIVEL');
  await comoUsuario(ADMIN, () => q('select admin_remover_bloqueio($1)', [b.id]));
  assert.equal(await status(16, d), 'livre');
  await comoUsuario(ADMIN, () => q(`select admin_quiosque(16, false, 'telhado em reforma')`));
  assert.equal(await status(16, d), 'bloqueado');
  assert.ok(r.id);
});

test('admin muda o valor e as regras', async () => {
  await comoUsuario(ADMIN, () => q(`select admin_configurar(12000, 30, 1, 10, '16:00')`));
  assert.equal((await one('select disponibilidade(hoje_sp() + 1)')).valor_centavos, 12000);
  assert.equal(await erroDe(`select site_criar_reserva(17, hoje_sp() + 31, 'Ze', '11999990017', 'z@z.com', '{}', null, true)`), 'DATA_INVALIDA');
  await comoUsuario(ADMIN, () => q(`select admin_configurar(10000, 60, 2, 15, '18:00')`));
});

test('LGPD: anonimizar cliente sem reserva futura', async () => {
  const id = await one(`select id from clientes where telefone = '11999990009'`);
  await comoUsuario(ADMIN, () => q('select admin_anonimizar_cliente($1)', [id]));
  const c = (await q('select nome, email, telefone from clientes where id = $1', [id]))[0];
  assert.equal(c.nome, 'Cliente removido');
  assert.equal(c.email, null);
  const comFutura = await one(`select id from clientes where telefone = '11999990014'`);
  await q(`update reservas set status = 'confirmada' where cliente_id = $1`, [comFutura]);
  assert.equal(await comoUsuario(ADMIN, () => erroDe('select admin_anonimizar_cliente($1)', [comFutura])), 'RESERVA_ATIVA');
});

test('índice único impede duas ativas mesmo inserindo direto', async () => {
  const d = await dia(30);
  await criar(18, d, '11999990018');
  const cli = await one(`select id from clientes limit 1`);
  assert.match(await erroDe(`insert into reservas (codigo, quiosque, data, cliente_id, status, origem, valor_centavos, prazo_cancelamento)
    values ('SR-XXXXXX', 18, $1::date, $2, 'confirmada', 'caixa', 10000, now())`, [d, cli]), /reservas_um_ativo_por_quiosque_dia/);
});
