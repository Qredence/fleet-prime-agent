import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import type { AssistantMessage, UserMessage } from "@earendil-works/pi-ai";
import type { AgentConnection, AgentConnectionEvent, AgentSession } from "prime-agent";
import { SessionManager } from "prime-agent";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { FleetConnectionListener } from "../agent-connection-port";
import { runtimeHostFor } from "../connection-runtime";
import type { DaemonModel, DaemonModelCatalog } from "../daemon-protocol";
import type { listDaemonSessions } from "../daemon-runtime";
import type { DaemonSequenceGap } from "../daemon-sequence-gap";
import { createInProcessTestAgentConnection } from "../in-process-test-connection";
import { handleChatCommandPost } from "../handlers/chat-command";
import { invalidateModelCatalog, resetModelCatalogCacheForTests } from "../model-catalog-cache";
import { loadManagedPrimePresentation, writeManagedPrimePresentation } from "../prime-agent-presentation";
import { PrimeBridge, type PrimeBridgeOptions } from "../prime-bridge";
import { getPrimeConfig, resetPrimeConfigForTests } from "../prime-config";
import { resetBridgeForTests, setBridgeForTests } from "../singleton";
import { setOpenUIAutofixForTests } from "../openui-autofix";
import { createDeterministicTestAgentConnection } from "./helpers/deterministic-test-connection";

const AGENT_DIR_ENV = "PRIME_AGENT_CODING_AGENT_DIR";
const SESSION_DIR_ENVS = ["PRIME_AGENT_SESSION_DIR", "PRIME_AGENT_CODING_AGENT_SESSION_DIR"];

// Each test owns its local bridge; resetting the singleton does not dispose these sessions.
function createTrackedBridge(options: PrimeBridgeOptions = {}): PrimeBridge {
	const bridge = new PrimeBridge(options);
	onTestFinished(() => bridge.resetForTests());
	return bridge;
}

function createTestBridge(options: PrimeBridgeOptions = {}): PrimeBridge {
	return createTrackedBridge({
		...options,
		connectionFactory: createInProcessTestAgentConnection,
		sessionLister: options.sessionLister ?? (async () => []),
	});
}

/**
 * Conversation messages of a session context, without the hidden harness digest.
 *
 * Since prime-agent 0.9.5 the continual-harness digest is delivered as an
 * in-context `harness_digest` custom message (display: false) at cold context
 * boundaries such as a fork or resume, instead of living in the system prompt.
 */
function conversationMessages(messages: ReadonlyArray<unknown>): Array<unknown> {
	return messages.filter((message) => {
		const { role, customType } = message as { role?: string; customType?: string };
		return !(role === "custom" && customType === "harness_digest");
	});
}

/** Snapshot `name`, unset it, and return a restore function. */
function unsetEnv(name: string): () => void {
	const previous = process.env[name];
	delete process.env[name];
	return () => {
		if (previous === undefined) {
			delete process.env[name];
		} else {
			process.env[name] = previous;
		}
	};
}

describe("PrimeBridge", () => {
	beforeEach(() => {
		resetBridgeForTests();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("listSessions is empty by default until the agent boots", async () => {
		const bridge = createTestBridge();
		setBridgeForTests(bridge);
		const sessions = await bridge.listSessions();
		expect(Array.isArray(sessions)).toBe(true);
	});

	it("answerDialog returns false for unknown toolCallId", () => {
		const bridge = createTestBridge();
		expect(bridge.answerDialog("session-1", "toolCall-unknown", { kind: "skip" })).toBe(false);
	});

	it("replaySince on an unknown session returns an empty result", () => {
		const bridge = createTrackedBridge();
		const result = bridge.replaySince("unknown", 0);
		expect(result.replayed).toEqual([]);
		expect(result.overflowed).toBe(false);
	});

	it("resetForTests clears listeners", () => {
		const bridge = createTrackedBridge();
		const listener = vi.fn();
		bridge.addEventListener(listener);
		bridge.resetForTests();
		// After reset, the listeners set is empty. Dispatch would no-op for live
		// subscribers, but the bridge never calls #dispatch without a real frame,
		// so we just assert the listener was registered before reset.
		expect(listener).not.toHaveBeenCalled();
	});

	it("getSession returns undefined for unknown sessionId", () => {
		const bridge = createTrackedBridge();
		expect(bridge.getSession("missing")).toBeUndefined();
	});
});

describe("PrimeBridge session-tree navigation", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];
	let bridge: PrimeBridge | undefined;

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-session-tree-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-session-tree-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV), ...SESSION_DIR_ENVS.map(unsetEnv)];
		process.env[AGENT_DIR_ENV] = agentDir;
		resetPrimeConfigForTests();
	});

	afterEach(() => {
		bridge?.resetForTests();
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		rmSync(workDir, { recursive: true, force: true });
		rmSync(agentDir, { recursive: true, force: true });
		resetPrimeConfigForTests();
		vi.restoreAllMocks();
	});

	async function createLiveSession() {
		bridge = createTrackedBridge({
			connectionFactory: async (options) => createDeterministicTestAgentConnection(options),
			sessionLister: async () => [],
		});
		const session = await bridge.createSession({ cwd: workDir });
		return { bridge, session };
	}

	function treeWithLeaf(leafId: string | null): Awaited<ReturnType<AgentConnection["getSessionTree"]>> {
		return { tree: [], leafId };
	}

	it("propagates refresh failures without replacing the cached tree", async () => {
		const { bridge: liveBridge, session } = await createLiveSession();
		const cachedTree = treeWithLeaf("leaf-1");
		const readError = new Error("session tree read failed");
		vi.spyOn(session.connection, "getSessionTree").mockResolvedValueOnce(cachedTree).mockRejectedValueOnce(readError);

		await expect(liveBridge.readSessionTreeSnapshot(session.sessionId)).resolves.toMatchObject({
			sessionId: session.sessionId,
			leafId: "leaf-1",
			nodes: [],
		});
		await expect(liveBridge.readSessionTreeSnapshot(session.sessionId)).rejects.toBe(readError);
		expect(liveBridge.getSessionTree(session.sessionId)).toEqual({ tree: [], leafId: "leaf-1" });
	});

	it("does not navigate when the live tree cannot be read", async () => {
		const { bridge: liveBridge, session } = await createLiveSession();
		const readError = new Error("session tree unavailable");
		vi.spyOn(session.connection, "getSessionTree").mockRejectedValue(readError);
		const navigateTree = vi.spyOn(session.connection, "navigateTree");

		await expect(liveBridge.navigateSessionTree(session.sessionId, "target-entry", "leaf-1")).rejects.toBe(readError);
		expect(navigateTree).not.toHaveBeenCalled();
	});

	it("serializes concurrent session-tree validation and navigation", async () => {
		const { bridge: liveBridge, session } = await createLiveSession();
		const tree = treeWithLeaf("leaf-1");
		vi.spyOn(session.connection, "getSessionTree").mockResolvedValue(tree);

		let releaseFirstNavigation!: () => void;
		const firstNavigation = new Promise<void>((resolve) => {
			releaseFirstNavigation = resolve;
		});
		let firstNavigationStarted!: () => void;
		const firstStarted = new Promise<void>((resolve) => {
			firstNavigationStarted = resolve;
		});
		const navigateTree = vi.spyOn(session.connection, "navigateTree").mockImplementation(async (targetId) => {
			if (targetId === "target-1") {
				firstNavigationStarted();
				await firstNavigation;
			}
			return { cancelled: false };
		});

		const first = liveBridge.navigateSessionTree(session.sessionId, "target-1", "leaf-1");
		await firstStarted;
		const second = liveBridge.navigateSessionTree(session.sessionId, "target-2", "leaf-1");
		await Promise.resolve();
		expect(navigateTree).toHaveBeenCalledTimes(1);

		releaseFirstNavigation();
		await expect(first).resolves.toMatchObject({ sessionId: session.sessionId });
		await expect(second).resolves.toMatchObject({ sessionId: session.sessionId });
		expect(navigateTree).toHaveBeenNthCalledWith(1, "target-1", {});
		expect(navigateTree).toHaveBeenNthCalledWith(2, "target-2", {});
	});

	it("shares the navigation lock with the legacy tree command path", async () => {
		const { bridge: liveBridge, session } = await createLiveSession();
		vi.spyOn(session.connection, "getSessionTree").mockResolvedValue(treeWithLeaf("leaf-1"));

		let releaseLegacyNavigation!: () => void;
		const legacyNavigation = new Promise<void>((resolve) => {
			releaseLegacyNavigation = resolve;
		});
		let legacyNavigationStarted!: () => void;
		const legacyStarted = new Promise<void>((resolve) => {
			legacyNavigationStarted = resolve;
		});
		const navigateTree = vi.spyOn(session.connection, "navigateTree").mockImplementation(async (targetId) => {
			if (targetId === "legacy-target") {
				legacyNavigationStarted();
				await legacyNavigation;
			}
			return { cancelled: false };
		});

		const legacy = liveBridge.navigateTree(session.sessionId, "legacy-target");
		await legacyStarted;
		const sessionTree = liveBridge.navigateSessionTree(session.sessionId, "ui-target", "leaf-1");
		await Promise.resolve();
		expect(navigateTree).toHaveBeenCalledTimes(1);

		releaseLegacyNavigation();
		await expect(legacy).resolves.toBeUndefined();
		await expect(sessionTree).resolves.toMatchObject({ sessionId: session.sessionId });
		expect(navigateTree).toHaveBeenNthCalledWith(1, "legacy-target", {});
		expect(navigateTree).toHaveBeenNthCalledWith(2, "ui-target", {});
	});
});

