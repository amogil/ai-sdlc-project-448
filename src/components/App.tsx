import {
  Button,
  Container,
  List,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useState } from "react";
import { formatRevocation, formatValidity, useSimulator } from "../app";
import type { AccessResult, AccessSource, Config, PermissionStatus } from "../app";
import { ConfigTransfer } from "./ConfigTransfer";
import { PermissionsPanel } from "./PermissionsPanel";

const describeSource = (source: AccessSource, config: Config): string => {
  if (source.kind === "direct") {
    return "Прямое разрешение";
  }
  const group = config.groups.find((candidate) => candidate.id === source.groupId);
  return `Группа «${group?.name ?? source.groupId}»`;
};

const statusLabels: Record<PermissionStatus, string> = {
  active: "Действует",
  upcoming: "Ещё не началось",
  expired: "Истекло",
  revoked: "Отозвано",
};

const AccessDecision = ({
  result,
  config,
  current = false,
  message,
}: {
  result: AccessResult | null;
  config: Config;
  current?: boolean;
  message?: string;
}) => {
  const permissions = result?.permissions ?? [];
  return (
    <>
      <Text
        component="output"
        aria-live="polite"
        aria-atomic="true"
        data-testid={current ? "access-result" : undefined}
        fw={600}
      >
        {message ??
          (result === null
            ? "Выберите сотрудника и сервис"
            : result.granted
              ? "Доступ есть"
              : "Доступа нет")}
      </Text>
      {result && (
        <div data-testid={current ? "access-explanation" : undefined}>
          {permissions.length === 0 && <Text size="sm">Связанных разрешений нет</Text>}
          {permissions.length > 0 && (
            <List data-testid={current ? "access-sources" : undefined} mt="sm" spacing="xs">
              {permissions.map(({ source, status }) => {
                const validity = config.permissions.find(
                  ({ id }) => id === source.permissionId,
                )?.validity;
                const originalTerm = validity ? formatValidity(validity) : "Бессрочно";
                const details = [originalTerm, statusLabels[status]];
                if (validity?.revokedFrom) {
                  const label = status === "revoked" ? "Отзыв с" : "Предстоящий отзыв с";
                  details.push(`${label} ${formatRevocation(validity.revokedFrom)}`);
                }
                return (
                  <List.Item key={source.permissionId} aria-live="polite" aria-atomic="true">
                    <span>{describeSource(source, config)}</span> · {details.join(" · ")}
                  </List.Item>
                );
              })}
            </List>
          )}
        </div>
      )}
    </>
  );
};

