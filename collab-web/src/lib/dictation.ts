/**
 * Minimal Web Speech API surface for the composer's dictation button.
 *
 * The full `SpeechRecognition` typings are not part of TypeScript's DOM lib
 * (and browsers still disagree on the prefix), so the composer only sees the
 * handful of members it actually touches. Detection happens per call because
 * test harnesses swap `window` after module load.
 */

export interface SpeechRecognitionAlternativeLike {
	transcript: string;
}

export interface SpeechRecognitionResultLike {
	isFinal: boolean;
	length: number;
	item(index: number): SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
	resultIndex: number;
	results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionLike {
	lang: string;
	continuous: boolean;
	interimResults: boolean;
	onresult: ((event: SpeechRecognitionEventLike) => void) | null;
	onerror: ((event: unknown) => void) | null;
	onend: ((event: unknown) => void) | null;
	start(): void;
	stop(): void;
	abort(): void;
}

/** The global constructor when the browser has speech recognition, else null. */
export function speechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
	if (typeof window === "undefined") return null;
	const holder = window as unknown as Record<string, unknown>;
	const ctor = holder.SpeechRecognition ?? holder.webkitSpeechRecognition;
	return typeof ctor === "function" ? (ctor as new () => SpeechRecognitionLike) : null;
}

export function dictationSupported(): boolean {
	return speechRecognitionCtor() !== null;
}

/** Join spoken chunks with single spaces, dropping empty pieces. */
export function joinSpoken(base: string, extra: string): string {
	if (!extra) return base;
	if (!base) return extra;
	return `${base} ${extra}`;
}