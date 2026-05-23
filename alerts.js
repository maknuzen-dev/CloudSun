/**
 * Alertas de clima — lógica compartida entre app.js y sw.js (como WeatherAlertsWorker)
 */
(function (global) {
  const ZITACUARO = { latitude: 19.4361, longitude: -100.3573 };
  const API_BASE = 'https://api.open-meteo.com/v1/forecast';
  const CURRENT_PARAMS =
    'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,uv_index,wind_speed_10m';
  const NOTIFICATION_ICON =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 96'%3E%3Crect fill='%231565C0' width='96' height='96' rx='18'/%3E%3Ctext x='48' y='60' font-size='44' text-anchor='middle' fill='white'%3E%E2%98%80%3C/text%3E%3C/svg%3E";

  const DB_NAME = 'clima-alerts-db';
  const DB_VERSION = 1;
  const STORE = 'prefs';
  const PINNED_KEY = 'pinned';

  const ViabilityStatus = {
    VIABLE: { label: 'VIABLE' },
    NO_TAN_VIABLE: { label: 'NO TAN VIABLE' },
    NO_RECOMENDADO: { label: 'NO RECOMENDADO' },
  };

  function advice(status, recommendation = null) {
    return { status, recommendation };
  }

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

  function activityNameById(id) {
    const map = {
      walk: 'Caminar', run: 'Correr',
      ball_indoor: 'Deportes con balón (techado)',
      ball_outdoor: 'Deportes con balón (no techado)',
      swim: 'Natación', hiking: 'Alpinismo', bike: 'Ciclismo', kayak: 'Kayak',
      gym: 'Entrenamiento funcional', skate: 'Skate', roller: 'Patinaje',
      ice_skate: 'Patinaje sobre hielo',
    };
    return map[id] ?? id;
  }

  function vulnerabilityNameById(id) {
    const map = {
      light: 'Sensibilidad lumínica y radiación',
      thermal: 'Intolerancia térmica',
      cold_humid: 'Sensibilidad al frío y humedad',
      resp: 'Limitantes respiratorias (asma y alergias)',
      autism: 'Trastorno del espectro autista',
      mobility: 'Barreras de movilidad y accesibilidad',
    };
    return map[id] ?? id;
  }

  async function fetchWeather() {
    const url = new URL(API_BASE);
    url.searchParams.set('latitude', ZITACUARO.latitude);
    url.searchParams.set('longitude', ZITACUARO.longitude);
    url.searchParams.set('current', CURRENT_PARAMS);
    url.searchParams.set('timezone', 'auto');

    const response = await fetch(url.toString());
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function syncPinnedToDb(activities, vulnerabilities) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(
        { activities: [...activities], vulnerabilities: [...vulnerabilities] },
        PINNED_KEY
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getPinnedFromDb() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(PINNED_KEY);
      req.onsuccess = () => {
        const data = req.result ?? { activities: [], vulnerabilities: [] };
        resolve({
          activities: data.activities ?? [],
          vulnerabilities: data.vulnerabilities ?? [],
        });
      };
      req.onerror = () => reject(req.error);
    });
  }

  function hashTag(prefix, id) {
    let hash = 0;
    const str = `${prefix}_${id}`;
    for (let i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash |= 0;
    }
    return `${prefix}_${Math.abs(hash)}`;
  }

  async function showNotification(registration, title, body, tag) {
    const options = {
      body,
      icon: NOTIFICATION_ICON,
      badge: NOTIFICATION_ICON,
      tag,
      renotify: true,
      data: { url: './index.html' },
    };
    await registration.showNotification(title, options);
  }

  async function processAlerts(registration, current, pinnedActivities, pinnedVulnerabilities) {
    if (!registration) return;
    if (Notification.permission !== 'granted') return;
    if (!pinnedActivities.length && !pinnedVulnerabilities.length) return;

    for (const id of pinnedActivities) {
      const result = evaluateActivity(id, current);
      if (result.status !== ViabilityStatus.VIABLE) {
        const title = `Actividad: ${activityNameById(id)}`;
        const message = result.recommendation ?? `Condición actual: ${result.status.label}`;
        await showNotification(registration, title, message, hashTag('act', id));
      }
    }

    for (const id of pinnedVulnerabilities) {
      const result = evaluateVulnerability(id, current);
      if (result.status !== ViabilityStatus.VIABLE) {
        const title = `Vulnerabilidad: ${vulnerabilityNameById(id)}`;
        const message = result.recommendation ?? `Condición actual: ${result.status.label}`;
        await showNotification(registration, title, message, hashTag('vul', id));
      }
    }
  }

  async function runBackgroundCheck(registration) {
    const pinned = await getPinnedFromDb();
    if (!pinned.activities.length && !pinned.vulnerabilities.length) return;

    const data = await fetchWeather();
    const current = normalizeCurrent(data.current);
    await processAlerts(registration, current, pinned.activities, pinned.vulnerabilities);
  }

  const WeatherAlerts = {
    ViabilityStatus,
    normalizeCurrent,
    evaluateActivity,
    evaluateVulnerability,
    fetchWeather,
    syncPinnedToDb,
    getPinnedFromDb,
    processAlerts,
    runBackgroundCheck,
    hashTag,

    hasPinnedItems(activities, vulnerabilities) {
      return activities.length > 0 || vulnerabilities.length > 0;
    },

    getPermission() {
      return typeof Notification !== 'undefined' ? Notification.permission : 'denied';
    },

    async requestPermission() {
      if (typeof Notification === 'undefined') return 'denied';
      if (Notification.permission === 'granted') return 'granted';
      if (Notification.permission === 'denied') return 'denied';
      return Notification.requestPermission();
    },

    async getRegistration() {
      if (!('serviceWorker' in navigator)) return null;
      return navigator.serviceWorker.ready;
    },

    async syncPinnedFromStorage(getActivities, getVulnerabilities) {
      const activities = [...getActivities()];
      const vulnerabilities = [...getVulnerabilities()];
      await syncPinnedToDb(activities, vulnerabilities);
      return { activities, vulnerabilities };
    },

    async runChecksWithCurrent(apiCurrent, pinnedActivities, pinnedVulnerabilities) {
      if (!apiCurrent) return;
      const reg = await WeatherAlerts.getRegistration();
      if (!reg) return;
      const current = normalizeCurrent(apiCurrent);
      await processAlerts(reg, current, pinnedActivities, pinnedVulnerabilities);
    },

    async scheduleBackgroundChecks() {
      const reg = await WeatherAlerts.getRegistration();
      if (!reg) return;

      if ('periodicSync' in reg) {
        try {
          await reg.periodicSync.register('weather-alerts', {
            minInterval: 30 * 60 * 1000,
          });
        } catch {
          /* permiso denegado o no soportado */
        }
      }

      if ('sync' in reg) {
        try {
          await reg.sync.register('weather-alerts-sync');
        } catch {
          /* ignorar */
        }
      }
    },

    async triggerBackgroundSync() {
      const reg = await WeatherAlerts.getRegistration();
      if (reg && 'sync' in reg) {
        try {
          await reg.sync.register('weather-alerts-sync');
        } catch {
          /* ignorar */
        }
      }
    },
  };

  global.WeatherAlerts = WeatherAlerts;
})(typeof self !== 'undefined' ? self : window);
