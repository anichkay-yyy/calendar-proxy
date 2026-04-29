import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import ICAL from "ical.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const port = Number(process.env.PORT ?? 5190);
const accessPassword = process.env.APP_PASSWORD ?? "";
const defaultCaldavUrl = "https://caldav.icloud.com/";
const targetCalendarName = process.env.TARGET_CALENDAR_NAME ?? "Другое";
const dataDir = process.env.DATA_DIR ?? path.join(rootDir, "data");
const appleCredentialsPath = path.join(dataDir, "apple-credentials.json");
const sessionCookie = "calendar_proxy_session";
const twelveHoursMs = 12 * 60 * 60 * 1000;
const colors = ["blue", "teal", "amber", "rose", "violet"];

const unlockedSessions = new Set();
let appleConnection = null;
const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  trimValues: false,
});
const builder = new XMLBuilder({
  attributeNamePrefix: "@_",
  ignoreAttributes: false,
  suppressEmptyNode: true,
});

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/api/session", (req, res) => {
  const sessionId = getSessionId(req);
  const unlocked = Boolean(sessionId && unlockedSessions.has(sessionId));

  res.json({
    unlocked,
    appleConnected: Boolean(appleConnection),
    appleAccount: null,
    calendars: [],
    minimumStart: new Date(Date.now() + twelveHoursMs).toISOString(),
  });
});

app.post("/api/admin/unlock", (req, res) => {
  if (!accessPassword || req.body?.password !== accessPassword) {
    res.status(401).json({ error: "Неверный пароль доступа." });
    return;
  }

  const sessionId = crypto.randomUUID();
  unlockedSessions.add(sessionId);
  res.setHeader("Set-Cookie", createSessionCookie(sessionId));
  res.json({ ok: true });
});

app.post("/api/admin/lock", (req, res) => {
  const sessionId = getSessionId(req);
  if (sessionId) {
    unlockedSessions.delete(sessionId);
  }

  res.setHeader("Set-Cookie", clearSessionCookie());
  res.json({ ok: true });
});

app.use("/api/admin/apple", requireUnlocked);

app.post("/api/admin/apple/connect", async (req, res) => {
  try {
    const appleId = String(req.body?.appleId ?? "").trim();
    const appPassword = String(req.body?.appPassword ?? "").trim();
    const serverUrl = normalizeServerUrl(req.body?.serverUrl);

    if (!appleId || !appPassword) {
      res.status(400).json({ error: "Нужны Apple ID и app-specific password." });
      return;
    }

    const discovered = await discoverCalendars({
      appleId,
      appPassword,
      serverUrl,
    });

    appleConnection = {
      appleId,
      appPassword,
      ...discovered,
    };
    await saveAppleCredentials({ appleId, appPassword, serverUrl });

    res.json({
      ok: true,
    });
  } catch (error) {
    res.status(error.status ?? 500).json({
      error:
        error.publicMessage ??
        "Не удалось подключиться к Apple Calendar. Проверь Apple ID и app-specific password.",
    });
  }
});

app.post("/api/admin/apple/disconnect", async (req, res) => {
  appleConnection = null;
  await clearAppleCredentials();
  res.json({ ok: true });
});

app.get("/api/apple/events", async (req, res) => {
  try {
    const appleSession = getAppleSession();
    const rangeStart = parseRequiredDate(req.query.start, "start");
    const rangeEnd = parseRequiredDate(req.query.end, "end");

    if (rangeEnd <= rangeStart) {
      res.status(400).json({ error: "Некорректный диапазон дат." });
      return;
    }

    const events = await fetchBusyEvents(appleSession, rangeStart, rangeEnd);
    res.json({ events });
  } catch (error) {
    res.status(error.status ?? 500).json({
      error:
        error.publicMessage ??
        "Не удалось получить события из Apple Calendar.",
    });
  }
});

app.post("/api/apple/events", async (req, res) => {
  try {
    const appleSession = getAppleSession();
    const calendar = findTargetCalendar(appleSession.calendars);

    if (!calendar) {
      res.status(400).json({
        error: `В Apple Calendar нужен календарь «${targetCalendarName}» с правом записи.`,
      });
      return;
    }

    if (!calendar.writable) {
      res.status(403).json({ error: "В этот календарь нельзя записывать." });
      return;
    }

    const allDay = Boolean(req.body?.allDay);
    const start = allDay
      ? parseLocalDate(req.body?.startDate, "startDate")
      : parseRequiredDate(req.body?.start, "start");
    const end = allDay
      ? parseLocalDate(req.body?.endDate, "endDate")
      : parseRequiredDate(req.body?.end, "end");

    if (end <= start) {
      res.status(400).json({ error: "Конец события должен быть позже начала." });
      return;
    }

    if (start.getTime() < Date.now() + twelveHoursMs) {
      res.status(400).json({
        error: "Событие можно добавить только минимум за 12 часов до начала.",
      });
      return;
    }

    const createdEvent = await createBusyEvent(appleSession, calendar, {
      start,
      end,
      allDay,
      startDate: String(req.body?.startDate ?? ""),
      endDate: String(req.body?.endDate ?? ""),
    });

    res.status(201).json({ event: createdEvent });
  } catch (error) {
    res.status(error.status ?? 500).json({
      error:
        error.publicMessage ??
        "Не удалось сохранить событие в Apple Calendar.",
    });
  }
});

