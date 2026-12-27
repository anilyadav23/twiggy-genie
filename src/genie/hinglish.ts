// Hindi speech recognition often returns Devanagari even for mixed-language orders.
// Only translate known food and command words. Unknown phrases never count as consent.
const words: Record<string, string> = {
  मुझे: "mujhe",
  एक: "ek",
  दो: "do",
  तीन: "teen",
  चार: "chaar",
  पांच: "paanch",
  पाँच: "paanch",
  सौ: "sau",
  तीस: "30",
  बीस: "20",
  पचास: "50",
  तीखा: "teekha",
  तीखी: "teekhi",
  तीखे: "teekhe",
  कम: "kam",
  ज्यादा: "zyada",
  ज़्यादा: "zyada",
  हल्का: "halka",
  मीठा: "meetha",
  कुछ: "kuch",
  शाकाहारी: "veg",
  वेज: "veg",
  वेजिटेरियन: "veg",
  नॉन: "non",
  जैन: "jain",
  खाना: "food",
  चाहिए: "chahiye",
  चाहिये: "chahiye",
  मूंगफली: "peanuts",
  मूँगफली: "peanuts",
  पीनट: "peanut",
  पीनट्स: "peanuts",
  एग: "egg",
  एग्स: "eggs",
  अंडा: "egg",
  अंडे: "egg",
  दूध: "milk",
  बिना: "bina",
  नहीं: "nahi",
  मत: "mat",
  डालना: "dalna",
  डालो: "daalo",
  से: "se",
  एलर्जी: "allergy",
  है: "hai",
  रुपये: "rupees",
  रुपए: "rupees",
  रुपया: "rupees",
  के: "ke",
  में: "mein",
  अंदर: "andar",
  तक: "tak",
  मिनट: "minutes",
  और: "aur",
  या: "ya",
  मसाला: "masala",
  डोसा: "dosa",
  दोसा: "dosa",
  पनीर: "paneer",
  बिरयानी: "biryani",
  इडली: "idli",
  चिकन: "chicken",
  दाल: "dal",
  चावल: "rice",
  पराठा: "paratha",
  नूडल्स: "noodles",
  चाइनीज: "chinese",
  चाइनीज़: "chinese",
  कार्ट: "cart",
  ऑर्डर: "order",
  आर्डर: "order",
  प्लेस: "place",
  करो: "karo",
  कर: "kar",
  मंगाओ: "mangwao",
  दिखाओ: "dikhao",
  बताओ: "batao",
  हटाओ: "hatao",
  इसको: "isko",
  इसे: "ise",
  पहला: "pehla",
  दूसरा: "dusra",
  तीसरा: "teesra",
  वाला: "wala",
  हाँ: "haan",
  हां: "haan",
  हा: "ha",
  हाँजी: "haanji",
  हांजी: "haanji",
  ठीक: "theek",
  दीजिए: "dijiye",
  दीजिये: "dijiye",
  करदो: "kardo",
  कन्फर्म: "confirm",
  जी: "ji",
  अभी: "abhi",
  कहाँ: "kahan",
  कहां: "kahan",
  मेरा: "mera",
  क्या: "kya",
  खाऊं: "khau",
  खाऊँ: "khaun",
  बारिश: "baarish",
  पिछली: "pichli",
  बार: "baar",
  नाश्ता: "breakfast",
  सुझाव: "suggest",
  मौसम: "weather",
  कैंसिल: "cancel",
  रद्द: "cancel",
};
const numbers: Record<string, string> = {
  ek: "1",
  do: "2",
  teen: "3",
  chaar: "4",
  char: "4",
  paanch: "5",
  panch: "5",
};
export function romanize(text: string) {
  return text
    .toLowerCase()
    .replace(/[०-९]/g, (n) => String(n.charCodeAt(0) - 0x966))
    .replace(/[अ-हक़-य़][\u0900-\u0963]*/gu, (w) => words[w] ?? w)
    .replace(/[।॥]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
export const isHinglish = (s: string) =>
  /[\u0900-\u097f]|\b(mujhe|chahiye|chahie|karo|karna|k[ae]?r ?(?:do|dijiye)|kar dena|bina|wala|wali|mein|nahi|nahin|haa?n?(?:ji)?|th[e]?ik hai|theek hai|dikhao|dikha do|batao|mangwao|mangao|lao|de do|bhejo|kuch|teekha|tikha|teekhi|kam|hatao|hata do|nikaal do|kya|kahan|kaha|pehla|dusra|teesra|andar|tak|rupaye|moongfali|shakahari|badlo|badal do|ki jagah)\b/i.test(
    s,
  );

// Match a complete reply, never a substring or a fuzzy match. Keep questions,
// negations and conditions intact. "do" can also mean the quantity two.
const simpleYes =
  /^(?:yes|yeah|yep|yup|sure|ok|okay|(?:ji )?haa?n?(?: ?ji)?|theek hai|thik hai|bilkul)$/;
const doIt = /^(?:k[ae]?r ?(?:do|dijiye|dijie)|karo)$/;
const checkoutAction =
  /^(?:(?:order(?: place)?|confirm|place) (?:k[ae]?r ?(?:do|dijiye|dijie)|karo)|place (?:it|the order|my order|order)|confirm(?: the order)?|go ahead)$/;

function affirmative(s: string) {
  const reply = s.replace(/, */g, " ").replace(/^please | please$/g, "");
  if (simpleYes.test(reply) || doIt.test(reply)) return "yes";
  // "Yes, place it" can only address checkout. Never reinterpret it as
  // agreement to change a search or choose a suggestion.
  const action = reply.replace(
    /^(?:yes|yeah|ok|okay|(?:ji )?haa?n?(?: ?ji)?) (?:please )?/,
    "",
  );
  if (doIt.test(action)) return "yes";
  if (checkoutAction.test(action)) return "confirm";
}

export function command(text: string) {
  const s = romanize(text)
    .replace(/[!.]+$/g, "")
    .trim();
  const answer = affirmative(s);
  if (answer) return answer;
  if (
    /^(abhi )?(nahi|nahin|(order )?mat (karo|karna|k[ae]?r ?do)|rehne do|ruk jao)$/.test(
      s,
    )
  )
    return "no";
  if (/^(mera )?order (kaha[n]? hai|track karo|status batao)$/.test(s))
    return "track";
  if (/^(mera )?order cancel (karo|kar do)$/.test(s)) return "cancel my order";
  if (/^cart (khali|khaali|clear) (karo|kar do)$/.test(s)) return "clear cart";
  if (/^(mera )?cart dikhao$/.test(s)) return "view cart";
  if (
    /^(mera )?(order |cart )?(review|preview|checkout)( karo| dikhao)?$/.test(s)
  )
    return "preview";
  const choice = s.match(
    /^(pehla|pahla|dusra|doosra|teesra|tisra)( wala| wali)?( add karo| kar do)?$/,
  )?.[1];
  if (choice)
    return choice.startsWith("p")
      ? "first"
      : choice.startsWith("d")
        ? "second"
        : "third";
  return s;
}

// Keep the editable draft literal. Interpret spoken budgets and times only
// when parsing a submitted request, never inside the transcription service.
const hundreds: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const tens: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const compound =
  /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](one|two|three|four|five|six|seven|eight|nine))?\b/g;
