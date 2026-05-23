/**
 * PWA espejo de la app Android — Zitácuaro + Open-Meteo
 */
const ZITACUARO = {
  name: 'Zitácuaro',
  region: 'Michoacán',
  country: 'México',
  latitude: 19.4361,
  longitude: -100.3573,
};

const API_BASE = 'https://api.open-meteo.com/v1/forecast';
const CURRENT_PARAMS =
  'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,uv_index,wind_speed_10m';
const DAILY_PARAMS = 'temperature_2m_max,temperature_2m_min,sunrise,sunset';

const STORAGE_ACTIVITIES = 'pinned_activities';
const STORAGE_VULNERABILITIES = 'pinned_vulnerabilities';

const $ = (id) => document.getElementById(id);

let weatherData = null;
let activeTab = 'current';
let suitabilityTarget = null;
let alertIntervalId = null;

const ALERT_INTERVAL_MS = 30 * 60 * 1000; // Igual que WorkManager en Android

// ─── Estados de viabilidad (igual que Android) ───────────────────────────────
const ViabilityStatus = {
  VIABLE: { label: 'VIABLE', color: '#2E7D32', bg: 'rgba(46,125,50,0.18)' },
  NO_TAN_VIABLE: { label: 'NO TAN VIABLE', color: '#F9A825', bg: 'rgba(249,168,37,0.18)' },
  NO_RECOMENDADO: { label: 'NO RECOMENDADO', color: '#C62828', bg: 'rgba(198,40,40,0.18)' },
};

// ─── Actividades y vulnerabilidades ─────────────────────────────────────────
const ACTIVITIES = [
  { id: 'walk', name: 'Caminar', emoji: '🚶' },
  { id: 'run', name: 'Correr', emoji: '🏃' },
  { id: 'ball_indoor', name: 'Deportes con balón (techado)', emoji: '⚽' },
  { id: 'ball_outdoor', name: 'Deportes con balón (no techado)', emoji: '⚽' },
  { id: 'swim', name: 'Natación', emoji: '🏊' },
  { id: 'hiking', name: 'Alpinismo', emoji: '🥾' },
  { id: 'bike', name: 'Ciclismo', emoji: '🚴' },
  { id: 'kayak', name: 'Kayak', emoji: '🛶' },
  { id: 'gym', name: 'Entrenamiento funcional', emoji: '🏋️' },
  { id: 'skate', name: 'Skate', emoji: '🛹' },
  { id: 'roller', name: 'Patinaje', emoji: '⛸️' },
  { id: 'ice_skate', name: 'Patinaje sobre hielo', emoji: '🧊' },
];

const VULNERABILITIES = [
  { id: 'light', name: 'Sensibilidad lumínica y radiación', emoji: '☀️' },
  { id: 'thermal', name: 'Intolerancia térmica', emoji: '🌡️' },
  { id: 'cold_humid', name: 'Sensibilidad al frío y humedad', emoji: '💧' },
  { id: 'resp', name: 'Limitantes respiratorias (asma y alergias)', emoji: '🌬️' },
  { id: 'autism', name: 'Trastorno del espectro autista (altos estímulos)', emoji: '🧠' },
  { id: 'mobility', name: 'Barreras de movilidad y accesibilidad', emoji: '♿' },
];

// ─── Persistencia (equivalente a PinnedItemsStorage) ────────────────────────
function getPinned(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || '[]'));
  } catch {
    return new Set();
  }
}

function savePinned(key, set) {
  localStorage.setItem(key, JSON.stringify([...set]));
}

function togglePinned(key, id) {
  const set = getPinned(key);
  if (set.has(id)) set.delete(id);
  else set.add(id);
  savePinned(key, set);
  onPinnedItemsChanged();
  return set;
}

function countPinnedItems() {
  return getPinned(STORAGE_ACTIVITIES).size + getPinned(STORAGE_VULNERABILITIES).size;
}

async function syncPinnedForAlerts() {
  return WeatherAlerts.syncPinnedFromStorage(
    () => getPinned(STORAGE_ACTIVITIES),
    () => getPinned(STORAGE_VULNERABILITIES)
  );
}

async function runWeatherAlerts() {
  if (!weatherData?.current) return;
  const { activities, vulnerabilities } = await syncPinnedForAlerts();
  if (!WeatherAlerts.hasPinnedItems(activities, vulnerabilities)) {
    updateNotifBanner();
    return;
  }
  await WeatherAlerts.runChecksWithCurrent(weatherData.current, activities, vulnerabilities);
}

