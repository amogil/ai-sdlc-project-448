import { useEffect, useReducer, useRef, useState } from "react";
import { calculateAccess } from "../domain/access";
import type { AccessResult } from "../domain/access";
import type { Config, Permission, PermissionValidity, Subject } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { addPermission, removePermission } from "./permissions";
import { configFromSnapshot, readSavedConfig, saveConfig, STORAGE_KEY } from "./storage";
import { isCanonicalInstant, localDate, startAfterLocalDay, startOfLocalDay } from "./time";

export type { AccessResult, AccessSource, PermissionStatus } from "../domain/access";
export type { Config, Group, Permission, Service, Subject, User } from "../domain/model";
export { formatRevocation, formatValidity, localDate } from "./time";

export type GrantPeriod =
  | { kind: "permanent" }
  | { kind: "temporary"; first: string; last: string };
export type GrantResult = "granted" | "exists" | { error: string };
export type RevocationResult = { ok: true } | { ok: false; error: string };
export type ImportResult = { ok: true } | { ok: false; errors: string[] };

type CheckAccess = {
  (userId: string, serviceId: string): AccessResult;
  (userId: string, serviceId: string, date: string): AccessResult | null;
};

export type Simulator = {
  config: Config;
  checkAccess: CheckAccess;
  grantPermission: (
    subject: Subject,
    serviceId: string,
    period: GrantPeriod,
  ) => Promise<GrantResult>;
  timeZone: string;
  isExpired: (permission: Permission) => boolean;
  deletePermission: (permissionId: string) => Promise<void>;
  setRevocation: (permissionId: string, date: string | null) => Promise<RevocationResult>;
  revocationStatus: (permission: Permission) => "scheduled" | "effective" | undefined;
  storageNotice: string;
  /** Текст файла экспорта для текущей конфигурации. */
  exportJson: () => string;
  /** Проверяет файл целиком. При ошибке конфигурация не меняется, при успехе заменяется и сохраняется. */
  importJson: (text: string) => Promise<ImportResult>;
};

