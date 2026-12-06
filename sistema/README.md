# Reservas do Lago VIP: site + caixa + pagamento

Sistema de reservas dos 30 quiosques do Lago VIP do Pesqueiro Santa Rita Gigantes.
O cliente escolhe data e quiosque no site, paga com Pix e a reserva cai **sozinha** no sistema do caixa, com alerta sonoro.

> **Estado atual: demonstração.** Tudo funciona de verdade (banco, regras, login, alerta, e-mail), mas o
> pagamento passa por um **gateway simulado**: o Pix gerado não cobra nada, e um botão "Simular pagamento"
> faz o papel do banco. Para cobrar de verdade basta plugar um gateway real (veja [Gateway real](#trocar-o-gateway-simulado-por-um-real)).

---

## 1. Arquitetura

```
 Cliente (celular/PC)                     Funcionários (PC do caixa, tablet, celular)
        │                                              │
        ▼                                              ▼
 Site estático (GitHub Pages)              Sistema do caixa (/sistema, GitHub Pages)
 index.html · seção #vip                   login individual (Supabase Auth)
        │  fetch (CORS só do domínio do site)          │  supabase-js: RPC caixa_*/admin_* + Realtime
        ▼                                              ▼
 ┌────────────────────────────── Supabase ───────────────────────────────┐
 │ Edge Function "api" (Deno)            Postgres                         │
 │  · disponibilidade, reservas,  ──RPC─▶ · tabelas + RLS                 │
 │    consulta, cancelamento              · TODAS as regras em funções SQL │
 │  · webhook do gateway (HMAC)           · índice único anti-reserva dupla│
 │  · rate limit, campo-isca              · pg_cron: expira Pix a cada 1 min│
 │  · e-mail (Resend)                     · Realtime → alerta no caixa     │
 └──────────────┬─────────────────────────────────────────────────────────┘
                │ chaves só aqui (secrets)
                ▼
 Gateway de pagamento (hoje: simulado · depois: Mercado Pago/Asaas/...)
   cria Pix ──▶ cliente paga ──▶ webhook assinado ──▶ reserva "Confirmada"
```

**Por que Supabase:** é o mais simples e barato para um site estático. Banco Postgres, login dos funcionários,
API (Edge Functions), tempo real para o alerta do caixa e agendador (pg_cron) num lugar só, no plano grátis.
Não há servidor para manter. Região recomendada: **São Paulo (sa-east-1)**.

**Custos:**
- Supabase Free: R$ 0. O projeto pausa após 7 dias sem uso, o que não acontece com reservas diárias. Não tem backup automático, por isso existe o workflow `.github/workflows/backup.yml`.
- Supabase Pro (~US$ 25/mês): tem backup diário gerenciado.
- Resend: grátis até 3 mil e-mails/mês.
- GitHub Pages: grátis.
- Gateway: taxa por transação.

**Gateway recomendado: Mercado Pago.** O Pix sai por cerca de 1% (~R$ 1 por reserva de R$ 100), não exige CPF do pagador, tem API de reembolso, webhook assinado, sandbox e checkout de cartão. Confirme as taxas atuais antes de contratar. Alternativa: Asaas, que tem taxa fixa por Pix, mas exige o CPF do pagador.

## 2. Pastas

```
index.html                     site (seção #vip alterada: mapa com disponibilidade real, Pix, consulta/cancelamento)
sistema/                       sistema do caixa e do administrador (estático)
  index.html · app.js · config.js
supabase/
  migrations/…_reservas.sql    banco: tabelas, regras, permissões, cron, realtime
  functions/api/               Edge Function: index.ts (rotas), gateway.ts, email.ts, util.ts
  local/servidor.ts            demonstração 100% local (sem conta no Supabase)
  local/supabase-falso.ts      emula Auth + RPC sobre Postgres em memória (testes e demo)
  tests/                       testes das regras (Node) e da API de ponta a ponta (Deno)
.github/workflows/backup.yml   backup diário criptografado
```

## 3. Regras de negócio implementadas

| Regra | Onde |
|---|---|
| 30 quiosques, mesma numeração e posição do mapa do site | tabela `quiosques` (x, y) |
| Uma reserva ativa por quiosque por dia, mesmo com cliques simultâneos | índice único parcial `reservas_um_ativo_por_quiosque_dia` |
| Reserva de hoje até 60 dias; hoje pelo site só até 18h | `_nova_reserva`, `configuracoes` |
| Limite de 2 quiosques por cliente (WhatsApp) por dia | `_nova_reserva` com trava por telefone+data |
| Segura o quiosque por 15 min aguardando o Pix; depois expira e libera | `expira_em`, `expirar_reservas()` (cron + a cada consulta) |
| Confirma **só** pelo webhook assinado, nunca pelo navegador | `processar_pagamento` + HMAC na API |
| Webhook repetido não confirma duas vezes | `webhook_eventos` (idempotência) |
| Pagou depois de expirar: confirma se o quiosque ainda estiver livre; senão reembolsa sozinho | `processar_pagamento` → `conflito` |
| Cancelamento até 3 dias antes, às 23h59 de Brasília (sáb. 20 → qua. 17, 23h59) | `calc_prazo_cancelamento` |
| Prazo exibido antes de pagar, na confirmação, no e-mail e na consulta | site + `email.ts` |
| Depois do prazo: cliente e caixa não cancelam; só o admin, com motivo | `site_cancelar_reserva`, `staff_cancelar` |
| Sem tolerância de chegada: a reserva nunca é liberada por atraso | não existe expiração para reservas confirmadas |
| Valor configurável (hoje R$ 100,00, quiosque + pesca de 2 pescadores) | `configuracoes.valor_centavos` |
| Histórico de quem fez o quê e quando | tabela `logs` |
| LGPD: aceite obrigatório, política visível, exclusão de dados | `consentimento_em`, `admin_anonimizar_cliente` |

## 4. Modelo do banco

| Tabela | Campos principais |
|---|---|
| `configuracoes` (1 linha) | valor_centavos, antecedencia_max_dias, limite_por_cliente_dia, minutos_espera_pagamento, prazo_cancelamento_dias, venda_hoje_ate |
| `quiosques` | numero (1–30), x, y, ativo, obs |
| `clientes` | id, nome, telefone (único, só dígitos), email, consentimento_em, anonimizado_em |
| `reservas` | id, codigo (SR-XXXXXX), quiosque, data, cliente_id, pescadores[2], obs, **status** (aguardando_pagamento → confirmada → checkin / cancelada / expirada), origem (site/caixa), valor_centavos, expira_em, prazo_cancelamento, confirmada_em, checkin_em/por, cancelada_em/por, motivo_cancelamento |
| `pagamentos` | id, reserva_id, gateway, **gateway_id** (ID da transação), metodo (pix/cartão/dinheiro), valor_centavos, status (pendente/pago/expirado/falhou/reembolso_pendente/reembolsado), pix_copia_cola, pago_em, reembolsado_em |
| `webhook_eventos` | gateway + evento_id (chave), payload, recebido_em |
| `funcionarios` | user_id (Supabase Auth), nome, papel (caixa/admin), ativo |
| `bloqueios` | quiosque (vazio = todos), data_inicio, data_fim, motivo, criado_por |
| `logs` | quando, usuario, origem (site/caixa/admin/gateway/sistema), acao, reserva_id, detalhes |
| `rate_limit` | chave (rota + hash do IP), janela, contador |

**Segurança.** O site (papel `anon`) não lê nenhuma tabela: tudo passa pela Edge Function.
Funcionários logados só **leem** (RLS) e alteram dados apenas pelas funções `caixa_*`/`admin_*`, que conferem o papel e gravam o log.
A `service_role` e as chaves do gateway existem só nos *secrets* da Edge Function.

## 5. API (Edge Function `api`)

Base: `https://<projeto>.supabase.co/functions/v1/api`. Respostas em JSON. Os erros vêm como
`{"erro": "CODIGO", "mensagem": "texto para o usuário"}` com HTTP 400/401/403/404/409/422/429.
O CORS só aceita as origens de `ALLOWED_ORIGINS`.

| Método e rota | Corpo / parâmetros | Resposta |
|---|---|---|
| `GET /disponibilidade?data=AAAA-MM-DD` | — | `{data, vendavel, valor_centavos, prazo_cancelamento, antecedencia_max_dias, quiosques:[{n, status: livre\|ocupado\|bloqueado}]}`. Não expõe clientes. |
| `POST /reservas` | `{quiosque, data, nome, telefone, email, pescadores[], obs, consentimento:true, site:""}` | `{codigo, quiosque, data, valor_centavos, expira_em, prazo_cancelamento, pix:{copia_cola, qr_svg\|qr_png_base64}, simulado}` |
| `POST /reservas/consulta` | `{codigo, telefone}` | `{codigo, quiosque, data, status, valor_centavos, prazo_cancelamento, pode_cancelar, expira_em, pagamento:{status, metodo, pix_copia_cola?}}` |
| `POST /reservas/cancelar` | `{codigo, telefone}` | `{codigo, status:"cancelada", reembolso: solicitado\|pendente\|sem_pagamento}`. Retorna 422 `PRAZO_ENCERRADO` depois do prazo. |
| `POST /webhooks/pagamento?gateway=…` | evento do gateway (assinatura obrigatória) | `{ok, resultado: confirmada\|duplicado\|conflito\|ignorado}` |
| `POST /simulador/pagar` | `{codigo, telefone}` | Só com `GATEWAY=simulado`. Assina um evento e entrega ao webhook. |
| `POST /caixa/cancelar` 🔒 | `{reserva_id, motivo}` | `{codigo, reembolso: reembolsado\|pendente\|devolver_no_caixa\|sem_pagamento}` |
| `POST /admin/reembolsar` 🔒admin | `{pagamento_id}` | Tenta de novo um reembolso pendente, ou registra devolução no caixa. |
| `POST /admin/funcionarios` 🔒admin | `{email, senha, nome, papel}` | Cria o login do funcionário. |
| `PATCH /admin/funcionarios` 🔒admin | `{user_id, ativo?, papel?, nome?}` | Ativa/desativa/muda perfil. |

🔒 = `Authorization: Bearer <access_token do login>`.

Consulta e cancelamento usam **POST**, e não GET com o telefone na URL, para o telefone não ficar gravado em logs de acesso (LGPD).

**Limites por IP:** disponibilidade 120/min, criar reserva 6 a cada 10 min, consulta 30/min, cancelar 6 a cada 10 min.
O IP é guardado só como hash. O formulário tem um campo-isca escondido (`site`) contra robôs.

**Webhook do gateway simulado:** cabeçalhos `x-simulado-ts` (epoch) e
`x-simulado-assinatura = HMAC-SHA256(SIMULADO_WEBHOOK_SECRET, "<ts>.<corpo>")`. A janela é de 5 min contra replay.

## 6. Demonstração online (sem servidor)

**https://matgalassi1.github.io/santa-rita-gigantes/demo/**: o site e o caixa lado a lado, com o banco de dados rodando
**no navegador de quem abre** (Postgres em WebAssembly, mesmas migrações e mesma API). Não precisa de conta nem de servidor.
Cada visitante tem a sua cópia com dados de exemplo; recarregar a página reinicia tudo.
Depois de mudar a API, o SQL ou os dados de exemplo, gere de novo o `demo/demo.js` com `sh supabase/local/build-demo.sh`.

## 6.1 Rodar localmente (demonstração sem internet do Supabase)

Precisa só do [Deno](https://deno.com) (`curl -fsSL https://deno.land/install.sh | sh`).

```bash
deno run -A supabase/local/servidor.ts
```

- Site: http://localhost:8000/#vip
- Caixa: http://localhost:8000/sistema/
- Logins: `admin@local.test` / `demo1234` (administrador) e `caixa@local.test` / `demo1234` (caixa)

O banco é um Postgres em memória com as **mesmas migrações** e dados de exemplo (reservas hoje e no próximo sábado, um quiosque em manutenção).
Os dados somem ao parar o servidor. No modo local não há Realtime: o alerta do caixa chega pela checagem a cada 15 s.

**Roteiro sugerido para a apresentação:**
1. Abra o caixa (logado como caixa) numa janela e o site em outra.
2. No site, escolha hoje, veja os ocupados em cinza, reserve um quiosque azul, clique em "Simular pagamento do Pix".
3. O caixa apita e mostra "Nova reserva paga no site". Clique no alerta e faça o check-in.
4. Mostre a consulta/cancelamento em "Minha reserva" com uma reserva para daqui a 10 dias (com reembolso) e para hoje (sem cancelamento).
5. Entre como admin: bloqueio de torneio, valor, funcionários, reembolsos pendentes.

### Testes

```bash
cd supabase/tests
npm install && npm test   # 18 testes das regras no Postgres (concorrência, prazos, permissões, LGPD...)
deno task test            # 7 testes de ponta a ponta da API (CORS, Pix, webhook, cancelamento, rate limit, funcionários)
```

## 7. Publicar (Supabase + GitHub Pages)

1. Crie um projeto em [supabase.com](https://supabase.com), região **South America (São Paulo)**. Anote a senha do banco.
2. Na pasta do repositório:
   ```bash
   npx supabase login
   npx supabase init                       # só na primeira vez; mantenha a pasta supabase/ existente
   npx supabase link --project-ref <ref-do-projeto>
   npx supabase db push                    # cria tabelas, funções, RLS, cron e realtime
   ```
3. Configure os segredos da API. `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` já vêm automaticamente:
   ```bash
   npx supabase secrets set \
     GATEWAY=simulado \
     SIMULADO_WEBHOOK_SECRET=$(openssl rand -hex 32) \
     ALLOWED_ORIGINS=https://matgalassi1.github.io \
     SITE_URL=https://matgalassi1.github.io/santa-rita-gigantes/ \
     RESEND_API_KEY=re_xxx \
     EMAIL_FROM="Santa Rita Gigantes <onboarding@resend.dev>"
   ```
   > Com o remetente de teste `onboarding@resend.dev`, o Resend só entrega para o e-mail da sua conta no Resend.
   > Para enviar a qualquer cliente, verifique um domínio próprio no Resend e troque `EMAIL_FROM`.
4. Publique a API, **sem** verificação de JWT do Supabase (o site e o gateway chamam sem login; a API confere o login nas rotas 🔒):
   ```bash
   npx supabase functions deploy api --no-verify-jwt
   ```
5. **Authentication → Providers → Email:** desligue "Allow new users to sign up". Só o admin cria logins.
6. Crie o primeiro administrador. Em **Authentication → Users → Add user**, informe e-mail e senha e marque "Auto confirm". Depois, no **SQL Editor**:
   ```sql
   insert into funcionarios (user_id, nome, papel)
   select id, 'Seu Nome', 'admin' from auth.users where email = 'seu@email.com';
   ```
   Os demais funcionários o admin cria pela tela de Administração.
7. Preencha `sistema/config.js` (URL do projeto e chave **anon/publishable**, que é pública) e, em `index.html`,
   a constante `API` (`https://<ref>.supabase.co/functions/v1/api`).
8. Faça commit e push. O GitHub Pages publica o site e o caixa em `…/santa-rita-gigantes/sistema/`.
9. Backup: em **Settings → Secrets → Actions** do GitHub, crie `SUPABASE_DB_URL` (Database → Connect → Session pooler) e `BACKUP_PASSPHRASE`.
   O workflow roda todo dia às 3h30 e pode ser disparado à mão em **Actions**.

## 8. Trocar o gateway simulado por um real

Implemente a interface `Gateway` em `supabase/functions/api/gateway.ts` e registre em `index.ts` (`gateways.mercadopago = …`).
Não mude mais nada: banco, site e caixa já tratam ID da transação, valor, status e reembolso.

**Mercado Pago (roteiro):**
- **Criar Pix:** `POST https://api.mercadopago.com/v1/payments` com `X-Idempotency-Key: <reserva.id>` e
  `{transaction_amount, payment_method_id:"pix", payer:{email}, external_reference: codigo, date_of_expiration: expira_em, notification_url: "<API>/webhooks/pagamento?gateway=mercadopago"}`.
  Use `point_of_interaction.transaction_data.qr_code` (copia e cola) e `qr_code_base64` (PNG).
- **Webhook:** valide o cabeçalho `x-signature` (`ts=…,v1=…`) com HMAC-SHA256 do texto
  `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` usando a assinatura secreta do painel.
  Depois **consulte** `GET /v1/payments/<id>` para obter `status` e `transaction_amount`; não confie no corpo do aviso.
  Use `evento_id = "<id>:<status>"`.
- **Reembolso:** `POST /v1/payments/<id>/refunds`.
- **Sandbox:** use as credenciais de teste do painel de desenvolvedor e usuários de teste para pagar o Pix. Ponha `GATEWAY=mercadopago` só depois de testar.
- **Cartão (fase 2):** Checkout Pro (`/checkout/preferences`), com o mesmo webhook.

## 9. Próximas fases

- **Fase 2:** cartão de crédito; link de pagamento gerado pelo caixa para reservas por telefone; relatórios (reservas por dia/mês, ocupação por quiosque, faturamento, reembolsos, site × caixa) com exportação CSV/Excel; cadastro de clientes com histórico.
- **Depois:** WhatsApp automático (API oficial do WhatsApp Business), Cloudflare Turnstile no formulário se aparecer spam, domínio próprio.
