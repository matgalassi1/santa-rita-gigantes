// API do sistema de reservas do Lago VIP (Supabase Edge Function "api").
// Públicas:  GET  /disponibilidade?data=AAAA-MM-DD
//            POST /reservas                 cria reserva + cobrança Pix
//            POST /reservas/consulta        {codigo, telefone}
//            POST /reservas/cancelar        {codigo, telefone}
//            POST /webhooks/pagamento       chamado pelo gateway (assinatura obrigatória)
//            POST /simulador/pagar          {codigo, telefone}  só com GATEWAY=simulado (demonstração)
// Funcionários (Authorization: Bearer <JWT do login>):
//            POST /caixa/cancelar           {reserva_id, motivo}
//            POST /admin/reembolsar         {pagamento_id}
//            POST /admin/funcionarios       {email, senha, nome, papel}
//            PATCH /admin/funcionarios      {user_id, ativo?, papel?, nome?}
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { AssinaturaInvalida, type Gateway, GatewaySimulado } from './gateway.ts';
import { emailCancelamento, emailConfirmacao, emailPagamentoDevolvido, enviarEmail } from './email.ts';
import { cors, dataValida, erroDeNegocio, origensPermitidas, sha256, texto } from './util.ts';

const env = (k: string, padrao?: string) => Deno.env.get(k) ?? padrao;
const db: SupabaseClient = createClient(env('SUPABASE_URL')!, env('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const PERMITIDAS = origensPermitidas(env('ALLOWED_ORIGINS'));
const SITE_URL = env('SITE_URL', 'https://matgalassi1.github.io/santa-rita-gigantes/')!;

const gateways: Record<string, Gateway> = {};
if (env('SIMULADO_WEBHOOK_SECRET')) gateways.simulado = new GatewaySimulado(env('SIMULADO_WEBHOOK_SECRET')!);
// Gateway real, quando escolhido: gateways.mercadopago = new GatewayMercadoPago(env('MP_ACCESS_TOKEN'), env('MP_WEBHOOK_SECRET'));
const GATEWAY = env('GATEWAY', 'simulado')!;

class HttpErro extends Error {
  constructor(public status: number, public erro: string, mensagem: string) { super(mensagem); }
}

// Chama uma função SQL; erros de negócio viram HttpErro com a mensagem amigável
async function rpc<T = any>(fn: string, args: Record<string, unknown>, cliente = db): Promise<T> {
  const { data, error } = await cliente.rpc(fn, args);
  if (error) {
    const e = erroDeNegocio(error.message);
    if (e) throw new HttpErro(e.status, e.erro, e.mensagem);
    console.error(fn, error);
    throw new HttpErro(500, 'ERRO_INTERNO', 'Não foi possível concluir agora. Tente de novo em instantes.');
  }
  return data as T;
}

async function limite(req: Request, rota: string, max: number, janelaSeg: number) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'sem-ip';
  const chave = `${rota}:${(await sha256(ip + env('SUPABASE_URL'))).slice(0, 24)}`; // IP não fica guardado em claro
  if (!(await rpc<boolean>('rl_hit', { p_chave: chave, p_limite: max, p_janela_seg: janelaSeg }))) {
    throw new HttpErro(429, 'MUITAS_TENTATIVAS', 'Muitas tentativas. Aguarde um pouco e tente de novo.');
  }
}

async function corpoJson(req: Request): Promise<Record<string, any>> {
  try {
    const j = await req.json();
    if (j && typeof j === 'object') return j;
  } catch { /* cai no erro abaixo */ }
  throw new HttpErro(400, 'JSON_INVALIDO', 'Requisição inválida.');
}

async function funcionario(req: Request) {
  const jwt = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!jwt) throw new HttpErro(401, 'SEM_LOGIN', 'Faça login.');
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new HttpErro(401, 'SEM_LOGIN', 'Sessão expirada. Faça login de novo.');
  const papel = await rpc<string | null>('papel_de', { p_user: data.user.id });
  if (!papel) throw new HttpErro(403, 'SEM_PERMISSAO', 'Acesso restrito aos funcionários.');
  return { id: data.user.id, papel };
}

