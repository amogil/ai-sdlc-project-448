import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Config } from "../app";
import { exportConfig } from "../app/config-file";
import { seedConfig } from "../app/seed";
import { STORAGE_KEY } from "../app/storage";
import { App } from "./App";

const renderApp = () =>
  render(
    <MantineProvider>
      <App />
    </MantineProvider>,
  );

const pick = async (user: string, service: string) => {
  const events = userEvent.setup();
  await events.selectOptions(screen.getByTestId("user-select"), user);
  await events.selectOptions(screen.getByTestId("service-select"), service);
};

describe("экран расчёта доступа", () => {
  it("предлагает выбрать сотрудника и сервис до расчёта", () => {
    renderApp();

    expect(screen.getByTestId("access-result")).toHaveTextContent("Выберите сотрудника и сервис");
  });

  it("показывает доступ по прямому разрешению", async () => {
    renderApp();
    await pick("Борис Каримов", "Репозиторий");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
  });

  it("показывает доступ по разрешению группы", async () => {
    renderApp();
    await pick("Вера Лисицына", "Репозиторий");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Разработка»");
  });

  it("показывает прямой и групповой источники вместе", async () => {
    renderApp();
    await pick("Анна Белова", "Учёт");

    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Группа «Бухгалтерия»");
  });

  it("сообщает об отсутствии доступа", async () => {
    renderApp();
    await pick("Вера Лисицына", "Учёт");

    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    expect(screen.getByText("Разрешений для этой пары нет")).toBeInTheDocument();
  });
});

const importConfig = async (config: Config) => {
  const file = new File([exportConfig(config)], "config.json", { type: "application/json" });
  await userEvent.setup().upload(screen.getByLabelText("Импортировать конфигурацию"), file);
  await userEvent.setup().click(await screen.findByRole("button", { name: "Применить импорт" }));
  await screen.findByText("Конфигурация заменена");
};

