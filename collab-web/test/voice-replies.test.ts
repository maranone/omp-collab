/**
 * `verbosity: "replies"` gating: the spoken queue carries only the turn's real
 * reply (plus failures); everything else stays in the registry for the detail
 * actions. Mirrors the voice-monitor harness conventions.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "bun:test";
import { GuestClient } from "../src/lib/client";
import { encodeBase64Url } from "../src/lib/link";
import { VoiceMonitor } from "../src/voice/monitor";
import { noticeVoice, voiceNormalize } from "../src/voice/speech-format";
import { DEFAULT_VOICE_SETTINGS, type VoiceVerbosity } from "../src/voice/types";
import { FakeBackend, FakeRecordStore, FakeWebSocket } from "./voice-fakes";
import { assistantText, msgEntry, toolResultMsg, userText, voiceEntry, voiceEvent, voiceWelcome } from "./voice-frames";

// Synthetic link only (plan §6): no real room credentials anywhere in these tests.
const LINK = `roomroomroom1234#${encodeBase64Url(new Uint8Array(32))}`;

const NativeWebSocket = globalThis.WebSocket;

beforeAll(() => {
	Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: FakeWebSocket });
});

afterAll(() => {
	Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: NativeWebSocket });
});

beforeEach(() => {
	vi.useFakeTimers();
	FakeWebSocket.reset();
});

afterEach(() => {
	vi.useRealTimers();
});

function harness(verbosity: VoiceVerbosity, hang = false): { client: GuestClient; monitor: VoiceMonitor; backend: FakeBackend } {
	const client = new GuestClient(LINK, "tester");
	const backend = new FakeBackend();
	if (hang) backend.mode = "hang";
	const monitor = new VoiceMonitor(client, {
		backend,
		recordStore: new FakeRecordStore(),
		settings: { ...DEFAULT_VOICE_SETTINGS, verbosity },
	});
	return { client, monitor, backend };
}

function teardown(h: { client: GuestClient; monitor: VoiceMonitor }): void {
	h.monitor.dispose();
	h.client.close();
}

describe("monitor: replies-only narration", () => {
	it("speaks only the turn's final reply, never user or intermediate assistant text", () => {
		const h = harness("replies");
		h.monitor.arm();
		h.client.applyFrameForTest(voiceWelcome(0));
		h.client.applyFrameForTest(voiceEntry(msgEntry("u1", userText("hello there"))));
		h.client.applyFrameForTest(voiceEntry(msgEntry("a1", { ...assistantText("let me check that"), stopReason: "toolUse" })));
		h.client.applyFrameForTest(voiceEntry(msgEntry("t1", toolResultMsg("call_1", "bash", "ok"))));
		h.client.applyFrameForTest(voiceEntry(msgEntry("a2", assistantText("final answer text"))));
		h.client.applyFrameForTest(voiceEvent({ type: "turn_end" }));
		vi.advanceTimersByTime(1);

		expect(h.backend.started).toEqual([voiceNormalize("final answer text")]);
		expect(h.monitor.registrySize).toBeGreaterThanOrEqual(4); // chatter stays recorded
		teardown(h);
	});

	it("still speaks failures under replies mode", () => {
		const h = harness("replies");
		h.monitor.arm();
		h.client.applyFrameForTest(voiceWelcome(0));
		h.client.applyFrameForTest(voiceEvent({ type: "notice", level: "error", message: "boom" }));
		vi.advanceTimersByTime(1);

		expect(h.backend.started).toEqual([noticeVoice("error", "boom")]);
		teardown(h);
	});

	it("switching to replies prunes chatter already queued under a denser mode", () => {
		const h = harness("normal", true); // hung backend: the head item stays claimed
		h.monitor.arm();
		h.client.applyFrameForTest(voiceWelcome(0));
		for (let i = 0; i < 3; i++) h.client.applyFrameForTest(voiceEntry(msgEntry(`u${i}`, userText(`chatter ${i}`))));
		expect(h.monitor.getStats().pending).toBe(2); // 4 queued, the first claimed by the hung backend

		h.monitor.updateSettings({ verbosity: "replies" });
		expect(h.monitor.getStats().pending).toBe(0); // user messages are not replies

		vi.advanceTimersByTime(1);
		expect(h.backend.started).toEqual(["User message: chatter 0"]); // half-spoken utterance is not cut off
		teardown(h);
	});
});