function updateNotifBanner() {
  const banner = $('notif-banner');
  if (!banner) return;
  const dismissed = sessionStorage.getItem('notif_banner_dismissed') === '1';
  const hasPinned = countPinnedItems() > 0;
  const perm = WeatherAlerts.getPermission();
  banner.classList.toggle('hidden', !hasPinned || perm === 'granted' || dismissed);
}

async function onEnableNotifications() {
  const perm = await WeatherAlerts.requestPermission();
  updateNotifBanner();
  if (perm === 'granted') {
    await WeatherAlerts.scheduleBackgroundChecks();
    await WeatherAlerts.triggerBackgroundSync();
    await runWeatherAlerts();
  }
}

function onPinnedItemsChanged() {
  syncPinnedForAlerts();
  updateNotifBanner();
  runWeatherAlerts();
  if (countPinnedItems() > 0 && WeatherAlerts.getPermission() === 'default') {
    updateNotifBanner();
  }
}

async function initAlertSystem() {
  if (!('serviceWorker' in navigator)) return;

  try {
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    await WeatherAlerts.scheduleBackgroundChecks();
    await WeatherAlerts.triggerBackgroundSync();
  } catch {
    /* sin service worker */
  }

  if (alertIntervalId) clearInterval(alertIntervalId);
  alertIntervalId = setInterval(runWeatherAlerts, ALERT_INTERVAL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      runWeatherAlerts();
      WeatherAlerts.triggerBackgroundSync();
    }
  });
}

// ─── Evaluación — misma lógica que WeatherScreen.kt ─────────────────────────
function normalizeCurrent(apiCurrent) {
  return {
    temperature: apiCurrent.temperature_2m,
    humidity: apiCurrent.relative_humidity_2m,
    feelsLike: apiCurrent.apparent_temperature,
    precipitation: apiCurrent.precipitation,
    weatherCode: apiCurrent.weather_code,
    uvIndex: apiCurrent.uv_index ?? 0,
    windSpeed: apiCurrent.wind_speed_10m,
  };
}

function evaluateActivity(activity, current) {
  const hot = current.temperature >= 30;
  const veryHot = current.temperature >= 35;
  const heavyRain = current.precipitation >= 2.0;
  const rain = current.precipitation > 0.1;
  const windy = current.windSpeed >= 35.0;
  const strongUv = current.uvIndex >= 7.0;

  switch (activity) {
    case 'swim':
      if (heavyRain || windy)
        return advice(ViabilityStatus.NO_RECOMENDADO, 'Se recomienda no realizar esta actividad en este momento.');
      return advice(ViabilityStatus.VIABLE);
    case 'hiking':
    case 'kayak':
    case 'ball_outdoor':
    case 'bike':
    case 'skate':
    case 'roller':
    case 'ice_skate':
      if (heavyRain || windy)
        return advice(ViabilityStatus.NO_RECOMENDADO, 'Se recomienda no realizar esta actividad en este momento.');
      if (hot || strongUv || rain)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Usar bloqueador, hidratarse y esperar a que seque la lluvia.');
      return advice(ViabilityStatus.VIABLE);
    case 'run':
    case 'walk':
      if (heavyRain || veryHot)
        return advice(ViabilityStatus.NO_RECOMENDADO, 'Se recomienda no realizar esta actividad en este momento.');
      if (hot || strongUv)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Usar bloqueador y reducir intensidad por calor.');
      return advice(ViabilityStatus.VIABLE);
    case 'ball_indoor':
    case 'gym':
      if (veryHot)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Mantener buena ventilación e hidratación.');
      return advice(ViabilityStatus.VIABLE);
    default:
      return advice(ViabilityStatus.VIABLE);
  }
}