it("показывает разные решения, сроки одноимённых источников и ошибку только для пропущенной даты", () => {
  vi.stubEnv("TZ", "Pacific/Apia");
  try {
    const localMidnight = (date: string) => new Date(`${date}T00:00:00`).toISOString();
    localStorage.setItem(
      STORAGE_KEY,
      exportConfig({
        ...seedConfig,
        groups: [...seedConfig.groups, { id: "north", name: "Северная" }],
        users: [{ id: "contractor", name: "Подрядчик", groupIds: ["north"] }],
        permissions: [
          {
            id: "north-1",
            subject: { type: "group", id: "north" },
            serviceId: "repository",
            validity: {
              startsAt: localMidnight("2026-12-07"),
              endsBefore: localMidnight("2026-12-21"),
            },
          },
          {
            id: "north-2",
            subject: { type: "group", id: "north" },
            serviceId: "repository",
            validity: {
              startsAt: localMidnight("2026-12-14"),
              endsBefore: localMidnight("2026-12-21"),
            },
          },
        ],
      }),
    );
    renderApp();
    fireEvent.change(screen.getByLabelText("Сотрудник"), { target: { value: "contractor" } });
    fireEvent.change(screen.getByLabelText("Сервис"), { target: { value: "repository" } });
    fireEvent.change(screen.getByLabelText("Режим проверки"), { target: { value: "dates" } });
    const first = screen.getByLabelText("Первый день");
    const last = screen.getByLabelText("Последний день");
    const firstCard = screen.getByRole("region", { name: "Результат на первый день" });
    const lastCard = screen.getByRole("region", { name: "Результат на последний день" });
    fireEvent.change(first, { target: { value: "2026-12-07" } });
    fireEvent.change(last, { target: { value: "2026-12-21" } });
    expect(firstCard).toHaveTextContent("Доступ есть");
    expect(firstCard).toHaveTextContent("Северная");
    expect(lastCard).toHaveTextContent("Доступа нет");
    const expired = within(lastCard).getAllByRole("listitem");
    expect(expired).toHaveLength(2);
    expect(expired[0]).toHaveTextContent("истекло");
    expect(expired[1]).toHaveTextContent("истекло");
    expect(within(firstCard).getAllByRole("listitem")[1]).toHaveTextContent("ещё не началось");

    fireEvent.change(first, { target: { value: "2026-12-15" } });
    const sources = within(firstCard).getAllByRole("listitem");
    expect(sources).toHaveLength(2);
    expect(sources[0]).toHaveTextContent("07.12.2026 – 20.12.2026");
    expect(sources[1]).toHaveTextContent("14.12.2026 – 20.12.2026");

    fireEvent.change(last, { target: { value: "2011-12-30" } });
    expect(lastCard).toHaveTextContent(/дата не существует/i);
    expect(lastCard).not.toHaveTextContent(/Доступ/);
    expect(firstCard).toHaveTextContent("Доступ есть");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("объясняет отзыв прямого разрешения при действующем групповом доступе", () => {
  vi.stubEnv("TZ", "UTC");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T23:59:59.000Z"));
  localStorage.setItem(
    STORAGE_KEY,
    exportConfig({
      users: [{ id: "contractor", name: "Подрядчик", groupIds: ["north"] }],
      groups: [{ id: "north", name: "Северная" }],
      services: [{ id: "repository", name: "Репозиторий" }],
      permissions: [
        {
          id: "direct",
          subject: { type: "user", id: "contractor" },
          serviceId: "repository",
          validity: {
            startsAt: "2026-12-07T00:00:00.000Z",
            endsBefore: "2026-12-21T00:00:00.000Z",
            revokedFrom: "2026-12-11T00:00:00.000Z",
          },
        },
        { id: "group", subject: { type: "group", id: "north" }, serviceId: "repository" },
      ],
    }),
  );
  const app = renderApp();
  try {
    fireEvent.change(screen.getByLabelText("Сотрудник"), { target: { value: "contractor" } });
    fireEvent.change(screen.getByLabelText("Сервис"), { target: { value: "repository" } });
    const current = screen.getByTestId("access-result");
    const currentSources = screen.getByTestId("access-explanation");
    expect(current).toHaveTextContent("Доступ есть");
    const directStatus = within(currentSources).getByText(/Предстоящий отзыв с 11\.12\.2026/);
    const announcement = directStatus.closest('[aria-live="polite"][aria-atomic="true"]');
    expect(announcement).toHaveTextContent("Прямое разрешение");
    act(() => vi.advanceTimersByTime(1_000));
    expect(current).toHaveTextContent("Доступ есть");
    expect(announcement).toBeInTheDocument();
    expect(announcement).toHaveTextContent("отозвано · Отзыв с 11.12.2026");

    fireEvent.change(screen.getByLabelText("Режим проверки"), { target: { value: "dates" } });
    fireEvent.change(screen.getByLabelText("Первый день"), { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByLabelText("Последний день"), { target: { value: "2026-12-11" } });
    const first = screen.getByRole("region", { name: "Результат на первый день" });
    const last = screen.getByRole("region", { name: "Результат на последний день" });
    for (const card of [first, last]) {
      expect(card).toHaveTextContent("Доступ есть");
      const [direct, group] = within(card).getAllByRole("listitem");
      expect(direct).toHaveTextContent("Прямое разрешение · 07.12.2026 – 20.12.2026");
      expect(group).toHaveTextContent("Группа «Северная» · Бессрочно · действует");
    }
    expect(within(first).getAllByRole("listitem")[0]).toHaveTextContent(
      "действует · Предстоящий отзыв с 11.12.2026",
    );
    expect(within(last).getAllByRole("listitem")[0]).toHaveTextContent(
      "отозвано · Отзыв с 11.12.2026",
    );
  } finally {
    app.unmount();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

it("различает источники одной группы со сроками, отличающимися на миллисекунды", async () => {
  vi.stubEnv("TZ", "UTC");
  try {
    renderApp();
    await importConfig({
      ...seedConfig,
      permissions: ["100", "200"].map((fraction) => ({
        id: fraction,
        subject: { type: "group", id: "development" },
        serviceId: "repository",
        validity: {
          startsAt: `2026-12-07T10:00:00.${fraction}Z`,
          endsBefore: "2026-12-21T00:00:00.000Z",
        },
      })),
    });
    await pick("Вера Лисицына", "Репозиторий");
    await userEvent
      .setup()
      .selectOptions(screen.getByLabelText("Режим проверки"), "Первый и последний день");
    fireEvent.change(screen.getByLabelText("Первый день"), { target: { value: "2026-12-08" } });
    const result = screen.getByRole("region", { name: "Результат на первый день" });
    const sources = within(result).getAllByRole("listitem");
    expect(sources[0].textContent).not.toBe(sources[1].textContent);
    expect(screen.getByTestId("permission-item-100").textContent).not.toBe(
      screen.getByTestId("permission-item-200").textContent,
    );
  } finally {
    vi.unstubAllEnvs();
  }
});

it("обновляет текущий доступ и статус на границе срока и при возвращении во вкладку", () => {
  vi.stubEnv("TZ", "UTC");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-06T23:59:59.000Z"));
  localStorage.setItem(
    STORAGE_KEY,
    exportConfig({
      ...seedConfig,
      permissions: [
        {
          ...seedConfig.permissions[2],
          validity: {
            startsAt: "2026-12-07T00:00:00.000Z",
            endsBefore: "2026-12-21T00:00:00.000Z",
          },
        },
      ],
    }),
  );
  const app = renderApp();
  try {
    fireEvent.change(screen.getByLabelText("Сотрудник"), { target: { value: "boris" } });
    fireEvent.change(screen.getByLabelText("Сервис"), { target: { value: "repository" } });
    const current = screen.getByTestId("access-result");
    const permission = screen.getByTestId("permission-item-p3");
    expect(screen.getByRole("status")).toBe(current);
    expect(current).toHaveTextContent("Доступа нет");
    expect(screen.getByTestId("access-explanation")).toHaveTextContent("ещё не началось");
    act(() => vi.advanceTimersByTime(1_000));
    expect(current).toHaveTextContent("Доступ есть");
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
    act(() => vi.advanceTimersByTime(14 * 24 * 60 * 60 * 1_000));
    expect(current).toHaveTextContent("Доступа нет");
    expect(screen.getByTestId("access-explanation")).toHaveTextContent("истекло");
    expect(permission).toHaveTextContent("Истекло");

    vi.setSystemTime(new Date("2026-12-20T12:00:00.000Z"));
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(current).toHaveTextContent("Доступ есть");
    expect(permission).not.toHaveTextContent("Истекло");

    vi.setSystemTime(new Date("2026-12-21T00:01:00.000Z"));
    act(() => vi.advanceTimersByTime(30_000));
    expect(current).toHaveTextContent("Доступа нет");
    vi.setSystemTime(new Date("2026-12-20T12:00:00.000Z"));
    act(() => document.dispatchEvent(new Event("visibilitychange")));

    vi.setSystemTime(new Date("2026-12-21T00:01:00.000Z"));
    fireEvent.change(screen.getByLabelText("Сервис"), { target: { value: "mail" } });
    fireEvent.change(screen.getByLabelText("Сервис"), { target: { value: "repository" } });
    expect(current).toHaveTextContent("Доступа нет");
    expect(permission).toHaveTextContent("Истекло");
    vi.setSystemTime(new Date("2026-12-20T12:00:00.000Z"));
    act(() => document.dispatchEvent(new Event("visibilitychange")));

    fireEvent.change(screen.getByLabelText("Режим проверки"), { target: { value: "dates" } });
    fireEvent.change(screen.getByLabelText("Первый день"), { target: { value: "2026-12-07" } });
    fireEvent.change(screen.getByLabelText("Последний день"), { target: { value: "2026-12-20" } });
    act(() => vi.advanceTimersByTime(12 * 60 * 60 * 1_000));
    expect(permission).toHaveTextContent("Истекло");
    expect(screen.getByRole("region", { name: "Результат на первый день" })).toHaveTextContent(
      "Доступ есть",
    );
    expect(screen.getByRole("region", { name: "Результат на последний день" })).toHaveTextContent(
      "Доступ есть",
    );
  } finally {
    app.unmount();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

it("пересчитывает обе введённые даты при импорте и сохраняет выбор сотрудника и сервиса", async () => {
  const events = userEvent.setup();
  renderApp();
  await pick("Вера Лисицына", "Учёт");
  const mode = screen.getByLabelText("Режим проверки");
  expect(mode).toHaveDisplayValue("Сейчас");
  await events.selectOptions(mode, "Первый и последний день");
  expect(
    screen.getByText(
      `Начало дня, часовой пояс ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
    ),
  ).toBeInTheDocument();
  const first = screen.getByLabelText("Первый день");
  const last = screen.getByLabelText("Последний день");
  const firstCard = screen.getByRole("region", { name: "Результат на первый день" });
  const lastCard = screen.getByRole("region", { name: "Результат на последний день" });
  const firstStatus = within(firstCard).getByRole("status");
  fireEvent.change(first, { target: { value: "2026-12-07" } });
  expect(within(firstCard).getByRole("status")).toBe(firstStatus);
  expect(firstCard).toHaveTextContent("Доступа нет");
  expect(lastCard).toHaveTextContent("Введите дату");
  fireEvent.change(last, { target: { value: "2026-12-20" } });
  await importConfig({
    ...seedConfig,
    permissions: [
      ...seedConfig.permissions,
      { id: "vera-ledger", subject: { type: "user", id: "vera" }, serviceId: "ledger" },
    ],
  });
  expect(firstCard).toHaveTextContent("Доступ есть");
  expect(lastCard).toHaveTextContent("Доступ есть");
  expect(first).toHaveValue("2026-12-07");
  expect(last).toHaveValue("2026-12-20");
  expect(screen.getByLabelText("Сотрудник")).toHaveDisplayValue("Вера Лисицына");
  expect(screen.getByLabelText("Сервис")).toHaveDisplayValue("Учёт");
  await events.selectOptions(mode, "Сейчас");
  expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
});

const employeeNames = () =>
  within(screen.getByRole("combobox", { name: "Сотрудник" }))
    .getAllByRole("option")
    .slice(1)
    .map((option) => option.textContent);

describe("фильтр сотрудников по группе", () => {
  it("показывает всех сотрудников при открытии с сохранённой конфигурацией", () => {
    const savedConfig: Config = {
      ...seedConfig,
      users: [...seedConfig.users, { id: "oleg", name: "Олег", groupIds: [] }],
    };
    localStorage.setItem(STORAGE_KEY, exportConfig(savedConfig));

    renderApp();

    expect(screen.getByRole("combobox", { name: "Группа" })).toHaveDisplayValue("Все группы");
    expect(employeeNames()).toEqual(["Анна Белова", "Борис Каримов", "Вера Лисицына", "Олег"]);
  });

  it("показывает участников Северной и позволяет проверить доступ", async () => {
    const names = ["Алина", "Борис", "Вера", "Галина", "Денис", "Елена", "Илья", "Лидия"];
    renderApp();
    await importConfig({
      users: [
        ...names.map((name, index) => ({ id: `north-${index}`, name, groupIds: ["north"] })),
        { id: "other", name: "Олег", groupIds: [] },
      ],
      groups: [{ id: "north", name: "Северная" }],
      services: [{ id: "repository", name: "Репозиторий" }],
      permissions: [
        { id: "p1", subject: { type: "user", id: "north-0" }, serviceId: "repository" },
      ],
    });
    const events = userEvent.setup();
    const groupSelect = screen.getByRole("combobox", { name: "Группа" });

    expect(groupSelect).toHaveDisplayValue("Все группы");
    expect(employeeNames()).toEqual([...names, "Олег"]);

    await events.selectOptions(groupSelect, "Северная");
    expect(employeeNames()).toEqual(names);
    await pick("Алина", "Репозиторий");
    expect(screen.getByText("Доступ есть")).toBeInTheDocument();
    expect(screen.getByText("Прямое разрешение")).toBeInTheDocument();

    await events.selectOptions(groupSelect, "Все группы");
    expect(employeeNames()).toEqual([...names, "Олег"]);
  });

  it("показывает сообщение для группы без сотрудников", async () => {
    renderApp();
    await importConfig({
      users: [{ id: "other", name: "Олег", groupIds: [] }],
      groups: [{ id: "empty", name: "Пустая группа" }],
      services: [],
      permissions: [],
    });
    await userEvent
      .setup()
      .selectOptions(screen.getByRole("combobox", { name: "Группа" }), "Пустая группа");

    expect(employeeNames()).toEqual([]);
    expect(screen.getByText("В группе нет сотрудников")).toBeInTheDocument();
  });

  it("сбрасывает сотрудника и результат, если сотрудник выпал из списка", async () => {
    renderApp();
    const events = userEvent.setup();
    const groupSelect = screen.getByRole("combobox", { name: "Группа" });
    await events.selectOptions(groupSelect, "Бухгалтерия");
    await pick("Анна Белова", "Учёт");
    expect(screen.getByText("Доступ есть")).toBeInTheDocument();

    await events.selectOptions(groupSelect, "Поддержка");
    const employeeSelect = screen.getByRole("combobox", { name: "Сотрудник" });
    expect(employeeSelect).toHaveDisplayValue("Не выбран");
    expect(screen.getByRole("combobox", { name: "Сервис" })).toHaveDisplayValue("Учёт");
    expect(screen.getByText("Выберите сотрудника и сервис")).toBeInTheDocument();
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();

    await events.selectOptions(groupSelect, "Бухгалтерия");
    expect(employeeSelect).toHaveDisplayValue("Не выбран");
  });

  it("сохраняет выбранного сотрудника и все источники доступа при смене его группы", async () => {
    renderApp();
    await importConfig({
      ...seedConfig,
      users: seedConfig.users.map((user) =>
        user.id === "anna" ? { ...user, groupIds: ["accounting", "support"] } : user,
      ),
      permissions: [
        ...seedConfig.permissions,
        { id: "p6", subject: { type: "group", id: "support" }, serviceId: "ledger" },
      ],
    });
    const events = userEvent.setup();
    const groupSelect = screen.getByRole("combobox", { name: "Группа" });
    await events.selectOptions(groupSelect, "Бухгалтерия");
    await pick("Анна Белова", "Учёт");

    await events.selectOptions(groupSelect, "Поддержка");

    expect(screen.getByRole("combobox", { name: "Сотрудник" })).toHaveDisplayValue("Анна Белова");
    expect(screen.getByRole("combobox", { name: "Сервис" })).toHaveDisplayValue("Учёт");
    expect(screen.getByText("Доступ есть")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("access-explanation"))
        .getAllByTestId(/^explanation-item-/)
        .map((item) => item.textContent),
    ).toEqual([
      "Прямое разрешение · Бессрочно · действует",
      "Группа «Бухгалтерия» · Бессрочно · действует",
      "Группа «Поддержка» · Бессрочно · действует",
    ]);
  });

  it("возвращается ко всем группам, если выбранная группа исчезла при импорте", async () => {
    renderApp();
    const events = userEvent.setup();
    const groupSelect = screen.getByRole("combobox", { name: "Группа" });
    await events.selectOptions(groupSelect, "Бухгалтерия");
    await pick("Анна Белова", "Учёт");

    await importConfig({
      ...seedConfig,
      users: [{ id: "anna", name: "Анна Белова", groupIds: [] }],
      groups: [],
      permissions: [seedConfig.permissions[0]],
    });

    expect(groupSelect).toHaveDisplayValue("Все группы");
    expect(employeeNames()).toEqual(["Анна Белова"]);
    expect(screen.getByRole("combobox", { name: "Сотрудник" })).toHaveDisplayValue("Анна Белова");
    expect(screen.getByText("Доступ есть")).toBeInTheDocument();
    expect(screen.getByTestId("access-sources")).toHaveTextContent("Прямое разрешение");
    expect(screen.queryByText("Группа «Бухгалтерия»")).not.toBeInTheDocument();

    await importConfig(seedConfig);
    expect(groupSelect).toHaveDisplayValue("Все группы");
  });

  it("сбрасывает выбранного сотрудника при изменении его членства через импорт", async () => {
    renderApp();
    const events = userEvent.setup();
    const groupSelect = screen.getByRole("combobox", { name: "Группа" });
    await events.selectOptions(groupSelect, "Бухгалтерия");
    await pick("Анна Белова", "Учёт");

    await importConfig({
      ...seedConfig,
      users: [
        { id: "anna", name: "Анна Белова", groupIds: ["support"] },
        { id: "olga", name: "Ольга", groupIds: ["accounting"] },
      ],
      permissions: [seedConfig.permissions[0]],
    });

    expect(groupSelect).toHaveDisplayValue("Бухгалтерия");
    expect(employeeNames()).toEqual(["Ольга"]);
    const employeeSelect = screen.getByRole("combobox", { name: "Сотрудник" });
    expect(employeeSelect).toHaveDisplayValue("Не выбран");
    expect(screen.getByText("Выберите сотрудника и сервис")).toBeInTheDocument();
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();

    await events.selectOptions(groupSelect, "Поддержка");
    expect(employeeSelect).toHaveDisplayValue("Не выбран");
  });

  it("сбрасывает выбранный сервис, если тот исчез при импорте", async () => {
    renderApp();
    await pick("Анна Белова", "Учёт");
    expect(screen.getByText("Доступ есть")).toBeInTheDocument();

    await importConfig({
      ...seedConfig,
      services: seedConfig.services.filter((service) => service.id !== "ledger"),
      permissions: seedConfig.permissions.filter((permission) => permission.serviceId !== "ledger"),
    });

    const serviceSelect = screen.getByRole("combobox", { name: "Сервис" });
    expect(serviceSelect).toHaveDisplayValue("Не выбран");
    expect(screen.getByRole("combobox", { name: "Сотрудник" })).toHaveDisplayValue("Анна Белова");
    expect(screen.getByText("Выберите сотрудника и сервис")).toBeInTheDocument();
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();

    await importConfig(seedConfig);
    expect(serviceSelect).toHaveDisplayValue("Не выбран");
  });
});

it("проверяет доступ в выбранный момент через поля интерфейса", async () => {
  vi.stubEnv("TZ", "UTC");
  try {
    renderApp();
    const events = userEvent.setup();
    expect(screen.getByTestId("group-filter")).toHaveValue("");
    await events.selectOptions(screen.getByTestId("user-select"), "vera");
    await events.selectOptions(screen.getByTestId("service-select"), "ledger");
    await events.selectOptions(screen.getByTestId("permission-subject-select"), "user:vera");
    await events.selectOptions(screen.getByTestId("permission-service-select"), "ledger");
    fireEvent.change(screen.getByTestId("permission-starts-at"), {
      target: { value: "2026-12-07T09:00" },
    });
    fireEvent.change(screen.getByTestId("permission-expires-at"), {
      target: { value: "2026-12-07T17:00" },
    });
    await events.click(screen.getByTestId("permission-add"));
    const moment = screen.getByTestId("evaluation-time");
    const permission = screen.getByTestId("explanation-item-p6");
    fireEvent.change(moment, { target: { value: "2026-12-07T08:59" } });
    expect(permission).toHaveAttribute("data-status", "pending");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    fireEvent.change(moment, { target: { value: "2026-12-07T10:00" } });
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    expect(permission).toHaveAttribute("data-status", "active");
    fireEvent.change(screen.getByTestId("permission-revoked-at"), {
      target: { value: "2026-12-07T11:00" },
    });
    await events.click(screen.getByTestId("permission-revoke-p6"));
    expect(screen.getByTestId("permission-message")).toHaveTextContent("Разрешение отозвано");
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    fireEvent.change(moment, { target: { value: "2026-12-07T11:00" } });
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
    expect(permission).toHaveAttribute("data-status", "revoked");
    expect(screen.queryByTestId("access-sources")).not.toBeInTheDocument();
    fireEvent.change(moment, { target: { value: "2026-12-07T10:59" } });
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступ есть");
    fireEvent.change(moment, { target: { value: "2026-12-07T17:00" } });
    expect(screen.getByTestId("access-result")).toHaveTextContent("Доступа нет");
  } finally {
    vi.unstubAllEnvs();
  }
});
