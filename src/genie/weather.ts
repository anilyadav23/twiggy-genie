import { z } from "zod";
import type { Weather } from "./protocol.js";
import { centers } from "../commerce/rules.js";
import type { City } from "../generated/prisma/client.js";

const temperature = z.number().min(-50).max(65);
const response = z.object({
  current: z.object({
    time: z.int(),
    temperature_2m: temperature,
    precipitation: z.number().nonnegative(),
  }),
});
const forecast = z.object({
  properties: z.object({
    timeseries: z.array(
      z.object({
        time: z.iso.datetime(),
        data: z.object({
          instant: z.object({
            details: z.object({ air_temperature: temperature }),
          }),
          next_1_hours: z
            .object({
              details: z.object({
                precipitation_amount: z.number().nonnegative(),
              }),
            })
            .optional(),
        }),
      }),
    ),
  }),
});
type Forecast = z.infer<typeof forecast>["properties"]["timeseries"];
const userAgent = "TwiggyGenie/1.0 https://github.com/anilyadav23/twiggy-genie";

// Keep the six city lookups separate. Concurrent requests share an in-flight call.
export function weatherReader(send: typeof fetch = fetch, now = Date.now) {
  const cache = new Map<
    City,
    { until: number; result: Promise<Weather | null> }
  >();
  const forecasts = new Map<
    City,
    { until: number; modified: string | null; hours: Forecast }
  >();
  async function hourly(city: City): Promise<Weather> {
    let saved = forecasts.get(city);
    if (!saved || saved.until <= now()) {
      const [lat, lon] = centers[city];
      const url = new URL(
        "https://api.met.no/weatherapi/locationforecast/2.0/compact",
      );
      url.search = new URLSearchParams({
        lat: lat.toFixed(4),
        lon: lon.toFixed(4),
      }).toString();
      const res = await send(url, {
        headers: {
          "User-Agent": userAgent,
          ...(saved?.modified ? { "If-Modified-Since": saved.modified } : {}),
        },
        redirect: "error",
        signal: AbortSignal.timeout(2500),
      });
      const until = Math.max(
        now() + 15 * 60_000,
        Date.parse(res.headers.get("expires") ?? "") || 0,
      );
      if (res.status === 304 && saved) saved.until = until;
      else {
        if (!res.ok) throw Error("Forecast HTTP " + res.status);
        const { properties } = forecast.parse(await res.json());
        saved = {
          until,
          modified: res.headers.get("last-modified"),
          hours: properties.timeseries,
        };
        forecasts.set(city, saved);
      }
    }
    const hour = saved.hours.find((entry) => {
      const age = now() - Date.parse(entry.time);
      return age >= 0 && age < 3600_000;
    });
    if (!hour?.data.next_1_hours) throw Error("No current forecast");
    return {
      source: "MET Norway",
      temperature: hour.data.instant.details.air_temperature,
      rainy: hour.data.next_1_hours.details.precipitation_amount > 0,
    };
  }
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
      headers: { "User-Agent": userAgent },
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) throw Error("Weather HTTP " + res.status);
    const { current } = response.parse(await res.json());
    if (Math.abs(now() - current.time * 1000) > 45 * 60_000)
      throw Error("Stale weather");
    return {
      source: "Open-Meteo",
      temperature: current.temperature_2m,
      rainy: current.precipitation > 0,
    };
  }
  return (city: City) => {
    const previous = cache.get(city);
    if (previous && previous.until > now()) return previous.result;
    const entry = {
      until: Math.min(
        now() + 15 * 60_000,
        (Math.floor(now() / 3600000) + 1) * 3600000,
      ),
      result: lookup(city)
        .catch((error: unknown) => {
          if (process.env.NODE_ENV === "production")
            console.warn(
              "Weather lookup failed, trying MET Norway",
              error instanceof Error && /^Weather HTTP \d+$/.test(error.message)
                ? error.message
                : "Unavailable reading",
            );
          return hourly(city);
        })
        .catch(() => {
          if (process.env.NODE_ENV === "production")
            console.warn(
              "Weather forecast unavailable, using mealtime and history",
            );
          entry.until = now() + 2 * 60_000;
          return null;
        }),
    };
    cache.set(city, entry);
    return entry.result;
  };
}
export const cityWeather = weatherReader();
