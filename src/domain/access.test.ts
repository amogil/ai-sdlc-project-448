import { describe, expect, it } from "vitest";
import { calculateAccess } from "./access";
import type { Config } from "./model";

const config: Config = {
  users: [
    { id: "anna", name: "Анна Белова", groupIds: ["accounting", "support"] },
    { id: "boris", name: "Борис Каримов", groupIds: ["support"] },
    { id: "vera", name: "Вера Лисицына", groupIds: [] },
  ],
  groups: [
    { id: "accounting", name: "Бухгалтерия" },
    { id: "support", name: "Поддержка" },
  ],
  services: [
    { id: "ledger", name: "Учёт" },
    { id: "mail", name: "Почта" },
  ],
  permissions: [
    { id: "p1", subject: { type: "user", id: "boris" }, serviceId: "ledger" },
    { id: "p2", subject: { type: "group", id: "accounting" }, serviceId: "ledger" },
    { id: "p3", subject: { type: "group", id: "support" }, serviceId: "mail" },
    { id: "p4", subject: { type: "user", id: "anna" }, serviceId: "mail" },
  ],
};

const at = new Date("2026-10-06T12:00:00Z");

describe("calculateAccess", () => {
  it("сохраняет источник до отзыва и исключает его на точной границе", () => {
    const revokedFrom = "2026-12-11T00:00:00.000Z";
    const timed = {
      ...config,
      permissions: config.permissions.map((permission) =>
        permission.id === "p4"
          ? {
              ...permission,
              validity: {
                startsAt: "2026-12-07T00:00:00.000Z",
                endsBefore: "2026-12-21T00:00:00.000Z",
                revokedFrom,
              },
            }
          : permission,
      ),
    };
    const check = (instant: string) =>
      calculateAccess(timed, { userId: "anna", serviceId: "mail", at: new Date(instant) });
    expect(
      check("2026-12-10T23:59:59.999Z").sources.map(({ permissionId }) => permissionId),
    ).toEqual(["p4", "p3"]);
    expect(check(revokedFrom)).toMatchObject({
      granted: true,
      sources: [{ kind: "group", permissionId: "p3", groupId: "support" }],
    });
    expect(check("2026-12-10T23:59:59.999Z").permissions).toEqual([
      { source: { kind: "direct", permissionId: "p4" }, status: "active" },
      { source: { kind: "group", permissionId: "p3", groupId: "support" }, status: "active" },
    ]);
    for (const instant of [revokedFrom, "2026-12-21T00:00:00.000Z"]) {
      expect(check(instant).permissions).toEqual([
        { source: { kind: "direct", permissionId: "p4" }, status: "revoked" },
        { source: { kind: "group", permissionId: "p3", groupId: "support" }, status: "active" },
      ]);
    }
  });

  it.each(["", "invalid", "2026-12-21T00:00:00.000Z"])(
    "не даёт доступ по разрешению с некорректной границей отзыва %j",
    (revokedFrom) => {
      const timed = {
        ...config,
        permissions: [
          {
            ...config.permissions[3]!,
            validity: {
              startsAt: "2026-12-07T00:00:00.000Z",
              endsBefore: "2026-12-21T00:00:00.000Z",
              revokedFrom,
            },
          },
        ],
      };
      const result = calculateAccess(timed, {
        userId: "anna",
        serviceId: "mail",
        at: new Date("2026-12-10T00:00:00.000Z"),
      });
      expect(result.granted).toBe(false);
      expect(result.sources).toEqual([]);
    },
  );

  it("учитывает оба вида разрешений только внутри их точных границ", () => {
    const validity = {
      startsAt: "2026-12-07T00:00:00.000Z",
      endsBefore: "2026-12-21T00:00:00.000Z",
    };
    const timed = {
      ...config,
      permissions: config.permissions.map((permission) =>
        permission.serviceId === "mail" ? { ...permission, validity } : permission,
      ),
    };
    const check = (instant: string) =>
      calculateAccess(timed, { userId: "anna", serviceId: "mail", at: new Date(instant) });
    const active = {
      granted: true,
      sources: [
        { kind: "direct", permissionId: "p4" },
        { kind: "group", permissionId: "p3", groupId: "support" },
      ],
    };

    const inactive = { granted: false, sources: [] };
    expect(check("2026-12-06T23:59:59.999Z")).toEqual({
      ...inactive,
      permissions: active.sources.map((source) => ({ source, status: "upcoming" })),
    });
    expect(check(validity.startsAt)).toEqual({
      ...active,
      permissions: active.sources.map((source) => ({ source, status: "active" })),
    });
    expect(check("2026-12-20T23:59:59.999Z")).toMatchObject(active);
    expect(check(validity.endsBefore)).toEqual({
      ...inactive,
      permissions: active.sources.map((source) => ({ source, status: "expired" })),
    });
    timed.permissions = timed.permissions.map((permission) =>
      permission.id === "p3" ? config.permissions[2]! : permission,
    );
    expect(check(validity.endsBefore)).toMatchObject({
      granted: true,
      sources: [active.sources[1]],
    });
  });

  it("даёт доступ по прямому разрешению", () => {
    const result = calculateAccess(config, { userId: "boris", serviceId: "ledger", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([{ kind: "direct", permissionId: "p1" }]);
  });

  it("даёт доступ по разрешению группы", () => {
    const result = calculateAccess(config, { userId: "boris", serviceId: "mail", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([{ kind: "group", permissionId: "p3", groupId: "support" }]);
  });

  it("называет прямой и групповой источники вместе", () => {
    const result = calculateAccess(config, { userId: "anna", serviceId: "mail", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([
      { kind: "direct", permissionId: "p4" },
      { kind: "group", permissionId: "p3", groupId: "support" },
    ]);
  });

  it("называет источники нескольких групп", () => {
    const result = calculateAccess(config, { userId: "anna", serviceId: "ledger", at });

    expect(result.sources).toEqual([{ kind: "group", permissionId: "p2", groupId: "accounting" }]);
  });

  it("не даёт доступ без разрешений", () => {
    const result = calculateAccess(config, { userId: "vera", serviceId: "ledger", at });

    expect(result).toEqual({ granted: false, sources: [], permissions: [] });
  });

  it("исключает разрешения других сотрудников, групп и сервисов", () => {
    const mail = calculateAccess(config, { userId: "boris", serviceId: "mail", at });
    expect(mail.permissions).toEqual([
      { source: { kind: "group", permissionId: "p3", groupId: "support" }, status: "active" },
    ]);
    const ledger = calculateAccess(config, { userId: "boris", serviceId: "ledger", at });
    expect(ledger.permissions).toEqual([
      { source: { kind: "direct", permissionId: "p1" }, status: "active" },
    ]);
  });

  it("принимает момент расчёта параметром и даёт тот же ответ в любое время", () => {
    const early = calculateAccess(config, {
      userId: "boris",
      serviceId: "ledger",
      at: new Date("2020-01-01T00:00:00Z"),
    });
    const late = calculateAccess(config, {
      userId: "boris",
      serviceId: "ledger",
      at: new Date("2040-01-01T00:00:00Z"),
    });

    expect(early).toEqual(late);
  });
});
