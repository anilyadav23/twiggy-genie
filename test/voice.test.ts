import assert from "node:assert/strict";
import { test } from "node:test";
import { evalUser, request, url } from "./helpers.js";
import {
  clipError,
  encodeWave,
  maxBytes,
  sampleRate,
} from "../src/genie/wave.js";
import {
  browserDictation,
  dictatedDraft,
  micError,
  recordClip,
} from "../web/dictation.js";
import { selectVoice, spokenReply } from "../web/voice.js";
import { checkedTranscript } from "../src/genie/transcription.js";

test("voice selection uses local Hindi, then Indian English, with pronounceable text when voices are missing", () => {
  const english = { lang: "en-US", localService: true };
  const indian = { lang: "en_IN", localService: true };
  const hindi = { lang: "hi_IN", localService: true };
  const remote = { lang: "hi-IN", localService: false };
  const voices = [english, indian, remote, hindi];
  const native = selectVoice(voices, "hi-IN");
  assert.equal(native.voice, hindi);
  assert.equal(native.lang, "hi-IN");
  assert.equal(native.reading, "hindi");
  const fallback = selectVoice([english, indian], "hi-IN");
  assert.equal(fallback.voice, indian);
  assert.equal(fallback.reading, "roman");
  assert.equal(selectVoice([], "hi-IN").reading, "roman");
  assert.equal(selectVoice(voices, "en-IN").reading, "english");
  const cart = {
    id: "cart",
    question: "",
    tools: [],
    text: "Your cart totals ₹272.",
  };
  assert.match(spokenReply(cart, false, native.reading), /272 रुपये/);
  assert.match(spokenReply(cart, false, fallback.reading), /272 rupay/);
  assert.equal(spokenReply(cart), cart.text);
});

const sample = encodeWave(new Float32Array(sampleRate).fill(0.1));
const silent = encodeWave(new Float32Array(sampleRate));

test("recording again replaces the previous clip and preserves typed or edited text", () => {
  const first = dictatedDraft("Order ", "one dosa");
  const second = dictatedDraft(first.draft, "two dosas", first);
  assert.equal(second.draft, "Order two dosas");
  const edited = dictatedDraft("Order two masala dosas", "under ₹500", second);
  assert.equal(edited.draft, "Order two masala dosas under ₹500");
  assert.equal(
    dictatedDraft(edited.draft, "under ₹400", edited).draft,
    "Order two masala dosas under ₹400",
  );
});

test("Hinglish keeps the actual words and rejects conflicting approvals or lost negatives", () => {
  for (const [original, transcript] of [
    ["हाँ, कर दो।", "Haan, kar do."],
    ["दो मसाला डोसा, बिना मूंगफली के।", "Do masala dosa, bina moongfali ke."],
    ["अभी नहीं", "Abhi nahi"],
    ["Isko kam spicy kar do", "Isko kam spicy kar do"],
  ] as const)
    assert.equal(checkedTranscript({ original, transcript }, true), transcript);
  assert.equal(
    checkedTranscript(
      { original: "One, sorry, two dosas", transcript: "Two dosas" },
      true,
    ),
    "One, sorry, two dosas",
  );
  for (const [original, transcript] of [
    ["हाँ?", "Haan"],
    ["हाँ, लेकिन रुको।", "Haan"],
    ["No, wait", "Yes, place it."],
    ["बिना पीनट और एग के", "bina peanut oil ke"],
    ["वेज डोसा", "non veg dosa"],
    ["[unclear] कर दो", "kar do"],
    ["हाँ", "Haan, cold drink kar do"],
    ["बिना मूंगफली के", "Moongfali ke"],
    ["", "ha"],
    ["कर दो", "[unclear]"],
  ])
    assert.equal(checkedTranscript({ original, transcript }, true), "");
});

test("voice encoder caps duration and rejects short, silent or malformed clips", () => {
  assert.equal(encodeWave(new Float32Array(sampleRate * 21)).length, maxBytes);
  assert.equal(clipError(sample), undefined);
  assert.match(clipError(silent)!, /No audio/);
  assert.match(clipError(encodeWave(new Float32Array(1000)))!, /short/);
  const wrongRate = sample.slice();
  wrongRate[24] = 0;
  assert.match(clipError(wrongRate)!, /Invalid/);
  assert.match(clipError(sample.subarray(1))!, /Invalid/);
});

