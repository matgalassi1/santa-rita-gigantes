// Emula o pedaço do Supabase que o sistema usa (Auth por senha, RPC do PostgREST),
// em cima de um Postgres em memória (PGlite) com as mesmas migrações.
// Usado pelos testes da API e pelo servidor local de demonstração. NÃO é para produção.
import { PGlite } from 'npm:@electric-sql/pglite@0.3';

export const SERVICE_KEY = 'service-role-local';
export const ANON_KEY = 'anon-local';

export const STUB = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, senha text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  create publication supabase_realtime;`;

// sqls: as migrações em texto (no navegador). Sem elas, lê da pasta migrations/ (Deno).
export async function criarBanco(sqls?: string[]) {
  const db = new PGlite();
  await db.exec(STUB);
  if (!sqls) {
    const dir = new URL('../migrations/', import.meta.url);
    sqls = [...Deno.readDirSync(dir)].map(e => e.name).filter(n => n.endsWith('.sql')).sort()
      .map(f => Deno.readTextFileSync(new URL(f, dir)));
  }
  for (const sql of sqls) await db.exec(sql);
  return db;
}

const b64url = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwtDe = (sub: string, email: string) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return { exp, token: `${b64url('{"alg":"HS256","typ":"JWT"}')}.${b64url(JSON.stringify({ sub, email, role: 'authenticated', aud: 'authenticated', exp }))}.local` };
};
const lerJwt = (tok: string | undefined) => {
  try {
    const p = JSON.parse(decodeURIComponent(escape(atob(tok!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))));
    return p.exp > Date.now() / 1000 ? p as { sub: string; email: string } : null;
  } catch { return null; }
};

export function supabaseFalso(db: PGlite) {
  const usuario = (id: string, email: string) => ({
    id, email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {},
    created_at: new Date().toISOString(), email_confirmed_at: new Date().toISOString(),
  });
  const sessao = (id: string, email: string) => {
    const { token, exp } = jwtDe(id, email);
    return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: token, user: usuario(id, email) };
  };

  return async function (req: Request): Promise<Response> {
    const u = new URL(req.url);
    const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    const erroAuth = (msg: string, status = 400) => Response.json({ code: status, error_code: 'invalid_credentials', msg, message: msg }, { status });

    if (u.pathname === '/auth/v1/token') {
      const b = await req.json();
      if (u.searchParams.get('grant_type') === 'password') {
        const r = await db.query<{ id: string; email: string }>('select id, email from auth.users where email = lower($1) and senha = $2', [b.email ?? '', b.password ?? '']);
        if (!r.rows[0]) return erroAuth('E-mail ou senha inválidos');
        return Response.json(sessao(r.rows[0].id, r.rows[0].email));
      }
      const p = lerJwt(b.refresh_token);
      return p ? Response.json(sessao(p.sub, p.email)) : erroAuth('Sessão expirada', 401);
    }
    if (u.pathname === '/auth/v1/user') {
      const p = lerJwt(bearer);
      return p ? Response.json(usuario(p.sub, p.email)) : erroAuth('invalid JWT', 401);
    }
    if (u.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
    if (u.pathname === '/auth/v1/admin/users' && req.method === 'POST') {
      if (bearer !== SERVICE_KEY) return erroAuth('not admin', 403);
      const b = await req.json();
      try {
        const r = await db.query<{ id: string; email: string }>('insert into auth.users (email, senha) values (lower($1), $2) returning id, email', [b.email, b.password]);
        return Response.json(usuario(r.rows[0].id, r.rows[0].email));
      } catch { return erroAuth('A user with this email address has already been registered', 422); }
    }

    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(u.pathname);
    if (!m) return Response.json({ message: 'não emulado no modo local: ' + u.pathname }, { status: 501 });
    const args: Record<string, unknown> = req.method === 'GET'
      ? Object.fromEntries(u.searchParams) : await req.json().catch(() => ({}));
    const nomes = Object.keys(args);
    const vals = nomes.map(k => (args[k] !== null && typeof args[k] === 'object' && !Array.isArray(args[k])) ? JSON.stringify(args[k]) : args[k]);
    const sql = `select public.${m[1]}(${nomes.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
    const jwt = bearer === SERVICE_KEY ? null : lerJwt(bearer);
    try {
      const r = await db.transaction(async tx => {
        if (bearer !== SERVICE_KEY) {
          await tx.exec(`set local role ${jwt ? 'authenticated' : 'anon'}`);
          await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [jwt?.sub ?? '']);
        }
        return tx.query<{ r: unknown }>(sql, vals);
      });
      return Response.json(r.rows[0]?.r ?? null);
    } catch (e) {
      const msg = (e as Error).message;
      const negado = /permission denied/.test(msg);
      return Response.json({ code: negado ? '42501' : 'P0001', message: msg, details: null, hint: null }, { status: negado ? 401 : 400 });
    }
  };
}

// Dados de exemplo para a demonstração
export async function semear(db: PGlite) {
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