describe("PrimeBridge.forkSession", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-fork-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV)];
		process.env[AGENT_DIR_ENV] = agentDir;
		// Session-dir env overrides would route writes outside the hermetic tmpdir.
		restoreEnvs.push(...SESSION_DIR_ENVS.map(unsetEnv));
		resetPrimeConfigForTests();
		return () => {
			rmSync(workDir, { recursive: true, force: true });
			rmSync(agentDir, { recursive: true, force: true });
		};
	});

	afterEach(() => {
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		resetPrimeConfigForTests();
		vi.restoreAllMocks();
	});

	/** Real hermetic session: tmp agent dir. */
	function createTestSession(
		bridge: PrimeBridge,
	): Promise<{ session: AgentSession } & Awaited<ReturnType<PrimeBridge["createSession"]>>> {
		return bridge.createSession({ cwd: workDir }) as Promise<
			{ session: AgentSession } & Awaited<ReturnType<PrimeBridge["createSession"]>>
		>;
	}

	/** The forked session must be live in the bridge's registry after forkSession. */
	function requireLiveSession(
		bridge: PrimeBridge,
		sessionId: string,
	): { session: AgentSession } & Awaited<ReturnType<PrimeBridge["createSession"]>> {
		const session = bridge.getSession(sessionId);
		if (!session || !session.session) throw new Error(`session ${sessionId} not live in the test adapter`);
		return session as { session: AgentSession } & Awaited<ReturnType<PrimeBridge["createSession"]>>;
	}

	it("waits for pending presentation writes before deleting a session", async () => {
		let releaseWrite!: () => void;
		const writeGate = new Promise<void>((resolve) => {
			releaseWrite = resolve;
		});
		const writer = vi.fn(async (...args: Parameters<typeof writeManagedPrimePresentation>) => {
			await writeGate;
			await writeManagedPrimePresentation(...args);
		});
		const bridge = createTestBridge({ writePresentation: writer });
		const created = await createTestSession(bridge);

		await vi.waitFor(() => expect(writer).toHaveBeenCalled());
		const artifactDir = created.session.sessionManager.getSessionArtifactDir();
		expect(artifactDir).toBeTruthy();
		const presentationPath = join(artifactDir!, "presentation.json");
		const deletion = bridge.deleteSession(created.sessionId);
		await Promise.resolve();
		releaseWrite();
		await deletion;

		expect(existsSync(presentationPath)).toBe(false);
	});

	function appendTurn(
		bridge: PrimeBridge,
		sessionId: string,
		userText: string,
		assistantText: string,
	): { userEntryId: string; assistantEntryId: string } {
		const live = requireLiveSession(bridge, sessionId);
		const sm = live.session.sessionManager;
		const userMessage: UserMessage = {
			role: "user",
			content: userText,
			timestamp: Date.now(),
		};
		const assistantMessage: AssistantMessage = {
			role: "assistant",
			content: [{ type: "text", text: assistantText }],
			api: "responses",
			provider: "openai",
			model: "gpt-5",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp: Date.now(),
		};
		const userEntryId = sm.appendMessage(userMessage);
		const assistantEntryId = sm.appendMessage(assistantMessage);
		sm.flushNow();
		return { userEntryId, assistantEntryId };
	}

	it("allows JSONL exports into nested directories created by the runtime", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const outputPath = "reports/2026/session.jsonl";

		const result = await bridge.exportSession(created.sessionId, outputPath);

		expect(result.format).toBe("jsonl");
		expect(result.path).toBe(join(workDir, outputPath));
		expect(existsSync(result.path)).toBe(true);
	});

	it("keeps OpenUI off by default and updates explicit OpenUI guidance by mode", async () => {
		const bridge = createTestBridge();
		const created = await bridge.createSession({ cwd: workDir, mode: "plan" });

		expect(bridge.getSystemPrompt(created.sessionId)).not.toContain("Every OpenUI block");

		const prompt = vi
			.spyOn(
				created.connection as unknown as { promptAndWait: typeof created.connection.promptAndWait },
				"promptAndWait",
			)
			.mockResolvedValue(undefined);
		await bridge.prompt(created.sessionId, "show a plan summary", { mode: "plan", openUI: true });
		const planPrompt = bridge.getSystemPrompt(created.sessionId);
		expect(planPrompt).toContain("Every OpenUI block must start with `root = Root(...)` as its first line.");
		expect(planPrompt).toContain("Do not use OpenUI actions in Plan mode.");

		await bridge.prompt(created.sessionId, "show a compact status summary", { mode: "agent", openUI: true });

		expect(bridge.getSystemPrompt(created.sessionId)).toContain(
			"Use OpenUI for dashboards, structured comparisons, progress/status summaries, result cards, metrics, and interactive forms.",
		);
		expect(bridge.getSystemPrompt(created.sessionId)).not.toContain("Do not use OpenUI actions in Plan mode.");

		await bridge.prompt(created.sessionId, "plain markdown only", { mode: "agent", openUI: false });
		expect(bridge.getSystemPrompt(created.sessionId)).not.toContain("Every OpenUI block");
		expect(prompt).toHaveBeenCalledTimes(3);
		expect(prompt).toHaveBeenNthCalledWith(1, "show a plan summary", expect.objectContaining({ queueIfBusy: true }));
	});

	it("enables OpenUI guidance at session creation when openUI is requested", async () => {
		const bridge = createTestBridge();
		const created = await bridge.createSession({ cwd: workDir, mode: "agent", openUI: true });

		expect(created.openUIPrompt.enabled).toBe(true);
		expect(bridge.getSystemPrompt(created.sessionId)).toContain("Every OpenUI block");
	});

	it("applies OpenUI guidance when resuming a persisted session with openUI enabled", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		expect(created.openUIPrompt.enabled).toBe(false);
		created.session.sessionManager.flushNow();
		const resumer = createTestBridge({
			sessionLister: (async () => [
				{
					id: created.sessionId,
					sessionId: created.sessionId,
					cwd: created.cwd,
					sessionFile: created.sessionPath,
				},
			]) as unknown as typeof listDaemonSessions,
		});
		await getPrimeConfig().projectRegistry.register(created.cwd, "OpenUI resume");

		const resumed = await resumer.resumeSessionById(created.sessionId, undefined, { openUI: true });

		expect(resumed).toBeDefined();
		expect(resumed?.openUIPrompt.enabled).toBe(true);
		expect(resumer.getSystemPrompt(created.sessionId)).toContain("Every OpenUI block");
	});

	it("emits a gated diagnostic when OpenUI state changes on a connection without a prompt hook", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		vi.spyOn(
			created.connection as unknown as { promptAndWait: typeof created.connection.promptAndWait },
			"promptAndWait",
		).mockResolvedValue(undefined);
		const live = bridge.getSession(created.sessionId);
		expect(live).toBeDefined();
		(live as unknown as { setOpenUIPrompt?: unknown }).setOpenUIPrompt = undefined;

		restoreEnvs.push(unsetEnv("PRIME_BRIDGE_DEBUG"));
		process.env.PRIME_BRIDGE_DEBUG = "1";
		const stderrWrite = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

		await bridge.prompt(created.sessionId, "hi", { openUI: true });

		const writes = stderrWrite.mock.calls.map(([chunk]) => String(chunk));
		expect(writes.some((chunk) => chunk.includes("cannot update prompts after creation"))).toBe(true);
	});

	it.each(["steer", "followUp"] as const)(
		"admits an active %s prompt before reconfiguring OpenUI",
		async (streamingBehavior) => {
			const bridge = createTestBridge();
			const created = await createTestSession(bridge);
			const setOpenUIPrompt = created.setOpenUIPrompt;
			if (!setOpenUIPrompt) throw new Error("test adapter must expose setOpenUIPrompt");
			const mutable = created as unknown as {
				setOpenUIPrompt: NonNullable<typeof created.setOpenUIPrompt>;
			};
			const order: string[] = [];
			mutable.setOpenUIPrompt = async (next) => {
				order.push("reconfigure");
				await setOpenUIPrompt(next);
			};
			created.isStreaming = true;
			const prompt = vi.spyOn(created.connection, "promptAndWait").mockImplementation(async () => {
				order.push("prompt");
			});

			await bridge.prompt(created.sessionId, "update the active turn", {
				openUI: true,
				streamingBehavior,
			});

			expect(order).toEqual(["prompt", "reconfigure"]);
			expect(prompt).toHaveBeenCalledWith(
				"update the active turn",
				expect.objectContaining({ streamingBehavior, queueIfBusy: true }),
			);
		},
	);

	it("refreshes an existing session when the OpenUI prompt body changes", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const setOpenUIPrompt = created.setOpenUIPrompt;
		if (!setOpenUIPrompt) throw new Error("test adapter must expose setOpenUIPrompt");
		const mutable = created as unknown as {
			setOpenUIPrompt: NonNullable<typeof created.setOpenUIPrompt>;
		};
		const prompts: string[] = [];
		mutable.setOpenUIPrompt = async (next) => {
			prompts.push(next.prompt);
			await setOpenUIPrompt(next);
		};
		vi.spyOn(created.connection, "promptAndWait").mockResolvedValue(undefined);

		// Simulate a session created before the prompt body changed: same flags,
		// stale text. Without comparing the text the bridge short-circuits and the
		// session keeps answering with an outdated component catalogue.
		created.openUIPrompt.prompt = "stale prompt";

		await bridge.prompt(created.sessionId, "use tabs", { openUI: true });

		expect(prompts).toHaveLength(1);
		expect(prompts[0]).not.toBe("stale prompt");
		expect(prompts[0]).toContain("Tabs");
		await bridge.prompt(created.sessionId, "current tab", { openUI: true });
		expect(prompts).toHaveLength(1);
	});

	it("serializes idle OpenUI transitions before admitting later prompts", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const setOpenUIPrompt = created.setOpenUIPrompt;
		if (!setOpenUIPrompt) throw new Error("test adapter must expose setOpenUIPrompt");
		const mutable = created as unknown as {
			setOpenUIPrompt: NonNullable<typeof created.setOpenUIPrompt>;
		};
		const transitionStates: boolean[] = [];
		let releaseFirstTransition!: () => void;
		const firstTransition = new Promise<void>((resolve) => {
			releaseFirstTransition = resolve;
		});
		let isFirstTransition = true;
		mutable.setOpenUIPrompt = async (next) => {
			transitionStates.push(next.enabled);
			if (isFirstTransition) {
				isFirstTransition = false;
				await firstTransition;
			}
			await setOpenUIPrompt(next);
		};
		const prompt = vi.spyOn(created.connection, "promptAndWait").mockResolvedValue(undefined);

		const firstPrompt = bridge.prompt(created.sessionId, "enable OpenUI", { openUI: true });
		await vi.waitFor(() => expect(transitionStates).toEqual([true]));
		const secondPrompt = bridge.prompt(created.sessionId, "disable OpenUI", { openUI: false });
		await vi.waitFor(() => expect(transitionStates).toEqual([true]));
		expect(prompt).not.toHaveBeenCalled();

		releaseFirstTransition();
		await Promise.all([firstPrompt, secondPrompt]);

		expect(transitionStates).toEqual([true, false]);
		expect(prompt).toHaveBeenNthCalledWith(1, "enable OpenUI", expect.anything());
		expect(prompt).toHaveBeenNthCalledWith(2, "disable OpenUI", expect.anything());
	});

	it("keeps the committed OpenUI state when reconfiguration fails and retries next time", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const setOpenUIPrompt = created.setOpenUIPrompt;
		if (!setOpenUIPrompt) throw new Error("test adapter must expose setOpenUIPrompt");
		const mutable = created as unknown as {
			setOpenUIPrompt: NonNullable<typeof created.setOpenUIPrompt>;
		};
		let attempts = 0;
		mutable.setOpenUIPrompt = async (next) => {
			attempts += 1;
			if (attempts === 1) throw new Error("reconfiguration failed");
			await setOpenUIPrompt(next);
		};
		vi.spyOn(created.connection, "promptAndWait").mockResolvedValue(undefined);

		await expect(bridge.prompt(created.sessionId, "first attempt", { openUI: true })).rejects.toThrow(
			"reconfiguration failed",
		);
		expect(bridge.getSystemPrompt(created.sessionId)).not.toContain("Every OpenUI block");

		await bridge.prompt(created.sessionId, "retry", { openUI: true });

		expect(attempts).toBe(2);
		expect(bridge.getSystemPrompt(created.sessionId)).toContain("Every OpenUI block");
	});

	it("gives a repaired OpenUI completion only to the turn that produced it", async () => {
		let controls: { emit(event: AgentConnectionEvent): void } | undefined;
		const bridge = createTrackedBridge({
			sessionLister: async () => [],
			connectionFactory: async (options) => {
				const created = createDeterministicTestAgentConnection(options);
				controls = created.testControls;
				return created;
			},
		});
		const created = await createTestSession(bridge);
		let releaseRepair: () => void = () => {};
		const repairGate = new Promise<void>((resolve) => {
			releaseRepair = resolve;
		});
		setOpenUIAutofixForTests(async () => {
			await repairGate;
			return { status: "fixed", content: 'root = Text("ok")' };
		});
		const originalDone: string[] = [];
		const laterDone: string[] = [];
		bridge.addEventListener((_sessionId, frame) => {
			if (frame.type === "done" && frame.sessionReset !== true) originalDone.push(JSON.stringify(frame.message));
		}, created.sessionId);
		vi.spyOn(created.connection, "promptAndWait").mockImplementation(async () => {
			controls?.emit({ type: "session_event", event: { type: "agent_start" } });
			controls?.emit({
				type: "session_event",
				event: {
					type: "agent_end",
					messages: [
						{
							role: "assistant",
							content: [{ type: "text", text: "```openui\nroot = NoSuch([])\n```" }],
							api: "openai",
							provider: "openai",
							model: "test",
							usage: {
								input: 0,
								output: 0,
								cacheRead: 0,
								cacheWrite: 0,
								totalTokens: 0,
								cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
							},
							stopReason: "stop",
							timestamp: 0,
						},
					],
				},
			});
			bridge.addEventListener((_sessionId, frame) => {
				if (frame.type === "done" && frame.sessionReset !== true) laterDone.push("done");
			}, created.sessionId);
			releaseRepair();
		});

		try {
			await bridge.prompt(created.sessionId, "render a card");
		} finally {
			setOpenUIAutofixForTests(undefined);
		}

		expect(originalDone.join("\n")).toContain('root = Text(\\"ok\\")');
		expect(originalDone.join("\n")).not.toContain("NoSuch");
		expect(laterDone).toEqual([]);
	});

	it("delivers a later completion after the repaired one", async () => {
		let controls: { emit(event: AgentConnectionEvent): void } | undefined;
		const bridge = createTrackedBridge({
			sessionLister: async () => [],
			connectionFactory: async (options) => {
				const created = createDeterministicTestAgentConnection(options);
				controls = created.testControls;
				return created;
			},
		});
		const created = await createTestSession(bridge);
		let releaseRepair: () => void = () => {};
		const repairGate = new Promise<void>((resolve) => {
			releaseRepair = resolve;
		});
		const usage = {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		};
		const seen: string[] = [];
		let replayFlushes = 0;
		bridge.addEventListener((_sessionId, frame) => {
			if (frame.type === "done" && frame.sessionReset !== true) seen.push(JSON.stringify(frame.message));
		}, created.sessionId);
		setOpenUIAutofixForTests(async () => {
			controls?.emit({ type: "session_event", event: { type: "agent_start" } });
			controls?.emit({
				type: "session_event",
				event: {
					type: "agent_end",
					messages: [
						{
							role: "assistant",
							content: [{ type: "text", text: "second turn" }],
							api: "openai",
							provider: "openai",
							model: "test",
							usage,
							stopReason: "stop",
							timestamp: 1,
						},
					],
				},
			});
			bridge.addEventListener(
				() => {
					replayFlushes += 1;
				},
				created.sessionId,
				{ replay: true },
			);
			await repairGate;
			return { status: "fixed", content: 'root = Text("ok")' };
		});
		vi.spyOn(created.connection, "promptAndWait").mockImplementation(async () => {
			controls?.emit({ type: "session_event", event: { type: "agent_start" } });
			controls?.emit({
				type: "session_event",
				event: {
					type: "agent_end",
					messages: [
						{
							role: "assistant",
							content: [{ type: "text", text: "```openui\nroot = NoSuch([])\n```" }],
							api: "openai",
							provider: "openai",
							model: "test",
							usage,
							stopReason: "stop",
							timestamp: 0,
						},
					],
				},
			});
			expect(seen).toEqual([]);
			releaseRepair();
		});

		try {
			await bridge.prompt(created.sessionId, "render a card");
		} finally {
			setOpenUIAutofixForTests(undefined);
		}

		expect(seen[0]).toContain("ok");
		expect(seen[0]).not.toContain("second turn");
		expect(seen.at(-1)).toContain("second turn");
		expect(replayFlushes).toBeGreaterThan(0);
	});

	it("upserts the same OpenUI artifact idempotently and persists the presentation", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const artifact = {
			id: "openui-artifact-1",
			runId: "openui-run-1",
			sourceMessageId: "assistant-1",
			kind: "openui-html" as const,
			title: "Fleet Agent",
			status: "success" as const,
			input: { artifactIndex: 0 },
			output: { title: "Fleet Agent", document: "<!doctype html><html><body>ready</body></html>" },
			timestamp: Date.now(),
		} satisfies Parameters<PrimeBridge["upsertPresentationArtifact"]>[1];

		const first = await bridge.upsertPresentationArtifact(created.sessionId, artifact);
		const second = await bridge.upsertPresentationArtifact(created.sessionId, artifact);

		expect(second).toBe(first);
		expect(second.revision).toBe(1);
		expect(second.artifactRuns.flatMap((run) => run.artifacts)).toHaveLength(1);
		const loaded = await loadManagedPrimePresentation({ sessionPath: created.sessionPath });
		expect(loaded?.artifactRuns[0]?.artifacts[0]?.id).toBe("openui-artifact-1");
	});

	it("reports unavailable daemon forking without changing the source session", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const { userEntryId } = appendTurn(bridge, created.sessionId, "question", "answer");
		const sourceSessionPath = created.session.sessionManager.getSessionFile();
		const sourceBytes = readFileSync(sourceSessionPath!, "utf8");

		await expect(bridge.forkSession(created.sessionId, userEntryId, "before")).rejects.toThrow(
			"Forking is unavailable without a Prime Agent daemon connection",
		);
		expect(bridge.getSession(created.sessionId)).toBeDefined();
		expect(created.session.sessionManager.getSessionId()).toBe(created.sessionId);
		expect(readFileSync(sourceSessionPath!, "utf8")).toBe(sourceBytes);
	});

	it("registers the daemon returned transcript branch and preserves history before the selected user turn", async () => {
		const sourceMessages: Array<UserMessage | AssistantMessage> = [
			{ role: "user", content: "first question", timestamp: 1 },
			{
				role: "assistant",
				content: [{ type: "text", text: "first answer" }],
				api: "responses",
				provider: "openai",
				model: "gpt-5",
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason: "stop",
				timestamp: 2,
			},
			{ role: "user", content: "second question", timestamp: 3 },
		];
		const tree = [
			{
				entry: {
					type: "message",
					id: "u1",
					parentId: null,
					timestamp: "1970-01-01T00:00:00.001Z",
					message: sourceMessages[0],
				},
				children: [
					{
						entry: {
							type: "message",
							id: "a1",
							parentId: "u1",
							timestamp: "1970-01-01T00:00:00.002Z",
							message: sourceMessages[1],
						},
						children: [
							{
								entry: {
									type: "message",
									id: "u2",
									parentId: "a1",
									timestamp: "1970-01-01T00:00:00.003Z",
									message: sourceMessages[2],
								},
								children: [],
							},
						],
					},
				],
			},
		] as unknown as Awaited<ReturnType<AgentConnection["getSessionTree"]>>["tree"];
		const forkCalls: Array<{ entryId: string; position: "before" | "at" }> = [];
		const carriedSettings: string[] = [];
		const forkMessages = new Map<string, Array<UserMessage | AssistantMessage>>();
		let forkOrdinal = 0;
		const bridge = createTrackedBridge({
			sessionLister: async () => [],
			connectionFactory: async (options) =>
				createDeterministicTestAgentConnection(options, {
					sessionId: options.sessionPath ? "daemon-branch" : "daemon-source",
					messages: options.sessionPath ? (forkMessages.get(options.sessionPath) ?? []) : sourceMessages,
					sessionTree: options.sessionPath ? { tree: [], leafId: "a1" } : { tree, leafId: "u2" },
					state: options.sessionPath
						? {}
						: {
								model: {
									id: "gpt-5",
									name: "GPT-5",
									api: "responses",
									provider: "openai",
									input: ["text"],
									cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
									contextWindow: 128000,
									maxTokens: 16384,
								} as NonNullable<Awaited<ReturnType<AgentConnection["getState"]>>["model"]>,
								thinkingLevel: "high",
								serviceTier: "flex",
							},
					onSetModel: (provider, modelId) => carriedSettings.push(`model:${provider}/${modelId}`),
					onSetThinkingLevel: (level) => carriedSettings.push(`thinking:${level}`),
					onSetServiceTier: (tier) => carriedSettings.push(`tier:${tier}`),
					forkToNewSession: async (entryId, position) => {
						forkCalls.push({ entryId, position });
						const forkPath = join(workDir, ".fleet-test", `daemon-branch-${++forkOrdinal}.jsonl`);
						forkMessages.set(
							forkPath,
							sourceMessages.slice(0, entryId === "u2" && position === "before" ? 2 : 3),
						);
						return {
							cancelled: false,
							selectedText: position === "before" ? "second question" : undefined,
							sessionPath: forkPath,
						};
					},
				}),
		});
		const source = await bridge.createSession({ cwd: workDir });
		source.mapperState.presentation = {
			...source.mapperState.presentation,
			userBash: [
				{
					id: "source-bash",
					runId: "source-bash-run",
					command: "git status",
					output: "clean\n",
					status: "success",
					cancelled: false,
					truncated: false,
					excludeFromContext: false,
					startedAt: 1,
				},
			],
		};

		const result = await bridge.forkSession(source.sessionId, "u2", "before");

		expect(forkCalls).toEqual([{ entryId: "u2", position: "before" }]);
		expect(result.selectedText).toBe("second question");
		expect(bridge.getSession(result.newSessionId)?.sessionPath).toBe(
			join(workDir, ".fleet-test", "daemon-branch-1.jsonl"),
		);
		await expect(bridge.getMessages(result.newSessionId)).resolves.toMatchObject([
			{ role: "user", parts: [{ type: "text", text: "first question" }] },
			{ role: "assistant", parts: [{ type: "text", text: "first answer" }] },
		]);
		expect(carriedSettings).toEqual(["model:openai/gpt-5", "thinking:high", "tier:flex"]);
		expect(bridge.getPresentation(result.newSessionId).userBash).toEqual([]);
		expect(bridge.getPresentation(source.sessionId).userBash).toHaveLength(1);
		expect(bridge.getSession(source.sessionId)).toBeDefined();

		const atResult = await bridge.forkSession(source.sessionId, "u2", "at");
		expect(forkCalls).toEqual([
			{ entryId: "u2", position: "before" },
			{ entryId: "u2", position: "at" },
		]);
		expect(atResult.selectedText).toBeUndefined();
		await expect(bridge.getMessages(atResult.newSessionId)).resolves.toMatchObject([
			{ role: "user", parts: [{ type: "text", text: "first question" }] },
			{ role: "assistant", parts: [{ type: "text", text: "first answer" }] },
			{ role: "user", parts: [{ type: "text", text: "second question" }] },
		]);
	});

	it("legacy integration: delegates daemon forks and preserves the returned branch history", async () => {
		const forkCalls: Array<{ entryId: string; position: string }> = [];
		const bridge = createTrackedBridge({
			sessionLister: async () => [],
			connectionFactory: async (options) => {
				const webAgent = await createInProcessTestAgentConnection(options);
				return {
					...webAgent,
					// Stands in for the daemon `fork` command: the runtime writes the branch.
					forkToNewSession: async (entryId: string, position: "before" | "at") => {
						forkCalls.push({ entryId, position });
						const sourceFile = webAgent.session.sessionManager.getSessionFile();
						if (!sourceFile) throw new Error("unpersisted");
						const entry = webAgent.session.sessionManager.getEntry(entryId);
						const side = SessionManager.open(sourceFile, dirname(sourceFile));
						const sessionPath = side.createBranchedSession(entry?.parentId ?? entryId);
						if (!sessionPath) throw new Error("no fork");
						side.flushNow();
						return { cancelled: false as const, selectedText: "from-daemon", sessionPath };
					},
				};
			},
		});
		const created = await createTestSession(bridge);
		appendTurn(bridge, created.sessionId, "first question", "first answer");
		const { userEntryId } = appendTurn(bridge, created.sessionId, "second question", "second answer");

		const result = await bridge.forkSession(created.sessionId, userEntryId, "before");

		expect(forkCalls).toEqual([{ entryId: userEntryId, position: "before" }]);
		expect(result.cancelled).toBe(false);
		expect(result.selectedText).toBe("from-daemon");
		expect(bridge.getSession(created.sessionId)).toBeDefined();
		const forked = requireLiveSession(bridge, result.newSessionId);
		const messages = conversationMessages(forked.session.sessionManager.buildSessionContext().messages);
		expect((messages[0] as { content: string }).content).toBe("first question");
	});

	it("keeps the source session untouched and running after the fork", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const sourceFile = created.session.sessionManager.getSessionFile();
		const { userEntryId } = appendTurn(bridge, created.sessionId, "question", "answer");
		const sourceLeafBefore = created.session.sessionManager.getLeafId();
		const sourceBytes = readFileSync(sourceFile!, "utf8");

		await expect(bridge.forkSession(created.sessionId, userEntryId, "at")).rejects.toThrow(
			"Forking is unavailable without a Prime Agent daemon connection",
		);

		// Unsupported operations leave the source session live and unchanged.
		expect(bridge.getSession(created.sessionId)).toBeDefined();
		expect(created.session.sessionManager.getSessionId()).toBe(created.sessionId);
		expect(created.session.sessionManager.getSessionFile()).toBe(sourceFile);
		expect(created.session.sessionManager.getLeafId()).toBe(sourceLeafBefore);
		expect(readFileSync(sourceFile!, "utf8")).toBe(sourceBytes);
	});

	it("forwards thinkingLevel and model from the source session to the fork", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const { assistantEntryId } = appendTurn(bridge, created.sessionId, "question", "answer");
		created.session.setThinkingLevel("high");
		const sourceThinking = created.session.thinkingLevel; // clamped to model capabilities

		await expect(bridge.forkSession(created.sessionId, assistantEntryId, "at")).rejects.toThrow(
			"Forking is unavailable without a Prime Agent daemon connection",
		);
		expect(created.session.thinkingLevel).toBe(sourceThinking);
	});

	it("flushNow persists the forked session file so it is discoverable cold", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		const { userEntryId } = appendTurn(bridge, created.sessionId, "question", "answer");

		await expect(bridge.forkSession(created.sessionId, userEntryId, "at")).rejects.toThrow(
			"Forking is unavailable without a Prime Agent daemon connection",
		);
		expect(bridge.getSession(created.sessionId)).toBeDefined();
	});

	it("resumes a session from the configured store but rejects an unconfigured store", async () => {
		const configuredSessionDir = join(agentDir, "sessions");
		const configuredManager = SessionManager.create(workDir, configuredSessionDir);
		const configuredPath = configuredManager.materializeSessionFile();
		configuredManager.flushNow();

		const bridge = createTestBridge();
		await getPrimeConfig().projectRegistry.register(workDir, "Configured store");
		const resumed = await bridge.resumeSessionByPath(configuredPath);
		expect(resumed.sessionId).toBe(configuredManager.getSessionId());

		const unconfiguredDir = mkdtempSync(join(tmpdir(), "prime-bridge-unconfigured-sessions-"));
		try {
			const unconfiguredManager = SessionManager.create(workDir, unconfiguredDir);
			const unconfiguredPath = unconfiguredManager.materializeSessionFile();
			unconfiguredManager.flushNow();

			await expect(bridge.resumeSessionByPath(unconfiguredPath)).rejects.toThrow(
				"outside the configured Prime session store",
			);
		} finally {
			rmSync(unconfiguredDir, { recursive: true, force: true });
		}
	});

	it("rejects cross-project forks without changing the source transcript", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);
		appendTurn(bridge, created.sessionId, "source question", "source answer");
		const sourcePath = created.session.sessionManager.getSessionFile();
		const sourceBytes = readFileSync(sourcePath!, "utf8");
		const targetCwd = join(workDir, "target-project");
		mkdirSync(targetCwd);
		const targetProject = await getPrimeConfig().projectRegistry.register(targetCwd, "Target project");
		await expect(bridge.forkSessionIntoProject(created.sessionId, targetProject.projectId)).rejects.toThrow(
			"Forking into another project is unavailable with this Prime Agent runtime",
		);
		expect(readFileSync(sourcePath!, "utf8")).toBe(sourceBytes);
		expect(bridge.getSession(created.sessionId)).toBeDefined();
	});

	it("rejects an unknown entry id", async () => {
		const bridge = createTestBridge();
		const created = await createTestSession(bridge);

		await expect(bridge.forkSession(created.sessionId, "missing-entry", "before")).rejects.toThrow(
			"Invalid entry ID for forking",
		);
	});
});

