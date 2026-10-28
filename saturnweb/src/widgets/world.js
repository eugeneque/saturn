// Данные виджетов «Мир»: погода (Open-Meteo, без ключа), курсы ЦБ и биткоин, новости, «Система».
// Аналог Data/Weather.swift, Rates.swift, News.swift, SystemStats.swift.
import { useEffect, useState } from '../../vendor/preact-htm.js';
import { api, store } from '../api.js';

function shared(load, ttl) {
  const s = { value: null, error: null, at: 0, loading: false, listeners: new Set() };
  s.refresh = async (force) => {
    if (s.loading || (!force && Date.now() - s.at < ttl)) return;
    s.loading = true;
    try { s.value = await load(); s.error = null; s.at = Date.now(); } catch (e) { s.error = e.message; }
    s.loading = false;
    s.listeners.forEach((fn) => fn({}));
  };
  s.use = () => {
    const [, set] = useState(0);
    useEffect(() => { s.listeners.add(set); s.refresh(); const t = setInterval(() => s.refresh(), ttl); return () => { s.listeners.delete(set); clearInterval(t); }; }, []);
    return s;
  };
  return s;
}

// MARK: - Погода

export const MOSCOW = { name: 'Москва', region: 'Россия', latitude: 55.752, longitude: 37.6178 };
export const weatherPlace = () => store.get('saturn.weather.place', MOSCOW);

export const weather = shared(async () => {
  const p = weatherPlace();
  const q = new URLSearchParams({
    latitude: p.latitude, longitude: p.longitude,
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,is_day',
    hourly: 'temperature_2m,weather_code,precipitation_probability', daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset',
    timezone: 'auto', forecast_days: '6', wind_speed_unit: 'ms', timeformat: 'unixtime',
  });
  const r = await (await fetch('https://api.open-meteo.com/v1/forecast?' + q)).json();
  const now = Date.now() / 1000 - 3600;
  const c = r.current;
  return {
    temp: c.temperature_2m, feels: c.apparent_temperature, code: c.weather_code, isDay: !!c.is_day, wind: c.wind_speed_10m, humidity: c.relative_humidity_2m,
    hours: r.hourly.time.map((t, i) => ({ t: t * 1000, temp: r.hourly.temperature_2m[i], code: r.hourly.weather_code[i] ?? 0, rain: r.hourly.precipitation_probability[i] ?? 0 })).filter((h) => h.t / 1000 > now && h.temp != null),
    days: r.daily.time.map((t, i) => ({ t: t * 1000, min: r.daily.temperature_2m_min[i], max: r.daily.temperature_2m_max[i], code: r.daily.weather_code[i] ?? 0 })),
    sunrise: r.daily.sunrise[0] * 1000, sunset: r.daily.sunset[0] * 1000,
  };
}, 20 * 60_000);

export function chooseWeather(p) { store.set('saturn.weather.place', p); weather.refresh(true); }

export async function searchPlaces(q) {
  const r = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=8&language=ru&name=${encodeURIComponent(q)}`)).json();
  return (r.results || []).map((x) => ({ name: x.name, region: [x.admin1, x.country].filter(Boolean).join(', '), latitude: x.latitude, longitude: x.longitude }));
}

export function locate() {
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(async (pos) => {
    const { latitude, longitude } = pos.coords;
    let name = 'Здесь';
    try {
      const r = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&accept-language=ru&lat=${latitude}&lon=${longitude}`)).json();
      name = r.address?.city || r.address?.town || r.address?.village || name;
    } catch { /* без названия */ }
    resolve({ name, region: '', latitude, longitude, here: true });
  }, () => reject(new Error('Геопозиция недоступна')), { timeout: 10000 }));
}

