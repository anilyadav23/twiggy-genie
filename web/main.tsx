import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChevronDown,
  MapPin,
  ReceiptText,
  ShoppingBag,
  UserRound,
  SquarePen,
  Sparkles,
} from "lucide-react";
import {
  api,
  defaults,
  events,
  getToken,
  setToken,
  type Entry,
  type Profile,
  type Snapshot,
} from "./api";
import { Basket, Modal, type Panel, type Send } from "./panels";
import { Brand, Welcome } from "./visuals";
import { Composer, Message } from "./chat";
import { Guest } from "./group";
import { speak } from "./voice";
import type { Cart, Order } from "../src/genie/protocol";
import "./style.css";

function App() {
  const [profile, userSet] = useState<Profile>();
  const [panel, show] = useState<Panel>(null);
  const [entries, set] = useState<Entry[]>([]);
  const [busy, loading] = useState(false);
  const [notice, warn] = useState("");
  const [mode, modeSet] = useState("");
  const [canTranscribe, allowTranscription] = useState(false);
  const [cart, setCart] = useState<Cart>();
  const [groupUntil, sharing] = useState<string | null>(null);
  const [orders, history] = useState<Snapshot["orders"]>([]);
  const [live, update] = useState<Record<string, Order>>({});
  const [watch, follow] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const sequence = useRef(0);
  const [lang, language] = useState("en-IN");
  const [playing, play] = useState("");
  const [voiceError, voiceWarn] = useState("");
  const pendingRead = useRef(false);
  const player = useRef(0);
  function quiet() {
    player.current++;
    window.speechSynthesis?.cancel();
    play("");
    voiceWarn("");
  }
  function listen(entry: Entry) {
    quiet();
    if (playing === entry.id) return;
    const id = player.current;
    play(entry.id);
    const done = () => {
      if (player.current === id) play("");
    };
    speak(
      entry.order
        ? { ...entry, order: live[entry.order.orderId] ?? entry.order }
        : entry,
      !!entry.approval &&
        (entry.id !== entries.at(-1)?.id ||
          entry.approval.version !== cart?.version ||
          Date.parse(entry.approval.expiresAt) <= Date.now()),
      lang,
      done,
      () => {
        if (player.current === id) {
          done();
          voiceWarn(
            "Speech playback unavailable. Try another voice or browser.",
          );
        }
      },
    );
  }
  useEffect(() => {
    if (!busy && pendingRead.current && entries.length) {
      pendingRead.current = false;
      listen(entries.at(-1)!);
    }
  }, [busy, entries]);
  useEffect(() => {
    // Ask the browser to load its voice list before the first reply.
    window.speechSynthesis?.getVoices();
    return () => window.speechSynthesis?.cancel();
  }, []);
  const id = () => crypto.randomUUID();
  async function refresh() {
    const version = ++sequence.current;
    const state = await api<Snapshot>("genie/state");
    if (version !== sequence.current) return;
    setCart(state.cart);
    sharing(state.groupUntil);
    history(state.orders);
    modeSet((m) => m || state.mode);
    allowTranscription(state.voiceTranscription);
  }
  async function start() {
    try {
      if (!getToken()) {
        try {
          setToken(
            (await api<{ token: string }>("eval/token", defaults)).token,
          );
        } catch {
          show("login");
          return;
        }
      }
      const profile = await api<Profile>("profile");
      userSet(profile);
      await refresh();
    } catch (e) {
      if (!getToken()) show("login");
      warn((e as Error).message);
    }
  }
  useEffect(() => {
    void start();
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape")
        show((current) => (current && !getToken() ? "login" : null));
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, []);
  useEffect(() => {
    if (!profile) return;
    const sync = () => {
      if (!lock.current && !document.hidden)
        void refresh().catch((e) => warn(e.message));
    };
    const timer = setInterval(sync, groupUntil ? 4000 : 15000);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [profile, groupUntil]);
  useEffect(() => {
    if (!watch) return;
    const controller = new AbortController();
    void events(
      "orders/" + watch + "/stream",
      undefined,
      controller.signal,
      (event) => {
        if (event.type === "order") {
          update((prev) => ({ ...prev, [watch]: event.order }));
          if (["CANCELLED", "DELIVERED"].includes(event.order.status))
            follow("");
        }
        if (event.type === "error") warn(event.message);
      },
    ).catch((error) => {
      if (!controller.signal.aborted) warn(error.message);
    });
    return () => controller.abort();
  }, [watch]);
  useEffect(() => {
    const view = scroll.current;
    if (!view) return;
    // Keep the reason and city weather visible above a tall list of picks.
    const reply = entries.at(-1)?.offers?.some((o) => o.reason)
      ? view.querySelector("article:last-child .reply")
      : null;
    if (reply) {
      view.scrollTop +=
        reply.getBoundingClientRect().top -
        view.getBoundingClientRect().top -
        8;
    } else view.scrollTop = view.scrollHeight;
  }, [entries, busy]);
  const send: Send = async (turn, label) => {
    if (lock.current || !profile) return;
    quiet();
    show(null);
    warn("");
    loading(true);
    lock.current = true;
    sequence.current++;
    const key = id();
    const entry: Entry = { id: key, question: label, text: "", tools: [] };
    set((prev) => [...prev.slice(-39), entry]);
    const patch = (changes: Partial<Entry>) =>
      set((prev) => prev.map((v) => (v.id === key ? { ...v, ...changes } : v)));
    try {
      await events("chat", turn, new AbortController().signal, (event) => {
        switch (event.type) {
          case "text":
            set((prev) =>
              prev.map((v) =>
                v.id === key ? { ...v, text: v.text + event.text } : v,
              ),
            );
            break;
          case "tool":
            set((prev) =>
              prev.map((v) =>
                v.id === key
                  ? {
                      ...v,
                      tools: [
                        ...v.tools.filter((t) => t.index !== event.index),
                        event,
                      ],
                    }
                  : v,
              ),
            );
            break;
          case "cart":
            setCart(event.cart);
            break;
          case "offers":
            patch({
              offers: event.offers,
              context: event.context,
              quantity: event.quantity,
            });
            break;
          case "alternatives":
            patch({ alternatives: event.prompt });
            break;
          case "approval":
            patch({ approval: event.approval });
            break;
          case "order":
            patch({ order: event.order });
            update((prev) => ({ ...prev, [event.order.orderId]: event.order }));
            follow(event.order.orderId);
            break;
          case "mode":
            modeSet(event.mode);
            break;
          case "error":
            patch({ text: event.message, error: true });
        }
      });
    } catch (e) {
      patch({ text: (e as Error).message, error: true });
    } finally {
      lock.current = false;
      loading(false);
      void refresh().catch((e) => warn(e.message));
    }
  };
  const text = (s: string) =>
    send(
      { kind: "text", message: s, nonce: entries.at(-1)?.approval?.nonce },
      s,
    );
  const count = cart?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0;
  const active = profile ?? {
    ...defaults,
    isEval: true,
    email: null,
    address: null,
  };
  return (
    <div className="shell">
      <header>
        <div className="head">
          <Brand />
          <span className="separator" />
          <span className="genieLabel">
            <Sparkles fill="currentColor" size={17} /> Genie
          </span>
          <button
            className="location"
            disabled={!profile}
            onClick={() => show("profile")}
          >
            <MapPin size={18} />
            {active.city}
            <ChevronDown size={15} />
          </button>
          <span className="separator rightSep" />
          <button
            title="Your orders"
            disabled={busy || !profile}
            className="orders"
            onClick={() => {
              void refresh().catch((e) => warn(e.message));
              show("orders");
            }}
          >
            <ReceiptText size={19} />
            <span>Orders</span>
          </button>
          <button
            className="profile"
            title="Account and preferences"
            aria-label="Account and preferences"
            disabled={!profile}
            onClick={() => show("profile")}
          >
            <UserRound size={19} />
          </button>
          <button
            className="mobile mobileCart"
            aria-label="View cart"
            disabled={!profile}
            onClick={() => show("cart")}
          >
            <ShoppingBag size={20} />
            <span>{count}</span>
          </button>
        </div>
      </header>
      <div className="workspace">
        <main>
          <div className="flow">
            {entries.length > 0 && (
              <div className="conversationTop">
                <span>
                  {mode === "gemini"
                    ? "Gemini"
                    : mode === "fallback"
                      ? "Local mode · Gemini unavailable"
                      : "Local mode"}
                </span>
                <button
                  disabled={busy}
                  onClick={async () => {
                    quiet();
                    loading(true);
                    lock.current = true;
                    try {
                      await api("genie/reset", {});
                      set([]);
                    } catch (error) {
                      warn((error as Error).message);
                    } finally {
                      lock.current = false;
                      loading(false);
                    }
                  }}
                >
                  <SquarePen size={15} />
                  New chat
                </button>
              </div>
            )}
            <div className="thread" ref={scroll}>
              {!entries.length ? (
                <Welcome send={text} disabled={!profile} />
              ) : (
                <div className="messages" aria-live="polite">
                  {entries.map((e, i) => (
                    <Message
                      key={e.id}
                      entry={e}
                      playing={playing === e.id}
                      listen={() => listen(e)}
                      outdated={
                        !!e.approval && e.approval.version !== cart?.version
                      }
                      send={send}
                      last={i === entries.length - 1}
                      busy={busy}
                      live={e.order ? live[e.order.orderId] : undefined}
                    />
                  ))}
                </div>
              )}
            </div>
            {notice && (
              <p className="error text-center">
                {notice}{" "}
                <button onClick={() => location.reload()}>Reload</button>
              </p>
            )}
            <Composer
              canTranscribe={canTranscribe}
              interruptVoice={!!panel || !!playing}
              lang={lang}
              language={(v) => {
                quiet();
                language(v);
              }}
              voiceError={voiceError}
              quiet={quiet}
              submit={(value, spoken) => {
                pendingRead.current = spoken;
                text(value);
              }}
              busy={busy || !profile}
            />
          </div>
        </main>
        {panel === "cart" && (
          <button
            aria-label="Dismiss"
            className="mobile shade"
            onClick={() => show(null)}
          />
        )}
        <aside className={panel === "cart" ? "opened" : ""}>
          <Basket
            send={send}
            cart={cart}
            until={groupUntil}
            change={(until) => {
              sequence.current++;
              sharing(until);
            }}
            panel={show}
            profile={active}
            busy={busy || !profile}
            close={() => show(null)}
          />
        </aside>
      </div>
      {panel && panel !== "cart" && (
        <Modal
          view={panel}
          key={panel}
          profile={active}
          orders={orders}
          panel={(v) => show(!profile && !v ? "login" : v)}
          track={(orderId) =>
            void send({ kind: "track", orderId }, "Track this order")
          }
          update={(u) => {
            userSet(u);
            show(null);
            set([]);
            void refresh().catch((e) => warn(e.message));
          }}
        />
      )}
    </div>
  );
}
function Root() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return hash.startsWith("#join=") ? (
    <Guest key={hash} invite={hash.slice(6)} />
  ) : (
    <App />
  );
}
createRoot(document.getElementById("root")!).render(<Root />);
