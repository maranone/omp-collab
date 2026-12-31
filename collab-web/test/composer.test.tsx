import { afterEach, describe, expect, it } from "bun:test";
import type { KeyboardEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GuestClient } from "../src/lib/client";
import type { ComposerProps } from "../src/components/shell/Composer";
import { Composer, shouldSubmitOnEnter } from "../src/components/shell/Composer";
import { encodeBase64Url } from "../src/lib/link";

const LINK = `roomroomroom1234#${encodeBase64Url(new Uint8Array(32))}`;
const client = new GuestClient(LINK, "tester");

function props(uiRequest: ComposerProps["uiRequest"]): ComposerProps {
	return { client, phase: "live", readOnly: false, uiRequest, working: true, queuedMessageCount: 0 };
}

describe("Composer host UI requests", () => {
	it("renders selectable ask responses for mobile guests", () => {
		const html = renderToStaticMarkup(
			<Composer
				{...props({
					reqId: 1,
					kind: "select",
					title: "Continue?",
					options: ["Yes", { label: "No", description: "Stop here" }],
					selectionMarker: "radio",
				})}
			/>,
		);

		expect(html).toContain("Continue?");
		expect(html).toContain("Yes");
		expect(html).toContain("Stop here");
	});

	it("renders a submit field for custom ask responses", () => {
		const html = renderToStaticMarkup(
			<Composer {...props({ reqId: 2, kind: "editor", title: "Other", prefill: "draft" })} />,
		);

		expect(html).toContain("Other");
		expect(html).toContain("draft");
		expect(html).toContain("Submit");
	});

	it("keeps the editor submit enabled for whitespace-only drafts", () => {
		const html = renderToStaticMarkup(
			<Composer {...props({ reqId: 3, kind: "editor", title: "Other", prefill: "   " })} />,
		);

		const submit = { found: false, disabled: false };
		new HTMLRewriter()
			.on('button[title="submit response"]', {
				element(el) {
					submit.found = true;
					submit.disabled = el.hasAttribute("disabled");
				},
			})
			.transform(html);

		expect(submit.found).toBe(true);
		expect(submit.disabled).toBe(false);
	});
});

type KeyEvt = KeyboardEvent<HTMLTextAreaElement>;

function keydown(key: string, opts: { shiftKey?: boolean; isComposing?: boolean } = {}): KeyEvt {
	return {
		key,
		shiftKey: opts.shiftKey ?? false,
		nativeEvent: { isComposing: opts.isComposing ?? false },
	} as KeyEvt;
}

describe("Composer image attachments", () => {
	it("offers the attach control and a hidden file input to writable guests", () => {
		const html = renderToStaticMarkup(<Composer {...props(null)} />);

		expect(html).toContain("attach image (paste or drop works too)");
		expect(html).toContain('type="file"');
		expect(html).toContain("accept=\"image/*\"");
	});

	it("hides the attach control from read-only guests", () => {
		const html = renderToStaticMarkup(<Composer {...props(null)} readOnly />);

		expect(html).not.toContain("attach image");
	});
});

describe("Composer dictation button", () => {
	const NativeWindow = Reflect.get(globalThis, "window");

	afterEach(() => {
		if (NativeWindow === undefined) Reflect.deleteProperty(globalThis, "window");
		else Object.defineProperty(globalThis, "window", { configurable: true, value: NativeWindow });
	});

	it("is disabled with a clear title when the browser has no speech recognition", () => {
		Reflect.deleteProperty(globalThis, "window");
		const html = renderToStaticMarkup(<Composer {...props(null)} />);
		const at = html.indexOf("dictation not supported in this browser");
		expect(at).toBeGreaterThan(-1);
		expect(html.slice(Math.max(0, at - 200), at)).toContain("disabled");
	});

	it("is enabled and labelled when SpeechRecognition exists", () => {
		Object.defineProperty(globalThis, "window", { configurable: true, value: { SpeechRecognition: class {} } });
		const html = renderToStaticMarkup(<Composer {...props(null)} />);
		const at = html.indexOf("dictate (speech to text)");
		expect(at).toBeGreaterThan(-1);
		expect(html.slice(Math.max(0, at - 200), at)).not.toContain("disabled");
	});
});

describe("shouldSubmitOnEnter IME guard", () => {
	it("submits on a plain Enter with no composition", () => {
		expect(shouldSubmitOnEnter(keydown("Enter"), false)).toBe(true);
	});

	it("does not submit while nativeEvent.isComposing is true", () => {
		expect(shouldSubmitOnEnter(keydown("Enter", { isComposing: true }), false)).toBe(false);
	});

	it("does not submit while the WebKit composing ref is still set", () => {
		expect(shouldSubmitOnEnter(keydown("Enter"), true)).toBe(false);
	});

	it("does not submit on Shift+Enter (newline)", () => {
		expect(shouldSubmitOnEnter(keydown("Enter", { shiftKey: true }), false)).toBe(false);
	});

	it("ignores non-Enter keys", () => {
		expect(shouldSubmitOnEnter(keydown("a"), false)).toBe(false);
	});
});