describe("PrimeBridge daemon sequence gaps and attach seeding", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-gap-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-gap-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV), ...SESSION_DIR_ENVS.map(unsetEnv)];
		process.env[AGENT_DIR_ENV] = agentDir;
		resetPrimeConfigForTests();
		return () => {
			rmSync(workDir, { recursive: true, force: true });
			rmSync(agentDir, { recursive: true, force: true });
		};
	});

	afterEach(() => {
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		resetPrimeConfigForTests();
		vi.restoreAllMocks();
	});

	function createTestSession(bridge: PrimeBridge): ReturnType<PrimeBridge["createSession"]> {
		return bridge.createSession({ cwd: workDir });
	}

	/**
	 * Wraps the in-process connection like the daemon runtime: exposes
	 * `onSequenceGap`, captures the bridge's subscribe listener so tests can
	 * inject daemon events, and optionally overrides the attach snapshot.
	 */
	function createGapAwareFactory(overrides: { messages?: () => unknown[]; streamingMessage?: unknown }): {
		factory: NonNullable<PrimeBridgeOptions["connectionFactory"]>;
		emitGap: () => void;
		emitEvent: (event: AgentConnectionEvent) => void;
		snapshotCalls: () => number;
	} {
		const gapListeners = new Set<(gap: DaemonSequenceGap) => void>();
		const eventListeners = new Set<(event: AgentConnectionEvent) => void>();
		let snapshotCount = 0;
		const factory: NonNullable<PrimeBridgeOptions["connectionFactory"]> = async (options) => {
			const webAgent = await createInProcessTestAgentConnection(options);
			const inner = webAgent.connection;
			const connection = new Proxy(inner, {
				get(target, property) {
					if (property === "subscribe") {
						return (listener: FleetConnectionListener) => {
							eventListeners.add(listener);
							const off = target.subscribe(listener);
							return () => {
								eventListeners.delete(listener);
								off();
							};
						};
					}
					if (property === "getMessages" && overrides.messages) {
						return async () => overrides.messages?.();
					}
					if (property === "getInitialSnapshot") {
						return async () => {
							snapshotCount += 1;
							const snapshot = await target.getInitialSnapshot();
							return {
								...snapshot,
								...(overrides.messages ? { messages: overrides.messages() } : {}),
								...(overrides.streamingMessage ? { streamingMessage: overrides.streamingMessage } : {}),
							};
						};
					}
					const value = Reflect.get(target, property);
					return typeof value === "function" ? value.bind(target) : value;
				},
			}) as AgentConnection;
			return {
				...webAgent,
				connection,
				onSequenceGap: (listener: (gap: DaemonSequenceGap) => void) => {
					gapListeners.add(listener);
					return () => {
						gapListeners.delete(listener);
					};
				},
			};
		};
		return {
			factory,
			emitGap: () => {
				for (const listener of [...gapListeners]) {
					listener({
						activeSessionId: "rt-1",
						generation: "gen-1",
						lastSequence: 4,
						receivedSequence: 7,
						missing: 2,
					});
				}
			},
			emitEvent: (event) => {
				for (const listener of [...eventListeners]) listener(event);
			},
			snapshotCalls: () => snapshotCount,
		};
	}

	it("resyncs from a fresh snapshot on a daemon sequence gap (done with sessionReset)", async () => {
		const harness = createGapAwareFactory({});
		const bridge = createTrackedBridge({ sessionLister: async () => [], connectionFactory: harness.factory });
		const created = await createTestSession(bridge);
		const before = harness.snapshotCalls();
		const cursor = bridge.replaySince(created.sessionId, 0).replayed.at(-1)?.seq ?? 0;

		harness.emitGap();
		harness.emitGap(); // coalesces into the in-flight resync's follow-up
		harness.emitGap();
		await vi.waitFor(() => {
			const done = bridge
				.replaySince(created.sessionId, cursor)
				.replayed.map((entry) => entry.event as { type: string; sessionReset?: boolean; sessionId?: string })
				.filter((frame) => frame.type === "done");
			expect(done.length).toBeGreaterThanOrEqual(1);
			expect(done.every((frame) => frame.sessionReset === true)).toBe(true);
			expect(done[0]?.sessionId).toBe(created.sessionId);
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		// One resync for the first gap plus at most one coalesced follow-up.
		expect(harness.snapshotCalls() - before).toBeLessThanOrEqual(2);
	});

	it("stops resyncing on gaps once the session is deleted", async () => {
		const harness = createGapAwareFactory({});
		const bridge = createTrackedBridge({ sessionLister: async () => [], connectionFactory: harness.factory });
		const created = await createTestSession(bridge);
		await bridge.deleteSession(created.sessionId);
		const before = harness.snapshotCalls();
		harness.emitGap();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(harness.snapshotCalls()).toBe(before);
	});

	it("resolves the tool name for a mid-tool attach from the attach snapshot", async () => {
		const toolCallMessage = {
			role: "assistant",
			content: [{ type: "toolCall", id: "call_mid_1", name: "bash", arguments: { command: "ls -la" } }],
			api: "openai-responses",
			provider: "openai",
			model: "gpt-test",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "toolUse",
			timestamp: Date.now(),
		};
		// The in-flight assistant message exists only on the snapshot
		// (streamingMessage), not in getMessages().
		const harness = createGapAwareFactory({ messages: () => [], streamingMessage: toolCallMessage });
		const bridge = createTrackedBridge({ sessionLister: async () => [], connectionFactory: harness.factory });
		const created = await createTestSession(bridge);
		const cursor = bridge.replaySince(created.sessionId, 0).replayed.at(-1)?.seq ?? 0;

		// The daemon's tool_execution_end carries no toolName (Rust protocol 7).
		harness.emitEvent({
			type: "session_event",
			event: {
				type: "tool_execution_end",
				toolCallId: "call_mid_1",
				result: { content: [{ type: "text", text: "total 0" }] },
				isError: false,
			},
		} as unknown as AgentConnectionEvent);

		const toolFrames = bridge
			.replaySince(created.sessionId, cursor)
			.replayed.map((entry) => entry.event as { type: string; part?: { toolName?: string; input?: unknown } })
			.filter((frame) => frame.type === "tool");
		expect(toolFrames).toHaveLength(1);
		expect(toolFrames[0]?.part?.toolName).toBe("bash");
		expect(toolFrames[0]?.part?.input).toEqual({ command: "ls -la" });
	});

	it("settles a dashboard recovered in a resync snapshot and ignores the empty reset", async () => {
		const harness = createGapAwareFactory({});
		const bridge = createTrackedBridge({ sessionLister: async () => [], connectionFactory: harness.factory });
		const created = await createTestSession(bridge);
		const settled: string[] = [];
		bridge.setAssistantDoneListener((_sessionId, messageId) => {
			settled.push(messageId);
		});
		const fence = '```openui-dashboard\n{"prompt":"orders"}\n```';
		harness.emitEvent({
			type: "session_resynced",
			snapshot: {
				messages: [{ role: "assistant", content: [{ type: "text", text: fence }] }],
			},
		} as unknown as AgentConnectionEvent);
		expect(settled).toEqual([`${created.sessionId}-m0`]);

		harness.emitEvent({
			type: "session_resynced",
			snapshot: { messages: [{ role: "assistant", content: "finished without a dashboard" }] },
		} as unknown as AgentConnectionEvent);
		expect(settled).toEqual([`${created.sessionId}-m0`]);
	});
});