if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.join(rootDir, "dist")));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/")) {
      next();
      return;
    }

    res.sendFile(path.join(rootDir, "dist", "index.html"));
  });
} else {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    root: rootDir,
    appType: "spa",
    server: { middlewareMode: true },
  });
  app.use(vite.middlewares);
}

await restoreAppleConnection();

app.listen(port, "0.0.0.0", () => {
  console.log(`Calendar Proxy listening on http://localhost:${port}`);
});

function requireUnlocked(req, res, next) {
  const sessionId = getSessionId(req);
  if (!sessionId || !unlockedSessions.has(sessionId)) {
    res.status(401).json({ error: "Нужен пароль доступа." });
    return;
  }

  next();
}

function getAppleSession() {
  if (!appleConnection) {
    const error = new Error("Apple Calendar не подключен.");
    error.status = 401;
    error.publicMessage = "Apple Calendar не подключен.";
    throw error;
  }

  return appleConnection;
}

async function restoreAppleConnection() {
  try {
    const rawCredentials = await fs.readFile(appleCredentialsPath, "utf8");
    const credentials = JSON.parse(rawCredentials);
    const appleId = String(credentials.appleId ?? "").trim();
    const appPassword = String(credentials.appPassword ?? "").trim();
    const serverUrl = normalizeServerUrl(credentials.serverUrl);

    if (!appleId || !appPassword) {
      await clearAppleCredentials();
      return;
    }

    const discovered = await discoverCalendars({
      appleId,
      appPassword,
      serverUrl,
    });

    appleConnection = {
      appleId,
      appPassword,
      ...discovered,
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return;
    }

    appleConnection = null;
    console.error(`Apple Calendar restore failed: ${error.publicMessage ?? error.message}`);
  }
}

async function saveAppleCredentials(credentials) {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.writeFile(
    appleCredentialsPath,
    `${JSON.stringify(credentials, null, 2)}\n`,
    { mode: 0o600 },
  );
  await fs.chmod(appleCredentialsPath, 0o600).catch(() => {});
}

async function clearAppleCredentials() {
  await fs.rm(appleCredentialsPath, { force: true }).catch(() => {});
}

function getSessionId(req) {
  return parseCookies(req.headers.cookie ?? "")[sessionCookie];
}

function parseCookies(cookieHeader) {
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((cookie) => cookie.trim())
      .filter(Boolean)
      .map((cookie) => {
        const separatorIndex = cookie.indexOf("=");
        if (separatorIndex === -1) {
          return [cookie, ""];
        }

        return [
          decodeURIComponent(cookie.slice(0, separatorIndex)),
          decodeURIComponent(cookie.slice(separatorIndex + 1)),
        ];
      }),
  );
}

function createSessionCookie(sessionId) {
  return `${sessionCookie}=${encodeURIComponent(
    sessionId,
  )}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800`;
}

function clearSessionCookie() {
  return `${sessionCookie}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

function normalizeServerUrl(value) {
  const rawValue = String(value ?? "").trim() || defaultCaldavUrl;
  const withProtocol = rawValue.startsWith("http") ? rawValue : `https://${rawValue}`;
  const parsed = new URL(withProtocol);
  if (!parsed.pathname.endsWith("/")) {
    parsed.pathname = `${parsed.pathname}/`;
  }

  return parsed.toString();
}

function findTargetCalendar(calendars) {
  const normalizedTarget = targetCalendarName.trim().toLocaleLowerCase("ru-RU");
  return calendars.find(
    (calendar) =>
      calendar.writable &&
      calendar.name.trim().toLocaleLowerCase("ru-RU") === normalizedTarget,
  );
}