function evaluateVulnerability(vulnerability, current) {
  const hot = current.temperature >= 30;
  const cold = current.temperature <= 10;
  const rain = current.precipitation > 0.1;
  const heavyRain = current.precipitation >= 2.0;
  const strongUv = current.uvIndex >= 7.0;
  const veryStrongUv = current.uvIndex >= 10.0;
  const windy = current.windSpeed >= 35.0;

  switch (vulnerability) {
    case 'light':
      if (veryStrongUv)
        return advice(ViabilityStatus.NO_RECOMENDADO, 'Se recomienda no exponerse al sol en este momento.');
      if (strongUv)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Usar bloqueador, lentes oscuros y gorra.');
      return advice(ViabilityStatus.VIABLE);
    case 'thermal':
      if (hot || cold)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Evitar cambios bruscos de temperatura e hidratarse.');
      return advice(ViabilityStatus.VIABLE);
    case 'cold_humid':
      if (heavyRain)
        return advice(ViabilityStatus.NO_RECOMENDADO, 'Se recomienda no realizar exposición prolongada en este momento.');
      if (rain || cold)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Usar ropa térmica e impermeable.');
      return advice(ViabilityStatus.VIABLE);
    case 'resp':
      if (windy && rain)
        return advice(ViabilityStatus.NO_RECOMENDADO, 'Se recomienda no exponerse al exterior en este momento.');
      if (windy)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Usar cubrebocas y llevar inhalador/medicación.');
      return advice(ViabilityStatus.VIABLE);
    case 'autism':
      if (windy || heavyRain)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Buscar entorno tranquilo y reducir estímulos.');
      return advice(ViabilityStatus.VIABLE);
    case 'mobility':
      if (rain)
        return advice(ViabilityStatus.NO_TAN_VIABLE, 'Verificar rutas accesibles y superficies secas.');
      return advice(ViabilityStatus.VIABLE);
    default:
      return advice(ViabilityStatus.VIABLE);
  }
}

function advice(status, recommendation = null) {
  return { status, recommendation };
}

function suitabilityPercent(target, maxTemp, minTemp) {
  let heatScore;
  if (maxTemp >= 38) heatScore = 20;
  else if (maxTemp >= 35) heatScore = 40;
  else if (maxTemp >= 32) heatScore = 50;
  else if (maxTemp >= 29) heatScore = 60;
  else if (maxTemp >= 26) heatScore = 80;
  else heatScore = 100;

  let coldPenalty;
  if (minTemp <= 3) coldPenalty = 40;
  else if (minTemp <= 7) coldPenalty = 20;
  else if (minTemp <= 10) coldPenalty = 10;
  else coldPenalty = 0;

  let score = heatScore - coldPenalty;
  if (target.kind === 'vulnerability') score -= 10;
  if (['run', 'hiking', 'resp'].includes(target.id)) score -= 10;

  const allowed = [100, 80, 60, 50, 40, 20];
  return allowed.reduce((best, v) =>
    Math.abs(v - score) < Math.abs(best - score) ? v : best
  );
}

function suitabilityColor(percent) {
  if (percent === 100 || percent === 80) return '#2E7D32';
  if (percent === 60 || percent === 50) return '#F9A825';
  return '#C62828';
}

function dayNameFromIso(iso) {
  try {
    const d = new Date(iso + 'T12:00:00');
    const name = new Intl.DateTimeFormat('es-MX', { weekday: 'long' }).format(d);
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return iso;
  }
}

// ─── Utilidades UI ───────────────────────────────────────────────────────────
function weatherCodeDescription(code) {
  const map = {
    0: 'Despejado', 1: 'Mayormente despejado', 2: 'Parcialmente nublado', 3: 'Nublado',
    45: 'Niebla', 48: 'Niebla con escarcha', 51: 'Llovizna ligera', 53: 'Llovizna moderada',
    55: 'Llovizna densa', 56: 'Llovizna helada ligera', 57: 'Llovizna helada densa',
    61: 'Lluvia ligera', 63: 'Lluvia moderada', 65: 'Lluvia fuerte',
    66: 'Lluvia helada ligera', 67: 'Lluvia helada fuerte',
    71: 'Nieve ligera', 73: 'Nieve moderada', 75: 'Nieve fuerte', 77: 'Granizo',
    80: 'Chubascos ligeros', 81: 'Chubascos moderados', 82: 'Chubascos violentos',
    85: 'Chubascos de nieve ligeros', 86: 'Chubascos de nieve fuertes',
    95: 'Tormenta', 96: 'Tormenta con granizo ligero', 99: 'Tormenta con granizo fuerte',
  };
  return map[code] ?? 'Desconocido';
}

