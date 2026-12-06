import type { Config } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { seedConfig } from "./seed";

export const STORAGE_KEY = "access-policy-simulator:config";
export const VERSIONED_STORAGE_KEY = `${STORAGE_KEY}:v2`;

/** Читает сохранённую конфигурацию. Пусто, повреждено или нарушает целостность: учебные данные. */
export const loadConfig = (storage: Storage): Config => {
  try {
    const saved = storage.getItem(VERSIONED_STORAGE_KEY) ?? storage.getItem(STORAGE_KEY);
    if (saved === null) {
      return seedConfig;
    }
    const result = parseConfigFile(saved);
    return result.ok ? result.config : seedConfig;
  } catch {
    return seedConfig;
  }
};

export const saveConfig = (storage: Storage, config: Config): void => {
  try {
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
