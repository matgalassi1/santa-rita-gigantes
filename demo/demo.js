var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// supabase/functions/api/gateway.ts
import QRCode from "npm:qrcode@1.5.4";
async function hmacHex(segredo, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}
function iguais(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
var AssinaturaInvalida, enc, hex, GatewaySimulado;
var init_gateway = __esm({
  "supabase/functions/api/gateway.ts"() {
    AssinaturaInvalida = class extends Error {
    };
    enc = new TextEncoder();
    hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
    GatewaySimulado = class {
      constructor(segredo) {
        this.segredo = segredo;
        if (!segredo || segredo.length < 16) throw new Error("SIMULADO_WEBHOOK_SECRET precisa de 16+ caracteres");
      }
      nome = "simulado";
      async criarPix(r) {
        const gateway_id = "sim_" + crypto.randomUUID().replaceAll("-", "").slice(0, 20);
        const valor = (r.valor_centavos / 100).toFixed(2);
        const copia_cola = `PIX-SIMULADO|SANTA RITA GIGANTES|${r.codigo}|R$ ${valor.replace(".", ",")}|${gateway_id}`;
        const qr_svg = await QRCode.toString(copia_cola, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
        return { gateway_id, copia_cola, qr_svg, expira_em: r.expira_em };
      }
      async reembolsar(_gateway_id, _valor) {
      }
      async assinar(corpo, ts = Math.floor(Date.now() / 1e3)) {
        return { ts: String(ts), assinatura: await hmacHex(this.segredo, `${ts}.${corpo}`) };
      }
      async lerWebhook(req, corpo) {
        const ts = req.headers.get("x-simulado-ts") ?? "";
        const assinatura = req.headers.get("x-simulado-assinatura") ?? "";
        if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1e3 - Number(ts)) > 300) throw new AssinaturaInvalida("timestamp");
        if (!iguais(await hmacHex(this.segredo, `${ts}.${corpo}`), assinatura)) throw new AssinaturaInvalida("assinatura");
        const ev = JSON.parse(corpo);
        if (ev.tipo !== "pagamento") return null;
        return { evento_id: ev.id, gateway_id: ev.gateway_id, status: ev.status, valor_centavos: ev.valor_centavos, payload: ev };
      }
    };
  }
});

