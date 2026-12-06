import { Button, Group, NativeSelect, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { formatRevocation, formatValidity, localDate } from "../app";
import type { Config, GrantPeriod, GrantResult, Permission, Simulator, Subject } from "../app";

type Props = {
  config: Config;
  onGrant: (subject: Subject, serviceId: string, period: GrantPeriod) => Promise<GrantResult>;
  onDelete: Simulator["deletePermission"];
  onSetRevocation: Simulator["setRevocation"];
  revocationStatus: Simulator["revocationStatus"];
  timeZone: string;
  evaluationTime?: string;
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

export const PermissionsPanel = ({
  config,
  onGrant,
  onDelete,
  onSetRevocation,
  revocationStatus,
  timeZone,
  evaluationTime,
  isExpired,
}: Props) => {
  const [subjectValue, setSubjectValue] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [kind, setKind] = useState("optional");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [result, setResult] = useState<GrantResult | "revoked">();
  const [revocationMoment, setRevocationMoment] = useState("");
  const [editing, setEditing] = useState<{
    permission: Permission;
    date: string;
    error?: string;
  }>();

  const editorId = useId();
  const focusDate = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
  const restoreFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const row = restoreFocus.current;
    if (row) {
      restoreFocus.current = null;
      (row.querySelector<HTMLButtonElement>("[aria-expanded]") ?? row).focus();
    }
  });

  const subject = toSubject(subjectValue);

  const grant = async () => {
    if (!subject || !serviceId) {
      return;
    }
    const period: GrantPeriod =
      kind === "temporary"
        ? { kind, first, last }
        : kind === "optional" && (first || last)
          ? { kind: "precise", first, last }
          : { kind: "permanent" };
    setResult(await onGrant(subject, serviceId, period));
  };

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h3">
          Разрешения
        </Title>
        {config.permissions.some(({ validity }) => validity) && (
          <TextInput
            type="datetime-local"
            label="Точный момент отзыва"
            data-testid="permission-revoked-at"
            description="Для кнопок «Отозвать». Пустое поле использует момент проверки."
            value={revocationMoment}
            onChange={(event) => setRevocationMoment(event.currentTarget.value)}
          />
        )}
        {config.permissions.map((permission) => {
          const description = describePermission(permission, config);
          const term = permission.validity ? formatValidity(permission.validity) : "Бессрочно";
          const revokedFrom = permission.validity?.revokedFrom;
          const status = revocationStatus(permission);
          const action = status === "scheduled" ? "Изменить дату отзыва" : "Отозвать с даты";
          const edit = editing?.permission === permission ? editing : undefined;
          const closeEditor = (row: HTMLElement | null) => {
            restoreFocus.current = row;
            setEditing(undefined);
          };
          const saveRevocation = async (date: string | null, button: HTMLElement) => {
            const row = button.closest<HTMLElement>("[data-permission-row]");
            const result = await onSetRevocation(permission.id, date);
            if (result.ok) {
              if (date !== null) setResult("revoked");
              closeEditor(row);
            } else {
              setEditing({
                permission,
                date: edit?.date ?? "",
                error: result.error,
              });
            }
          };
          return (
            <Group
              key={permission.id}
              data-permission-row
              tabIndex={-1}
              justify="space-between"
              data-testid={`permission-item-${permission.id}`}
            >
              <div>
                <Text>{description}</Text>
                <Text size="sm">{term}</Text>
                {isExpired(permission) && <Text size="sm">Истекло</Text>}
                {revokedFrom && (
                  <Text component="output" size="sm">
                    {status === "scheduled" ? "Отзыв запланирован с" : "Отозвано с"}{" "}
                    {formatRevocation(revokedFrom)}
                  </Text>
                )}
              </div>
              <Group gap="xs">
                {permission.validity && status !== "effective" && (
                  <Button
                    size="xs"
                    variant="default"
                    aria-label={`${action}. ${description}. ${term}. ${permission.id}`}
                    aria-expanded={Boolean(edit)}
                    aria-controls={edit ? editorId : undefined}
                    onClick={() =>
                      setEditing({
                        permission,
                        date: revokedFrom ? localDate(new Date(revokedFrom)) : "",
                      })
                    }
                  >
                    {action}
                  </Button>
                )}
                {permission.validity && status !== "effective" && (
                  <Button
                    size="xs"
                    variant="default"
                    data-testid={`permission-revoke-${permission.id}`}
                    aria-label={`Отозвать. ${description}. ${term}. ${permission.id}`}
                    onClick={(event) => {
                      void saveRevocation(
                        revocationMoment || evaluationTime || "",
                        event.currentTarget,
                      );
                    }}
                  >
                    Отозвать
                  </Button>
                )}
                {status === "scheduled" && (
                  <Button
                    size="xs"
                    variant="default"
                    aria-label={`Отменить отзыв. ${description}. ${term}. ${permission.id}`}
                    onClick={(event) => {
                      void saveRevocation(null, event.currentTarget);
                    }}
                  >
                    Отменить отзыв
                  </Button>
                )}
                <Button
                  variant="default"
                  size="xs"
                  data-testid={`permission-remove-${permission.id}`}
                  aria-label={`Удалить разрешение ${permission.id}. ${description}. ${term}`}
                  onClick={() => {
                    void onDelete(permission.id);
                    if (edit) setEditing(undefined);
                  }}
                >
                  Удалить
                </Button>
              </Group>
              {edit && (
                <Stack id={editorId} gap="xs" w="100%">
                  <TextInput
                    type="date"
                    label="Дата отзыва"
                    ref={focusDate}
                    description={`С начала дня, часовой пояс ${timeZone}`}
                    value={edit.date}
                    onChange={(event) =>
                      setEditing({ permission, date: event.currentTarget.value })
                    }
                  />
                  {edit.error && (
                    <Text role="alert" c="red">
                      {edit.error}
                    </Text>
                  )}
                  <Group gap="xs">
                    <Button
                      size="xs"
                      data-testid="permission-revoke-confirm"
                      onClick={(event) => {
                        void saveRevocation(edit.date || evaluationTime || "", event.currentTarget);
                      }}
                    >
                      Сохранить дату отзыва
                    </Button>
                    <Button
                      size="xs"
                      variant="default"
                      onClick={(event) =>
                        closeEditor(event.currentTarget.closest("[data-permission-row]"))
                      }
                    >
                      Закрыть
                    </Button>
                  </Group>
                </Stack>
              )}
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
              setFirst("");
              setLast("");
              setResult(undefined);
            }}
            data={[
              { value: "optional", label: "Точное время (необязательно)" },
              { value: "temporary", label: "На срок" },
              { value: "permanent", label: "Бессрочно" },
            ]}
          />
        </Group>
        {kind !== "permanent" && (
          <>
            <Text size="sm">Часовой пояс {timeZone}</Text>
            {kind === "optional" && (
              <Text size="sm">
                Оставьте оба поля пустыми для бессрочной выдачи. В момент окончания доступ
                закрывается.
              </Text>
            )}
            <Group>
              <TextInput
                type={kind === "temporary" ? "date" : "datetime-local"}
                data-testid="permission-starts-at"
                label="Дата начала"
                value={first}
                onChange={(event) => setFirst(event.currentTarget.value)}
              />
              <TextInput
                type={kind === "temporary" ? "date" : "datetime-local"}
                data-testid="permission-expires-at"
                label="Дата окончания"
                value={last}
                onChange={(event) => setLast(event.currentTarget.value)}
              />
            </Group>
          </>
        )}
        <Group>
          <Button data-testid="permission-add" disabled={!subject || !serviceId} onClick={grant}>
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
            {result === "revoked"
              ? "Разрешение отозвано"
              : result === "exists"
                ? "Это разрешение уже выдано"
                : "Разрешение выдано"}
          </Text>
        )}
      </Stack>
    </Paper>
  );
};
