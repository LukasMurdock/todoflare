# 0020: Agent Skills, MCP resources/prompts, ARD catalog, DoH CIMD screening, and RFC 7009 revocation

Status: Accepted. Date: 2026-12-08. Extends [0012](0012-own-oauth-server-public-clients.md) and [0016](0016-generated-agent-discovery.md).

## Context

Agents connecting to Todoflare needed three things beyond tool calls and initial OAuth discovery:

1. Portable operating instructions (`SKILL.md`) discoverable both over MCP (SEP-2640 `io.modelcontextprotocol/skills`) and over HTTP (`/.well-known/agent-skills/index.json` per Agent Skills Discovery RFC v0.2.0), plus standard MCP resources and prompts so clients can inspect granted columns and reusable workflows cleanly.
2. Standards-compliant discovery aliases (`/.well-known/ai-catalog.json` for Agentic Resource Discovery v1.0 and `/api/mcp/server-card` per SEP-2127).
3. Defense-in-depth DNS screening on Client ID Metadata Document fetches and a standard RFC 7009 revocation endpoint (`POST /api/oauth/revoke`) so OAuth clients can cleanly disconnect themselves.

## Decision

- **Single-source Agent Skills** (`src/server/agent-access/skills.ts`): Todoflare defines its canonical `todoflare-columns` skill in one module and computes exact UTF-8 byte sizes and SHA-256 digests shared by both MCP (`skills/list`, `skills/get`, `resources/read` on `skill://todoflare/...`) and HTTP (`/.well-known/agent-skills/index.json` and `/.well-known/agent-skills/:name/SKILL.md`).
- **Authorized MCP resources and prompts** (`src/server/agent-access/resources.ts`, `prompts.ts`): `resources/list`, `resources/templates/list`, `resources/read`, `prompts/list`, and `prompts/get` are served in both legacy (2025-*) and modern (2026-07-28) MCP eras. Column resources (`todoflare://columns`, `todoflare://columns/{columnId}`) reuse the exact same `authorizeColumn` intersection and `<column-content>` wrapping as `list_columns` and `read_column`.
- **Extended discovery**: `src/server/routes/discovery.ts` also serves `/api/mcp/server-card`, `/.well-known/ai-catalog.json`, `/.well-known/agent-skills/index.json`, and `/.well-known/agent-skills/:name/SKILL.md`, all disabled with 404 when `AGENT_ACCESS_ENABLED` is off.
- **Cloudflare DoH CIMD screening** (`createDnsScreenedMetadataFetcher`): Client metadata fetches in the Worker preflight both `A` and `AAAA` records via `cloudflare-dns.com/dns-query` and fail closed on any reserved, loopback, link-local, ULA, IPv4-mapped, non-default-port, or `.test` target.
- **RFC 7009 token revocation** (`POST /api/oauth/revoke`): Public OAuth clients can revoke an access or refresh token with `client_id` + `token`, atomically revoking the connection and all sibling tokens even during `READ_ONLY_MODE`. Personal tokens and tokens belonging to other clients are ignored while still returning `200 OK` per RFC 7009 §2.2.

## Consequences

- Closes the RFC 7009 revocation gap previously noted in `docs/architecture.md` and `0012`.
- Modern and legacy MCP clients receive `MCP-Protocol-Version` response headers and full capability advertisement (`tools`, `resources`, `prompts`, `io.modelcontextprotocol/skills`).
- `AgentsDialog` includes OAuth setup instructions for Codex, Cursor, and VS Code plus `npx skills add` alongside Claude Code, Claude.ai, and ChatGPT.
