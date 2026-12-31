import test from "node:test";
import assert from "node:assert/strict";
import {
  getDemoCustomerLoginId,
  provisionDemoCustomer,
  readDemoCustomerConfig,
  type DemoCustomerConfig,
} from "./demo-customer.service.js";
import { verifyPassword } from "./auth.service.js";
import type { StoredUserRecord } from "../types.js";

function createStore(initialUsers: StoredUserRecord[] = []) {
  const users = new Map(initialUsers.map((user) => [user.id, user]));
  return {
    users,
    async getUserByPhone(phone: string) {
      return [...users.values()].find((user) => user.phone === phone);
    },
    async getUserById(id: string) {
      return users.get(id);
    },
    async upsertUser(user: StoredUserRecord) {
      users.set(user.id, user);
      return user;
    },
  };
}

const config = {
  phone: "01700000001",
  password: "DemoPass123!",
  loginId: "DEMO-CUSTOMER",
} satisfies DemoCustomerConfig;

test("demo customer configuration requires a password and validates optional phone", () => {
  assert.equal(readDemoCustomerConfig({}), undefined);
  assert.equal(
    readDemoCustomerConfig({
      DEMO_CUSTOMER_PASSWORD: config.password,
    })?.loginId,
    config.loginId
  );
  assert.equal(
    readDemoCustomerConfig({
      DEMO_CUSTOMER_PHONE: config.phone,
      DEMO_CUSTOMER_PASSWORD: config.password,
    })?.phone,
    config.phone
  );
  assert.equal(
    readDemoCustomerConfig({
      DEMO_CUSTOMER_PASSWORD: config.password,
    })?.phone,
    undefined
  );
  assert.throws(
    () =>
      readDemoCustomerConfig({
        DEMO_CUSTOMER_PHONE: "123",
        DEMO_CUSTOMER_PASSWORD: config.password,
      }),
    /valid Bangladesh mobile number/
  );
});

test("demo login is unavailable when its required phone or password is missing", () => {
  assert.equal(
    getDemoCustomerLoginId({
      DEMO_CUSTOMER_ID: config.loginId,
      DEMO_CUSTOMER_PASSWORD: config.password,
    }),
    config.loginId
  );
});

test("provisioning is idempotent and stores a verifiable password hash", async () => {
  const store = createStore();

  await provisionDemoCustomer(config, store);
  await provisionDemoCustomer(config, store);

  assert.equal(store.users.size, 1);
  const user = store.users.get("demo-customer");
  assert.ok(user);
  assert.equal(user.phone, config.phone);
  assert.deepEqual(await verifyPassword(config.password, user), {
    valid: true,
    needsRehash: false,
  });
});

test("demo account provisions without a real phone number", async () => {
  const store = createStore();
  const demoConfig = readDemoCustomerConfig({
    DEMO_CUSTOMER_PASSWORD: config.password,
    DEMO_CUSTOMER_ID: config.loginId,
  });
  assert.ok(demoConfig);

  await provisionDemoCustomer(demoConfig, store);

  const user = store.users.get("demo-customer");
  assert.ok(user);
  assert.equal(user.phone, "00000000000");
  assert.deepEqual(await verifyPassword(config.password, user), {
    valid: true,
    needsRehash: false,
  });
});

test("provisioning preserves an existing demo phone when no phone is configured", async () => {
  const existing = {
    ...config,
    id: "demo-customer",
    name: "Demo Customer",
    district: "ঢাকা",
    createdAt: new Date().toISOString(),
    info: {},
    setupDone: true,
    salt: "salt",
    hash: "hash",
  } satisfies StoredUserRecord;
  const store = createStore([existing]);
  const demoConfig = readDemoCustomerConfig({
    DEMO_CUSTOMER_PASSWORD: config.password,
  });

  await provisionDemoCustomer(demoConfig, store);

  assert.equal(store.users.get(existing.id)?.phone, config.phone);
});

test("provisioning refuses to replace a different customer's account", async () => {
  const existing: StoredUserRecord = {
    id: "customer-1",
    name: "Existing Customer",
    phone: config.phone,
    district: "ঢাকা",
    createdAt: new Date().toISOString(),
    info: {},
    salt: "salt",
    hash: "hash",
  };
  const store = createStore([existing]);

  await assert.rejects(provisionDemoCustomer(config, store), /non-demo customer/);
  assert.equal(store.users.size, 1);
  assert.equal(store.users.get(existing.id), existing);
});