async function discoverCalendars(credentials) {
  const principalResponse = await propfind(
    credentials,
    credentials.serverUrl,
    0,
    {
      propfind: {
        "@_xmlns": "DAV:",
        prop: {
          "current-user-principal": {},
        },
      },
    },
  );
  const principalHref = getFirstProp(principalResponse.data)?.[
    "current-user-principal"
  ]?.href;
  const principalUrl = resolveHref(principalHref, principalResponse.url);

  if (!principalUrl) {
    throw createPublicError(
      "Apple Calendar не вернул principal URL для CalDAV.",
      502,
    );
  }

  const homeResponse = await propfind(credentials, principalUrl, 0, {
    propfind: {
      "@_xmlns": "DAV:",
      "@_xmlns:cal": "urn:ietf:params:xml:ns:caldav",
      prop: {
        "cal:calendar-home-set": {},
      },
    },
  });
  const homeHref = getFirstProp(homeResponse.data)?.["calendar-home-set"]?.href;
  const homeUrl = resolveHref(homeHref, homeResponse.url);

  if (!homeUrl) {
    throw createPublicError(
      "Apple Calendar не вернул calendar home для CalDAV.",
      502,
    );
  }

  const calendarsResponse = await propfind(credentials, homeUrl, 1, {
    propfind: {
      "@_xmlns": "DAV:",
      "@_xmlns:cal": "urn:ietf:params:xml:ns:caldav",
      "@_xmlns:apple": "http://apple.com/ns/ical/",
      prop: {
        displayname: {},
        resourcetype: {},
        "current-user-privilege-set": {},
        "cal:supported-calendar-component-set": {},
        "apple:calendar-color": {},
      },
    },
  });

  const calendars = toArray(calendarsResponse.data?.multistatus?.response)
    .map((response, index) =>
      parseCalendarResource(response, calendarsResponse.url, index),
    )
    .filter(Boolean);

  if (calendars.length === 0) {
    throw createPublicError(
      "В Apple Calendar не найдено доступных календарей.",
      502,
    );
  }

  return {
    serverUrl: credentials.serverUrl,
    principalUrl,
    homeUrl,
    calendars,
  };
}

async function fetchBusyEvents(appleSession, rangeStart, rangeEnd) {
  const eventGroups = await Promise.all(
    appleSession.calendars.map(async (calendar) => {
      try {
        return await fetchCalendarBusyEvents(
          appleSession,
          calendar,
          rangeStart,
          rangeEnd,
        );
      } catch {
        return [];
      }
    }),
  );

  return eventGroups
    .flat()
    .sort((first, second) => new Date(first.start) - new Date(second.start));
}

async function fetchCalendarBusyEvents(
  appleSession,
  calendar,
  rangeStart,
  rangeEnd,
) {
  const response = await davRequest(
    appleSession,
    calendar.url,
    "REPORT",
    buildCalendarQuery(rangeStart, rangeEnd),
    {
      Depth: "1",
      "Content-Type": "application/xml; charset=utf-8",
    },
  );
  const data = parser.parse(response.text);
  const resources = toArray(data?.multistatus?.response);

  return resources.flatMap((resource) => {
    const prop = getResponseProp(resource);
    const calendarData = getTextValue(prop?.["calendar-data"]);
    if (!calendarData) {
      return [];
    }

    return parseIcsBusyEvents(calendarData, calendar, rangeStart, rangeEnd);
  });
}

function buildCalendarQuery(rangeStart, rangeEnd) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag />
    <c:calendar-data>
      <c:expand start="${formatDavDate(rangeStart)}" end="${formatDavDate(
        rangeEnd,
      )}" />
    </c:calendar-data>
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT">
        <c:time-range start="${formatDavDate(rangeStart)}" end="${formatDavDate(
          rangeEnd,
        )}" />
      </c:comp-filter>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>`;
}

function parseIcsBusyEvents(calendarData, calendar, rangeStart, rangeEnd) {
  try {
    const component = new ICAL.Component(ICAL.parse(calendarData.trim()));
    return component
      .getAllSubcomponents("vevent")
      .map((vevent, index) => {
        const event = new ICAL.Event(vevent);
        const startDate = event.startDate?.toJSDate();
        const endDate = event.endDate?.toJSDate();

        if (!startDate || !endDate || endDate <= rangeStart || startDate >= rangeEnd) {
          return null;
        }

        return {
          id: `${calendar.id}:${event.uid ?? index}:${startDate.toISOString()}`,
          title: "Занято",
          start: startDate.toISOString(),
          end: endDate.toISOString(),
          allDay: Boolean(event.startDate?.isDate),
          color: "teal",
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function createBusyEvent(appleSession, calendar, draft) {
  const uid = `${crypto.randomUUID()}@calendar-proxy`;
  const eventUrl = resolveHref(`${uid}.ics`, ensureTrailingSlash(calendar.url));
  const ics = buildBusyIcs(uid, draft);

  await davRequest(appleSession, eventUrl, "PUT", ics, {
    "Content-Type": "text/calendar; charset=utf-8",
    "If-None-Match": "*",
  });

  return {
    id: `${calendar.id}:${uid}:${draft.start.toISOString()}`,
    title: "Занято",
    start: draft.start.toISOString(),
    end: draft.end.toISOString(),
    allDay: draft.allDay,
    color: "teal",
  };
}

function buildBusyIcs(uid, draft) {
  const now = new Date();
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Calendar Proxy//Busy Calendar//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${formatIcsDateTime(now)}`,
    `CREATED:${formatIcsDateTime(now)}`,
    `LAST-MODIFIED:${formatIcsDateTime(now)}`,
    "SEQUENCE:0",
    "STATUS:CONFIRMED",
    "SUMMARY:Busy",
    "CLASS:PRIVATE",
    "TRANSP:OPAQUE",
  ];

  if (draft.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${compactDate(draft.startDate)}`);
    lines.push(`DTEND;VALUE=DATE:${compactDate(draft.endDate)}`);
  } else {
    lines.push(`DTSTART:${formatIcsDateTime(draft.start)}`);
    lines.push(`DTEND:${formatIcsDateTime(draft.end)}`);
  }

  lines.push("END:VEVENT", "END:VCALENDAR");

  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

async function propfind(credentials, url, depth, body) {
  const response = await davRequest(
    credentials,
    url,
    "PROPFIND",
    `<?xml version="1.0" encoding="UTF-8"?>${builder.build(body)}`,
    {
      Depth: String(depth),
      "Content-Type": "application/xml; charset=utf-8",
    },
  );

  return {
    data: parser.parse(response.text),
    url: response.url,
  };
}

async function davRequest(credentials, url, method, body, extraHeaders = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(
        `${credentials.appleId}:${credentials.appPassword}`,
      ).toString("base64")}`,
      Accept: "application/xml, text/calendar, */*",
      ...extraHeaders,
    },
    body,
  });
  const text = await response.text();

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw createPublicError(
        "Apple Calendar отклонил авторизацию. Нужен Apple ID и app-specific password.",
        response.status,
      );
    }

    throw createPublicError(
      `CalDAV вернул ошибку ${response.status}.`,
      response.status,
      text,
    );
  }

  return {
    text,
    url: response.url || url,
    status: response.status,
  };
}

