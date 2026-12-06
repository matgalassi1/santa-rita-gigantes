// Emula o pedaço do Supabase que o sistema usa (Auth por senha, RPC do PostgREST),
// em cima de um Postgres em memória (PGlite) com as mesmas migrações.
// Usado pelos testes da API e pelo servidor local de demonstração. NÃO é para produção.
import { PGlite } from 'npm:@electric-sql/pglite@0.3';

export const SERVICE_KEY = 'service-role-local';
export const ANON_KEY = 'anon-local';

const STUB = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, senha text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  create publication supabase_realtime;`;

export async function criarBanco() {
  const db = new PGlite();
  await db.exec(STUB);
  const dir = new URL('../migrations/', import.meta.url);
  for (const f of [...Deno.readDirSync(dir)].map(e => e.name).filter(n => n.endsWith('.sql')).sort()) {
    await db.exec(Deno.readTextFileSync(new URL(f, dir)));
  }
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
