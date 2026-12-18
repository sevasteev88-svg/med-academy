import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createAnonymizer } from "../src/lib/ai/anonymizer.ts";
import {
  WEEKLY_REPORT_SYSTEM_PROMPT,
  buildWeeklyReportPrompt,
  splitMedicalCases,
} from "../src/lib/ai/weekly-report-prompt.ts";

describe("Weekly report injury vs illness separation and pseudonym restoration", () => {
  it("separates 2 knee injuries from 3 colds/illnesses and formats Ukrainian labels", () => {
    const cases = [
      {
        pseudo: "Гравець A",
        teamClean: "ДЮСШ-11 U13",
        injury_type: "ligament",
        location: "knee",
        severity: "moderate",
        vas_score: 3,
      },
      {
        pseudo: "Гравець B",
        teamClean: "ДЮСШ-11 U13",
        injury_type: "ligament",
        location: "knee",
        severity: "moderate",
        vas_score: 3,
      },
      {
        pseudo: "Гравець C",
        teamClean: "ДЮСШ-11 U13",
        injury_type: "other",
        location: "other",
        severity: "moderate",
        vas_score: 0,
      },
      {
        pseudo: "Гравець D",
        teamClean: "ДЮСШ-11 U13",
        case_category: "illness",
        injury_type: "other",
        location: "other",
        osiics_code: "INFC",
        severity: "mild",
        vas_score: 0,
      },
      {
        pseudo: "Гравець E",
        teamClean: "ДЮСШ-11 U13",
        injury_type: "other",
        location: "other",
        description: "Застуда та кашель",
        severity: "mild",
        vas_score: 0,
      },
    ];

    const { injuries, illnesses } = splitMedicalCases(cases);
    assert.equal(injuries.length, 2);
    assert.equal(illnesses.length, 3);

    const prompt = buildWeeklyReportPrompt({
      activeInjuries: injuries,
      activeIllnesses: illnesses,
      rehabInjuries: [],
      rehabIllnesses: [],
      upcomingReturns: [],
      maturationAlerts: [],
      totalPlayers: 62,
      availablePlayers: 57,
      unavailablePlayers: 5,
    });

    assert.match(prompt, /### Активні спортивні травми \(2\):/);
    assert.match(prompt, /### Активні захворювання \/ ГРВІ \(3\):/);
    assert.match(prompt, /Спортивних травм \(активних\): 2/);
    assert.match(prompt, /Захворювань \/ ГРВІ \(активних\): 3/);
    assert.match(prompt, /Зв'язки — Коліно/);
    assert.match(prompt, /Захворювання \((ГРВІ \/ Застуда|Лікарняний)\)/);
    assert.equal(/\bother\b/.test(prompt), false);
    assert.equal(/\bmoderate\b/.test(prompt), false);
    assert.match(
      WEEKLY_REPORT_SYSTEM_PROMPT,
      /ніколи не пов'язуй застуди\/захворювання з тренувальним навантаженням/i
    );
  });

  it("restores exact, declined, and grouped plural Ukrainian pseudonyms", () => {
    const anonymizer = createAnonymizer();
    anonymizer.registerPlayer("Дудко", "Владислав"); // Гравець A
    anonymizer.registerPlayer("Кузьмічов", "Давід"); // Гравець B
    anonymizer.registerPlayer("Пила", "Єгор"); // Гравець C
    anonymizer.registerPlayer("Губогло", "Тимур"); // Гравець D
    anonymizer.registerPlayer("Голованчук", "Максим"); // Гравець E

    const input =
      "Травми у Гравець A та Гравця B. Застуда у Гравців C, D та E (повторно для Гравцю C, з Гравцем D).";
    const output = anonymizer.restoreText(input);

    assert.equal(
      output,
      "Травми у Дудко Владислав та Кузьмічов Давід. Застуда у Пила Єгор, Губогло Тимур та Голованчук Максим (повторно для Пила Єгор, з Губогло Тимур)."
    );
  });
});