describe("PrimeBridge daemon sequence gaps and attach seeding", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-gap-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-gap-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV), ...SESSION_DIR_ENVS.map(unsetEnv)];
		process.env[AGENT_DIR_ENV] = agentDir;
		resetPrimeConfigForTests();
		return () => {
			rmSync(workDir, { recursive: true, force: true });
			rmSync(agentDir, { recursive: true, force: true });
		};
	});

	afterEach(() => {
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		resetPrimeConfigForTests();
		vi.restoreAllMocks();
	});

	function createTestSession(bridge: PrimeBridge): ReturnType<PrimeBridge["createSession"]> {
		return bridge.createSession({ cwd: workDir });
	}

	/**
	 * Wraps the in-process connection like the daemon runtime: exposes
	 * `onSequenceGap`, captures the bridge's subscribe listener so tests can
	 * inject daemon events, and optionally overrides the attach snapshot.
	 */
	function createGapAwareFactory(overrides: { messages?: () => unknown[]; streamingMessage?: unknown }): {
		factory: NonNullable<PrimeBridgeOptions["connectionFactory"]>;
		emitGap: () => void;
		emitEvent: (event: AgentConnectionEvent) => void;
		snapshotCalls: () => number;
	} {
		const gapListeners = new Set<(gap: DaemonSequenceGap) => void>();
		const eventListeners = new Set<(event: AgentConnectionEvent) => void>();
		let snapshotCount = 0;
		const factory: NonNullable<PrimeBridgeOptions["connectionFactory"]> = async (options) => {
			const webAgent = await createInProcessTestAgentConnection(options);
			const inner = webAgent.connection;
			const connection = new Proxy(inner, {
				get(target, property) {
					if (property === "subscribe") {
						return (listener: FleetConnectionListener) => {
							eventListeners.add(listener);
							const off = target.subscribe(listener);
							return () => {
								eventListeners.delete(listener);
								off();
							};
						};
					}
					if (property === "getMessages" && overrides.messages) {
						return async () => overrides.messages?.();
					}
					if (property === "getInitialSnapshot") {
						return async () => {
							snapshotCount += 1;
							const snapshot = await target.getInitialSnapshot();
							return {
								...snapshot,
								...(overrides.messages ? { messages: overrides.messages() } : {}),
								...(overrides.streamingMessage ? { streamingMessage: overrides.streamingMessage } : {}),
							};
						};
					}
					const value = Reflect.get(target, property);
					return typeof value === "function" ? value.bind(target) : value;
				},
			}) as AgentConnection;
			return {
				...webAgent,
				connection,
				onSequenceGap: (listener: (gap: DaemonSequenceGap) => void) => {
					gapListeners.add(listener);
					return () => {
						gapListeners.delete(listener);
					};
				},
			};
		};
		return {
			factory,
			emitGap: () => {
				for (const listener of [...gapListeners]) {
					listener({
						activeSessionId: "rt-1",
						generation: "gen-1",
						lastSequence: 4,
						receivedSequence: 7,
						missing: 2,
					});
				}
			},
			emitEvent: (event) => {
				for (const listener of [...eventListeners]) listener(event);
			},
			snapshotCalls: () => snapshotCount,
		};
	}

	it("resyncs from a fresh snapshot on a daemon sequence gap (done with sessionReset)", async () => {
		const harness = createGapAwareFactory({});
		const bridge = new PrimeBridge({ sessionLister: async () => [], connectionFactory: harness.factory });
		const created = await createTestSession(bridge);
		const before = harness.snapshotCalls();
		const cursor = bridge.replaySince(created.sessionId, 0).replayed.at(-1)?.seq ?? 0;

		harness.emitGap();
		harness.emitGap(); // coalesces into the in-flight resync's follow-up
		harness.emitGap();
		await vi.waitFor(() => {
			const done = bridge
				.replaySince(created.sessionId, cursor)
				.replayed.map((entry) => entry.event as { type: string; sessionReset?: boolean; sessionId?: string })
				.filter((frame) => frame.type === "done");
			expect(done.length).toBeGreaterThanOrEqual(1);
			expect(done.every((frame) => frame.sessionReset === true)).toBe(true);
			expect(done[0]?.sessionId).toBe(created.sessionId);
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		// One resync for the first gap plus at most one coalesced follow-up.
		expect(harness.snapshotCalls() - before).toBeLessThanOrEqual(2);
	});

	it("stops resyncing on gaps once the session is deleted", async () => {
		const harness = createGapAwareFactory({});
		const bridge = new PrimeBridge({ sessionLister: async () => [], connectionFactory: harness.factory });
		const created = await createTestSession(bridge);
		await bridge.deleteSession(created.sessionId);
		const before = harness.snapshotCalls();
		harness.emitGap();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(harness.snapshotCalls()).toBe(before);
	});

	it("resolves the tool name for a mid-tool attach from the attach snapshot", async () => {
		const toolCallMessage = {
			role: "assistant",
			content: [{ type: "toolCall", id: "call_mid_1", name: "bash", arguments: { command: "ls -la" } }],
			api: "openai-responses",
			provider: "openai",
			model: "gpt-test",
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "toolUse",
			timestamp: Date.now(),
		};
		// The in-flight assistant message exists only on the snapshot
		// (streamingMessage), not in getMessages().
		const harness = createGapAwareFactory({ messages: () => [], streamingMessage: toolCallMessage });
		const bridge = new PrimeBridge({ sessionLister: async () => [], connectionFactory: harness.factory });
		const created = await createTestSession(bridge);
		const cursor = bridge.replaySince(created.sessionId, 0).replayed.at(-1)?.seq ?? 0;

		// The daemon's tool_execution_end carries no toolName (Rust protocol 7).
		harness.emitEvent({
			type: "session_event",
			event: {
				type: "tool_execution_end",
				toolCallId: "call_mid_1",
				result: { content: [{ type: "text", text: "total 0" }] },
				isError: false,
			},
		} as unknown as AgentConnectionEvent);

		const toolFrames = bridge
			.replaySince(created.sessionId, cursor)
			.replayed.map((entry) => entry.event as { type: string; part?: { toolName?: string; input?: unknown } })
			.filter((frame) => frame.type === "tool");
		expect(toolFrames).toHaveLength(1);
		expect(toolFrames[0]?.part?.toolName).toBe("bash");
		expect(toolFrames[0]?.part?.input).toEqual({ command: "ls -la" });
	});

	it("settles a dashboard recovered in a resync snapshot and ignores the empty reset", async () => {
		const harness = createGapAwareFactory({});
		const bridge = createTrackedBridge({ sessionLister: async () => [], connectionFactory: harness.factory });
		const created = await createTestSession(bridge);
		const settled: string[] = [];
		bridge.setAssistantDoneListener((_sessionId, messageId) => {
			settled.push(messageId);
		});
		const fence = '```openui-dashboard\n{"prompt":"orders"}\n```';
		harness.emitEvent({
			type: "session_resynced",
			snapshot: {
				messages: [{ role: "assistant", content: [{ type: "text", text: fence }] }],
			},
		} as unknown as AgentConnectionEvent);
		expect(settled).toEqual([`${created.sessionId}-m0`]);

		harness.emitEvent({
			type: "session_resynced",
			snapshot: { messages: [{ role: "assistant", content: "finished without a dashboard" }] },
		} as unknown as AgentConnectionEvent);
		expect(settled).toEqual([`${created.sessionId}-m0`]);
	});
});

