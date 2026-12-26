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
} from "lucide-react";
import type { Entry } from "./api";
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
type Speech = {
  lang: string;
  abort: () => void;
  start: () => void;
  stop: () => void;
  onresult: (e: { results: { transcript: string }[][] }) => void;
  onerror: () => void;
  onend: () => void;
};
type SpeechWindow = {
  webkitSpeechRecognition?: new () => Speech;
  SpeechRecognition?: new () => Speech;
};
export function Composer({
  lang,
  language,
  voiceError,
  quiet,
  submit,
  busy,
}: {
  submit: (s: string, spoken: boolean) => void;
  lang: string;
  language: (s: string) => void;
  voiceError: string;
  quiet: () => void;
  busy: boolean;
}) {
  const [value, setValue] = useState("");
  const [hint, setHint] = useState("");
  const [recording, setRecording] = useState(false);
  const speech = useRef<Speech | null>(null);
  const dictated = useRef(false);
  useEffect(
    () => () => {
      speech.current?.abort();
    },
    [],
  );
  function voice() {
    if (recording) {
      speech.current?.stop();
      return;
    }
    const w = window as SpeechWindow;
    quiet();
    const Constructor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Constructor) {
      setHint(
        "Voice input is unavailable in this browser. You can type your request.",
      );
      return;
    }
    const rec = new Constructor();
    rec.lang = lang;
    speech.current = rec;
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript?.trim();
      if (!transcript || speech.current !== rec) return;
      setValue(transcript);
      dictated.current = true;
      setHint("Check what I heard, then send. I’ll read the reply aloud.");
    };
    rec.onerror = () =>
      setHint(
        "Couldn’t hear you. Check your microphone permissions or type instead.",
      );
    rec.onend = () => {
      if (speech.current === rec) {
        speech.current = null;
        setRecording(false);
      }
    };
    try {
      rec.start();
      setRecording(true);
      setHint("");
    } catch {
      setHint("Microphone unavailable. Please type instead.");
    }
  }
  function send(e: FormEvent) {
    e.preventDefault();
    if (!value.trim() || busy || recording) return;
    submit(value.trim(), dictated.current);
    dictated.current = false;
    setValue("");
    setHint("");
  }
  return (
    <footer>
      <form className="composer" onSubmit={send}>
        <textarea
          rows={1}
          maxLength={800}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (!e.target.value) dictated.current = false;
            setHint("");
          }}
          aria-label="Message Genie"
          placeholder={
            recording
              ? "Listening…"
              : lang === "hi-IN"
                ? "Kuch teekha dikhao, ₹300 ke andar…"
                : "Ask Genie in English or Hinglish…"
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing)
              send(e);
          }}
        />
        <button
          type="button"
          className={"mic " + (recording ? "recording" : "")}
          onClick={voice}
          disabled={busy}
          aria-label={recording ? "Stop listening" : "Voice input"}
        >
          <Mic size={21} />
        </button>
        <button
          className="send"
          disabled={busy || recording || !value.trim()}
          aria-label="Send message"
        >
          {busy ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <ArrowUp size={23} strokeWidth={2.5} />
          )}
        </button>
      </form>
      <small className="voiceHelp">
        <label>
          <Languages size={15} />
          <select
            disabled={recording}
            aria-label="Speech language"
            value={lang}
            onChange={(e) => {
              language(e.target.value);
              setHint("");
            }}
          >
            <option value="en-IN">English</option>
            <option value="hi-IN">Hinglish</option>
          </select>
        </label>
        <span role="status">
          <ShieldCheck size={14} />
          {voiceError ||
            hint ||
            (lang === "hi-IN"
              ? "Order se pehle Genie aapse poochega."
              : "Genie always asks before placing an order.")}
        </span>
      </small>
    </footer>
  );
}
