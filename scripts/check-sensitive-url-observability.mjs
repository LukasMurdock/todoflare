import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const configModule = await import(pathToFileURL(path.join(repositoryRoot, "cloudflare.config.ts")).href);
const configExport = configModule.default;

async function resolveConfig(mode) {
	return typeof configExport === "function"
		? await configExport({ mode, isPreview: false })
		: await configExport;
}

function assertSafeObservability(value, label) {
	const logs = value?.worker?.observability?.logs;
	const traces = value?.worker?.observability?.traces;
	if (
		logs?.enabled !== false ||
		logs?.invocationLogs !== false ||
		logs?.persist !== false ||
		logs?.headSamplingRate !== 0 ||
		traces?.enabled !== false ||
		traces?.persist !== false ||
		traces?.headSamplingRate !== 0
	) {
		throw new Error(`${label} must keep request logging and tracing disabled`);
	}
}

assertSafeObservability(await resolveConfig("production"), "cloudflare.config.ts (production)");
assertSafeObservability(await resolveConfig("staging"), "cloudflare.config.ts (staging)");

const sourceRoot = path.join(repositoryRoot, "src");
const sourceEntries = await readdir(sourceRoot, { recursive: true, withFileTypes: true });
const forbiddenCredentialUrlPatterns = [
	/\?accountId=/,
	/["'`]\/api\/account\/:/,
	/\/api\/account\/\$\{/,
	/\/share\/\$\{normalizeAccountId/,
];
for (const entry of sourceEntries) {
	if (!entry.isFile() || !/\.[cm]?[jt]sx?$/.test(entry.name)) {continue;}
	const filePath = path.join(entry.parentPath, entry.name);
	const fileSource = await readFile(filePath, "utf8");
	if (forbiddenCredentialUrlPatterns.some((pattern) => pattern.test(fileSource))) {
		throw new Error(
			`${path.relative(repositoryRoot, filePath)} places an account credential in a URL`,
		);
	}
}

console.log("Sensitive request URL boundaries and observability are safe.");
