import type { CollabUiRequest } from "@oh-my-pi/pi-wire";
import { ImagePlus, Mic, SendHorizontal, Square, X } from "lucide-react";
import type { ClipboardEvent, DragEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { classifyImageFile, encodeImageFile, MAX_ATTACHMENTS, type EncodedAttachment } from "../../lib/attachments";
import {
	dictationSupported,
	joinSpoken,
	speechRecognitionCtor,
	type SpeechRecognitionEventLike,
	type SpeechRecognitionLike,
} from "../../lib/dictation";
import type { ConnectionPhase, GuestClient } from "../../lib/client";
import { fmtBytes } from "../../lib/format";

export interface ComposerProps {
	client: GuestClient;
	phase: ConnectionPhase;
	readOnly: boolean;
	/** Pending host-side UI request this guest can answer. */
	uiRequest: CollabUiRequest | null;
	/** Host agent turn in flight. */
	working: boolean;
	/** Prompts queued behind the running turn. */
	queuedMessageCount: number;
}

/** Textarea metrics: line-height 20px + 8px vertical padding × 2 (kept in sync with shell.css). */
const LINE_PX = 20;
const PAD_Y = 16;
const MAX_ROWS = 8;

function autosize(el: HTMLTextAreaElement | null): void {
	if (!el) return;
	el.style.height = "0px";
	const max = MAX_ROWS * LINE_PX + PAD_Y;
	el.style.height = `${Math.max(LINE_PX + PAD_Y, Math.min(el.scrollHeight, max))}px`;
	el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
}

/**
 * Decides whether an Enter keydown should commit the composer. Returns `false` while an IME
 * composition is active so the keystroke confirms the composition instead of submitting.
 * `nativeEvent.isComposing` covers most browsers; `composing` bridges WebKit, which fires the
 * confirming Enter keydown *after* `compositionend`.
 */
export function shouldSubmitOnEnter(e: KeyboardEvent<HTMLTextAreaElement>, composing: boolean): boolean {
	if (e.key !== "Enter" || e.shiftKey) return false;
	return !(e.nativeEvent.isComposing || composing);
}

/**
 * Tracks IME composition state via a ref the keydown handler reads synchronously. The
 * `compositionend` reset is deferred a tick because WebKit dispatches the confirming Enter
 * keydown after `compositionend`, when `nativeEvent.isComposing` is already `false`.
 */
function useCompositionGuard(): {
	composingRef: RefObject<boolean>;
	onCompositionStart(): void;
	onCompositionEnd(): void;
} {
	const composingRef = useRef(false);
	const onCompositionStart = useCallback((): void => {
		composingRef.current = true;
	}, []);
	const onCompositionEnd = useCallback((): void => {
		setTimeout(() => {
			composingRef.current = false;
		}, 0);
	}, []);
	return { composingRef, onCompositionStart, onCompositionEnd };
}

/** A picked/pasted image queued for the next prompt. */
interface Attachment extends EncodedAttachment {
	id: number;
}

/** Revokes the thumbnail object URL; data: previews need no release. */
function releasePreview(attachment: Attachment): void {
	if (attachment.previewUrl.startsWith("blob:")) URL.revokeObjectURL(attachment.previewUrl);
}

interface AskEditorProps {
	prefill: string | undefined;
	onSubmit(value: string): void;
}

/**
 * Editor ask input. Rendered with `key={reqId}` so a new request remounts it with a fresh
 * draft seeded from `prefill`, while re-sends of the same request never clobber a half-typed
 * draft. Submits verbatim — whitespace-only responses are intentional.
 */
function AskEditor({ prefill, onSubmit }: AskEditorProps): ReactNode {
	const [draft, setDraft] = useState(prefill ?? "");
	const taRef = useRef<HTMLTextAreaElement | null>(null);
	const { composingRef, onCompositionStart, onCompositionEnd } = useCompositionGuard();

	useLayoutEffect(() => {
		autosize(taRef.current);
	}, [draft]);

	const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
		if (shouldSubmitOnEnter(e, composingRef.current)) {
			e.preventDefault();
			onSubmit(draft);
		}
	};

	return (
		<div className="sh-composer-inner">
			<textarea
				ref={taRef}
				className="sh-composer-input"
				value={draft}
				onChange={e => setDraft(e.target.value)}
				onKeyDown={onKeyDown}
				onCompositionStart={onCompositionStart}
				onCompositionEnd={onCompositionEnd}
				placeholder="type your response…"
				rows={1}
				spellCheck={false}
			/>
			<div className="sh-composer-actions">
				<button
					type="button"
					className="sh-btn sh-btn-primary"
					onClick={() => onSubmit(draft)}
					title="submit response"
				>
					<SendHorizontal size={12} /> <span className="sh-btn-label">Submit</span>
				</button>
			</div>
		</div>
	);
}