function formatDateTime(date) {
  return new Intl.DateTimeFormat('es-MX', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(date);
}

function formatTime(isoTime) {
  if (!isoTime) return '—';
  try {
    const timePart = isoTime.includes('T') ? isoTime.split('T')[1] : isoTime;
    const [h, m] = timePart.split(':');
    return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
  } catch {
    return isoTime;
  }
}

function formatTimeAddMinutes(isoTime, minutes) {
  if (!isoTime) return '—';
  try {
    const timePart = isoTime.includes('T') ? isoTime.split('T')[1] : isoTime;
    const [h, m] = timePart.split(':').map(Number);
    const total = h * 60 + m + minutes;
    return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  } catch {
    return formatTime(isoTime);
  }
}

function formatDayLabel(isoDate) {
  try {
    const d = new Date(isoDate + 'T12:00:00');
    return new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric' }).format(d);
  } catch {
    return isoDate;
  }
}

function statusPillHtml(status) {
  return `<span class="inline-block rounded-lg border px-2.5 py-1 text-[10px] font-bold leading-tight"
    style="color:${status.color};background:${status.bg};border-color:${status.color}99">${status.label}</span>`;
}

function showLoading() {
  $('loading').classList.remove('hidden');
  $('error').classList.add('hidden');
  $('app').classList.add('hidden');
}

function showError(message) {
  $('loading').classList.add('hidden');
  $('error').classList.remove('hidden');
  $('app').classList.add('hidden');
  $('error-message').textContent = message;
}

function showApp() {
  $('loading').classList.add('hidden');
  $('error').classList.add('hidden');
  $('app').classList.remove('hidden');
}

// ─── Paneles / pestañas ──────────────────────────────────────────────────────
function setActiveTab(tab) {
  if (tab === activeTab && tab !== 'suitability') {
    activeTab = 'current';
    suitabilityTarget = null;
  } else if (tab !== 'suitability') {
    activeTab = tab;
    suitabilityTarget = null;
  } else {
    activeTab = 'suitability';
  }

  $('panel-current').classList.toggle('hidden', activeTab !== 'current');
  $('panel-forecast').classList.toggle('hidden', activeTab !== 'forecast');
  $('panel-activities').classList.toggle('hidden', activeTab !== 'activities');
  $('panel-vulnerabilities').classList.toggle('hidden', activeTab !== 'vulnerabilities');
  $('panel-suitability').classList.toggle('hidden', activeTab !== 'suitability');

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const t = btn.dataset.tab;
    const on = t === activeTab;
    btn.classList.toggle('ring-4', on);
    btn.classList.toggle('ring-white/50', on);
    btn.classList.toggle('opacity-100', on);
    btn.classList.toggle('opacity-90', !on);
  });
}

function openSuitability(id, name, kind) {
  suitabilityTarget = { id, name, kind };
  renderSuitability();
  setActiveTab('suitability');
}

// ─── API ─────────────────────────────────────────────────────────────────────
async function fetchWeather() {
  const url = new URL(API_BASE);
  url.searchParams.set('latitude', ZITACUARO.latitude);
  url.searchParams.set('longitude', ZITACUARO.longitude);
  url.searchParams.set('current', CURRENT_PARAMS);
  url.searchParams.set('daily', DAILY_PARAMS);
  url.searchParams.set('timezone', 'auto');

  const response = await fetch(url.toString());
  if (!response.ok) throw new Error(`Error del servidor (${response.status})`);
  return response.json();
}

// ─── Renderizado ─────────────────────────────────────────────────────────────
const icons = {
  sun: `<svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"/></svg>`,
  cloud: `<svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z"/></svg>`,
};

function detailCard(label, value, iconSvg, colorClass = 'text-brand-primary') {
  return `<article class="rounded-xl bg-white/90 p-3 shadow-sm ring-1 ring-slate-100">
    <div class="flex items-start gap-2">
      <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-50 ${colorClass}">${iconSvg}</div>
      <div class="min-w-0"><p class="text-xs text-slate-500">${label}</p>
      <p class="text-base font-bold text-slate-900">${value}</p></div>
    </div></article>`;
}

