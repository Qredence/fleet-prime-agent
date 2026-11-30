import { describe, expect, it } from "vitest";
import { isAbortedToolSignal } from "../chat-protocol";

describe("isAbortedToolSignal", () => {
	it("accepts a v0.10.5 aborted tool status", () => {
		expect(isAbortedToolSignal({ status: "aborted" })).toBe(true);
	});

	it("accepts the v0.10.5 tool abort text", () => {
		expect(isAbortedToolSignal({ message: "Tool execution aborted" })).toBe(true);
	});

	it("accepts the older abort text", () => {
		expect(isAbortedToolSignal({ message: "Request was aborted" })).toBe(true);
	});

	it("rejects a normal tool failure", () => {
		expect(
			isAbortedToolSignal({
				message: "cat: missing.txt: No such file or directory",
				status: "error",
			}),
		).toBe(false);
	});
});
