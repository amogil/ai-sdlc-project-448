import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { exportConfig } from "../app/config-file";
import { seedConfig } from "../app/seed";
import { STORAGE_KEY, VERSIONED_STORAGE_KEY } from "../app/storage";
import { App } from "./App";

const renderApp = () =>
  render(
    <MantineProvider>
      <App />
    </MantineProvider>,
  );

const pickAccess = async (user: string, service: string) => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("user-select"), user);
  await events.selectOptions(screen.getByTestId("service-select"), service);
};

const upload = async (text: string) => {
  const file = new File([text], "config.json", { type: "application/json" });
  await userEvent.setup().upload(screen.getByTestId("import-input"), file);
};

it("сохраняет договор Северной после перезагрузки и переноса в другой часовой пояс", async () => {
  const events = userEvent.setup();
  vi.stubEnv("TZ", "Europe/Podgorica");
  try {
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        groups: [...seedConfig.groups, { id: "north", name: "Северная" }],
        users: [{ id: "contractor", name: "Подрядчик", groupIds: ["north"] }],
        permissions: [],
      }),
    );
    const firstRun = renderApp();
    await events.selectOptions(screen.getByLabelText("Кому выдать"), "Группа «Северная»");
    await events.selectOptions(screen.getByLabelText("К какому сервису"), "Репозиторий");
    await events.selectOptions(screen.getByLabelText("Вид разрешения"), "На срок");
    fireEvent.change(screen.getByLabelText("Дата начала"), { target: { value: "2026-12-07" } });
    fireEvent.change(screen.getByLabelText("Дата окончания"), { target: { value: "2026-12-20" } });
    await events.click(screen.getByRole("button", { name: "Выдать" }));
    const href = screen.getByTestId("export-link").getAttribute("href") ?? "";
    const file = decodeURIComponent(href.split(",").slice(1).join(","));
    expect(JSON.parse(file)).toMatchObject({
      version: 2,
      permissions: [
        {
          validity: {
            startsAt: "2026-12-06T23:00:00.000Z",
            endsBefore: "2026-12-20T23:00:00.000Z",
          },
        },
      ],
    });
    // Открытая до обновления вкладка записывает устаревшую версию 1.
    localStorage.setItem(STORAGE_KEY, exportConfig(seedConfig));
    firstRun.unmount();
    const reloaded = renderApp();
    await events.selectOptions(screen.getByLabelText("Группа", { exact: true }), "Северная");
    await pickAccess("Подрядчик", "Репозиторий");
    await events.selectOptions(screen.getByLabelText("Режим проверки"), "Первый и последний день");
    const first = screen.getByLabelText("Первый день");
    const last = screen.getByLabelText("Последний день");
    const firstCard = screen.getByRole("region", { name: "Результат на первый день" });
    const lastCard = screen.getByRole("region", { name: "Результат на последний день" });
    fireEvent.change(first, { target: { value: "2026-12-07" } });
    fireEvent.change(last, { target: { value: "2026-12-20" } });
    expect(firstCard).toHaveTextContent("Северная");
    expect(lastCard).toHaveTextContent("Северная");
    fireEvent.change(first, { target: { value: "2026-12-06" } });
    fireEvent.change(last, { target: { value: "2026-12-21" } });
    expect(firstCard).toHaveTextContent("Доступа нет");
    expect(lastCard).toHaveTextContent("Доступа нет");

    reloaded.unmount();
    vi.stubEnv("TZ", "America/New_York");
    localStorage.clear();
    renderApp();
    await upload(file);
    await screen.findByTestId("import-status");
    expect(localStorage.getItem(VERSIONED_STORAGE_KEY)).toBe(file);
  } finally {
    vi.unstubAllEnvs();
  }
});

