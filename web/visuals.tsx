import React from "react";
import { ArrowUpRight, Clock3, Wallet, Sparkles, History } from "lucide-react";
import { mealAt } from "../src/genie/meal";
export function Brand() {
  return (
    <div className="brand">
      <svg
        width="36"
        height="38"
        viewBox="0 0 40 42"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M18 13C7 14 5 6 5 3c9 0 13 3 13 10M20 13C20 4 27 1 35 1c0 7-6 13-15 12" />
        <path d="M2 18Q2 15 6 15h28q4 0 4 3c0 12-11 21-18 23C11 38 2 30 2 18" />
        <path
          d="M12 23c2 9 14 9 16 0"
          stroke="white"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
      twiggy
    </div>
  );
}
export function EmptyBag() {
  return (
    <svg
      className="bag-art"
      viewBox="0 0 180 150"
      fill="none"
      aria-hidden="true"
    >
      <ellipse cx="91" cy="134" rx="53" ry="6" fill="#dcebe6" />
      <g strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4">
        <g transform="rotate(6 90 82)" stroke="#51977f">
          <path d="M53 43h70l14 82-24 5H45Z" fill="#a6deca" />
          <path d="M54 43h69l-8 10H56Z" fill="#80c7ae" />
          <path d="M48 50h69l-2 82H41Z" fill="#dcf5e9" />
          <path d="M64 56v-14a17 17 0 0 1 34 0v14" strokeWidth="4" />
          <path d="M61 56h6m28 0h6m15 74 10-10 10 5m-10-5-3-42" />
          <path
            d="M66 84v4m27-4v4m-19 6c2 6 10 6 12 0"
            stroke="#3f826d"
            strokeWidth="4"
          />
          <path d="M58 93h5m33 0h5" stroke="#87ceb4" strokeWidth="4" />
        </g>
        <path
          d="M28 46q0 10-10 11 10 1 10 11 1-10 11-11-10-1-11-11Z"
          fill="#f8d579"
          stroke="#f1c35c"
        />
        <path
          d="M141 18q1 13 12 14-11 1-12 13-1-12-12-13 11-1 12-14Z"
          fill="#f7ce6c"
          stroke="#f3c052"
        />
        <path
          d="m39 32-6-7m125 49 7-4m-10 14 7 3M47 22l-2-8"
          stroke="#88c4b1"
        />
      </g>
    </svg>
  );
}
const dishes = [
  ["Something spicy", "Show me spicy paneer"],
  ["A light bite", "Find me a light South Indian breakfast"],
  ["Something sweet", "Show me desserts"],
];
export function Welcome({
  send,
  disabled,
}: {
  send: (s: string) => void;
  disabled: boolean;
}) {
  const meal = mealAt();
  return (
    <div className="welcome">
      <img
        className="hero"
        src="/genie.png"
        alt="Genie, a mint-green chef waving hello"
      />
      <h1>
        What are you <em>craving?</em>
      </h1>
      <p>
        I'm Genie, your personal food assistant. Tell me what you’re in the mood
        for.
      </p>
      <div className="ideas">
        {dishes.map(([label, prompt], i) => (
          <button
            key={label}
            disabled={disabled}
            onClick={() => send(prompt!)}
            className="idea"
          >
            <div className={"food photo" + i} />
            <span>
              {label}
              <ArrowUpRight size={18} />
            </span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap justify-center gap-2.5 quick">
        <button
          className="mealPick"
          disabled={disabled}
          onClick={() => send("Suggest something for me right now")}
        >
          <Sparkles size={16} />
          {meal[0]!.toUpperCase() + meal.slice(1)} picks
        </button>
        <button disabled={disabled} onClick={() => send("Show me my usual")}>
          <History size={16} /> My usual
        </button>
        <button
          disabled={disabled}
          onClick={() => send("Show me something under ₹250")}
        >
          <Wallet size={16} />
          Under ₹250
        </button>
        <button
          disabled={disabled}
          onClick={() => send("Find a meal in 30 minutes")}
        >
          <Clock3 size={16} />
          In 30 minutes
        </button>
      </div>
    </div>
  );
}