// Pede o reembolso ao gateway e registra. Pagamento de balcão fica pendente (devolução no caixa).
async function reembolsar(r: { pagamento_id: string; gateway: string; gateway_id: string | null; valor_centavos: number } | null, usuario: string | null) {
  if (!r) return false;
  const gw = gateways[r.gateway];
  if (!gw || !r.gateway_id) return false;
  try {
    await gw.reembolsar(r.gateway_id, r.valor_centavos);
    await rpc('registrar_reembolso', { p_pagamento: r.pagamento_id, p_ok: true, p_usuario: usuario, p_detalhe: null });
    return true;
  } catch (e) {
    console.error('reembolso falhou', e);
    await rpc('registrar_reembolso', { p_pagamento: r.pagamento_id, p_ok: false, p_usuario: usuario, p_detalhe: String(e) });
    return false;
  }
}

async function avisarCliente(reservaId: string, tipo: 'confirmada' | 'cancelada' | 'devolvido', reembolsado = false) {
  try {
    const d = await rpc('dados_email', { p_reserva: reservaId });
    const msg = tipo === 'confirmada' ? emailConfirmacao(d, SITE_URL + '#minha-reserva')
      : tipo === 'cancelada' ? emailCancelamento(d, reembolsado) : emailPagamentoDevolvido(d);
    await enviarEmail(d.email, msg);
  } catch (e) { console.error('e-mail', e); }
}

// ---------------------------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------------------------

async function disponibilidade(req: Request, url: URL) {
  await limite(req, 'disp', 120, 60);
  const data = url.searchParams.get('data');
  if (!dataValida(data)) throw new HttpErro(400, 'DATA_INVALIDA', 'Data inválida.');
  return rpc('disponibilidade', { p_data: data });
}

async function criarReserva(req: Request) {
  await limite(req, 'criar', 6, 600);
  const b = await corpoJson(req);
  if (b.site) throw new HttpErro(400, 'SPAM', 'Requisição inválida.');   // campo-isca escondido no formulário
  if (!dataValida(b.data)) throw new HttpErro(400, 'DATA_INVALIDA', 'Escolha a data.');
  const gw = gateways[GATEWAY];
  if (!gw) throw new HttpErro(503, 'SEM_GATEWAY', 'Pagamento indisponível no momento.');

  const r = await rpc('site_criar_reserva', {
    p_quiosque: Number(b.quiosque), p_data: b.data, p_nome: texto(b.nome, 100), p_telefone: texto(b.telefone, 30),
    p_email: texto(b.email, 120), p_pescadores: Array.isArray(b.pescadores) ? b.pescadores.slice(0, 2).map((p: unknown) => texto(p, 80)) : [],
    p_obs: texto(b.obs, 500), p_consentimento: b.consentimento === true,
  });

  let cob;
  try {
    cob = await gw.criarPix({ ...r, nome: texto(b.nome, 100), email: texto(b.email, 120) });
    await rpc('registrar_cobranca', {
      p_reserva: r.id, p_gateway: gw.nome, p_gateway_id: cob.gateway_id, p_metodo: 'pix',
      p_copia_cola: cob.copia_cola, p_expira: cob.expira_em,
    });
  } catch (e) {
    console.error('cobrança', e);
    await rpc('site_desfazer_reserva', { p_reserva: r.id });
    throw new HttpErro(502, 'GATEWAY', 'Não conseguimos gerar o Pix agora. O quiosque foi liberado; tente de novo.');
  }
  return {
    codigo: r.codigo, quiosque: r.quiosque, data: r.data, valor_centavos: r.valor_centavos,
    expira_em: r.expira_em, prazo_cancelamento: r.prazo_cancelamento,
    pix: { copia_cola: cob.copia_cola, qr_svg: cob.qr_svg, qr_png_base64: cob.qr_png_base64 },
    simulado: gw.nome === 'simulado',
  };
}

async function consultar(req: Request) {
  await limite(req, 'consulta', 30, 60);
  const b = await corpoJson(req);
  return rpc('site_consultar_reserva', { p_codigo: texto(b.codigo, 20), p_telefone: texto(b.telefone, 30) });
}

