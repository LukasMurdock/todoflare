// What crawlers, agents and credential managers find before they connect:
// robots.txt, llms.txt, the MCP server card, the RFC 9727 API catalog and the
// W3C passkey endpoints document.
import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { API_ROUTES } from "../src/lib/api/routes";
import { agentToolDescriptors } from "../src/server/agent-access/tools";
import { llmsTxt, robotsTxt } from "../src/server/routes/discovery";
import { BASE, fetchWithEnv } from "./helpers/agent-fixtures";

function fetchRoute(route: { path: string }) {
	return SELF.fetch(`${BASE}${route.path}`);
}

describe("robots.txt", () => {
	it("is served as plain text for this environment", async () => {
		const response = await fetchRoute(API_ROUTES.robotsTxt);
		expect(response.headers.get("Content-Type")).toContain("text/plain");
		expect(await response.text()).toBe(robotsTxt(env, BASE));
	});

	it("keeps every non-production environment out of indexes", () => {
		expect(robotsTxt({ ENVIRONMENT: "staging" }, BASE)).toBe("User-agent: *\nDisallow: /\n");
		expect(robotsTxt({}, BASE)).toBe("User-agent: *\nDisallow: /\n");
	});

	it("in production, allows the front page and discovery but not public links, OAuth or the API", () => {
		const lines = robotsTxt({ ENVIRONMENT: "production" }, BASE).split("\n");
		expect(lines).toEqual(
			expect.arrayContaining([
				"User-agent: *",
				"Content-Signal: search=yes, ai-input=yes, ai-train=no",
				"Allow: /$",
				"Allow: /llms.txt",
				"Allow: /api/mcp/server-card",
				"Allow: /.well-known/",
				"Disallow: /p/",
				"Disallow: /oauth/authorize",
				"Disallow: /api/",
			]),
		);
	});
});

describe("passkey endpoints", () => {
	it("is an empty JSON object, served directly", async () => {
		const response = await SELF.fetch(`${BASE}${API_ROUTES.passkeyEndpoints.path}`, { redirect: "manual" });
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toMatch(/^application\/json/);
		expect(await response.json()).toEqual({});
	});
});

describe("llms.txt", () => {
	it("is Markdown that points at the MCP endpoint and its OAuth metadata", async () => {
		const response = await fetchRoute(API_ROUTES.llmsTxt);
		expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
		const text = await response.text();
		expect(text.startsWith("# Todoflare\n\n> ")).toBe(true);
		expect(text).toContain(`(${BASE}/api/mcp)`);
		expect(text).toContain(`(${BASE}/.well-known/oauth-protected-resource/api/mcp)`);
		expect(text).toContain(`(${BASE}/.well-known/mcp/server-card.json)`);
		expect(text).toContain(`(${BASE}/.well-known/agent-skills/index.json)`);
		expect(text).toContain(`npx skills add ${BASE}`);
		for (const tool of agentToolDescriptors()) {expect(text).toContain(`\`${tool.name}\``);}
	});

	it("says nothing about connecting when agent access is off", () => {
		const text = llmsTxt(BASE, false);
		expect(text).toContain("not enabled");
		expect(text).not.toContain("/api/mcp");
	});
});

describe("MCP server card", () => {
	it("describes the endpoint, its OAuth discovery and its tools", async () => {
		const response = await fetchRoute(API_ROUTES.mcpServerCard);
		expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
		const card = (await response.json<{ tools: Array<{ name: string }> }>());
		expect(card).toMatchObject({
			protocolVersion: "2026-07-28",
			serverInfo: { name: "todoflare" },
			transport: { type: "streamable-http", endpoint: `${BASE}/api/mcp` },
			authentication: { required: true, protectedResourceMetadata: `${BASE}/.well-known/oauth-protected-resource/api/mcp` },
		});
		expect(card.tools.map((tool) => tool.name)).toEqual(agentToolDescriptors().map((tool) => tool.name));
	});

	it("matches what the 401 challenge points at", async () => {
		const card = (await (await fetchRoute(API_ROUTES.mcpServerCard)).json<{ authentication: { protectedResourceMetadata: string } }>());
		const challenge = (await SELF.fetch(`${BASE}${API_ROUTES.mcp.path}`, { method: "POST", body: "{}" })).headers.get("WWW-Authenticate")!;
		expect(challenge).toContain(`resource_metadata="${card.authentication.protectedResourceMetadata}"`);
	});
});