// supabase/functions/api/util.ts
function origensPermitidas(env3) {
  return (env3 ?? "https://matgalassi1.github.io,http://localhost:8000,http://127.0.0.1:8000").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
}
function cors(origem, permitidas) {
  if (!origem) return {};
  if (!permitidas.includes(origem)) return null;
  return {
    "Access-Control-Allow-Origin": origem,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function erroDeNegocio(msg) {
  const m = /^([A-Z_]+)\|(.+)$/s.exec(msg ?? "");
  if (!m) return null;
  return { status: HTTP[m[1]] ?? 422, erro: m[1], mensagem: m[2] };
}
function dataPorExtenso(iso) {
  const d = /* @__PURE__ */ new Date(iso + "T12:00:00Z");
  return d.toLocaleDateString("pt-BR", { timeZone: "UTC", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
}
function dataHora(ts) {
  return new Date(ts).toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
async function sha256(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
var TZ, HTTP, dataValida, brl, texto;
var init_util = __esm({
  "supabase/functions/api/util.ts"() {
    TZ = "America/Sao_Paulo";
    HTTP = {
      QUIOSQUE_OCUPADO: 409,
      LIMITE_CLIENTE: 409,
      NAO_ENCONTRADA: 404,
      SEM_PERMISSAO: 403
    };
    dataValida = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + "T12:00:00Z"));
    brl = (centavos) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    texto = (v, max) => typeof v === "string" ? v.slice(0, max) : "";
  }
});

// supabase/functions/api/email.ts
function moldura(titulo, corpo) {
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#eef4fe;font-family:Arial,sans-serif;color:#0b1d3a">
  <div style="max-width:560px;margin:0 auto;padding:24px">
    <div style="background:#1b6ce5;color:#fff;border-radius:14px 14px 0 0;padding:20px 24px">
      <div style="font-size:14px;opacity:.9">Pesqueiro Santa Rita Gigantes</div>
      <div style="font-size:24px;font-weight:bold;margin-top:4px">${esc(titulo)}</div>
    </div>
    <div style="background:#fff;border-radius:0 0 14px 14px;padding:24px;line-height:1.55">${corpo}
      <p style="color:#4a5a74;font-size:13px;margin-top:24px">${CONTATO}</p>
    </div>
  </div></body></html>`;
}
function emailConfirmacao(d, urlConsulta) {
  const prazoPassou = new Date(d.prazo_cancelamento) < /* @__PURE__ */ new Date();
  return {
    assunto: `Reserva confirmada: Quiosque ${d.quiosque} em ${(/* @__PURE__ */ new Date(d.data + "T12:00:00Z")).toLocaleDateString("pt-BR", { timeZone: "UTC" })}`,
    html: moldura("Reserva confirmada!", `
      <p>Ol\xE1, ${esc(d.nome.split(" ")[0])}! Seu quiosque no Lago VIP est\xE1 garantido o dia todo, das 7h \xE0s 18h.</p>
      <table style="border-collapse:collapse;margin:12px 0">
        ${linha("C\xF3digo", `<span style="font-size:20px;color:#f2591f">${esc(d.codigo)}</span>`)}
        ${linha("Quiosque", String(d.quiosque))}
        ${linha("Data", esc(dataPorExtenso(d.data)))}
        ${linha("Valor pago", brl(d.valor_centavos) + " (quiosque + pesca de 2 pescadores)")}
        ${linha("Cancelamento", prazoPassou ? "sem cancelamento (reserva feita dentro do prazo de 3 dias)" : "com reembolso integral at\xE9 " + esc(dataHora(d.prazo_cancelamento)))}
      </table>
      <p>Apresente o c\xF3digo no caixa ao chegar. Para consultar ou cancelar: <a href="${esc(urlConsulta)}">${esc(urlConsulta)}</a> (c\xF3digo + WhatsApp).</p>
      <p style="font-size:13px;color:#4a5a74">Depois do prazo de cancelamento n\xE3o h\xE1 cancelamento nem reembolso. O quiosque fica reservado para voc\xEA o dia todo, mesmo se chegar mais tarde.</p>`)
  };
}
function emailCancelamento(d, reembolsado) {
  return {
    assunto: `Reserva ${d.codigo} cancelada`,
    html: moldura("Reserva cancelada", `
      <p>Ol\xE1, ${esc(d.nome.split(" ")[0])}. A reserva <b>${esc(d.codigo)}</b> (Quiosque ${d.quiosque}, ${esc(dataPorExtenso(d.data))}) foi cancelada.</p>
      <p>${reembolsado ? `O reembolso de <b>${brl(d.valor_centavos)}</b> foi solicitado e volta pela mesma forma de pagamento.` : "Se houver valor a devolver, a equipe vai falar com voc\xEA."}</p>`)
  };
}
function emailPagamentoDevolvido(d) {
  return {
    assunto: `Pagamento devolvido: reserva ${d.codigo}`,
    html: moldura("Seu pagamento foi devolvido", `
      <p>Ol\xE1, ${esc(d.nome.split(" ")[0])}. O pagamento chegou depois do prazo de 15 minutos e o Quiosque ${d.quiosque} j\xE1 tinha sido reservado por outra pessoa.</p>
      <p>Devolvemos <b>${brl(d.valor_centavos)}</b> integralmente. Escolha outro quiosque no site ou fale com a gente.</p>`)
  };
}
async function enviarEmail(para, msg) {
  const chave = Deno.env.get("RESEND_API_KEY");
  if (!para) return;
  if (!chave) {
    console.log(`[email desligado] ${para}: ${msg.assunto}`);
    return;
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: Deno.env.get("EMAIL_FROM") ?? "Santa Rita Gigantes <onboarding@resend.dev>",
      to: [para],
      subject: msg.assunto,
      html: msg.html,
      reply_to: Deno.env.get("EMAIL_REPLY_TO") ?? void 0
    })
  });
  if (!r.ok) console.error("Falha ao enviar e-mail", r.status, await r.text());
}
var esc, CONTATO, linha;
var init_email = __esm({
  "supabase/functions/api/email.ts"() {
    init_util();
    esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    CONTATO = "WhatsApp (11) 99348-0155 \xB7 Rod. Benevenuto Moretto, km 6,5, Bragan\xE7a Paulista/SP";
    linha = (k, v) => `<tr><td style="padding:6px 12px 6px 0;color:#4a5a74">${k}</td><td style="padding:6px 0;font-weight:bold">${v}</td></tr>`;
  }
});

// supabase/functions/api/index.ts
var api_exports = {};
__export(api_exports, {
  handler: () => handler
});
import { createClient } from "jsr:@supabase/supabase-js@2";
async function rpc(fn, args, cliente = db) {
  const { data, error } = await cliente.rpc(fn, args);
  if (error) {
    const e = erroDeNegocio(error.message);
    if (e) throw new HttpErro(e.status, e.erro, e.mensagem);
    console.error(fn, error);
    throw new HttpErro(500, "ERRO_INTERNO", "N\xE3o foi poss\xEDvel concluir agora. Tente de novo em instantes.");
  }
  return data;
}
async function limite(req, rota, max, janelaSeg) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "sem-ip";
  const chave = `${rota}:${(await sha256(ip + env("SUPABASE_URL"))).slice(0, 24)}`;
  if (!await rpc("rl_hit", { p_chave: chave, p_limite: max, p_janela_seg: janelaSeg })) {
    throw new HttpErro(429, "MUITAS_TENTATIVAS", "Muitas tentativas. Aguarde um pouco e tente de novo.");
  }
}
async function corpoJson(req) {
  try {
    const j = await req.json();
    if (j && typeof j === "object") return j;
  } catch {
  }
  throw new HttpErro(400, "JSON_INVALIDO", "Requisi\xE7\xE3o inv\xE1lida.");
}
async function funcionario(req) {
  const jwt = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!jwt) throw new HttpErro(401, "SEM_LOGIN", "Fa\xE7a login.");
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw new HttpErro(401, "SEM_LOGIN", "Sess\xE3o expirada. Fa\xE7a login de novo.");
  const papel = await rpc("papel_de", { p_user: data.user.id });
  if (!papel) throw new HttpErro(403, "SEM_PERMISSAO", "Acesso restrito aos funcion\xE1rios.");
  return { id: data.user.id, papel };
}
async function reembolsar(r, usuario) {
  if (!r) return false;
  const gw = gateways[r.gateway];
  if (!gw || !r.gateway_id) return false;
  try {
    await gw.reembolsar(r.gateway_id, r.valor_centavos);
    await rpc("registrar_reembolso", { p_pagamento: r.pagamento_id, p_ok: true, p_usuario: usuario, p_detalhe: null });
    return true;
  } catch (e) {
    console.error("reembolso falhou", e);
    await rpc("registrar_reembolso", { p_pagamento: r.pagamento_id, p_ok: false, p_usuario: usuario, p_detalhe: String(e) });
    return false;
  }
}
async function avisarCliente(reservaId, tipo, reembolsado = false) {
  try {
    const d = await rpc("dados_email", { p_reserva: reservaId });
    const msg = tipo === "confirmada" ? emailConfirmacao(d, SITE_URL + "#minha-reserva") : tipo === "cancelada" ? emailCancelamento(d, reembolsado) : emailPagamentoDevolvido(d);
    await enviarEmail(d.email, msg);
  } catch (e) {
    console.error("e-mail", e);
  }
}
async function disponibilidade(req, url) {
  await limite(req, "disp", 120, 60);
  const data = url.searchParams.get("data");
  if (!dataValida(data)) throw new HttpErro(400, "DATA_INVALIDA", "Data inv\xE1lida.");
  return rpc("disponibilidade", { p_data: data });
}
async function criarReserva(req) {
  await limite(req, "criar", 6, 600);
  const b = await corpoJson(req);
  if (b.site) throw new HttpErro(400, "SPAM", "Requisi\xE7\xE3o inv\xE1lida.");
  if (!dataValida(b.data)) throw new HttpErro(400, "DATA_INVALIDA", "Escolha a data.");
  const gw = gateways[GATEWAY];
  if (!gw) throw new HttpErro(503, "SEM_GATEWAY", "Pagamento indispon\xEDvel no momento.");
  const r = await rpc("site_criar_reserva", {
    p_quiosque: Number(b.quiosque),
    p_data: b.data,
    p_nome: texto(b.nome, 100),
    p_telefone: texto(b.telefone, 30),
    p_email: texto(b.email, 120),
    p_pescadores: Array.isArray(b.pescadores) ? b.pescadores.slice(0, 2).map((p) => texto(p, 80)) : [],
    p_obs: texto(b.obs, 500),
    p_consentimento: b.consentimento === true
  });
  let cob;
  try {
    cob = await gw.criarPix({ ...r, nome: texto(b.nome, 100), email: texto(b.email, 120) });
    await rpc("registrar_cobranca", {
      p_reserva: r.id,
      p_gateway: gw.nome,
      p_gateway_id: cob.gateway_id,
      p_metodo: "pix",
      p_copia_cola: cob.copia_cola,
      p_expira: cob.expira_em
    });
  } catch (e) {
    console.error("cobran\xE7a", e);
    await rpc("site_desfazer_reserva", { p_reserva: r.id });
    throw new HttpErro(502, "GATEWAY", "N\xE3o conseguimos gerar o Pix agora. O quiosque foi liberado; tente de novo.");
  }
  return {
    codigo: r.codigo,
    quiosque: r.quiosque,
    data: r.data,
    valor_centavos: r.valor_centavos,
    expira_em: r.expira_em,
    prazo_cancelamento: r.prazo_cancelamento,
    pix: { copia_cola: cob.copia_cola, qr_svg: cob.qr_svg, qr_png_base64: cob.qr_png_base64 },
    simulado: gw.nome === "simulado"
  };
}
async function consultar(req) {
  await limite(req, "consulta", 30, 60);
  const b = await corpoJson(req);
  return rpc("site_consultar_reserva", { p_codigo: texto(b.codigo, 20), p_telefone: texto(b.telefone, 30) });
}
async function cancelar(req) {
  await limite(req, "cancelar", 6, 600);
  const b = await corpoJson(req);
  const x = await rpc("site_cancelar_reserva", { p_codigo: texto(b.codigo, 20), p_telefone: texto(b.telefone, 30) });
  const ok = await reembolsar(x.reembolso, null);
  if (x.reembolso) await avisarCliente(x.reserva_id, "cancelada", ok);
  return { codigo: x.codigo, status: "cancelada", reembolso: x.reembolso ? ok ? "solicitado" : "pendente" : "sem_pagamento" };
}
async function webhook(req, url) {
  const gw = gateways[url.searchParams.get("gateway") ?? GATEWAY];
  if (!gw) throw new HttpErro(404, "GATEWAY", "Gateway desconhecido.");
  const corpo = await req.text();
  let ev;
  try {
    ev = await gw.lerWebhook(req, corpo);
  } catch (e) {
    if (e instanceof AssinaturaInvalida) throw new HttpErro(401, "ASSINATURA", "Assinatura inv\xE1lida.");
    throw e;
  }
  if (!ev) return { ok: true, resultado: "ignorado" };
  const res = await rpc("processar_pagamento", {
    p_gateway: gw.nome,
    p_evento_id: ev.evento_id,
    p_gateway_id: ev.gateway_id,
    p_status: ev.status,
    p_valor_centavos: ev.valor_centavos,
    p_payload: ev.payload
  });
  if (res.resultado === "confirmada") await avisarCliente(res.reserva_id, "confirmada");
  if (res.resultado === "conflito") {
    const ok = await reembolsar({ pagamento_id: res.pagamento_id, gateway: gw.nome, gateway_id: ev.gateway_id, valor_centavos: ev.valor_centavos }, null);
    if (ok) await avisarCliente(res.reserva_id, "devolvido");
  }
  return { ok: true, resultado: res.resultado };
}
async function simularPagamento(req) {
  const gw = gateways.simulado;
  if (GATEWAY !== "simulado" || !gw) throw new HttpErro(404, "NAO_ENCONTRADO", "Rota inexistente.");
  await limite(req, "simulador", 10, 60);
  const b = await corpoJson(req);
  const c = await rpc("site_consultar_reserva", { p_codigo: texto(b.codigo, 20), p_telefone: texto(b.telefone, 30) });
  if (c.status !== "aguardando_pagamento" && c.status !== "expirada") throw new HttpErro(409, "STATUS", "Esta reserva n\xE3o est\xE1 aguardando pagamento.");
  const pg = await rpc("simulador_cobranca", { p_codigo: c.codigo });
  if (!pg) throw new HttpErro(404, "NAO_ENCONTRADA", "Cobran\xE7a n\xE3o encontrada.");
  const corpo = JSON.stringify({ id: "evt_" + crypto.randomUUID(), tipo: "pagamento", gateway_id: pg.gateway_id, status: "pago", valor_centavos: pg.valor_centavos });
  const { ts, assinatura } = await gw.assinar(corpo);
  const r = new Request("http://interno/webhooks/pagamento", {
    method: "POST",
    body: corpo,
    headers: { "x-simulado-ts": ts, "x-simulado-assinatura": assinatura, "content-type": "application/json" }
  });
  return webhook(r, new URL("http://interno/webhooks/pagamento?gateway=simulado"));
}
async function caixaCancelar(req) {
  const u = await funcionario(req);
  const b = await corpoJson(req);
  const x = await rpc("staff_cancelar", { p_reserva: b.reserva_id, p_usuario: u.id, p_motivo: texto(b.motivo, 300) });
  const ok = await reembolsar(x.reembolso, u.id);
  await avisarCliente(x.reserva_id, "cancelada", ok);
  return {
    codigo: x.codigo,
    reembolso: !x.reembolso ? "sem_pagamento" : ok ? "reembolsado" : x.reembolso.gateway === "balcao" ? "devolver_no_caixa" : "pendente"
  };
}
async function adminReembolsar(req) {
  const u = await funcionario(req);
  const b = await corpoJson(req);
  const p = await rpc("staff_reembolso_pendente", { p_pagamento: b.pagamento_id, p_usuario: u.id });
  if (!p) throw new HttpErro(409, "STATUS", "Este pagamento n\xE3o est\xE1 com reembolso pendente.");
  if (p.gateway === "balcao") {
    await rpc("registrar_reembolso", { p_pagamento: p.pagamento_id, p_ok: true, p_usuario: u.id, p_detalhe: "devolvido no caixa" });
    return { reembolso: "registrado" };
  }
  if (!await reembolsar(p, u.id)) throw new HttpErro(502, "GATEWAY", "O gateway recusou o reembolso. Tente de novo mais tarde.");
  return { reembolso: "reembolsado" };
}
async function adminFuncionarios(req) {
  const u = await funcionario(req);
  if (u.papel !== "admin") throw new HttpErro(403, "SEM_PERMISSAO", "Somente o administrador.");
  const b = await corpoJson(req);
  const papel = b.papel === void 0 ? null : b.papel === "admin" ? "admin" : "caixa";
  let userId = b.user_id;
  if (req.method === "POST") {
    if (texto(b.senha, 72).length < 8) throw new HttpErro(422, "SENHA", "A senha precisa de 8 caracteres ou mais.");
    if (texto(b.nome, 80).trim().length < 2) throw new HttpErro(422, "NOME", "Informe o nome.");
    const { data, error } = await db.auth.admin.createUser({ email: texto(b.email, 120), password: b.senha, email_confirm: true });
    if (error || !data.user) throw new HttpErro(422, "USUARIO", /already|exists/i.test(error?.message ?? "") ? "J\xE1 existe um usu\xE1rio com este e-mail." : error?.message ?? "Erro ao criar usu\xE1rio.");
    userId = data.user.id;
  }
  await rpc("admin_salvar_funcionario", {
    p_admin: u.id,
    p_user: userId,
    p_nome: typeof b.nome === "string" ? texto(b.nome, 80) : null,
    p_papel: papel ?? (req.method === "POST" ? "caixa" : null),
    p_ativo: typeof b.ativo === "boolean" ? b.ativo : null
  });
  return { user_id: userId };
}
async function handler(req) {
  const url = new URL(req.url);
  const caminho = url.pathname.replace(/^.*?\/api(?=\/|$)/, "").replace(/\/$/, "") || "/";
  const h = cors(req.headers.get("origin"), PERMITIDAS);
  if (h === null) return new Response("Origem n\xE3o permitida", { status: 403 });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...h, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
  const rota = ROTAS[`${req.method} ${caminho}`];
  if (!rota) return json(404, { erro: "NAO_ENCONTRADO", mensagem: "Rota inexistente." });
  try {
    return json(200, await rota(req, url));
  } catch (e) {
    if (e instanceof HttpErro) return json(e.status, { erro: e.erro, mensagem: e.message });
    console.error(e);
    return json(500, { erro: "ERRO_INTERNO", mensagem: "N\xE3o foi poss\xEDvel concluir agora. Tente de novo em instantes." });
  }
}
var env, db, PERMITIDAS, SITE_URL, gateways, GATEWAY, HttpErro, ROTAS;
var init_api = __esm({
  "supabase/functions/api/index.ts"() {
    init_gateway();
    init_email();
    init_util();
    env = (k, padrao) => Deno.env.get(k) ?? padrao;
    db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    PERMITIDAS = origensPermitidas(env("ALLOWED_ORIGINS"));
    SITE_URL = env("SITE_URL", "https://matgalassi1.github.io/santa-rita-gigantes/");
    gateways = {};
    if (env("SIMULADO_WEBHOOK_SECRET")) gateways.simulado = new GatewaySimulado(env("SIMULADO_WEBHOOK_SECRET"));
    GATEWAY = env("GATEWAY", "simulado");
    HttpErro = class extends Error {
      constructor(status, erro, mensagem) {
        super(mensagem);
        this.status = status;
        this.erro = erro;
      }
    };
    ROTAS = {
      "GET /disponibilidade": disponibilidade,
      "POST /reservas": criarReserva,
      "POST /reservas/consulta": consultar,
      "POST /reservas/cancelar": cancelar,
      "POST /webhooks/pagamento": webhook,
      "POST /simulador/pagar": simularPagamento,
      "POST /caixa/cancelar": caixaCancelar,
      "POST /admin/reembolsar": adminReembolsar,
      "POST /admin/funcionarios": adminFuncionarios,
      "PATCH /admin/funcionarios": adminFuncionarios
    };
    if (!Deno.env.get("API_SEM_SERVIDOR")) Deno.serve(handler);
  }
});

// supabase/migrations/20261206000000_reservas.sql
var reservas_default = `-- Sistema de reservas dos quiosques do Lago VIP - Pesqueiro Santa Rita Gigantes
-- Fuso de neg\xF3cio: America/Sao_Paulo. Valores em centavos.
-- Toda regra de neg\xF3cio fica aqui (fun\xE7\xF5es SQL), a Edge Function "api" s\xF3 faz HTTP, gateway e e-mail.

------------------------------------------------------------------------------------------------
-- Tabelas
------------------------------------------------------------------------------------------------

create table configuracoes (
  id                       int primary key default 1 check (id = 1),
  valor_centavos           int  not null default 10000 check (valor_centavos > 0),
  antecedencia_max_dias    int  not null default 60   check (antecedencia_max_dias between 0 and 365),
  limite_por_cliente_dia   int  not null default 2    check (limite_por_cliente_dia between 1 and 30),
  minutos_espera_pagamento int  not null default 15   check (minutos_espera_pagamento between 5 and 120),
  prazo_cancelamento_dias  int  not null default 3    check (prazo_cancelamento_dias between 0 and 30),
  venda_hoje_ate           time not null default '18:00',
  atualizado_em            timestamptz not null default now()
);
insert into configuracoes default values;

create table quiosques (
  numero int primary key check (numero between 1 and 99),
  x      int not null,          -- posi\xE7\xE3o no mapa (viewBox 1000 x 620, igual ao site)
  y      int not null,
  ativo  boolean not null default true,
  obs    text
);
-- Mesmo layout do site: 15 em cima (esquerda -> direita) e 15 embaixo (direita -> esquerda)
insert into quiosques (numero, x, y)
select i, round(70 + 860.0 / 15 * ((i - 1) + 0.5)), 95 from generate_series(1, 15) i
union all
select i, round(930 - 860.0 / 15 * ((i - 16) + 0.5)), 505 from generate_series(16, 30) i;

create table clientes (
  id              uuid primary key default gen_random_uuid(),
  nome            text not null,
  telefone        text not null unique,      -- s\xF3 d\xEDgitos, DDD + n\xFAmero (10 ou 11)
  email           text,
  consentimento_em timestamptz,              -- aceite LGPD + pol\xEDtica de cancelamento (site)
  anonimizado_em  timestamptz,
  criado_em       timestamptz not null default now()
);

create table funcionarios (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  nome     text not null,
  papel    text not null default 'caixa' check (papel in ('caixa', 'admin')),
  ativo    boolean not null default true,
  criado_em timestamptz not null default now()
);

create table reservas (
  id                 uuid primary key default gen_random_uuid(),
  codigo             text not null unique,
  quiosque           int  not null references quiosques (numero),
  data               date not null,
  cliente_id         uuid not null references clientes (id),
  pescadores         text[] not null default '{}' check (cardinality(pescadores) <= 2),
  obs                text check (char_length(obs) <= 500),
  status             text not null check (status in ('aguardando_pagamento', 'confirmada', 'checkin', 'cancelada', 'expirada')),
  origem             text not null check (origem in ('site', 'caixa')),
  valor_centavos     int  not null,
  expira_em          timestamptz,             -- s\xF3 para aguardando_pagamento
  prazo_cancelamento timestamptz not null,    -- \xFAltimo instante em que o cliente pode cancelar
  criado_em          timestamptz not null default now(),
  criado_por         uuid references funcionarios (user_id),
  confirmada_em      timestamptz,
  checkin_em         timestamptz,
  checkin_por        uuid references funcionarios (user_id),
  cancelada_em       timestamptz,
  cancelada_por      uuid references funcionarios (user_id),
  motivo_cancelamento text
);
-- A regra principal: nunca duas reservas ativas para o mesmo quiosque no mesmo dia.
-- O \xEDndice \xFAnico resolve a concorr\xEAncia: a segunda transa\xE7\xE3o recebe unique_violation.
create unique index reservas_um_ativo_por_quiosque_dia
  on reservas (quiosque, data)
  where status in ('aguardando_pagamento', 'confirmada', 'checkin');
create index reservas_data on reservas (data);
create index reservas_cliente on reservas (cliente_id);

create table pagamentos (
  id             uuid primary key default gen_random_uuid(),
  reserva_id     uuid not null references reservas (id),
  gateway        text not null,              -- simulado | mercadopago | ... | balcao
  gateway_id     text,                       -- ID da transa\xE7\xE3o no gateway
  metodo         text not null check (metodo in ('pix', 'cartao', 'dinheiro')),
  valor_centavos int  not null,
  status         text not null check (status in ('pendente', 'pago', 'expirado', 'falhou', 'reembolso_pendente', 'reembolsado')),
  pix_copia_cola text,
  pix_expira_em  timestamptz,
  pago_em        timestamptz,
  reembolsado_em timestamptz,
  criado_em      timestamptz not null default now(),
  unique (gateway, gateway_id)
);
create index pagamentos_reserva on pagamentos (reserva_id);

-- Idempot\xEAncia do webhook: o mesmo evento nunca \xE9 processado duas vezes
create table webhook_eventos (
  gateway     text not null,
  evento_id   text not null,
  payload     jsonb,
  recebido_em timestamptz not null default now(),
  primary key (gateway, evento_id)
);

create table bloqueios (
  id          uuid primary key default gen_random_uuid(),
  quiosque    int references quiosques (numero),   -- null = todos os quiosques
  data_inicio date not null,
  data_fim    date not null,
  motivo      text not null,
  criado_por  uuid references funcionarios (user_id),
  criado_em   timestamptz not null default now(),
  check (data_fim >= data_inicio)
);

create table logs (
  id         bigserial primary key,
  quando     timestamptz not null default now(),
  usuario    uuid references funcionarios (user_id),  -- null = cliente pelo site ou sistema
  origem     text not null,                           -- site | caixa | admin | gateway | sistema
  acao       text not null,
  reserva_id uuid references reservas (id),
  detalhes   jsonb
);
create index logs_reserva on logs (reserva_id);

create table rate_limit (
  chave    text not null,
  janela   timestamptz not null,
  contador int not null default 1,
  primary key (chave, janela)
);

------------------------------------------------------------------------------------------------
-- Fun\xE7\xF5es auxiliares
------------------------------------------------------------------------------------------------

create function hoje_sp() returns date language sql stable
as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

-- Reserva para s\xE1bado 20 com prazo de 3 dias -> pode cancelar at\xE9 quarta 17, 23:59:59 (hor\xE1rio de Bras\xEDlia).
create function calc_prazo_cancelamento(p_data date) returns timestamptz language sql stable
as $$
  select ((p_data - c.prazo_cancelamento_dias) + time '23:59:59') at time zone 'America/Sao_Paulo'
  from configuracoes c where c.id = 1
$$;

-- Erros de neg\xF3cio: "CODIGO|mensagem para o usu\xE1rio". A API transforma em HTTP 4xx.
create function erro(p_codigo text, p_msg text) returns void language plpgsql
as $$ begin raise exception '%|%', p_codigo, p_msg using errcode = 'P0001'; end $$;

create function normalizar_telefone(p text) returns text language plpgsql immutable
as $$
declare d text := regexp_replace(coalesce(p, ''), '\\D', '', 'g');
begin
  if length(d) in (12, 13) and left(d, 2) = '55' then d := substr(d, 3); end if;
  if length(d) not in (10, 11) then
    perform erro('TELEFONE_INVALIDO', 'Informe o WhatsApp com DDD, ex.: (11) 99999-9999.');
  end if;
  return d;
end $$;

create function gerar_codigo() returns text language sql volatile
as $$
  -- sem 0/O/1/I/L para n\xE3o confundir quem l\xEA no balc\xE3o
  select 'SR-' || string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, 6)
$$;

create function eh_funcionario() returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from funcionarios where user_id = auth.uid() and ativo) $$;

create function eh_admin() returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from funcionarios where user_id = auth.uid() and ativo and papel = 'admin') $$;

create function papel_de(p_user uuid) returns text language sql stable security definer set search_path = public
as $$ select papel from funcionarios where user_id = p_user and ativo $$;

create function registrar_log(p_origem text, p_acao text, p_reserva uuid, p_usuario uuid, p_detalhes jsonb default null)
returns void language sql security definer set search_path = public
as $$ insert into logs (origem, acao, reserva_id, usuario, detalhes) values (p_origem, p_acao, p_reserva, p_usuario, p_detalhes) $$;

-- Libera quiosques cujo prazo de pagamento passou. Chamado na cria\xE7\xE3o de reservas, na
-- consulta de disponibilidade e pelo pg_cron a cada minuto.
create function expirar_reservas() returns int language plpgsql security definer set search_path = public
as $$
declare n int;
begin
  with exp as (
    update reservas set status = 'expirada'
    where status = 'aguardando_pagamento' and expira_em < now()
    returning id
  ), pg as (
    update pagamentos p set status = 'expirado'
    from exp where p.reserva_id = exp.id and p.status = 'pendente'
  ), lg as (
    insert into logs (origem, acao, reserva_id) select 'sistema', 'expirada', id from exp
  )
  select count(*) into n from exp;
  return n;
end $$;

create function rl_hit(p_chave text, p_limite int, p_janela_seg int) returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  j timestamptz := to_timestamp(floor(extract(epoch from now()) / p_janela_seg) * p_janela_seg);
  c int;
begin
  insert into rate_limit (chave, janela) values (p_chave, j)
  on conflict (chave, janela) do update set contador = rate_limit.contador + 1
  returning contador into c;
  return c <= p_limite;
end $$;

-- Situa\xE7\xE3o de um quiosque numa data, do ponto de vista do p\xFAblico
create function quiosque_bloqueado(p_quiosque int, p_data date) returns boolean language sql stable
as $$
  select exists (select 1 from bloqueios b
                 where (b.quiosque is null or b.quiosque = p_quiosque)
                   and p_data between b.data_inicio and b.data_fim)
$$;

------------------------------------------------------------------------------------------------
-- N\xFAcleo: criar reserva (site e balc\xE3o)
------------------------------------------------------------------------------------------------

create function _nova_reserva(
  p_quiosque int, p_data date, p_nome text, p_telefone text, p_email text,
  p_pescadores text[], p_obs text, p_origem text, p_usuario uuid, p_consentimento boolean
) returns reservas language plpgsql security definer set search_path = public
as $$
declare
  c        configuracoes;
  tel      text;
  v_nome   text := btrim(coalesce(p_nome, ''));
  v_email  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  pesc     text[];
  hoje     date := hoje_sp();
  cli      uuid;
  ativas   int;
  r        reservas;
  restr    text;
  tentativa int := 0;
begin
  select * into c from configuracoes where id = 1;
  tel := normalizar_telefone(p_telefone);

  if char_length(v_nome) < 2 or char_length(v_nome) > 100 then
    perform erro('NOME_INVALIDO', 'Informe seu nome.');
  end if;
  if p_origem = 'site' and (v_email is null or v_email !~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$') then
    perform erro('EMAIL_INVALIDO', 'Informe um e-mail v\xE1lido para receber a confirma\xE7\xE3o.');
  end if;
  if v_email is not null and v_email !~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' then
    perform erro('EMAIL_INVALIDO', 'E-mail inv\xE1lido.');
  end if;
  if p_origem = 'site' and not coalesce(p_consentimento, false) then
    perform erro('CONSENTIMENTO', '\xC9 preciso aceitar a pol\xEDtica de cancelamento e o uso dos dados.');
  end if;
  if char_length(coalesce(p_obs, '')) > 500 then
    perform erro('OBS_LONGA', 'Observa\xE7\xF5es com no m\xE1ximo 500 caracteres.');
  end if;
  select coalesce(array_agg(left(btrim(x), 80)) filter (where btrim(x) <> ''), '{}') into pesc
  from unnest(coalesce(p_pescadores, '{}')) x;
  if cardinality(pesc) > 2 then
    perform erro('PESCADORES', 'Cada quiosque \xE9 para 2 pescadores.');
  end if;

  -- Datas
  if p_data is null or p_data < hoje then
    perform erro('DATA_INVALIDA', 'Escolha uma data de hoje em diante.');
  end if;
  if p_data > hoje + c.antecedencia_max_dias then
    perform erro('DATA_INVALIDA', format('Reservas com at\xE9 %s dias de anteced\xEAncia.', c.antecedencia_max_dias));
  end if;
  if p_origem = 'site' and p_data = hoje and (now() at time zone 'America/Sao_Paulo')::time > c.venda_hoje_ate then
    perform erro('DATA_INVALIDA', 'As reservas para hoje pelo site j\xE1 encerraram. Fale com a gente no WhatsApp.');
  end if;

  -- Quiosque
  if not exists (select 1 from quiosques where numero = p_quiosque and ativo) then
    perform erro('QUIOSQUE_INDISPONIVEL', 'Este quiosque n\xE3o est\xE1 dispon\xEDvel.');
  end if;
  if quiosque_bloqueado(p_quiosque, p_data) then
    perform erro('QUIOSQUE_INDISPONIVEL', 'Este quiosque n\xE3o est\xE1 dispon\xEDvel nesta data.');
  end if;

  perform expirar_reservas();

  -- Limite por cliente: trava por telefone+data para que duas abas n\xE3o passem juntas
  perform pg_advisory_xact_lock(hashtext(tel || '|' || p_data::text));
  select count(*) into ativas
  from reservas r2 join clientes cl on cl.id = r2.cliente_id
  where cl.telefone = tel and r2.data = p_data
    and r2.status in ('aguardando_pagamento', 'confirmada', 'checkin');
  if ativas >= c.limite_por_cliente_dia then
    perform erro('LIMITE_CLIENTE', format('Limite de %s quiosques por cliente no mesmo dia.', c.limite_por_cliente_dia));
  end if;

  insert into clientes (nome, telefone, email, consentimento_em)
  values (v_nome, tel, v_email, case when p_consentimento then now() end)
  on conflict (telefone) do update
    set nome = excluded.nome,
        email = coalesce(excluded.email, clientes.email),
        consentimento_em = coalesce(excluded.consentimento_em, clientes.consentimento_em),
        anonimizado_em = null
  returning id into cli;

  loop
    begin
      insert into reservas (codigo, quiosque, data, cliente_id, pescadores, obs, status, origem,
                            valor_centavos, expira_em, prazo_cancelamento, criado_por, confirmada_em)
      values (gerar_codigo(), p_quiosque, p_data, cli, pesc, nullif(btrim(coalesce(p_obs, '')), ''),
              case when p_origem = 'site' then 'aguardando_pagamento' else 'confirmada' end,
              p_origem, c.valor_centavos,
              case when p_origem = 'site' then now() + make_interval(mins => c.minutos_espera_pagamento) end,
              calc_prazo_cancelamento(p_data), p_usuario,
              case when p_origem = 'caixa' then now() end)
      returning * into r;
      exit;
    exception when unique_violation then
      get stacked diagnostics restr = constraint_name;
      if restr = 'reservas_um_ativo_por_quiosque_dia' then
        perform erro('QUIOSQUE_OCUPADO', 'Este quiosque acabou de ser reservado. Escolha outro.');
      end if;
      tentativa := tentativa + 1;      -- colis\xE3o de c\xF3digo: tenta outro
      if tentativa > 5 then raise; end if;
    end;
  end loop;

  perform registrar_log(case when p_origem = 'site' then 'site' else 'caixa' end, 'criada', r.id, p_usuario,
                        jsonb_build_object('quiosque', r.quiosque, 'data', r.data, 'status', r.status));
  return r;
end $$;

-- Site: cria a reserva "aguardando pagamento". A API em seguida cria a cobran\xE7a no gateway.
create function site_criar_reserva(
  p_quiosque int, p_data date, p_nome text, p_telefone text, p_email text,
  p_pescadores text[], p_obs text, p_consentimento boolean
) returns jsonb language plpgsql security definer set search_path = public
as $$
declare r reservas;
begin
  r := _nova_reserva(p_quiosque, p_data, p_nome, p_telefone, p_email, p_pescadores, p_obs, 'site', null, p_consentimento);
  return jsonb_build_object('id', r.id, 'codigo', r.codigo, 'quiosque', r.quiosque, 'data', r.data,
                            'valor_centavos', r.valor_centavos, 'expira_em', r.expira_em,
                            'prazo_cancelamento', r.prazo_cancelamento);
end $$;

create function registrar_cobranca(
  p_reserva uuid, p_gateway text, p_gateway_id text, p_metodo text, p_copia_cola text, p_expira timestamptz
) returns void language plpgsql security definer set search_path = public
as $$
begin
  insert into pagamentos (reserva_id, gateway, gateway_id, metodo, valor_centavos, status, pix_copia_cola, pix_expira_em)
  select id, p_gateway, p_gateway_id, p_metodo, valor_centavos, 'pendente', p_copia_cola, p_expira
  from reservas where id = p_reserva;
end $$;

-- Se o gateway falhar ao criar a cobran\xE7a, solta o quiosque na hora
create function site_desfazer_reserva(p_reserva uuid) returns void language sql security definer set search_path = public
as $$
  update reservas set status = 'expirada' where id = p_reserva and status = 'aguardando_pagamento';
  insert into logs (origem, acao, reserva_id, detalhes) values ('sistema', 'expirada', p_reserva, '{"motivo":"falha ao criar cobran\xE7a"}');
$$;

------------------------------------------------------------------------------------------------
-- Webhook do gateway (chamado pela API depois de validar a assinatura)
------------------------------------------------------------------------------------------------

create function processar_pagamento(
  p_gateway text, p_evento_id text, p_gateway_id text, p_status text, p_valor_centavos int, p_payload jsonb
) returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  pg pagamentos;
  r  reservas;
  ok boolean;
begin
  insert into webhook_eventos (gateway, evento_id, payload) values (p_gateway, p_evento_id, p_payload)
  on conflict do nothing;
  if not found then return jsonb_build_object('resultado', 'duplicado'); end if;

  select * into pg from pagamentos where gateway = p_gateway and gateway_id = p_gateway_id for update;
  if not found then return jsonb_build_object('resultado', 'ignorado'); end if;
  select * into r from reservas where id = pg.reserva_id for update;

  if p_status <> 'pago' then
    if pg.status = 'pendente' then update pagamentos set status = 'falhou' where id = pg.id; end if;
    perform registrar_log('gateway', 'pagamento_' || p_status, r.id, null, jsonb_build_object('gateway_id', p_gateway_id));
    return jsonb_build_object('resultado', 'ignorado');
  end if;

  if pg.status in ('pago', 'reembolso_pendente', 'reembolsado') then
    return jsonb_build_object('resultado', 'duplicado');
  end if;

  if p_valor_centavos is distinct from pg.valor_centavos then
    perform registrar_log('gateway', 'valor_divergente', r.id, null,
                          jsonb_build_object('esperado', pg.valor_centavos, 'recebido', p_valor_centavos));
  end if;

  update pagamentos set status = 'pago', pago_em = now(), valor_centavos = coalesce(p_valor_centavos, valor_centavos)
  where id = pg.id;

  if r.status = 'aguardando_pagamento' then
    ok := true;                         -- mesmo que o prazo tenha passado por segundos: o quiosque ainda est\xE1 segurado
  elsif r.status = 'expirada' then
    begin                               -- pagou depois de expirar: confirma se o quiosque continua livre
      update reservas set status = 'aguardando_pagamento' where id = r.id;
      ok := true;
    exception when unique_violation then
      ok := false;
    end;
  else
    ok := false;                        -- cancelada etc.
  end if;

  if ok then
    update reservas set status = 'confirmada', confirmada_em = now(), expira_em = null where id = r.id
    returning * into r;
    perform registrar_log('gateway', 'confirmada', r.id, null, jsonb_build_object('gateway_id', p_gateway_id));
    return jsonb_build_object('resultado', 'confirmada', 'reserva_id', r.id);
  end if;

  update pagamentos set status = 'reembolso_pendente' where id = pg.id;
  perform registrar_log('gateway', 'pago_sem_quiosque', r.id, null, jsonb_build_object('gateway_id', p_gateway_id));
  return jsonb_build_object('resultado', 'conflito', 'reserva_id', r.id, 'pagamento_id', pg.id);
end $$;

-- Dados para o e-mail de confirma\xE7\xE3o/cancelamento (uso interno da API)
create function dados_email(p_reserva uuid) returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('codigo', r.codigo, 'quiosque', r.quiosque, 'data', r.data, 'status', r.status,
                            'prazo_cancelamento', r.prazo_cancelamento, 'valor_centavos', r.valor_centavos,
                            'nome', c.nome, 'email', c.email, 'telefone', c.telefone)
  from reservas r join clientes c on c.id = r.cliente_id where r.id = p_reserva
$$;

------------------------------------------------------------------------------------------------
-- P\xFAblico: disponibilidade e consulta (sem expor dados de clientes)
------------------------------------------------------------------------------------------------

create function disponibilidade(p_data date) returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  c configuracoes;
  hoje date := hoje_sp();
  vendavel boolean;
begin
  select * into c from configuracoes where id = 1;
  perform expirar_reservas();
  vendavel := p_data >= hoje and p_data <= hoje + c.antecedencia_max_dias
              and not (p_data = hoje and (now() at time zone 'America/Sao_Paulo')::time > c.venda_hoje_ate);
  return jsonb_build_object(
    'data', p_data,
    'vendavel', vendavel,
    'valor_centavos', c.valor_centavos,
    'prazo_cancelamento', calc_prazo_cancelamento(p_data),
    'antecedencia_max_dias', c.antecedencia_max_dias,
    'quiosques', (
      select jsonb_agg(jsonb_build_object('n', q.numero, 'status',
        case when not q.ativo or quiosque_bloqueado(q.numero, p_data) then 'bloqueado'
             when exists (select 1 from reservas r where r.quiosque = q.numero and r.data = p_data
                          and r.status in ('aguardando_pagamento', 'confirmada', 'checkin')) then 'ocupado'
             else 'livre' end) order by q.numero)
      from quiosques q));
end $$;

create function _reserva_do_cliente(p_codigo text, p_telefone text) returns reservas
language plpgsql security definer set search_path = public
as $$
declare r reservas;
begin
  select r2.* into r from reservas r2 join clientes c on c.id = r2.cliente_id
  where r2.codigo = upper(btrim(p_codigo)) and c.telefone = normalizar_telefone(p_telefone);
  if not found then perform erro('NAO_ENCONTRADA', 'Reserva n\xE3o encontrada. Confira o c\xF3digo e o WhatsApp.'); end if;
  return r;
end $$;

create function site_consultar_reserva(p_codigo text, p_telefone text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare r reservas; pg pagamentos;
begin
  perform expirar_reservas();
  r := _reserva_do_cliente(p_codigo, p_telefone);
  select * into pg from pagamentos where reserva_id = r.id order by criado_em desc limit 1;
  return jsonb_build_object(
    'codigo', r.codigo, 'quiosque', r.quiosque, 'data', r.data, 'status', r.status,
    'valor_centavos', r.valor_centavos, 'prazo_cancelamento', r.prazo_cancelamento,
    'pode_cancelar', r.status in ('confirmada', 'aguardando_pagamento') and now() <= r.prazo_cancelamento,
    'expira_em', r.expira_em,
    'pagamento', case when pg.id is null then null else jsonb_build_object(
      'status', pg.status, 'metodo', pg.metodo,
      'pix_copia_cola', case when r.status = 'aguardando_pagamento' then pg.pix_copia_cola end) end);
end $$;

-- Cancelamento pelo cliente: s\xF3 at\xE9 o prazo. Retorna o pagamento a reembolsar (se houver).
create function site_cancelar_reserva(p_codigo text, p_telefone text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare r reservas; pg pagamentos;
begin
  r := _reserva_do_cliente(p_codigo, p_telefone);
  select * into r from reservas where id = r.id for update;
  if r.status not in ('confirmada', 'aguardando_pagamento') then
    perform erro('NAO_CANCELAVEL', 'Esta reserva n\xE3o pode mais ser cancelada.');
  end if;
  if now() > r.prazo_cancelamento then
    perform erro('PRAZO_ENCERRADO', 'O prazo de cancelamento terminou em ' ||
      to_char(r.prazo_cancelamento at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "\xE0s" HH24:MI') ||
      '. Depois do prazo n\xE3o h\xE1 cancelamento nem reembolso.');
  end if;
  return _cancelar(r, null, 'site', 'Cancelada pelo cliente no site');
end $$;

create function _cancelar(r reservas, p_usuario uuid, p_origem text, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare pg pagamentos;
begin
  update reservas set status = 'cancelada', cancelada_em = now(), cancelada_por = p_usuario,
                      motivo_cancelamento = p_motivo, expira_em = null
  where id = r.id;
  update pagamentos set status = 'expirado' where reserva_id = r.id and status = 'pendente';
  update pagamentos set status = 'reembolso_pendente' where reserva_id = r.id and status = 'pago'
  returning * into pg;
  perform registrar_log(p_origem, 'cancelada', r.id, p_usuario, jsonb_build_object('motivo', p_motivo));
  return jsonb_build_object('reserva_id', r.id, 'codigo', r.codigo,
    'reembolso', case when pg.id is null then null else jsonb_build_object(
      'pagamento_id', pg.id, 'gateway', pg.gateway, 'gateway_id', pg.gateway_id,
      'valor_centavos', pg.valor_centavos, 'metodo', pg.metodo) end);
end $$;

-- A API chama depois de pedir o reembolso ao gateway (ok=false mant\xE9m "reembolso_pendente" para tentar de novo)
create function registrar_reembolso(p_pagamento uuid, p_ok boolean, p_usuario uuid, p_detalhe text)
returns void language plpgsql security definer set search_path = public
as $$
declare res uuid;
begin
  if p_ok then
    update pagamentos set status = 'reembolsado', reembolsado_em = now()
    where id = p_pagamento and status = 'reembolso_pendente' returning reserva_id into res;
  else
    select reserva_id into res from pagamentos where id = p_pagamento;
  end if;
  perform registrar_log(case when p_usuario is null then 'sistema' else 'admin' end,
                        case when p_ok then 'reembolsado' else 'reembolso_falhou' end, res, p_usuario,
                        jsonb_build_object('pagamento_id', p_pagamento, 'detalhe', p_detalhe));
end $$;

-- Simulador de pagamento (demonstra\xE7\xE3o): a cobran\xE7a pendente mais recente da reserva
create function simulador_cobranca(p_codigo text) returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('gateway_id', p.gateway_id, 'valor_centavos', p.valor_centavos)
  from pagamentos p join reservas r on r.id = p.reserva_id
  where r.codigo = upper(btrim(p_codigo)) and p.gateway = 'simulado'
  order by p.criado_em desc limit 1
$$;

------------------------------------------------------------------------------------------------
-- Caixa (funcion\xE1rio logado). auth.uid() vem do JWT do Supabase Auth.
------------------------------------------------------------------------------------------------

create function _exigir_funcionario() returns uuid language plpgsql stable security definer set search_path = public
as $$
begin
  if not eh_funcionario() then perform erro('SEM_PERMISSAO', 'Acesso restrito aos funcion\xE1rios.'); end if;
  return auth.uid();
end $$;

create function _exigir_admin() returns uuid language plpgsql stable security definer set search_path = public
as $$
begin
  if not eh_admin() then perform erro('SEM_PERMISSAO', 'Somente o administrador pode fazer isso.'); end if;
  return auth.uid();
end $$;

-- Mapa do dia para o caixa: os 30 quiosques com a reserva ativa (se houver) e o bloqueio
create function caixa_mapa(p_data date) returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  perform _exigir_funcionario();
  perform expirar_reservas();
  return (
    select jsonb_agg(jsonb_build_object(
      'n', q.numero, 'x', q.x, 'y', q.y, 'ativo', q.ativo,
      'bloqueio', (select jsonb_build_object('id', b.id, 'motivo', b.motivo, 'todos', b.quiosque is null,
                                             'data_inicio', b.data_inicio, 'data_fim', b.data_fim)
                   from bloqueios b where (b.quiosque is null or b.quiosque = q.numero)
                   and p_data between b.data_inicio and b.data_fim order by b.criado_em limit 1),
      'reserva', (select jsonb_build_object('id', r.id, 'codigo', r.codigo, 'status', r.status, 'origem', r.origem,
                                            'nome', c.nome, 'telefone', c.telefone, 'expira_em', r.expira_em)
                  from reservas r join clientes c on c.id = r.cliente_id
                  where r.quiosque = q.numero and r.data = p_data
                    and r.status in ('aguardando_pagamento', 'confirmada', 'checkin'))
    ) order by q.numero)
    from quiosques q);
end $$;

create function caixa_reserva(p_reserva uuid) returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  perform _exigir_funcionario();
  return (
    select jsonb_build_object(
      'id', r.id, 'codigo', r.codigo, 'quiosque', r.quiosque, 'data', r.data, 'status', r.status,
      'origem', r.origem, 'pescadores', r.pescadores, 'obs', r.obs, 'valor_centavos', r.valor_centavos,
      'expira_em', r.expira_em, 'prazo_cancelamento', r.prazo_cancelamento, 'criado_em', r.criado_em,
      'confirmada_em', r.confirmada_em, 'checkin_em', r.checkin_em, 'motivo_cancelamento', r.motivo_cancelamento,
      'cliente', jsonb_build_object('id', c.id, 'nome', c.nome, 'telefone', c.telefone, 'email', c.email,
                                    'anonimizado', c.anonimizado_em is not null,
                                    'reservas', (select count(*) from reservas x where x.cliente_id = c.id
                                                 and x.status in ('confirmada', 'checkin'))),
      'pagamentos', coalesce((select jsonb_agg(jsonb_build_object(
          'id', p.id, 'gateway', p.gateway, 'gateway_id', p.gateway_id, 'metodo', p.metodo,
          'valor_centavos', p.valor_centavos, 'status', p.status, 'pago_em', p.pago_em,
          'reembolsado_em', p.reembolsado_em) order by p.criado_em) from pagamentos p where p.reserva_id = r.id), '[]'),
      'historico', coalesce((select jsonb_agg(jsonb_build_object(
          'quando', l.quando, 'acao', l.acao, 'origem', l.origem, 'quem', f.nome, 'detalhes', l.detalhes) order by l.quando)
          from logs l left join funcionarios f on f.user_id = l.usuario where l.reserva_id = r.id), '[]'))
    from reservas r join clientes c on c.id = r.cliente_id where r.id = p_reserva);
end $$;

create function caixa_checkin(p_reserva uuid) returns void language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_funcionario(); r reservas;
begin
  select * into r from reservas where id = p_reserva for update;
  if r.status <> 'confirmada' then perform erro('STATUS', 'S\xF3 d\xE1 para fazer check-in de reserva confirmada.'); end if;
  if r.data <> hoje_sp() then perform erro('DATA', 'O check-in s\xF3 pode ser feito no dia da reserva.'); end if;
  update reservas set status = 'checkin', checkin_em = now(), checkin_por = u where id = p_reserva;
  perform registrar_log('caixa', 'checkin', p_reserva, u);
end $$;

create function caixa_desfazer_checkin(p_reserva uuid) returns void language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_funcionario();
begin
  update reservas set status = 'confirmada', checkin_em = null, checkin_por = null
  where id = p_reserva and status = 'checkin';
  if not found then perform erro('STATUS', 'Esta reserva n\xE3o est\xE1 com check-in.'); end if;
  perform registrar_log('caixa', 'checkin_desfeito', p_reserva, u);
end $$;

-- Balc\xE3o/telefone: reserva j\xE1 confirmada e paga no local
create function caixa_reserva_balcao(
  p_quiosque int, p_data date, p_nome text, p_telefone text, p_email text,
  p_pescadores text[], p_obs text, p_metodo text
) returns jsonb language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_funcionario(); r reservas;
begin
  if p_metodo not in ('dinheiro', 'pix', 'cartao') then
    perform erro('METODO', 'Forma de pagamento inv\xE1lida.');
  end if;
  r := _nova_reserva(p_quiosque, p_data, p_nome, p_telefone, p_email, p_pescadores, p_obs, 'caixa', u, false);
  insert into pagamentos (reserva_id, gateway, metodo, valor_centavos, status, pago_em)
  values (r.id, 'balcao', p_metodo, r.valor_centavos, 'pago', now());
  return jsonb_build_object('id', r.id, 'codigo', r.codigo, 'prazo_cancelamento', r.prazo_cancelamento);
end $$;

create function caixa_buscar(p_q text) returns jsonb language plpgsql security definer set search_path = public
as $$
declare q text := btrim(coalesce(p_q, '')); dig text := regexp_replace(q, '\\D', '', 'g');
begin
  perform _exigir_funcionario();
  if char_length(q) < 2 then return '[]'; end if;
  return coalesce((
    select jsonb_agg(x order by x->>'data' desc) from (
      select jsonb_build_object('id', r.id, 'codigo', r.codigo, 'quiosque', r.quiosque, 'data', r.data,
                                'status', r.status, 'nome', c.nome, 'telefone', c.telefone) x
      from reservas r join clientes c on c.id = r.cliente_id
      where r.codigo ilike '%' || q || '%'
         or c.nome ilike '%' || q || '%'
         or (char_length(dig) >= 4 and c.telefone like '%' || dig || '%')
      order by r.data desc limit 50) s), '[]');
end $$;

-- Cancelamento pelo funcion\xE1rio (a API chama com o usu\xE1rio do JWT e depois faz o reembolso).
-- Caixa: s\xF3 at\xE9 o prazo do cliente. Admin: a qualquer momento, com motivo.
create function staff_cancelar(p_reserva uuid, p_usuario uuid, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare r reservas; v_papel text := papel_de(p_usuario);
begin
  if v_papel is null then perform erro('SEM_PERMISSAO', 'Acesso restrito aos funcion\xE1rios.'); end if;
  if char_length(btrim(coalesce(p_motivo, ''))) < 3 then perform erro('MOTIVO', 'Informe o motivo do cancelamento.'); end if;
  select * into r from reservas where id = p_reserva for update;
  if not found then perform erro('NAO_ENCONTRADA', 'Reserva n\xE3o encontrada.'); end if;
  if r.status not in ('aguardando_pagamento', 'confirmada', 'checkin') then
    perform erro('NAO_CANCELAVEL', 'Esta reserva j\xE1 est\xE1 encerrada.');
  end if;
  if v_papel <> 'admin' and (now() > r.prazo_cancelamento or r.status = 'checkin') then
    perform erro('SEM_PERMISSAO', 'Fora do prazo de cancelamento: s\xF3 o administrador pode cancelar.');
  end if;
  return _cancelar(r, p_usuario, case when v_papel = 'admin' then 'admin' else 'caixa' end, btrim(p_motivo));
end $$;

create function staff_reembolso_pendente(p_pagamento uuid, p_usuario uuid) returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if papel_de(p_usuario) is distinct from 'admin' then perform erro('SEM_PERMISSAO', 'Somente o administrador.'); end if;
  return (select jsonb_build_object('pagamento_id', id, 'gateway', gateway, 'gateway_id', gateway_id,
                                    'valor_centavos', valor_centavos, 'metodo', metodo)
          from pagamentos where id = p_pagamento and status = 'reembolso_pendente');
end $$;

------------------------------------------------------------------------------------------------
-- Administrador
------------------------------------------------------------------------------------------------

create function admin_bloquear(p_quiosque int, p_inicio date, p_fim date, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_admin(); v_id uuid; conflitos int;
begin
  if char_length(btrim(coalesce(p_motivo, ''))) < 3 then perform erro('MOTIVO', 'Informe o motivo do bloqueio.'); end if;
  if p_fim < p_inicio then perform erro('DATA', 'A data final \xE9 antes da inicial.'); end if;
  insert into bloqueios (quiosque, data_inicio, data_fim, motivo, criado_por)
  values (p_quiosque, p_inicio, p_fim, btrim(p_motivo), u) returning bloqueios.id into v_id;
  select count(*) into conflitos from reservas
  where data between p_inicio and p_fim and (p_quiosque is null or quiosque = p_quiosque)
    and status in ('aguardando_pagamento', 'confirmada', 'checkin');
  perform registrar_log('admin', 'bloqueio_criado', null, u,
    jsonb_build_object('quiosque', p_quiosque, 'inicio', p_inicio, 'fim', p_fim, 'motivo', p_motivo));
  return jsonb_build_object('id', v_id, 'reservas_afetadas', conflitos);
end $$;

create function admin_remover_bloqueio(p_id uuid) returns void language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_admin(); b bloqueios;
begin
  delete from bloqueios where id = p_id returning * into b;
  perform registrar_log('admin', 'bloqueio_removido', null, u, to_jsonb(b));
end $$;

create function admin_configurar(p_valor_centavos int, p_antecedencia int, p_limite int, p_minutos int, p_venda_hoje_ate time)
returns void language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_admin(); antes configuracoes;
begin
  select * into antes from configuracoes where id = 1;
  update configuracoes set valor_centavos = p_valor_centavos, antecedencia_max_dias = p_antecedencia,
    limite_por_cliente_dia = p_limite, minutos_espera_pagamento = p_minutos, venda_hoje_ate = p_venda_hoje_ate,
    atualizado_em = now()
  where id = 1;
  perform registrar_log('admin', 'configuracao', null, u, jsonb_build_object('antes', to_jsonb(antes)));
end $$;

create function admin_quiosque(p_numero int, p_ativo boolean, p_obs text) returns void
language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_admin();
begin
  update quiosques set ativo = p_ativo, obs = nullif(btrim(coalesce(p_obs, '')), '') where numero = p_numero;
  perform registrar_log('admin', 'quiosque', null, u, jsonb_build_object('numero', p_numero, 'ativo', p_ativo));
end $$;

-- LGPD: apaga os dados pessoais e mant\xE9m as reservas (sem identifica\xE7\xE3o) para o hist\xF3rico financeiro
create function admin_anonimizar_cliente(p_cliente uuid) returns void
language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_admin();
begin
  if exists (select 1 from reservas where cliente_id = p_cliente
             and status in ('aguardando_pagamento', 'confirmada') and data >= hoje_sp()) then
    perform erro('RESERVA_ATIVA', 'O cliente tem reserva futura. Cancele antes de excluir os dados.');
  end if;
  update clientes set nome = 'Cliente removido', email = null,
    telefone = 'anon-' || substr(id::text, 1, 8), anonimizado_em = now()
  where id = p_cliente;
  update reservas set pescadores = '{}', obs = null where cliente_id = p_cliente;
  perform registrar_log('admin', 'cliente_anonimizado', null, u, jsonb_build_object('cliente_id', p_cliente));
end $$;

------------------------------------------------------------------------------------------------
-- Telas do caixa e do administrador
------------------------------------------------------------------------------------------------

create function caixa_eu() returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('user_id', f.user_id, 'nome', f.nome, 'papel', f.papel, 'hoje', hoje_sp(), 'agora', now())
  from funcionarios f where f.user_id = auth.uid() and f.ativo
$$;

-- Reservas pagas pelo site desde um instante (alerta com som no caixa; complementa o Realtime)
create function caixa_novidades(p_desde timestamptz) returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  perform _exigir_funcionario();
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'codigo', r.codigo, 'quiosque', r.quiosque,
            'data', r.data, 'nome', c.nome, 'confirmada_em', r.confirmada_em) order by r.confirmada_em)
          from reservas r join clientes c on c.id = r.cliente_id
          where r.origem = 'site' and r.confirmada_em > p_desde), '[]');
end $$;

create function admin_painel() returns jsonb language plpgsql security definer set search_path = public
as $$
begin
  perform _exigir_admin();
  return jsonb_build_object(
    'config', (select to_jsonb(c) from configuracoes c where id = 1),
    'quiosques', (select jsonb_agg(to_jsonb(q) order by q.numero) from quiosques q),
    'bloqueios', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'quiosque', b.quiosque, 'data_inicio', b.data_inicio,
                   'data_fim', b.data_fim, 'motivo', b.motivo) order by b.data_inicio)
                 from bloqueios b where b.data_fim >= hoje_sp()), '[]'),
    'funcionarios', (select jsonb_agg(jsonb_build_object('user_id', f.user_id, 'nome', f.nome, 'papel', f.papel,
                   'ativo', f.ativo, 'email', u.email) order by f.nome)
                 from funcionarios f join auth.users u on u.id = f.user_id),
    'reembolsos_pendentes', coalesce((select jsonb_agg(jsonb_build_object('pagamento_id', p.id, 'reserva_id', r.id,
                   'codigo', r.codigo, 'data', r.data, 'quiosque', r.quiosque, 'nome', c.nome, 'telefone', c.telefone,
                   'gateway', p.gateway, 'metodo', p.metodo, 'valor_centavos', p.valor_centavos) order by r.data)
                 from pagamentos p join reservas r on r.id = p.reserva_id join clientes c on c.id = r.cliente_id
                 where p.status = 'reembolso_pendente'), '[]'));
end $$;

-- Chamado pela API (service_role) depois de validar que p_admin \xE9 administrador
create function admin_salvar_funcionario(p_admin uuid, p_user uuid, p_nome text, p_papel text, p_ativo boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if papel_de(p_admin) is distinct from 'admin' then perform erro('SEM_PERMISSAO', 'Somente o administrador.'); end if;
  if p_admin = p_user and (p_ativo is false or p_papel = 'caixa') then
    perform erro('PROPRIO', 'Voc\xEA n\xE3o pode tirar o seu pr\xF3prio acesso de administrador.');
  end if;
  insert into funcionarios (user_id, nome, papel, ativo)
  values (p_user, coalesce(nullif(btrim(p_nome), ''), 'Funcion\xE1rio'), coalesce(p_papel, 'caixa'), coalesce(p_ativo, true))
  on conflict (user_id) do update set
    nome = coalesce(nullif(btrim(p_nome), ''), funcionarios.nome),
    papel = coalesce(p_papel, funcionarios.papel),
    ativo = coalesce(p_ativo, funcionarios.ativo);
  perform registrar_log('admin', 'funcionario_salvo', null, p_admin,
                        jsonb_build_object('user_id', p_user, 'papel', p_papel, 'ativo', p_ativo));
end $$;

------------------------------------------------------------------------------------------------
-- Seguran\xE7a: RLS e permiss\xF5es
-- anon (site) n\xE3o acessa nada direto: tudo passa pela Edge Function com a service_role.
-- authenticated (funcion\xE1rio) s\xF3 l\xEA, e escreve pelas fun\xE7\xF5es caixa_*/admin_* acima.
------------------------------------------------------------------------------------------------

alter table configuracoes  enable row level security;
alter table quiosques      enable row level security;
alter table clientes       enable row level security;
alter table funcionarios   enable row level security;
alter table reservas       enable row level security;
alter table pagamentos     enable row level security;
alter table webhook_eventos enable row level security;
alter table bloqueios      enable row level security;
alter table logs           enable row level security;
alter table rate_limit     enable row level security;

create policy func_le on configuracoes for select to authenticated using (eh_funcionario());
create policy func_le on quiosques     for select to authenticated using (eh_funcionario());
create policy func_le on clientes      for select to authenticated using (eh_funcionario());
create policy func_le on reservas      for select to authenticated using (eh_funcionario());
create policy func_le on pagamentos    for select to authenticated using (eh_funcionario());
create policy func_le on bloqueios     for select to authenticated using (eh_funcionario());
create policy func_le on funcionarios  for select to authenticated using (eh_funcionario());
create policy admin_le on logs         for select to authenticated using (eh_admin());

revoke all on all tables in schema public from anon, authenticated;
grant select on configuracoes, quiosques, clientes, reservas, pagamentos, bloqueios, funcionarios, logs to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  eh_funcionario(), eh_admin(), caixa_mapa(date), caixa_reserva(uuid), caixa_checkin(uuid),
  caixa_desfazer_checkin(uuid), caixa_reserva_balcao(int, date, text, text, text, text[], text, text),
  caixa_buscar(text), admin_bloquear(int, date, date, text), admin_remover_bloqueio(uuid),
  admin_configurar(int, int, int, int, time), admin_quiosque(int, boolean, text), admin_anonimizar_cliente(uuid),
  hoje_sp(), caixa_eu(), caixa_novidades(timestamptz), admin_painel()
to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Alerta em tempo real no caixa (Supabase Realtime respeita o RLS acima)
do $$ begin
  alter publication supabase_realtime add table reservas;
exception when others then raise notice 'realtime n\xE3o configurado: %', sqlerrm;
end $$;

-- Limpeza autom\xE1tica a cada minuto (pg_cron). Sem ele, a expira\xE7\xE3o acontece mesmo assim nas consultas.
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('expirar-reservas', '* * * * *', 'select public.expirar_reservas()');
  perform cron.schedule('limpar-rate-limit', '17 3 * * *', $c$delete from public.rate_limit where janela < now() - interval '1 day'$c$);
exception when others then raise notice 'pg_cron indispon\xEDvel: %', sqlerrm;
end $$;
`;

// supabase/local/supabase-falso.ts
import { PGlite } from "npm:@electric-sql/pglite@0.3";
var SERVICE_KEY = "service-role-local";
var ANON_KEY = "anon-local";
var STUB = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, senha text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  create publication supabase_realtime;`;
async function criarBanco(sqls) {
  const db2 = new PGlite();
  await db2.exec(STUB);
  if (!sqls) {
    const dir = new URL("../migrations/", import.meta.url);
    sqls = [...Deno.readDirSync(dir)].map((e) => e.name).filter((n) => n.endsWith(".sql")).sort().map((f) => Deno.readTextFileSync(new URL(f, dir)));
  }
  for (const sql of sqls) await db2.exec(sql);
  return db2;
}
var b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
var jwtDe = (sub, email) => {
  const exp = Math.floor(Date.now() / 1e3) + 3600;
  return { exp, token: `${b64url('{"alg":"HS256","typ":"JWT"}')}.${b64url(JSON.stringify({ sub, email, role: "authenticated", aud: "authenticated", exp }))}.local` };
};
var lerJwt = (tok) => {
  try {
    const p = JSON.parse(decodeURIComponent(escape(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))));
    return p.exp > Date.now() / 1e3 ? p : null;
  } catch {
    return null;
  }
};
function supabaseFalso(db2) {
  const usuario = (id, email) => ({
    id,
    email,
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: (/* @__PURE__ */ new Date()).toISOString(),
    email_confirmed_at: (/* @__PURE__ */ new Date()).toISOString()
  });
  const sessao = (id, email) => {
    const { token, exp } = jwtDe(id, email);
    return { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: token, user: usuario(id, email) };
  };
  return async function(req) {
    const u = new URL(req.url);
    const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    const erroAuth = (msg, status = 400) => Response.json({ code: status, error_code: "invalid_credentials", msg, message: msg }, { status });
    if (u.pathname === "/auth/v1/token") {
      const b = await req.json();
      if (u.searchParams.get("grant_type") === "password") {
        const r = await db2.query("select id, email from auth.users where email = lower($1) and senha = $2", [b.email ?? "", b.password ?? ""]);
        if (!r.rows[0]) return erroAuth("E-mail ou senha inv\xE1lidos");
        return Response.json(sessao(r.rows[0].id, r.rows[0].email));
      }
      const p = lerJwt(b.refresh_token);
      return p ? Response.json(sessao(p.sub, p.email)) : erroAuth("Sess\xE3o expirada", 401);
    }
    if (u.pathname === "/auth/v1/user") {
      const p = lerJwt(bearer);
      return p ? Response.json(usuario(p.sub, p.email)) : erroAuth("invalid JWT", 401);
    }
    if (u.pathname === "/auth/v1/logout") return new Response(null, { status: 204 });
    if (u.pathname === "/auth/v1/admin/users" && req.method === "POST") {
      if (bearer !== SERVICE_KEY) return erroAuth("not admin", 403);
      const b = await req.json();
      try {
        const r = await db2.query("insert into auth.users (email, senha) values (lower($1), $2) returning id, email", [b.email, b.password]);
        return Response.json(usuario(r.rows[0].id, r.rows[0].email));
      } catch {
        return erroAuth("A user with this email address has already been registered", 422);
      }
    }
    const m = /^\/rest\/v1\/rpc\/(\w+)$/.exec(u.pathname);
    if (!m) return Response.json({ message: "n\xE3o emulado no modo local: " + u.pathname }, { status: 501 });
    const args = req.method === "GET" ? Object.fromEntries(u.searchParams) : await req.json().catch(() => ({}));
    const nomes = Object.keys(args);
    const vals = nomes.map((k) => args[k] !== null && typeof args[k] === "object" && !Array.isArray(args[k]) ? JSON.stringify(args[k]) : args[k]);
    const sql = `select public.${m[1]}(${nomes.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
    const jwt = bearer === SERVICE_KEY ? null : lerJwt(bearer);
    try {
      const r = await db2.transaction(async (tx) => {
        if (bearer !== SERVICE_KEY) {
          await tx.exec(`set local role ${jwt ? "authenticated" : "anon"}`);
          await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [jwt?.sub ?? ""]);
        }
        return tx.query(sql, vals);
      });
      return Response.json(r.rows[0]?.r ?? null);
    } catch (e) {
      const msg = e.message;
      const negado = /permission denied/.test(msg);
      return Response.json({ code: negado ? "42501" : "P0001", message: msg, details: null, hint: null }, { status: negado ? 401 : 400 });
    }
  };
}
async function semear(db2) {
  await db2.exec(`
    insert into auth.users (id, email, senha) values
      ('a0000000-0000-0000-0000-000000000001', 'admin@local.test', 'demo1234'),
      ('a0000000-0000-0000-0000-000000000002', 'caixa@local.test', 'demo1234');
    insert into funcionarios (user_id, nome, papel) values
      ('a0000000-0000-0000-0000-000000000001', 'Gerente', 'admin'),
      ('a0000000-0000-0000-0000-000000000002', 'Caixa 1', 'caixa');
    update configuracoes set venda_hoje_ate = '23:59';`);
  const nomes = [
    "Jo\xE3o Batista",
    "Marcos Oliveira",
    "Carlos Henrique",
    "Paulo S\xE9rgio",
    "Ricardo Lima",
    "Ana Paula Rocha",
    "Roberto Souza",
    "Fernando Costa",
    "Jos\xE9 Carlos",
    "Luiz Fernando",
    "Edson Pereira",
    "M\xE1rcio Alves",
    "Tiago Ramos"
  ];
  let i = 0;
  const site = async (q, dias, pagar) => {
    const nome = nomes[i % nomes.length], tel = `119${String(8e7 + i * 7919).slice(0, 8)}`;
    i++;
    const r = (await db2.query(
      `select site_criar_reserva($1, hoje_sp() + $2::int, $3, $4, $5, $6, null, true) r`,
      [q, dias, nome, tel, `${nome.split(" ")[0].toLowerCase()}@exemplo.com`, [nome.split(" ")[0], "Amigo"]]
    )).rows[0].r;
    await db2.query(`select registrar_cobranca($1, 'simulado', $2, 'pix', 'PIX-SIMULADO', now() + interval '15 min')`, [r.id, "sim_seed_" + r.codigo]);
    if (pagar) await db2.query(`select processar_pagamento('simulado', $1, $2, 'pago', 10000, '{}')`, ["seed-" + r.codigo, "sim_seed_" + r.codigo]);
    return r;
  };
  const balcao = async (q, dias, metodo) => {
    const nome = nomes[i % nomes.length], tel = `119${String(8e7 + i * 7919).slice(0, 8)}`;
    i++;
    await db2.exec(`select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000002', false)`);
    await db2.query(`select caixa_reserva_balcao($1, hoje_sp() + $2::int, $3, $4, null, '{}', null, $5)`, [q, dias, nome, tel, metodo]);
    await db2.exec(`select set_config('request.jwt.claim.sub', '', false)`);
  };
  for (const q of [2, 5, 9, 14, 21, 25]) await site(q, 0, true);
  for (const [q, m] of [[7, "dinheiro"], [18, "pix"], [12, "cartao"]]) await balcao(q, 0, m);
  await site(11, 0, false);
  await db2.exec(`update reservas set status = 'checkin', checkin_em = now() - interval '2 hours'
                 where data = hoje_sp() and quiosque in (2, 7, 14)`);
  await db2.exec(`insert into bloqueios (quiosque, data_inicio, data_fim, motivo) values (30, hoje_sp(), hoje_sp() + 7, 'Manuten\xE7\xE3o do deck')`);
  for (const q of [1, 3, 4, 8, 15, 16, 22, 23, 29]) await site(q, 6 - (/* @__PURE__ */ new Date()).getDay() || 7, true);
  await db2.exec(`update configuracoes set venda_hoje_ate = '18:00'`);
}

// supabase/local/demo-navegador.ts
var ORIGEM = "https://demo.local";
var env2 = {
  API_SEM_SERVIDOR: "1",
  SUPABASE_URL: ORIGEM,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  SIMULADO_WEBHOOK_SECRET: "segredo-da-demonstracao-no-navegador",
  GATEWAY: "simulado",
  ALLOWED_ORIGINS: location.origin,
  SITE_URL: new URL("../", location.href).href
};
globalThis.Deno = { env: { get: (k) => env2[k], set: (k, v) => {
  env2[k] = v;
}, delete: (k) => {
  delete env2[k];
} } };
async function iniciar() {
  const db2 = await criarBanco([reservas_default]);
  await semear(db2);
  await db2.exec(`update configuracoes set venda_hoje_ate = '23:59'`);
  const falso = supabaseFalso(db2);
  const fetchReal = globalThis.fetch.bind(globalThis);
  const rotear = (req) => new URL(req.url).pathname.startsWith("/functions/v1/api") ? handler2(req) : falso(req);
  globalThis.fetch = (input, init) => {
    const req = new Request(input, init);
    return new URL(req.url).origin === ORIGEM ? falso(req) : fetchReal(input, init);
  };
  const { handler: handler2 } = await Promise.resolve().then(() => (init_api(), api_exports));
  globalThis.SRG_DEMO = {
    api: `${ORIGEM}/functions/v1/api`,
    config: { SUPABASE_URL: ORIGEM, SUPABASE_ANON_KEY: ANON_KEY, API_URL: `${ORIGEM}/functions/v1/api`, REALTIME: false, POLL_MS: 4e3, DEMO: true },
    // Os iframes mandam {url, method, headers, body} já em texto e recebem {status, headers, texto}
    fetch: async (p) => {
      const r = await rotear(new Request(p.url, { method: p.method, headers: { origin: location.origin, ...p.headers }, body: p.body }));
      return { status: r.status, headers: Object.fromEntries(r.headers), texto: r.status === 204 ? "" : await r.text() };
    }
  };
}
export {
  iniciar
};
