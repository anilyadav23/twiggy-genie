import React, { useRef, useState, useEffect, type FormEvent } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  Clock3,
  Code2,
  LoaderCircle,
  Mic,
  Plus,
  ShieldCheck,
  Star,
  Truck,
  AlertCircle,
  Volume2,
  Square,
  Languages,
  CloudRain,
  Thermometer,
  Clock,
  Sparkles,
  X,
} from "lucide-react";
import { transcribe, type Entry } from "./api";
import {
  browserDictation,
  browserRecognizer,
  canRecord,
  dictatedDraft,
  micError,
  prepareClip,
  recordClip,
} from "./dictation";
import { maxSeconds } from "../src/genie/wave";
import type { Send } from "./panels";
import type { Order } from "../src/genie/protocol";

export function OrderCard({
  order,
  send,
  busy,
}: {
  order: Order;
  send: Send;
  busy: boolean;
}) {
  const steps = [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ];
  return (
    <div className="review">
      <h3 className="flex items-center gap-2">
        <Truck size={20} />
        {order.restaurant.name}
      </h3>
      <p className="capitalize">
        {order.status.toLowerCase().replaceAll("_", " ")}{" "}
        {order.remainingMinutes > 0 &&
          " · " + order.remainingMinutes + " min left"}
      </p>
      {order.status !== "CANCELLED" && (
        <div className="flex gap-1.5 mt-3 mb-4">
          {steps.map((s, i) => (
            <span
              key={s}
              className={
                "progress " +
                (i <= steps.indexOf(order.status) ? "reached" : "")
              }
            />
          ))}
        </div>
      )}
      {order.items.map((i) => (
        <div className="row" key={i.dishId}>
          <span>
            {i.quantity} × {i.name}
          </span>
          ₹{i.unitPrice * i.quantity}
        </div>
      ))}
      <div className="row mt-2">
        <b>Total</b>
        <b>₹{order.total}</b>
      </div>
      {order.canCancel && (
        <button
          disabled={busy}
          className="secondary mt-4"
          onClick={() =>
            send(
              { kind: "cancel", orderId: order.orderId },
              "Cancel this order",
            )
          }
        >
          Cancel order
        </button>
      )}
    </div>
  );
}
export function Message({
  listen,
  playing,
  outdated,
  entry: e,
  send,
  last,
  busy,
  live,
}: {
  entry: Entry;
  listen: () => void;
  playing: boolean;
  outdated: boolean;
  send: Send;
  last: boolean;
  busy: boolean;
  live?: Order;
}) {
  const active = last && busy;
  const preview = e.approval;
  const qty = e.quantity ?? 1;
  return (
    <article>
      {e.question && <div className="question">{e.question}</div>}
      <div className="answer">
        <div className="by">
          <img src="/genie.png" alt="" />
          Genie
          {!active && e.text && (
            <button
              type="button"
              className="readReply"
              onClick={listen}
              aria-label={playing ? "Stop reading" : "Read reply aloud"}
              title={playing ? "Stop reading" : "Read reply aloud"}
            >
              {playing ? (
                <Square size={13} fill="currentColor" />
              ) : (
                <Volume2 size={16} />
              )}
            </button>
          )}
        </div>
        {!!e.tools.length && (
          <details className="trace">
            <summary>
              <Code2 size={16} />
              {active && e.tools.at(-1)?.state === "running"
                ? e.tools.at(-1)?.name.split("_").join(" ")
                : e.tools.length +
                  " tool call" +
                  (e.tools.length === 1 ? "" : "s")}
              <ChevronDown size={14} />
            </summary>
            {e.tools.map((t) => (
              <div key={t.index}>
                {t.state === "running" ? (
                  <LoaderCircle className="animate-spin" />
                ) : t.state === "done" ? (
                  <Check />
                ) : (
                  <AlertCircle />
                )}
                <code>{t.name}</code>
                <small>{t.summary}</small>
              </div>
            ))}
          </details>
        )}
        <div className={e.error ? "error" : "reply"}>
          {e.text || (active && <span className="thinking">Thinking…</span>)}
        </div>
        {last && e.alternatives && (
          <button
            className="secondary mt-3"
            disabled={busy}
            onClick={() =>
              send({ kind: "text", message: e.alternatives! }, e.alternatives!)
            }
          >
            {e.alternatives}
          </button>
        )}
        {e.context && (
          <div className="mealContext">
            {e.context.weather ? (
              e.context.weather.rainy ? (
                <CloudRain size={16} />
              ) : (
                <Thermometer size={16} />
              )
            ) : (
              <Clock size={16} />
            )}
            <span>
              {e.context.city} · {e.context.meal}
            </span>
            {e.context.weather ? (
              <>
                <span>
                  {Math.round(e.context.weather.temperature)}°C
                  {e.context.weather.rainy ? " · Rain" : ""}
                  {e.context.weather.source === "MET Norway" && " · Forecast"}
                </span>
                <a
                  href={
                    e.context.weather.source === "MET Norway"
                      ? "https://api.met.no/weatherapi/locationforecast/2.0/documentation"
                      : "https://open-meteo.com/"
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  {e.context.weather.source}
                </a>
                <a
                  href="https://creativecommons.org/licenses/by/4.0/"
                  target="_blank"
                  rel="noreferrer"
                >
                  CC BY 4.0
                </a>
              </>
            ) : (
              <span>Weather unavailable</span>
            )}
          </div>
        )}
        {e.offers?.map(({ dish: d, restaurant: r, reason }) => (
          <div key={d.id} className="option">
            <div className="grow">
              <b>
                <i className={"diet " + d.vegType} />
                {qty > 1 ? qty + " × " : ""}
                {d.name}
              </b>
              <p>
                {r} · <Star /> {d.rating} · {d.etaMinutes} min · Spice{" "}
                {d.spiceLevel}/5
              </p>
              <small>
                Listed allergens ·{" "}
                {d.allergens.join(", ").replaceAll("_", " ") || "None"}
              </small>
              {reason && (
                <div className="pickReason">
                  <Sparkles size={14} /> {reason}
                </div>
              )}
            </div>
            <b>₹{d.price * qty}</b>
            {last && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  send(
                    { kind: "choose", dishId: d.id },
                    "Add " + (qty > 1 ? qty + " × " : "") + d.name,
                  )
                }
              >
                <Plus size={15} /> Add
              </button>
            )}
          </div>
        ))}
        {preview && (
          <div className="review">
            <h3>{preview.extra ? "Confirm large order" : "Order preview"}</h3>
            <p>{preview.restaurant} · Simulated order</p>
            {preview.items.map(({ dish, quantity, lineTotal }) => (
              <div className="row" key={dish.id}>
                <span>
                  {quantity} × {dish.name}
                </span>
                <b>₹{lineTotal}</b>
              </div>
            ))}
            <div className="row my-3">
              <b>To pay</b>
              <b>₹{preview.total}</b>
            </div>
            <p>
              {preview.address} · {preview.etaMinutes} min
            </p>
            {last && outdated && !busy && (
              <p role="status">
                The cart changed. Review it again to confirm the new total.
              </p>
            )}
            {last && !outdated && (
              <div className="flex gap-2 mt-4">
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    send(
                      { kind: "text", message: "yes", nonce: preview.nonce },
                      "Yes, confirm ₹" + preview.total,
                    )
                  }
                >
                  {preview.extra ? "Confirm again" : "Yes, place order"} · ₹
                  {preview.total}
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    send({ kind: "text", message: "no" }, "Not now")
                  }
                >
                  Not now
                </button>
              </div>
            )}
          </div>
        )}
        {e.order && (
          <OrderCard busy={busy} send={send} order={live ?? e.order} />
        )}
      </div>
    </article>
  );
}
type VoicePhase =
  "idle" | "requesting" | "recording" | "ready" | "browser" | "transcribing";
