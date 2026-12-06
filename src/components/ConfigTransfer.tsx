import { Alert, Button, Group, List, Paper, Stack, Text, Title } from "@mantine/core";
import { useRef, useState } from "react";
import type { ImportResult, PreparedImport, Simulator } from "../app";

type Props = Pick<Simulator, "exportJson" | "prepareImport" | "confirmImport" | "cancelImport">;

const ChangeList = ({ title, entries }: { title: string; entries: string[] }) =>
  entries.length > 0 && (
    <div>
      <Title order={4} size="sm">
        {title}
      </Title>
      <List size="sm">
        {entries.map((entry, index) => (
          <List.Item key={index}>{entry}</List.Item>
        ))}
      </List>
    </div>
  );

const PermissionChanges = ({
  title,
  kind,
  entries,
}: {
  title: string;
  kind: "added" | "removed" | "kept";
  entries: PreparedImport["added"];
}) =>
  entries.length > 0 && (
    <div>
      <Title order={4} size="sm">
        {title}
      </Title>
      <List size="sm">
        {entries.map(({ id, description }, index) => (
          <List.Item key={`${id}-${index}`} data-testid={`import-preview-${kind}-${id}`}>
            {description}
          </List.Item>
        ))}
      </List>
    </div>
  );

export const ConfigTransfer = ({
  exportJson,
  prepareImport,
  confirmImport,
  cancelImport,
}: Props) => {
  const [preview, setPreview] = useState<PreparedImport>();
  const [errors, setErrors] = useState<string[]>([]);
  const [result, setResult] = useState<Extract<ImportResult, { kind: "applied" }>>();
  const [confirmationNotice, setConfirmationNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const confirming = useRef(false);
  const selection = useRef(0);

  const clearPreview = () => {
    selection.current += 1;
    cancelImport();
    setPreview(undefined);
    setErrors([]);
    setResult(undefined);
    setConfirmationNotice("");
  };

  const handleFile = async (file: File) => {
    if (confirming.current) return;
    clearPreview();
    const ticket = selection.current;
    let content: string;
    try {
      content = await file.text();
    } catch {
      if (ticket === selection.current) {
        setErrors(["Не удалось прочитать выбранный файл."]);
      }
      return;
    }
    if (ticket !== selection.current) return;
    const prepared = prepareImport(content);
    if (prepared.ok) {
      setPreview(prepared.preview);
    } else {
      setErrors(prepared.errors);
    }
  };

  const apply = async () => {
    if (!preview || confirming.current) return;
    confirming.current = true;
    setBusy(true);
    setConfirmationNotice("");
    try {
      const confirmed = await confirmImport(preview.token);
      if (confirmed.kind === "applied") {
        setPreview(undefined);
        setResult(confirmed);
      } else if (confirmed.kind === "outdated") {
        setPreview(confirmed.preview);
        setConfirmationNotice(
          "Конфигурация изменилась. Проверьте обновлённый предпросмотр и подтвердите импорт.",
        );
      } else {
        setConfirmationNotice(confirmed.message);
      }
    } finally {
      confirming.current = false;
      setBusy(false);
    }
  };

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h3">
          Конфигурация
        </Title>
        <Group>
          <Button
            component="a"
            variant="default"
            data-testid="export-link"
            download="access-policy-config.json"
            href={`data:application/json;charset=utf-8,${encodeURIComponent(exportJson())}`}
          >
            Экспортировать
          </Button>
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Импортировать конфигурацию"
            data-testid="import-input"
            disabled={busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void handleFile(file);
              event.currentTarget.value = "";
            }}
          />
        </Group>
        {preview && (
          <Stack
            component="section"
            aria-label="Предпросмотр импорта"
            data-testid="import-preview"
            gap="sm"
          >
            <Title order={3} size="h4">
              Предпросмотр импорта
            </Title>
            {preview.added.length + preview.removed.length + preview.changed.length === 0 && (
              <Text size="sm" data-testid="import-preview-empty">
                Разрешения без изменений
              </Text>
            )}
            <PermissionChanges title="Добавятся" kind="added" entries={preview.added} />
            <PermissionChanges title="Исчезнут" kind="removed" entries={preview.removed} />
            {preview.changed.length > 0 && (
              <div>
                <Title order={4} size="sm">
                  Изменятся
                </Title>
                <List size="sm">
                  {preview.changed.map(({ id, before, after }) => (
                    <List.Item key={id} data-testid={`import-preview-changed-${id}`}>
                      <div>До импорта · {before}</div>
                      <div>После импорта · {after}</div>
                    </List.Item>
                  ))}
                </List>
              </div>
            )}
            <PermissionChanges
              title="Сохраняемые отзывы"
              kind="kept"
              entries={preview.revocations}
            />
            <ChangeList title="Другие изменения" entries={preview.otherChanges} />
            <div aria-live="polite">
              {confirmationNotice && <Text size="sm">{confirmationNotice}</Text>}
            </div>
            <Group>
              <Button
                data-testid="import-confirm"
                loading={busy}
                disabled={busy}
                onClick={() => void apply()}
              >
                Применить импорт
              </Button>
              <Button
                data-testid="import-cancel"
                variant="default"
                disabled={busy}
                onClick={clearPreview}
              >
                Отмена
              </Button>
            </Group>
          </Stack>
        )}
        <div aria-live="polite">
          {result && (
            <>
              <Text data-testid="import-status">Конфигурация заменена</Text>
              {!result.saved && <Text>Результат импорта не удалось сохранить в браузере.</Text>}
              {result.notices.length > 0 && (
                <List data-testid="import-notices">
                  {result.notices.map((notice) => (
                    <List.Item key={notice}>{notice}</List.Item>
                  ))}
                </List>
              )}
            </>
          )}
        </div>
        {errors.length > 0 && (
          <Alert
            color="red"
            title="Файл не принят, конфигурация осталась прежней"
            data-testid="import-error"
          >
            <List>
              {errors.map((error) => (
                <List.Item key={error}>{error}</List.Item>
              ))}
            </List>
          </Alert>
        )}
      </Stack>
    </Paper>
  );
};
