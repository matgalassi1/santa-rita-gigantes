// Configuração do sistema do caixa. Estas chaves são PÚBLICAS (a chave anon/publishable do Supabase
// só dá acesso ao que o RLS permite). Nunca coloque aqui a service_role nem chaves do gateway.
window.SRG = {
  SUPABASE_URL: 'https://SEU-PROJETO.supabase.co',
  SUPABASE_ANON_KEY: 'COLE-AQUI-A-CHAVE-ANON-OU-PUBLISHABLE',
  API_URL: 'https://SEU-PROJETO.supabase.co/functions/v1/api',
  REALTIME: true,
};
