# `platform-settings` (ADR-040)

Serviços desligáveis e modelos de IA (`BR-ADM-14..17`). `domain/services.ts` é o mapa rota → serviço; o portão (`interface/router.ts`) monta-se em
`main/api.ts` antes de todos os routers. Cache de 10 s por processo, limpa em cada escrita. Para acrescentar um serviço: chave e regra no domínio,
`ServiceKey` e resposta `503` no contrato, rótulo na web (`lib/platform.ts`).
