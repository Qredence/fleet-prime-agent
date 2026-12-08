import { describe, expect, it } from "vitest";
import { isImeComposition } from "@/lib/keyboard/ime-enter";

describe("isImeComposition", () => {
	it("treats an active composition and Safari's confirming Enter as IME", () => {
		expect(isImeComposition({ isComposing: true, keyCode: 13 })).toBe(true);
		expect(isImeComposition({ isComposing: false, keyCode: 229 })).toBe(true);
	});

	it("lets a finished Enter through", () => {
		expect(isImeComposition({ isComposing: false, keyCode: 13 })).toBe(false);
	});
});
