import { dbAdapter } from "../db/db-adapter.js";
import type { StoredUserRecord } from "../types.js";
import { hashPassword } from "./auth.service.js";

const DEMO_CUSTOMER_ID = "demo-customer";
const RESERVED_DEMO_CUSTOMER_PHONE = "00000000000";
const BD_PHONE_PATTERN = /^01[3-9]\d{8}$/;

export interface DemoCustomerConfig {
  phone?: string;
  password: string;
  loginId: string;
}

const DEFAULT_DEMO_CUSTOMER_LOGIN_ID = "DEMO-CUSTOMER";
const DEMO_LOGIN_ID_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/i;

type UserStore = Pick<
  typeof dbAdapter,
  "getUserByPhone" | "getUserById" | "upsertUser"
>;

export function readDemoCustomerConfig(
  env: NodeJS.ProcessEnv = process.env
): DemoCustomerConfig | undefined {
  const phone = env.DEMO_CUSTOMER_PHONE?.trim();
  const password = env.DEMO_CUSTOMER_PASSWORD;
  const loginId =
    env.DEMO_CUSTOMER_ID?.trim() || DEFAULT_DEMO_CUSTOMER_LOGIN_ID;

  if (!password) return undefined;
  if (phone && !BD_PHONE_PATTERN.test(phone)) {
    throw new Error("DEMO_CUSTOMER_PHONE must be a valid Bangladesh mobile number.");
  }
  if (password.length < 8 || password.length > 128 || /^\s+$/.test(password)) {
    throw new Error("DEMO_CUSTOMER_PASSWORD must be 8 to 128 characters.");
  }
  if (!DEMO_LOGIN_ID_PATTERN.test(loginId)) {
    throw new Error(
      "DEMO_CUSTOMER_ID must be 3 to 32 letters, digits, hyphens, or underscores."
    );
  }

  return {
    ...(phone ? { phone } : {}),
    password,
    loginId,
  };
}

export function getDemoCustomerLoginId(
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  if (!env.DEMO_CUSTOMER_PASSWORD) return undefined;
  return readDemoCustomerConfig(env)?.loginId;
}

export async function provisionDemoCustomer(
  config: DemoCustomerConfig | undefined = readDemoCustomerConfig(),
  store: UserStore = dbAdapter
): Promise<void> {
  if (!config) return;

  const existingById = await store.getUserById(DEMO_CUSTOMER_ID);
  const phone = config.phone ?? existingById?.phone ?? RESERVED_DEMO_CUSTOMER_PHONE;
  const existingByPhone = config.phone
    ? await store.getUserByPhone(config.phone)
    : undefined;
  if (existingByPhone && existingByPhone.id !== DEMO_CUSTOMER_ID) {
    throw new Error(
      "DEMO_CUSTOMER_PHONE is already assigned to a non-demo customer account."
    );
  }

  if (config.phone && existingById && existingById.phone !== config.phone) {
    throw new Error(
      "The existing demo customer uses a different phone; refusing to create another demo account."
    );
  }

  const existing = existingById ?? existingByPhone;
  const credentials = await hashPassword(config.password);
  const user: StoredUserRecord = {
    id: DEMO_CUSTOMER_ID,
    name: "Demo Customer",
    phone,
    district: "ঢাকা",
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    info: existing?.info ?? {},
    setupDone: true,
    ...credentials,
  };

  await store.upsertUser(user);
}
