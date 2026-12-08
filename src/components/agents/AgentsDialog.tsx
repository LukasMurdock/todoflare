import { useCurrentMinute } from "@/hooks/use-current-minute";
import { useEffect, useState } from "react";
import { ArrowLeft, Bot, Check, ChevronRight, Code2, Copy, Download, ExternalLink, Globe, KeyRound, MessageCircle, Terminal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { refreshAgentConnections, removeAgentConnection, replaceAgentConnection, useAgentConnections } from "@/hooks/useAgentConnections";
import { agentsApi, mcpEndpointUrl } from "@/lib/agents/agents-api";
import { useRecentSignIn } from "@/hooks/use-recent-sign-in";
import { ConfirmSignIn } from "@/components/account/ConfirmSignIn";
import type { AgentConnection, AgentGrantLevel, GrantableColumn } from "@/lib/api/agent-contract";
import { AgentColumnPicker } from "./AgentColumnPicker";
import { AgentLevelSelect } from "./AgentLevelSelect";

interface AgentsDialogProps {
	accountId: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

/** The apps the dialog has instructions for. Token apps get a token; OAuth apps sign in themselves. */
type AgentApp = "claude-code" | "codex" | "cursor" | "vscode" | "claude-ai" | "chatgpt" | "other";
type OAuthApp = "claude-ai" | "chatgpt" | "codex" | "cursor" | "vscode";
type TokenApp = Exclude<AgentApp, OAuthApp>;

function isOAuthApp(app: AgentApp): app is OAuthApp {
	return app === "claude-ai" || app === "chatgpt" || app === "codex" || app === "cursor" || app === "vscode";
}

type View =
	| { kind: "home" }
	| { kind: "setup"; app: AgentApp }
	| { kind: "connected"; app: TokenApp; agent: AgentConnection; token: string };

const APPS: Array<{ app: AgentApp; title: string; detail: string; icon: typeof Bot; defaultName: string }> = [
	{ app: "claude-code", title: "Claude Code", detail: "The coding agent in your terminal", icon: Terminal, defaultName: "Claude Code" },
	{ app: "codex", title: "Codex", detail: "Connect with OAuth in ~/.codex/config.toml", icon: Terminal, defaultName: "Codex" },
	{ app: "cursor", title: "Cursor", detail: "Add Todoflare to .cursor/mcp.json with OAuth", icon: Code2, defaultName: "Cursor" },
	{ app: "vscode", title: "VS Code", detail: "Add Todoflare to .vscode/mcp.json with OAuth", icon: Code2, defaultName: "VS Code" },
	{ app: "claude-ai", title: "Claude.ai", detail: "Add Todoflare as a connector in Claude on the web", icon: Globe, defaultName: "Claude" },
	{ app: "chatgpt", title: "ChatGPT", detail: "Add Todoflare as a custom MCP server in ChatGPT", icon: MessageCircle, defaultName: "ChatGPT" },
	{ app: "other", title: "Another app or script", detail: "Anything that takes an MCP server address and a token", icon: KeyRound, defaultName: "My agent" },
];

const EXPIRY_CHOICES = [
	{ days: 1, label: "1 day" },
	{ days: 7, label: "7 days" },
	{ days: 30, label: "30 days" },
	{ days: 90, label: "90 days" },
];

const CLAUDE_CONNECTORS_URL = "https://claude.ai/settings/connectors";
const CHATGPT_PLUGINS_URL = "https://chatgpt.com/plugins";
/** What to type into ChatGPT's "Add custom MCP server" form. The icon fits its limits (PNG, 256 px, under 10 KB). */
export const CHATGPT_FORM = {
	name: "Todoflare",
	description: "Read and update my Todoflare todo columns",
	iconPath: "/todoflare-icon.png",
};

function relative(timestamp: number | null, now: number): string {
	if (timestamp === null) {return "never";}
	const minutes = Math.round((timestamp - now) / 60_000);
	const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
	if (Math.abs(minutes) < 60) {return format.format(minutes, "minute");}
	const hours = Math.round(minutes / 60);
	if (Math.abs(hours) < 48) {return format.format(hours, "hour");}
	return format.format(Math.round(hours / 24), "day");
}

/** The command that adds Todoflare to Claude Code for every folder, not only the current one. */
export function claudeCodeCommand(endpoint: string, token: string): string {
	return `claude mcp add --scope user --transport http todoflare ${endpoint} --header "Authorization: Bearer ${token}"`;
}

/** Command to install Todoflare's Agent Skill from /.well-known/agent-skills/index.json. */
export function skillsInstallCommand(origin: string): string {
	return `npx skills add ${origin}`;
}

export interface CodingClientSnippet {
	title: string;
	file: string;
	code: string;
	followUp: string;
}

export function codingClientSnippet(app: "codex" | "cursor" | "vscode", endpoint: string): CodingClientSnippet {
	switch (app) {
		case "codex":
			return {
				title: "Connect Codex",
				file: "~/.codex/config.toml",
				code: `[mcp_servers.todoflare]\nurl = "${endpoint}"`,
				followUp: "Run `codex mcp login todoflare`, sign in, and choose which columns Codex can use.",
			};
		case "cursor":
			return {
				title: "Connect Cursor",
				file: ".cursor/mcp.json",
				code: JSON.stringify({ mcpServers: { todoflare: { url: endpoint } } }, null, 2),
				followUp: "Open Cursor MCP settings, click Connect on Todoflare, and choose which columns it can use.",
			};
		case "vscode":
			return {
				title: "Connect VS Code",
				file: ".vscode/mcp.json",
				code: JSON.stringify({ servers: { todoflare: { type: "http", url: endpoint } } }, null, 2),
				followUp: "Start the Todoflare MCP server in VS Code, finish OAuth sign-in, and choose which columns it can use.",
			};
	}
}

function useCopied() {
	const [copied, setCopied] = useState(false);
	const copy = async (value: string) => {
		await navigator.clipboard.writeText(value);
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	};
	return [copied, copy] as const;
}

function CopyField({ value, label }: { value: string; label: string }) {
	const [copied, copy] = useCopied();
	return (
		<div className="flex items-stretch gap-2">
			<code className="min-w-0 flex-1 rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</code>
			<Button variant="outline" size="sm" className="h-auto min-h-8 shrink-0" aria-label={`Copy ${label}`} onClick={() => void copy(value)}>
				{copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
				{copied ? "Copied" : "Copy"}
			</Button>
		</div>
	);
}

/** A shell command, set as a terminal block with its own copy button. */
function CommandBlock({ value, label }: { value: string; label: string }) {
	const [copied, copy] = useCopied();
	return (
		<div className="relative rounded-lg bg-zinc-950 p-3 pr-20 text-zinc-100 ring-1 ring-black/10 dark:ring-white/10">
			<div className="flex gap-2 font-mono text-[12px] leading-5">
				<span aria-hidden className="shrink-0 text-zinc-500 select-none">
					$
				</span>
				<code className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</code>
			</div>
			<Button
				variant="ghost"
				size="sm"
				className="absolute top-2 right-2 h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-white/10 hover:text-white"
				aria-label={`Copy ${label}`}
				onClick={() => void copy(value)}
			>
				{copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
				{copied ? "Copied" : "Copy"}
			</Button>
		</div>
	);
}

/** One numbered instruction. */
function Step({ number, title, children }: { number: number; title: React.ReactNode; children?: React.ReactNode }) {
	return (
		<li className="group relative flex gap-3 pb-5 last:pb-0">
			<span aria-hidden className="absolute top-7 bottom-1 left-3 w-px -translate-x-1/2 bg-border group-last:hidden" />
			<span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-background text-[11px] font-semibold tabular-nums ring-1 ring-border">{number}</span>
			<div className="min-w-0 flex-1 space-y-2 pt-0.5">
				<p className="text-[13px] leading-5 font-medium">{title}</p>
				{children}
			</div>
		</li>
	);
}

function BackButton({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) {
	return (
		<Button variant="ghost" size="sm" className="-ml-2 h-7 px-2" disabled={disabled} onClick={onClick}>
			<ArrowLeft className="size-3.5" />
			Back
		</Button>
	);
}

/** Everything about the account's agents: step-by-step connection for each app, their column grants, and revocation. */
export function AgentsDialog(props: AgentsDialogProps) {
	return props.open ? <OpenAgentsDialog key={props.accountId} {...props} /> : null;
}

function OpenAgentsDialog({ accountId, open, onOpenChange }: AgentsDialogProps) {
	const { state } = useAgentConnections(accountId, open);
	const [columns, setColumns] = useState<Array<GrantableColumn> | null>(null);
	const [view, setView] = useState<View>({ kind: "home" });
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) {return;}
		void refreshAgentConnections(accountId);
		agentsApi.grantableColumns(accountId).then(setColumns, () => setColumns([]));
	}, [open, accountId]);

	const run = async (action: () => Promise<void>) => {
		setBusy(true);
		setError(null);
		try {
			await action();
		} catch (error_) {
			setError(error_ instanceof Error && error_.message ? error_.message : "Something went wrong");
		} finally {
			setBusy(false);
		}
	};
	// Connecting an agent or widening its grants needs a recent sign-in.
	const recent = useRecentSignIn(accountId);
	const { cancel } = recent;
	// While a refused change waits for confirmation, nothing else may change.
	const locked = busy || recent.pending;
	const grant = (action: () => Promise<void>) => run(() => recent.attempt(action, "Something went wrong"));
	useEffect(() => {
		cancel();
	}, [open, view.kind, cancel]);

	const go = (next: View) => {
		setError(null);
		setView(next);
	};

	const endpoint = mcpEndpointUrl();

	const tokenApp = view.kind === "setup" && !isOAuthApp(view.app) ? view.app : null;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] sm:max-w-xl grid-rows-[auto_minmax(0,1fr)]">
				<DialogHeader className="flex-row items-start gap-3 text-left">
					<span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
						<Bot className="size-[18px] stroke-[1.75]" />
					</span>
					<div className="min-w-0 space-y-1">
						<DialogTitle>Agents</DialogTitle>
						<DialogDescription>Let an AI agent like Claude read or edit the columns you choose, and nothing else.</DialogDescription>
					</div>
				</DialogHeader>
				<div className="-mx-6 -mb-6 min-h-0 space-y-5 overflow-y-auto px-6 pb-6">
					{state.status === "disabled" ? (
						<p className="text-sm text-muted-foreground">Agent access is not available on this server yet.</p>
					) : view.kind === "home" ? (
						<Home accountId={accountId} state={state} columns={columns} busy={locked} run={run} grant={grant} onChoose={(app) => go({ kind: "setup", app })} />
					) : view.kind === "setup" && view.app === "claude-ai" ? (
						<ClaudeAiSetup endpoint={endpoint} onBack={() => go({ kind: "home" })} />
					) : view.kind === "setup" && view.app === "chatgpt" ? (
						<ChatGptSetup endpoint={endpoint} onBack={() => go({ kind: "home" })} />
					) : view.kind === "setup" && (view.app === "codex" || view.app === "cursor" || view.app === "vscode") ? (
						<CodingClientSetup app={view.app} endpoint={endpoint} onBack={() => go({ kind: "home" })} />
					) : tokenApp ? (
						<TokenSetup
							key={tokenApp}
							app={tokenApp}
							columns={columns}
							busy={locked}
							onBack={() => go({ kind: "home" })}
							onCreate={(name, expiresInDays, levels) => void
								grant(async () => {
									const grants = Object.entries(levels).map(([columnId, level]) => ({ columnId, level }));
									const result = await agentsApi.create(accountId, name, expiresInDays, grants);
									replaceAgentConnection(accountId, result.agent);
									setView({ kind: "connected", app: tokenApp, agent: result.agent, token: result.token });
								})
							}
						/>
					) : view.kind === "connected" ? (
						<TokenConnected view={view} endpoint={endpoint} onDone={() => go({ kind: "home" })} />
					) : null}
					{recent.pending && <ConfirmSignIn busy={busy} onConfirm={() => void run(recent.confirm)} onCancel={recent.cancel} />}
					{error && <p className="text-[13px] text-red-600 dark:text-red-400">{error}</p>}
				</div>
			</DialogContent>
		</Dialog>
	);
}