describe("редактирование разрешений", () => {
  it("фиксирует границы независимо от перевода часов и текущего часового пояса", async () => {
    const events = userEvent.setup();
    vi.stubEnv("TZ", "America/Sao_Paulo");
    try {
      renderApp();
      await events.selectOptions(screen.getByLabelText("Кому выдать"), "Группа «Поддержка»");
      await events.selectOptions(screen.getByLabelText("К какому сервису"), "Репозиторий");
      await events.selectOptions(screen.getByLabelText("Вид разрешения"), "На срок");
      const setDates = (date: string) => {
        fireEvent.change(screen.getByLabelText("Дата начала"), { target: { value: date } });
        fireEvent.change(screen.getByLabelText("Дата окончания"), { target: { value: date } });
      };
      const grant = () => events.click(screen.getByRole("button", { name: "Выдать" }));
      const saved = () => JSON.parse(localStorage.getItem(VERSIONED_STORAGE_KEY) ?? "{}");
      setDates("2018-11-04");
      await grant();
      expect(saved().permissions.at(-1).validity).toEqual({
        startsAt: "2018-11-04T03:00:00.000Z",
        endsBefore: "2018-11-05T02:00:00.000Z",
      });

      vi.stubEnv("TZ", "America/Goose_Bay");
      setDates("1988-10-30");
      await grant();
      expect(saved().permissions.at(-1).validity.startsAt).toBe("1988-10-30T02:00:00.000Z");

      vi.stubEnv("TZ", "America/Montreal");
      setDates("1919-03-31");
      await grant();
      expect(saved().permissions.at(-1).validity.startsAt).toBe("1919-03-31T04:30:00.000Z");

      vi.stubEnv("TZ", "UTC");
      setDates("2018-11-04");
      await grant();
      expect(saved().permissions).toHaveLength(seedConfig.permissions.length + 4);
      expect(saved().permissions.at(-1).validity.startsAt).toBe("2018-11-04T00:00:00.000Z");
      setDates("9999-12-31");
      await grant();
      expect(screen.getByRole("alert")).toHaveTextContent(/формате/i);
      expect(saved().permissions).toHaveLength(seedConfig.permissions.length + 4);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("выдаёт отдельные разрешения на срок только после выбора вида и обеих дат", async () => {
    const events = userEvent.setup();
    renderApp();
    await events.selectOptions(screen.getByLabelText("Кому выдать"), "Группа «Поддержка»");
    await events.selectOptions(screen.getByLabelText("К какому сервису"), "Репозиторий");
    const grant = screen.getByRole("button", { name: "Выдать" });
    expect(grant).toBeDisabled();

    await events.selectOptions(screen.getByLabelText("Вид разрешения"), "На срок");
    const first = screen.getByLabelText("Дата начала");
    const last = screen.getByLabelText("Дата окончания");
    fireEvent.change(first, { target: { value: "2090-12-07" } });
    await events.click(grant);
    expect(screen.getByRole("alert")).toHaveTextContent(/обе даты/i);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    fireEvent.change(last, { target: { value: "2090-12-06" } });
    await events.click(grant);
    expect(screen.getByRole("alert")).toHaveTextContent(/раньше/i);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    fireEvent.change(last, { target: { value: "2090-12-07" } });
    await events.click(grant);
    const issued = screen.getByTestId("permission-item-p6");
    expect(issued).toHaveTextContent("07.12.2090");
    await events.click(grant);
    expect(screen.getByTestId("permission-message")).toHaveTextContent("уже выдано");

    fireEvent.change(last, { target: { value: "2090-12-20" } });
    await events.click(grant);
    await events.click(
      within(issued).getByRole("button", {
        name: /Удалить.*Поддержка.*Репозиторий.*07\.12\.2090/,
      }),
    );
    expect(screen.queryByTestId("permission-item-p6")).not.toBeInTheDocument();
    expect(screen.getByTestId("permission-item-p7")).toHaveTextContent("20.12.2090");
  });

  it("показывает все разрешения конфигурации", () => {
    renderApp();

    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
    expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Борис Каримов");
    expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Репозиторий");
  });

  it("добавляет разрешение, и расчёт сразу его учитывает", async () => {
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "Вера Лисицына");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
    await events.selectOptions(screen.getByLabelText("Вид разрешения"), "Бессрочно");
    await events.click(screen.getByTestId("permission-add"));
    await pickAccess("Вера Лисицына", "Учёт");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  });

  it("сообщает о повторной выдаче и не создаёт дубль", async () => {
    renderApp();
    const events = userEvent.setup();
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "Анна Белова");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "Учёт");
    await events.selectOptions(screen.getByLabelText("Вид разрешения"), "Бессрочно");
    await events.click(screen.getByTestId("permission-add"));

    expect(screen.getByTestId("permission-message")).toHaveTextContent("уже выдано");
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
  });

  it("отзыв одного разрешения сохраняет независимый источник доступа", async () => {
    renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p1"));
    await pickAccess("Анна Белова", "Учёт");

    expect(screen.queryByTestId("permission-item-p1")).not.toBeInTheDocument();
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
    expect(screen.getByTestId("access-sources")).not.toHaveTextContent("Прямое разрешение");
  });

  it("изменения переживают перезагрузку страницы", async () => {
    const first = renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p3"));
    first.unmount();
    renderApp();

    expect(screen.queryByTestId("permission-item-p3")).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(4);
  });
});

