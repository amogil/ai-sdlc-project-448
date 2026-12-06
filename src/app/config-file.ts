import type { Config, Group, Permission, Service, User } from "../domain/model";
import { hasRevocation } from "./permissions";
import type { RevokedPermission } from "./permissions";
import { isCanonicalInstant } from "./time";

// Формат выгрузки конфигурации:
//   {
//     "version": 1, 2 или 3,
//     "users": [{ "id", "name", "groupIds": [groupId] }],
//     "groups": [{ "id", "name" }],
//     "services": [{ "id", "name" }],
//     "permissions": [{ "id", "subject": { "type": "user" | "group", "id" }, "serviceId" }]
//   }
// Идентификаторы внутри списка уникальны. Разрешения и участие в группах ссылаются на
// существующие записи, иначе файл отвергается целиком. Версия 2 добавляет к разрешению
// необязательное поле validity с моментами startsAt и endsBefore в UTC.
// Версия 3 добавляет validity.revokedFrom. Выгрузка также указывает этот момент в revokedAt.

export const CONFIG_VERSION = 3;

export type ParseResult = { ok: true; config: Config } | { ok: false; errors: string[] };

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

export const exportConfig = (config: Config): string => {
  let version = 1;
  if (config.permissions.some(({ validity }) => validity?.revokedFrom !== undefined)) {
    const permissions = config.permissions.map((permission) => {
      const revokedAt = permission.validity?.revokedFrom;
      return revokedAt === undefined ? permission : { ...permission, revokedAt };
    });
    return JSON.stringify({ version: 3, ...config, permissions }, null, 2);
  } else if (config.permissions.some(({ validity }) => validity !== undefined)) {
    version = 2;
  }
  return JSON.stringify({ version, ...config }, null, 2);
};

const readList = <T>(
  root: Json,
  key: string,
  errors: string[],
  readItem: (item: Json, where: string, errors: string[]) => T | null,
): T[] => {
  const list = root[key];
  if (!Array.isArray(list)) {
    errors.push(`Поле ${key} должно быть списком`);
    return [];
  }
  const items: T[] = [];
  const ids = new Set<string>();
  list.forEach((item, index) => {
    const where = `${key}[${index}]`;
    if (!isObject(item)) {
      errors.push(`${where}: запись должна быть объектом`);
      return;
    }
    const before = errors.length;
    const read = readItem(item, where, errors);
    if (read === null || errors.length > before) {
      return;
    }
    const id = (read as { id: string }).id;
    if (ids.has(id)) {
      errors.push(`${where}: идентификатор «${id}» уже занят`);
      return;
    }
    ids.add(id);
    items.push(read);
  });
  return items;
};

const readText = (item: Json, field: string, where: string, errors: string[]): string => {
  const value = item[field];
  if (!isText(value)) {
    errors.push(`${where}: поле ${field} должно быть непустой строкой`);
    return "";
  }
  return value;
};

const readNamed = (item: Json, where: string, errors: string[]): Group | Service => ({
  id: readText(item, "id", where, errors),
  name: readText(item, "name", where, errors),
});

const readUser = (item: Json, where: string, errors: string[]): User => {
  const { groupIds } = item;
  if (!Array.isArray(groupIds) || !groupIds.every(isText)) {
    errors.push(`${where}: поле groupIds должно быть списком строк`);
  }
  return {
    ...readNamed(item, where, errors),
    groupIds: Array.isArray(groupIds) ? groupIds.filter(isText) : [],
  };
};