async function cancelar(req: Request) {
  await limite(req, 'cancelar', 6, 600);
  const b = await corpoJson(req);
  const x = await rpc('site_cancelar_reserva', { p_codigo: texto(b.codigo, 20), p_telefone: texto(b.telefone, 30) });
  const ok = await reembolsar(x.reembolso, null);
  if (x.reembolso) await avisarCliente(x.reserva_id, 'cancelada', ok);
  return { codigo: x.codigo, status: 'cancelada', reembolso: x.reembolso ? (ok ? 'solicitado' : 'pendente') : 'sem_pagamento' };
}

async function webhook(req: Request, url: URL) {
  const gw = gateways[url.searchParams.get('gateway') ?? GATEWAY];
  if (!gw) throw new HttpErro(404, 'GATEWAY', 'Gateway desconhecido.');
  const corpo = await req.text();
  let ev;
  try { ev = await gw.lerWebhook(req, corpo); } catch (e) {
    if (e instanceof AssinaturaInvalida) throw new HttpErro(401, 'ASSINATURA', 'Assinatura inválida.');
    throw e;
  }
  if (!ev) return { ok: true, resultado: 'ignorado' };
  const res = await rpc('processar_pagamento', {
    p_gateway: gw.nome, p_evento_id: ev.evento_id, p_gateway_id: ev.gateway_id, p_status: ev.status,
    p_valor_centavos: ev.valor_centavos, p_payload: ev.payload,
  });
  if (res.resultado === 'confirmada') await avisarCliente(res.reserva_id, 'confirmada');
  if (res.resultado === 'conflito') {
    const ok = await reembolsar({ pagamento_id: res.pagamento_id, gateway: gw.nome, gateway_id: ev.gateway_id, valor_centavos: ev.valor_centavos }, null);
    if (ok) await avisarCliente(res.reserva_id, 'devolvido');
  }
  return { ok: true, resultado: res.resultado };
}

// Demonstração: faz o papel do banco/gateway. Monta o evento, assina e entrega ao webhook,
// exatamente como o gateway real faria. A confirmação continua vindo só do webhook.
async function simularPagamento(req: Request) {
  const gw = gateways.simulado as GatewaySimulado | undefined;
  if (GATEWAY !== 'simulado' || !gw) throw new HttpErro(404, 'NAO_ENCONTRADO', 'Rota inexistente.');
  await limite(req, 'simulador', 10, 60);
  const b = await corpoJson(req);
  const c = await rpc('site_consultar_reserva', { p_codigo: texto(b.codigo, 20), p_telefone: texto(b.telefone, 30) });
  if (c.status !== 'aguardando_pagamento' && c.status !== 'expirada') throw new HttpErro(409, 'STATUS', 'Esta reserva não está aguardando pagamento.');
  const pg = await rpc('simulador_cobranca', { p_codigo: c.codigo });
  if (!pg) throw new HttpErro(404, 'NAO_ENCONTRADA', 'Cobrança não encontrada.');
  const corpo = JSON.stringify({ id: 'evt_' + crypto.randomUUID(), tipo: 'pagamento', gateway_id: pg.gateway_id, status: 'pago', valor_centavos: pg.valor_centavos });
  const { ts, assinatura } = await gw.assinar(corpo);
  const r = new Request('http://interno/webhooks/pagamento', {
    method: 'POST', body: corpo,
    headers: { 'x-simulado-ts': ts, 'x-simulado-assinatura': assinatura, 'content-type': 'application/json' },
  });
  return webhook(r, new URL('http://interno/webhooks/pagamento?gateway=simulado'));
}

async function caixaCancelar(req: Request) {
  const u = await funcionario(req);
  const b = await corpoJson(req);
  const x = await rpc('staff_cancelar', { p_reserva: b.reserva_id, p_usuario: u.id, p_motivo: texto(b.motivo, 300) });
  const ok = await reembolsar(x.reembolso, u.id);
  await avisarCliente(x.reserva_id, 'cancelada', ok);
  return {
    codigo: x.codigo,
    reembolso: !x.reembolso ? 'sem_pagamento' : ok ? 'reembolsado' : x.reembolso.gateway === 'balcao' ? 'devolver_no_caixa' : 'pendente',
  };
}

