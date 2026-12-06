export type User = { id: string; name: string; groupIds: string[] };

export type Group = { id: string; name: string };

export type Service = { id: string; name: string };

export type Subject = { type: "user" | "group"; id: string };

export type PermissionValidity = { startsAt: string; endsBefore: string; revokedFrom?: string };

export type Permission = {
  id: string;
  subject: Subject;
  serviceId: string;
  validity?: PermissionValidity;
};

export type Config = {
  users: User[];
  groups: Group[];
  services: Service[];
  permissions: Permission[];
};
