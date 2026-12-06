import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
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
  it("сохраняет точный момент при открытии отзыва в другом поясе и возвращает фокус", async () => {
    vi.stubEnv("TZ", "America/New_York");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T18:00:00.000Z"));
    const file = exportConfig({
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[2],
          validity: {
            startsAt: "2026-12-07T00:00:00.000Z",
            endsBefore: "2026-12-21T00:00:00.000Z",
            revokedFrom: "2026-12-11T00:00:00.000Z",
          },
        },
      ],
    });
    try {
      localStorage.setItem(`${STORAGE_KEY}:v3`, file);
      const events = userEvent.setup();
      renderApp();
      const trigger = screen.getByRole("button", { name: /Изменить дату отзыва/ });
      await events.click(trigger);
      expect(screen.getByLabelText("Дата отзыва")).toHaveFocus();
      await events.click(screen.getByRole("button", { name: "Сохранить дату отзыва" }));
      expect(localStorage.getItem(`${STORAGE_KEY}:v3`)).toBe(file);
      expect(trigger).toHaveFocus();
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("отклоняет удаление из устаревшей вкладки и сохраняет отзыв другой вкладки", async () => {
    const timed = {
      ...seedConfig.permissions[2],
      validity: {
        startsAt: "2026-12-07T00:00:00.000Z",
        endsBefore: "2026-12-21T00:00:00.000Z",
      },
    };
    localStorage.setItem(
      VERSIONED_STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [seedConfig.permissions[0], timed],
      }),
    );
    renderApp();
    const revoked = exportConfig({
      ...seedConfig,
      permissions: [
        seedConfig.permissions[0],
        {
          ...timed,
          validity: { ...timed.validity, revokedFrom: "2026-12-11T00:00:00.000Z" },
        },
      ],
    });
    localStorage.setItem(`${STORAGE_KEY}:v3`, revoked);
    const events = userEvent.setup();
    await events.click(screen.getByTestId("permission-remove-p1"));
    expect(await screen.findByRole("alert")).toHaveTextContent("другой вкладке");
    expect(localStorage.getItem(`${STORAGE_KEY}:v3`)).toBe(revoked);
    expect(screen.getByTestId("permission-item-p1")).toBeInTheDocument();
    expect(screen.getByTestId("permission-item-p3")).toHaveTextContent(/отзыв|отозвано/i);
    await events.click(screen.getByTestId("permission-remove-p1"));
    expect(screen.queryByTestId("permission-item-p1")).not.toBeInTheDocument();
    const href = screen.getByTestId("export-link").getAttribute("href") ?? "";
    expect(JSON.parse(decodeURIComponent(href.split(",")[1] ?? "")).permissions).toEqual(
      JSON.parse(revoked).permissions.slice(1),
    );
  });

  it("меняет и отменяет будущий отзыв, блокирует правки на границе и позволяет повторную выдачу", async () => {
    vi.stubEnv("TZ", "UTC");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T23:59:59.000Z"));
    const validity = {
      startsAt: "2026-12-07T00:00:00.000Z",
      endsBefore: "2026-12-21T00:00:00.000Z",
    };
    localStorage.setItem(
      VERSIONED_STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        permissions: [{ ...seedConfig.permissions[2], validity }],
      }),
    );
    let app = renderApp();
    try {
      const change = (label: string, value: string) =>
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
      const button = (name: string | RegExp) => screen.getByRole("button", { name });
      const click = (name: string | RegExp) =>
        act(async () => {
          fireEvent.click(button(name));
        });
      const edit = async (date: string) => {
        change("Дата отзыва", date);
        await click("Сохранить дату отзыва");
      };
      change("Сотрудник", "boris");
      change("Сервис", "repository");
      fireEvent.click(button(/Отозвать с даты/));
      await edit("2026-12-11");
      expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Отзыв запланирован");
      change("Режим проверки", "dates");
      change("Первый день", "2026-12-10");
      change("Последний день", "2026-12-11");
      const firstCard = screen.getByRole("region", { name: "Результат на первый день" });
      const lastCard = screen.getByRole("region", { name: "Результат на последний день" });
      expect(firstCard).toHaveTextContent("Доступ есть");
      expect(lastCard).toHaveTextContent("Доступа нет");
      fireEvent.click(button(/Изменить дату отзыва/));
      await edit("2026-12-12");
      expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("12.12.2026");
      expect(lastCard).toHaveTextContent("Доступ есть");
      change("Последний день", "2026-12-12");
      expect(lastCard).toHaveTextContent("Доступа нет");
      await click(/Отменить отзыв/);
      expect(lastCard).toHaveTextContent("Доступ есть");
      localStorage.setItem(VERSIONED_STORAGE_KEY, exportConfig(seedConfig));
      app.unmount();
      app = renderApp();
      expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(1);
      expect(screen.getByTestId("permission-item-p3")).not.toHaveTextContent("Отзыв");
      change("Сотрудник", "boris");
      change("Сервис", "repository");
      fireEvent.click(button(/Отозвать с даты/));
      await edit("2026-12-11");
      change("Кому выдать", "user:boris");
      change("К какому сервису", "repository");
      change("Вид разрешения", "temporary");
      change("Дата начала", "2026-12-07");
      change("Дата окончания", "2026-12-20");
      await click("Выдать");
      expect(screen.getByTestId("permission-message")).toHaveTextContent("уже выдано");
      fireEvent.click(button(/Изменить дату отзыва/));
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
      expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Отозвано с");
      expect(screen.queryByRole("button", { name: /Отменить отзыв/ })).not.toBeInTheDocument();
      await edit("2026-12-15");
      expect(screen.getByRole("alert")).toHaveTextContent("Отзыв уже вступил в силу");
      await click("Выдать");
      expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(2);
      expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("Отозвано с 11.12.2026");
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    } finally {
      app.unmount();
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it("сохраняет исходный срок при отзыве с пятницы и восстанавливает его после перезагрузки", async () => {
    vi.stubEnv("TZ", "UTC");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
    try {
      const validity = {
        startsAt: "2026-12-07T00:00:00.000Z",
        endsBefore: "2026-12-21T00:00:00.000Z",
      };
      localStorage.setItem(
        VERSIONED_STORAGE_KEY,
        exportConfig({
          ...seedConfig,
          users: [
            ...seedConfig.users,
            { id: "north-user", name: "Подрядчик", groupIds: ["north"] },
          ],
          groups: [...seedConfig.groups, { id: "north", name: "Северная" }],
          permissions: [
            { ...seedConfig.permissions[2], subject: { type: "group", id: "north" }, validity },
          ],
        }),
      );
      const app = renderApp();
      const row = screen.getByTestId("permission-item-p3");
      const events = userEvent.setup();
      await events.click(within(row).getByRole("button", { name: /Отозвать с даты/ }));
      fireEvent.change(within(row).getByLabelText("Дата отзыва"), {
        target: { value: "2026-12-07" },
      });
      await events.click(within(row).getByRole("button", { name: "Сохранить дату отзыва" }));
      expect(within(row).getByRole("alert")).toHaveTextContent(/внутри исходного срока/);
      fireEvent.change(within(row).getByLabelText("Дата отзыва"), {
        target: { value: "2026-12-11" },
      });
      await events.click(within(row).getByRole("button", { name: "Сохранить дату отзыва" }));
      expect(row).toHaveTextContent("07.12.2026 – 20.12.2026");
      expect(row).toHaveTextContent("Отозвано с 11.12.2026");
      app.unmount();
      renderApp();
      await pickAccess("Подрядчик", "Репозиторий");
      await events.selectOptions(
        screen.getByLabelText("Режим проверки"),
        "Первый и последний день",
      );
      fireEvent.change(screen.getByLabelText("Первый день"), { target: { value: "2026-12-10" } });
      fireEvent.change(screen.getByLabelText("Последний день"), {
        target: { value: "2026-12-11" },
      });
      expect(screen.getByRole("region", { name: "Результат на первый день" })).toHaveTextContent(
        "Северная",
      );
      expect(screen.getByRole("region", { name: "Результат на последний день" })).toHaveTextContent(
        "Доступа нет",
      );
      await events.click(screen.getByTestId("permission-remove-p3"));
      const firstDay = screen.getByRole("region", { name: "Результат на первый день" });
      expect(firstDay).toHaveTextContent("Доступа нет");
      expect(firstDay).toHaveTextContent("Связанных разрешений нет");
      expect(within(firstDay).queryByRole("listitem")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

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
  const originalPermission = {
    ...seedConfig.permissions[2],
    validity: {
      startsAt: "2020-01-01T00:00:00.000Z",
      endsBefore: "2090-01-01T00:00:00.000Z",
    },
  };

  it("восстанавливает другие данные из выгрузки, сохраняя вступивший в силу отзыв", async () => {
    vi.stubEnv("TZ", "UTC");
    try {
      const original = { ...seedConfig, permissions: [originalPermission] };
      localStorage.setItem(VERSIONED_STORAGE_KEY, exportConfig(original));
      renderApp();
      await pickAccess("Борис Каримов", "Репозиторий");
      const href = screen.getByTestId("export-link").getAttribute("href")!;
      const file = JSON.parse(decodeURIComponent(href.slice(href.indexOf(",") + 1)));
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
      const events = userEvent.setup();
      await events.click(screen.getByRole("button", { name: /Отозвать с даты/ }));
      fireEvent.change(screen.getByLabelText("Дата отзыва"), { target: { value: "2021-01-01" } });
      await events.click(screen.getByRole("button", { name: "Сохранить дату отзыва" }));
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");

      file.services.find(({ id }: { id: string }) => id === "repository").name = "Архив";
      await upload(JSON.stringify(file));
      await screen.findByTestId("import-status");
      expect(screen.getByTestId("import-notices")).toHaveTextContent("Борис Каримов · Архив · p3");
      expect(screen.getByLabelText("Сервис", { exact: true })).toHaveDisplayValue("Архив");
      expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
      expect(screen.getByTestId("access-sources")).toHaveTextContent(
        "Отозвано · Отзыв с 01.01.2021",
      );
      await events.selectOptions(screen.getByLabelText("Режим проверки"), "dates");
      fireEvent.change(screen.getByLabelText("Первый день"), { target: { value: "2020-12-31" } });
      fireEvent.change(screen.getByLabelText("Последний день"), {
        target: { value: "2021-01-01" },
      });
      expect(screen.getByRole("region", { name: "Результат на первый день" })).toHaveTextContent(
        "Доступ есть",
      );
      expect(screen.getByRole("region", { name: "Результат на последний день" })).toHaveTextContent(
        "Доступа нет",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("сохраняет пропущенный отзыв после перезагрузки и повторного импорта", async () => {
    const original = { ...seedConfig, permissions: [originalPermission] };
    const revoked = {
      ...originalPermission,
      validity: { ...originalPermission.validity, revokedFrom: "2021-01-01T00:00:00.000Z" },
    };
    localStorage.setItem(
      `${STORAGE_KEY}:v3`,
      exportConfig({ ...original, permissions: [revoked] }),
    );
    const app = renderApp();
    await upload(exportConfig({ users: [], groups: [], services: [], permissions: [] }));
    await screen.findByTestId("import-status");
    expect(screen.getByTestId("import-notices")).toHaveTextContent("Разрешения нет в файле");
    expect(screen.queryByTestId("permission-item-p3")).not.toBeInTheDocument();
    app.unmount();
    renderApp();
    expect(screen.queryByTestId("permission-item-p3")).not.toBeInTheDocument();
    await upload(exportConfig(original));
    await screen.findByTestId("import-status");
    await pickAccess("Борис Каримов", "Репозиторий");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Отозвано");
  });

  it("сохраняет локальную дату запланированного отзыва и позволяет явно отменить его", async () => {
    vi.stubEnv("TZ", "UTC");
    try {
      const original = { ...seedConfig, permissions: [originalPermission] };
      const revoked = (revokedFrom: string) =>
        exportConfig({
          ...original,
          permissions: [
            {
              ...originalPermission,
              validity: { ...originalPermission.validity, revokedFrom },
            },
          ],
        });
      localStorage.setItem(`${STORAGE_KEY}:v3`, revoked("2080-01-01T00:00:00.000Z"));
      const app = renderApp();
      await upload(revoked("2081-01-01T00:00:00.000Z"));
      expect(await screen.findByTestId("import-notices")).toHaveTextContent("01.01.2080");
      expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("01.01.2080");
      await userEvent.setup().click(screen.getByRole("button", { name: /Отменить отзыв/ }));
      app.unmount();
      renderApp();
      await upload(exportConfig(original));
      await screen.findByTestId("import-status");
      expect(screen.queryByRole("button", { name: /Отменить отзыв/ })).not.toBeInTheDocument();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    { ...originalPermission, id: "independent-grant" },
    {
      ...originalPermission,
      validity: { ...originalPermission.validity, endsBefore: "2089-01-01T00:00:00.000Z" },
    },
  ])("не переносит отзыв на другую запись разрешения ($id)", async (permission) => {
    const revoked = {
      ...originalPermission,
      validity: { ...originalPermission.validity, revokedFrom: "2021-01-01T00:00:00.000Z" },
    };
    localStorage.setItem(
      `${STORAGE_KEY}:v3`,
      exportConfig({ ...seedConfig, permissions: [revoked] }),
    );
    renderApp();
    await upload(exportConfig({ ...seedConfig, permissions: [permission] }));
    await screen.findByTestId("import-status");
    await pickAccess("Борис Каримов", "Репозиторий");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
  });

  it("показывает ошибку записи и применяет импорт в текущей вкладке", async () => {
    renderApp();
    const save = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage quota", "QuotaExceededError");
    });
    try {
      await upload(exportConfig({ ...seedConfig, permissions: [] }));
      expect(
        await screen.findByText("Результат импорта не удалось сохранить в браузере."),
      ).toBeInTheDocument();
      expect(screen.queryAllByTestId(/^permission-item-/)).toHaveLength(0);
    } finally {
      save.mockRestore();
    }
  });

  it("восстанавливает отзыв после записи старой вкладкой", async () => {
    vi.stubEnv("TZ", "Europe/Podgorica");
    try {
      const app = renderApp();
      const permissions = [
        {
          ...seedConfig.permissions[2],
          validity: {
            startsAt: "2026-12-07T00:00:00.000Z",
            endsBefore: "2026-12-21T00:00:00.000Z",
            revokedFrom: "2026-12-11T00:00:00.000Z",
          },
        },
      ];
      const file = exportConfig({ ...seedConfig, permissions });
      await upload(file);
      await screen.findByTestId("import-status");
      expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("11.12.2026, 01:00:00");
      const invalid = JSON.parse(file);
      invalid.permissions[0].validity.revokedFrom = invalid.permissions[0].validity.endsBefore;
      await upload(JSON.stringify(invalid));
      expect(await screen.findByTestId("import-error")).toHaveTextContent("permissions[0]");
      expect(screen.getByTestId("permission-item-p3")).toHaveTextContent("11.12.2026, 01:00:00");
      localStorage.setItem(VERSIONED_STORAGE_KEY, exportConfig(seedConfig));
      app.unmount();
      renderApp();
      expect(screen.getAllByTestId(/^permission-item-/)).toHaveLength(1);
      const href = screen.getByTestId("export-link").getAttribute("href");
      expect(decodeURIComponent(href?.split(",")[1] ?? "")).toBe(file);
    } finally {
      vi.unstubAllEnvs();
    }
  });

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
