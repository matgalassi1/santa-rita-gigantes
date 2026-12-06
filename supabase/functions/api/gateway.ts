// Adaptadores de gateway de pagamento. Para trocar o simulado por um real (Mercado Pago, Asaas...),
// implemente a interface Gateway e registre em `gateways`. Nada mais na API muda.
import QRCode from 'npm:qrcode@1.5.4';

export type Cobranca = {
  gateway_id: string;
  copia_cola: string;
  qr_svg?: string;            // simulado
  qr_png_base64?: string;     // gateways reais costumam devolver PNG em base64
  expira_em: string;
};

export type EventoPagamento = {
  evento_id: string;          // ID único do evento (idempotência)
  gateway_id: string;         // ID da transação
  status: 'pago' | 'falhou';
  valor_centavos: number;
  payload: unknown;
};

export interface Gateway {
  nome: string;
  criarPix(r: { id: string; codigo: string; valor_centavos: number; expira_em: string; nome: string; email: string }): Promise<Cobranca>;
  reembolsar(gateway_id: string, valor_centavos: number): Promise<void>;
  /** Valida a assinatura e lê o evento. Lança AssinaturaInvalida se não for do gateway. Retorna null para eventos que não interessam. */
  lerWebhook(req: Request, corpo: string): Promise<EventoPagamento | null>;
}

export class AssinaturaInvalida extends Error {}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

export async function hmacHex(segredo: string, msg: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

// Comparação em tempo constante
export function iguais(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * Gateway SIMULADO para demonstração. Funciona como um gateway real:
 * gera a cobrança Pix, e o "pagamento" chega por um webhook assinado com HMAC-SHA256
 * (cabeçalhos x-simulado-ts e x-simulado-assinatura = HMAC(segredo, `${ts}.${corpo}`)).
 */
export class GatewaySimulado implements Gateway {
  nome = 'simulado';
  constructor(private segredo: string) {
    if (!segredo || segredo.length < 16) throw new Error('SIMULADO_WEBHOOK_SECRET precisa de 16+ caracteres');
  }

  async criarPix(r: { codigo: string; valor_centavos: number; expira_em: string }): Promise<Cobranca> {
    const gateway_id = 'sim_' + crypto.randomUUID().replaceAll('-', '').slice(0, 20);
    const valor = (r.valor_centavos / 100).toFixed(2);
    // Ocupa o lugar do "copia e cola" do Pix, mas não paga nada: é só para a demonstração
    const copia_cola = `PIX-SIMULADO|SANTA RITA GIGANTES|${r.codigo}|R$ ${valor.replace('.', ',')}|${gateway_id}`;
    const qr_svg = await QRCode.toString(copia_cola, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return { gateway_id, copia_cola, qr_svg, expira_em: r.expira_em };
  }

  async reembolsar(_gateway_id: string, _valor: number) {
    // No simulado o reembolso sempre dá certo
  }

  async assinar(corpo: string, ts = Math.floor(Date.now() / 1000)) {
    return { ts: String(ts), assinatura: await hmacHex(this.segredo, `${ts}.${corpo}`) };
  }

  async lerWebhook(req: Request, corpo: string): Promise<EventoPagamento | null> {
    const ts = req.headers.get('x-simulado-ts') ?? '';
    const assinatura = req.headers.get('x-simulado-assinatura') ?? '';
    if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) throw new AssinaturaInvalida('timestamp');
    if (!iguais(await hmacHex(this.segredo, `${ts}.${corpo}`), assinatura)) throw new AssinaturaInvalida('assinatura');
    const ev = JSON.parse(corpo);
    if (ev.tipo !== 'pagamento') return null;
    return { evento_id: ev.id, gateway_id: ev.gateway_id, status: ev.status, valor_centavos: ev.valor_centavos, payload: ev };
  }
}
