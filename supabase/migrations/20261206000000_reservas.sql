-- Sistema de reservas dos quiosques do Lago VIP - Pesqueiro Santa Rita Gigantes
-- Fuso de negócio: America/Sao_Paulo. Valores em centavos.
-- Toda regra de negócio fica aqui (funções SQL), a Edge Function "api" só faz HTTP, gateway e e-mail.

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
  x      int not null,          -- posição no mapa (viewBox 1000 x 620, igual ao site)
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
  telefone        text not null unique,      -- só dígitos, DDD + número (10 ou 11)
  email           text,
  consentimento_em timestamptz,              -- aceite LGPD + política de cancelamento (site)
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
  expira_em          timestamptz,             -- só para aguardando_pagamento
  prazo_cancelamento timestamptz not null,    -- último instante em que o cliente pode cancelar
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
-- O índice único resolve a concorrência: a segunda transação recebe unique_violation.
create unique index reservas_um_ativo_por_quiosque_dia
  on reservas (quiosque, data)
  where status in ('aguardando_pagamento', 'confirmada', 'checkin');
create index reservas_data on reservas (data);
create index reservas_cliente on reservas (cliente_id);

create table pagamentos (
  id             uuid primary key default gen_random_uuid(),
  reserva_id     uuid not null references reservas (id),
  gateway        text not null,              -- simulado | mercadopago | ... | balcao
  gateway_id     text,                       -- ID da transação no gateway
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

-- Idempotência do webhook: o mesmo evento nunca é processado duas vezes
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
-- Funções auxiliares
------------------------------------------------------------------------------------------------

create function hoje_sp() returns date language sql stable
as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

-- Reserva para sábado 20 com prazo de 3 dias -> pode cancelar até quarta 17, 23:59:59 (horário de Brasília).
create function calc_prazo_cancelamento(p_data date) returns timestamptz language sql stable
as $$
  select ((p_data - c.prazo_cancelamento_dias) + time '23:59:59') at time zone 'America/Sao_Paulo'
  from configuracoes c where c.id = 1
$$;

-- Erros de negócio: "CODIGO|mensagem para o usuário". A API transforma em HTTP 4xx.
create function erro(p_codigo text, p_msg text) returns void language plpgsql
as $$ begin raise exception '%|%', p_codigo, p_msg using errcode = 'P0001'; end $$;

create function normalizar_telefone(p text) returns text language plpgsql immutable
as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(d) in (12, 13) and left(d, 2) = '55' then d := substr(d, 3); end if;
  if length(d) not in (10, 11) then
    perform erro('TELEFONE_INVALIDO', 'Informe o WhatsApp com DDD, ex.: (11) 99999-9999.');
  end if;
  return d;
end $$;

create function gerar_codigo() returns text language sql volatile
as $$
  -- sem 0/O/1/I/L para não confundir quem lê no balcão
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

-- Libera quiosques cujo prazo de pagamento passou. Chamado na criação de reservas, na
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

-- Situação de um quiosque numa data, do ponto de vista do público
create function quiosque_bloqueado(p_quiosque int, p_data date) returns boolean language sql stable
as $$
  select exists (select 1 from bloqueios b
                 where (b.quiosque is null or b.quiosque = p_quiosque)
                   and p_data between b.data_inicio and b.data_fim)
$$;

------------------------------------------------------------------------------------------------
-- Núcleo: criar reserva (site e balcão)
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
  if p_origem = 'site' and (v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    perform erro('EMAIL_INVALIDO', 'Informe um e-mail válido para receber a confirmação.');
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    perform erro('EMAIL_INVALIDO', 'E-mail inválido.');
  end if;
  if p_origem = 'site' and not coalesce(p_consentimento, false) then
    perform erro('CONSENTIMENTO', 'É preciso aceitar a política de cancelamento e o uso dos dados.');
  end if;
  if char_length(coalesce(p_obs, '')) > 500 then
    perform erro('OBS_LONGA', 'Observações com no máximo 500 caracteres.');
  end if;
  select coalesce(array_agg(left(btrim(x), 80)) filter (where btrim(x) <> ''), '{}') into pesc
  from unnest(coalesce(p_pescadores, '{}')) x;
  if cardinality(pesc) > 2 then
    perform erro('PESCADORES', 'Cada quiosque é para 2 pescadores.');
  end if;

  -- Datas
  if p_data is null or p_data < hoje then
    perform erro('DATA_INVALIDA', 'Escolha uma data de hoje em diante.');
  end if;
  if p_data > hoje + c.antecedencia_max_dias then
    perform erro('DATA_INVALIDA', format('Reservas com até %s dias de antecedência.', c.antecedencia_max_dias));
  end if;
  if p_origem = 'site' and p_data = hoje and (now() at time zone 'America/Sao_Paulo')::time > c.venda_hoje_ate then
    perform erro('DATA_INVALIDA', 'As reservas para hoje pelo site já encerraram. Fale com a gente no WhatsApp.');
  end if;

  -- Quiosque
  if not exists (select 1 from quiosques where numero = p_quiosque and ativo) then
    perform erro('QUIOSQUE_INDISPONIVEL', 'Este quiosque não está disponível.');
  end if;
  if quiosque_bloqueado(p_quiosque, p_data) then
    perform erro('QUIOSQUE_INDISPONIVEL', 'Este quiosque não está disponível nesta data.');
  end if;

  perform expirar_reservas();

  -- Limite por cliente: trava por telefone+data para que duas abas não passem juntas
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
      tentativa := tentativa + 1;      -- colisão de código: tenta outro
      if tentativa > 5 then raise; end if;
    end;
  end loop;

  perform registrar_log(case when p_origem = 'site' then 'site' else 'caixa' end, 'criada', r.id, p_usuario,
                        jsonb_build_object('quiosque', r.quiosque, 'data', r.data, 'status', r.status));
  return r;
end $$;

-- Site: cria a reserva "aguardando pagamento". A API em seguida cria a cobrança no gateway.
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

-- Se o gateway falhar ao criar a cobrança, solta o quiosque na hora
create function site_desfazer_reserva(p_reserva uuid) returns void language sql security definer set search_path = public
as $$
  update reservas set status = 'expirada' where id = p_reserva and status = 'aguardando_pagamento';
  insert into logs (origem, acao, reserva_id, detalhes) values ('sistema', 'expirada', p_reserva, '{"motivo":"falha ao criar cobrança"}');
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
    ok := true;                         -- mesmo que o prazo tenha passado por segundos: o quiosque ainda está segurado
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

-- Dados para o e-mail de confirmação/cancelamento (uso interno da API)
create function dados_email(p_reserva uuid) returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('codigo', r.codigo, 'quiosque', r.quiosque, 'data', r.data, 'status', r.status,
                            'prazo_cancelamento', r.prazo_cancelamento, 'valor_centavos', r.valor_centavos,
                            'nome', c.nome, 'email', c.email, 'telefone', c.telefone)
  from reservas r join clientes c on c.id = r.cliente_id where r.id = p_reserva
$$;

------------------------------------------------------------------------------------------------
-- Público: disponibilidade e consulta (sem expor dados de clientes)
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
  if not found then perform erro('NAO_ENCONTRADA', 'Reserva não encontrada. Confira o código e o WhatsApp.'); end if;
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

-- Cancelamento pelo cliente: só até o prazo. Retorna o pagamento a reembolsar (se houver).
create function site_cancelar_reserva(p_codigo text, p_telefone text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare r reservas; pg pagamentos;
begin
  r := _reserva_do_cliente(p_codigo, p_telefone);
  select * into r from reservas where id = r.id for update;
  if r.status not in ('confirmada', 'aguardando_pagamento') then
    perform erro('NAO_CANCELAVEL', 'Esta reserva não pode mais ser cancelada.');
  end if;
  if now() > r.prazo_cancelamento then
    perform erro('PRAZO_ENCERRADO', 'O prazo de cancelamento terminou em ' ||
      to_char(r.prazo_cancelamento at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI') ||
      '. Depois do prazo não há cancelamento nem reembolso.');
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

-- A API chama depois de pedir o reembolso ao gateway (ok=false mantém "reembolso_pendente" para tentar de novo)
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

-- Simulador de pagamento (demonstração): a cobrança pendente mais recente da reserva
create function simulador_cobranca(p_codigo text) returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('gateway_id', p.gateway_id, 'valor_centavos', p.valor_centavos)
  from pagamentos p join reservas r on r.id = p.reserva_id
  where r.codigo = upper(btrim(p_codigo)) and p.gateway = 'simulado'
  order by p.criado_em desc limit 1
$$;

------------------------------------------------------------------------------------------------
-- Caixa (funcionário logado). auth.uid() vem do JWT do Supabase Auth.
------------------------------------------------------------------------------------------------

create function _exigir_funcionario() returns uuid language plpgsql stable security definer set search_path = public
as $$
begin
  if not eh_funcionario() then perform erro('SEM_PERMISSAO', 'Acesso restrito aos funcionários.'); end if;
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
  if r.status <> 'confirmada' then perform erro('STATUS', 'Só dá para fazer check-in de reserva confirmada.'); end if;
  if r.data <> hoje_sp() then perform erro('DATA', 'O check-in só pode ser feito no dia da reserva.'); end if;
  update reservas set status = 'checkin', checkin_em = now(), checkin_por = u where id = p_reserva;
  perform registrar_log('caixa', 'checkin', p_reserva, u);
end $$;

create function caixa_desfazer_checkin(p_reserva uuid) returns void language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_funcionario();
begin
  update reservas set status = 'confirmada', checkin_em = null, checkin_por = null
  where id = p_reserva and status = 'checkin';
  if not found then perform erro('STATUS', 'Esta reserva não está com check-in.'); end if;
  perform registrar_log('caixa', 'checkin_desfeito', p_reserva, u);
end $$;

-- Balcão/telefone: reserva já confirmada e paga no local
create function caixa_reserva_balcao(
  p_quiosque int, p_data date, p_nome text, p_telefone text, p_email text,
  p_pescadores text[], p_obs text, p_metodo text
) returns jsonb language plpgsql security definer set search_path = public
as $$
declare u uuid := _exigir_funcionario(); r reservas;
begin
  if p_metodo not in ('dinheiro', 'pix', 'cartao') then
    perform erro('METODO', 'Forma de pagamento inválida.');
  end if;
  r := _nova_reserva(p_quiosque, p_data, p_nome, p_telefone, p_email, p_pescadores, p_obs, 'caixa', u, false);
  insert into pagamentos (reserva_id, gateway, metodo, valor_centavos, status, pago_em)
  values (r.id, 'balcao', p_metodo, r.valor_centavos, 'pago', now());
  return jsonb_build_object('id', r.id, 'codigo', r.codigo, 'prazo_cancelamento', r.prazo_cancelamento);
end $$;

create function caixa_buscar(p_q text) returns jsonb language plpgsql security definer set search_path = public
as $$
declare q text := btrim(coalesce(p_q, '')); dig text := regexp_replace(q, '\D', '', 'g');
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

-- Cancelamento pelo funcionário (a API chama com o usuário do JWT e depois faz o reembolso).
-- Caixa: só até o prazo do cliente. Admin: a qualquer momento, com motivo.
create function staff_cancelar(p_reserva uuid, p_usuario uuid, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare r reservas; v_papel text := papel_de(p_usuario);
begin
  if v_papel is null then perform erro('SEM_PERMISSAO', 'Acesso restrito aos funcionários.'); end if;
  if char_length(btrim(coalesce(p_motivo, ''))) < 3 then perform erro('MOTIVO', 'Informe o motivo do cancelamento.'); end if;
  select * into r from reservas where id = p_reserva for update;
  if not found then perform erro('NAO_ENCONTRADA', 'Reserva não encontrada.'); end if;
  if r.status not in ('aguardando_pagamento', 'confirmada', 'checkin') then
    perform erro('NAO_CANCELAVEL', 'Esta reserva já está encerrada.');
  end if;
  if v_papel <> 'admin' and (now() > r.prazo_cancelamento or r.status = 'checkin') then
    perform erro('SEM_PERMISSAO', 'Fora do prazo de cancelamento: só o administrador pode cancelar.');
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
  if p_fim < p_inicio then perform erro('DATA', 'A data final é antes da inicial.'); end if;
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

-- LGPD: apaga os dados pessoais e mantém as reservas (sem identificação) para o histórico financeiro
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

-- Chamado pela API (service_role) depois de validar que p_admin é administrador
create function admin_salvar_funcionario(p_admin uuid, p_user uuid, p_nome text, p_papel text, p_ativo boolean)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if papel_de(p_admin) is distinct from 'admin' then perform erro('SEM_PERMISSAO', 'Somente o administrador.'); end if;
  if p_admin = p_user and (p_ativo is false or p_papel = 'caixa') then
    perform erro('PROPRIO', 'Você não pode tirar o seu próprio acesso de administrador.');
  end if;
  insert into funcionarios (user_id, nome, papel, ativo)
  values (p_user, coalesce(nullif(btrim(p_nome), ''), 'Funcionário'), coalesce(p_papel, 'caixa'), coalesce(p_ativo, true))
  on conflict (user_id) do update set
    nome = coalesce(nullif(btrim(p_nome), ''), funcionarios.nome),
    papel = coalesce(p_papel, funcionarios.papel),
    ativo = coalesce(p_ativo, funcionarios.ativo);
  perform registrar_log('admin', 'funcionario_salvo', null, p_admin,
                        jsonb_build_object('user_id', p_user, 'papel', p_papel, 'ativo', p_ativo));
end $$;

------------------------------------------------------------------------------------------------
-- Segurança: RLS e permissões
-- anon (site) não acessa nada direto: tudo passa pela Edge Function com a service_role.
-- authenticated (funcionário) só lê, e escreve pelas funções caixa_*/admin_* acima.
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
exception when others then raise notice 'realtime não configurado: %', sqlerrm;
end $$;

-- Limpeza automática a cada minuto (pg_cron). Sem ele, a expiração acontece mesmo assim nas consultas.
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('expirar-reservas', '* * * * *', 'select public.expirar_reservas()');
  perform cron.schedule('limpar-rate-limit', '17 3 * * *', $c$delete from public.rate_limit where janela < now() - interval '1 day'$c$);
exception when others then raise notice 'pg_cron indisponível: %', sqlerrm;
end $$;