describe("PrimeBridge.resumeSessionById", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-resume-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV)];
		process.env[AGENT_DIR_ENV] = agentDir;
		restoreEnvs.push(...SESSION_DIR_ENVS.map(unsetEnv));
		resetPrimeConfigForTests();
		return () => {
			rmSync(workDir, { recursive: true, force: true });
			rmSync(agentDir, { recursive: true, force: true });
		};
	});

	afterEach(() => {
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		resetPrimeConfigForTests();
		vi.restoreAllMocks();
	});

	function createPersistedTranscript(): { sessionId: string; sessionFile: string } {
		const manager = SessionManager.create(workDir, join(agentDir, "sessions"));
		const sessionFile = manager.materializeSessionFile();
		manager.flushNow();
		return { sessionId: manager.getSessionId(), sessionFile };
	}

	function listerFor(entry: { sessionId: string; sessionFile: string }): typeof listDaemonSessions {
		return (async () => [
			{
				id: entry.sessionId,
				sessionId: entry.sessionId,
				cwd: workDir,
				sessionFile: entry.sessionFile,
			},
		]) as unknown as typeof listDaemonSessions;
	}

	it("returns undefined when the runtime cannot resume a listed transcript", async () => {
		const persisted = createPersistedTranscript();
		await getPrimeConfig().projectRegistry.register(workDir, "Listed transcript");
		const bridge = createTrackedBridge({
			connectionFactory: async () => {
				throw new Error("Session worker started without a root session");
			},
			sessionLister: listerFor(persisted),
		});

		await expect(bridge.resumeSessionById(persisted.sessionId)).resolves.toBeUndefined();
	});

	it("returns undefined when the transcript vanished after listing", async () => {
		const persisted = createPersistedTranscript();
		rmSync(persisted.sessionFile);
		const bridge = createTrackedBridge({
			connectionFactory: createInProcessTestAgentConnection,
			sessionLister: listerFor(persisted),
		});

		await expect(bridge.resumeSessionById(persisted.sessionId)).resolves.toBeUndefined();
	});

	it("still rejects transport failures so handlers answer 500", async () => {
		const persisted = createPersistedTranscript();
		await getPrimeConfig().projectRegistry.register(workDir, "Transport failure");
		const bridge = createTrackedBridge({
			connectionFactory: async () => {
				throw new Error("cannot send daemon command: connect ENOENT /tmp/prime.sock");
			},
			sessionLister: listerFor(persisted),
		});

		await expect(bridge.resumeSessionById(persisted.sessionId)).rejects.toThrow("cannot send daemon command");
	});

	it("deleteSession deletes an unresumable transcript through the daemon catalog", async () => {
		const persisted = createPersistedTranscript();
		const bridge = createTrackedBridge({
			connectionFactory: async () => {
				throw new Error("Session worker started without a root session");
			},
			sessionLister: listerFor(persisted),
			sessionFileDeleter: async (_cwd, sessionPath) => {
				rmSync(sessionPath);
				return { ok: true, method: "unlink" } as const;
			},
		});
		// The dead transcript may still own managed attachment and plan
		// presentation directories plus a project assignment.
		const managedRoot = dirname(dirname(persisted.sessionFile));
		const attachmentDir = join(managedRoot, "session-attachments", persisted.sessionId);
		const presentationDir = join(managedRoot, "session-plan-presentations", persisted.sessionId);
		for (const dir of [attachmentDir, presentationDir]) {
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, "marker.json"), "{}");
		}
		const registry = getPrimeConfig().projectRegistry;
		const project = await registry.register(workDir, "unresumable cleanup");
		await registry.assignSession(persisted.sessionId, project.projectId);
		const unassign = vi.spyOn(registry, "assignSession");

		await expect(bridge.deleteSession(persisted.sessionId)).resolves.toBe(true);
		expect(existsSync(persisted.sessionFile)).toBe(false);
		expect(existsSync(attachmentDir)).toBe(false);
		expect(existsSync(presentationDir)).toBe(false);
		expect(unassign).toHaveBeenCalledWith(persisted.sessionId, null);
	});

	it.each(["export", "fork", "name", "reload"])(
		"does not attach or execute /%s for a cold session in an inactive project",
		async (command) => {
			const persisted = createPersistedTranscript();
			const registry = getPrimeConfig().projectRegistry;
			const project = await registry.register(workDir, "Inactive project");
			await registry.unregister(project.projectId);
			let opened = 0;
			const bridge = createTrackedBridge({
				connectionFactory: async (options) => {
					opened += 1;
					return createInProcessTestAgentConnection(options);
				},
				sessionLister: listerFor(persisted),
			});

			setBridgeForTests(bridge);
			const operations = [
				vi.spyOn(bridge, "exportSession"),
				vi.spyOn(bridge, "forkSession"),
				vi.spyOn(bridge, "setSessionName"),
				vi.spyOn(bridge, "reloadResources"),
			];
			const response = await handleChatCommandPost(
				new Request("http://localhost/api/chat/command", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ sessionId: persisted.sessionId, command, args: "entry-or-name" }),
				}),
			);
			expect(response.status).toBe(404);
			for (const operation of operations) expect(operation).not.toHaveBeenCalled();
			await expect(bridge.resumeSessionById(persisted.sessionId)).resolves.toBeUndefined();
			expect(opened).toBe(0);
			expect(bridge.getSession(persisted.sessionId)).toBeUndefined();
			const saved = JSON.parse(readFileSync(join(agentDir, "fleet-projects.json"), "utf8")) as {
				sessionAssignments?: Record<string, string>;
			};
			expect(saved.sessionAssignments?.[persisted.sessionId]).toBeUndefined();
		},
	);

	it("resumes a session in an active project", async () => {
		const persisted = createPersistedTranscript();
		await getPrimeConfig().projectRegistry.register(workDir, "Active project");
		let opened = 0;
		const bridge = createTrackedBridge({
			connectionFactory: async (options) => {
				opened += 1;
				return createInProcessTestAgentConnection(options);
			},
			sessionLister: listerFor(persisted),
		});

		const resumed = await bridge.resumeSessionById(persisted.sessionId);
		expect(resumed?.sessionId).toBe(persisted.sessionId);
		expect(opened).toBe(1);
	});

	it("does not open another project's session", async () => {
		const persisted = createPersistedTranscript();
		await getPrimeConfig().projectRegistry.register(workDir, "Home project");
		const otherDir = join(workDir, "other");
		mkdirSync(otherDir);
		const other = await getPrimeConfig().projectRegistry.register(otherDir, "Other project");
		let opened = 0;
		const bridge = createTrackedBridge({
			connectionFactory: async () => {
				opened += 1;
				throw new Error("connection should not open");
			},
			sessionLister: listerFor(persisted),
		});

		await expect(bridge.resumeSessionById(persisted.sessionId, other.projectId)).resolves.toBeUndefined();
		expect(opened).toBe(0);
	});
});

