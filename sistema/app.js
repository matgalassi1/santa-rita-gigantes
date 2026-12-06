// Sistema do caixa - Lago VIP. Lê pelo Supabase (RPC caixa_*/admin_* com o login do funcionário)
// e usa a API (Edge Function) só para o que envolve o gateway: cancelamento/reembolso e funcionários.
'use strict';
{
// Dentro da página demo/ o "servidor" roda na página-mãe (veja supabase/local/demo-navegador.ts)
const DEMO = (() => { try { return (window.parent !== window && window.parent.SRG_DEMO) || window.SRG_DEMO || null; } catch (e) { return window.SRG_DEMO || null; } })();
const demoFetch = async (input, init = {}) => {
  const headers = {};
  new Headers(init.headers || {}).forEach((v, k) => { headers[k] = v; });
  const x = await DEMO.fetch({url: typeof input === 'string' ? input : (input.url || String(input)), method: init.method || 'GET', headers,
    body: typeof init.body === 'string' ? init.body : undefined});
  return new Response(x.status === 204 ? null : x.texto, {status: x.status, headers: x.headers});
};
const C = DEMO ? DEMO.config : window.SRG;
const sb = supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, DEMO ? {global: {fetch: demoFetch}} : undefined);
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const TZ = 'America/Sao_Paulo';
const pad = n => String(n).padStart(2, '0');
const somaDias = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dataBR = (d, op = {weekday: 'short', day: '2-digit', month: '2-digit'}) => new Date(d + 'T12:00:00Z').toLocaleDateString('pt-BR', {timeZone: 'UTC', ...op});
const hora = ts => ts ? new Date(ts).toLocaleString('pt-BR', {timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '';
const brl = c => (c / 100).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'});
const tel = t => /^\d{10,11}$/.test(t || '') ? `(${t.slice(0, 2)}) ${t.slice(2, -4)}-${t.slice(-4)}` : (t || '');
const ROTULO = {livre: 'Livre', aguardando_pagamento: 'Aguardando pagamento', confirmada: 'Confirmada', checkin: 'Check-in feito',
  bloqueado: 'Bloqueado', cancelada: 'Cancelada', expirada: 'Expirada'};
const ACAO = {criada: 'Reserva criada', confirmada: 'Pagamento confirmado', checkin: 'Check-in', checkin_desfeito: 'Check-in desfeito',
  cancelada: 'Cancelada', expirada: 'Expirou sem pagamento', reembolsado: 'Reembolsado', reembolso_falhou: 'Reembolso falhou',
  pago_sem_quiosque: 'Pago após expirar (quiosque já ocupado)', valor_divergente: 'Valor pago diferente do esperado'};
const METODO = {pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro'};
const PG_ST = {pendente: 'pendente', pago: 'pago', expirado: 'expirado', falhou: 'falhou', reembolso_pendente: 'reembolso pendente', reembolsado: 'reembolsado'};

let eu = null, dia = null, mapa = [], selN = null, desde = null, somLigado = localStorage.getItem('srg-som') !== '0';

// ---------- utilidades ----------
const msgErro = e => { const m = /^[A-Z_]+\|(.+)$/s.exec(e?.message || ''); return m ? m[1] : (e?.message || 'Erro inesperado.'); };
async function rpc(fn, args = {}) {
  const {data, error} = await sb.rpc(fn, args);
  if (error) throw new Error(msgErro(error));
  return data;
}
async function api(metodo, rota, corpo) {
  const {data: {session}} = await sb.auth.getSession();
  const r = await (DEMO ? demoFetch : fetch)(C.API_URL + rota, {method: metodo, headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + session?.access_token}, body: JSON.stringify(corpo)});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.mensagem || 'Não foi possível concluir.');
  return j;
}
function toast(html, tipo = '', ms = 6000) {
  const t = document.createElement('div');
  t.className = 'toast ' + tipo;
  t.innerHTML = html;
  t.onclick = () => t.remove();
  $('toasts').append(t);
  if (ms) setTimeout(() => t.remove(), ms);
  return t;
}
let audio = null;
function bip() {
  if (!somLigado) return;
  try {
    audio ??= new AudioContext();
    [[880, 0], [1320, .18], [880, .36], [1320, .54]].forEach(([f, t]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(.0001, audio.currentTime + t);
      g.gain.exponentialRampToValueAtTime(.4, audio.currentTime + t + .02);
      g.gain.exponentialRampToValueAtTime(.0001, audio.currentTime + t + .16);
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .17);
    });
  } catch (e) { /* sem som */ }
}
const desbloquearSom = () => { try { audio ??= new AudioContext(); audio.resume(); } catch (e) { /* */ } };
async function ocupado(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(esc(msgErro(e)), 'err'); } finally { btn.disabled = false; }
}

