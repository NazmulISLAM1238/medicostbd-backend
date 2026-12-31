import { dbAdapter } from "../db/db-adapter.js";
import type { Bundle } from "../types.js";
import { isOtpSmsConfigured, sendBundleReminderSms } from "./otp.service.js";

const TIME_ZONE = "Asia/Dhaka";
const SEND_AFTER_LOCAL_HOUR = 10;
const CHECK_INTERVAL_MS = 60_000;
const BD_PHONE_PATTERN = /^01[3-9]\d{8}$/;
let schedulerStarted = false;
let checkInProgress = false;
let smsConfigurationErrorLogged = false;

interface DhakaDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  monthKey: string;
}

export function getDhakaDateParts(date: Date): DhakaDateParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  const year = value("year");
  const month = value("month");
  return {
    year,
    month,
    day: value("day"),
    hour: value("hour"),
    monthKey: `${year}-${String(month).padStart(2, "0")}`,
  };
}

export function isBundleReminderDue(bundle: Bundle, date: Date): boolean {
  if (!bundle.reminderDay) return false;
  const local = getDhakaDateParts(date);
  if (bundle.lastReminderSentFor === local.monthKey) return false;
  const daysInMonth = new Date(Date.UTC(local.year, local.month, 0)).getUTCDate();
  return (
    local.hour >= SEND_AFTER_LOCAL_HOUR &&
    local.day === Math.min(bundle.reminderDay, daysInMonth)
  );
}

export function getBundleReminderPhone(
  bundle: Bundle,
  userPhone?: string
): string | undefined {
  const phone = bundle.phone ?? userPhone;
  return phone && BD_PHONE_PATTERN.test(phone) ? phone : undefined;
}

export async function sendDueBundleReminders(date = new Date()): Promise<void> {
  let smsConfigured: boolean;
  try {
    smsConfigured = isOtpSmsConfigured();
    smsConfigurationErrorLogged = false;
  } catch (err) {
    if (!smsConfigurationErrorLogged) {
      console.error("[Bundle reminders] SMS gateway configuration is invalid:", err);
      smsConfigurationErrorLogged = true;
    }
    return;
  }
  if (!smsConfigured) return;

  const local = getDhakaDateParts(date);
  const bundles = await dbAdapter.getBundles();
  for (const bundle of bundles) {
    if (
      !bundle.reminderDay ||
      bundle.lastReminderSentFor === local.monthKey ||
      !isBundleReminderDue(bundle, date)
    ) {
      continue;
    }

    try {
      let phone = getBundleReminderPhone(bundle);
      if (!phone) {
        const user = await dbAdapter.getUserById(bundle.userId);
        phone = getBundleReminderPhone(bundle, user?.phone);
      }
      if (!phone) {
        console.error(`[Bundle reminders] Valid phone unavailable for bundle ${bundle.id}.`);
        continue;
      }

      const lastOrderedDate = bundle.lastOrderedAt
        ? new Date(bundle.lastOrderedAt)
        : undefined;
      const wasOrderedThisMonth =
        lastOrderedDate &&
        !Number.isNaN(lastOrderedDate.getTime()) &&
        getDhakaDateParts(lastOrderedDate).monthKey === local.monthKey;
      const createdDate = new Date(bundle.createdAt);
      const wasCreatedThisMonth =
        !Number.isNaN(createdDate.getTime()) &&
        getDhakaDateParts(createdDate).monthKey === local.monthKey;
      if (!wasOrderedThisMonth && !wasCreatedThisMonth) {
        await sendBundleReminderSms(phone);
      }
      await dbAdapter.upsertBundle({
        ...bundle,
        lastReminderSentFor: local.monthKey,
      });
    } catch (err) {
      console.error(
        `[Bundle reminders] Could not process bundle ${bundle.id}:`,
        err
      );
    }
  }
}

export function startBundleReminderScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const runCheck = async () => {
    if (checkInProgress) return;
    checkInProgress = true;
    try {
      await sendDueBundleReminders();
    } catch (err) {
      console.error("[Bundle reminders] Scheduled check failed:", err);
    } finally {
      checkInProgress = false;
    }
  };

  void runCheck();
  setInterval(() => void runCheck(), CHECK_INTERVAL_MS);
}