function renderAdviceCard(item, evaluation, pinned, storageKey, kind) {
  const isPinned = pinned.has(item.id);
  const bg = isPinned ? 'bg-blue-50/80' : 'bg-white/90';

  return `<article class="rounded-xl ${bg} p-3 shadow-sm ring-1 ring-slate-100 ${isPinned ? 'ring-2 ring-[#1E88E5]/40' : ''}">
    <div class="flex items-start gap-3">
      <span class="text-2xl" aria-hidden="true">${item.emoji}</span>
      <div class="min-w-0 flex-1">
        <div class="flex items-start justify-between gap-2">
          <p class="font-medium leading-snug ${isPinned ? 'text-[#1E88E5]' : 'text-slate-800'}">${item.name}</p>
          <div class="flex shrink-0 flex-col items-end gap-1">
            ${statusPillHtml(evaluation.status)}
            <div class="flex gap-0.5">
              <button type="button" class="pin-btn rounded-lg p-1.5 text-lg active:bg-slate-100"
                data-storage="${storageKey}" data-id="${item.id}" aria-label="${isPinned ? 'Desfijar' : 'Fijar'}">
                ${isPinned ? '🔖' : '📑'}
              </button>
              <button type="button" class="suitability-btn rounded-lg p-1.5 text-lg active:bg-slate-100"
                data-id="${item.id}" data-name="${item.name.replace(/"/g, '&quot;')}" data-kind="${kind}" aria-label="Idoneidad">
                📅
              </button>
            </div>
          </div>
        </div>
        ${evaluation.recommendation ? `<p class="mt-2 text-xs ${isPinned ? 'text-[#1E88E5]' : 'text-slate-500'}">${evaluation.recommendation}</p>` : ''}
      </div>
    </div>
  </article>`;
}

function renderActivitiesAndVulnerabilities(current) {
  const pinnedAct = getPinned(STORAGE_ACTIVITIES);
  const pinnedVul = getPinned(STORAGE_VULNERABILITIES);

  const sortedActivities = [...ACTIVITIES].sort((a, b) =>
    (pinnedAct.has(a.id) ? 0 : 1) - (pinnedAct.has(b.id) ? 0 : 1)
  );
  const sortedVul = [...VULNERABILITIES].sort((a, b) =>
    (pinnedVul.has(a.id) ? 0 : 1) - (pinnedVul.has(b.id) ? 0 : 1)
  );

  $('activities-list').innerHTML = sortedActivities
    .map((item) =>
      renderAdviceCard(
        item,
        evaluateActivity(item.id, current),
        pinnedAct,
        STORAGE_ACTIVITIES,
        'activity'
      )
    )
    .join('');

  $('vulnerabilities-list').innerHTML = sortedVul
    .map((item) =>
      renderAdviceCard(
        item,
        evaluateVulnerability(item.id, current),
        pinnedVul,
        STORAGE_VULNERABILITIES,
        'vulnerability'
      )
    )
    .join('');

  bindListButtons();
}

function renderSuitability() {
  if (!suitabilityTarget || !weatherData) return;
  const daily = weatherData.daily;
  const items = (daily.time ?? [])
    .map((date, i) => ({
      day: dayNameFromIso(date),
      percent: suitabilityPercent(
        suitabilityTarget,
        daily.temperature_2m_max[i],
        daily.temperature_2m_min[i]
      ),
    }))
    .slice(1, 5);

  $('suitability-content').innerHTML = `
    <h3 class="text-base font-bold text-slate-800">Idoneidad según pronóstico</h3>
    <p class="mt-1 text-sm text-slate-500">${suitabilityTarget.name}</p>
    <div class="mt-4 space-y-2">
      ${items.map((item) => `
        <div class="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
          <span class="font-semibold text-slate-700">${item.day}</span>
          <span class="font-bold" style="color:${suitabilityColor(item.percent)}">${item.percent}% Idóneo</span>
        </div>
      `).join('')}
    </div>
  `;
}

function bindListButtons() {
  document.querySelectorAll('.pin-btn').forEach((btn) => {
    btn.onclick = () => {
      togglePinned(btn.dataset.storage, btn.dataset.id);
      if (weatherData) {
        renderActivitiesAndVulnerabilities(normalizeCurrent(weatherData.current));
      }
    };
  });

  document.querySelectorAll('.suitability-btn').forEach((btn) => {
    btn.onclick = () => {
      openSuitability(btn.dataset.id, btn.dataset.name, btn.dataset.kind);
    };
  });
}

