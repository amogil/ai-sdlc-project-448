import { Alert, Button, Group, List, Paper, Stack, Text, Title } from "@mantine/core";
import { useState } from "react";
import type { ImportResult } from "../app";

type Props = {
  exportJson: () => string;
  onImport: (text: string) => Promise<ImportResult>;
};

export const ConfigTransfer = ({ exportJson, onImport }: Props) => {
  const [result, setResult] = useState<ImportResult>();

  const handleFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    setResult(await onImport(await file.text()));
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
            onChange={(event) => {
              void handleFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </Group>
        <div aria-live="polite">
          {result?.ok && (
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
        {result && !result.ok && (
          <Alert
            color="red"
            title="Файл не принят, конфигурация осталась прежней"
            data-testid="import-error"
          >
            <List>
              {result.errors.map((error) => (
                <List.Item key={error}>{error}</List.Item>
              ))}
            </List>
          </Alert>
        )}
      </Stack>
    </Paper>
  );
};