function AppChoices({ onChoose }: { onChoose: (app: AgentApp) => void }) {
	return (
		<ul className="flex flex-col gap-1.5">
			{APPS.map(({ app, title, detail, icon: Icon }) => (
				<li key={app}>
					<button
						type="button"
						className="group flex min-h-14 w-full items-center gap-3 rounded-lg border border-border/70 px-3 py-2 text-left transition-[background-color,border-color,transform] duration-150 hover:border-border hover:bg-muted/50 focus-visible:border-brand/60 focus-visible:ring-2 focus-visible:ring-brand/25 focus-visible:outline-none active:scale-[0.99]"
						onClick={() => onChoose(app)}
					>
						<span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground transition-colors group-hover:text-foreground">
							<Icon className="size-4 stroke-[1.75]" />
						</span>
						<span className="min-w-0 flex-1">
							<span className="block text-[13px] leading-5 font-medium">{title}</span>
							<span className="block text-xs text-muted-foreground">{detail}</span>
						</span>
						<ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5" />
					</button>
				</li>
			))}
		</ul>
	);
}

function Home({
	accountId,
	state,
	columns,
	busy,
	run,
	grant,
	onChoose,
}: {
	accountId: string;
	state: ReturnType<typeof useAgentConnections>["state"];
	columns: Array<GrantableColumn> | null;
	busy: boolean;
	run: (action: () => Promise<void>) => Promise<void>;
	/** Like run, for a change that may need a recent sign-in. */
	grant: (action: () => Promise<void>) => Promise<void>;
	onChoose: (app: AgentApp) => void;
}) {
	const [confirming, setConfirming] = useState<string | null>(null);
	const agents = state.status === "ready" ? state.agents : [];
	const now = useCurrentMinute();
	const titleOf = (columnId: string) => columns?.find((column) => column.columnId === columnId)?.title || "Untitled column";

	const setLevel = (agent: AgentConnection, columnId: string, level: AgentGrantLevel | null) =>
		(level ? grant : run)(async () => {
			const updated = level ? await agentsApi.setGrant(accountId, agent.id, columnId, level) : await agentsApi.removeGrant(accountId, agent.id, columnId);
			replaceAgentConnection(accountId, updated);
		});

	const revoke = (agent: AgentConnection) =>
		run(async () => {
			setConfirming(null);
			await agentsApi.revoke(accountId, agent.id);
			removeAgentConnection(accountId, agent.id);
			toast.success(`Disconnected ${agent.name}`);
		});

	const choices = (
		<section className="space-y-2">
			<h3 className="text-[13px] font-medium">{agents.length === 0 ? "Which app do you want to connect?" : "Connect another app"}</h3>
			<AppChoices onChoose={onChoose} />
		</section>
	);

	return (
		<>
			{agents.length === 0 && choices}
			<section className={cn("flex flex-col gap-2.5", agents.length === 0 && "border-t border-border/60 pt-4")}>
				<h3 className="text-[13px] font-medium">Connected agents</h3>
				{state.status === "loading" || state.status === "idle" ? (
					<div className="h-16 animate-pulse rounded-lg bg-muted/60" aria-busy>
						<span className="sr-only">Loading…</span>
					</div>
				) : state.status === "error" ? (
					<p className="text-[13px] text-red-600 dark:text-red-400">{state.message}</p>
				) : agents.length === 0 ? (
					<p className="rounded-lg border border-dashed border-border/80 px-3 py-4 text-center text-[13px] text-muted-foreground">No agents connected.</p>
				) : (
					agents.map((agent) => {
						const grantable = (columns ?? []).filter((column) => !agent.grants.some((grant) => grant.columnId === column.columnId));
						return (
							<div key={agent.id} className="overflow-hidden rounded-lg border border-border/70" data-testid="agent-connection">
								<div className="flex items-start justify-between gap-3 px-3 py-2.5">
									<div className="flex min-w-0 items-start gap-2.5">
										<span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
											<Bot className="size-3.5 stroke-[1.75]" />
										</span>
										<div className="min-w-0">
										<p className="truncate text-[13px] leading-5 font-medium">{agent.name}</p>
										<p className="text-[11.5px] text-muted-foreground">
											{agent.clientId ? "Connected with sign-in" : "Token"} · used {relative(agent.lastUsedAt, now)} · expires {relative(agent.expiresAt, now)}
										</p>
										</div>
									</div>
									{confirming === agent.id ? (
										<div className="flex shrink-0 gap-1">
											<Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setConfirming(null)}>
												Keep
											</Button>
											<Button variant="destructive" size="sm" className="h-7 px-2" disabled={busy} onClick={() => void revoke(agent)}>
												Disconnect now
											</Button>
										</div>
									) : (
										<Button
											variant="ghost"
											size="sm"
											className="h-7 shrink-0 px-2 text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
											disabled={busy}
											onClick={() => setConfirming(agent.id)}
										>
											Disconnect
										</Button>
									)}
								</div>
								{agent.grants.length === 0 && (
									<p className="border-t border-l-2 border-border/60 border-l-amber-500 bg-amber-500/10 px-3 py-1.5 text-xs">It can’t see any columns yet. Add one below.</p>
								)}
								{agent.grants.length > 0 && (
								<ul className="divide-y divide-border/60 border-t border-border/60">
								{agent.grants.map((grant) => (
									<li key={grant.columnId} className="flex items-center justify-between gap-2 py-1.5 pr-1.5 pl-3">
										<span className="min-w-0 truncate text-[13px]">{titleOf(grant.columnId)}</span>
										<AgentLevelSelect
											label={`${agent.name} access to ${titleOf(grant.columnId)}`}
											value={grant.level}
											disabled={busy}
											onChange={(level) => void setLevel(agent, grant.columnId, level)}
										/>
									</li>
								))}
								</ul>
								)}
								{grantable.length > 0 && (
									<div className="border-t border-border/60 p-1.5">
									<NativeSelect
										aria-label={`Give ${agent.name} a column`}
										wrapperClassName="w-full"
										className="border-dashed bg-transparent font-normal text-muted-foreground"
										value=""
										disabled={busy}
										onChange={(event) => { if (event.target.value) { void setLevel(agent, event.target.value, "read"); } }}
									>
										<option value="">+ Add a column…</option>
										{grantable.map((column) => (
											<option key={column.columnId} value={column.columnId}>
												{column.title || "Untitled column"}
												{column.owned ? "" : " (shared with you)"}
											</option>
										))}
									</NativeSelect>
									</div>
								)}
							</div>
						);
					})
				)}
			</section>
			{agents.length > 0 && <div className="border-t border-border/60 pt-4">{choices}</div>}
			<p className="border-t border-border/60 pt-4 text-xs leading-5 text-muted-foreground">
				Agents act as you, only on the columns you give them. They can never share columns, change links, delete columns or connect other agents. Each column’s
				agent button shows what agents did there, with undo.
			</p>
		</>
	);
}

