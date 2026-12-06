import { Button, Group, NativeSelect, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { useState } from "react";
import { formatValidity } from "../app";
import type { Config, GrantPeriod, GrantResult, Permission, Subject } from "../app";

type Props = {
  config: Config;
  onGrant: (subject: Subject, serviceId: string, period: GrantPeriod) => GrantResult;
  onRevoke: (permissionId: string) => void;
  timeZone: string;
  isExpired: (permission: Permission) => boolean;
};

const subjectName = (subject: Subject, config: Config): string => {
  if (subject.type === "user") {
    return config.users.find(({ id }) => id === subject.id)?.name ?? subject.id;
  }
  const name = config.groups.find(({ id }) => id === subject.id)?.name ?? subject.id;
  return `Группа «${name}»`;
};

const describePermission = (permission: Permission, config: Config): string => {
  const service = config.services.find(({ id }) => id === permission.serviceId);
  return `${subjectName(permission.subject, config)}: ${service?.name ?? permission.serviceId}`;
};

const toSubject = (value: string): Subject | null => {
  const separator = value.indexOf(":");
  const type = value.slice(0, separator);
  const id = value.slice(separator + 1);
  return (type === "user" || type === "group") && id ? { type, id } : null;
};

export const PermissionsPanel = ({ config, onGrant, onRevoke, timeZone, isExpired }: Props) => {
  const [subjectValue, setSubjectValue] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [kind, setKind] = useState("");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [result, setResult] = useState<GrantResult>();

  const subject = toSubject(subjectValue);

  const grant = () => {
    if (!subject || !serviceId || (kind !== "temporary" && kind !== "permanent")) {
      return;
    }
    setResult(onGrant(subject, serviceId, kind === "temporary" ? { kind, first, last } : { kind }));
  };

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h3">
          Разрешения
        </Title>
        {config.permissions.map((permission) => {
          const description = describePermission(permission, config);
          const term = permission.validity ? formatValidity(permission.validity) : "Бессрочно";
          return (
            <Group
              key={permission.id}
              justify="space-between"
              data-testid={`permission-item-${permission.id}`}
            >
              <div>
                <Text>{description}</Text>
                <Text size="sm">{term}</Text>
                {isExpired(permission) && <Text size="sm">Истекло</Text>}
              </div>
              <Button
                variant="default"
                size="xs"
                data-testid={`permission-remove-${permission.id}`}
                aria-label={`Удалить разрешение ${permission.id}. ${description}. ${term}`}
                onClick={() => onRevoke(permission.id)}
              >
                Удалить
              </Button>
            </Group>
          );
        })}
        <Group align="flex-end">
          <NativeSelect
            label="Кому выдать"
            data-testid="permission-subject-select"
            value={subjectValue}
            onChange={(event) => setSubjectValue(event.currentTarget.value)}
            data={[
              { value: "", label: "Не выбрано" },
              ...config.users.map((user) => ({ value: `user:${user.id}`, label: user.name })),
              ...config.groups.map((group) => ({
                value: `group:${group.id}`,
                label: `Группа «${group.name}»`,
              })),
            ]}
          />
          <NativeSelect
            label="К какому сервису"
            data-testid="permission-service-select"
            value={serviceId}
            onChange={(event) => setServiceId(event.currentTarget.value)}
            data={[
              { value: "", label: "Не выбран" },
              ...config.services.map((service) => ({ value: service.id, label: service.name })),
            ]}
          />
          <NativeSelect
            label="Вид разрешения"
            value={kind}
            onChange={(event) => {
              setKind(event.currentTarget.value);
              setResult(undefined);
            }}
            data={[
              { value: "", label: "Выберите вид" },
              { value: "temporary", label: "На срок" },
              { value: "permanent", label: "Бессрочно" },
            ]}
          />
        </Group>
        {kind === "temporary" && (
          <>
            <Text size="sm">Часовой пояс {timeZone}</Text>
            <Group>
              <TextInput
                type="date"
                label="Дата начала"
                value={first}
                onChange={(event) => setFirst(event.currentTarget.value)}
              />
              <TextInput
                type="date"
                label="Дата окончания"
                value={last}
                onChange={(event) => setLast(event.currentTarget.value)}
              />
            </Group>
          </>
        )}
        <Group>
          <Button
            data-testid="permission-add"
            disabled={!subject || !serviceId || !kind}
            onClick={grant}
          >
            Выдать
          </Button>
        </Group>
        {typeof result === "object" && (
          <Text role="alert" c="red">
            {result.error}
          </Text>
        )}
        {typeof result === "string" && (
          <Text component="output" data-testid="permission-message">
            {result === "exists" ? "Это разрешение уже выдано" : "Разрешение выдано"}
          </Text>
        )}
      </Stack>
    </Paper>
  );
};