// ---------- login ----------
$('fLogin').addEventListener('submit', async e => {
  e.preventDefault();
  desbloquearSom();
  $('lErro').textContent = '';
  $('lBtn').disabled = true;
  const {error} = await sb.auth.signInWithPassword({email: $('lEmail').value.trim(), password: $('lSenha').value});
  $('lBtn').disabled = false;
  if (error) { $('lErro').textContent = 'E-mail ou senha inválidos.'; return; }
  iniciar();
});
$('sair').onclick = async () => { await sb.auth.signOut(); location.reload(); };
$('som').onclick = () => {
  somLigado = !somLigado;
  localStorage.setItem('srg-som', somLigado ? '1' : '0');
  $('som').textContent = somLigado ? 'Som: ligado' : 'Som: desligado';
  if (somLigado) { desbloquearSom(); bip(); }
};
document.addEventListener('click', desbloquearSom, {once: true});

async function iniciar() {
  try { eu = await rpc('caixa_eu'); } catch (e) { eu = null; }
  if (!eu && C.DEMO) { window.falhaAbrir?.(); return; }
  if (!eu) {
    await sb.auth.signOut();
    $('preparando')?.remove();
    $('telaLogin').hidden = false; $('app').hidden = true;
    $('lErro').textContent = 'Este usuário não tem acesso ao caixa. Fale com o administrador.';
    return;
  }
  $('telaLogin').hidden = true; $('app').hidden = false;
  $('preparando')?.remove();
  $('sair').hidden = !!C.DEMO;
  $('quem').textContent = `${eu.nome} · ${eu.papel === 'admin' ? 'Administrador' : 'Caixa'}`;
  $('som').textContent = somLigado ? 'Som: ligado' : 'Som: desligado';
  $('tabAdmin').hidden = eu.papel !== 'admin';
  desde = eu.agora;
  $('simSite').hidden = !C.DEMO;
  irPara(eu.hoje);
  ouvirNovidades();
}

// ---------- abas ----------
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-selected', x === b));
  $('abaCaixa').hidden = b.dataset.tab !== 'caixa';
  $('abaAdmin').hidden = b.dataset.tab !== 'admin';
  if (b.dataset.tab === 'admin') carregarAdmin(); else carregarMapa();
});

// ---------- data ----------
function irPara(d) {
  dia = d;
  $('data').value = d;
  selN = null;
  carregarMapa();
}
$('data').onchange = () => $('data').value && irPara($('data').value);
$('ant').onclick = () => irPara(somaDias(dia, -1));
$('prox').onclick = () => irPara(somaDias(dia, 1));
$('btnHoje').onclick = async () => { eu = await rpc('caixa_eu'); irPara(eu.hoje); };

// ---------- mapa ----------
const statusK = k => k.reserva ? k.reserva.status : (k.bloqueio || !k.ativo) ? 'bloqueado' : 'livre';
const svg = $('mapa');
const fundo = `
  <defs><linearGradient id="wg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4fa3c7"/><stop offset="1" stop-color="#2f86b0"/></linearGradient></defs>
  <rect width="1000" height="620" rx="16" fill="#8cc26a" opacity=".45"/>
  <rect x="70" y="140" width="860" height="320" rx="10" fill="url(#wg)" stroke="#fff" stroke-width="6"/>
  <text x="500" y="240" text-anchor="middle" style="fill:#fff;font-size:34px;font-family:'Alfa Slab One',serif">Lago VIP</text>
  <line x1="73" y1="300" x2="927" y2="300" stroke="#f3e6c4" stroke-width="4"/>
  ${Array.from({length: 21}, (_, i) => `<circle cx="${100 + i * 40}" cy="300" r="7" fill="${i % 2 ? '#fff' : '#f2591f'}" stroke="#0b2f6e" stroke-width="1.5"/>`).join('')}
  <text x="500" y="592" text-anchor="middle" style="font:500 17px Roboto,sans-serif;fill:#0b1d3a">Entrada e restaurante</text>`;

