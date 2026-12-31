import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import {
  sanitizeReturnToPath,
  sanitizeLoginNextPath,
  buildMedicalAlertQuickActions,
  buildInjuryInitialValuesFromWellness,
  buildInjuryInitialValuesFromParentMessage,
} from "../src/lib/injury-prefill.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/utils/supabase/admin") {
      return { shortCircuit: true, url: "test://inj-dl-admin" };
    }
    if (specifier === "@/lib/audit") {
      return { shortCircuit: true, url: "test://inj-dl-audit" };
    }
    if (specifier === "@/lib/club-timezone") {
      return nextResolve(new URL("../src/lib/club-timezone.ts", import.meta.url).href, context);
    }
    if (specifier === "@/lib/telegram-recipients") {
      return nextResolve(new URL("../src/lib/telegram-recipients.ts", import.meta.url).href, context);
    }
    if (specifier === "@/lib/injury-prefill") {
      return nextResolve(new URL("../src/lib/injury-prefill.ts", import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "test://inj-dl-admin") {
      return { shortCircuit: true, format: "module", source: "export function createAdminClient() { return {}; }" };
    }
    if (url === "test://inj-dl-audit") {
      return { shortCircuit: true, format: "module", source: "export async function logAudit() { return { success: true }; }" };
    }
    return nextLoad(url, context);
  },
});

const { buildMedicalAlertInlineKeyboard } = await import("../src/lib/medical-parent-contact.ts");

