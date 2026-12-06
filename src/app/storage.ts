import type { Config } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { seedConfig } from "./seed";

export const STORAGE_KEY = "access-policy-simulator:config";
export const VERSIONED_STORAGE_KEY = `${STORAGE_KEY}:v2`;
const REVOCATION_STORAGE_KEY = `${STORAGE_KEY}:v3`;

export const readSavedConfig = (storage: Storage): string | null | undefined => {
  try {
    return (
      storage.getItem(REVOCATION_STORAGE_KEY) ??
      storage.getItem(VERSIONED_STORAGE_KEY) ??
      storage.getItem(STORAGE_KEY)
    );
  } catch {
    return undefined;
  }
};

export const configFromSnapshot = (saved: string | null | undefined): Config => {
  const result = saved == null ? undefined : parseConfigFile(saved);
  return result?.ok ? result.config : seedConfig;
};

/** Читает сохранённую конфигурацию. Пусто, повреждено или нарушает целостность: учебные данные. */
export const loadConfig = (storage: Storage): Config =>
  configFromSnapshot(readSavedConfig(storage));

export const saveConfig = (storage: Storage, config: Config): void => {
  try {
    if (
      config.permissions.some(({ validity }) => validity?.revokedFrom !== undefined) ||
      storage.getItem(REVOCATION_STORAGE_KEY) !== null
    ) {
      storage.setItem(REVOCATION_STORAGE_KEY, exportConfig(config));
      return;
    }
    // После перехода на новый ключ старые вкладки могут менять только прежнюю копию.
    const needsVersionedStorage =
      config.permissions.some(({ validity }) => validity !== undefined) ||
      storage.getItem(VERSIONED_STORAGE_KEY) !== null;
    storage.setItem(
      needsVersionedStorage ? VERSIONED_STORAGE_KEY : STORAGE_KEY,
      exportConfig(config),
    );
  } catch {
    // Хранилище может быть закрыто или переполнено. Работа в текущей вкладке продолжается.
  }
};