const readPermission = (
  item: Json,
  where: string,
  errors: string[],
  version: number,
): Permission | null => {
  const { subject, validity } = item;
  if (!isObject(subject)) {
    errors.push(`${where}: поле subject должно быть объектом`);
    return null;
  }
  if (subject.type !== "user" && subject.type !== "group") {
    errors.push(`${where}: тип субъекта должен быть user или group`);
    return null;
  }
  const permission: Permission = {
    id: readText(item, "id", where, errors),
    subject: { type: subject.type, id: readText(subject, "id", `${where}.subject`, errors) },
    serviceId: readText(item, "serviceId", where, errors),
  };
  if (Object.hasOwn(item, "revokedFrom")) {
    errors.push(`${where}: поле revokedFrom должно быть внутри validity`);
    return null;
  }
  if (
    Object.hasOwn(item, "revokedAt") &&
    (!isObject(validity) ||
      !isCanonicalInstant(item.revokedAt) ||
      item.revokedAt !== validity.revokedFrom)
  ) {
    errors.push(`${where}: revokedAt должен совпадать с validity.revokedFrom`);
    return null;
  }
  if (validity === undefined) {
    return permission;
  }
  if (version < 2) {
    errors.push(`${where}: поле validity доступно начиная с версии 2`);
    return null;
  }
  if (!isObject(validity)) {
    errors.push(`${where}: поле validity должно быть объектом`);
    return null;
  }
  const { startsAt, endsBefore, revokedFrom } = validity;
  if (!isCanonicalInstant(startsAt) || !isCanonicalInstant(endsBefore) || startsAt >= endsBefore) {
    errors.push(`${where}: validity должен содержать границы UTC в порядке начала и окончания`);
    return null;
  }
  if (revokedFrom === undefined) {
    return { ...permission, validity: { startsAt, endsBefore } };
  }
  if (
    version < 3 ||
    !isCanonicalInstant(revokedFrom) ||
    revokedFrom <= startsAt ||
    revokedFrom >= endsBefore
  ) {
    errors.push(`${where}: revokedFrom требует версии 3 и момента UTC внутри исходного срока`);
    return null;
  }
  return { ...permission, validity: { startsAt, endsBefore, revokedFrom } };
};

export const parseDetachedRevocations = (value: unknown): RevokedPermission[] | null => {
  if (!Array.isArray(value)) return null;
  const permissions: RevokedPermission[] = [];
  for (const item of value) {
    if (!isObject(item)) return null;
    const errors: string[] = [];
    const permission = readPermission(item, "Отзыв", errors, CONFIG_VERSION);
    if (errors.length || !permission || !hasRevocation(permission)) return null;
    permissions.push(permission);
  }
  return permissions;
};

const checkReferences = (config: Config, source: Json, errors: string[]): void => {
  const groups = new Set(config.groups.map(({ id }) => id));
  const users = new Set(config.users.map(({ id }) => id));
  const services = new Set(config.services.map(({ id }) => id));
  // Индексы берём из исходного списка, чтобы они совпадали с позицией в файле.
  const position = <T extends { id: string }>(key: string, item: T): number =>
    (source[key] as Json[]).findIndex((candidate) => candidate.id === item.id);

  for (const user of config.users) {
    for (const groupId of user.groupIds) {
      if (!groups.has(groupId)) {
        errors.push(`users[${position("users", user)}]: нет группы «${groupId}»`);
      }
    }
  }
  for (const permission of config.permissions) {
    const where = `permissions[${position("permissions", permission)}]`;
    const { subject } = permission;
    if (subject.type === "user" && !users.has(subject.id)) {
      errors.push(`${where}: нет пользователя «${subject.id}»`);
    }
    if (subject.type === "group" && !groups.has(subject.id)) {
      errors.push(`${where}: нет группы «${subject.id}»`);
    }
    if (!services.has(permission.serviceId)) {
      errors.push(`${where}: нет сервиса «${permission.serviceId}»`);
    }
  }
};

/** Проверяет файл целиком и ничего не меняет. Либо готовая конфигурация, либо список причин. */
export const parseConfigFile = (text: string): ParseResult => {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["Файл не разбирается как JSON"] };
  }
  if (!isObject(root)) {
    return { ok: false, errors: ["Файл должен содержать объект конфигурации"] };
  }
  const { version } = root;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return { ok: false, errors: ["Нет поля version с целым числом"] };
  }
  if (version > CONFIG_VERSION) {
    return {
      ok: false,
      errors: [`Версия формата ${version} новее поддерживаемой ${CONFIG_VERSION}`],
    };
  }

  const errors: string[] = [];
  const config: Config = {
    users: readList(root, "users", errors, readUser),
    groups: readList(root, "groups", errors, readNamed),
    services: readList(root, "services", errors, readNamed),
    permissions: readList(root, "permissions", errors, (item, where, errors) =>
      readPermission(item, where, errors, version),
    ),
  };
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  checkReferences(config, root, errors);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, config };
};