// Слой приложения единственный отдаёт компонентам конфигурацию и результат расчёта и единственный
// обращается к хранилищу браузера. Момент расчёта берётся здесь, модуль расчёта часы не читает.
export const useSimulator = (): Simulator => {
  const [initialSnapshot] = useState(() => readSavedConfig(window.localStorage));
  const snapshot = useRef(initialSnapshot);
  const [config, setConfig] = useState(() => configFromSnapshot(initialSnapshot));
  const latestConfig = useRef(config);
  const [storageNotice, setStorageNotice] = useState("");
  const [, refreshAccess] = useReducer((revision: number) => revision + 1, 0);
  const { permissions } = config;

  useEffect(() => {
    let timer: number | undefined;
    const boundaries = permissions.flatMap(({ validity }) =>
      validity
        ? [Date.parse(validity.startsAt), Date.parse(validity.revokedFrom ?? validity.endsBefore)]
        : [],
    );
    const refresh = () => {
      window.clearTimeout(timer);
      refreshAccess();
      const timestamp = Date.now();
      const boundary = boundaries.reduce(
        (nearest, candidate) =>
          candidate > timestamp && candidate < nearest ? candidate : nearest,
        Infinity,
      );
      if (boundaries.length > 0 && document.visibilityState !== "hidden") {
        // Системное время может измениться, пока вкладка остаётся открытой.
        timer = window.setTimeout(refresh, Math.min(boundary - timestamp, 30_000));
      }
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [permissions]);

  const replace = (next: Config): void => {
    latestConfig.current = next;
    setConfig(next);
    saveConfig(window.localStorage, next);
    snapshot.current = readSavedConfig(window.localStorage);
  };

  const mutate = async <T>(edit: (current: Config) => T, onConflict: T): Promise<T> => {
    const apply = () => {
      const saved = readSavedConfig(window.localStorage);
      if (saved !== undefined && saved !== snapshot.current) {
        snapshot.current = saved;
        latestConfig.current = configFromSnapshot(saved);
        setConfig(latestConfig.current);
        setStorageNotice(
          "Конфигурация изменилась в другой вкладке. Проверьте данные и повторите действие.",
        );
        return onConflict;
      }
      setStorageNotice("");
      return edit(latestConfig.current);
    };
    // Чтение и запись выполняются под одной блокировкой между вкладками.
    return navigator.locks ? navigator.locks.request(STORAGE_KEY, apply) : apply();
  };

  const setRevocation = (
    config: Config,
    permissionId: string,
    date: string | null,
  ): RevocationResult => {
    const permission = config.permissions.find(({ id }) => id === permissionId);
    const validity = permission?.validity;
    if (!validity) {
      return { ok: false, error: "Выберите существующее временное разрешение" };
    }
    const { startsAt, endsBefore, revokedFrom } = validity;
    if (revokedFrom && Date.parse(revokedFrom) <= Date.now()) {
      return { ok: false, error: "Отзыв уже вступил в силу" };
    }
    let nextValidity: PermissionValidity = { startsAt, endsBefore };
    if (date !== null) {
      if (revokedFrom && date === localDate(new Date(revokedFrom))) {
        return { ok: true };
      }
      const instant = startOfLocalDay(date)?.toISOString();
      if (!isCanonicalInstant(instant)) {
        return { ok: false, error: "Укажите допустимую дату отзыва в часовом поясе браузера" };
      }
      if (instant <= startsAt || instant >= endsBefore) {
        return { ok: false, error: "Дата отзыва должна быть внутри исходного срока" };
      }
      nextValidity = { ...nextValidity, revokedFrom: instant };
    } else if (!revokedFrom) {
      return { ok: true };
    }
    replace({
      ...config,
      permissions: config.permissions.map((entry) =>
        entry === permission ? { ...entry, validity: nextValidity } : entry,
      ),
    });
    return { ok: true };
  };

  function checkAccess(userId: string, serviceId: string): AccessResult;
  function checkAccess(userId: string, serviceId: string, date: string): AccessResult | null;
  function checkAccess(userId: string, serviceId: string, date?: string): AccessResult | null {
    const at = date === undefined ? new Date() : startOfLocalDay(date);
    return at && calculateAccess(config, { userId, serviceId, at });
  }

  return {
    config,
    storageNotice,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    isExpired: ({ validity }) =>
      Boolean(validity && !validity.revokedFrom && Date.parse(validity.endsBefore) <= Date.now()),
    revocationStatus: ({ validity }) => {
      if (!validity?.revokedFrom) return undefined;
      return Date.parse(validity.revokedFrom) <= Date.now() ? "effective" : "scheduled";
    },
    checkAccess,
    grantPermission: (subject, serviceId, period) =>
      mutate<GrantResult>(
        (config) => {
          const subjects = subject.type === "user" ? config.users : config.groups;
          if (
            !subjects.some(({ id }) => id === subject.id) ||
            !config.services.some(({ id }) => id === serviceId)
          ) {
            return { error: "Выберите существующего сотрудника или группу и сервис" };
          }
          let validity: PermissionValidity | undefined;
          if (period.kind === "temporary") {
            if (!period.first || !period.last) {
              return { error: "Укажите обе даты" };
            }
            const start = startOfLocalDay(period.first);
            const last = startOfLocalDay(period.last);
            if (!start || !last) {
              return { error: "Укажите существующие даты в часовом поясе браузера" };
            }
            if (last < start) {
              return { error: "Дата окончания раньше даты начала" };
            }
            const startsAt = start.toISOString();
            const endsBefore = startAfterLocalDay(period.last).toISOString();
            if (
              !isCanonicalInstant(startsAt) ||
              !isCanonicalInstant(endsBefore) ||
              startsAt >= endsBefore
            ) {
              return { error: "Границы срока нельзя сохранить в поддерживаемом формате" };
            }
            validity = { startsAt, endsBefore };
          }
          const next = addPermission(config, subject, serviceId, validity, Date.now());
          if (next === config) {
            return "exists";
          }
          replace(next);
          return "granted";
        },
        { error: "Выдача не сохранена" },
      ),
    deletePermission: (permissionId) =>
      mutate((config) => replace(removePermission(config, permissionId)), undefined),
    setRevocation: (permissionId, date) =>
      mutate<RevocationResult>((config) => setRevocation(config, permissionId, date), {
        ok: false,
        error: "Отзыв не сохранён",
      }),
    exportJson: () => exportConfig(config),
    importJson: async (text) => {
      const result = parseConfigFile(text);
      if (!result.ok) {
        return result;
      }
      return mutate<ImportResult>(
        () => {
          replace(result.config);
          return { ok: true };
        },
        { ok: false, errors: ["Импорт не применён"] },
      );
    },
  };
};