function renderWeather(data) {
  weatherData = data;
  const current = data.current;
  const daily = data.daily;
  const norm = normalizeCurrent(current);

  $('weather-desc').textContent = weatherCodeDescription(current.weather_code);
  $('temp').textContent = `${Math.round(current.temperature_2m)}°`;
  $('humidity').textContent = `${current.relative_humidity_2m}%`;
  $('wind').textContent = `${current.wind_speed_10m} km/h`;
  $('feels-like').textContent = `${Math.round(current.apparent_temperature)}°`;

  const uv = current.uv_index != null ? Math.round(current.uv_index) : '—';
  const tempMax = daily.temperature_2m_max?.[0] != null ? `${Math.round(daily.temperature_2m_max[0])}°` : '—';
  const tempMin = daily.temperature_2m_min?.[0] != null ? `${Math.round(daily.temperature_2m_min[0])}°` : '—';

  $('details-grid').innerHTML = [
    detailCard('Sensación térmica', `${Math.round(current.apparent_temperature)}°`, icons.sun),
    detailCard('Temp. máxima', tempMax, icons.sun, 'text-amber-500'),
    detailCard('Temp. mínima', tempMin, icons.sun, 'text-indigo-500'),
    detailCard('Precipitación', `${current.precipitation} mm`, icons.cloud, 'text-slate-600'),
    detailCard('Índice UV', String(uv), icons.sun, 'text-amber-600'),
    detailCard('Viento', `${current.wind_speed_10m} km/h`, icons.cloud, 'text-blue-600'),
    detailCard('Amanecer', formatTime(daily.sunrise?.[0]), icons.sun, 'text-orange-500'),
    detailCard('Atardecer', formatTime(daily.sunset?.[0]), icons.sun, 'text-orange-600'),
    detailCard('Anochecer', formatTimeAddMinutes(daily.sunset?.[0], 30), icons.sun, 'text-indigo-600'),
  ].join('');

  const days = (daily.time ?? []).slice(0, 5);
  $('forecast').innerHTML = `
    <p class="mb-3 text-sm font-semibold text-slate-700">Pronóstico de 5 días</p>
    ${days.map((date, i) => {
      const max = daily.temperature_2m_max?.[i];
      const min = daily.temperature_2m_min?.[i];
      return `<div class="flex items-center justify-between border-b border-slate-100 py-2 last:border-0">
        <span class="font-medium capitalize text-slate-700">${formatDayLabel(date)}</span>
        <div class="flex gap-3 text-sm">
          <span class="font-bold text-amber-600">${max != null ? Math.round(max) + '°' : '—'}</span>
          <span class="font-bold text-blue-600">${min != null ? Math.round(min) + '°' : '—'}</span>
        </div>
      </div>`;
    }).join('')}
    <div class="mt-3 flex gap-4 text-xs text-slate-500">
      <span><span class="inline-block h-2 w-2 rounded-full bg-amber-400"></span> Máxima</span>
      <span><span class="inline-block h-2 w-2 rounded-full bg-blue-500"></span> Mínima</span>
    </div>
  `;

  renderActivitiesAndVulnerabilities(norm);
  if (activeTab === 'suitability' && suitabilityTarget) renderSuitability();
  runWeatherAlerts();
  updateNotifBanner();
}

function startClock() {
  const tick = () => { $('datetime').textContent = formatDateTime(new Date()); };
  tick();
  setInterval(tick, 1000);
}

async function loadWeather() {
  showLoading();
  try {
    const data = await fetchWeather();
    renderWeather(data);
    showApp();
    setActiveTab(activeTab);
  } catch (err) {
    showError(err.message || 'Comprueba tu conexión a internet.');
  }
}

// ─── Eventos ─────────────────────────────────────────────────────────────────
$('refresh-btn').addEventListener('click', loadWeather);
$('retry-btn').addEventListener('click', loadWeather);

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
});

$('suitability-back').addEventListener('click', () => {
  const prev = suitabilityTarget?.kind === 'vulnerability' ? 'vulnerabilities' : 'activities';
  suitabilityTarget = null;
  setActiveTab(prev);
});

$('enable-notif-btn')?.addEventListener('click', onEnableNotifications);
$('dismiss-notif-banner')?.addEventListener('click', () => {
  sessionStorage.setItem('notif_banner_dismissed', '1');
  updateNotifBanner();
});

window.addEventListener('load', () => {
  initAlertSystem();
  syncPinnedForAlerts();
  updateNotifBanner();
});

startClock();
loadWeather();
