import { useEffect, useReducer, useState } from "react";
import { calculateAccess } from "../domain/access";
import type { AccessResult } from "../domain/access";
import type { Config, Permission, PermissionValidity, Subject } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { addPermission, removePermission } from "./permissions";
import { loadConfig, saveConfig } from "./storage";
import { isCanonicalInstant, startAfterLocalDay, startOfLocalDay } from "./time";

export type { AccessResult, AccessSource } from "../domain/access";
export type { Config, Group, Permission, Service, Subject, User } from "../domain/model";
export { formatValidity } from "./time";

export type GrantPeriod =
  | { kind: "permanent" }
  | { kind: "temporary"; first: string; last: string };
export type GrantResult = "granted" | "exists" | { error: string };
export type ImportResult = { ok: true } | { ok: false; errors: string[] };

type CheckAccess = {
  (userId: string, serviceId: string): AccessResult;
  (userId: string, serviceId: string, date: string): AccessResult | null;
};

export type Simulator = {
  config: Config;
  checkAccess: CheckAccess;
  grantPermission: (subject: Subject, serviceId: string, period: GrantPeriod) => GrantResult;
  timeZone: string;
  isExpired: (permission: Permission) => boolean;
  revokePermission: (permissionId: string) => void;
  /** Текст файла экспорта для текущей конфигурации. */
  exportJson: () => string;
  /** Проверяет файл целиком. При ошибке конфигурация не меняется, при успехе заменяется и сохраняется. */
  importJson: (text: string) => ImportResult;
};

// Слой приложения единственный отдаёт компонентам конфигурацию и результат расчёта и единственный
// обращается к хранилищу браузера. Момент расчёта берётся здесь, модуль расчёта часы не читает.
export const useSimulator = (): Simulator => {
  const [config, setConfig] = useState<Config>(() => loadConfig(window.localStorage));
  const [, refreshAccess] = useReducer((revision: number) => revision + 1, 0);
  const { permissions } = config;

  useEffect(() => {
    let timer: number | undefined;
    const boundaries = permissions.flatMap(({ validity }) =>
      validity ? [Date.parse(validity.startsAt), Date.parse(validity.endsBefore)] : [],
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
    setConfig(next);
    saveConfig(window.localStorage, next);
  };

  function checkAccess(userId: string, serviceId: string): AccessResult;
  function checkAccess(userId: string, serviceId: string, date: string): AccessResult | null;
  function checkAccess(userId: string, serviceId: string, date?: string): AccessResult | null {
    const at = date === undefined ? new Date() : startOfLocalDay(date);
    return at && calculateAccess(config, { userId, serviceId, at });
  }

  return {
    config,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    isExpired: ({ validity }) => Boolean(validity && Date.parse(validity.endsBefore) <= Date.now()),
    checkAccess,
    grantPermission: (subject, serviceId, period) => {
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
      const next = addPermission(config, subject, serviceId, validity);
      if (next === config) {
        return "exists";
      }
      replace(next);
      return "granted";
    },
    revokePermission: (permissionId) => replace(removePermission(config, permissionId)),
    exportJson: () => exportConfig(config),
    importJson: (text) => {
      const result = parseConfigFile(text);
      if (!result.ok) {
        return result;
      }
      replace(result.config);
      return { ok: true };
    },
  };
};
