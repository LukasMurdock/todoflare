import { columnIdContractSchema } from "../../lib/api/account-contract";
import { findAgentSkillByUri, TODOFLARE_SKILLS } from "./skills";
import { listVisibleColumns, readVisibleColumn } from "./tools";
import type { AgentToolContext } from "./tools";

export const COLUMNS_RESOURCE_URI = "todoflare://columns";

export const AGENT_RESOURCE_TEMPLATES = [
	{
		uriTemplate: "todoflare://columns/{columnId}",
		name: "Todoflare column",
		description: "Markdown content of a single shared Todoflare column.",
		mimeType: "text/markdown",
	},
] as const;

export async function listAgentResources(context: AgentToolContext) {
	const columns = await listVisibleColumns(context);
	return [
		{
			uri: COLUMNS_RESOURCE_URI,
			name: "Shared columns",
			description: "JSON list of Todoflare columns shared with this agent.",
			mimeType: "application/json",
		},
		...columns.map((column) => ({
			uri: `todoflare://columns/${encodeURIComponent(column.columnId)}`,
			name: column.title,
			description: `Todoflare column (${column.level} access).`,
			mimeType: "text/markdown",
		})),
		...TODOFLARE_SKILLS.map((skill) => ({
			uri: skill.uri,
			name: skill.name,
			description: skill.description,
			mimeType: "text/markdown",
		})),
	];
}

export async function readAgentResource(
	context: AgentToolContext,
	rawUri: unknown,
): Promise<
	| { ok: true; contents: Array<{ uri: string; mimeType: string; text: string }> }
	| { ok: false; message: string }
> {
	if (typeof rawUri !== "string" || rawUri.trim().length === 0) {
		return { ok: false, message: "Resource uri is required" };
	}
	const uri = rawUri.trim();

	const skill = findAgentSkillByUri(uri);
	if (skill) {
		return {
			ok: true,
			contents: [{ uri: skill.uri, mimeType: "text/markdown", text: skill.markdown }],
		};
	}

	if (uri === COLUMNS_RESOURCE_URI) {
		const columns = await listVisibleColumns(context);
		return {
			ok: true,
			contents: [{ uri, mimeType: "application/json", text: JSON.stringify({ columns }, null, 2) }],
		};
	}

	const columnMatch = /^todoflare:\/\/columns\/([^/]+)$/.exec(uri);
	if (columnMatch?.[1]) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(columnMatch[1]);
		} catch {
			return { ok: false, message: "Invalid column resource URI" };
		}
		if (!columnIdContractSchema.safeParse(decoded).success) {
			return { ok: false, message: "Column not found, or not shared with this agent." };
		}
		const loaded = await readVisibleColumn(context, decoded);
		if (!loaded.ok) {
			return { ok: false, message: loaded.result.content[0]?.text ?? "Column not found, or not shared with this agent." };
		}
		return {
			ok: true,
			contents: [{ uri, mimeType: "text/markdown", text: loaded.column.wrappedText }],
		};
	}

	return { ok: false, message: `Unknown resource URI: ${uri}` };
}