async function carregarMapa() {
  if (!dia) return;
  const pedido = dia;
  try {
    const m = await rpc('caixa_mapa', {p_data: dia});
    if (pedido !== dia) return;
    mapa = m;
  } catch (e) { toast(esc(e.message), 'err'); return; }
  $('diaTxt').textContent = (dia === eu.hoje ? 'Hoje, ' : '') + dataBR(dia, {weekday: 'long', day: '2-digit', month: 'long'});
  svg.innerHTML = fundo + mapa.map(k => `<g class="k ${statusK(k)}${k.n === selN ? ' sel' : ''}" data-n="${k.n}" tabindex="0" role="button"
      aria-label="Quiosque ${k.n}: ${ROTULO[statusK(k)]}${k.reserva ? ', ' + esc(k.reserva.nome) : ''}" transform="translate(${k.x} ${k.y})">
      <title>${k.n} · ${ROTULO[statusK(k)]}${k.reserva ? ' · ' + esc(k.reserva.nome) : ''}</title>
      <path class="roof" d="M-25 -8 L0 -26 L25 -8Z"/><rect class="base" x="-20" y="-8" width="40" height="30" rx="4"/><text y="13">${k.n}</text></g>`).join('');
  const cont = {};
  mapa.forEach(k => { const s = statusK(k); cont[s] = (cont[s] || 0) + 1; });
  const cor = {livre: 'var(--livre)', aguardando_pagamento: 'var(--aguard)', confirmada: 'var(--conf)', checkin: 'var(--chk)', bloqueado: 'var(--bloq)'};
  $('chips').innerHTML = Object.keys(cor).map(s => `<span class="chip"><i style="background:${cor[s]}"></i>${ROTULO[s]}: <b>${cont[s] || 0}</b></span>`).join('');
  const comReserva = mapa.filter(k => k.reserva);
  $('lista').innerHTML = comReserva.length ? comReserva.map(k => `<tr data-n="${k.n}">
      <td class="n">${k.n}</td><td>${esc(k.reserva.nome)}<br><small style="color:var(--mute)">${esc(k.reserva.codigo)} · ${k.reserva.origem === 'site' ? 'site' : 'balcão'}</small><br><span class="st mob ${k.reserva.status}">${ROTULO[k.reserva.status]}</span></td>
      <td class="col-st"><span class="st ${k.reserva.status}">${ROTULO[k.reserva.status]}</span></td>
      <td>${k.reserva.status === 'confirmada' && dia === eu.hoje ? `<button class="btn ok" data-checkin="${k.reserva.id}" type="button">Check-in</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="4" class="vazio">Nenhuma reserva neste dia.</td></tr>';
  if (selN) abrir(selN); else painelResumo();
}

svg.addEventListener('click', e => { const g = e.target.closest('.k'); if (g) abrir(+g.dataset.n); });
svg.addEventListener('keydown', e => { const g = e.target.closest('.k'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); abrir(+g.dataset.n); } });
$('lista').addEventListener('click', e => {
  const b = e.target.closest('[data-checkin]');
  if (b) { e.stopPropagation(); ocupado(b, () => checkin(b.dataset.checkin)); return; }
  const tr = e.target.closest('tr[data-n]');
  if (tr) abrir(+tr.dataset.n);
});

function painelResumo() {
  $('painel').innerHTML = `<h2>${dia === eu.hoje ? 'Hoje' : dataBR(dia)}</h2>
    <p style="color:var(--mute)">Toque num quiosque para ver a reserva, fazer o check-in ou reservar no balcão.</p>
    <ul style="padding-left:18px;color:var(--mute);font-size:14px">
      <li><b style="color:var(--livre)">Azul com fundo branco</b>: livre</li>
      <li><b style="color:#a07400">Amarelo</b>: aguardando pagamento (segura por 15 min)</li>
      <li><b style="color:var(--conf)">Azul escuro</b>: confirmada (paga)</li>
      <li><b style="color:var(--chk)">Verde</b>: check-in feito</li>
      <li><b style="color:#6b7688">Cinza</b>: bloqueado</li></ul>`;
}

async function checkin(id) {
  await rpc('caixa_checkin', {p_reserva: id});
  toast('<b>Check-in feito</b>', '', 2500);
  await carregarMapa();
}

