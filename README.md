# GPUBOT — Price Error Tracker v3.0

Monitoriza precios de componentes PC en tiendas españolas y envía
**notificaciones push al navegador** cuando detecta errores de precio.

---

## Requisitos

- Node.js ≥ 18
- npm

---

## Instalación

```bash
# 1. Instalar dependencias
npm install

# 2. Instalar Chromium para Playwright (scraper de Deplatec)
npx playwright install chromium

# 3. Generar claves VAPID para Web Push
node src/generate-vapid.js

# 4. Configurar entorno
cp .env.example .env
# → Pega las claves VAPID generadas en .env
# → Pon tu email en VAPID_EMAIL

# 5. Arrancar
npm start
# → http://localhost:3000
```

---

## Configurar notificaciones push (pasos)

1. Ejecuta `node src/generate-vapid.js` → copia las 3 líneas al `.env`
2. Arranca el servidor: `npm start`
3. Abre `http://localhost:3000` en el navegador
4. Pulsa el botón **🔔 Notificaciones** en el header, o el banner que aparece
5. Acepta el permiso del navegador
6. Recibirás una notificación de prueba inmediatamente
7. A partir de ahí, cada vez que el bot detecte un error de precio,
   recibirás una notificación aunque la pestaña esté cerrada

---

## Estructura

```
gpubot/
├── config/
│   └── articles.json        ← productos (editable desde la UI)
├── data/
│   ├── results.json         ← último scan (auto-generado)
│   ├── subscriptions.json   ← suscripciones push (auto-generado)
│   └── seen-deals.json      ← deduplicación de alertas (auto-generado)
├── public/
│   ├── index.html           ← frontend completo
│   ├── sw.js                ← service worker (push notifications)
│   └── icon-192.png         ← icono para notificaciones
├── src/
│   ├── server.js            ← Express API + cron
│   ├── scraper.js           ← orquestador
│   ├── scrapers.js          ← scrapers por tienda
│   ├── notifications.js     ← Web Push manager
│   └── generate-vapid.js    ← generador de claves VAPID
├── .env.example
└── package.json
```

---

## API REST

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/results` | Todos los resultados |
| GET | `/api/errors` | Solo errores de precio |
| GET | `/api/categories` | Config de artículos |
| POST | `/api/categories` | Guardar config |
| POST | `/api/scan` | Scan manual |
| GET | `/api/status` | Estado del scanner |
| GET | `/api/push/vapid-key` | Clave pública VAPID |
| POST | `/api/push/subscribe` | Registrar suscripción |
| POST | `/api/push/unsubscribe` | Eliminar suscripción |
| POST | `/api/push/test` | Enviar notificación de prueba |

---

## Lógica de notificaciones

- **Deduplicación:** solo se notifica si el deal es NUEVO respecto al scan anterior
  (misma tienda + mismo itemId + mismo precio = ya notificado)
- **Individual vs. resumen:** si hay 1 deal nuevo → notificación detallada con nombre,
  precio y tienda. Si hay varios → resumen con el total
- **TTL:** las notificaciones se guardan 1 hora en el servidor push si el dispositivo
  está offline; llegarán cuando vuelva a conectarse
- **Limpieza automática:** las suscripciones expiradas (410/404) se eliminan solas

---

## Umbrales (configurables en .env)

| Variable | Valor por defecto | Significado |
|----------|-------------------|-------------|
| `ERROR_THRESHOLD` | `0.80` | Precio ≤ 80% del referencia (≥20% dto) → Error |
| `HOT_THRESHOLD` | `0.65` | Precio ≤ 65% del referencia (≥35% dto) → Hot |

---

## Notas

- Las notificaciones push requieren **HTTPS** en producción (en localhost funciona sin HTTPS).
- Cada navegador/dispositivo tiene su propia suscripción; actívala en cada uno donde quieras recibirlas.
- El scraping puede estar limitado por los ToS de cada tienda. Usa con responsabilidad.
