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
import type { Cart, Order } from "../src/genie/protocol";
import "./style.css";

function App() {
  const [profile, userSet] = useState<Profile>();
  const [panel, show] = useState<Panel>(null);
  const [entries, set] = useState<Entry[]>([]);
  const [busy, loading] = useState(false);
  const [notice, warn] = useState("");
  const [mode, modeSet] = useState("");
  const [cart, setCart] = useState<Cart>();
  const [orders, history] = useState<Snapshot["orders"]>([]);
  const [live, update] = useState<Record<string, Order>>({});
  const [watch, follow] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const sequence = useRef(0);
  const id = () => crypto.randomUUID();
  async function refresh() {
    const version = ++sequence.current;
    const state = await api<Snapshot>("genie/state");
    if (version !== sequence.current) return;
    setCart(state.cart);
    history(state.orders);
    modeSet((m) => m || state.mode);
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
      if (e.key === "Escape") show(getToken() ? null : "login");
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
    const timer = setInterval(sync, 15000);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [profile]);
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
    if (view) view.scrollTop = view.scrollHeight;
  }, [entries, busy]);
  const send: Send = async (turn, label) => {
    if (lock.current || !profile) return;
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
            patch({ offers: event.offers });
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
          <button className="location" onClick={() => show("profile")}>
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
            onClick={() => show("profile")}
          >
            <UserRound size={19} />
          </button>
          <button
            className="mobile mobileCart"
            aria-label="View cart"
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
                <button disabled={busy} onClick={() => set([])}>
                  <SquarePen size={15} />
                  New chat
                </button>
              </div>
            )}
            <div className="thread" ref={scroll}>
              {!entries.length ? (
                <Welcome send={text} />
              ) : (
                <div className="messages" aria-live="polite">
                  {entries.map((e, i) => (
                    <Message
                      key={e.id}
                      entry={e}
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
            <Composer submit={text} busy={busy || !profile} />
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
            panel={show}
            profile={active}
            busy={busy}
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
createRoot(document.getElementById("root")!).render(<App />);
