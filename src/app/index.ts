import { useEffect, useRef, useState } from "react";
import { calculateAccess } from "../domain/access";
import type { AccessResult } from "../domain/access";
import type { Config, Permission, PermissionValidity, Subject } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { buildImportPlan } from "./import-preview";
import type { ImportPreview } from "./import-preview";
import { addPermission, removePermission } from "./permissions";
import { readSavedConfig, saveConfig, stateFromSnapshot, STORAGE_KEY } from "./storage";
import {
  isCanonicalInstant,
  localDate,
  localMinute,
  parseLocalMinute,
  startAfterLocalDay,
  startOfLocalDay,
} from "./time";

export type { AccessResult, AccessSource, PermissionStatus } from "../domain/access";
export type { Config, Group, Permission, Service, Subject, User } from "../domain/model";
export { formatRevocation, formatValidity, localDate } from "./time";

export type GrantPeriod =
  | { kind: "permanent" }
  | { kind: "temporary" | "precise"; first: string; last: string };
export type GrantResult = "granted" | "exists" | { error: string };
export type RevocationResult = { ok: true } | { ok: false; error: string };
export type PreparedImport = ImportPreview & { token: symbol };
export type PrepareImportResult =
  | { ok: true; preview: PreparedImport }
  | { ok: false; errors: string[] };
export type ImportResult =
  | { kind: "applied"; notices: string[]; saved: boolean }
  | { kind: "outdated"; preview: PreparedImport }
  | { kind: "error"; message: string };

type PendingImport = {
  imported: Config;
  plan: ReturnType<typeof buildImportPlan>;
  baseline: Config;
  snapshot: string | null | undefined;
  token: symbol;
};

const readBrowserSnapshot = () => {
  try {
    return readSavedConfig(window.localStorage);
  } catch {
    return undefined;
  }
};

const withConfigLock = async <T>(apply: () => T): Promise<T> =>
  navigator.locks ? navigator.locks.request(STORAGE_KEY, apply) : apply();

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
  currentMinute: string;
  isExpired: (permission: Permission) => boolean;
  deletePermission: (permissionId: string) => Promise<void>;
  setRevocation: (permissionId: string, date: string | null) => Promise<RevocationResult>;
  revocationStatus: (permission: Permission) => "scheduled" | "effective" | undefined;
  storageNotice: string;
  /** Текст файла экспорта для текущей конфигурации. */
  exportJson: () => string;
  prepareImport: (text: string) => PrepareImportResult;
  confirmImport: (token: symbol) => Promise<ImportResult>;
  cancelImport: () => void;
};