function parseCalendarResource(response, baseUrl, index) {
  const prop = getResponseProp(response);
  if (
    !prop?.resourcetype ||
    !Object.prototype.hasOwnProperty.call(prop.resourcetype, "calendar")
  ) {
    return null;
  }

  const componentSet = JSON.stringify(
    prop["supported-calendar-component-set"] ?? "",
  );
  if (componentSet && !componentSet.includes("VEVENT")) {
    return null;
  }

  const id = resolveHref(response.href, baseUrl);
  if (!id) {
    return null;
  }

  const privilegeSet = JSON.stringify(prop["current-user-privilege-set"] ?? "");
  const writable = privilegeSet ? privilegeSet.includes("write") : true;

  return {
    id,
    url: id,
    name: getTextValue(prop.displayname) || `Calendar ${index + 1}`,
    color: colors[index % colors.length],
    nativeColor: getTextValue(prop["calendar-color"]),
    writable,
  };
}

function getFirstProp(data) {
  return getResponseProp(toArray(data?.multistatus?.response)[0]);
}

function getResponseProp(response) {
  const propstat = toArray(response?.propstat).find((item) =>
    String(item?.status ?? "").includes("200"),
  );
  return propstat?.prop ?? toArray(response?.propstat)[0]?.prop;
}

function getTextValue(value) {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number") {
    return String(value);
  }

  if (value && typeof value === "object") {
    return value["#text"] ?? value.text ?? "";
  }

  return "";
}

function toArray(value) {
  if (!value) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

function resolveHref(href, baseUrl) {
  if (!href) {
    return "";
  }

  return new URL(getTextValue(href), baseUrl).toString();
}

function ensureTrailingSlash(value) {
  return value.endsWith("/") ? value : `${value}/`;
}

function parseRequiredDate(value, name) {
  const date = new Date(String(value ?? ""));
  if (Number.isNaN(date.getTime())) {
    throw createPublicError(`Некорректная дата: ${name}.`, 400);
  }

  return date;
}

function parseLocalDate(value, name) {
  const dateValue = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
    throw createPublicError(`Некорректная дата: ${name}.`, 400);
  }

  return new Date(`${dateValue}T00:00:00`);
}

function formatDavDate(date) {
  return formatIcsDateTime(date);
}

function formatIcsDateTime(date) {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function compactDate(value) {
  return String(value).replace(/-/g, "");
}

function foldIcsLine(line) {
  if (line.length <= 74) {
    return line;
  }

  const chunks = [];
  let rest = line;
  while (rest.length > 74) {
    chunks.push(rest.slice(0, 74));
    rest = ` ${rest.slice(74)}`;
  }
  chunks.push(rest);
  return chunks.join("\r\n");
}

function createPublicError(publicMessage, status = 500, detail = "") {
  const error = new Error(detail || publicMessage);
  error.publicMessage = publicMessage;
  error.status = status;
  return error;
}
