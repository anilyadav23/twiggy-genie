import type { Entry } from "./api.js";

export function spokenReply(e: Entry, stale = false) {
  // Don't read private delivery addresses or stale approval prompts aloud.
  if (e.approval) {
    if (stale) return "The cart changed. Please review it again.";
    const a = e.approval;
    const lines = a.items.map((i) => i.quantity + " " + i.dish.name).join(", ");
    return (
      a.restaurant +
      ". " +
      lines +
      ". Total " +
      a.total +
      " rupees. " +
      a.etaMinutes +
      " minutes. " +
      e.text
    );
  }
  if (e.offers?.length)
    return (
      e.offers
        .map(
          ({ dish, reason }, i) =>
            "Option " +
            (i + 1) +
            ", " +
            ((e.quantity ?? 1) > 1 ? e.quantity + " servings of " : "") +
            dish.name +
            ", " +
            dish.price * (e.quantity ?? 1) +
            " rupees, " +
            dish.etaMinutes +
            " minutes." +
            (reason ? " " + reason + "." : ""),
        )
        .join(" ") +
      " " +
      e.text
    );
  return e.text;
}

export function speak(
  text: string,
  lang: string,
  done: () => void,
  onError: () => void,
) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    onError();
    return;
  }
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(
      text.replace(/₹([\d,]+)/g, "$1 rupees"),
    );
    utterance.lang = lang;
    const voice = synth
      .getVoices()
      .find(
        (v) => v.lang.toLowerCase().replace("_", "-") === lang.toLowerCase(),
      );
    if (voice) utterance.voice = voice;
    utterance.onend = done;
    utterance.onerror = (e) =>
      e.error === "interrupted" || e.error === "canceled" ? done() : onError();
    synth.speak(utterance);
  } catch {
    onError();
  }
}
