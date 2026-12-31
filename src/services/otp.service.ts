import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

export interface OtpCode {
  code: string;
  salt: string;
  hash: string;
}

interface TwilioConfig {
  accountSid: string;
  authToken: string;
  messagingServiceSid?: string;
  fromNumber?: string;
}

export function createOtpCode(): OtpCode {
  const code = String(randomInt(100_000, 1_000_000));
  const salt = randomBytes(16).toString("hex");
  return { code, salt, hash: hashOtp(code, salt) };
}

export function hashOtp(code: string, salt: string): string {
  return createHash("sha256").update(`${salt}:${code}`).digest("hex");
}

export function verifyOtp(code: string, salt: string, hash: string): boolean {
  const expected = Buffer.from(hash, "hex");
  const actual = Buffer.from(hashOtp(code, salt), "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function getTwilioConfig(): TwilioConfig | undefined {
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID?.trim();
  const fromNumber = process.env.TWILIO_FROM_NUMBER?.trim();

  if (!accountSid && !authToken && !messagingServiceSid && !fromNumber) {
    return undefined;
  }
  if (
    !accountSid ||
    !authToken ||
    Boolean(messagingServiceSid) === Boolean(fromNumber)
  ) {
    throw new Error(
      "SMS gateway configuration is incomplete. Set Twilio credentials and exactly one sender option."
    );
  }
  return {
    accountSid,
    authToken,
    messagingServiceSid,
    fromNumber,
  };
}

export function isOtpSmsConfigured(): boolean {
  return getTwilioConfig() !== undefined;
}

export async function sendOtpSms(phone: string, code: string): Promise<void> {
  await sendSms(
    phone,
    `আপনার MediCostBD ভেরিফিকেশন কোড: ${code}। কোডটি ৫ মিনিটের মধ্যে ব্যবহার করুন।`
  );
}

export async function sendBundleReminderSms(phone: string): Promise<void> {
  await sendSms(
    phone,
    "MediCostBD: আপনার মাসিক ওষুধ অর্ডারের সময় হয়েছে।"
  );
}

async function sendSms(phone: string, message: string): Promise<void> {
  const config = getTwilioConfig();
  if (!config) {
    throw new Error("SMS is not configured. Configure the Twilio gateway.");
  }

  const body = new URLSearchParams({
    To: `+88${phone}`,
    Body: message,
  });
  if (config.messagingServiceSid) {
    body.set("MessagingServiceSid", config.messagingServiceSid);
  } else if (config.fromNumber) {
    body.set("From", config.fromNumber);
  }

  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(
          `${config.accountSid}:${config.authToken}`
        ).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      signal: AbortSignal.timeout(10_000),
    }
  );
  if (!response.ok) {
    throw new Error(`SMS gateway rejected the message (HTTP ${response.status}).`);
  }
}