test("transcription requires auth, validates audio before Gemini and never submits a turn", async (t) => {
  const { token } = await evalUser("veg");
  const state = () => request("/api/genie/state", 200, undefined, token);
  const key = process.env.GEMINI_API_KEY;
  t.after(() => {
    if (key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = key;
  });
  const original = globalThis.fetch;
  const calls: string[] = [];
  let transcript = "Yes, place the order";
  let status = 200;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string, init?: RequestInit) => {
      if (String(input).startsWith(url + "/")) return original(input, init);
      assert.equal(
        input,
        "https://generativelanguage.googleapis.com/v1beta/interactions",
      );
      calls.push(String(init?.body));
      return Response.json(
        {
          status: "completed",
          steps: [
            {
              type: "model_output",
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    ...(JSON.parse(String(init?.body)).response_format.schema
                      .properties.original
                      ? { original: transcript }
                      : {}),
                    transcript,
                  }),
                },
              ],
            },
          ],
        },
        { status },
      );
    },
  );
  const upload = (
    body = sample,
    lang = "hi-IN",
    type = "audio/wav",
    bearer = token,
  ) =>
    fetch(url + "/api/genie/transcribe?lang=" + lang, {
      method: "POST",
      body,
      headers: { "content-type": type, authorization: "Bearer " + bearer },
    });
  delete process.env.GEMINI_API_KEY;
  assert.equal((await state()).voiceTranscription, false);
  assert.equal((await upload()).status, 503);
  process.env.GEMINI_API_KEY = "unit-test-key";
  const before = await state();
  assert.equal(before.voiceTranscription, true);
  assert.equal(
    (await upload(sample, "en-IN", "audio/wav", "bogus")).status,
    401,
  );
  assert.equal((await upload(sample, "en-IN", "text/plain")).status, 415);
  assert.equal((await upload(sample, "bad")).status, 400);
  assert.equal((await upload(new Uint8Array(maxBytes + 1))).status, 413);
  assert.equal((await upload(sample.slice(0, 100))).status, 422);
  assert.equal((await upload(silent)).status, 422);
  assert.equal(calls.length, 0);
  const res = await upload();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { transcript });
  assert.equal(res.headers.get("cache-control"), "no-store");
  const payload = JSON.parse(calls[0]!);
  assert.equal(payload.store, false);
  assert.equal(payload.tools, undefined);
  assert.match(payload.input[0].text, /Hinglish/);
  assert.equal(payload.generation_config.temperature, 0);
  assert.deepEqual(payload.response_format.schema.required, [
    "original",
    "transcript",
  ]);
  assert.deepEqual(payload.input[1], {
    type: "audio",
    mime_type: "audio/wav",
    data: Buffer.from(sample).toString("base64"),
  });
  assert.deepEqual(await state(), before);
  assert.equal((await upload(sample, "en-IN")).status, 200);
  assert.match(JSON.parse(calls[1]!).input[0].text, /Indian English/);
  transcript = "";
  assert.equal((await upload()).status, 422);
  transcript = "a".repeat(801);
  assert.equal((await upload()).status, 502);
  status = 429;
  assert.equal((await upload()).status, 429);
  status = 503;
  const unavailable = await upload();
  assert.equal(unavailable.status, 503);
  assert.match((await unavailable.json()).error, /browser dictation/);
  assert.equal((await upload()).status, 429);
  assert.equal(calls.length, 6);
});

test("browser dictation combines segments and reports silent endings and permission failures", async (t) => {
  class SpeechRecognition {
    start() {}
    abort() {}
    stop() {
      this.onend();
    }
    onend() {}
    onresult(_event: { results: { transcript: string }[][] }) {}
    constructor() {
      current = this;
    }
  }
  let current!: SpeechRecognition;
  Object.defineProperty(globalThis, "window", {
    value: { SpeechRecognition },
    configurable: true,
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  const drafts: string[] = [];
  const start = () =>
    browserDictation(
      "en-IN",
      new AbortController().signal,
      () => {},
      (text) => drafts.push(text),
    );
  const listening = start();
  const segment = (transcript: string, isFinal = true) =>
    Object.assign([{ transcript }], { isFinal });
  current.onresult({ results: [segment("two dosas", false)] });
  current.onresult({
    results: [segment("two dosas"), segment(" without peanuts")],
  });
  current.stop();
  assert.equal(await listening, "two dosas without peanuts");
  assert.deepEqual(drafts, ["two dosas", "two dosas without peanuts"]);
  const incomplete = start();
  current.onresult({ results: [segment("Yes"), segment("but wait", false)] });
  current.stop();
  await assert.rejects(incomplete, /mid-sentence/);
  const empty = start();
  current.stop();
  await assert.rejects(empty, /ended without text/);
  assert.match(micError("NotAllowedError"), /access blocked/);
  assert.match(micError("no-speech"), /No speech/);
});

test("discard releases the microphone even if permission arrives late", async (t) => {
  let released = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [
            {
              stop() {
                released++;
              },
            },
          ],
        }),
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else Reflect.deleteProperty(globalThis, "navigator");
  });
  const controller = new AbortController();
  const recording = recordClip(controller.signal, () =>
    assert.fail("discarded recording started"),
  );
  controller.abort();
  await assert.rejects(recording, { name: "AbortError" });
  assert.equal(released, 1);
});
