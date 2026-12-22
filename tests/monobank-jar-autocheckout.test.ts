import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMonobankJarPaymentComment,
  buildMonobankJarPaymentUrl,
  calculateExtendedPeriodEnd,
  formatPlayerPaymentCode,
} from "../src/lib/billing.ts";
import {
  extractJarSlug,
  extractPaymentCodePrefix,
  findMatchingMonobankJar,
  matchPlayerForMonobankPayment,
  parseAllowedJarAccountIds,
  resolveMonobankPlanFromAmountKopecks,
} from "../src/lib/monobank-jar.ts";

test("Monobank Jar auto-crediting helpers", async (t) => {
  await t.test("1. formatPlayerPaymentCode, comment & URL generation", () => {
    const playerId = "879967e4-3a2c-4695-a23a-2db88dd68712";
    const code = formatPlayerPaymentCode(playerId);
    assert.equal(code, "#MA-879967E4");

    const comment = buildMonobankJarPaymentComment(playerId, "Амбрусієнко Артем");
    assert.equal(comment, "Паспорт #MA-879967E4 Амбрусієнко Артем");

    const url = buildMonobankJarPaymentUrl({
      jarBaseUrl: "https://send.monobank.ua/jar/jzGthBnmx/?foo=bar#baz",
      amountUah: 250,
      playerId,
      playerName: "Амбрусієнко Артем",
    });
    assert.ok(url.startsWith("https://send.monobank.ua/jar/jzGthBnmx?a=250&t="));
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("a"), "250");
    assert.equal(parsed.searchParams.get("t"), comment);
  });

  await t.test("2. extractJarSlug, findMatchingMonobankJar & parseAllowedJarAccountIds", () => {
    assert.equal(extractJarSlug("https://send.monobank.ua/jar/jzGthBnmx"), "jzGthBnmx");
    assert.equal(extractJarSlug("https://send.monobank.ua/jar/jzGthBnmx/?a=250"), "jzGthBnmx");
    assert.equal(extractJarSlug("jar/jzGthBnmx"), "jzGthBnmx");
    assert.equal(extractJarSlug("jzGthBnmx"), "jzGthBnmx");
    assert.equal(extractJarSlug(""), null);

    const jars = [
      { id: "acc_1", sendId: "jar/otherJar", title: "Інша банка" },
      { id: "acc_2", sendId: "jar/jzGthBnmx", title: "MedAcademy" },
    ];
    assert.equal(findMatchingMonobankJar(jars, "https://send.monobank.ua/jar/jzGthBnmx")?.id, "acc_2");
    assert.equal(findMatchingMonobankJar(jars, "https://send.monobank.ua/jar/jzgthbnmx")?.id, "acc_2");
    assert.equal(findMatchingMonobankJar(jars, "https://send.monobank.ua/jar/missing"), null);

    assert.deepEqual(parseAllowedJarAccountIds("acc_1, acc_2; acc_3 , "), ["acc_1", "acc_2", "acc_3"]);
    assert.deepEqual(parseAllowedJarAccountIds(undefined), []);
  });

  await t.test("3. resolveMonobankPlanFromAmountKopecks strictly matches 250 / 2500 UAH", () => {
    const monthly = resolveMonobankPlanFromAmountKopecks(25000);
    assert.equal(monthly?.planCode, "monthly_250_uah");
    assert.equal(monthly?.interval, "month");
    assert.equal(monthly?.amountUah, 250);

    const annual = resolveMonobankPlanFromAmountKopecks(250000);
    assert.equal(annual?.planCode, "annual_2500_uah");
    assert.equal(annual?.interval, "year");
    assert.equal(annual?.amountUah, 2500);

    // Offline consultations (500 / 750 UAH) must NOT auto-credit as subscriptions
    assert.equal(resolveMonobankPlanFromAmountKopecks(50000), null);
    assert.equal(resolveMonobankPlanFromAmountKopecks(75000), null);
    assert.equal(resolveMonobankPlanFromAmountKopecks(24900), null);
    assert.equal(resolveMonobankPlanFromAmountKopecks(0), null);
    assert.equal(resolveMonobankPlanFromAmountKopecks(-25000), null);
  });

  await t.test("4. extractPaymentCodePrefix", () => {
    assert.equal(extractPaymentCodePrefix("Паспорт #MA-879967E4 Іванов"), "879967E4");
    assert.equal(extractPaymentCodePrefix("оплата ma-abcdef12 за місяць"), "ABCDEF12");
    assert.equal(extractPaymentCodePrefix("MED-MTH-0123abcd-TS99"), "0123ABCD");
    assert.equal(extractPaymentCodePrefix("MED-ANN-fedcba98-TS01"), "FEDCBA98");
    assert.equal(extractPaymentCodePrefix("Просто переказ від батьків"), null);
  });

  await t.test("5. matchPlayerForMonobankPayment (code, name, apostrophes, ambiguity, none)", () => {
    const players = [
      { id: "1111aaaa-0000-0000-0000-000000000001", first_name: "Артем", last_name: "Іванов" },
      { id: "2222bbbb-0000-0000-0000-000000000002", first_name: "Дмитро", last_name: "Дем'яненко" },
      { id: "3333cccc-0000-0000-0000-000000000003", first_name: "Олександр", last_name: "Коваленко" },
      { id: "4444dddd-0000-0000-0000-000000000004", first_name: "Олександр", last_name: "Коваленко" },
    ];

    // Match by code even when name is missing
    const byCode = matchPlayerForMonobankPayment({
      comment: "Паспорт #MA-1111AAAA",
      players,
    });
    assert.equal(byCode.matchType, "code");
    if (byCode.matchType === "code") assert.equal(byCode.player.id, players[0].id);

    // Match by name fallback with Ukrainian apostrophe variant
    const byName = matchPlayerForMonobankPayment({
      comment: "За сина Дем’яненко Дмитро",
      players,
    });
    assert.equal(byName.matchType, "name");
    if (byName.matchType === "name") assert.equal(byName.player.id, players[1].id);

    // Ambiguous duplicate names
    const ambiguous = matchPlayerForMonobankPayment({
      comment: "Оплата Коваленко Олександр",
      players,
    });
    assert.equal(ambiguous.matchType, "ambiguous");

    // Empty comment -> none
    const empty = matchPlayerForMonobankPayment({ comment: "   ", players });
    assert.equal(empty.matchType, "none");
  });

  await t.test("6. calculateExtendedPeriodEnd preserves remaining days on early renewal", () => {
    const now = new Date("2026-12-22T10:00:00.000Z");
    const activeEnd = new Date("2027-01-10T10:00:00.000Z");
    const extended = calculateExtendedPeriodEnd("month", activeEnd, "active", now);
    assert.equal(extended.toISOString(), "2027-02-10T10:00:00.000Z");

    const expiredEnd = new Date("2026-12-01T10:00:00.000Z");
    const fromNow = calculateExtendedPeriodEnd("month", expiredEnd, "active", now);
    assert.equal(fromNow.toISOString(), "2027-01-22T10:00:00.000Z");

    const unpaidFuture = calculateExtendedPeriodEnd("year", activeEnd, "unpaid", now);
    assert.equal(unpaidFuture.toISOString(), "2027-12-22T10:00:00.000Z");
  });
});