function TokenSetup({
	app,
	columns,
	busy,
	onBack,
	onCreate,
}: {
	app: TokenApp;
	columns: Array<GrantableColumn> | null;
	busy: boolean;
	onBack: () => void;
	onCreate: (name: string, expiresInDays: number, levels: Record<string, AgentGrantLevel>) => void;
}) {
	const selected = APPS.find((entry) => entry.app === app);
	if (!selected) { throw new Error("Unknown agent app"); }
	const { title, defaultName } = selected;
	const [levels, setLevels] = useState<Record<string, AgentGrantLevel>>({});
	const [name, setName] = useState(defaultName);
	const [expiresInDays, setExpiresInDays] = useState(30);
	const chosen = Object.keys(levels).length;

	return (
		<section className="space-y-4">
			<BackButton onClick={onBack} disabled={busy} />
			<h3 className="text-[15px] font-semibold tracking-[-0.01em]">Connect {title}</h3>
			<ol>
				<Step number={1} title="Choose which columns it can use">
					<AgentColumnPicker columns={columns} levels={levels} onChange={setLevels} disabled={busy} />
					<p className="text-xs text-muted-foreground">You can change these any time under Agents, without a new command.</p>
				</Step>
				<Step number={2} title="Name it and choose how long it lasts">
					<div className="flex gap-2">
						<Input aria-label="Agent name" value={name} maxLength={80} disabled={busy} onChange={(event) => setName(event.target.value)} placeholder="Agent name" />
						<NativeSelect
							aria-label="Access lasts"
							className="h-9"
							value={expiresInDays}
							disabled={busy}
							onChange={(event) => setExpiresInDays(Number(event.target.value))}
						>
							{EXPIRY_CHOICES.map((choice) => (
								<option key={choice.days} value={choice.days}>
									{choice.label}
								</option>
							))}
						</NativeSelect>
					</div>
				</Step>
				<Step number={3} title={app === "claude-code" ? "Get the command for your terminal" : "Get the address and token"}>
					<Button disabled={busy || chosen === 0} onClick={() => onCreate(name.trim() || defaultName, expiresInDays, levels)}>
						{chosen === 0 ? "Choose a column first" : `Connect with ${chosen} column${chosen === 1 ? "" : "s"}`}
					</Button>
				</Step>
			</ol>
		</section>
	);
}