describe("API catalog", () => {
	it("is an RFC 9727 linkset listing the MCP endpoint and its descriptions", async () => {
		const response = await fetchRoute(API_ROUTES.apiCatalog);
		expect(response.headers.get("Content-Type")).toContain("application/linkset+json");
		expect(response.headers.get("Link")).toBe(`<${BASE}/.well-known/api-catalog>; rel="api-catalog"`);
		const { linkset } = (await response.json<{ linkset: Array<{ anchor: string }> }>());
		expect(linkset[0]).toMatchObject({ anchor: `${BASE}/.well-known/api-catalog`, item: [{ href: `${BASE}/api/mcp` }] });
		expect(linkset[1]).toMatchObject({
			anchor: `${BASE}/api/mcp`,
			"service-desc": expect.arrayContaining([
				expect.objectContaining({ href: `${BASE}/.well-known/mcp/server-card.json` }),
				expect.objectContaining({ href: `${BASE}/api/mcp/server-card` }),
				expect.objectContaining({ href: `${BASE}/.well-known/agent-skills/index.json` }),
			]),
			"service-doc": [{ href: `${BASE}/llms.txt` }],
			"service-meta": [{ href: `${BASE}/.well-known/oauth-protected-resource/api/mcp` }],
		});
	});
});

describe("SEP-2127 alias, AI Catalog and Agent Skills discovery", () => {
	it("serves the same MCP server card at /api/mcp/server-card with skills metadata", async () => {
		const canonical = await (await fetchRoute(API_ROUTES.mcpServerCard)).json<{
			_meta?: { "io.modelcontextprotocol/skills"?: { directoryRead: boolean; index: string } };
		}>();
		const alias = await fetchRoute(API_ROUTES.mcpServerCardAlias);
		expect(alias.status).toBe(200);
		expect(await alias.json()).toEqual(canonical);
		expect(canonical._meta).toMatchObject({
			"io.modelcontextprotocol/skills": {
				directoryRead: false,
				index: `${BASE}/.well-known/agent-skills/index.json`,
			},
		});
	});

	it("publishes an ARD v1.0 AI catalog linking the server card and skills index", async () => {
		const response = await fetchRoute(API_ROUTES.aiCatalog);
		expect(response.status).toBe(200);
		expect(response.headers.get("Content-Type")).toContain("application/ai-catalog+json");
		const catalog = await response.json<{ specVersion: string; entries: Array<{ type: string; url: string }> }>();
		expect(catalog.specVersion).toBe("1.0");
		expect(catalog.entries).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ type: "application/mcp-server-card+json", url: `${BASE}/.well-known/mcp/server-card.json` }),
				expect.objectContaining({ type: "application/agent-skills-index+json", url: `${BASE}/.well-known/agent-skills/index.json` }),
			]),
		);
	});

	it("publishes Agent Skills Discovery v0.2.0 with matching SHA-256 digests", async () => {
		const indexRes = await fetchRoute(API_ROUTES.agentSkillsIndex);
		expect(indexRes.status).toBe(200);
		expect(indexRes.headers.get("Content-Type")).toContain("application/agent-skills-index+json");
		const index = await indexRes.json<{
			$schema: string;
			skills: Array<{ name: string; type: string; url: string; digest: string }>;
		}>();
		expect(index.$schema).toBe("https://schemas.agentskills.io/discovery/0.2.0/schema.json");
		expect(index.skills.length).toBeGreaterThanOrEqual(1);
		const [skill] = index.skills;
		expect(skill).toMatchObject({
			name: "todoflare-columns",
			type: "skill-md",
			url: `${BASE}/.well-known/agent-skills/todoflare-columns/SKILL.md`,
		});
		const fileRes = await SELF.fetch(skill.url);
		expect(fileRes.status).toBe(200);
		expect(fileRes.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
		const markdown = await fileRes.text();
		const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(markdown));
		const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
		expect(skill.digest).toBe(`sha256:${hex}`);

		expect((await SELF.fetch(`${BASE}/.well-known/agent-skills/nonexistent/SKILL.md`)).status).toBe(404);
		expect((await fetchWithEnv(new Request(`${BASE}${API_ROUTES.agentSkillsIndex.path}`), { AGENT_ACCESS_ENABLED: "false" })).status).toBe(404);
	});
});