export const WEATHER = {
  0: ['Ясно', 'sun', 'moon-star'], 1: ['Преимущественно ясно', 'cloud-sun', 'cloud-moon'], 2: ['Переменная облачность', 'cloud-sun', 'cloud-moon'], 3: ['Пасмурно', 'cloud'],
  45: ['Туман', 'cloud-fog'], 48: ['Туман', 'cloud-fog'], 51: ['Морось', 'cloud-drizzle'], 53: ['Морось', 'cloud-drizzle'], 55: ['Морось', 'cloud-drizzle'],
  56: ['Ледяная морось', 'cloud-drizzle'], 57: ['Ледяная морось', 'cloud-drizzle'], 61: ['Небольшой дождь', 'cloud-rain'], 63: ['Дождь', 'cloud-rain'],
  65: ['Сильный дождь', 'cloud-rain-wind'], 66: ['Ледяной дождь', 'cloud-hail'], 67: ['Ледяной дождь', 'cloud-hail'], 71: ['Небольшой снег', 'cloud-snow'],
  73: ['Снег', 'cloud-snow'], 75: ['Сильный снег', 'snowflake'], 77: ['Снежная крупа', 'cloud-snow'], 80: ['Ливень', 'cloud-rain'], 81: ['Ливень', 'cloud-rain'],
  82: ['Сильный ливень', 'cloud-rain-wind'], 85: ['Снегопад', 'cloud-snow'], 86: ['Снегопад', 'cloud-snow'], 95: ['Гроза', 'cloud-lightning'], 96: ['Гроза с градом', 'cloud-lightning'], 99: ['Гроза с градом', 'cloud-lightning'],
};
export const weatherTitle = (c) => (WEATHER[c] || ['—'])[0];
export const weatherIcon = (c, day = true) => { const w = WEATHER[c] || [0, 'cloud']; return !day && w[2] ? w[2] : w[1]; };
export const degrees = (t) => `${Math.round(t)}°`;
export function tempColor(t) {
  return t < -10 ? '#7FB8FF' : t < 0 ? '#5AC8FA' : t < 10 ? '#63E6BE' : t < 18 ? '#B5E06A' : t < 26 ? '#FFD23F' : t < 32 ? '#FF9F0A' : '#FF453A';
}
/** Небо за карточкой — по погоде и времени суток. */
export function sky(f) {
  if (!f) return 'linear-gradient(180deg,#2A3A5A,#16171C)';
  if (!f.isDay) return 'linear-gradient(180deg,#0B1530,#1B2547 70%,#16171C)';
  if (f.code >= 61) return 'linear-gradient(180deg,#3B4A5E,#5D6C80)';
  if (f.code >= 3) return 'linear-gradient(180deg,#58708F,#8296AE)';
  return 'linear-gradient(180deg,#2E7CD6,#5AA8EE)';
}

// MARK: - Курсы

export const RATES = { USD: ['Доллар', '$'], EUR: ['Евро', '€'], CNY: ['Юань', '¥'], GBP: ['Фунт', '£'], TRY: ['Лира', '₺'] };
const proxied = (url) => api('/v1/w/proxy?url=' + encodeURIComponent(url));

export const rates = shared(async () => {
  const [cbr, btc, btcY] = await Promise.all([
    proxied('https://www.cbr-xml-daily.ru/daily_json.js'),
    proxied('https://api.coinbase.com/v2/prices/BTC-USD/spot').catch(() => null),
    proxied(`https://api.coinbase.com/v2/prices/BTC-USD/spot?date=${new Date(Date.now() - 86400000).toISOString().slice(0, 10)}`).catch(() => null),
  ]);
  const list = Object.keys(RATES).map((code) => { const v = cbr.Valute[code]; return v && { code, name: RATES[code][0], value: v.Value / v.Nominal, previous: v.Previous / v.Nominal }; }).filter(Boolean);
  const b = btc && +btc.data.amount, by = btcY && +btcY.data.amount;
  return { list, date: cbr.Date, btc: b ? { value: b, previous: by || b } : null };
}, 30 * 60_000);

// MARK: - Новости

export const news = shared(async () => {
  const off = new Set(store.get('saturn.news.disabled', []));
  const ids = ['ria', 'tass', 'interfax', 'rbc', 'kommersant', 'vedomosti', 'lenta', 'meduza', 'nyt', 'wsj', 'npr', 'cnbc', 'bloomberg', 'abc', 'cbs', 'fox'].filter((x) => !off.has(x));
  return api('/v1/w/news?sources=' + ids.join(','));
}, 15 * 60_000);

// MARK: - Система (то, что браузер вообще может сказать об устройстве)

export const system = shared(async () => {
  const battery = navigator.getBattery ? await navigator.getBattery().catch(() => null) : null;
  const storage = navigator.storage?.estimate ? await navigator.storage.estimate().catch(() => null) : null;
  const mem = performance.memory;
  // Нагрузка: насколько опаздывает таймер — грубая, но честная оценка занятости вкладки.
  const t0 = performance.now();
  await new Promise((r) => setTimeout(r, 50));
  const lag = Math.max(0, performance.now() - t0 - 50);
  return {
    battery: battery ? { level: battery.level, charging: battery.charging } : null,
    memory: mem ? { used: mem.usedJSHeapSize, total: mem.jsHeapSizeLimit } : null,
    deviceMemory: navigator.deviceMemory || null,
    cores: navigator.hardwareConcurrency || null,
    storage: storage ? { used: storage.usage, total: storage.quota } : null,
    load: Math.min(1, lag / 50),
    online: navigator.onLine,
    connection: navigator.connection?.effectiveType || null,
  };
}, 15_000);
