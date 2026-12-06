import type { Config, PermissionValidity } from "./model";

export type AccessQuery = {
  userId: string;
  serviceId: string;
  /** Момент расчёта. Модуль не читает часы, время приходит от вызывающего. */
  at: Date;
};

export type AccessSource =
  | { kind: "direct"; permissionId: string }
  | { kind: "group"; permissionId: string; groupId: string };

export type PermissionStatus = "active" | "upcoming" | "expired" | "revoked";

export type PermissionEvaluation = { source: AccessSource; status: PermissionStatus };

export type AccessResult = {
  granted: boolean;
  sources: AccessSource[];
  permissions: PermissionEvaluation[];
};

const evaluateValidity = (
  validity: PermissionValidity | undefined,
  at: number,
): PermissionStatus => {
  if (!validity) return "active";
  const startsAt = Date.parse(validity.startsAt);
  if (!(at >= startsAt)) return "upcoming";
  const endsBefore = Date.parse(validity.endsBefore);
  if (validity.revokedFrom !== undefined) {
    const revokedFrom = Date.parse(validity.revokedFrom);
    if (!(startsAt < revokedFrom && revokedFrom < endsBefore) || at >= revokedFrom) {
      return "revoked";
    }
  }
  return at < endsBefore ? "active" : "expired";
};

export const calculateAccess = (config: Config, query: AccessQuery): AccessResult => {
  const user = config.users.find((candidate) => candidate.id === query.userId);
  const groupIds = user?.groupIds ?? [];
  const at = query.at.getTime();
  const forService = config.permissions.filter(({ serviceId }) => serviceId === query.serviceId);

  const direct: PermissionEvaluation[] = forService
    .filter(({ subject }) => subject.type === "user" && subject.id === query.userId)
    .map(({ id, validity }) => ({
      source: { kind: "direct", permissionId: id },
      status: evaluateValidity(validity, at),
    }));
  const viaGroups: PermissionEvaluation[] = forService
    .filter(({ subject }) => subject.type === "group" && groupIds.includes(subject.id))
    .map(({ id, subject, validity }) => ({
      source: { kind: "group", permissionId: id, groupId: subject.id },
      status: evaluateValidity(validity, at),
    }));

  // Прямые источники идут первыми, групповые следуют в порядке разрешений.
  const permissions = [...direct, ...viaGroups];
  const sources = permissions
    .filter(({ status }) => status === "active")
    .map(({ source }) => source);

  return { granted: sources.length > 0, sources, permissions };
};