function TokenConnected({ view, endpoint, onDone }: { view: Extract<View, { kind: "connected" }>; endpoint: string; onDone: () => void }) {
	const columnCount = view.agent.grants.length;
	return (
		<section className="space-y-4" data-testid="agent-token">
			<div className="flex items-center gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.08] px-3 py-2.5 text-[13px]">
				<span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white">
					<Check className="size-3 stroke-[2.5]" />
				</span>
				<span>
					{view.agent.name} can use {columnCount} column{columnCount === 1 ? "" : "s"}. Finish setting it up below.
				</span>
			</div>
			<p className="border-l-2 border-amber-500 pl-2.5 text-xs leading-5 text-amber-800 dark:text-amber-300">
				This contains a secret key and is shown only once. Don’t share it. If you lose it, disconnect this agent and connect again.
			</p>
			{view.app === "claude-code" ? (
				<ol>
					<Step number={1} title="Copy this command">
						<CommandBlock value={claudeCodeCommand(endpoint, view.token)} label="Claude Code command" />
					</Step>
					<Step number={2} title="Paste it into your terminal and press Enter">
						<p className="text-xs leading-5 text-muted-foreground">
							Connected Todoflare before? Run <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.95em] [box-decoration-break:clone]">claude mcp remove --scope user todoflare</code> first.
						</p>
					</Step>
					<Step number={3} title={<>Start Claude Code with <code className="rounded bg-muted px-1 font-mono text-[0.95em]">claude</code> and ask it to use Todoflare</>}>
						<p className="text-xs text-muted-foreground">For example: “List my Todoflare columns” or “Add ‘Buy stamps’ to my Errands column”.</p>
					</Step>
					<Step number={4} title="Optional: install the Todoflare Agent Skill">
						<CommandBlock value={skillsInstallCommand(new URL(endpoint).origin)} label="Agent Skills command" />
					</Step>
				</ol>
			) : (
				<ol>
					<Step number={1} title="Give your app this MCP server address">
						<CopyField value={endpoint} label="server address" />
					</Step>
					<Step number={2} title="And this token, sent as a bearer token">
						<CopyField value={view.token} label="token" />
						<p className="text-xs text-muted-foreground">
							The app sends it as the header <code className="rounded bg-muted px-1 font-mono text-[0.95em]">Authorization: Bearer &lt;token&gt;</code>.
						</p>
					</Step>
				</ol>
			)}
			<div className="flex justify-end">
				<Button onClick={onDone}>Done</Button>
			</div>
		</section>
	);
}

