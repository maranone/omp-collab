/**
 * Guest → host image attachments.
 *
 * The collab prompt frame already carries `images?: ImageContent[]`
 * (`@oh-my-pi/pi-wire`); this module turns picked/pasted files into
 * wire-ready base64 blocks. Images above {@link DOWNSCALE_TRIGGER_BYTES}
 * (or {@link MAX_DIMENSION} per side) are re-encoded through a canvas so the
 * host's replication copy stays under the 1 MB per-entry ceiling in
 * `collab/replication-shrink.ts` — an over-budget entry gets its base64
 * truncated on the way back, which renders as a broken image for every
 * guest. The ladder accepts the last step rather than blocking the send:
 * the host model still receives the full image; only the transcript copy
 * degrades.
 */
import type { ImageContent } from "@oh-my-pi/pi-wire";

/** Images per prompt. */
export const MAX_ATTACHMENTS = 4;
/** Raw bytes above this trigger the downscale pass (≈ 930 KB base64 on the wire). */
export const DOWNSCALE_TRIGGER_BYTES = 600_000;
/** Longest side after downscaling. */
export const MAX_DIMENSION = 1600;
/** JPEG quality ladder, tried in order until the base64 fits {@link WIRE_TARGET_B64}. */
const JPEG_QUALITY_STEPS: readonly number[] = [0.85, 0.7, 0.55];
/** Base64 characters one attachment aims for; the ladder stops here. */
const WIRE_TARGET_B64 = 700_000;

const EXT_MIME: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	bmp: "image/bmp",
	svg: "image/svg+xml",
};

export type FileCheck = { ok: true } | { ok: false; reason: string };

function extensionOf(name: string | undefined): string {
	const dot = name?.lastIndexOf(".");
	return dot === undefined || dot < 0 ? "" : name!.slice(dot + 1).toLowerCase();
}

/** MIME for a file: its declared type when it is an image, else the extension sniff. */
export function imageMimeOf(file: { name?: string; type?: string }): string | null {
	if (file.type?.startsWith("image/")) return file.type;
	return EXT_MIME[extensionOf(file.name)] ?? null;
}

/** Pure classification: image files only, never empty ones. */
export function classifyImageFile(file: { name?: string; type?: string; size?: number }): FileCheck {
	if (file.size === 0) return { ok: false, reason: "empty file" };
	if (imageMimeOf(file) === null) return { ok: false, reason: "not an image" };
	return { ok: true };
}

/** Whether the file needs the canvas pass before it goes on the wire. */
export function shouldDownscale(bytes: number, width: number, height: number): boolean {
	return bytes > DOWNSCALE_TRIGGER_BYTES || width > MAX_DIMENSION || height > MAX_DIMENSION;
}

export interface EncodedAttachment {
	/** Wire block for the prompt frame (`data` is bare base64, no `data:` prefix). */
	image: ImageContent;
	/** Thumbnail source: an object URL (originals) or a data URL (resized). */
	previewUrl: string;
	/** Raw byte size of what is sent. */
	bytes: number;
	width: number;
	height: number;
	downscaled: boolean;
	name: string;
}

function bytesToBase64(bytes: Uint8Array): string {
	let out = "";
	const CHUNK = 0x8000;
	for (let i = 0; i < bytes.length; i += CHUNK) {
		out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
	}
	return btoa(out);
}

function loadBitmap(url: string): Promise<HTMLImageElement> {
	const { promise, resolve, reject } = Promise.withResolvers<HTMLImageElement>();
	const img = new Image();
	img.onload = () => resolve(img);
	img.onerror = () => reject(new Error("could not decode image"));
	img.src = url;
	return promise;
}

/**
 * Encodes one file for the prompt frame. Throws `Error` with a user-facing
 * message when the file is not an image or cannot be decoded.
 */
export async function encodeImageFile(file: File): Promise<EncodedAttachment> {
	const check = classifyImageFile(file);
	if (!check.ok) throw new Error(check.reason);
	const mime = imageMimeOf(file)!;

	const sourceUrl = URL.createObjectURL(file);
	let img: HTMLImageElement;
	try {
		img = await loadBitmap(sourceUrl);
	} catch (error) {
		URL.revokeObjectURL(sourceUrl);
		throw error;
	}
	const width = img.naturalWidth;
	const height = img.naturalHeight;

	if (!shouldDownscale(file.size, width, height)) {
		// Small file: ship the original bytes untouched, format fidelity and all.
		const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
		return { image: { type: "image", data, mimeType: mime }, previewUrl: sourceUrl, bytes: file.size, width, height, downscaled: false, name: file.name };
	}

	// Large file: rasterize through a canvas at the longest-side cap. SVG without
	// intrinsic dimensions reports 0×0 and cannot be rasterized meaningfully —
	// keep the original bytes for those.
	URL.revokeObjectURL(sourceUrl);
	if (width === 0 || height === 0) {
		const data = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
		return { image: { type: "image", data, mimeType: mime }, previewUrl: `data:${mime};base64,${data}`, bytes: file.size, width, height, downscaled: false, name: file.name };
	}
	const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(width * scale));
	canvas.height = Math.max(1, Math.round(height * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("canvas unavailable in this browser");
	ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

	let dataUrl = "";
	for (const quality of JPEG_QUALITY_STEPS) {
		dataUrl = canvas.toDataURL("image/jpeg", quality);
		if (dataUrl.length <= WIRE_TARGET_B64 + 32) break;
	}
	const data = dataUrl.slice(dataUrl.indexOf(",") + 1);
	return {
		image: { type: "image", data, mimeType: "image/jpeg" },
		previewUrl: dataUrl,
		bytes: Math.floor((data.length * 3) / 4),
		width: canvas.width,
		height: canvas.height,
		downscaled: true,
		name: file.name,
	};
}