describe("импорт конфигурации", () => {
  const imported = {
    ...seedConfig,
    permissions: [seedConfig.permissions[4]],
  };

  it.each([
    [1, { startsAt: "2026-12-07T00:00:00.000Z", endsBefore: "2026-12-21T00:00:00.000Z" }],
    [2, { startsAt: "2026-02-30T00:00:00.000Z", endsBefore: "2026-12-21T00:00:00.000Z" }],
    [2, { startsAt: "2026-12-21T00:00:00.000Z", endsBefore: "2026-12-21T00:00:00.000Z" }],
    [2, null],
  ])("сохраняет текущую конфигурацию при неверном сроке в версии %s", async (version, validity) => {
    const previous = exportConfig(seedConfig);
    localStorage.setItem(STORAGE_KEY, previous);
    renderApp();

    await upload(
      JSON.stringify({
        ...imported,
        version,
        permissions: [{ ...imported.permissions[0], validity }],
      }),
    );

    expect(await screen.findByTestId("import-error")).toHaveTextContent("permissions[0]");
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(previous);
  });

  it("заменяет конфигурацию целиком и сохраняет её в браузере", async () => {
    renderApp();
    await upload(exportConfig(imported));
    await screen.findByTestId("import-status");

    const items = screen.getAllByTestId(/^permission-item-/);
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByText(/Поддержка/)).toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exportConfig(imported));
  });

  it("отвергает некорректный файл, показывает причину и не меняет конфигурацию", async () => {
    renderApp();
    const broken = JSON.parse(exportConfig(seedConfig));
    broken.permissions[0].serviceId = "vault";
    await upload(JSON.stringify(broken));

    expect(await screen.findByTestId("import-error")).toHaveTextContent(
      "permissions[0]: нет сервиса «vault»",
    );
    expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(seedConfig.permissions.length);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("после ошибки следующий корректный файл принимается и сообщение об ошибке уходит", async () => {
    renderApp();
    await upload("{oops");
    await screen.findByTestId("import-error");
    await upload(exportConfig(imported));

    await screen.findByTestId("import-status");
    expect(screen.queryByTestId("import-error")).not.toBeInTheDocument();
  });
});

describe("экспорт конфигурации", () => {
  it("отдаёт текущую конфигурацию для скачивания в формате файла импорта", async () => {
    renderApp();
    await userEvent.setup().click(screen.getByTestId("permission-remove-p5"));

    const href = screen.getByTestId("export-link").getAttribute("href") ?? "";
    const expected = {
      ...seedConfig,
      permissions: seedConfig.permissions.slice(0, 4),
    };
    expect(decodeURIComponent(href)).toBe(
      `data:application/json;charset=utf-8,${exportConfig(expected)}`,
    );
    expect(screen.getByTestId("export-link")).toHaveAttribute(
      "download",
      "access-policy-config.json",
    );
  });
});