function CodingClientSetup({ app, endpoint, onBack }: { app: "codex" | "cursor" | "vscode"; endpoint: string; onBack: () => void }) {
	const config = codingClientSnippet(app, endpoint);
	const siteOrigin = new URL(endpoint).origin;
	return (
		<section className="space-y-4">
			<BackButton onClick={onBack} />
			<h3 className="text-[15px] font-semibold tracking-[-0.01em]">{config.title}</h3>
			<ol>
				<Step number={1} title={<>Add Todoflare to <code className="rounded bg-muted px-1 font-mono text-[0.95em]">{config.file}</code></>}>
					<CopyField value={config.code} label={`${config.file} config`} />
				</Step>
				<Step number={2} title={config.followUp}>
					<p className="text-xs text-muted-foreground">You’ll see it under Connected agents here and can change its columns or disconnect at any time.</p>
				</Step>
				<Step number={3} title="Optional: install the Todoflare Agent Skill">
					<CommandBlock value={skillsInstallCommand(siteOrigin)} label="Agent Skills command" />
				</Step>
			</ol>
			<div className="sticky bottom-0 -mx-6 -mb-6 flex justify-end border-t border-border/60 bg-background/95 px-6 py-3 backdrop-blur-md">
				<Button variant="outline" onClick={onBack}>
					Done
				</Button>
			</div>
		</section>
	);
}

