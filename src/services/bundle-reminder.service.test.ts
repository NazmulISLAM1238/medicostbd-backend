import assert from "node:assert/strict";
import test from "node:test";
import {
  getBundleReminderPhone,
  isBundleReminderDue,
} from "./bundle-reminder.service.js";
import type { Bundle } from "../types.js";

const bundle: Bundle = {
  id: "bundle-1",
  userId: "user-1",
  name: "মাসিক ওষুধ",
  items: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  reminderDay: 31,
};

test("monthly reminders use the selected day at 10am Bangladesh time", () => {
  assert.equal(
    isBundleReminderDue(
      { ...bundle, reminderDay: 12 },
      new Date("2026-03-12T03:59:00.000Z")
    ),
    false
  );
  assert.equal(
    isBundleReminderDue(
      { ...bundle, reminderDay: 12 },
      new Date("2026-03-12T04:00:00.000Z")
    ),
    true
  );
});

test("day 31 reminders fall back to the last day of shorter months", () => {
  assert.equal(isBundleReminderDue(bundle, new Date("2026-02-28T04:00:00.000Z")), true);
  assert.equal(isBundleReminderDue(bundle, new Date("2026-03-30T04:00:00.000Z")), false);
  assert.equal(isBundleReminderDue(bundle, new Date("2026-03-31T04:00:00.000Z")), true);
});

test("bundles without a reminder date or already sent this month are skipped", () => {
  const date = new Date("2026-03-31T04:00:00.000Z");
  assert.equal(isBundleReminderDue({ ...bundle, reminderDay: undefined }, date), false);
  assert.equal(
    isBundleReminderDue({ ...bundle, lastReminderSentFor: "2026-03" }, date),
    false
  );
  assert.equal(
    isBundleReminderDue(
      { ...bundle, lastReminderSentFor: "2026-02" },
      date
    ),
    true
  );
});

test("guest bundle reminders use the order phone, with account phone as legacy fallback", () => {
  assert.equal(getBundleReminderPhone({ ...bundle, phone: "01712345678" }), "01712345678");
  assert.equal(getBundleReminderPhone(bundle, "01812345678"), "01812345678");
  assert.equal(getBundleReminderPhone({ ...bundle, phone: "invalid" }), undefined);
});