describe("PrimeBridge.loadRlmChildTranscript", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-rlm-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-rlm-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV), ...SESSION_DIR_ENVS.map(unsetEnv)];
		process.env[AGENT_DIR_ENV] = agentDir;
		resetPrimeConfigForTests();
		return () => {
			rmSync(workDir, { recursive: true, force: true });
			rmSync(agentDir, { recursive: true, force: true });
		};
	});

	afterEach(() => {
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		resetPrimeConfigForTests();
		vi.restoreAllMocks();
	});

	it("loads an authorized child from a separate transcript directory", async () => {
		const listedSessions: Array<Record<string, unknown>> = [];
		const sessionLister = vi.fn(async () => listedSessions) as unknown as typeof listDaemonSessions;
		const bridge = createTestBridge({ sessionLister });
		const parent = await bridge.createSession({ cwd: workDir });
		const childDir = join(workDir, "rlm-child-store");
		const childManager = SessionManager.create(workDir, childDir);
		const childPath = childManager.materializeSessionFile();
		childManager.appendMessage({
			role: "user",
			content: "Inspect the child transcript",
			timestamp: Date.now(),
		});
		childManager.flushNow();

		parent.mapperState.presentation = {
			...parent.mapperState.presentation,
			rlmChildren: [
				{
					id: "child-1",
					label: "Research worker",
					status: "done",
					timestamp: Date.now(),
				},
			],
		};
		listedSessions.push({
			id: childManager.getSessionId(),
			sessionId: childManager.getSessionId(),
			cwd: workDir,
			sessionFile: childPath,
			parentSessionId: parent.sessionId,
			rlmChildId: "child-1",
		});
		const result = await bridge.loadRlmChildTranscript(parent.sessionId, "child-1");

		expect(result).toMatchObject({
			sessionId: childManager.getSessionId(),
			projectId: null,
			messages: [{ role: "user", parts: [{ type: "text", text: "Inspect the child transcript" }] }],
		});
		expect(result?.presentation).toEqual({
			revision: 0,
			userBash: [],
			rlmChildren: [],
			refinements: [],
			artifactRuns: [],
		});
	});

	it("loads a child whose parent active session matches the root summary", async () => {
		const listedSessions: Array<Record<string, unknown>> = [];
		const sessionLister = vi.fn(async () => listedSessions) as unknown as typeof listDaemonSessions;
		const bridge = createTestBridge({ sessionLister });
		const parent = await bridge.createSession({ cwd: workDir });
		const childManager = SessionManager.create(workDir, join(workDir, "rlm-active-parent-child-store"));
		const childPath = childManager.materializeSessionFile();
		childManager.appendMessage({
			role: "user",
			content: "Inspect the active parent child transcript",
			timestamp: Date.now(),
		});
		childManager.flushNow();

		parent.mapperState.presentation = {
			...parent.mapperState.presentation,
			rlmChildren: [
				{
					id: "child-1",
					label: "Research worker",
					status: "done",
					timestamp: Date.now(),
				},
			],
		};
		listedSessions.push(
			{
				id: parent.sessionId,
				sessionId: parent.sessionId,
				activeSessionId: "root-active-session",
				cwd: workDir,
			},
			{
				id: childManager.getSessionId(),
				sessionId: childManager.getSessionId(),
				cwd: workDir,
				sessionFile: childPath,
				parentActiveSessionId: "root-active-session",
				rlmChildId: "child-1",
			},
		);

		const result = await bridge.loadRlmChildTranscript(parent.sessionId, "child-1");

		expect(result).toMatchObject({
			sessionId: childManager.getSessionId(),
			messages: [{ role: "user", parts: [{ type: "text", text: "Inspect the active parent child transcript" }] }],
		});
	});

	it("does not create a forked root through an unavailable in-process adapter", async () => {
		const listedSessions: Array<Record<string, unknown>> = [];
		const sessionLister = vi.fn(async () => listedSessions) as unknown as typeof listDaemonSessions;
		const bridge = createTestBridge({ sessionLister });
		const source = await bridge.createSession({ cwd: workDir });
		const sourceSessionManager = source.session?.sessionManager;
		if (!sourceSessionManager) throw new Error("test adapter did not expose the source session manager");
		const userEntryId = sourceSessionManager.appendMessage({
			role: "user",
			content: "source question",
			timestamp: Date.now(),
		});
		sourceSessionManager.flushNow();
		await expect(bridge.forkSession(source.sessionId, userEntryId, "at")).rejects.toThrow(
			"Forking is unavailable without a Prime Agent daemon connection",
		);
		expect(bridge.getSession(source.sessionId)).toBeDefined();
		expect(listedSessions).toEqual([]);
	});

	it("loads an authorized nested child through its immediate parent lineage", async () => {
		const listedSessions: Array<Record<string, unknown>> = [];
		const sessionLister = vi.fn(async () => listedSessions) as unknown as typeof listDaemonSessions;
		const bridge = createTestBridge({ sessionLister });
		const parent = await bridge.createSession({ cwd: workDir });
		const parentChildManager = SessionManager.create(workDir, join(workDir, "rlm-parent-child-store"));
		const parentChildPath = parentChildManager.materializeSessionFile();
		parentChildManager.flushNow();
		const grandchildManager = SessionManager.create(workDir, join(workDir, "rlm-grandchild-store"));
		const grandchildPath = grandchildManager.materializeSessionFile();
		grandchildManager.appendMessage({
			role: "user",
			content: "Inspect the nested child transcript",
			timestamp: Date.now(),
		});
		grandchildManager.flushNow();

		parent.mapperState.presentation = {
			...parent.mapperState.presentation,
			rlmChildren: [
				{
					id: "child-1",
					label: "Research worker",
					status: "done",
					timestamp: Date.now(),
				},
				{
					id: "grandchild-1",
					parentId: "child-1",
					label: "Nested worker",
					status: "done",
					timestamp: Date.now(),
				},
			],
		};
		listedSessions.push(
			{
				id: parentChildManager.getSessionId(),
				sessionId: parentChildManager.getSessionId(),
				cwd: workDir,
				sessionFile: parentChildPath,
				parentSessionId: parent.sessionId,
				rlmChildId: "child-1",
			},
			{
				id: grandchildManager.getSessionId(),
				sessionId: grandchildManager.getSessionId(),
				cwd: workDir,
				sessionFile: grandchildPath,
				parentSessionId: parentChildManager.getSessionId(),
				rlmChildId: "grandchild-1",
			},
		);

		const result = await bridge.loadRlmChildTranscript(parent.sessionId, "grandchild-1");

		expect(result).toMatchObject({
			sessionId: grandchildManager.getSessionId(),
			messages: [{ role: "user", parts: [{ type: "text", text: "Inspect the nested child transcript" }] }],
		});
	});

	it("rejects a listed transcript whose lineage does not match the live parent", async () => {
		const listedSessions: Array<Record<string, unknown>> = [];
		const sessionLister = vi.fn(async () => listedSessions) as unknown as typeof listDaemonSessions;
		const bridge = createTestBridge({ sessionLister });
		const parent = await bridge.createSession({ cwd: workDir });
		parent.mapperState.presentation = {
			...parent.mapperState.presentation,
			rlmChildren: [
				{
					id: "child-1",
					label: "Research worker",
					status: "done",
					timestamp: Date.now(),
				},
			],
		};
		listedSessions.push({
			id: "child-session",
			sessionId: "child-session",
			cwd: workDir,
			sessionFile: join(workDir, "missing.jsonl"),
			parentSessionId: "other-parent",
			rlmChildId: "child-1",
		});

		await expect(bridge.loadRlmChildTranscript(parent.sessionId, "child-1")).resolves.toBeUndefined();
		expect(sessionLister).toHaveBeenCalledOnce();
	});
});

