import { z } from "zod";
import { centers } from "../commerce/rules.js";
import type { City } from "../generated/prisma/client.js";

const response = z.object({
  current: z.object({
    time: z.int(),
    temperature_2m: z.number().min(-50).max(65),
    precipitation: z.number().nonnegative(),
  }),
});
export type Weather = {
  temperature: number;
  rainy: boolean;
};

// Keep the six city lookups separate. Concurrent requests share an in-flight call.
export function weatherReader(send: typeof fetch = fetch, now = Date.now) {
  const cache = new Map<
    City,
    { until: number; result: Promise<Weather | null> }
  >();
  async function lookup(city: City): Promise<Weather> {
    const [latitude, longitude] = centers[city];
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: "temperature_2m,precipitation",
      timeformat: "unixtime",
    }).toString();
    const res = await send(url, {
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) throw Error("Weather unavailable");
    const { current } = response.parse(await res.json());
    if (Math.abs(now() - current.time * 1000) > 45 * 60_000)
      throw Error("Stale weather");
    return {
      temperature: current.temperature_2m,
      rainy: current.precipitation > 0,
    };
  }
  return (city: City) => {
    const previous = cache.get(city);
    if (previous && previous.until > now()) return previous.result;
    const entry = {
      until: now() + 15 * 60_000,
      result: lookup(city).catch(() => {
        entry.until = now() + 2 * 60_000;
        return null;
      }),
    };
    cache.set(city, entry);
    return entry.result;
  };
}
export const cityWeather = weatherReader();