type VoiceSession = {
  controller: AbortController;
  stop?: () => void;
  clip?: Promise<Blob>;
  processing?: boolean;
};
export function Composer({
  canTranscribe,
  interruptVoice,
  lang,
  language,
  voiceError,
  quiet,
  submit,
  busy,
}: {
  submit: (s: string, spoken: boolean) => void;
  canTranscribe: boolean;
  interruptVoice: boolean;
  lang: string;
  language: (s: string) => void;
  voiceError: string;
  quiet: () => void;
  busy: boolean;
}) {
  const [value, setValue] = useState("");
  const [hint, setHint] = useState("");
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [interim, setInterim] = useState("");
  const [offerBrowser, setOfferBrowser] = useState(false);
  const session = useRef<VoiceSession | null>(null);
  const active = phase !== "idle";
  const dictated = useRef<ReturnType<typeof dictatedDraft> | undefined>(
    undefined,
  );

  function cancel() {
    session.current?.controller.abort();
    session.current = null;
    setPhase("idle");
    setInterim("");
    setSeconds(0);
  }
  useEffect(() => {
    if (busy || interruptVoice) cancel();
  }, [busy, interruptVoice]);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) cancel();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    document.addEventListener("visibilitychange", hide);
    document.addEventListener("keydown", escape);
    window.addEventListener("pagehide", cancel);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("pagehide", cancel);
      session.current?.controller.abort();
    };
  }, []);
  useEffect(() => {
    if (phase !== "recording") return;
    const timer = setInterval(
      () => setSeconds((s) => Math.min(maxSeconds, s + 1)),
      1000,
    );
    return () => clearInterval(timer);
  }, [phase]);

  function received(s: VoiceSession, text: string) {
    if (s.controller.signal.aborted) return;
    cancel();
    const result = dictatedDraft(value, text, dictated.current);
    if (result.draft.length > 800) {
      setHint(
        "That would exceed 800 characters. Shorten your draft and try again.",
      );
      return;
    }
    setValue(result.draft);
    dictated.current = result;
    setHint(
      "Check the words before sending. Tap the mic again to replace this recording.",
    );
  }
  function failed(s: VoiceSession, error: unknown) {
    if (s.controller.signal.aborted) return;
    cancel();
    setOfferBrowser(!!s.clip && !!browserRecognizer());
    if (error instanceof DOMException) {
      setHint(
        error.name === "TimeoutError"
          ? "Transcription timed out. Try a shorter recording."
          : micError(error.name),
      );
    } else {
      setHint(error instanceof Error ? error.message : micError("unknown"));
    }
  }
  async function voice(browserOnly = false) {
    if (session.current || busy) return;
    quiet();
    setHint("");
    setOfferBrowser(false);
    const s: VoiceSession = { controller: new AbortController() };
    session.current = s;
    const signal = s.controller.signal;
    setPhase("requesting");
    try {
      if (canTranscribe && !browserOnly && canRecord()) {
        s.clip = recordClip(signal, (stop) => {
          s.stop = stop;
          setPhase("recording");
        });
        await s.clip;
        if (!signal.aborted && !s.processing) setPhase("ready");
      } else {
        const text = await browserDictation(
          lang,
          signal,
          (stop) => {
            s.stop = stop;
            setPhase("browser");
          },
          setInterim,
        );
        received(s, text);
      }
    } catch (error) {
      failed(s, error);
    }
  }
  // The only path that uploads a recording is this explicit button action.
  async function convert() {
    const s = session.current;
    if (!s?.clip || s.processing) return;
    s.processing = true;
    const signal = s.controller.signal;
    setPhase("transcribing");
    try {
      s.stop?.();
      const clip = await s.clip;
      signal.throwIfAborted();
      const wave = await prepareClip(clip);
      signal.throwIfAborted();
      const text = await transcribe(
        wave,
        lang,
        AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
      );
      received(s, text);
    } catch (error) {
      failed(s, error);
    }
  }
  function send(e: FormEvent) {
    e.preventDefault();
    if (!value.trim() || busy || session.current) return;
    submit(value.trim(), !!dictated.current);
    dictated.current = undefined;
    setValue("");
    setHint("");
    setOfferBrowser(false);
  }
  return (
    <footer>
      <form
        className={active ? "composer dictating" : "composer"}
        onSubmit={send}
      >
        {active ? (
          <>
            <div className="voiceStatus" role="status">
              {phase === "requesting" && "Waiting for microphone…"}
              {phase === "recording" && (
                <>
                  <i />
                  Listening{" "}
                  <time aria-live="off">
                    {seconds}s / {maxSeconds}s
                  </time>
                </>
              )}
              {phase === "ready" && "Clip ready"}
              {phase === "browser" && (
                <>
                  <i />
                  <span>{interim || "Listening…"}</span>
                </>
              )}
              {phase === "transcribing" && (
                <>
                  <LoaderCircle size={18} className="animate-spin" />
                  Transcribing…
                </>
              )}
            </div>
            {(phase === "recording" || phase === "ready") && (
              <button type="button" className="convertVoice" onClick={convert}>
                Transcribe with Gemini
              </button>
            )}
            {phase === "browser" && (
              <button
                type="button"
                className="convertVoice"
                onClick={() => session.current?.stop?.()}
              >
                Stop listening
              </button>
            )}
            <button
              type="button"
              className="mic"
              aria-label={
                phase === "transcribing"
                  ? "Cancel transcription"
                  : "Discard recording"
              }
              onClick={cancel}
            >
              <X size={21} />
            </button>
          </>
        ) : (
          <>
            <textarea
              rows={1}
              maxLength={800}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (!e.target.value) dictated.current = undefined;
                setHint("");
                setOfferBrowser(false);
              }}
              aria-label="Message Genie"
              placeholder={
                lang === "hi-IN"
                  ? "Kuch teekha dikhao, ₹300 ke andar…"
                  : "Ask Genie in English or Hinglish…"
              }
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                )
                  send(e);
              }}
            />
            <button
              type="button"
              className="mic"
              onClick={() => voice()}
              disabled={busy}
              aria-label="Voice input"
            >
              <Mic size={21} />
            </button>
            <button
              className="send"
              disabled={busy || !value.trim()}
              aria-label="Send message"
            >
              {busy ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <ArrowUp size={23} strokeWidth={2.5} />
              )}
            </button>
          </>
        )}
      </form>
      <small className="voiceHelp">
        <label>
          <Languages size={15} />
          <select
            disabled={active}
            aria-label="Speech language"
            value={lang}
            onChange={(e) => {
              language(e.target.value);
              setHint("");
              setOfferBrowser(false);
            }}
          >
            <option value="en-IN">English</option>
            <option value="hi-IN">Hinglish</option>
          </select>
        </label>
        <span role="status">
          <ShieldCheck size={14} />
          {phase === "recording" || phase === "ready"
            ? "Transcribe sends this clip to Gemini. Choose × to discard."
            : phase === "browser"
              ? "Using browser dictation. Review the text before sending."
              : phase === "transcribing"
                ? "Gemini is converting your recording into an editable draft."
                : voiceError ||
                  hint ||
                  (lang === "hi-IN"
                    ? "Order se pehle Genie aapse poochega."
                    : "Genie always asks before placing an order.")}
        </span>
        {offerBrowser && !busy && (
          <button
            type="button"
            className="underline"
            onClick={() => voice(true)}
          >
            Use browser dictation
          </button>
        )}
      </small>
    </footer>
  );
}