function ClaudeAiSetup({ endpoint, onBack }: { endpoint: string; onBack: () => void }) {
	return (
		<section className="space-y-4">
			<BackButton onClick={onBack} />
			<h3 className="text-[15px] font-semibold tracking-[-0.01em]">Connect Claude.ai</h3>
			<ol>
				<Step number={1} title="Copy this address">
					<CopyField value={endpoint} label="connector address" />
				</Step>
				<Step number={2} title="In Claude.ai, open Settings → Connectors and choose “Add custom connector”">
					<Button variant="outline" size="sm" asChild>
						<a href={CLAUDE_CONNECTORS_URL} target="_blank" rel="noopener noreferrer">
							Open Claude.ai connectors
							<ExternalLink className="size-3.5" />
						</a>
					</Button>
				</Step>
				<Step number={3} title="Name it Todoflare, paste the address, and add it. Then click Connect" />
				<Step number={4} title="Claude sends you back to Todoflare. Choose the columns it can use and click Allow">
					<p className="text-xs text-muted-foreground">You’ll then see Claude under Connected agents here, and can change its columns any time.</p>
				</Step>
			</ol>
			<div className="sticky bottom-0 -mx-6 -mb-6 flex justify-end border-t border-border/60 bg-background/95 px-6 py-3 backdrop-blur-md">
				<Button variant="outline" onClick={onBack}>
					Done
				</Button>
			</div>
		</section>
	);
}

