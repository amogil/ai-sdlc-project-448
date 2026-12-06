import type { Config, Group, Permission, User } from "../domain/model";
import { preserveRevocations } from "./permissions";
import type { RevokedPermission } from "./permissions";
import { formatRevocation, formatValidity } from "./time";

type Changes<T> = {
  added: T[];
  removed: T[];
  changed: { before: T; after: T }[];
};

const compareById = <T extends { id: string }>(
  before: T[],
  after: T[],
  same: (left: T, right: T) => boolean,
): Changes<T> => {
  const previous = new Map(before.map((entry) => [entry.id, entry]));
  const next = new Map(after.map((entry) => [entry.id, entry]));
  const changed = after.flatMap((entry) => {
    const old = previous.get(entry.id);
    return old && !same(old, entry) ? [{ before: old, after: entry }] : [];
  });
  return {
    added: after.filter(({ id }) => !previous.has(id)),
    removed: before.filter(({ id }) => !next.has(id)),
    changed,
  };
};

const samePermission = (left: Permission, right: Permission): boolean =>
  left.subject.type === right.subject.type &&
  left.subject.id === right.subject.id &&
  left.serviceId === right.serviceId &&
  left.validity?.startsAt === right.validity?.startsAt &&
  left.validity?.endsBefore === right.validity?.endsBefore &&
  left.validity?.revokedFrom === right.validity?.revokedFrom;

const groupNames = (ids: string[], groups: Group[]) => {
  const names = new Map(groups.map(({ id, name }) => [id, name]));
  return ids.map((id) => names.get(id) ?? id).join(", ");
};

const membershipChanges = (before: Config, after: Config, users: Changes<User>): string[] =>
  users.changed.flatMap(({ before: old, after: user }) => {
    const added = user.groupIds.filter((id) => !old.groupIds.includes(id));
    const removed = old.groupIds.filter((id) => !user.groupIds.includes(id));
    return [
      ...(added.length
        ? [`${user.name} · добавится в группы ${groupNames(added, after.groups)}`]
        : []),
      ...(removed.length
        ? [`${old.name} · выйдет из групп ${groupNames(removed, before.groups)}`]
        : []),
    ];
  });

const describePermission = ({ id, subject, serviceId, validity }: Permission, config: Config) => {
  const subjects = subject.type === "user" ? config.users : config.groups;
  const subjectName = subjects.find((entry) => entry.id === subject.id)?.name;
  const name = subjectName ? `${subjectName} (${subject.id})` : subject.id;
  const subjectLabel = subject.type === "group" ? `Группа «${name}»` : name;
  const serviceName = config.services.find((entry) => entry.id === serviceId)?.name;
  const service = serviceName ? `${serviceName} (${serviceId})` : serviceId;
  const term = validity ? formatValidity(validity) : "бессрочно";
  const revocation = validity?.revokedFrom
    ? ` · отзыв с ${formatRevocation(validity.revokedFrom)}`
    : "";
  return `${subjectLabel} · ${service} · ${id} · ${term}${revocation}`;
};

const describeRevocation = (entry: RevokedPermission, config: Config) => {
  const subjects = entry.subject.type === "user" ? config.users : config.groups;
  const subjectName = subjects.find(({ id }) => id === entry.subject.id)?.name ?? entry.subject.id;
  const serviceName =
    config.services.find(({ id }) => id === entry.serviceId)?.name ?? entry.serviceId;
  return `${subjectName} · ${serviceName} · ${entry.id} · отзыв с ${formatRevocation(entry.validity.revokedFrom)}`;
};

const configSummary = (name: string, changes: Changes<{ id: string }>): string[] => {
  const { added, removed, changed } = changes;
  return added.length || removed.length || changed.length
    ? [
        `${name} · добавятся ${added.length}, исчезнут ${removed.length}, изменятся ${changed.length}`,
      ]
    : [];
};

export type ImportPreview = {
  added: { id: string; description: string }[];
  removed: { id: string; description: string }[];
  changed: { id: string; before: string; after: string }[];
  otherChanges: string[];
  revocations: { id: string; description: string }[];
};

export const buildImportPlan = (
  current: Config,
  imported: Config,
  detached: RevokedPermission[],
) => {
  const preserved = preserveRevocations(imported, [...detached, ...current.permissions]);
  const next = preserved.config;
  const permissions = compareById(current.permissions, next.permissions, samePermission);
  const users = compareById(
    current.users,
    next.users,
    (old, user) =>
      old.name === user.name &&
      new Set(old.groupIds).size === new Set(user.groupIds).size &&
      old.groupIds.every((id) => user.groupIds.includes(id)),
  );
  const sameName = (left: Group, right: Group) => left.name === right.name;
  const groups = compareById(current.groups, next.groups, sameName);
  const services = compareById(current.services, next.services, sameName);
  const keptForLater = preserved.detached.map(
    (entry) =>
      `${describeRevocation(entry, current)}. Разрешения нет в файле, сведения об отзыве сохранены для следующих импортов.`,
  );
  const preview: ImportPreview = {
    added: permissions.added.map((entry) => ({
      id: entry.id,
      description: describePermission(entry, next),
    })),
    removed: permissions.removed.map((entry) => ({
      id: entry.id,
      description: describePermission(entry, current),
    })),
    changed: permissions.changed.map(({ before, after }) => ({
      id: before.id,
      before: describePermission(before, current),
      after: describePermission(after, next),
    })),
    otherChanges: [
      ...configSummary("Пользователи", users),
      ...configSummary("Группы", groups),
      ...configSummary("Сервисы", services),
      ...membershipChanges(current, next, users),
    ],
    revocations: [
      ...preserved.retained.map((entry) => ({
        id: entry.id,
        description: describeRevocation(entry, next),
      })),
      ...preserved.detached.map((entry) => ({
        id: entry.id,
        description: `${describeRevocation(entry, current)}. Запись отсутствует в результате импорта. Отзыв сохранится для следующих импортов.`,
      })),
    ],
  };
  return {
    config: next,
    detached: preserved.detached,
    preview,
    notices: [
      ...preserved.restored.map(
        (entry) =>
          `${describeRevocation(entry, next)}. Использована локальная дата, поскольку запись в файле отличается.`,
      ),
      ...keptForLater,
    ],
  };
};