export const App = () => {
  const {
    config,
    timeZone,
    currentMinute,
    isExpired,
    checkAccess,
    grantPermission,
    deletePermission,
    setRevocation,
    revocationStatus,
    storageNotice,
    exportJson,
    prepareImport,
    confirmImport,
    cancelImport,
  } = useSimulator();
  const [groupId, setGroupId] = useState("");
  const [userId, setUserId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [mode, setMode] = useState("now");
  const [moment, setMoment] = useState<string>();
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");

  const selectedGroupId = config.groups.some((group) => group.id === groupId) ? groupId : "";
  if (selectedGroupId !== groupId) {
    setGroupId(selectedGroupId);
  }

  const employees = selectedGroupId
    ? config.users.filter((user) => user.groupIds.includes(selectedGroupId))
    : config.users;
  const selectedUserId = employees.some((user) => user.id === userId) ? userId : "";
  if (selectedUserId !== userId) {
    setUserId(selectedUserId);
  }
  const selectedServiceId = config.services.some((service) => service.id === serviceId)
    ? serviceId
    : "";
  if (selectedServiceId !== serviceId) {
    setServiceId(selectedServiceId);
  }

  const ready = Boolean(selectedUserId && selectedServiceId);
  const currentResult =
    mode === "now" && ready
      ? moment
        ? checkAccess(selectedUserId, selectedServiceId, moment)
        : checkAccess(selectedUserId, selectedServiceId)
      : null;

  return (
    <Container size="sm" py="xl">
      <Stack gap="md">
        <Title order={1}>Симулятор политик доступа</Title>
        <NativeSelect
          label="Группа"
          data-testid="group-filter"
          value={selectedGroupId}
          onChange={(event) => setGroupId(event.currentTarget.value)}
          data={[
            { value: "", label: "Все группы" },
            ...config.groups.map((group) => ({ value: group.id, label: group.name })),
          ]}
        />
        <NativeSelect
          label="Сотрудник"
          description={
            selectedGroupId && employees.length === 0 ? "В группе нет сотрудников" : undefined
          }
          data-testid="user-select"
          value={selectedUserId}
          onChange={(event) => setUserId(event.currentTarget.value)}
          data={[
            { value: "", label: "Не выбран" },
            ...employees.map((user) => ({ value: user.id, label: user.name })),
          ]}
        />
        <NativeSelect
          label="Сервис"
          data-testid="service-select"
          value={selectedServiceId}
          onChange={(event) => setServiceId(event.currentTarget.value)}
          data={[
            { value: "", label: "Не выбран" },
            ...config.services.map((service) => ({ value: service.id, label: service.name })),
          ]}
        />
        <NativeSelect
          label="Режим проверки"
          value={mode}
          onChange={(event) => {
            setMode(event.currentTarget.value);
            setMoment(undefined);
          }}
          data={[
            { value: "now", label: "Сейчас" },
            { value: "dates", label: "Первый и последний день" },
          ]}
        />
        {mode === "now" ? (
          <Paper withBorder p="md">
            <Stack gap="sm">
              <TextInput
                type="datetime-local"
                label="Момент проверки"
                description={`Часовой пояс ${timeZone}`}
                data-testid="evaluation-time"
                value={moment ?? currentMinute}
                onChange={(event) => setMoment(event.currentTarget.value || undefined)}
              />
              {moment && (
                <Button variant="subtle" size="xs" onClick={() => setMoment(undefined)}>
                  Вернуться к текущему времени
                </Button>
              )}
              <AccessDecision
                current
                result={currentResult}
                message={
                  ready && moment && !currentResult
                    ? "Укажите допустимый момент проверки"
                    : undefined
                }
                config={config}
              />
            </Stack>
          </Paper>
        ) : (
          <>
            <Text size="sm">Начало дня, часовой пояс {timeZone}</Text>
            <SimpleGrid cols={2} spacing="sm">
              {[
                {
                  label: "Первый день",
                  region: "Результат на первый день",
                  date: first,
                  setDate: setFirst,
                },
                {
                  label: "Последний день",
                  region: "Результат на последний день",
                  date: last,
                  setDate: setLast,
                },
              ].map(({ label, region, date, setDate }) => {
                const result =
                  ready && date ? checkAccess(selectedUserId, selectedServiceId, date) : null;
                const error =
                  ready && date && !result
                    ? "Эта дата не существует в часовом поясе браузера"
                    : undefined;
                return (
                  <Paper key={label} component="section" aria-label={region} withBorder p="sm">
                    <Stack gap="xs">
                      <TextInput
                        type="date"
                        label={label}
                        value={date}
                        error={error}
                        onChange={(event) => setDate(event.currentTarget.value)}
                      />
                      <AccessDecision
                        result={result}
                        config={config}
                        message={error ? "" : !date ? "Введите дату" : undefined}
                      />
                    </Stack>
                  </Paper>
                );
              })}
            </SimpleGrid>
          </>
        )}
        {storageNotice && (
          <Text role="alert" c="red">
            {storageNotice}
          </Text>
        )}
        <PermissionsPanel
          config={config}
          timeZone={timeZone}
          isExpired={isExpired}
          onGrant={grantPermission}
          onDelete={deletePermission}
          onSetRevocation={setRevocation}
          evaluationTime={moment}
          revocationStatus={revocationStatus}
        />
        <ConfigTransfer
          exportJson={exportJson}
          prepareImport={prepareImport}
          confirmImport={confirmImport}
          cancelImport={cancelImport}
        />
      </Stack>
    </Container>
  );
};