const PLAYER_ID = "11111111-2222-3333-4444-555555555555";
const MSG_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("Injury returnTo navigation & Telegram medical alert deep-links", () => {
  it("sanitizeReturnToPath allows safe internal return paths and rejects external/invalid paths", () => {
    const valid = `/team/readiness?teamId=abc&date=2026-12-31#player-${PLAYER_ID}`;
    assert.equal(sanitizeReturnToPath(valid), valid);
    assert.equal(sanitizeReturnToPath("/players/123"), "/players/123");
    assert.equal(sanitizeReturnToPath("https://evil.com"), null);
    assert.equal(sanitizeReturnToPath("//evil.com/team/readiness"), null);
    assert.equal(sanitizeReturnToPath("/\\evil"), null);
    assert.equal(sanitizeReturnToPath("/unknown/path"), null);
    assert.equal(sanitizeReturnToPath(""), null);
  });

  it("sanitizeLoginNextPath preserves protected destinations and blocks open redirects or auth loops", () => {
    const valid = `/injuries/new?playerId=${PLAYER_ID}&fromWellness=1&kind=injury`;
    assert.equal(sanitizeLoginNextPath(valid), valid);
    assert.equal(sanitizeLoginNextPath("//evil.com"), "/");
    assert.equal(sanitizeLoginNextPath("https://evil.com"), "/");
    assert.equal(sanitizeLoginNextPath("/login?next=/foo"), "/");
    assert.equal(sanitizeLoginNextPath("/register"), "/");
    assert.equal(sanitizeLoginNextPath("/api/telegram/webhook"), "/");
    assert.equal(sanitizeLoginNextPath(null), "/");
  });

  it("buildMedicalAlertQuickActions generates privacy-safe deep-links without medical text in URLs", () => {
    const painOnly = buildMedicalAlertQuickActions({
      playerId: PLAYER_ID,
      date: "2026-12-31",
      hasPain: true,
      hasIllness: false,
    });
    assert.equal(painOnly.length, 1);
    assert.equal(painOnly[0].text, "🚑 Зафіксувати травму");
    assert.equal(
      painOnly[0].path,
      `/injuries/new?playerId=${PLAYER_ID}&date=2026-12-31&fromWellness=1&kind=injury`
    );

    const both = buildMedicalAlertQuickActions({
      playerId: PLAYER_ID,
      date: "2026-12-31",
      hasPain: true,
      hasIllness: true,
    });
    assert.equal(both.length, 2);
    assert.equal(both[0].text, "🚑 Зафіксувати травму");
    assert.equal(both[1].text, "🤒 Оформити лікарняний");

    const parentInjury = buildMedicalAlertQuickActions({
      playerId: PLAYER_ID,
      date: "2026-12-31",
      parentMessageId: MSG_ID,
      parentMessageCategory: "home_injury",
    });
    assert.equal(parentInjury.length, 1);
    assert.equal(
      parentInjury[0].path,
      `/injuries/new?playerId=${PLAYER_ID}&date=2026-12-31&fromParentMsg=${MSG_ID}&kind=injury`
    );

    const parentIllness = buildMedicalAlertQuickActions({
      playerId: PLAYER_ID,
      date: "2026-12-31",
      parentMessageId: MSG_ID,
      parentMessageCategory: "illness",
    });
    assert.equal(parentIllness.length, 1);
    assert.equal(parentIllness[0].text, "🤒 Оформити лікарняний");

    const parentQuestion = buildMedicalAlertQuickActions({
      playerId: PLAYER_ID,
      date: "2026-12-31",
      parentMessageId: MSG_ID,
      parentMessageCategory: "question",
    });
    assert.deepEqual(parentQuestion, []);
  });

  it("buildInjuryInitialValuesFromWellness and buildInjuryInitialValuesFromParentMessage map clinical fields accurately", () => {
    const injuryVals = buildInjuryInitialValuesFromWellness({
      kind: "injury",
      date: "2026-12-31",
      entry: {
        pain: true,
        pain_vas: 7,
        pain_locations: ["knee_right"],
        pain_symptoms: ["sharp_movement"],
        pain_comment: "Біль при присіданні",
      },
    });
    assert.equal(injuryVals.isIllness, false);
    assert.equal(injuryVals.caseCategory, "injury");
    assert.equal(injuryVals.location, "knee");
    assert.equal(injuryVals.side, "right");
    assert.equal(injuryVals.injuryType, "ligament");
    assert.equal(injuryVals.vasScore, 7);
    assert.match(injuryVals.description || "", /Біль при присіданні/);

    const illnessVals = buildInjuryInitialValuesFromWellness({
      kind: "illness",
      date: "2026-12-31",
      entry: {
        illness: true,
        body_temperature: "37.8",
        illness_symptoms: ["sore_throat"],
        illness_comment: "Нежить з ранку",
      },
    });
    assert.equal(illnessVals.isIllness, true);
    assert.equal(illnessVals.caseCategory, "illness");
    assert.equal(illnessVals.osiicsCode, "INFC");
    assert.equal(illnessVals.location, "other");
    assert.match(illnessVals.description || "", /37\.8°C/);

    const parentVals = buildInjuryInitialValuesFromParentMessage({
      kind: "injury",
      date: "2026-12-31",
      message: "Підвернув стопу на фізкультурі",
    });
    assert.equal(parentVals.isIllness, false);
    assert.equal(parentVals.dateOfInjury, "2026-12-31");
    assert.match(parentVals.description || "", /Повідомлення батьків \(2026-12-31\)/);
  });

  it("buildMedicalAlertInlineKeyboard keeps card button at [0][0] and inserts quickActions in Row 2", () => {
    const kb = buildMedicalAlertInlineKeyboard({
      playerId: PLAYER_ID,
      appUrl: "https://med.example.com",
      contacts: [],
      quickActions: [
        {
          text: "🚑 Зафіксувати травму",
          path: `/injuries/new?playerId=${PLAYER_ID}&date=2026-12-31&fromWellness=1&kind=injury`,
        },
      ],
    });
    assert.ok(kb);
    assert.equal((kb.inline_keyboard[0][0] as any).url, `https://med.example.com/players/${PLAYER_ID}`);
    assert.equal(kb.inline_keyboard[1][0].text, "🚑 Зафіксувати травму");
    assert.equal(
      (kb.inline_keyboard[1][0] as any).url,
      `https://med.example.com/injuries/new?playerId=${PLAYER_ID}&date=2026-12-31&fromWellness=1&kind=injury`
    );
  });

  it("source invariants: proxy, auth-actions, injuries/new, player page, and CoachReadinessClient are wired", () => {
    const proxySrc = fs.readFileSync(path.join(process.cwd(), "src/proxy.ts"), "utf8");
    assert.match(proxySrc, /sanitizeLoginNextPath/);
    assert.match(proxySrc, /loginUrl\.searchParams\.set\("next"/);

    const authSrc = fs.readFileSync(path.join(process.cwd(), "src/actions/auth-actions.ts"), "utf8");
    assert.match(authSrc, /sanitizeLoginNextPath/);

    const newInjSrc = fs.readFileSync(path.join(process.cwd(), "src/app/injuries/new/page.tsx"), "utf8");
    assert.match(newInjSrc, /fromWellness/);
    assert.match(newInjSrc, /fromParentMsg/);
    assert.match(newInjSrc, /safeReturnTo/);

    const playerPageSrc = fs.readFileSync(path.join(process.cwd(), "src/app/players/[id]/page.tsx"), "utf8");
    assert.match(playerPageSrc, /Назад до світлофора/);

    const clientSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/readiness/CoachReadinessClient.tsx"),
      "utf8"
    );
    assert.match(clientSrc, /id=\{`player-\$\{player\.playerId\}`\}/);
  });
});
