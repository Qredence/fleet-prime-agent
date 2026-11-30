import { ProjectIdSchema } from "@prime-agent/web-protocol";
import { getPrimeConfig } from "../prime-config";
import { cwdForRequest } from "../project-request";
import { getBridge } from "../singleton";
import { wrapApiHandler } from "../wrap-api-handler";
import { TUI_ONLY_COMMANDS } from "./command-visibility";
import { requireSession } from "./session-access";

const BUILTIN_SLASH_COMMANDS: ReadonlyArray<{
	name: string;
	description: string;
	argumentHint?: string;
}> = [
	{ name: "settings", description: "Open settings menu" },
	{ name: "model", description: "Select model (opens selector UI)", argumentHint: "[search]" },
	{ name: "effort", description: "Select reasoning/thinking level (opens selector UI)", argumentHint: "[level]" },
	{ name: "fast", description: "Toggle OpenAI Fast mode" },
	{ name: "scoped-models", description: "Enable/disable models for Alt+M cycling" },
	{
		name: "export",
		description: "Export session (HTML default, or specify path: .html/.jsonl)",
		argumentHint: "[path]",
	},
	{ name: "import", description: "Import and resume a session from a JSONL file", argumentHint: "<path.jsonl>" },
	{ name: "share", description: "Copy the transcript" },
	{ name: "copy", description: "Copy last agent message to clipboard" },
	{ name: "btw", description: "Ask a side question without adding it to the session", argumentHint: "<question>" },
	{ name: "name", description: "Set or show the session display name", argumentHint: "[name]" },
	{ name: "session", description: "Show session info" },
	{ name: "system-prompt", description: "Show the exact system prompt sent to the model" },
	{ name: "logs", description: "Show where daemon and client logs are saved" },
	{ name: "context", description: "Show token, cost, and context usage" },
	{ name: "changelog", description: "Show changelog entries" },
	{ name: "hotkeys", description: "Show keyboard shortcuts" },
	{ name: "fork", description: "Create a new fork from a previous user message", argumentHint: "[message-entry-id]" },
	{ name: "clone", description: "Duplicate the current session at the current position" },
	{ name: "tree", description: "Navigate session tree (switch branches)" },
	{ name: "agents", description: "List saved sessions" },
	{ name: "login", description: "Configure provider authentication" },
	{ name: "logout", description: "Remove provider authentication" },
	{ name: "mcp", description: "Open MCP Connections", argumentHint: "[list|login <name>|logout <name>]" },
	{
		name: "new",
		description: "Start a new session, optionally named and/or with an initial prompt",
		argumentHint: '[--name "session name" --] [prompt]',
	},
	{
		name: "compact",
		description: "Compact the session context; optional instructions focus the summary",
		argumentHint: "[instructions]",
	},
	{ name: "refine", description: "Refine continual harness prompt notes, skills, subagents, and memory" },
	{
		name: "goal",
		description: "Set or view a persistent goal; supports pause, resume, and clear",
		argumentHint: "[objective]",
	},
	{
		name: "autonomous",
		description: "Set or view autonomous mode with an optional budget",
		argumentHint:
			"[status|off|on [--max-continuations <n>] [--max-turns <n>] [--max-tokens <n>] [--timeout-ms <n>] [--gate <command>]]",
	},
	{ name: "rlm-max-depth", description: "Set or view per-chat RLM max depth", argumentHint: "[<int> [--global]]" },
	{ name: "heartbeat", description: "Set or view a persistent heartbeat" },
	{ name: "heartbeats", description: "View and manage all user and agent heartbeats" },
	{ name: "reload", description: "Reload keybindings, extensions, skills, prompts, and themes" },
];

export function handleChatCommandsGet(request: Request): Promise<Response> {
	return wrapApiHandler(async () => {
		const cwd = await cwdForRequest(request);
		const config = getPrimeConfig();
		const loader = await config.resourceLoaderFor(cwd);

		const skillsResult = loader.getSkills();
		const promptsResult = loader.getPrompts();
		const extensionsResult = loader.getExtensions();
		const enableSkillCommands = config.settingsFor(cwd).getEnableSkillCommands();

		const sessionId = new URL(request.url).searchParams.get("sessionId") ?? undefined;
		const projectIdParam = new URL(request.url).searchParams.get("projectId");
		const projectId = projectIdParam ? ProjectIdSchema.parse(projectIdParam) : undefined;
		let session: Awaited<ReturnType<typeof requireSession>>;
		try {
			session = sessionId ? await requireSession(sessionId, { projectId }) : undefined;
		} catch {
			// Discovery remains available when a saved session cannot resume.
			session = undefined;
		}
		const daemonCommands =
			session && sessionId
				? await getBridge()
						.listDaemonCommands(sessionId)
						.catch(() => [])
				: [];
		const advertised =
			daemonCommands.length > 0
				? daemonCommands
				: BUILTIN_SLASH_COMMANDS.filter((cmd) => !TUI_ONLY_COMMANDS.has(cmd.name));
		const builtin = advertised
			.filter((cmd) => !TUI_ONLY_COMMANDS.has(cmd.name) && !cmd.name.startsWith("skill:"))
			.map((cmd) => ({
				name: cmd.name,
				description: cmd.description,
				argumentHint: cmd.argumentHint,
				source: "builtin" as const,
			}));

		const seenSkillNames = new Set<string>();
		const daemonSkillCommands = daemonCommands.flatMap((command) => {
			if (!command.name.startsWith("skill:") || seenSkillNames.has(command.name)) return [];
			seenSkillNames.add(command.name);
			return [
				{
					name: command.name,
					description: command.description,
					source: "skill" as const,
					passThrough: true as const,
				},
			];
		});
		const loaderSkillCommands = skillsResult.skills.flatMap((skill) => {
			const name = `skill:${skill.name}`;
			if (seenSkillNames.has(name)) return [];
			seenSkillNames.add(name);
			return [
				{
					name,
					description: skill.description,
					source: "skill" as const,
					passThrough: true as const,
				},
			];
		});
		// The switch hides every skill command. A daemon command list is the
		// skill menu; the loader fills in only when the daemon returned none.
		const skillCommands = enableSkillCommands
			? daemonCommands.length > 0
				? daemonSkillCommands
				: loaderSkillCommands
			: [];
		let snapshot: Awaited<ReturnType<ReturnType<typeof getBridge>["getResourceSnapshot"]>> | null = null;
		if (session) {
			try {
				snapshot = await getBridge().getResourceSnapshot(session.sessionId, cwd);
			} catch {
				snapshot = null;
			}
		}

		const promptCommands = promptsResult.prompts.map((p) => ({
			name: p.name,
			description: p.description,
			argumentHint: p.argumentHint,
			source: "prompt" as const,
			passThrough: true,
		}));

		const extensionCommands = extensionsResult.extensions.flatMap((ext) =>
			Array.from(ext.commands.values()).map((cmd) => ({
				name: cmd.name,
				description: cmd.description,
				source: "extension" as const,
			})),
		);

		const diagnostics: string[] = [
			...skillsResult.diagnostics.map((d) => d.message),
			...promptsResult.diagnostics.map((d) => d.message),
			...extensionsResult.errors.map((e) => `${e.path}: ${e.error}`),
			...(snapshot?.diagnostics.skills ?? []).map(
				(diagnostic) =>
					`${diagnostic.type}: ${diagnostic.message}${diagnostic.path ? ` (${diagnostic.path})` : ""}`,
			),
		];

		return Response.json({
			commands: [...builtin, ...skillCommands, ...promptCommands, ...extensionCommands],
			diagnostics,
		});
	}, request);
}
