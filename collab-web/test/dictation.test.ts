import { afterEach, describe, expect, it } from "bun:test";
import { dictationSupported, joinSpoken, speechRecognitionCtor } from "../src/lib/dictation";

const NativeWindow = Reflect.get(globalThis, "window");

afterEach(() => {
	if (NativeWindow === undefined) Reflect.deleteProperty(globalThis, "window");
	else Object.defineProperty(globalThis, "window", { configurable: true, value: NativeWindow });
});

describe("dictation feature detection", () => {
	it("reports no support when window or the API is absent", () => {
		Reflect.deleteProperty(globalThis, "window");
		expect(dictationSupported()).toBe(false);

		Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
		expect(dictationSupported()).toBe(false);
		expect(speechRecognitionCtor()).toBeNull();
	});

	it("accepts either the standard or the webkit-prefixed constructor", () => {
		class Recog {}
		Object.defineProperty(globalThis, "window", { configurable: true, value: { SpeechRecognition: Recog } });
		expect(dictationSupported()).toBe(true);
		expect(speechRecognitionCtor() === Recog).toBe(true);

		Object.defineProperty(globalThis, "window", { configurable: true, value: { webkitSpeechRecognition: Recog } });
		expect(speechRecognitionCtor() === Recog).toBe(true);
	});
});

describe("joinSpoken", () => {
	it("joins non-empty chunks with single spaces", () => {
		expect(joinSpoken("", "hello")).toBe("hello");
		expect(joinSpoken("hello", "world")).toBe("hello world");
		expect(joinSpoken("hello", "")).toBe("hello");
		expect(joinSpoken("", "")).toBe("");
	});
});