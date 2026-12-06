import type { Config } from "../domain/model";
import { exportConfig, parseConfigFile, parseDetachedRevocations } from "./config-file";
import { hasRevocation } from "./permissions";
import type { RevokedPermission } from "./permissions";
import { seedConfig } from "./seed";

export const STORAGE_KEY = "access-policy-simulator:config";
export const VERSIONED_STORAGE_KEY = `${STORAGE_KEY}:v2`;
const REVOCATION_STORAGE_KEY = `${STORAGE_KEY}:v3`;
const STATE_STORAGE_KEY = `${STORAGE_KEY}:v4`;

type SavedState = { config: Config; detachedRevocations: RevokedPermission[] };

export const readSavedConfig = (storage: Storage): string | null | undefined => {
  try {
    return (
      storage.getItem(STATE_STORAGE_KEY) ??
      storage.getItem(REVOCATION_STORAGE_KEY) ??
      storage.getItem(VERSIONED_STORAGE_KEY) ??
      storage.getItem(STORAGE_KEY)
    );
  } catch {
    return undefined;
  }
};

export const stateFromSnapshot = (saved: string | null | undefined): SavedState => {
  const fallback = { config: seedConfig, detachedRevocations: [] };
  if (saved == null) return fallback;
  try {
    const value = JSON.parse(saved);
    if (value?.version === 4) {
      const result = parseConfigFile(JSON.stringify(value.config ?? null));
      const detachedRevocations = parseDetachedRevocations(value.detachedRevocations);
      return result.ok && detachedRevocations
        ? { config: result.config, detachedRevocations }
        : fallback;
    }
    const result = parseConfigFile(saved);
    return result.ok ? { config: result.config, detachedRevocations: [] } : fallback;
  } catch {
    return fallback;
  }
};

/** Читает сохранённую конфигурацию. Пусто, повреждено или нарушает целостность: учебные данные. */
export const loadConfig = (storage: Storage): Config =>
  stateFromSnapshot(readSavedConfig(storage)).config;

export const saveConfig = (
  storage: Storage,
  config: Config,
  detachedRevocations: RevokedPermission[] = [],
): boolean => {
  try {
    if (
      detachedRevocations.length > 0 ||
      config.permissions.some(hasRevocation) ||
      storage.getItem(STATE_STORAGE_KEY) !== null ||
      storage.getItem(REVOCATION_STORAGE_KEY) !== null
    ) {
      storage.setItem(
        STATE_STORAGE_KEY,
        JSON.stringify({
          version: 4,
          config: JSON.parse(exportConfig(config)),
          detachedRevocations,
        }),
      );
      return true;
    }
    // После перехода на новый ключ старые вкладки могут менять только прежнюю копию.
    const needsVersionedStorage =
      config.permissions.some(({ validity }) => validity !== undefined) ||
      storage.getItem(VERSIONED_STORAGE_KEY) !== null;
    storage.setItem(
      needsVersionedStorage ? VERSIONED_STORAGE_KEY : STORAGE_KEY,
      exportConfig(config),
    );
    return true;
  } catch {
    // Хранилище может быть закрыто или переполнено. Работа в текущей вкладке продолжается.
    return false;
  }
};