// Слой приложения единственный отдаёт компонентам конфигурацию и результат расчёта и единственный
// обращается к хранилищу браузера. Момент расчёта берётся здесь, модуль расчёта часы не читает.
export const useSimulator = (): Simulator => {
  const [initialSnapshot] = useState(readBrowserSnapshot);
  const [initialState] = useState(() => stateFromSnapshot(initialSnapshot));
  const snapshot = useRef(initialSnapshot);
  const [config, setConfig] = useState(initialState.config);
  const latestConfig = useRef(config);
  const detachedRevocations = useRef(initialState.detachedRevocations);
  const pendingImport = useRef<PendingImport | null>(null);
  const [storageNotice, setStorageNotice] = useState("");
  const [currentTime, setCurrentTime] = useState(() => Date.now());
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
      const timestamp = Date.now();
      setCurrentTime(timestamp);
      const boundary = boundaries.reduce(
        (nearest, candidate) =>
          candidate > timestamp && candidate < nearest ? candidate : nearest,
        Infinity,
      );
      if (document.visibilityState !== "hidden") {
        // Системное время может измениться, пока вкладка остаётся открытой.
        const untilNextMinute = 60_000 - (timestamp % 60_000);
        timer = window.setTimeout(refresh, Math.min(boundary - timestamp, untilNextMinute, 30_000));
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

  const replace = (next: Config, detached = detachedRevocations.current): boolean => {
    latestConfig.current = next;
    detachedRevocations.current = detached;
    setConfig(next);
    try {
      const saved = saveConfig(window.localStorage, next, detached);
      if (saved) snapshot.current = readBrowserSnapshot();
      return saved;
    } catch {
      return false;
    }
  };

  const syncSnapshot = (saved: string | null): boolean => {
    if (saved === snapshot.current) return false;
    snapshot.current = saved;
    const state = stateFromSnapshot(saved);
    latestConfig.current = state.config;
    detachedRevocations.current = state.detachedRevocations;
    setConfig(state.config);
    return true;
  };

  const mutate = async <T>(edit: (current: Config) => T, onConflict: T): Promise<T> =>
    withConfigLock(() => {
      const saved = readBrowserSnapshot();
      if (saved !== undefined && syncSnapshot(saved)) {
        setStorageNotice(
          "Конфигурация изменилась в другой вкладке. Проверьте данные и повторите действие.",
        );
        return onConflict;
      }
      setStorageNotice("");
      return edit(latestConfig.current);
    });

  const stageImport = (imported: Config): PreparedImport => {
    const baseline = latestConfig.current;
    const plan = buildImportPlan(baseline, imported, detachedRevocations.current);
    const token = Symbol();
    pendingImport.current = { imported, plan, baseline, snapshot: snapshot.current, token };
    return { ...plan.preview, token };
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
      const instant = (
        date === "" ? new Date() : (parseLocalMinute(date) ?? startOfLocalDay(date))
      )?.toISOString();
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
    const at = date === undefined ? new Date() : (parseLocalMinute(date) ?? startOfLocalDay(date));
    return at && calculateAccess(config, { userId, serviceId, at });
  }

  return {
    config,
    storageNotice,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    currentMinute: localMinute(new Date(currentTime)),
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
          if (period.kind !== "permanent") {
            if (!period.first || !period.last) {
              return { error: "Укажите обе даты" };
            }
            const precise = period.kind === "precise";
            const parse = precise ? parseLocalMinute : startOfLocalDay;
            const start = parse(period.first);
            const last = parse(period.last);
            if (!start || !last) {
              return { error: "Укажите существующие даты в часовом поясе браузера" };
            }
            if (last < start) {
              return { error: "Дата окончания раньше даты начала" };
            }
            const startsAt = start.toISOString();
            const endsBefore = (precise ? last : startAfterLocalDay(period.last)).toISOString();
            if (
              !isCanonicalInstant(startsAt) ||
              !isCanonicalInstant(endsBefore) ||
              startsAt >= endsBefore
            ) {
              return { error: "Границы срока нельзя сохранить в поддерживаемом формате" };
            }
            validity = { startsAt, endsBefore };
          }
          const next = addPermission(
            config,
            subject,
            serviceId,
            validity,
            Date.now(),
            detachedRevocations.current.map(({ id }) => id),
          );
          if (next === config) {
            return "exists";
          }
          replace(next);
          return "granted";
        },
        { error: "Выдача не сохранена" },
      ),
    deletePermission: (permissionId) =>
      mutate((config) => {
        replace(removePermission(config, permissionId));
      }, undefined),
    setRevocation: (permissionId, date) =>
      mutate<RevocationResult>((config) => setRevocation(config, permissionId, date), {
        ok: false,
        error: "Отзыв не сохранён",
      }),
    exportJson: () => exportConfig(config),
    prepareImport: (text) => {
      pendingImport.current = null;
      const result = parseConfigFile(text);
      return result.ok ? { ok: true, preview: stageImport(result.config) } : result;
    },
    cancelImport: () => {
      pendingImport.current = null;
    },
    confirmImport: async (token) => {
      try {
        return await withConfigLock<ImportResult>(() => {
          const pending = pendingImport.current;
          if (!pending || pending.token !== token) {
            return { kind: "error", message: "Предпросмотр больше недоступен." };
          }
          const saved = readBrowserSnapshot();
          if (saved === undefined) {
            return {
              kind: "error",
              message: "Не удалось проверить актуальность предпросмотра. Повторите попытку.",
            };
          }
          syncSnapshot(saved);
          setStorageNotice("");
          if (saved !== pending.snapshot || latestConfig.current !== pending.baseline) {
            return { kind: "outdated", preview: stageImport(pending.imported) };
          }
          pendingImport.current = null;
          const written = replace(pending.plan.config, pending.plan.detached);
          return { kind: "applied", saved: written, notices: pending.plan.notices };
        });
      } catch {
        return { kind: "error", message: "Не удалось подтвердить импорт. Повторите попытку." };
      }
    },
  };
};
