// Weather from Open-Meteo (https://open-meteo.com/en/docs). No key is needed for the free API;
// set OPEN_METEO_API_KEY to use the commercial endpoint instead.
import { isObject, asArray, asNumber, asString } from './types.ts';
import { localHour } from './time.ts';

export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export interface WeatherPoint {
  latitude: number;
  longitude: number;
  timeZone: string;
}

// WMO weather interpretation codes (Open-Meteo docs).
const WMO: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Freezing fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Heavy drizzle',
  56: 'Light freezing drizzle',
  57: 'Freezing drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  66: 'Light freezing rain',
  67: 'Freezing rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Light showers',
  81: 'Showers',
  82: 'Heavy showers',
  85: 'Light snow showers',
  86: 'Snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Severe thunderstorm with hail',
};
export const describeWeatherCode = (code: number | null): string =>
  code === null ? 'Unknown' : (WMO[code] ?? 'Unknown');

/** Forecasts go out 16 days. */
export const FORECAST_DAYS_LIMIT = 16;

export function buildForecastUrl(
  point: WeatherPoint,
  params: Record<string, string>,
  apiKey?: string,
): string {
  const base = apiKey
    ? 'https://customer-api.open-meteo.com/v1/forecast'
    : 'https://api.open-meteo.com/v1/forecast';
  const q = new URLSearchParams({
    latitude: point.latitude.toFixed(2),
    longitude: point.longitude.toFixed(2),
    timezone: point.timeZone,
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    ...params,
    ...(apiKey ? { apikey: apiKey } : {}),
  });
  return `${base}?${q.toString()}`;
}

async function getJson(fetchFn: FetchFn, url: string): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchFn(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Open-Meteo returned ${res.status}`);
    const json: unknown = await res.json();
    if (!isObject(json)) throw new Error('Open-Meteo sent an unexpected response');
    return json;
  } finally {
    clearTimeout(timer);
  }
}

const round = (n: number | null) => (n === null ? null : Math.round(n));

export interface CurrentWeather {
  now: {
    temperature_f: number | null;
    feels_like_f: number | null;
    conditions: string;
    humidity_percent: number | null;
    wind_mph: number | null;
    precipitation_in: number | null;
  };
  next_days: {
    date: string;
    conditions: string;
    high_f: number | null;
    low_f: number | null;
    precipitation_chance_percent: number | null;
  }[];
}

export async function currentWeather(
  fetchFn: FetchFn,
  point: WeatherPoint,
  apiKey?: string,
): Promise<CurrentWeather> {
  const json = await getJson(
    fetchFn,
    buildForecastUrl(
      point,
      {
        current:
          'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        forecast_days: '4',
      },
      apiKey,
    ),
  );
  const c = isObject(json.current) ? json.current : {};
  const d = isObject(json.daily) ? json.daily : {};
  const dates = asArray(d.time);
  return {
    now: {
      temperature_f: round(asNumber(c.temperature_2m)),
      feels_like_f: round(asNumber(c.apparent_temperature)),
      conditions: describeWeatherCode(asNumber(c.weather_code)),
      humidity_percent: round(asNumber(c.relative_humidity_2m)),
      wind_mph: round(asNumber(c.wind_speed_10m)),
      precipitation_in: asNumber(c.precipitation),
    },
    next_days: dates.map((date, i) => ({
      date: formatDay(asString(date) ?? ''),
      conditions: describeWeatherCode(asNumber(asArray(d.weather_code)[i])),
      high_f: round(asNumber(asArray(d.temperature_2m_max)[i])),
      low_f: round(asNumber(asArray(d.temperature_2m_min)[i])),
      precipitation_chance_percent: round(asNumber(asArray(d.precipitation_probability_max)[i])),
    })),
  };
}

function formatDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(d);
}

function formatHour(localIso: string): string {
  const h = Number(localIso.slice(11, 13));
  if (Number.isNaN(h)) return localIso;
  const suffix = h < 12 ? 'AM' : 'PM';
  return `${h % 12 === 0 ? 12 : h % 12} ${suffix}`;
}

export type EventWeather =
  | {
      available: true;
      hours: {
        time: string;
        temperature_f: number | null;
        feels_like_f: number | null;
        conditions: string;
        precipitation_chance_percent: number | null;
        wind_mph: number | null;
      }[];
    }
  | { available: false; reason: string };

/** Hourly weather for the hours an event runs (at most 8 hours shown). */
export async function eventWeather(
  fetchFn: FetchFn,
  point: WeatherPoint,
  startsAt: string,
  endsAt: string,
  now: Date,
  apiKey?: string,
): Promise<EventWeather> {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (end.getTime() <= now.getTime()) {
    return { available: false, reason: 'The event has already ended.' };
  }
  const limit = now.getTime() + (FORECAST_DAYS_LIMIT - 1) * 86400000;
  if (start.getTime() > limit) {
    return {
      available: false,
      reason: `The forecast only covers the next ${FORECAST_DAYS_LIMIT} days. Ask again closer to the date.`,
    };
  }
  const from = new Date(Math.max(start.getTime(), now.getTime()));
  const to = new Date(Math.min(end.getTime(), from.getTime() + 7 * 3600000));
  const json = await getJson(
    fetchFn,
    buildForecastUrl(
      point,
      {
        hourly:
          'temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m',
        start_hour: localHour(from, point.timeZone),
        end_hour: localHour(to, point.timeZone),
      },
      apiKey,
    ),
  );
  const h = isObject(json.hourly) ? json.hourly : {};
  const times = asArray(h.time);
  return {
    available: true,
    hours: times.slice(0, 8).map((t, i) => ({
      time: formatHour(asString(t) ?? ''),
      temperature_f: round(asNumber(asArray(h.temperature_2m)[i])),
      feels_like_f: round(asNumber(asArray(h.apparent_temperature)[i])),
      conditions: describeWeatherCode(asNumber(asArray(h.weather_code)[i])),
      precipitation_chance_percent: round(asNumber(asArray(h.precipitation_probability)[i])),
      wind_mph: round(asNumber(asArray(h.wind_speed_10m)[i])),
    })),
  };
}