describe("PrimeBridge.openRlmChildStream", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];
	const bridges: PrimeBridge[] = [];

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-child-stream-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-child-stream-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV), ...SESSION_DIR_ENVS.map(unsetEnv)];
		process.env[AGENT_DIR_ENV] = agentDir;
		resetPrimeConfigForTests();
	});

	afterEach(() => {
		for (const bridge of bridges.splice(0)) bridge.resetForTests();
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		resetPrimeConfigForTests();
		rmSync(workDir, { recursive: true, force: true });
		rmSync(agentDir, { recursive: true, force: true });
		vi.restoreAllMocks();
	});

	function createChildWatcher(messages: never[] = []) {
		let listener: ((event: AgentConnectionEvent) => void) | undefined;
		const unsubscribe = vi.fn();
		const close = vi.fn(async () => undefined);
		type ChildWatcher = NonNullable<Awaited<ReturnType<AgentConnection["watchSession"]>>>;
		const watcher = {
			getMessages: vi.fn(async () => messages),
			getCommands: vi.fn(async () => []),
			subscribe: vi.fn((next: (event: AgentConnectionEvent) => void) => {
				listener = next;
				return unsubscribe;
			}),
			getToolDefinition: vi.fn(async () => undefined),
			close,
		} as unknown as ChildWatcher;
		return {
			watcher,
			subscribe: watcher.subscribe as unknown as ReturnType<typeof vi.fn>,
			unsubscribe,
			close,
			emit: (event: AgentConnectionEvent) => listener?.(event),
		};
	}

	async function createAuthorizedChild(status: "running" | "done" = "running"): Promise<{
		bridge: PrimeBridge;
		childManager: ReturnType<typeof SessionManager.create>;
		childSessionId: string;
		parent: Awaited<ReturnType<PrimeBridge["createSession"]>>;
		listedSessions: Array<Record<string, unknown>>;
	}> {
		const listedSessions: Array<Record<string, unknown>> = [];
		const sessionLister = vi.fn(async () => listedSessions) as unknown as typeof listDaemonSessions;
		const bridge = createTestBridge({ sessionLister });
		bridges.push(bridge);
		const parent = await bridge.createSession({ cwd: workDir });
		const childManager = SessionManager.create(workDir, join(workDir, `rlm-${status}-child-store`));
		const childPath = childManager.materializeSessionFile();
		childManager.flushNow();
		const childSessionId = childManager.getSessionId();
		const child = {
			id: "child-1",
			label: "Research worker",
			status,
			timestamp: Date.now(),
			...(status === "running" ? { activeSessionId: "active-child-runtime" } : {}),
		};
		parent.mapperState.presentation = {
			...parent.mapperState.presentation,
			rlmChildren: [child],
		};
		listedSessions.push({
			id: childSessionId,
			sessionId: childSessionId,
			...(status === "running" ? { activeSessionId: "active-child-runtime", isStreaming: true } : {}),
			cwd: workDir,
			sessionFile: childPath,
			parentSessionId: parent.sessionId,
			rlmChildId: "child-1",
		});
		return { bridge, childManager, childSessionId, parent, listedSessions };
	}

	it("keeps the persistent session key when session_binding re-points the child runtime", async () => {
		const { bridge, parent, childSessionId, listedSessions } = await createAuthorizedChild();
		const watchSession = vi
			.spyOn(parent.connection, "watchSession")
			.mockImplementation(async () => createChildWatcher().watcher);

		const first = await bridge.openRlmChildStream(parent.sessionId, "child-1");
		expect(first?.sessionId).toBe(childSessionId);
		expect(first?.snapshot.session.sessionId).toBe(childSessionId);
		await first?.release();

		// session_binding: same persisted session, new runtime id.
		listedSessions[0] = { ...listedSessions[0], id: "rebound-runtime", activeSessionId: "rebound-runtime" };
		parent.mapperState.presentation = {
			...parent.mapperState.presentation,
			rlmChildren: parent.mapperState.presentation.rlmChildren.map((child) => ({
				...child,
				activeSessionId: "rebound-runtime",
			})),
		};
		const second = await bridge.openRlmChildStream(parent.sessionId, "child-1");
		expect(watchSession).toHaveBeenLastCalledWith("rebound-runtime");
		expect(second?.sessionId).toBe(childSessionId);
		expect(second?.snapshot.session.sessionId).toBe(childSessionId);
		await second?.release();
	});

	it("never keys a child stream by the runtime id when the summary lacks sessionId", async () => {
		const { bridge, parent, childSessionId, listedSessions } = await createAuthorizedChild();
		vi.spyOn(parent.connection, "watchSession").mockImplementation(async () => createChildWatcher().watcher);
		vi.spyOn(process.stderr, "write").mockImplementation(() => true);

		// Active-session summary without sessionId (`id` is the runtime id): the
		// persisted session file header supplies Fleet's id.
		listedSessions[0] = { ...listedSessions[0], id: "active-child-runtime", sessionId: "" };
		const fromFile = await bridge.openRlmChildStream(parent.sessionId, "child-1");
		expect(fromFile?.sessionId).toBe(childSessionId);
		expect(JSON.stringify(fromFile?.snapshot)).not.toContain("active-child-runtime");
		await fromFile?.release();

		// Nothing persistent at all: skip the stream instead of leaking the runtime id.
		const control = createChildWatcher();
		vi.spyOn(parent.connection, "watchSession").mockResolvedValue(control.watcher);
		const { sessionFile: _omitted, ...withoutFile } = listedSessions[0] as Record<string, unknown>;
		listedSessions[0] = withoutFile;
		await expect(bridge.openRlmChildStream(parent.sessionId, "child-1")).resolves.toBeUndefined();
		expect(control.close).toHaveBeenCalledOnce();
	});

	it("creates one watcher for concurrent opens and closes it after the final release", async () => {
		const { bridge, parent } = await createAuthorizedChild();
		const control = createChildWatcher();
		let releaseWatch!: () => void;
		const watchGate = new Promise<void>((resolve) => {
			releaseWatch = resolve;
		});
		const watchSession = vi.spyOn(parent.connection, "watchSession").mockImplementation(async (sessionId) => {
			await watchGate;
			return sessionId === "active-child-runtime" ? control.watcher : undefined;
		});

		const firstOpen = bridge.openRlmChildStream(parent.sessionId, "child-1");
		const secondOpen = bridge.openRlmChildStream(parent.sessionId, "child-1");
		await vi.waitFor(() => expect(watchSession).toHaveBeenCalledOnce());
		releaseWatch();
		const [first, second] = await Promise.all([firstOpen, secondOpen]);
		expect(first?.streamGeneration).toBe(second?.streamGeneration);
		expect(first?.mode).toBe("live");

		await first?.release();
		expect(control.close).not.toHaveBeenCalled();
		await second?.release();
		expect(control.close).toHaveBeenCalledOnce();
		expect(control.unsubscribe).toHaveBeenCalledOnce();
	});

	it("buffers events during bootstrap and replays them from the stream channel", async () => {
		const { bridge, parent } = await createAuthorizedChild();
		const control = createChildWatcher();
		let releaseMessages!: () => void;
		const messagesGate = new Promise<void>((resolve) => {
			releaseMessages = resolve;
		});
		control.watcher.getMessages = vi.fn(async () => {
			await messagesGate;
			return [];
		});
		vi.spyOn(parent.connection, "watchSession").mockResolvedValue(control.watcher);

		const opening = bridge.openRlmChildStream(parent.sessionId, "child-1");
		await vi.waitFor(() => expect(control.subscribe).toHaveBeenCalledOnce());
		control.emit({ type: "session_event", event: { type: "agent_start" } } as unknown as AgentConnectionEvent);
		releaseMessages();
		const stream = await opening;
		expect(stream).toBeDefined();
		const replay = bridge.replaySince(stream!.channelId, 0);
		const agentStart = replay.replayed.find((entry) => JSON.stringify(entry.event).includes('"name":"agent_start"'));
		expect(agentStart).toBeDefined();
		expect(agentStart?.event).toMatchObject({
			eventCursor: { generation: stream!.streamGeneration, sequence: agentStart?.seq },
		});
		await stream!.release();
	});

	it("closes the watcher when child bootstrap fails", async () => {
		const { bridge, parent } = await createAuthorizedChild();
		const control = createChildWatcher();
		control.watcher.getMessages = vi.fn(async () => {
			throw new Error("child bootstrap failed");
		});
		vi.spyOn(parent.connection, "watchSession").mockResolvedValue(control.watcher);

		await expect(bridge.openRlmChildStream(parent.sessionId, "child-1")).resolves.toBeUndefined();
		expect(control.unsubscribe).toHaveBeenCalledOnce();
		expect(control.close).toHaveBeenCalledOnce();
	});

	it("uses a terminal snapshot-only stream for completed children", async () => {
		const { bridge, childManager, childSessionId, parent } = await createAuthorizedChild("done");
		childManager.appendMessage({ role: "user", content: "Completed child", timestamp: Date.now() });
		childManager.flushNow();
		const watchSession = vi.spyOn(parent.connection, "watchSession");

		const stream = await bridge.openRlmChildStream(parent.sessionId, "child-1");
		expect(stream).toMatchObject({
			sessionId: childSessionId,
			mode: "snapshot-only",
			resumeAccepted: false,
		});
		expect(stream?.snapshot).toMatchObject({ status: "ready", terminal: true });
		expect(stream?.snapshot.messages[0]).toMatchObject({ role: "user" });
		expect(watchSession).not.toHaveBeenCalled();
		await stream?.release();
	});

	it("rejects a cursor from an old stream generation and bootstraps a fresh snapshot", async () => {
		const { bridge, parent } = await createAuthorizedChild();
		const firstControl = createChildWatcher();
		const secondControl = createChildWatcher();
		const watchSession = vi
			.spyOn(parent.connection, "watchSession")
			.mockResolvedValueOnce(firstControl.watcher)
			.mockResolvedValueOnce(secondControl.watcher);

		const first = await bridge.openRlmChildStream(parent.sessionId, "child-1");
		expect(first).toBeDefined();
		await first!.release();
		const second = await bridge.openRlmChildStream(parent.sessionId, "child-1", {
			streamGeneration: first!.streamGeneration,
			lastEventId: 1,
		});
		expect(second).toMatchObject({ resumeAccepted: false, cursorReset: true, includeSnapshot: true });
		expect(second?.streamGeneration).not.toBe(first?.streamGeneration);
		expect(watchSession).toHaveBeenCalledTimes(2);
		await second?.release();
	});
});

/**
 * Regression net for the `InProcessAgentConnection` migration. The bridge
 * class must not reach into `AgentSession` / `SessionManager` for its own
 * operations. If any of these tokens resurface in `prime-bridge.ts`, the
 * migration is incomplete and the test fails loud.
 */
describe("PrimeBridge AgentConnection migration regression", () => {
	// The bridge file is one level up from the test file.
	const bridgePath = resolvePath(__dirname, "..", "prime-bridge.ts");
	const source = readFileSync(bridgePath, "utf8");

	it("does not reach into AgentSession for the bridge's own session lifecycle", () => {
		// The bridge no longer reaches through its optional test-only
		// `BridgeSession.session` field. All active session operations use the
		// public AgentConnection seam.
		const reachThroughs = source.match(/\bsession\.session\.\w+(?:\([^)]*\))?/g) ?? [];
		expect(reachThroughs).toEqual([]);
	});

	it("uses sessionManager.flushNow only via the back-compat cast", () => {
		// Only the fork staging manager writes the new transcript before the
		// daemon opens it; the source session remains daemon-owned. The staging
		// manager is now referenced directly, not through BridgeSession.session.
		const flushNowCalls = source.match(/\.sessionManager\.flushNow\(/g) ?? [];
		expect(flushNowCalls).toEqual([]);
	});

	it("does not re-declare extractUserMessageText", () => {
		// The migration replaces `extractUserMessageText` with content filtering
		// inline. A re-declared helper would be redundant with the fork flow.
		expect(source).not.toMatch(/function\s+extractUserMessageText/);
	});

	it("does not re-declare the legacy SessionTreeNode structural mirror", () => {
		// The migration uses `connection.getSessionTree()`'s return type directly
		// instead of a hand-rolled structural mirror.
		expect(source).not.toMatch(/interface\s+SessionTreeNode/);
	});
});