async function adminReembolsar(req: Request) {
  const u = await funcionario(req);
  const b = await corpoJson(req);
  const p = await rpc('staff_reembolso_pendente', { p_pagamento: b.pagamento_id, p_usuario: u.id });
  if (!p) throw new HttpErro(409, 'STATUS', 'Este pagamento não está com reembolso pendente.');
  if (p.gateway === 'balcao') {   // devolvido em mãos: só registra
    await rpc('registrar_reembolso', { p_pagamento: p.pagamento_id, p_ok: true, p_usuario: u.id, p_detalhe: 'devolvido no caixa' });
    return { reembolso: 'registrado' };
  }
  if (!(await reembolsar(p, u.id))) throw new HttpErro(502, 'GATEWAY', 'O gateway recusou o reembolso. Tente de novo mais tarde.');
  return { reembolso: 'reembolsado' };
}

async function adminFuncionarios(req: Request) {
  const u = await funcionario(req);
  if (u.papel !== 'admin') throw new HttpErro(403, 'SEM_PERMISSAO', 'Somente o administrador.');
  const b = await corpoJson(req);
  const papel = b.papel === undefined ? null : b.papel === 'admin' ? 'admin' : 'caixa';
  let userId = b.user_id;
  if (req.method === 'POST') {
    if (texto(b.senha, 72).length < 8) throw new HttpErro(422, 'SENHA', 'A senha precisa de 8 caracteres ou mais.');
    if (texto(b.nome, 80).trim().length < 2) throw new HttpErro(422, 'NOME', 'Informe o nome.');
    const { data, error } = await db.auth.admin.createUser({ email: texto(b.email, 120), password: b.senha, email_confirm: true });
    if (error || !data.user) throw new HttpErro(422, 'USUARIO', /already|exists/i.test(error?.message ?? '') ? 'Já existe um usuário com este e-mail.' : error?.message ?? 'Erro ao criar usuário.');
    userId = data.user.id;
  }
  await rpc('admin_salvar_funcionario', {
    p_admin: u.id, p_user: userId, p_nome: typeof b.nome === 'string' ? texto(b.nome, 80) : null,
    p_papel: papel ?? (req.method === 'POST' ? 'caixa' : null), p_ativo: typeof b.ativo === 'boolean' ? b.ativo : null,
  });
  return { user_id: userId };
}

type Rota = (req: Request, url: URL) => Promise<unknown>;
const ROTAS: Record<string, Rota> = {
  'GET /disponibilidade': disponibilidade,
  'POST /reservas': criarReserva,
  'POST /reservas/consulta': consultar,
  'POST /reservas/cancelar': cancelar,
  'POST /webhooks/pagamento': webhook,
  'POST /simulador/pagar': simularPagamento,
  'POST /caixa/cancelar': caixaCancelar,
  'POST /admin/reembolsar': adminReembolsar,
  'POST /admin/funcionarios': adminFuncionarios,
  'PATCH /admin/funcionarios': adminFuncionarios,
};

export async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const caminho = url.pathname.replace(/^.*?\/api(?=\/|$)/, '').replace(/\/$/, '') || '/';
  const h = cors(req.headers.get('origin'), PERMITIDAS);
  if (h === null) return new Response('Origem não permitida', { status: 403 });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...h, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

  const rota = ROTAS[`${req.method} ${caminho}`];
  if (!rota) return json(404, { erro: 'NAO_ENCONTRADO', mensagem: 'Rota inexistente.' });
  try {
    return json(200, await rota(req, url));
  } catch (e) {
    if (e instanceof HttpErro) return json(e.status, { erro: e.erro, mensagem: e.message });
    console.error(e);
    return json(500, { erro: 'ERRO_INTERNO', mensagem: 'Não foi possível concluir agora. Tente de novo em instantes.' });
  }
}

if (!Deno.env.get('API_SEM_SERVIDOR')) Deno.serve(handler);   // os testes importam o handler sem subir servidor