// ---------- painel do quiosque ----------
async function abrir(n) {
  selN = n;
  svg.querySelectorAll('.k').forEach(g => g.classList.toggle('sel', +g.dataset.n === n));
  const k = mapa.find(x => x.n === n);
  if (!k) return;
  if (matchMedia('(max-width: 980px)').matches) setTimeout(() => $('painel').scrollIntoView({behavior: 'smooth', block: 'start'}), 50);
  if (k.reserva) return abrirReserva(k.reserva.id);
  const p = $('painel');
  const admin = eu.papel === 'admin';
  if (k.bloqueio || !k.ativo) {
    p.innerHTML = `<h2>Quiosque ${n} <span class="st bloqueado">Bloqueado</span></h2>
      <p>${k.bloqueio ? `${esc(k.bloqueio.motivo)}${k.bloqueio.todos ? ' (todos os quiosques)' : ''}<br><small>${dataBR(k.bloqueio.data_inicio)} a ${dataBR(k.bloqueio.data_fim)}</small>` : 'Quiosque desativado na administração.'}</p>
      ${admin && k.bloqueio ? `<button class="btn line" id="desbloq" type="button">Remover bloqueio</button>` : ''}`;
    $('desbloq')?.addEventListener('click', ev => ocupado(ev.target, async () => {
      if (!confirm('Remover este bloqueio?' + (k.bloqueio.todos ? ' Ele vale para todos os quiosques.' : ''))) return;
      await rpc('admin_remover_bloqueio', {p_id: k.bloqueio.id});
      toast('Bloqueio removido.', 'info', 2500);
      carregarMapa();
    }));
    return;
  }
  const passado = dia < eu.hoje;
  p.innerHTML = `<h2>Quiosque ${n} <span class="st livre">Livre</span></h2>
    ${passado ? '<p style="color:var(--mute)">Data passada.</p>' : `
    <h3 style="font-size:18px;margin:14px 0 8px">Reserva no balcão / telefone</h3>
    <form class="form" id="fBalcao">
      <label class="full">Nome do cliente<input id="bNome" required maxlength="100" autocomplete="off"></label>
      <label>WhatsApp<input id="bTel" type="tel" inputmode="tel" required placeholder="(11) 99999-9999" autocomplete="off"></label>
      <label>E-mail <small>(opcional)</small><input id="bEmail" type="email" autocomplete="off"></label>
      <label>Pescador 1<input id="bP1" maxlength="80" autocomplete="off"></label>
      <label>Pescador 2<input id="bP2" maxlength="80" autocomplete="off"></label>
      <label class="full">Observações<input id="bObs" maxlength="500" autocomplete="off"></label>
      <div class="full"><p style="margin:4px 0;font-weight:500;font-size:14px">Pagamento recebido no local</p>
        <div class="pgto">
          <label><input type="radio" name="bPg" value="dinheiro" required> Dinheiro</label>
          <label><input type="radio" name="bPg" value="pix"> Pix</label>
          <label><input type="radio" name="bPg" value="cartao"> Cartão</label>
        </div></div>
      <button class="btn or big full" type="submit">Confirmar reserva do Quiosque ${n}</button>
    </form>
    ${admin ? `<details style="margin-top:16px"><summary style="cursor:pointer;font-weight:500">Bloquear este quiosque nesta data</summary>
      <form id="fBloq" style="display:grid;gap:8px;margin-top:8px"><input id="blMotivo" placeholder="Motivo (manutenção, torneio...)" required>
      <button class="btn line" type="submit">Bloquear o Quiosque ${n} em ${dataBR(dia)}</button></form></details>` : ''}`}`;
  $('fBalcao')?.addEventListener('submit', ev => {
    ev.preventDefault();
    const pg = ev.target.querySelector('[name=bPg]:checked');
    if (!$('bNome').value.trim() || !$('bTel').value.trim()) { toast('Preencha nome e WhatsApp.', 'err'); return; }
    if (!pg) { toast('Escolha como o cliente pagou.', 'err'); return; }
    ocupado(ev.submitter, async () => {
      const r = await rpc('caixa_reserva_balcao', {p_quiosque: n, p_data: dia, p_nome: $('bNome').value, p_telefone: $('bTel').value,
        p_email: $('bEmail').value, p_pescadores: [$('bP1').value, $('bP2').value], p_obs: $('bObs').value, p_metodo: pg.value});
      toast(`<b>Reserva ${esc(r.codigo)} confirmada</b>Quiosque ${n} · ${dataBR(dia)}`, '', 5000);
      await carregarMapa();
    });
  });
  $('fBloq')?.addEventListener('submit', ev => {
    ev.preventDefault();
    ocupado(ev.submitter, async () => {
      await rpc('admin_bloquear', {p_quiosque: n, p_inicio: dia, p_fim: dia, p_motivo: $('blMotivo').value});
      toast(`Quiosque ${n} bloqueado em ${dataBR(dia)}.`, 'info', 3000);
      await carregarMapa();
    });
  });
}

