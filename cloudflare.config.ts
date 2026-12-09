import { bindings, defineConfig, exports, triggers } from "cf/config";

const sharedObservability = {
	enabled: true,
	logs: {
		enabled: false,
		invocationLogs: false,
		persist: false,
		headSamplingRate: 0,
	},
	traces: {
		enabled: false,
		persist: false,
		headSamplingRate: 0,
	},
} as const;

const sharedAssets = {
	notFoundHandling: "single-page-application" as const,
	runWorkerFirst: [
		"/api/*",
		"/.well-known/*",
		"/robots.txt",
		"/llms.txt",
		"/og.mp4",
	],
};

const sharedExports = {
	ColumnRoomSql: exports.durableObject({ storage: "sqlite" }),
	IdempotencyCoordinatorSql: exports.durableObject({ storage: "sqlite" }),
	RateLimitCoordinatorSql: exports.durableObject({ storage: "sqlite" }),
	AccountCoordinatorSql: exports.durableObject({ storage: "sqlite" }),
	PublicIdCoordinatorSql: exports.durableObject({ storage: "sqlite" }),
};

function createDurableObjectBindings(worker: string) {
	return {
		COLUMN_ROOM: bindings.durableObject({ worker, exportName: "ColumnRoomSql" }),
		IDEMPOTENCY_COORDINATOR: bindings.durableObject({ worker, exportName: "IdempotencyCoordinatorSql" }),
		RATE_LIMIT_COORDINATOR: bindings.durableObject({ worker, exportName: "RateLimitCoordinatorSql" }),
		ACCOUNT_COORDINATOR: bindings.durableObject({ worker, exportName: "AccountCoordinatorSql" }),
		PUBLIC_ID_COORDINATOR: bindings.durableObject({ worker, exportName: "PublicIdCoordinatorSql" }),
	};
}

export default defineConfig(({ mode }) => {
	const isStaging = mode === "staging";
	const workerName = isStaging ? "todoflare-staging" : "todoflare-prod";
	const host = isStaging ? "staging.todo.tamesystems.org" : "todo.tamesystems.org";

	return {
		accountId: "8818a1fbe40a0fdc63ec6ab52cb62e3b",
		worker: {
			name: workerName,
			entrypoint: isStaging ? "./src/staging.ts" : "./src/index.tsx",
			compatibilityDate: "2026-01-01",
			compatibilityFlags: ["nodejs_compat"],
			workersDev: false,
			previewUrls: false,
			domains: [host],
			assets: sharedAssets,
			observability: sharedObservability,
			exports: sharedExports,
			triggers: [triggers.scheduled({ schedule: "0 * * * *" })],
			env: {
				ASSETS: bindings.assets(),
				READ_ONLY_MODE: bindings.text("false"),
				AUTH_ORIGIN: bindings.text(`https://${host}`),
				AUTH_RP_ID: bindings.text(host),
				AUTO_BACKUP_ENABLED: bindings.text("true"),
				BACKUP_MAX_COLUMNS: bindings.text("1000"),
				ENVIRONMENT: bindings.text(isStaging ? "staging" : "production"),
				AGENT_ACCESS_ENABLED: bindings.text("true"),
				AUTH_DB: bindings.d1(
					isStaging
						? { name: "todoflare-auth-staging", id: "b978ef4f-261e-45ba-bba0-c008136e51ef" }
						: { name: "todoflare-auth", id: "6314b61f-579a-474b-88dc-df715faff5fc" },
				),
				ACCOUNTS: bindings.kv({
					id: isStaging ? "000084374c0d46949985ce0331cd67bd" : "b2a26a39720746e2b67d8a07ee1a2d68",
				}),
				LIFECYCLE_METRICS: bindings.analyticsEngineDataset({
					name: isStaging ? "todoflare_lifecycle_invariants_staging" : "todoflare_lifecycle_invariants",
				}),
				BACKUPS: bindings.r2({
					name: isStaging ? "todoflare-backups-staging" : "todoflare-backups",
				}),
				...createDurableObjectBindings(workerName),
			},
		},
	};
});
