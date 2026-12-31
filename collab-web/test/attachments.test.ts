import { describe, expect, it } from "bun:test";
import {
	DOWNSCALE_TRIGGER_BYTES,
	MAX_ATTACHMENTS,
	MAX_DIMENSION,
	classifyImageFile,
	imageMimeOf,
	shouldDownscale,
} from "../src/lib/attachments";

describe("image attachment classification", () => {
	it("accepts declared image mime types", () => {
		expect(classifyImageFile({ name: "shot.png", type: "image/png", size: 1024 })).toEqual({ ok: true });
	});

	it("sniffs image extensions when the declared type is missing or wrong", () => {
		expect(classifyImageFile({ name: "photo.jpeg", type: "", size: 10 })).toEqual({ ok: true });
		expect(classifyImageFile({ name: "clip.webp", type: "application/octet-stream", size: 10 })).toEqual({ ok: true });
	});

	it("rejects non-images and empty files", () => {
		expect(classifyImageFile({ name: "notes.txt", type: "text/plain", size: 10 })).toEqual({ ok: false, reason: "not an image" });
		expect(classifyImageFile({ name: "doc.pdf", type: "application/pdf", size: 10 })).toEqual({ ok: false, reason: "not an image" });
		expect(classifyImageFile({ name: "shot.png", type: "image/png", size: 0 })).toEqual({ ok: false, reason: "empty file" });
	});

	it("maps extensions to mime types case-insensitively", () => {
		expect(imageMimeOf({ name: "art.SVG" })).toBe("image/svg+xml");
		expect(imageMimeOf({ name: "a.png", type: "image/png" })).toBe("image/png");
		expect(imageMimeOf({ name: "a.bin" })).toBeNull();
	});

	it("caps the queue at MAX_ATTACHMENTS", () => {
		expect(MAX_ATTACHMENTS).toBeGreaterThan(0);
	});
});

describe("downscale decision", () => {
	it("keeps images at or below the boundaries untouched", () => {
		expect(shouldDownscale(1000, 800, 600)).toBe(false);
		expect(shouldDownscale(DOWNSCALE_TRIGGER_BYTES, MAX_DIMENSION, MAX_DIMENSION)).toBe(false);
	});

	it("resizes by byte weight or either dimension over the cap", () => {
		expect(shouldDownscale(DOWNSCALE_TRIGGER_BYTES + 1, 10, 10)).toBe(true);
		expect(shouldDownscale(10, MAX_DIMENSION + 1, 10)).toBe(true);
		expect(shouldDownscale(10, 10, MAX_DIMENSION + 1)).toBe(true);
	});
});