/** Memoized on its snapshot fields, so streaming frames that leave them untouched skip it. */
export const Composer = memo(function Composer({
	client,
	phase,
	readOnly,
	uiRequest,
	working,
	queuedMessageCount,
}: ComposerProps): ReactNode {
	const [text, setText] = useState("");
	const [attachments, setAttachments] = useState<Attachment[]>([]);
	const [dropping, setDropping] = useState(false);
	const taRef = useRef<HTMLTextAreaElement | null>(null);
	const fileRef = useRef<HTMLInputElement | null>(null);
	const attachSeq = useRef(0);
	const { composingRef, onCompositionStart, onCompositionEnd } = useCompositionGuard();

	const live = phase === "live";
	const canPrompt = live && !readOnly;
	const busy = working;
	const queued = queuedMessageCount;
	const canSend = canPrompt && (text.trim().length > 0 || attachments.length > 0);

	useLayoutEffect(() => {
		autosize(taRef.current);
	}, [text, uiRequest?.reqId]);

	const addFiles = useCallback(
		(files: readonly File[]): void => {
			if (!canPrompt || files.length === 0) return;
			const room = Math.max(0, MAX_ATTACHMENTS - attachments.length);
			if (room === 0) {
				client.notify("warning", `At most ${MAX_ATTACHMENTS} images per prompt`);
				return;
			}
			const accepted: File[] = [];
			const rejected: string[] = [];
			for (const file of files) {
				const label = file.name || "image";
				if (accepted.length >= room) {
					rejected.push(`${label} (limit ${MAX_ATTACHMENTS})`);
					continue;
				}
				const check = classifyImageFile(file);
				if (check.ok) accepted.push(file);
				else rejected.push(`${label}: ${check.reason}`);
			}
			if (rejected.length > 0) client.notify("error", `Attachment skipped — ${rejected.join(", ")}`);
			if (accepted.length === 0) return;
			void (async () => {
				const results = await Promise.allSettled(accepted.map(file => encodeImageFile(file)));
				const encoded: Attachment[] = [];
				results.forEach((result, index) => {
					const label = accepted[index].name || `image ${index + 1}`;
					if (result.status === "fulfilled") {
						encoded.push({ ...result.value, id: ++attachSeq.current, name: result.value.name || label });
					} else {
						client.notify("error", `Could not attach ${label} — ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
					}
				});
				if (encoded.length > 0) setAttachments(prev => [...prev, ...encoded].slice(0, MAX_ATTACHMENTS));
			})();
		},
		[canPrompt, client, attachments.length],
	);

	const removeAttachment = useCallback(
		(id: number): void => {
			const target = attachments.find(attachment => attachment.id === id);
			if (target) releasePreview(target);
			setAttachments(prev => prev.filter(attachment => attachment.id !== id));
		},
		[attachments],
	);

	const clearAttachments = useCallback((): void => {
		for (const attachment of attachments) releasePreview(attachment);
		setAttachments([]);
	}, [attachments]);

	const canDictate = dictationSupported();
	const [dictating, setDictating] = useState(false);
	const dictationRef = useRef<{ recog: SpeechRecognitionLike; base: string } | null>(null);

	const stopDictation = useCallback((): void => {
		const active = dictationRef.current;
		dictationRef.current = null;
		setDictating(false);
		active?.recog.stop();
	}, []);

	const toggleDictation = useCallback((): void => {
		if (dictationRef.current) {
			stopDictation();
			return;
		}
		const Ctor = speechRecognitionCtor();
		if (!Ctor) return;
		const recog = new Ctor();
		recog.lang = navigator.language || "en-US";
		recog.continuous = true;
		recog.interimResults = true;
		const state: { recog: SpeechRecognitionLike; base: string } = { recog, base: text };
		recog.onresult = (event: SpeechRecognitionEventLike): void => {
			let interim = "";
			for (let i = event.resultIndex; i < event.results.length; i++) {
				const result = event.results[i];
				const transcript = result.item(0)?.transcript ?? "";
				if (result.isFinal) state.base = joinSpoken(state.base, transcript);
				else interim = joinSpoken(interim, transcript);
			}
			setText(joinSpoken(state.base, interim));
		};
		recog.onend = (): void => {
			if (dictationRef.current?.recog === recog) {
				dictationRef.current = null;
				setDictating(false);
				setText(state.base);
			}
		};
		recog.onerror = (): void => stopDictation();
		dictationRef.current = state;
		setDictating(true);
		recog.start();
	}, [text, stopDictation]);

	// Recognition outlives the component only if the tab unmounts mid-session.
	useEffect(() => () => dictationRef.current?.recog.stop(), []);

	const send = useCallback((): void => {
		const trimmed = text.trim();
		if (!live || readOnly) return;
		if (!trimmed && attachments.length === 0) return;
		stopDictation();
		client.sendPrompt(trimmed, attachments.map(attachment => attachment.image));
		setText("");
		clearAttachments();
	}, [client, live, readOnly, text, attachments, clearAttachments, stopDictation]);

	const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
		if (shouldSubmitOnEnter(e, composingRef.current)) {
			e.preventDefault();
			send();
		}
	};

	const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
		const images = Array.from(e.clipboardData?.files ?? []).filter(file => file.type.startsWith("image/"));
		if (images.length === 0) return;
		e.preventDefault();
		addFiles(images);
	};

	const onDragOver = (e: DragEvent<HTMLDivElement>): void => {
		if (!canPrompt || !Array.from(e.dataTransfer.types).includes("Files")) return;
		e.preventDefault();
		if (!dropping) setDropping(true);
	};

	const onDrop = (e: DragEvent<HTMLDivElement>): void => {
		e.preventDefault();
		setDropping(false);
		const files = Array.from(e.dataTransfer.files);
		if (files.length > 0) addFiles(files);
	};

	if (uiRequest && canPrompt) {
		return (
			<div className="sh-composer sh-composer-ask">
				<div className="sh-ask-title">{uiRequest.title}</div>
				{uiRequest.kind === "select" ? (
					<div className="sh-ask-options">
						{uiRequest.options.map((option, index) => {
							const label = typeof option === "string" ? option : option.label;
							const checked = uiRequest.checkedIndices?.includes(index) ?? false;
							return (
								<button
									key={`${uiRequest.reqId}-${index}-${label}`}
									type="button"
									className={`sh-ask-option${checked ? " sh-ask-option-checked" : ""}`}
									onClick={() => client.sendUiResponse(uiRequest.reqId, label)}
								>
									<span className="sh-ask-option-marker">
										{uiRequest.selectionMarker === "checkbox" ? (checked ? "☑" : "☐") : checked ? "◉" : "○"}
									</span>
									<span className="sh-ask-option-copy">
										<span className="sh-ask-option-label">{label}</span>
										{typeof option !== "string" && option.description && (
											<span className="sh-ask-option-description">{option.description}</span>
										)}
									</span>
								</button>
							);
						})}
					</div>
				) : (
					<AskEditor
						key={uiRequest.reqId}
						prefill={uiRequest.prefill}
						onSubmit={value => client.sendUiResponse(uiRequest.reqId, value)}
					/>
				)}
				<div className="sh-composer-actions sh-ask-actions">
					<button type="button" className="sh-btn" onClick={() => client.sendUiResponse(uiRequest.reqId)}>
						Cancel
					</button>
					{busy && (
						<button
							type="button"
							className="sh-btn sh-btn-stop"
							onClick={() => client.sendAbort()}
							disabled={!live}
							title="stop the current turn"
						>
							<Square size={11} /> <span className="sh-btn-label">Stop</span>
						</button>
					)}
				</div>
			</div>
		);
	}

	return (
		<div
			className={`sh-composer${dropping ? " sh-composer-drop" : ""}`}
			onDragOver={onDragOver}
			onDragLeave={() => setDropping(false)}
			onDrop={onDrop}
		>
			{attachments.length > 0 && (
				<div className="sh-attach-strip">
					{attachments.map(attachment => (
						<div className="sh-attach-item" key={attachment.id}>
							<img className="sh-attach-thumb" src={attachment.previewUrl} alt={attachment.name} />
							<div className="sh-attach-meta">
								<span className="sh-attach-name" title={attachment.name}>
									{attachment.name}
								</span>
								<span className="sh-attach-size">
									{fmtBytes(attachment.bytes)}
									{attachment.downscaled ? " · resized" : ""}
								</span>
							</div>
							<button
								type="button"
								className="sh-attach-remove"
								onClick={() => removeAttachment(attachment.id)}
								title={`remove ${attachment.name}`}
							>
								<X size={11} />
							</button>
						</div>
					))}
				</div>
			)}
			<div className="sh-composer-inner">
				<textarea
					ref={taRef}
					className="sh-composer-input"
					value={text}
					onChange={e => setText(e.target.value)}
					onKeyDown={onKeyDown}
					onPaste={onPaste}
					onCompositionStart={onCompositionStart}
					onCompositionEnd={onCompositionEnd}
					placeholder={
						readOnly
							? "Read-only session — watching only"
							: live
								? "Prompt the host agent…"
								: "Waiting for the session…"
					}
					disabled={!canPrompt}
					rows={1}
					spellCheck={false}
				/>
				<div className="sh-composer-actions">
					{busy && queued > 0 && (
						<span className="sh-queued">
							<span className="sh-queued-label">queued </span>×{queued}
						</span>
					)}
					{busy && !readOnly && (
						<button
							type="button"
							className="sh-btn sh-btn-stop"
							onClick={() => client.sendAbort()}
							disabled={!live}
							title="stop the current turn"
						>
							<Square size={11} /> <span className="sh-btn-label">Stop</span>
						</button>
					)}
					{canPrompt && (
						<button
							type="button"
							className={`sh-btn sh-btn-icon${dictating ? " sh-dictate-on" : ""}`}
							onClick={toggleDictation}
							disabled={!canDictate}
							aria-pressed={dictating}
							title={
								dictating
									? "stop dictation"
									: canDictate
										? "dictate (speech to text)"
										: "dictation not supported in this browser"
							}
						>
							<Mic size={14} />
						</button>
					)}
					{canPrompt && (
						<button
							type="button"
							className="sh-btn sh-btn-icon"
							onClick={() => fileRef.current?.click()}
							title="attach image (paste or drop works too)"
						>
							<ImagePlus size={14} />
						</button>
					)}
					<button
						type="button"
						className="sh-btn sh-btn-primary"
						onClick={send}
						disabled={!canSend}
						title="send (Enter)"
					>
						<SendHorizontal size={12} /> <span className="sh-btn-label">Send</span>
					</button>
				</div>
			</div>
			<input
				ref={fileRef}
				type="file"
				accept="image/*"
				multiple
				hidden
				onChange={e => {
					const files = Array.from(e.target.files ?? []);
					e.target.value = "";
					addFiles(files);
				}}
			/>
		</div>
	);
});
