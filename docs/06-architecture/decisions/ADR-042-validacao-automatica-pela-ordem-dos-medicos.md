# ADR-042 — Validação do profissional: automática pela Ordem dos Médicos ou manual pelo técnico

- **Estado:** ACEITE (2026-12-02, decisão do proprietário). Emenda BR-MKT-15/16/18 (ADR-037): acrescenta uma segunda via de validação; a via manual mantém-se tal como está.
- **Contexto de produto:** o foco passou das clínicas para **profissionais independentes (freelancers)** que se inscrevem sozinhos na app; o site público foi atualizado em conformidade.

## Decisões
1. **Duas vias, escolhidas depois de criar a conta** (e verificar o e-mail), enquanto o estado é `DRAFT`:
   - **Automática (médicos inscritos na Ordem dos Médicos de Angola):** o profissional indica o n.º de Ordem, o nome completo e a cidade; a API consulta o registo público da Ordem, confirma a inscrição e preenche o perfil (nome, especialidades). Sem passar por `PENDING_REVIEW`: `DRAFT → APPROVED` (ator `SYSTEM`).
   - **Manual:** o fluxo de BR-MKT-16/18 sem alterações — documentos (identificação + cédula/certificação), submissão e decisão de um administrador (técnico).
2. **Fonte:** consulta pública da Ordem (`https://ordemdosmedicos.ao/consulta-medicos/`), que usa `GET {ORMED_REGISTRY_URL}/members/public-search?q=<n.º>` (omissão `https://ordemdosmedicos.ao/api`; sem autenticação; 30 pedidos/min por origem). É um **endpoint não documentado** de um site de terceiros: o acesso fica atrás da porta `OrderRegistry` (`application`), com adaptador substituível e URL em configuração.
3. **Aprovação só se:** o n.º existe (correspondência **exata**, a pesquisa devolve também `1234-A`, `1234-E`…), `estado = inscrito`, `profissao` = `Medicina` ou `Medicina Dentária`, e o nome indicado pelo profissional corresponde ao do registo (comparação sem acentos nem maiúsculas; todas as palavras indicadas, ≥ 2, constam do nome oficial). Cada n.º de Ordem liga-se a **uma só** conta de profissional.
4. **Dados vindos da Ordem:** `displayName` (nome oficial), especialidades (as do registo, ou «Clínico geral»; as que não existam no catálogo são criadas como `HEALTH` ativas) e, para o admin, `order_number`, `order_region`, `order_verified_at`. A cidade é indicada pelo profissional. Credenciais não são exigidas a quem foi validado pela Ordem (BR-MKT-16 passa a considerar «validado pela Ordem» como satisfeito, também em `REACTIVATE`).
5. **Falha do registo** (indisponível/lento): `503 SERVICE_UNAVAILABLE`, e a app sugere a via manual. Nenhum dado fica gravado.

## Emenda (2026-12-02): segundo fator e revalidação periódica
6. **Segundo fator — documento de identificação.** A via automática exige, antes de consultar a Ordem, um documento `IDENTITY` já enviado e com antivírus `CLEAN` e não caducado (infraestrutura de credenciais de BR-MKT-17). Falta ⇒ `422` com `errors[]` `CREDENTIAL_IDENTITY` ou `CREDENTIAL_SCAN_PENDING` (não gasta pedido à Ordem). Não há OCR nem comparação automática: o documento fica disponível ao admin (fila com `status=APPROVED`, detalhe, download auditado) que pode `SUSPEND`. Dissuade a personificação e deixa prova; **não** a impede por si só (OP-151 passa a «mitigado»).
7. **Revalidação periódica.** Job diário `professionals.revalidate-order` (03:20 UTC): para `APPROVED` validados pela Ordem e não reconfirmados há ≥ 30 dias, ≤ 20 por execução (limite de 30 pedidos/min da Ordem), reconsulta o registo. Em vigor ⇒ `order_checked_at` (migração `0051`). Membro encontrado mas já não `inscrito` ⇒ `NEEDS_INFO` (`ValidationCase EXPIRED`, `SYSTEM`, motivo «A inscrição na Ordem dos Médicos já não está em vigor.»), dados da Ordem apagados (`validation_method = MANUAL`, n.º libertado) e passa a exigir credenciais para voltar a submeter. Registo indisponível ou n.º que já não aparece ⇒ **nada muda** (nunca se retira um perfil por falha da consulta). Auditoria `PROFESSIONAL_ORDER_REVALIDATE` (só contagens).

## Riscos aceites e mitigação
- **Roubo de identidade:** o n.º e o nome de um médico são públicos; quem os souber pode tentar validar-se como ele. Mitigações: nome tem de coincidir, n.º único por conta, limite de tentativas, tudo auditado e o admin pode `SUSPEND`. **Não** prova por si só que quem se regista é o titular: ver o segundo fator (ponto 6).
- **Estado da inscrição muda depois** (cancelada/suspensa pela Ordem): mitigado pela revalidação periódica (ponto 7).
- **Dependência de um site de terceiros** sem contrato: ver ponto 2 e OP-153 (pedir à Ordem uma API oficial).
- Só **médicos e médicos dentistas** (as profissões que a Ordem inscreve); outras profissões e bem-estar usam a via manual.

## Consequências
Novo código de domínio, 1 rota (`POST /professional-portal/validation/order`), colunas novas em `professionals` (migração `0050`), ação `AUTO_APPROVED` em `validation_cases`, ação de auditoria `PROFESSIONAL_ORDER_VALIDATE`. Sem códigos de erro novos.
