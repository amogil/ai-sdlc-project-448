export const localDate = (instant: Date): string => {
  const year = String(instant.getFullYear()).padStart(4, "0");
  const month = String(instant.getMonth() + 1).padStart(2, "0");
  const day = String(instant.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const localMinute = (instant: Date): string =>
  `${localDate(instant)}T${String(instant.getHours()).padStart(2, "0")}:${String(instant.getMinutes()).padStart(2, "0")}`;

export const parseLocalMinute = (value: string): Date | null => {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const instant = new Date(value);
  return localMinute(instant) === value ? instant : null;
};

const firstInstantOfDay = (candidate: Date): Date => {
  const date = localDate(candidate);
  let upper = candidate.getTime();
  const elapsed =
    ((candidate.getHours() * 60 + candidate.getMinutes()) * 60 + candidate.getSeconds()) * 1_000 +
    candidate.getMilliseconds();
  // При пропущенной полуночи Date сдвигает время на размер скачка.
  // Переход мог начаться накануне, поэтому находим первый момент новой даты.
  let lower = upper - elapsed - 1;
  while (upper - lower > 1) {
    const middle = lower + Math.floor((upper - lower) / 2);
    if (localDate(new Date(middle)) === date) {
      upper = middle;
    } else {
      lower = middle;
    }
  }
  return new Date(upper);
};

export const startOfLocalDay = (value: string): Date | null => {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) {
    return null;
  }
  const start = new Date(`${value}T00:00:00`);
  return localDate(start) === value ? firstInstantOfDay(start) : null;
};

export const startAfterLocalDay = (value: string): Date => {
  // Сначала меняем календарную дату, затем независимо вычисляем местную границу.
  const next = new Date(`${value}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return firstInstantOfDay(new Date(next.toISOString().slice(0, -1)));
};

const formatDate = (instant: Date): string => instant.toLocaleDateString("ru-RU");
const formatDateTime = (instant: Date): string =>
  instant.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    fractionalSecondDigits: instant.getMilliseconds() ? 3 : undefined,
    timeZoneName: "longOffset",
  });
const atFirstMidnight = (instant: Date): boolean =>
  instant.getFullYear() > 0 &&
  new Date(`${localDate(instant)}T00:00:00`).getTime() === instant.getTime() &&
  instant.getHours() === 0;

export const formatValidity = (validity: { startsAt: string; endsBefore: string }): string => {
  const start = new Date(validity.startsAt);
  const end = new Date(validity.endsBefore);
  if (atFirstMidnight(start) && atFirstMidnight(end)) {
    return `${formatDate(start)} – ${formatDate(new Date(end.getTime() - 1))}`;
  }
  return `${formatDateTime(start)} – до ${formatDateTime(end)}`;
};

export const formatRevocation = (value: string): string => {
  const instant = new Date(value);
  // При повторной полуночи сравниваем смещение сразу до и после возможного перевода часов.
  const offsetChanges =
    new Date(instant.getTime() - 86_400_000).getTimezoneOffset() !==
    new Date(instant.getTime() + 86_400_000).getTimezoneOffset();
  return atFirstMidnight(instant) && !offsetChanges ? formatDate(instant) : formatDateTime(instant);
};

export const isCanonicalInstant = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) {
    return false;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
};
