// E-mails para o cliente via Resend (https://resend.com). Sem RESEND_API_KEY, só registra no log.
import { brl, dataHora, dataPorExtenso } from './util.ts';

type Dados = {
  codigo: string; quiosque: number; data: string; prazo_cancelamento: string;
  valor_centavos: number; nome: string; email: string | null;
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const CONTATO = 'WhatsApp (11) 99348-0155 · Rod. Benevenuto Moretto, km 6,5, Bragança Paulista/SP';

function moldura(titulo: string, corpo: string) {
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

const linha = (k: string, v: string) =>
  `<tr><td style="padding:6px 12px 6px 0;color:#4a5a74">${k}</td><td style="padding:6px 0;font-weight:bold">${v}</td></tr>`;

export function emailConfirmacao(d: Dados, urlConsulta: string) {
  const prazoPassou = new Date(d.prazo_cancelamento) < new Date();
  return {
    assunto: `Reserva confirmada: Quiosque ${d.quiosque} em ${new Date(d.data + 'T12:00:00Z').toLocaleDateString('pt-BR', { timeZone: 'UTC' })}`,
    html: moldura('Reserva confirmada!', `
      <p>Olá, ${esc(d.nome.split(' ')[0])}! Seu quiosque no Lago VIP está garantido o dia todo, das 7h às 18h.</p>
      <table style="border-collapse:collapse;margin:12px 0">
        ${linha('Código', `<span style="font-size:20px;color:#f2591f">${esc(d.codigo)}</span>`)}
        ${linha('Quiosque', String(d.quiosque))}
        ${linha('Data', esc(dataPorExtenso(d.data)))}
        ${linha('Valor pago', brl(d.valor_centavos) + ' (quiosque + pesca de 2 pescadores)')}
        ${linha('Cancelamento', prazoPassou ? 'sem cancelamento (reserva feita dentro do prazo de 3 dias)' : 'com reembolso integral até ' + esc(dataHora(d.prazo_cancelamento)))}
      </table>
      <p>Apresente o código no caixa ao chegar. Para consultar ou cancelar: <a href="${esc(urlConsulta)}">${esc(urlConsulta)}</a> (código + WhatsApp).</p>
      <p style="font-size:13px;color:#4a5a74">Depois do prazo de cancelamento não há cancelamento nem reembolso. O quiosque fica reservado para você o dia todo, mesmo se chegar mais tarde.</p>`),
  };
}

export function emailCancelamento(d: Dados, reembolsado: boolean) {
  return {
    assunto: `Reserva ${d.codigo} cancelada`,
    html: moldura('Reserva cancelada', `
      <p>Olá, ${esc(d.nome.split(' ')[0])}. A reserva <b>${esc(d.codigo)}</b> (Quiosque ${d.quiosque}, ${esc(dataPorExtenso(d.data))}) foi cancelada.</p>
      <p>${reembolsado ? `O reembolso de <b>${brl(d.valor_centavos)}</b> foi solicitado e volta pela mesma forma de pagamento.` : 'Se houver valor a devolver, a equipe vai falar com você.'}</p>`),
  };
}

export function emailPagamentoDevolvido(d: Dados) {
  return {
    assunto: `Pagamento devolvido: reserva ${d.codigo}`,
    html: moldura('Seu pagamento foi devolvido', `
      <p>Olá, ${esc(d.nome.split(' ')[0])}. O pagamento chegou depois do prazo de 15 minutos e o Quiosque ${d.quiosque} já tinha sido reservado por outra pessoa.</p>
      <p>Devolvemos <b>${brl(d.valor_centavos)}</b> integralmente. Escolha outro quiosque no site ou fale com a gente.</p>`),
  };
}

export async function enviarEmail(para: string | null, msg: { assunto: string; html: string }) {
  const chave = Deno.env.get('RESEND_API_KEY');
  if (!para) return;
  if (!chave) { console.log(`[email desligado] ${para}: ${msg.assunto}`); return; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: Deno.env.get('EMAIL_FROM') ?? 'Santa Rita Gigantes <onboarding@resend.dev>',
      to: [para], subject: msg.assunto, html: msg.html,
      reply_to: Deno.env.get('EMAIL_REPLY_TO') ?? undefined,
    }),
  });
  if (!r.ok) console.error('Falha ao enviar e-mail', r.status, await r.text());
}
