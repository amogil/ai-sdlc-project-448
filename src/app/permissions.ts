import type { Config, Permission, PermissionValidity, Subject } from "../domain/model";

export type RevokedPermission = Permission & {
  validity: PermissionValidity & { revokedFrom: string };
};

export const hasRevocation = (permission: Permission): permission is RevokedPermission =>
  permission.validity?.revokedFrom !== undefined;

const permissionIdentity = ({ id, subject, serviceId, validity }: Permission): string =>
  JSON.stringify([
    id,
    subject.type,
    subject.id,
    serviceId,
    validity?.startsAt,
    validity?.endsBefore,
  ]);

export const preserveRevocations = (imported: Config, local: Permission[]) => {
  const pending = new Map(
    local.filter(hasRevocation).map((entry) => [permissionIdentity(entry), entry]),
  );
  const restored: RevokedPermission[] = [];
  const retained: RevokedPermission[] = [];
  const permissions = imported.permissions.map((entry) => {
    const identity = permissionIdentity(entry);
    const saved = pending.get(identity);
    pending.delete(identity);
    if (!saved) return entry;
    retained.push(saved);
    if (saved.validity.revokedFrom === entry.validity?.revokedFrom) return entry;
    restored.push(saved);
    return { ...entry, validity: saved.validity };
  });
  return {
    config: { ...imported, permissions },
    restored,
    retained,
    detached: [...pending.values()],
  };
};

const sameSubject = (left: Subject, right: Subject): boolean =>
  left.type === right.type && left.id === right.id;

const nextPermissionId = (config: Config, reservedIds: string[]): string => {
  const taken = new Set([...config.permissions.map(({ id }) => id), ...reservedIds]);
  let number = config.permissions.length + 1;
  while (taken.has(`p${number}`)) {
    number += 1;
  }
  return `p${number}`;
};

export const addPermission = (
  config: Config,
  subject: Subject,
  serviceId: string,
  validity?: PermissionValidity,
  at?: number,
  reservedIds: string[] = [],
): Config => {
  const exists = config.permissions.some(
    (permission) =>
      sameSubject(permission.subject, subject) &&
      permission.serviceId === serviceId &&
      permission.validity?.startsAt === validity?.startsAt &&
      permission.validity?.endsBefore === validity?.endsBefore &&
      !(
        permission.validity?.revokedFrom &&
        at !== undefined &&
        Date.parse(permission.validity.revokedFrom) <= at
      ),
  );
  if (exists) {
    return config;
  }
  return {
    ...config,
    permissions: [
      ...config.permissions,
      {
        id: nextPermissionId(config, reservedIds),
        subject: { ...subject },
        serviceId,
        ...(validity && { validity }),
      },
    ],
  };
};

/** Снимает ровно одно разрешение по идентификатору. Остальные источники доступа не трогает. */
export const removePermission = (config: Config, permissionId: string): Config => ({
  ...config,
  permissions: config.permissions.filter(({ id }) => id !== permissionId),
});
