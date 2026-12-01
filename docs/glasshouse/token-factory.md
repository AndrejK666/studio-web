# Token Factory as Glasshouse's LLM provider

Glasshouse's assistant (Claude Code and Codex in the session, the IDE chat,
Studio's own completions) reaches models through `studio-llm-proxy`
(ADR-0039). For Glasshouse the provider is Constructor's Token Factory, an LLM
gateway (OP-2 in [`../glasshouse-plan.md`](../glasshouse-plan.md), WP1).

Studio already has a provider that does not depend on Token Factory's details:
a **model gateway** connection (`llm-gateway`, shown as "Token Factory"). How
it works is in
[`studio-backend/src/llm_proxy/README.md`](../../studio-backend/src/llm_proxy/README.md#a-model-gateway-token-factory).
In short:

- the installation names the gateway's hosts (`STUDIO_LLM_GATEWAY_HOSTS`, Helm
  `backend.llmGateway.hosts`); a connection cannot point anywhere else;
- the connection says which API the gateway speaks (`anthropic` or `openai`),
  how it takes its key, and which models may be asked for;
- the operator makes it once as an organization connection of the platform's
  root, and every organization uses it unless it connects its own.

## What we need from the Token Factory team

| # | Question | Why we need it | Where it goes |
|---|---|---|---|
| 1 | **Base URL** per environment (and whether it is reachable from our cluster without the VPN) | the host goes into `STUDIO_LLM_GATEWAY_HOSTS`; the URL is the connection's address | Helm values, the connection |
| 2 | **API flavour**: is there an Anthropic Messages endpoint (`POST /v1/messages`, streaming SSE, `anthropic-version`, tool use, `count_tokens`)? An OpenAI one (`/v1/chat/completions`, `/v1/responses` for Codex)? Both, under which paths? | Claude Code speaks only Anthropic's API; Codex needs `/v1/responses`; the IDE chat needs `/v1/chat/completions` | the connection's `flavour`; two connections if both |
| 3 | **Auth header**: `Authorization: Bearer`, `x-api-key`, or another? One key per installation, per organization, or per person? | the connection's `auth_header`; who holds the connection | the connection |
| 4 | **Model names** and `GET /v1/models` (is it there, does it list per key?) | the key test lists models; the allow-list and the session's `ANTHROPIC_MODEL` / `ANTHROPIC_SMALL_FAST_MODEL` must use the gateway's names | the connection's `models`; the session's environment |
| 5 | **Rate limits and quotas**: per key, per model, tokens or requests; which headers report them (`x-ratelimit-*`, `anthropic-ratelimit-*`, `retry-after`)? | the proxy passes those headers back to the agents; budgets per organization (WP9) | — |
| 6 | **Usage in the answer**: does a response (and the last SSE event) carry token counts in Anthropic's or OpenAI's shape? | every call is metered from the answer (issue #781); without it a company's AI usage reads zero | — |
| 7 | **Data handling**: retention and logging of prompts, the region the models run in | Glasshouse's promise to the vendor and its partner companies | the installation's terms |

## If Token Factory speaks only OpenAI's API

Claude Code then needs a translator: a LiteLLM proxy in front of Token Factory
serves Anthropic's `/v1/messages` and calls the gateway's OpenAI API
(gears-matcher already talks to Constructor's LiteLLM gateway as an
OpenAI-compatible endpoint). The LiteLLM host is connected with
`flavour: anthropic`, Token Factory itself with `flavour: openai`. Documented,
not built: we build it only once the answer to question 2 says we must.
