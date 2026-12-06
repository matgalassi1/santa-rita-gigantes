// Utilidades sem dependência do banco (testadas em util_test.ts)

export const TZ = 'America/Sao_Paulo';

export function origensPermitidas(env: string | undefined) {
  return (env ?? 'https://matgalassi1.github.io,http://localhost:8000,http://127.0.0.1:8000')
    .split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
}

export function cors(origem: string | null, permitidas: string[]): Record<string, string> | null {
  if (!origem) return {};                         // chamada sem navegador (curl, gateway): sem CORS
  if (!permitidas.includes(origem)) return null;  // navegador de outro site: recusa
  return {
    'Access-Control-Allow-Origin': origem,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

// Erros de negócio vêm do SQL como "CODIGO|mensagem"
const HTTP: Record<string, number> = {
  QUIOSQUE_OCUPADO: 409, LIMITE_CLIENTE: 409, NAO_ENCONTRADA: 404, SEM_PERMISSAO: 403,
};
export function erroDeNegocio(msg: string | undefined) {
  const m = /^([A-Z_]+)\|(.+)$/s.exec(msg ?? '');
  if (!m) return null;
  return { status: HTTP[m[1]] ?? 422, erro: m[1], mensagem: m[2] };
}

export const dataValida = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T12:00:00Z'));

export const brl = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function dataPorExtenso(iso: string) {
  const d = new Date(iso + 'T12:00:00Z');
  return d.toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function dataHora(ts: string) {
  return new Date(ts).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export async function sha256(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export const texto = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : '';