function ChatGptSetup({ endpoint, onBack }: { endpoint: string; onBack: () => void }) {
	return (
		<section className="space-y-4">
			<BackButton onClick={onBack} />
			<h3 className="text-[15px] font-semibold tracking-[-0.01em]">Connect ChatGPT</h3>
			<ol>
				<Step number={1} title="In ChatGPT, open Plugins, click Add, and choose “Add custom MCP server”">
					<Button variant="outline" size="sm" asChild>
						<a href={CHATGPT_PLUGINS_URL} target="_blank" rel="noopener noreferrer">
							Open ChatGPT plugins
							<ExternalLink className="size-3.5" />
						</a>
					</Button>
				</Step>
				<Step number={2} title="Fill in the form with these">
					<dl className="space-y-2">
						<div className="space-y-1">
							<dt className="text-[10.5px] font-medium tracking-[0.06em] text-muted-foreground uppercase">Icon (optional)</dt>
							<dd>
								<Button variant="outline" size="sm" asChild>
									<a href={CHATGPT_FORM.iconPath} download="todoflare-icon.png">
										<img src={CHATGPT_FORM.iconPath} alt="" className="size-4 rounded-sm" />
										Download icon
										<Download className="size-3.5" />
									</a>
								</Button>
							</dd>
						</div>
						<div className="space-y-1">
							<dt className="text-[10.5px] font-medium tracking-[0.06em] text-muted-foreground uppercase">Name</dt>
							<dd>
								<CopyField value={CHATGPT_FORM.name} label="name" />
							</dd>
						</div>
						<div className="space-y-1">
							<dt className="text-[10.5px] font-medium tracking-[0.06em] text-muted-foreground uppercase">Description</dt>
							<dd>
								<CopyField value={CHATGPT_FORM.description} label="description" />
							</dd>
						</div>
						<div className="space-y-1">
							<dt className="text-[10.5px] font-medium tracking-[0.06em] text-muted-foreground uppercase">Connection: Server URL</dt>
							<dd>
								<CopyField value={endpoint} label="server URL" />
							</dd>
						</div>
					</dl>
					<p className="text-xs text-muted-foreground">Leave Authentication on OAuth. Advanced OAuth settings need no changes.</p>
				</Step>
				<Step number={3} title="Tick “I understand and want to continue”, then create it and connect" />
				<Step number={4} title="ChatGPT sends you back to Todoflare. Choose the columns it can use and click Allow">
					<p className="text-xs text-muted-foreground">You’ll then see ChatGPT under Connected agents here, and can change its columns any time.</p>
				</Step>
			</ol>
			<div className="sticky bottom-0 -mx-6 -mb-6 flex justify-end border-t border-border/60 bg-background/95 px-6 py-3 backdrop-blur-md">
				<Button variant="outline" onClick={onBack}>
					Done
				</Button>
			</div>
		</section>
	);
}
