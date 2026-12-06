import { MantineProvider } from "@mantine/core";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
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
  });
});

const importConfig = async (config: Config) => {
  const file = new File([exportConfig(config)], "config.json", { type: "application/json" });
  await userEvent.setup().upload(screen.getByLabelText("Импортировать конфигурацию"), file);
  await screen.findByText("Конфигурация заменена");
};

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
      within(screen.getByTestId("access-sources"))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Прямое разрешение", "Группа «Бухгалтерия»", "Группа «Поддержка»"]);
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