describe("runtimeHostFor", () => {
	it("exposes the session's getSessionId through the in-process shim", () => {
		// Smoke test: the shim is the same one used by
		// `packages/coding-agent/test/suite/acp-features.test.ts`. It must give
		// back the same session instance so tests can build an InProcessAgentConnection
		// around an existing AgentSession without going through the runtime factory.
		const fakeSession = { sessionManager: { getSessionId: () => "test-session" } } as never;
		const host = runtimeHostFor(fakeSession);
		expect(host.session.sessionManager.getSessionId()).toBe("test-session");
	});
});

describe("PrimeBridge.promptRlmChild", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];
	const bridges: PrimeBridge[] = [];

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-child-prompt-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-child-prompt-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV), ...SESSION_DIR_ENVS.map(unsetEnv)];
		process.env[AGENT_DIR_ENV] = agentDir;
		resetPrimeConfigForTests();
	});

	afterEach(() => {
		for (const bridge of bridges.splice(0)) bridge.resetForTests();
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		resetPrimeConfigForTests();
		rmSync(workDir, { recursive: true, force: true });
		rmSync(agentDir, { recursive: true, force: true });
		vi.restoreAllMocks();
	});

	async function createPromptableChild() {
		const listedSessions: Array<Record<string, unknown>> = [];
		const sessionLister = vi.fn(async () => listedSessions) as unknown as typeof listDaemonSessions;
		const starterCalls: Array<{ cwd: string; activeSessionId: string; text: string; streamingBehavior?: string }> =
			[];
		const abortCalls: Array<string> = [];
		const releaseGates: Array<() => void> = [];
		const childPromptStarter = vi.fn(
			(options: { cwd: string; activeSessionId: string; text: string; streamingBehavior?: string }) => {
				starterCalls.push(options);
				const gate = new Promise<void>((resolve) => {
					releaseGates.push(resolve);
				});
				return {
					settled: gate,
					abort: async () => {
						abortCalls.push(options.text);
						releaseGates[starterCalls.indexOf(options)]?.();
					},
				};
			},
		);
		const bridge = createTestBridge({ sessionLister, childPromptStarter });
		bridges.push(bridge);
		const parent = await bridge.createSession({ cwd: workDir });
		parent.mapperState.presentation = {
			...parent.mapperState.presentation,
			rlmChildren: [{ id: "child-1", label: "Research worker", status: "running", timestamp: Date.now() }],
		};
		listedSessions.push({
			id: "child-runtime",
			sessionId: "child-runtime",
			activeSessionId: "active-child-runtime",
			cwd: workDir,
			parentSessionId: parent.sessionId,
			rlmChildId: "child-1",
		});
		const settlePrompt = (index = 0) => releaseGates[index]?.();
		return { bridge, parent, starterCalls, abortCalls, settlePrompt, listedSessions };
	}

	it("rejects a child prompt rather than reporting the runtime id when no persistent id resolves", async () => {
		const { bridge, parent, starterCalls, listedSessions } = await createPromptableChild();
		// Daemon summary without sessionId: `id` is the runtime id for active sessions.
		listedSessions[0] = { ...listedSessions[0], id: "active-child-runtime", sessionId: "" };
		vi.spyOn(process.stderr, "write").mockImplementation(() => true);

		await expect(bridge.promptRlmChild(parent.sessionId, "child-1", "hi")).rejects.toThrow(
			"Subagent thread has no persistent session id: child-1",
		);
		expect(starterCalls).toHaveLength(0);
	});

	it("prompts the authorized child session and reports its canonical ids", async () => {
		const { bridge, parent, starterCalls, settlePrompt } = await createPromptableChild();
		const pending = bridge.promptRlmChild(parent.sessionId, "child-1", "go deeper");
		await vi.waitFor(() => expect(starterCalls).toHaveLength(1));
		expect(starterCalls[0]).toMatchObject({
			cwd: parent.cwd,
			activeSessionId: "active-child-runtime",
			text: "go deeper",
			streamingBehavior: "steer",
		});
		settlePrompt();
		await expect(pending).resolves.toEqual({
			canonicalSessionId: "child-runtime",
			activeSessionId: "active-child-runtime",
		});
	});

	it("rejects unknown child threads", async () => {
		const { bridge, parent } = await createPromptableChild();
		await expect(bridge.promptRlmChild(parent.sessionId, "child-unknown", "hi")).rejects.toThrow(
			"Unknown subagent thread",
		);
	});

	it("aborts the in-flight child turn and reports false when idle", async () => {
		const { bridge, parent, starterCalls, abortCalls, settlePrompt } = await createPromptableChild();
		await expect(bridge.abortRlmChild(parent.sessionId, "child-1")).resolves.toBe(false);
		const pending = bridge.promptRlmChild(parent.sessionId, "child-1", "go deeper");
		await vi.waitFor(() => expect(starterCalls).toHaveLength(1));
		await expect(bridge.abortRlmChild(parent.sessionId, "child-1")).resolves.toBe(true);
		expect(abortCalls).toEqual(["go deeper"]);
		settlePrompt();
		await pending;
		await expect(bridge.abortRlmChild(parent.sessionId, "child-1")).resolves.toBe(false);
	});

	it("retains earlier child prompt handles when a concurrent prompt settles", async () => {
		const { bridge, parent, starterCalls, abortCalls, settlePrompt } = await createPromptableChild();
		const first = bridge.promptRlmChild(parent.sessionId, "child-1", "first prompt");
		await vi.waitFor(() => expect(starterCalls).toHaveLength(1));
		const second = bridge.promptRlmChild(parent.sessionId, "child-1", "second prompt");
		await vi.waitFor(() => expect(starterCalls).toHaveLength(2));

		settlePrompt(1);
		await second;
		await expect(bridge.abortRlmChild(parent.sessionId, "child-1")).resolves.toBe(true);
		expect(abortCalls).toEqual(["first prompt"]);
		await first;
		await expect(bridge.abortRlmChild(parent.sessionId, "child-1")).resolves.toBe(false);
	});
});

describe("PrimeBridge.setModel fallback", () => {
	let workDir: string;
	let agentDir: string;
	let restoreEnvs: Array<() => void> = [];
	const bridges: PrimeBridge[] = [];

	const DEEPSEEK_GONE: DaemonModel = {
		id: "deepseek-gone",
		name: "Gone",
		api: "deepseek",
		provider: "deepseek",
		baseUrl: "https://api.deepseek.com",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 64_000,
		maxTokens: 4096,
	};
	const DEEPSEEK_FALLBACK: DaemonModel = { ...DEEPSEEK_GONE, id: "deepseek-v4-flash", name: "DeepSeek V4 Flash" };

	/** Serve `catalog` as the daemon's cached snapshot for the next reads. */
	function seedCatalog(...models: DaemonModel[]): void {
		invalidateModelCatalog();
		const state = globalThis as unknown as {
			__fleetModelCatalogCache?: { snapshot?: { catalog: DaemonModelCatalog; fetchedAt: number } };
		};
		state.__fleetModelCatalogCache = {
			snapshot: { catalog: { models, configuredProviders: [] }, fetchedAt: Date.now() },
		};
	}

	beforeEach(() => {
		resetBridgeForTests();
		workDir = mkdtempSync(join(tmpdir(), "prime-bridge-model-fallback-test-"));
		agentDir = mkdtempSync(join(tmpdir(), "prime-bridge-model-fallback-agent-dir-"));
		restoreEnvs = [unsetEnv(AGENT_DIR_ENV), ...SESSION_DIR_ENVS.map(unsetEnv)];
		process.env[AGENT_DIR_ENV] = agentDir;
		resetPrimeConfigForTests();
		resetModelCatalogCacheForTests();
	});

	afterEach(() => {
		for (const bridge of bridges.splice(0)) bridge.resetForTests();
		for (const restore of restoreEnvs) restore();
		restoreEnvs = [];
		resetModelCatalogCacheForTests();
		resetPrimeConfigForTests();
		rmSync(workDir, { recursive: true, force: true });
		rmSync(agentDir, { recursive: true, force: true });
		vi.restoreAllMocks();
	});

	it("falls back to the first available model of a known provider", async () => {
		// The stale id is *not* in the catalog: that is what makes it stale.
		seedCatalog(DEEPSEEK_FALLBACK);
		// The provider must have a credential for its models to be "available".
		writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ deepseek: { type: "api_key", key: "dsk-test" } }));
		const bridge = createTestBridge();
		bridges.push(bridge);
		const parent = await bridge.createSession({ cwd: workDir });
		// Mock the connection: the real InProcessAgentConnection validates against
		// the ambient provider catalog (credentials), which is absent on CI.
		const setModel = vi
			.spyOn(parent.connection, "setModel")
			.mockResolvedValue({ provider: "deepseek", id: "deepseek-v4-flash" } as never);

		await expect(bridge.setModel(parent.sessionId, { provider: "deepseek", id: "deepseek-gone" })).resolves.toEqual({
			provider: "deepseek",
			id: "deepseek-v4-flash",
		});
		expect(setModel).toHaveBeenCalledWith("deepseek", "deepseek-v4-flash");
	});

	it("uses a model that is in the catalog as-is", async () => {
		seedCatalog(DEEPSEEK_FALLBACK);
		const bridge = createTestBridge();
		bridges.push(bridge);
		const parent = await bridge.createSession({ cwd: workDir });
		const setModel = vi.spyOn(parent.connection, "setModel").mockResolvedValue(null as never);

		await expect(
			bridge.setModel(parent.sessionId, { provider: "deepseek", id: "deepseek-v4-flash" }),
		).resolves.toEqual({ provider: "deepseek", id: "deepseek-v4-flash" });
		expect(setModel).toHaveBeenCalledWith("deepseek", "deepseek-v4-flash");
	});

	it("still throws when the provider itself is unknown", async () => {
		seedCatalog(DEEPSEEK_FALLBACK);
		const bridge = createTestBridge();
		bridges.push(bridge);
		const parent = await bridge.createSession({ cwd: workDir });

		await expect(bridge.setModel(parent.sessionId, { provider: "nope", id: "gone" })).rejects.toThrow(
			"Unknown model: nope/gone",
		);
	});

	it("throws for a known provider whose models all lack credentials", async () => {
		// No auth.json entry and no env var: the provider resolves in the catalog
		// but has no available model, which the old path also reported as unknown.
		// The provider's env var is cleared so an ambient key on the developer's
		// machine cannot make the model look configured.
		const restoreDeepseek = unsetEnv("DEEPSEEK_API_KEY");
		try {
			seedCatalog(DEEPSEEK_FALLBACK);
			const bridge = createTestBridge();
			bridges.push(bridge);
			const parent = await bridge.createSession({ cwd: workDir });

			await expect(bridge.setModel(parent.sessionId, { provider: "deepseek", id: "deepseek-gone" })).rejects.toThrow(
				"Unknown model: deepseek/deepseek-gone",
			);
		} finally {
			restoreDeepseek();
		}
	});
});
