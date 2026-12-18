import type { Connector } from "pluggy-sdk";
import { describe, expect, it } from "vitest";
import { groupBanks, mapConnector, matchesQuery, sectionOf, type BankOption } from "./connectors";

function connector(over: Partial<Connector> & Pick<Connector, "id" | "name">): Connector {
  return {
    institutionUrl: "",
    imageUrl: "https://cdn.pluggy.ai/x.svg",
    primaryColor: "820ad1",
    type: "PERSONAL_BANK",
    country: "BR",
    credentials: [],
    hasMFA: false,
    health: { status: "ONLINE", stage: null },
    isOpenFinance: false,
    isSandbox: false,
    products: [],
    createdAt: new Date("2024-01-01"),
    ...over,
  } as Connector;
}

const bank = (over: Partial<Connector> & Pick<Connector, "id" | "name">): BankOption => mapConnector(connector(over));

describe("mapConnector", () => {
  it("normalizes color and flags", () => {
    const b = bank({ id: 1, name: "Nubank", isOpenFinance: true, oauth: true });
    expect(b).toMatchObject({ id: 1, primaryColor: "#820ad1", isOpenFinance: true, oauth: true, health: "ONLINE", isBeta: false });
  });

  it("drops invalid colors and empty logos", () => {
    expect(bank({ id: 2, name: "X", primaryColor: "red", imageUrl: "" })).toMatchObject({ primaryColor: null, imageUrl: null });
  });
});

describe("sectionOf / groupBanks", () => {
  it("puts MeuPluggy first as recommended and sandbox last", () => {
    const groups = groupBanks([
      bank({ id: 2, name: "Pluggy Bank", isSandbox: true }),
      bank({ id: 16, name: "Pluggy Bank Investment", type: "INVESTMENT", isSandbox: true }),
      bank({ id: 200, name: "MeuPluggy", oauth: true }),
      bank({ id: 601, name: "Itaú", isOpenFinance: true }),
      bank({ id: 700, name: "XP Investimentos", type: "INVESTMENT" }),
      bank({ id: 800, name: "Empresa Bank", type: "BUSINESS_BANK" }),
    ]);
    expect(groups.map((g) => g.section)).toEqual(["recomendado", "bancos", "empresas", "investimentos", "teste"]);
    expect(groups.at(-1)!.banks).toHaveLength(2);
  });

  it("orders popular banks before the alphabet, ignoring accents", () => {
    const [g] = groupBanks([
      bank({ id: 1, name: "Agibank" }),
      bank({ id: 2, name: "Banco Inter" }),
      bank({ id: 3, name: "Itaú" }),
      bank({ id: 4, name: "Nubank" }),
    ]);
    expect(g!.banks.map((b) => b.name)).toEqual(["Nubank", "Itaú", "Banco Inter", "Agibank"]);
  });

  it("prefers the Open Finance connector over a direct one with the same name", () => {
    const [g] = groupBanks([bank({ id: 1, name: "Nubank" }), bank({ id: 2, name: "Nubank", isOpenFinance: true })]);
    expect(g!.banks.map((b) => b.id)).toEqual([2, 1]);
  });

  it("sends unknown connector types to Outros", () => {
    expect(sectionOf(bank({ id: 9, name: "Vivo", type: "TELECOMMUNICATION" }))).toBe("outros");
  });
});

describe("matchesQuery", () => {
  it("is case and accent insensitive", () => {
    expect(matchesQuery({ name: "Itaú Unibanco" }, "itau")).toBe(true);
    expect(matchesQuery({ name: "Nubank" }, "  ")).toBe(true);
    expect(matchesQuery({ name: "Nubank" }, "bradesco")).toBe(false);
  });
});
