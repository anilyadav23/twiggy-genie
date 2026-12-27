import type { Entry } from "./api.js";

type Reading = "english" | "hindi" | "roman";
type Voice = Pick<SpeechSynthesisVoice, "lang" | "localService">;

// A Hindi voice can read Devanagari naturally. On devices with only English
// voices, use pronounceable Roman Hindi instead of dropping Hindi words.
export function selectVoice<T extends Voice>(voices: T[], lang: string) {
  const hi = lang === "hi-IN";
  const locale = (v: T) => v.lang.toLowerCase().replaceAll("_", "-");
  const find = (tag: string) => {
    const matches = voices.filter(
      (v) => locale(v) === tag || locale(v).startsWith(tag + "-"),
    );
    return matches.find((v) => v.localService) ?? matches[0];
  };
  const hindi = hi ? (find("hi-in") ?? find("hi")) : undefined;
  const voice = hindi ?? find("en-in") ?? find("en");
  const reading: Reading = hindi ? "hindi" : hi ? "roman" : "english";
  return { voice, reading, lang: voice?.lang.replaceAll("_", "-") ?? "en-IN" };
}

function hinglishReply(e: Entry, stale: boolean, hindi: boolean) {
  const say = (native: string, roman: string) => (hindi ? native : roman);
  const money = (amount: number) => amount + say(" रुपये", " rupay");
  const eta = (minutes: number | null) =>
    minutes == null
      ? ""
      : say(
          ` डिलीवरी करीब ${minutes} मिनट में।`,
          ` Delivery kareeb ${minutes} minutes mein.`,
        );
  const a = e.approval;
  if (a) {
    if (stale)
      return say(
        "पहले कार्ट दोबारा चेक कीजिए।",
        "Pehle cart dobara check keejiye.",
      );
    const items = a.items
      .map(({ dish, quantity }) => quantity + " " + dish.name)
      .join(say(", और ", ", aur "));
    const prompt = a.extra
      ? say(
          "रकम दो हज़ार रुपये से ज़्यादा है। क्या आप दोबारा कन्फ़र्म करेंगे?",
          "Total 2000 rupay se zyaada hai. Please dobara confirm karein.",
        )
      : say("क्या मैं ऑर्डर प्लेस कर दूँ?", "Kya main order place kar doon?");
    return (
      a.restaurant +
      say(" से, ", " se, ") +
      items +
      ". " +
      say("कुल ", "Total ") +
      money(a.total) +
      "." +
      eta(a.etaMinutes) +
      " " +
      prompt
    );
  }
  if (e.offers?.length) {
    const count = e.quantity ?? 1;
    const options = e.offers
      .map(
        ({ dish, reason }, index) =>
          say("ऑप्शन ", "Option ") +
          (index + 1) +
          ". " +
          (count > 1 ? count + " " : "") +
          dish.name +
          ", " +
          money(dish.price * count) +
          "." +
          eta(dish.etaMinutes) +
          (reason ? " " + reason + "." : ""),
      )
      .join(" ");
    return (
      options +
      " " +
      (e.offers.length === 1
        ? say(
            "कार्ट में डालने के लिए ऐड दबाइए।",
            "Cart mein daalne ke liye Add dabaaiye.",
          )
        : say("कौन सा कार्ट में डालूँ?", "Kaun sa cart mein daaloon?"))
    );
  }
  if (e.order) {
    const status = {
      PLACED: say("आपका ऑर्डर प्लेस हो गया है।", "Aapka order place ho gaya hai."),
      ACCEPTED: say(
        "रेस्टोरेंट ने आपका ऑर्डर स्वीकार कर लिया है।",
        "Restaurant ne aapka order accept kar liya hai.",
      ),
      PREPARING: say("आपका खाना बन रहा है।", "Aapka khaana ban raha hai."),
      OUT_FOR_DELIVERY: say(
        "आपका ऑर्डर रास्ते में है।",
        "Aapka order raaste mein hai.",
      ),
      DELIVERED: say("आपका ऑर्डर पहुँच गया है।", "Aapka order pahunch gaya hai."),
      CANCELLED: say(
        "आपका ऑर्डर कैंसल हो गया है।",
        "Aapka order cancel ho gaya hai.",
      ),
    };
    return e.order.restaurant.name + ". " + status[e.order.status];
  }
  const total = e.text.match(/^Your cart totals ₹(\d+)\.$/)?.[1];
  if (total)
    return (
      say("आपके कार्ट का टोटल ", "Aapke cart ka total ") +
      money(Number(total)) +
      say(" है।", " hai.")
    );
  if (/^(?:Cart ab khaali hai|Your cart is empty(?: now)?)\.$/.test(e.text))
    return say("आपका कार्ट खाली है।", "Aapka cart khaali hai.");
  if (
    e.text === "Theek hai, order place nahi hua." ||
    e.text === "Okay, I haven’t placed an order."
  )
    return say("ठीक है। ऑर्डर प्लेस नहीं हुआ।", "Theek hai. Order place naheen hua.");
  if (
    e.text === "Pehle apna cart review kijiye." ||
    e.text.startsWith("There’s no active preview")
  )
    return say("पहले अपना कार्ट चेक कीजिए।", "Pehle apna cart check keejiye.");
  if (
    e.text === "Aapko kaunsi dish ya cuisine chahiye?" ||
    e.text === "What kind of dish or cuisine are you in the mood for?"
  )
    return say("आप क्या खाना चाहेंगे?", "Aap kya khaana chaahenge?");
  return e.text.replace(/₹([\d,]+)/g, say("$1 रुपये", "$1 rupay"));
}

export function spokenReply(
  e: Entry,
  stale = false,
  reading: Reading = "english",
) {
  if (reading !== "english")
    return hinglishReply(e, stale, reading === "hindi");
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
      (a.etaMinutes == null ? "" : a.etaMinutes + " minutes. ") +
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
  entry: Entry,
  stale: boolean,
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
    const selected = selectVoice(synth.getVoices(), lang);
    const text = spokenReply(entry, stale, selected.reading);
    const utterance = new SpeechSynthesisUtterance(
      text.replace(/₹([\d,]+)/g, "$1 rupees"),
    );
    utterance.lang = selected.lang;
    if (selected.voice) utterance.voice = selected.voice;
    if (lang === "hi-IN") utterance.rate = 0.93;
    utterance.onend = done;
    utterance.onerror = (e) =>
      e.error === "interrupted" || e.error === "canceled" ? done() : onError();
    synth.speak(utterance);
  } catch {
    onError();
  }
}