export function foodRequest(text: string) {
  let s = romanize(text)
    .replace(
      /\b(make it|make that|change it to|set it to|order|add) (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen),?\s+(?:sorry|actually|i mean|rather),?\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen)\b/g,
      "$1 $2",
    )
    .replace(compound, (_, t, n) => String(tens[t]! + (n ? hundreds[n]! : 0)))
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten) hundred(?: (?:and )?(\d{2})\b(?!\s*min))?\b/g,
      (_, n, t) => String(hundreds[n]! * 100 + Number(t ?? 0)),
    )
    .replace(/\bis ko\b/g, "isko");
  if (
    !isHinglish(text) &&
    !/\b(ek|teen|chaar|paanch|halka|teekhe|tikhi|doodh|anda|sau)\b/.test(s)
  )
    return s;
  s = s
    .replace(
      /\b(ek|do|teen|chaar|char|paanch|panch) sau\b/g,
      (_, n) => numbers[n] + "00",
    )
    .replace(/\b(tees|tis) min/g, "30 min")
    .replace(/\b(?:moong|mung) ?(?:pha?li|fali)\b/g, "peanut")
    .replace(/\b(?:doodh|dudh)\b/g, "milk")
    .replace(/\b(?:anda|ande)\b/g, "egg")
    .replace(/\baur\b/g, "and")
    .replace(/\bya\b/g, "or")
    .replace(
      /\b(ke bina|nahi[n]?|mat (?:dalna|daalna|daalo|dalo)|se allergy)\b/g,
      "nahi",
    )
    .replace(
      /\b(kam (?:t[e]?ikhi?|teekha|teekhi|teekhe|spicy|mirch)|halka|halki)\b/g,
      "mild",
    )
    .replace(
      /\b(?:teekha|teekhi|teekhe|tikha|tikhi|chatpata|masaledar)\b/g,
      "spicy",
    )
    .replace(/\b(?:rupaye|rupay|rupai|rupaiye)\b/g, "rupees")
    .replace(
      /(?:₹\s*)?(\d+)\s*(?:rupees|rs)?\s*se kam\b(?:\s+(?:mein|me)\b)?/g,
      "under $1",
    )
    .replace(
      /(?:₹\s*)?(\d+)\s*(?:rupees|rs)?\s*(?:ke andar|tak|mein|me)\b/g,
      "within $1",
    );
  const count = s.match(
    /^(?:(?:ise|isko|quantity|usko) )?(ek|do|teen|chaar|char|paanch|panch|\d{1,2}) (?:kar do|karo|kar dena)$/,
  )?.[1];
  if (count) return "make it " + (numbers[count] ?? count);
  if (/\b(?:hatao|hata do|nikaal do)\b/.test(s)) return "remove " + s;
  if (/\b(?:ki jagah|ko badlo|badal do|replace karo)\b/.test(s))
    return (
      "swap " +
      s
        .replace(/\b(?:ki jagah|ko badlo|badal do|replace karo)\b/, "for")
        .replace(/\bmild\b/, "less spicy")
    );
  if (/^(?:isko |ise |thoda )?mild (?:karo|kar do)$/.test(s))
    return "swap for less spicy";
  const browse = /\b(dikhao|batao|suggest|options|dikha do)\b/.test(s);
  const add =
    /\b(mujhe|chahiye|chahie|order|add|lao|mangwao|mangao|bhejo|daalo|de do)\b/.test(
      s,
    );
  s = s
    .replace(
      /\b(?:mujhe|chahiye|chahie|order|add|lao|mangwao|mangao|bhejo|daalo|de do|kar do|karo|kar dena)\b/g,
      " ",
    )
    .trim();
  s = s.replace(
    /\b(ek|do|teen|chaar|char|paanch|panch)\b/g,
    (_, n) => numbers[n]!,
  );
  return (browse ? "show me " : add ? "order " : "") + s;
}