async function abrirReserva(id) {
  const p = $('painel');
  let r;
  try { r = await rpc('caixa_reserva', {p_reserva: id}); } catch (e) { p.innerHTML = `<p class="erro">${esc(e.message)}</p>`; return; }
  const admin = eu.papel === 'admin';
  const ativa = ['aguardando_pagamento', 'confirmada', 'checkin'].includes(r.status);
  const noPrazo = new Date(r.prazo_cancelamento) >= new Date();
  const podeCancelar = ativa && (admin || (noPrazo && r.status !== 'checkin'));
  const wa = /^\d{10,11}$/.test(r.cliente.telefone) ? `https://wa.me/55${r.cliente.telefone}?text=${encodeURIComponent(`Olá, ${r.cliente.nome.split(' ')[0]}! Aqui é do Pesqueiro Santa Rita Gigantes, sobre a sua reserva ${r.codigo} (Quiosque ${r.quiosque}, ${dataBR(r.data)}).`)}` : null;
  p.innerHTML = `
    <h2>Quiosque ${r.quiosque} <span class="st ${r.status}">${ROTULO[r.status]}</span></h2>
    <p class="cod">${esc(r.codigo)}</p>
    ${r.status === 'confirmada' && r.data === eu.hoje ? `<div class="acoes"><button class="btn ok big" id="pCheckin" type="button">✓ Fazer check-in</button></div>` : ''}
    ${r.status === 'aguardando_pagamento' ? `<p style="background:#fff1c2;border-radius:10px;padding:8px 12px">Aguardando o Pix até ${hora(r.expira_em)}. Se não pagar, o quiosque é liberado sozinho.</p>` : ''}
    <dl>
      <dt>Cliente</dt><dd>${esc(r.cliente.nome)}${r.cliente.reservas > 1 ? ` <small style="color:var(--mute)">(${r.cliente.reservas} reservas)</small>` : ''}</dd>
      <dt>WhatsApp</dt><dd>${esc(tel(r.cliente.telefone))}</dd>
      ${r.cliente.email ? `<dt>E-mail</dt><dd>${esc(r.cliente.email)}</dd>` : ''}
      <dt>Data</dt><dd>${dataBR(r.data, {weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric'})}</dd>
      <dt>Pescadores</dt><dd>${r.pescadores.length ? r.pescadores.map(esc).join(', ') : '<span style="color:var(--mute)">não informados</span>'}</dd>
      ${r.obs ? `<dt>Observações</dt><dd>${esc(r.obs)}</dd>` : ''}
      <dt>Origem</dt><dd>${r.origem === 'site' ? 'Site' : 'Balcão / telefone'}</dd>
      <dt>Pagamento</dt><dd>${r.pagamentos.map(pg => `${brl(pg.valor_centavos)} · ${METODO[pg.metodo]} · ${PG_ST[pg.status]}${pg.gateway_id ? ` <small style="color:var(--mute)">(${esc(pg.gateway)} ${esc(pg.gateway_id)})</small>` : ''}`).join('<br>') || '—'}</dd>
      <dt>Cancelamento</dt><dd>${noPrazo ? 'cliente pode cancelar até ' + hora(r.prazo_cancelamento) : 'prazo encerrado em ' + hora(r.prazo_cancelamento)}</dd>
      ${r.motivo_cancelamento ? `<dt>Motivo</dt><dd>${esc(r.motivo_cancelamento)}</dd>` : ''}
    </dl>
    <div class="acoes">
      <div class="linha">
        ${wa ? `<a class="btn wa" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
        ${r.status === 'checkin' ? '<button class="btn line" id="pDesfazer" type="button">Desfazer check-in</button>' : ''}
        ${podeCancelar ? `<button class="btn red" id="pCancelar" type="button">Cancelar reserva</button>` : ''}
      </div>
      ${ativa && !podeCancelar ? '<p style="font-size:13px;color:var(--mute);margin:0">Fora do prazo: só o administrador pode cancelar.</p>' : ''}
      ${admin && !r.cliente.anonimizado ? '<button class="btn line" id="pAnon" type="button" style="font-size:14px;min-height:40px">Excluir dados do cliente (LGPD)</button>' : ''}
    </div>
    <h3 style="font-size:16px">Histórico</h3>
    <ul class="hist">${r.historico.map(h => `<li>${hora(h.quando)} · ${esc(ACAO[h.acao] || h.acao)}${h.quem ? ' · ' + esc(h.quem) : h.origem === 'site' ? ' · cliente (site)' : h.origem === 'gateway' ? ' · gateway' : ''}${h.detalhes?.motivo ? ` <i>"${esc(h.detalhes.motivo)}"</i>` : ''}</li>`).join('')}</ul>`;
  $('pCheckin')?.addEventListener('click', ev => ocupado(ev.target, () => checkin(r.id)));
  $('pDesfazer')?.addEventListener('click', ev => ocupado(ev.target, async () => {
    await rpc('caixa_desfazer_checkin', {p_reserva: r.id}); await carregarMapa();
  }));
  $('pCancelar')?.addEventListener('click', () => dialogoCancelar(r, noPrazo));
  $('pAnon')?.addEventListener('click', ev => ocupado(ev.target, async () => {
    if (!confirm(`Apagar nome, telefone e e-mail de ${r.cliente.nome}? As reservas ficam no histórico sem identificação. Não dá para desfazer.`)) return;
    await rpc('admin_anonimizar_cliente', {p_cliente: r.cliente.id});
    toast('Dados do cliente excluídos.', 'info', 3000);
    await carregarMapa();
  }));
}

function dialogoCancelar(r, noPrazo) {
  const pago = r.pagamentos.find(p => p.status === 'pago');
  const d = document.createElement('div');
  d.className = 'dlg';
  d.innerHTML = `<form class="card" style="display:grid;gap:12px">
    <h3>Cancelar a reserva ${esc(r.codigo)}?</h3>
    <p style="margin:0">Quiosque ${r.quiosque} · ${dataBR(r.data)} · ${esc(r.cliente.nome)}</p>
    ${!noPrazo ? '<p style="margin:0;background:#fde8e6;border-radius:10px;padding:8px 12px"><b>Fora do prazo de cancelamento.</b> Use só em caso excepcional (ex.: pesqueiro fechado).</p>' : ''}
    <p style="margin:0">${pago ? (pago.gateway === 'balcao' ? `Pago no balcão (${METODO[pago.metodo]}): devolva <b>${brl(pago.valor_centavos)}</b> ao cliente e registre na Administração.` : `O reembolso de <b>${brl(pago.valor_centavos)}</b> será feito pelo gateway.`) : 'Sem pagamento a devolver.'}</p>
    <label>Motivo (obrigatório)<textarea id="cMotivo" required maxlength="300"></textarea></label>
    <div class="acoes linha" style="display:flex;gap:10px"><button type="button" class="btn line" id="cVoltar">Voltar</button><button class="btn red" type="submit" style="flex:1">Cancelar reserva</button></div>
  </form>`;
  document.body.append(d);
  d.querySelector('#cMotivo').focus();
  d.querySelector('#cVoltar').onclick = () => d.remove();
  d.querySelector('form').onsubmit = ev => {
    ev.preventDefault();
    ocupado(ev.submitter, async () => {
      const x = await api('POST', '/caixa/cancelar', {reserva_id: r.id, motivo: d.querySelector('#cMotivo').value});
      d.remove();
      toast(`<b>Reserva ${esc(x.codigo)} cancelada</b>${{reembolsado: 'Reembolso feito.', pendente: 'Reembolso pendente: veja na Administração.', devolver_no_caixa: 'Devolva o valor ao cliente no caixa.', sem_pagamento: ''}[x.reembolso]}`, 'info', 7000);
      await carregarMapa();
    });
  };
}

// ---------- busca ----------
let tBusca = null;
$('busca').addEventListener('input', () => {
  clearTimeout(tBusca);
  const q = $('busca').value.trim();
  if (q.length < 2) { $('resultados').hidden = true; return; }
  tBusca = setTimeout(async () => {
    try {
      const rs = await rpc('caixa_buscar', {p_q: q});
      $('resultados').innerHTML = rs.length ? rs.map(r => `<button type="button" data-id="${r.id}" data-data="${r.data}" data-n="${r.quiosque}">
          <b>${esc(r.nome)}</b> · ${esc(r.codigo)}<br><small>${dataBR(r.data)} · Quiosque ${r.quiosque} · ${ROTULO[r.status]} · ${esc(tel(r.telefone))}</small></button>`).join('')
        : '<p class="vazio" style="padding:14px">Nada encontrado.</p>';
      $('resultados').hidden = false;
    } catch (e) { toast(esc(e.message), 'err'); }
  }, 300);
});
$('resultados').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  $('resultados').hidden = true;
  $('busca').value = '';
  dia = b.dataset.data; $('data').value = dia;
  await carregarMapa();
  selN = +b.dataset.n;
  svg.querySelectorAll('.k').forEach(g => g.classList.toggle('sel', +g.dataset.n === selN));
  abrirReserva(b.dataset.id);
});
document.addEventListener('click', e => { if (!e.target.closest('.busca')) $('resultados').hidden = true; });

// ---------- demonstração: uma reserva "chega do site" ----------
const NOMES_DEMO = ['Rafael Moura', 'Bruno Teixeira', 'Gustavo Prado', 'Cláudio Nunes', 'Sérgio Matos', 'Diego Campos', 'Renata Lopes', 'André Faria'];
$('simSite').onclick = ev => ocupado(ev.currentTarget, async () => {
  const d = dia >= eu.hoje ? dia : eu.hoje;
  const livres = (d === dia ? mapa : await rpc('caixa_mapa', {p_data: d})).filter(k => statusK(k) === 'livre');
  if (!livres.length) throw new Error('Não há quiosque livre neste dia. Escolha outra data.');
  const k = livres[Math.floor(Math.random() * livres.length)];
  const nome = NOMES_DEMO[Math.floor(Math.random() * NOMES_DEMO.length)];
  const tel = '119' + String(Math.floor(10000000 + Math.random() * 89999999));
  const r = await api('POST', '/reservas', {quiosque: k.n, data: d, nome, telefone: tel, email: nome.split(' ')[0].toLowerCase() + '@exemplo.com',
    pescadores: [nome.split(' ')[0], 'Amigo'], obs: '', consentimento: true, site: ''});
  await api('POST', '/simulador/pagar', {codigo: r.codigo, telefone: tel});
  await checarNovidades();
});

// ---------- alertas de reserva paga no site ----------
async function checarNovidades() {
  if (!desde) return;
  try {
    const novas = await rpc('caixa_novidades', {p_desde: desde});
    if (!novas.length) return;
    desde = novas[novas.length - 1].confirmada_em;
    bip();
    novas.forEach(r => toast(`<b>Nova reserva paga no site!</b>Quiosque ${r.quiosque} · ${dataBR(r.data)} · ${esc(r.nome)}<br><small>${esc(r.codigo)} · toque para abrir</small>`, '', 0)
      .addEventListener('click', async () => { dia = r.data; $('data').value = r.data; await carregarMapa(); selN = r.quiosque; abrirReserva(r.id); }));
    document.title = `(${novas.length}) Nova reserva · Caixa`;
    setTimeout(() => { document.title = 'Caixa · Lago VIP · Santa Rita Gigantes'; }, 15000);
    await carregarMapa();
    novas.filter(r => r.data === dia).forEach(r => svg.querySelector(`.k[data-n="${r.quiosque}"]`)?.classList.add('novo'));
  } catch (e) { /* tenta de novo */ }
}
let tRecarga = null;
function ouvirNovidades() {
  // Realtime avisa na hora; a checagem a cada 15 s garante o alerta mesmo se a conexão cair.
  if (C.REALTIME) {
    sb.channel('reservas').on('postgres_changes', {event: '*', schema: 'public', table: 'reservas'}, () => {
      clearTimeout(tRecarga);
      tRecarga = setTimeout(() => { checarNovidades(); if (!$('abaCaixa').hidden) carregarMapa(); }, 400);
    }).subscribe();
  }
  setInterval(checarNovidades, C.POLL_MS || 15000);
  setInterval(() => { if (!$('abaCaixa').hidden && !document.querySelector('.dlg') && !document.activeElement?.closest('form')) carregarMapa(); }, 60000);
}

// ---------- administração ----------
async function carregarAdmin() {
  const box = $('adm');
  let a;
  try { a = await rpc('admin_painel'); } catch (e) { box.innerHTML = `<p class="erro">${esc(e.message)}</p>`; return; }
  const c = a.config;
  box.innerHTML = `
  <section class="card"><h3>Valor e regras</h3>
    <form id="fCfg" class="form">
      <label>Valor do quiosque (R$)<input id="cfValor" type="number" min="1" step="0.01" value="${(c.valor_centavos / 100).toFixed(2)}" required></label>
      <label>Antecedência máxima (dias)<input id="cfAnt" type="number" min="0" max="365" value="${c.antecedencia_max_dias}" required></label>
      <label>Quiosques por cliente/dia<input id="cfLim" type="number" min="1" max="30" value="${c.limite_por_cliente_dia}" required></label>
      <label>Minutos para pagar o Pix<input id="cfMin" type="number" min="5" max="120" value="${c.minutos_espera_pagamento}" required></label>
      <label>Site vende para hoje até<input id="cfHoje" type="time" value="${String(c.venda_hoje_ate).slice(0, 5)}" required></label>
      <label>Prazo de cancelamento<input value="${c.prazo_cancelamento_dias} dias antes, 23h59" disabled></label>
      <button class="btn full" type="submit">Salvar</button>
    </form></section>

  <section class="card"><h3>Reembolsos pendentes</h3>
    ${a.reembolsos_pendentes.length ? `<table><tr><th>Reserva</th><th>Cliente</th><th>Valor</th><th></th></tr>${a.reembolsos_pendentes.map(p => `<tr>
      <td>${esc(p.codigo)}<br><small>${dataBR(p.data)} · Q${p.quiosque}</small></td><td>${esc(p.nome)}<br><small>${esc(tel(p.telefone))}</small></td>
      <td>${brl(p.valor_centavos)}<br><small>${METODO[p.metodo]} · ${esc(p.gateway)}</small></td>
      <td><button class="btn line" data-reemb="${p.pagamento_id}" type="button">${p.gateway === 'balcao' ? 'Devolvido no caixa' : 'Reembolsar'}</button></td></tr>`).join('')}</table>`
      : '<p class="vazio">Nenhum reembolso pendente.</p>'}
  </section>

  <section class="card"><h3>Bloqueios (manutenção, torneios, eventos)</h3>
    <form id="fBl" class="form">
      <label>Quiosque<select id="blQ"><option value="">Todos os quiosques</option>${a.quiosques.map(q => `<option>${q.numero}</option>`).join('')}</select></label>
      <label>Motivo<input id="blM" required placeholder="Ex.: Torneio de pesca"></label>
      <label>De<input id="blI" type="date" required value="${eu.hoje}"></label>
      <label>Até<input id="blF" type="date" required value="${eu.hoje}"></label>
      <button class="btn full" type="submit">Bloquear</button>
    </form>
    ${a.bloqueios.length ? `<table style="margin-top:10px">${a.bloqueios.map(b => `<tr><td>${b.quiosque ? 'Quiosque ' + b.quiosque : '<b>Todos</b>'}</td>
      <td>${dataBR(b.data_inicio)}${b.data_fim !== b.data_inicio ? ' a ' + dataBR(b.data_fim) : ''}</td><td>${esc(b.motivo)}</td>
      <td><button class="btn line" data-desbl="${b.id}" type="button" style="min-height:36px">Remover</button></td></tr>`).join('')}</table>` : '<p class="vazio">Nenhum bloqueio futuro.</p>'}
  </section>

  <section class="card"><h3>Quiosques ativos</h3>
    <p style="margin:0 0 8px;font-size:14px;color:var(--mute)">Toque para ativar ou desativar (ex.: quiosque em reforma).</p>
    <div class="qgrid">${a.quiosques.map(q => `<button type="button" class="${q.ativo ? '' : 'off'}" data-q="${q.numero}" data-ativo="${q.ativo}">${q.numero}</button>`).join('')}</div>
  </section>

  <section class="card"><h3>Funcionários</h3>
    <table>${a.funcionarios.map(f => `<tr><td><b>${esc(f.nome)}</b><br><small>${esc(f.email)}</small></td><td>${f.papel === 'admin' ? 'Administrador' : 'Caixa'}</td>
      <td>${f.ativo ? 'Ativo' : '<span style="color:var(--red)">Inativo</span>'}</td>
      <td>${f.user_id !== eu.user_id ? `<button class="btn line" style="min-height:36px" data-func="${f.user_id}" data-ativo="${f.ativo}" type="button">${f.ativo ? 'Desativar' : 'Reativar'}</button>` : '<small>você</small>'}</td></tr>`).join('')}</table>
    <form id="fFunc" class="form" style="margin-top:12px">
      <label>Nome<input id="fuN" required maxlength="80"></label>
      <label>E-mail (login)<input id="fuE" type="email" required></label>
      <label>Senha inicial<input id="fuS" type="text" required minlength="8" autocomplete="off"></label>
      <label>Perfil<select id="fuP"><option value="caixa">Caixa</option><option value="admin">Administrador</option></select></label>
      <button class="btn full" type="submit">Adicionar funcionário</button>
    </form>
  </section>

  <section class="card"><h3>Relatórios</h3>
    <p style="color:var(--mute)">Fase 2: reservas por dia/mês, ocupação por quiosque, faturamento, reembolsos, site x caixa e exportação para Excel/CSV.</p>
  </section>`;

  $('fCfg').onsubmit = ev => { ev.preventDefault(); ocupado(ev.submitter, async () => {
    await rpc('admin_configurar', {p_valor_centavos: Math.round(+$('cfValor').value * 100), p_antecedencia: +$('cfAnt').value,
      p_limite: +$('cfLim').value, p_minutos: +$('cfMin').value, p_venda_hoje_ate: $('cfHoje').value});
    toast('Configuração salva.', 'info', 2500);
  }); };
  $('fBl').onsubmit = ev => { ev.preventDefault(); ocupado(ev.submitter, async () => {
    const r = await rpc('admin_bloquear', {p_quiosque: $('blQ').value ? +$('blQ').value : null, p_inicio: $('blI').value, p_fim: $('blF').value, p_motivo: $('blM').value});
    toast(`Bloqueio criado.${r.reservas_afetadas ? ` <b>Atenção: ${r.reservas_afetadas} reserva(s) ativa(s) no período</b>: cancele e reembolse se for o caso.` : ''}`, r.reservas_afetadas ? 'err' : 'info', r.reservas_afetadas ? 0 : 3000);
    carregarAdmin();
  }); };
  $('fFunc').onsubmit = ev => { ev.preventDefault(); ocupado(ev.submitter, async () => {
    await api('POST', '/admin/funcionarios', {nome: $('fuN').value, email: $('fuE').value, senha: $('fuS').value, papel: $('fuP').value});
    toast('Funcionário adicionado. Passe o e-mail e a senha para ele.', 'info', 4000);
    carregarAdmin();
  }); };
  box.onclick = e => {
    const b = e.target.closest('button[data-reemb],button[data-desbl],button[data-q],button[data-func]');
    if (!b) return;
    ocupado(b, async () => {
      if (b.dataset.reemb) {
        await api('POST', '/admin/reembolsar', {pagamento_id: b.dataset.reemb});
        toast('Reembolso registrado.', 'info', 2500);
      } else if (b.dataset.desbl) {
        await rpc('admin_remover_bloqueio', {p_id: b.dataset.desbl});
      } else if (b.dataset.q) {
        await rpc('admin_quiosque', {p_numero: +b.dataset.q, p_ativo: b.dataset.ativo !== 'true', p_obs: null});
      } else if (b.dataset.func) {
        await api('PATCH', '/admin/funcionarios', {user_id: b.dataset.func, ativo: b.dataset.ativo !== 'true'});
      }
      carregarAdmin();
    });
  };
}

// ---------- início ----------
sb.auth.getSession().then(async ({data}) => {
  if (data.session) return iniciar();
  if (C.DEMO) {   // demonstração: sem tela de login, entra direto como gerente
    const {error} = await sb.auth.signInWithPassword({email: 'admin@local.test', password: 'demo1234'});
    return error ? window.falhaAbrir?.() : iniciar();
  }
  $('preparando')?.remove();
  $('telaLogin').hidden = false;
  if (C.SUPABASE_URL.includes('SEU-PROJETO')) $('lErro').textContent = 'Sistema ainda não configurado: preencha sistema/config.js (veja o README).';
}).catch(() => C.DEMO ? window.falhaAbrir?.() : ($('telaLogin').hidden = false));
}
