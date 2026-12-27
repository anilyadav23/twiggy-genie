import {
  clipError,
  encodeWave,
  maxSeconds,
  sampleRate,
} from "../src/genie/wave.js";

// A retry replaces only the last unedited recording. Edits belong to the
// user and become part of the typed prefix for the next recording.
export function dictatedDraft(
  value: string,
  text: string,
  previous?: { prefix: string; draft: string },
) {
  const prefix = previous?.draft === value ? previous.prefix : value.trimEnd();
  return { prefix, draft: [prefix, text.trim()].filter(Boolean).join(" ") };
}

type Results = ArrayLike<
  ArrayLike<{ transcript: string }> & { isFinal: boolean }
>;
type Recognition = {
  lang: string;
  interimResults: boolean;
  abort(): void;
  stop(): void;
  start(): void;
  onresult: (event: { results: Results }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};
type RecognitionWindow = {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
export function browserRecognizer() {
  const w = window as RecognitionWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function micError(code: string) {
  switch (code) {
    case "NotAllowedError":
    case "SecurityError":
    case "not-allowed":
      return "Microphone access blocked. Allow microphone access for this site or open it in your browser.";
    case "NotFoundError":
    case "audio-capture":
      return "No microphone found. Connect a microphone and try again.";
    case "NotReadableError":
      return "The microphone is busy or muted. Check your input device and try again.";
    case "no-speech":
      return "No speech detected. Check your microphone and try again.";
    case "service-not-allowed":
    case "network":
    case "language-not-supported":
      return "Browser dictation is unavailable. Try another browser or type your request.";
    default:
      return "Couldn’t start the microphone. Try again or type your request.";
  }
}

export function browserDictation(
  lang: string,
  signal: AbortSignal,
  started: (stop: () => void) => void,
  interim: (text: string) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const Recognizer = browserRecognizer();
    if (!Recognizer)
      throw Error(
        "Browser dictation is unavailable. You can type your request.",
      );
    const rec = new Recognizer();
    rec.lang = lang;
    rec.interimResults = true;
    let finalText = "";
    let partial = false;
    const stop = () => rec.stop();
    const timer = setTimeout(stop, maxSeconds * 1000);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        rec.abort();
        reject(signal.reason);
      },
      { once: true },
    );
    rec.onresult = ({ results }) => {
      if (signal.aborted) return;
      const segments = Array.from(results);
      const draft = segments
        .map((r) => r[0]?.transcript.trim())
        .filter(Boolean)
        .join(" ");
      partial = segments.some((r) => !r.isFinal);
      finalText = partial ? "" : draft;
      interim(draft);
    };
    rec.onerror = ({ error }) => reject(Error(micError(error)));
    rec.onend = () => {
      clearTimeout(timer);
      if (finalText) resolve(finalText);
      else if (partial)
        reject(
          Error(
            "Dictation ended mid-sentence. Please repeat the full request.",
          ),
        );
      else
        reject(
          Error(
            "Browser dictation ended without text. Try the microphone again or type your request.",
          ),
        );
    };
    rec.start();
    started(stop);
  });
}

export function canRecord() {
  return (
    !!navigator.mediaDevices?.getUserMedia &&
    typeof MediaRecorder !== "undefined" &&
    typeof OfflineAudioContext !== "undefined"
  );
}

// Decode the browser's own recording locally. Gemini only gets a bounded mono
// clip, independent of the browser's container, bitrate and sample rate.
export async function prepareClip(blob: Blob) {
  if (!blob.size)
    throw Error("No audio captured. Check the microphone and try again.");
  const decoder = new OfflineAudioContext(1, 1, sampleRate);
  const audio = await decoder
    .decodeAudioData(await blob.arrayBuffer())
    .catch(() => {
      throw Error(
        "Couldn’t read this recording. Try browser dictation or type instead.",
      );
    });
  const wave = encodeWave(audio.getChannelData(0));
  const problem = clipError(wave);
  if (problem) throw Error(problem);
  return new Blob([wave], { type: "audio/wav" });
}

export async function recordClip(
  signal: AbortSignal,
  started: (stop: () => void) => void,
) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    video: false,
  });
  // A user can dismiss the session while the permission prompt is still open.
  try {
    signal.throwIfAborted();
    return await new Promise<Blob>((resolve, reject) => {
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const stop = () => {
        if (recorder.state !== "inactive") recorder.stop();
      };
      const cancel = () => {
        stop();
        reject(signal.reason);
      };
      recorder.ondataavailable = (event) => {
        if (!signal.aborted && event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () =>
        reject(
          Error("The microphone stopped unexpectedly. Try recording again."),
        );
      recorder.onstop = () => {
        if (!signal.aborted)
          resolve(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.start();
      signal.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(stop, maxSeconds * 1000);
      recorder.addEventListener(
        "stop",
        () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
        },
        { once: true },
      );
      started(stop);
    });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
  }
}
