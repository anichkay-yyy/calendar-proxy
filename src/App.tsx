import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Columns3,
  KeyRound,
  LayoutList,
  LockKeyhole,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";

type CalendarView = "month" | "week" | "day" | "agenda";
type EventColor = "blue" | "teal" | "amber" | "rose" | "violet";

type AppleCalendar = {
  id: string;
  name: string;
  color: EventColor;
  writable: boolean;
};

type BusyEvent = {
  id: string;
  title: "Занято";
  start: string;
  end: string;
  allDay: boolean;
  color: EventColor;
};

type FreeSlot = {
  id: string;
  start: string;
  end: string;
};

type SessionState = {
  unlocked: boolean;
  appleConnected: boolean;
  appleAccount: string | null;
  calendars: AppleCalendar[];
  minimumStart: string;
};

type EventDraft = {
  start: string;
  end: string;
  allDay: boolean;
};

const calendarViews: Array<{ id: CalendarView; label: string }> = [
  { id: "month", label: "Месяц" },
  { id: "week", label: "Неделя" },
  { id: "day", label: "День" },
  { id: "agenda", label: "Agenda" },
];
const workingHours = Array.from({ length: 13 }, (_, index) => index + 8);
const twelveHoursMs = 12 * 60 * 60 * 1000;
const defaultEventDurationMs = 60 * 60 * 1000;
const availabilityDays = 21;
const firstSlotHour = 8;
const lastSlotStartHour = 19;
const lastSlotEndHour = 20;
const weekFormatter = new Intl.DateTimeFormat("ru-RU", { weekday: "short" });
const monthTitleFormatter = new Intl.DateTimeFormat("ru-RU", {
  month: "long",
  year: "numeric",
});
const dayTitleFormatter = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "long",
});
const shortDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "short",
});
const timeFormatter = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
});

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function startOfDay(date: Date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function addDays(date: Date, amount: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function addMonths(date: Date, amount: number) {
  const next = new Date(date);
  next.setMonth(next.getMonth() + amount);
  return next;
}

function startOfWeek(date: Date) {
  const next = startOfDay(date);
  const day = next.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  next.setDate(next.getDate() + diff);
  return next;
}

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function toDateKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function toDateTimeInput(date: Date) {
  return `${toDateKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseDate(value: string) {
  return new Date(value);
}

function isSameDay(first: Date, second: Date) {
  return toDateKey(first) === toDateKey(second);
}

function isSameMonth(first: Date, second: Date) {
  return (
    first.getFullYear() === second.getFullYear() &&
    first.getMonth() === second.getMonth()
  );
}

function getMonthDays(date: Date) {
  const firstDay = startOfMonth(date);
  const firstGridDay = startOfWeek(firstDay);
  return Array.from({ length: 42 }, (_, index) => addDays(firstGridDay, index));
}

function getWeekDays(date: Date) {
  const firstDay = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => addDays(firstDay, index));
}

function getVisibleRange(view: CalendarView, cursor: Date) {
  if (view === "month") {
    const days = getMonthDays(cursor);
    return { start: days[0], end: addDays(days[days.length - 1], 1) };
  }

  if (view === "week") {
    const days = getWeekDays(cursor);
    return { start: days[0], end: addDays(days[days.length - 1], 1) };
  }

  if (view === "agenda") {
    return { start: startOfDay(cursor), end: addDays(startOfDay(cursor), 21) };
  }

  return { start: startOfDay(cursor), end: addDays(startOfDay(cursor), 1) };
}

function minutesSinceStartOfDay(date: Date) {
  return date.getHours() * 60 + date.getMinutes();
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

function sortEvents(events: BusyEvent[]) {
  return [...events].sort(
    (first, second) =>
      parseDate(first.start).getTime() - parseDate(second.start).getTime(),
  );
}

function getEventsForDay(events: BusyEvent[], day: Date) {
  return sortEvents(
    events.filter((event) => isSameDay(parseDate(event.start), day)),
  );
}

function eventTimeLabel(event: BusyEvent) {
  if (event.allDay) {
    return "Весь день";
  }

  return `${timeFormatter.format(parseDate(event.start))} - ${timeFormatter.format(
    parseDate(event.end),
  )}`;
}

function createDraftFromStart(startDate: Date): EventDraft {
  const start = new Date(startDate);
  start.setSeconds(0, 0);
  const end = new Date(start.getTime() + defaultEventDurationMs);

  return {
    start: toDateTimeInput(start),
    end: toDateTimeInput(end),
    allDay: false,
  };
}

function createDraft(day: Date, hour = 10): EventDraft {
  const start = new Date(day);
  start.setHours(hour, 0, 0, 0);
  return createDraftFromStart(start);
}

function getVisibleTitle(view: CalendarView, cursor: Date) {
  if (view === "month") {
    return monthTitleFormatter.format(cursor);
  }

  if (view === "day") {
    return dayTitleFormatter.format(cursor);
  }

  const weekDays = getWeekDays(cursor);
  return `${shortDateFormatter.format(weekDays[0])} - ${shortDateFormatter.format(
    weekDays[6],
  )}`;
}

async function apiRequest<T>(path: string, options: RequestInit = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || "Ошибка запроса.");
  }

  return data;
}

function validateDraft(draft: EventDraft) {
  const start = draft.allDay
    ? parseDate(`${draft.start.slice(0, 10)}T00:00`)
    : parseDate(draft.start);
  const end = draft.allDay
    ? parseDate(`${draft.end.slice(0, 10)}T00:00`)
    : parseDate(draft.end);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return "Проверь дату и время события.";
  }

  if (end <= start) {
    return "Конец события должен быть позже начала.";
  }

  if (start.getTime() < Date.now() + twelveHoursMs) {
    return "Событие можно добавить только минимум за 12 часов до начала.";
  }

  return "";
}

function roundUpToNextHour(date: Date) {
  const next = new Date(date);
  if (next.getMinutes() > 0 || next.getSeconds() > 0 || next.getMilliseconds() > 0) {
    next.setHours(next.getHours() + 1, 0, 0, 0);
    return next;
  }

  next.setMinutes(0, 0, 0);
  return next;
}

function normalizeSlotCursor(date: Date) {
  const next = roundUpToNextHour(date);

  if (next.getHours() < firstSlotHour) {
    next.setHours(firstSlotHour, 0, 0, 0);
    return next;
  }

  if (next.getHours() > lastSlotStartHour) {
    const tomorrow = addDays(startOfDay(next), 1);
    tomorrow.setHours(firstSlotHour, 0, 0, 0);
    return tomorrow;
  }

  return next;
}

function advanceSlot(date: Date) {
  const next = new Date(date);
  next.setHours(next.getHours() + 1, 0, 0, 0);
  return normalizeSlotCursor(next);
}

function isSlotInsideWorkingHours(start: Date, end: Date) {
  return (
    isSameDay(start, end) &&
    start.getHours() >= firstSlotHour &&
    start.getHours() <= lastSlotStartHour &&
    end.getHours() <= lastSlotEndHour
  );
}

function isSlotFree(start: Date, end: Date, events: BusyEvent[]) {
  const slotStart = start.getTime();
  const slotEnd = end.getTime();

  return !events.some((event) => {
    const eventStart = parseDate(event.start).getTime();
    const eventEnd = parseDate(event.end).getTime();
    return eventStart < slotEnd && eventEnd > slotStart;
  });
}

function getUpcomingFreeSlots(events: BusyEvent[], limit = 6): FreeSlot[] {
  const minimumStart = new Date(Date.now() + twelveHoursMs);
  const stopAt = addDays(startOfDay(minimumStart), availabilityDays);
  const slots: FreeSlot[] = [];
  let cursor = normalizeSlotCursor(minimumStart);

  while (slots.length < limit && cursor < stopAt) {
    const end = new Date(cursor.getTime() + defaultEventDurationMs);

    if (isSlotInsideWorkingHours(cursor, end) && isSlotFree(cursor, end, events)) {
      slots.push({
        id: cursor.toISOString(),
        start: cursor.toISOString(),
        end: end.toISOString(),
      });
    }

    cursor = advanceSlot(cursor);
  }

  return slots;
}

function EventPill({ event, compact = false }: { event: BusyEvent; compact?: boolean }) {
  return (
    <div
      className={`event-pill event-${event.color} ${compact ? "compact" : ""}`}
      title={`Занято, ${eventTimeLabel(event)}`}
      onClick={(clickEvent) => clickEvent.stopPropagation()}
    >
      <span className="event-dot" />
      <span className="event-copy">
        <strong>Занято</strong>
        {!compact && <span>{eventTimeLabel(event)}</span>}
      </span>
    </div>
  );
}

function EmptyState({ label }: { label: string }) {
  return <div className="empty-state">{label}</div>;
}

export default function App() {
  const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
  const isAdminRoute = currentPath === "/admin";
  const [session, setSession] = useState<SessionState | null>(null);
  const [view, setView] = useState<CalendarView>("month");
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [events, setEvents] = useState<BusyEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState("");
  const [availabilityEvents, setAvailabilityEvents] = useState<BusyEvent[]>([]);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState("");
  const [draft, setDraft] = useState<EventDraft>(() => createDraft(new Date()));
  const [modalOpen, setModalOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  const refreshSession = async () => {
    const nextSession = await apiRequest<SessionState>("/api/session");
    setSession(nextSession);
  };

  useEffect(() => {
    refreshSession().catch(() =>
      setSession({
        unlocked: false,
        appleConnected: false,
        appleAccount: null,
        calendars: [],
        minimumStart: new Date(Date.now() + twelveHoursMs).toISOString(),
      }),
    );
  }, []);

  const monthDays = useMemo(() => getMonthDays(cursor), [cursor]);
  const weekDays = useMemo(() => getWeekDays(cursor), [cursor]);
  const visibleRange = useMemo(() => getVisibleRange(view, cursor), [cursor, view]);

  useEffect(() => {
    if (!session?.appleConnected) {
      setEvents([]);
      return;
    }

    let cancelled = false;
    setEventsLoading(true);
    setEventsError("");

    apiRequest<{ events: BusyEvent[] }>(
      `/api/apple/events?start=${encodeURIComponent(
        visibleRange.start.toISOString(),
      )}&end=${encodeURIComponent(visibleRange.end.toISOString())}`,
    )
      .then((data) => {
        if (!cancelled) {
          setEvents(data.events);
        }
      })
      .catch((error: Error) => {
        if (!cancelled) {
          setEventsError(error.message);
          setEvents([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setEventsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    session?.appleConnected,
    visibleRange.start,
    visibleRange.end,
    reloadToken,
  ]);

  useEffect(() => {
    if (!session?.appleConnected) {
      setAvailabilityEvents([]);
      return;
    }

    const start = startOfDay(new Date(Date.now() + twelveHoursMs));
    const end = addDays(start, availabilityDays + 1);
    let cancelled = false;
    setAvailabilityLoading(true);
    setAvailabilityError("");

    apiRequest<{ events: BusyEvent[] }>(
      `/api/apple/events?start=${encodeURIComponent(
        start.toISOString(),
      )}&end=${encodeURIComponent(end.toISOString())}`,
    )
      .then((data) => {
        if (!cancelled) {
          setAvailabilityEvents(data.events);
        }
      })
      .catch((error: Error) => {
        if (!cancelled) {
          setAvailabilityError(error.message);
          setAvailabilityEvents([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAvailabilityLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [session?.appleConnected, reloadToken]);

  const freeSlots = useMemo(
    () => getUpcomingFreeSlots(availabilityEvents),
    [availabilityEvents, reloadToken],
  );

  if (!session) {
    return <LoadingScreen />;
  }

  if (isAdminRoute) {
    if (!session.unlocked) {
      return <PasswordGate onUnlocked={refreshSession} />;
    }

    if (!session.appleConnected) {
      return <AppleConnect onConnected={refreshSession} onLock={handleLock} />;
    }

    return (
      <AdminPanel
        onDisconnect={handleDisconnect}
        onLock={handleLock}
      />
    );
  }

  function handleLock() {
    apiRequest("/api/admin/lock", { method: "POST" }).finally(() => {
      setSession({
        unlocked: false,
        appleConnected: false,
        appleAccount: null,
        calendars: [],
        minimumStart: new Date(Date.now() + twelveHoursMs).toISOString(),
      });
      setEvents([]);
      setAvailabilityEvents([]);
    });
  }

  function handleDisconnect() {
    apiRequest("/api/admin/apple/disconnect", { method: "POST" }).finally(() => {
      setSession((current) =>
        current
          ? {
              ...current,
              appleConnected: false,
              appleAccount: null,
              calendars: [],
            }
          : current,
      );
      setEvents([]);
      setAvailabilityEvents([]);
    });
  }

  const openCreateEvent = (day = cursor, hour = 10) => {
    if (!session.appleConnected) {
      setEventsError("Календарь пока не подключен.");
      return;
    }

    setDraft(createDraft(day, hour));
    setDraftError("");
    setConfirming(false);
    setModalOpen(true);
  };

  const openCreateEventAt = (start: Date) => {
    if (!session.appleConnected) {
      setAvailabilityError("Календарь пока не подключен.");
      return;
    }

    setDraft(createDraftFromStart(start));
    setDraftError("");
    setConfirming(false);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setConfirming(false);
    setDraftError("");
    setSaving(false);
  };

  const requestSave = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();
    const validationError = validateDraft(draft);

    if (validationError) {
      setDraftError(validationError);
      setConfirming(false);
      return;
    }

    setDraftError("");
    setConfirming(true);
  };

  const saveEvent = async () => {
    const validationError = validateDraft(draft);
    if (validationError) {
      setDraftError(validationError);
      setConfirming(false);
      return;
    }

    setSaving(true);
    setDraftError("");

    try {
      await apiRequest("/api/apple/events", {
        method: "POST",
        body: JSON.stringify({
          start: parseDate(draft.start).toISOString(),
          end: parseDate(draft.end).toISOString(),
          startDate: draft.start.slice(0, 10),
          endDate: draft.end.slice(0, 10),
          allDay: draft.allDay,
        }),
      });

      setCursor(startOfDay(parseDate(draft.start)));
      setReloadToken((current) => current + 1);
      closeModal();
    } catch (error) {
      setDraftError((error as Error).message);
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  };

  const goBack = () => {
    if (view === "month") {
      setCursor((current) => addMonths(current, -1));
      return;
    }

    setCursor((current) => addDays(current, view === "day" ? -1 : -7));
  };

  const goForward = () => {
    if (view === "month") {
      setCursor((current) => addMonths(current, 1));
      return;
    }

    setCursor((current) => addDays(current, view === "day" ? 1 : 7));
  };

  const syncAllDay = (checked: boolean) => {
    if (!checked) {
      setDraft((current) => ({ ...current, allDay: false }));
      return;
    }

    const start = startOfDay(parseDate(draft.start));
    const end = addDays(start, 1);
    setDraft((current) => ({
      ...current,
      allDay: true,
      start: toDateTimeInput(start),
      end: toDateTimeInput(end),
    }));
  };

  const renderMonthView = () => (
    <section className="calendar-board month-board" aria-label="Month view">
      <div className="weekdays">
        {weekDays.map((day) => (
          <div key={day.toISOString()}>{weekFormatter.format(day)}</div>
        ))}
      </div>
      <div className="month-grid">
        {monthDays.map((day) => {
          const dayEvents = getEventsForDay(events, day);
          const hiddenEvents = Math.max(dayEvents.length - 3, 0);

          return (
            <div
              className={`month-cell ${
                isSameMonth(day, cursor) ? "" : "muted-day"
              } ${isSameDay(day, new Date()) ? "today" : ""}`}
              key={day.toISOString()}
              role="button"
              tabIndex={0}
              onClick={() => openCreateEvent(day)}
              onKeyDown={(keyEvent) => {
                if (keyEvent.key === "Enter" || keyEvent.key === " ") {
                  keyEvent.preventDefault();
                  openCreateEvent(day);
                }
              }}
            >
              <span className="cell-date">{day.getDate()}</span>
              <span className="month-events">
                {dayEvents.slice(0, 3).map((event) => (
                  <EventPill compact event={event} key={event.id} />
                ))}
                {hiddenEvents > 0 && (
                  <span className="more-events">+{hiddenEvents}</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );

  const renderWeekView = () => (
    <section className="calendar-board scroll-board" aria-label="Week view">
      <div className="week-timeline">
        <div className="timeline-corner" />
        {weekDays.map((day) => (
          <button
            className={`timeline-day ${isSameDay(day, cursor) ? "active" : ""}`}
            type="button"
            key={day.toISOString()}
            onClick={() => setCursor(day)}
          >
            <span>{weekFormatter.format(day)}</span>
            <strong>{day.getDate()}</strong>
          </button>
        ))}
        <div className="time-rail">
          {workingHours.map((hour) => (
            <span key={hour}>{pad(hour)}:00</span>
          ))}
        </div>
        {weekDays.map((day) => {
          const dayEvents = getEventsForDay(events, day);

          return (
            <div className="timeline-column" key={day.toISOString()}>
              {workingHours.slice(0, -1).map((hour) => (
                <button
                  className="time-slot"
                  key={`${day.toISOString()}-${hour}`}
                  type="button"
                  onClick={() => openCreateEvent(day, hour)}
                />
              ))}
              {dayEvents.map((event) => (
                <PositionedEvent event={event} key={event.id} />
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );

  const renderDayView = () => {
    const dayEvents = getEventsForDay(events, cursor);

    return (
      <section className="calendar-board day-board" aria-label="Day view">
        <div className="day-head">
          <div>
            <span>{weekFormatter.format(cursor)}</span>
            <strong>{cursor.getDate()}</strong>
          </div>
          <button className="soft-button" type="button" onClick={() => openCreateEvent()}>
            <Plus size={18} />
            Событие
          </button>
        </div>
        <div className="day-layout">
          <div className="time-rail day-rail">
            {workingHours.map((hour) => (
              <span key={hour}>{pad(hour)}:00</span>
            ))}
          </div>
          <div className="day-column">
            {workingHours.slice(0, -1).map((hour) => (
              <button
                className="time-slot"
                key={hour}
                type="button"
                onClick={() => openCreateEvent(cursor, hour)}
              />
            ))}
            {dayEvents.map((event) => (
              <PositionedEvent event={event} key={event.id} />
            ))}
          </div>
        </div>
        {dayEvents.length === 0 && <EmptyState label="На этот день свободно" />}
      </section>
    );
  };

  const renderAgendaView = () => {
    const agendaDays = Array.from({ length: 21 }, (_, index) =>
      addDays(cursor, index),
    );

    return (
      <section className="agenda-view" aria-label="Agenda view">
        {agendaDays.map((day) => {
          const dayEvents = getEventsForDay(events, day);

          return (
            <div className="agenda-row" key={day.toISOString()}>
              <button
                className={`agenda-date ${
                  isSameDay(day, new Date()) ? "today" : ""
                }`}
                type="button"
                onClick={() => setCursor(day)}
              >
                <span>{weekFormatter.format(day)}</span>
                <strong>{day.getDate()}</strong>
                <em>{shortDateFormatter.format(day).replace(String(day.getDate()), "")}</em>
              </button>
              <div className="agenda-events">
                {dayEvents.length > 0 ? (
                  dayEvents.map((event) => (
                    <div
                      className={`agenda-event event-${event.color}`}
                      key={event.id}
                    >
                      <span className="agenda-time">{eventTimeLabel(event)}</span>
                      <span>
                        <strong>Занято</strong>
                      </span>
                    </div>
                  ))
                ) : (
                  <EmptyState label="Свободно" />
                )}
              </div>
            </div>
          );
        })}
      </section>
    );
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <CalendarDays size={22} />
          </span>
          <div>
            <strong>Calendar Proxy</strong>
            <span>Расписание занятости</span>
          </div>
        </div>

        <div className="sync-box">
          <ShieldCheck size={18} />
          <span>
            <strong>Busy-only</strong>
            <small>
              {!session.appleConnected
                ? "Не подключено"
                : eventsLoading
                  ? "Синхронизация"
                  : "Обновлено"}
            </small>
          </span>
          <button aria-label="Обновить" type="button" onClick={() => setReloadToken((current) => current + 1)}>
            <RefreshCw size={17} />
          </button>
        </div>

        <button
          className="primary-button"
          type="button"
          onClick={() => openCreateEvent()}
          disabled={!session.appleConnected}
        >
          <Plus size={19} />
          Новое событие
        </button>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <div className="mini-panel">
            <div className="mini-title">
              <strong>{monthTitleFormatter.format(cursor)}</strong>
              <button type="button" onClick={() => setCursor(new Date())}>
                Сегодня
              </button>
            </div>
            <div className="mini-weekdays">
              {weekDays.map((day) => (
                <span key={day.toISOString()}>{weekFormatter.format(day)[0]}</span>
              ))}
            </div>
            <div className="mini-grid">
              {monthDays.slice(0, 35).map((day) => (
                <button
                  className={`${isSameDay(day, cursor) ? "active" : ""} ${
                    isSameDay(day, new Date()) ? "today" : ""
                  }`}
                  type="button"
                  key={day.toISOString()}
                  onClick={() => setCursor(day)}
                >
                  {day.getDate()}
                </button>
              ))}
            </div>
          </div>

          <div className="side-section">
            <div className="side-heading">
              <strong>Ближайшие</strong>
              <Clock3 size={16} />
            </div>
            <div className="upcoming-list">
              {availabilityError && <div className="inline-error">{availabilityError}</div>}
              {!availabilityError && freeSlots.length > 0 ? (
                freeSlots.map((slot) => (
                  <button
                    className="upcoming-item"
                    key={slot.id}
                    type="button"
                    onClick={() => openCreateEventAt(parseDate(slot.start))}
                  >
                    <span className="event-dot event-teal" />
                    <span>
                      <strong>
                        {shortDateFormatter.format(parseDate(slot.start))},{" "}
                        {timeFormatter.format(parseDate(slot.start))}
                      </strong>
                      <small>
                        Свободно 1 час до {timeFormatter.format(parseDate(slot.end))}
                      </small>
                    </span>
                  </button>
                ))
              ) : (
                !availabilityError && (
                  <EmptyState
                    label={
                      !session.appleConnected
                        ? "Календарь не подключен"
                        : availabilityLoading
                          ? "Загрузка"
                          : "Свободных окон нет"
                    }
                  />
                )
              )}
            </div>
          </div>
        </aside>

        <section className="main-panel">
          {!session.appleConnected && (
            <div className="connection-banner">
              <AlertTriangle size={18} />
              <span>
                Календарь пока не подключен. Авторизация доступна на{" "}
                <a href="/admin">/admin</a>.
              </span>
            </div>
          )}

          <div className="calendar-toolbar">
            <div className="date-controls">
              <button aria-label="Назад" type="button" onClick={goBack}>
                <ChevronLeft size={19} />
              </button>
              <button type="button" onClick={() => setCursor(startOfDay(new Date()))}>
                Сегодня
              </button>
              <button aria-label="Вперед" type="button" onClick={goForward}>
                <ChevronRight size={19} />
              </button>
            </div>
            <h1>{getVisibleTitle(view, cursor)}</h1>
            <div className="view-switch" role="tablist" aria-label="Вид календаря">
              {calendarViews.map((calendarView) => (
                <button
                  className={view === calendarView.id ? "active" : ""}
                  type="button"
                  key={calendarView.id}
                  role="tab"
                  aria-selected={view === calendarView.id}
                  onClick={() => setView(calendarView.id)}
                >
                  {calendarView.id === "month" && <CalendarDays size={16} />}
                  {calendarView.id === "week" && <Columns3 size={16} />}
                  {calendarView.id === "day" && <Clock3 size={16} />}
                  {calendarView.id === "agenda" && <LayoutList size={16} />}
                  {calendarView.label}
                </button>
              ))}
            </div>
          </div>

          {view === "month" && renderMonthView()}
          {view === "week" && renderWeekView()}
          {view === "day" && renderDayView()}
          {view === "agenda" && renderAgendaView()}
        </section>
      </div>

      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={closeModal}>
          <form className="event-modal compact-modal" onSubmit={requestSave} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span>Новое событие</span>
                <strong>Занято</strong>
              </div>
              <button aria-label="Закрыть" type="button" onClick={closeModal}>
                <X size={20} />
              </button>
            </div>

            {!confirming ? (
              <>
                <div className="privacy-note full">
                  <LockKeyhole size={18} />
                  <span>Будет создано приватное событие Busy.</span>
                </div>

                <label className="toggle-row full">
                  <input
                    type="checkbox"
                    checked={draft.allDay}
                    onChange={(event) => syncAllDay(event.target.checked)}
                  />
                  <span>Весь день</span>
                </label>

                <label className="field">
                  <span>Начало</span>
                  <input
                    type="datetime-local"
                    value={draft.start}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        start: event.target.value,
                      }))
                    }
                  />
                </label>

                <label className="field">
                  <span>Конец</span>
                  <input
                    type="datetime-local"
                    value={draft.end}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        end: event.target.value,
                      }))
                    }
                  />
                </label>

                {draftError && (
                  <div className="validation-message full">
                    <AlertTriangle size={17} />
                    {draftError}
                  </div>
                )}

                <div className="modal-actions">
                  <button className="ghost-button" type="button" onClick={closeModal}>
                    Отмена
                  </button>
                  <button className="primary-button" type="submit">
                    <Check size={17} />
                    Проверить
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="confirm-panel full">
                  <AlertTriangle size={22} />
                  <div>
                    <strong>Точно сохранить?</strong>
                    <span>
                      После сохранения это событие нельзя будет изменить через Calendar Proxy.
                    </span>
                    <small>
                      {shortDateFormatter.format(parseDate(draft.start))},{" "}
                      {draft.allDay
                        ? "весь день"
                        : `${timeFormatter.format(parseDate(draft.start))} - ${timeFormatter.format(
                            parseDate(draft.end),
                          )}`}
                    </small>
                  </div>
                </div>

                {draftError && (
                  <div className="validation-message full">
                    <AlertTriangle size={17} />
                    {draftError}
                  </div>
                )}

                <div className="modal-actions">
                  <button
                    className="ghost-button"
                    type="button"
                    onClick={() => setConfirming(false)}
                    disabled={saving}
                  >
                    Назад
                  </button>
                  <button
                    className="primary-button"
                    type="button"
                    onClick={saveEvent}
                    disabled={saving}
                  >
                    <Check size={17} />
                    {saving ? "Сохраняю" : "Да, сохранить"}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </main>
  );
}

function PositionedEvent({ event }: { event: BusyEvent }) {
  const start = parseDate(event.start);
  const end = parseDate(event.end);
  const dayStart = 8 * 60;
  const total = 12 * 60;
  const startMinutes = minutesSinceStartOfDay(start);
  const endMinutes = minutesSinceStartOfDay(end);
  const top = clamp(((startMinutes - dayStart) / total) * 100, 0, 98);
  const height = clamp(((endMinutes - startMinutes) / total) * 100, 6, 38);

  return (
    <div
      className={`positioned-event event-${event.color}`}
      style={{ top: `${top}%`, height: `${height}%` }}
      title={`Занято, ${eventTimeLabel(event)}`}
    >
      <strong>Занято</strong>
      <span>{eventTimeLabel(event)}</span>
    </div>
  );
}

function LoadingScreen() {
  return (
    <main className="auth-page">
      <div className="auth-card small">
        <RefreshCw size={24} />
        <strong>Загрузка</strong>
      </div>
    </main>
  );
}

function AdminPanel({
  onDisconnect,
  onLock,
}: {
  onDisconnect: () => void;
  onLock: () => void;
}) {
  return (
    <main className="auth-page">
      <section className="auth-card apple-card">
        <span className="auth-icon">
          <ShieldCheck size={24} />
        </span>
        <h1>Admin</h1>
        <div className="admin-status">
          <Check size={18} />
          <span>Календарь подключен. Публичный экран работает без пароля.</span>
        </div>
        <div className="auth-button-row">
          <a className="ghost-button link-button" href="/">
            Открыть календарь
          </a>
          <button className="primary-button" type="button" onClick={onDisconnect}>
            <X size={17} />
            Отключить
          </button>
        </div>
        <button className="ghost-button" type="button" onClick={onLock}>
          <LogOut size={17} />
          Выйти из admin
        </button>
      </section>
    </main>
  );
}

function PasswordGate({ onUnlocked }: { onUnlocked: () => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");

    try {
      await apiRequest("/api/admin/unlock", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      await onUnlocked();
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <span className="auth-icon">
          <LockKeyhole size={24} />
        </span>
        <h1>Calendar Proxy</h1>
        <label className="field full">
          <span>Пароль доступа</span>
          <input
            autoFocus
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {error && <div className="validation-message full">{error}</div>}
        <button className="primary-button" type="submit" disabled={loading}>
          <KeyRound size={18} />
          {loading ? "Проверяю" : "Войти"}
        </button>
      </form>
    </main>
  );
}

function AppleConnect({
  onConnected,
  onLock,
}: {
  onConnected: () => Promise<void>;
  onLock: () => void;
}) {
  const [appleId, setAppleId] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [serverUrl, setServerUrl] = useState("https://caldav.icloud.com/");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");

    try {
      await apiRequest("/api/admin/apple/connect", {
        method: "POST",
        body: JSON.stringify({ appleId, appPassword, serverUrl }),
      });
      await onConnected();
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-page">
      <form className="auth-card apple-card" onSubmit={submit}>
        <span className="auth-icon">
          <CalendarDays size={24} />
        </span>
        <h1>Apple Calendar</h1>
        <label className="field full">
          <span>Apple ID</span>
          <input
            autoFocus
            type="email"
            value={appleId}
            onChange={(event) => setAppleId(event.target.value)}
          />
        </label>
        <label className="field full">
          <span>App-specific password</span>
          <input
            type="password"
            value={appPassword}
            onChange={(event) => setAppPassword(event.target.value)}
          />
        </label>
        <label className="field full">
          <span>CalDAV URL</span>
          <input
            value={serverUrl}
            onChange={(event) => setServerUrl(event.target.value)}
          />
        </label>
        {error && <div className="validation-message full">{error}</div>}
        <div className="auth-button-row">
          <button className="ghost-button" type="button" onClick={onLock}>
            <LogOut size={17} />
            Выйти
          </button>
          <button className="primary-button" type="submit" disabled={loading}>
            <ShieldCheck size={18} />
            {loading ? "Подключаю" : "Подключить"}
          </button>
        </div>
      </form>
    </main>
  );
}
