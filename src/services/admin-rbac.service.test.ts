import assert from "node:assert/strict";
import test from "node:test";
import { hashAdminPassword } from "./auth.service.js";
import {
  authenticateAdmin,
  buildAdminCapabilities,
  getAdminAccount,
  getAdminPermissions,
} from "./admin-rbac.service.js";

test("owner has full access while every other role can read all sections only", async () => {
  const previous = {
    users: process.env.ADMIN_USERS,
    email: process.env.ADMIN_EMAIL,
    hash: process.env.ADMIN_PASSWORD_HASH,
    password: process.env.ADMIN_PASSWORD,
  };
  try {
    const passwordHash = await hashAdminPassword("secure-test-password");
    process.env.ADMIN_USERS = JSON.stringify([
      { email: "catalog@example.com", role: "catalog_manager", passwordHash },
    ]);
    delete process.env.ADMIN_EMAIL;
    delete process.env.ADMIN_PASSWORD_HASH;
    delete process.env.ADMIN_PASSWORD;

    assert.deepEqual(getAdminAccount("CATALOG@example.com"), {
      email: "catalog@example.com",
      role: "catalog_manager",
    });
    const readOnlyPermissions = [
      "dashboard:read",
      "catalog:read",
      "orders:read",
      "payments:read",
    ];
    assert.deepEqual(getAdminPermissions("catalog_manager"), readOnlyPermissions);
    assert.deepEqual(getAdminPermissions("order_manager"), readOnlyPermissions);
    assert.deepEqual(getAdminPermissions("report_viewer"), readOnlyPermissions);
    const catalogCaps = buildAdminCapabilities("catalog_manager");
    assert.deepEqual(
      catalogCaps.sections.map((s) => s.key),
      ["dashboard", "hospitals", "doctors", "medicines", "deliveryZones", "orders", "payments"]
    );
    for (const section of catalogCaps.sections) {
      assert.equal(section.actions.read, true);
      assert.equal(Boolean(section.actions.create), false);
      assert.equal(Boolean(section.actions.update), false);
      assert.equal(Boolean(section.actions.delete), false);
      assert.equal(Boolean(section.actions.importCsv), false);
    }

    const viewerCaps = buildAdminCapabilities("report_viewer");
    assert.equal(viewerCaps.sections.find((s) => s.key === "hospitals")?.actions.create, false);
    assert.equal(viewerCaps.sections.find((s) => s.key === "orders")?.actions.markDelivered, false);

    const orderCaps = buildAdminCapabilities("order_manager");
    assert.deepEqual(
      orderCaps.sections.map((s) => s.key),
      ["dashboard", "hospitals", "doctors", "medicines", "deliveryZones", "orders", "payments"]
    );
    assert.equal(orderCaps.sections.find((s) => s.key === "orders")?.actions.markDelivered, false);
    assert.equal(orderCaps.sections.find((s) => s.key === "orders")?.actions.read, true);
    for (const section of orderCaps.sections) {
      assert.equal(section.actions.read, true);
      assert.equal(Boolean(section.actions.create), false);
      assert.equal(Boolean(section.actions.update), false);
      assert.equal(Boolean(section.actions.delete), false);
      assert.equal(Boolean(section.actions.markDelivered), false);
    }

    const ownerCaps = buildAdminCapabilities("owner");
    assert.deepEqual(ownerCaps.permissions, [
      "dashboard:read",
      "catalog:read",
      "catalog:write",
      "orders:read",
      "orders:write",
      "payments:read",
    ]);
    for (const section of ownerCaps.sections) {
      assert.equal(section.actions.read, true);
      if (["hospitals", "doctors", "medicines", "deliveryZones"].includes(section.key)) {
        assert.equal(section.actions.create, true);
        assert.equal(section.actions.update, true);
        assert.equal(section.actions.delete, true);
        assert.equal(section.actions.importCsv, true);
      }
    }
    assert.equal(ownerCaps.sections.find((s) => s.key === "orders")?.actions.markDelivered, true);

    assert.deepEqual(
      await authenticateAdmin("catalog@example.com", "secure-test-password"),
      { email: "catalog@example.com", role: "catalog_manager" }
    );
    assert.equal(
      await authenticateAdmin("catalog@example.com", "wrong-password"),
      undefined
    );
  } finally {
    if (previous.users === undefined) delete process.env.ADMIN_USERS;
    else process.env.ADMIN_USERS = previous.users;
    if (previous.email === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = previous.email;
    if (previous.hash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = previous.hash;
    if (previous.password === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous.password;
  }
});

test("invalid ADMIN_USERS configuration fails explicitly", () => {
  const previous = process.env.ADMIN_USERS;
  process.env.ADMIN_USERS = "not-json";
  try {
    assert.throws(() => getAdminAccount("admin@example.com"), /valid JSON array/);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_USERS;
    else process.env.ADMIN_USERS = previous;
  }
});

test("development env supports one plaintext account per role", async () => {
  const keys = [
    "ADMIN_USERS",
    "ADMIN_EMAIL",
    "ADMIN_PASSWORD_HASH",
    "ADMIN_PASSWORD",
    "ADMIN_CATALOG_EMAIL",
    "ADMIN_CATALOG_PASSWORD",
    "ADMIN_ORDERS_EMAIL",
    "ADMIN_ORDERS_PASSWORD",
    "ADMIN_REPORTS_EMAIL",
    "ADMIN_REPORTS_PASSWORD",
    "NODE_ENV",
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.NODE_ENV = "development";
    for (const key of keys) delete process.env[key];
    process.env.ADMIN_EMAIL = "owner@medicostbd.local";
    process.env.ADMIN_PASSWORD = "owner-test-password";
    process.env.ADMIN_CATALOG_EMAIL = "catalog@medicostbd.local";
    process.env.ADMIN_CATALOG_PASSWORD = "catalog-test-password";
    process.env.ADMIN_ORDERS_EMAIL = "orders@medicostbd.local";
    process.env.ADMIN_ORDERS_PASSWORD = "orders-test-password";
    process.env.ADMIN_REPORTS_EMAIL = "reports@medicostbd.local";
    process.env.ADMIN_REPORTS_PASSWORD = "reports-test-password";

    assert.equal(getAdminAccount("catalog@medicostbd.local")?.role, "catalog_manager");
    assert.equal(getAdminAccount("orders@medicostbd.local")?.role, "order_manager");
    assert.equal(getAdminAccount("reports@medicostbd.local")?.role, "report_viewer");
    assert.equal(
      (await authenticateAdmin("owner@medicostbd.local", "owner-test-password"))?.role,
      "owner"
    );
    assert.equal(
      (await authenticateAdmin("catalog@medicostbd.local", "catalog-test-password"))?.role,
      "catalog_manager"
    );
    assert.equal(
      await authenticateAdmin("catalog@medicostbd.local", "wrong-password"),
      undefined
    );
  } finally {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("plaintext role passwords are rejected in production", () => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    users: process.env.ADMIN_USERS,
    catalogEmail: process.env.ADMIN_CATALOG_EMAIL,
    catalogPassword: process.env.ADMIN_CATALOG_PASSWORD,
  };
  try {
    process.env.NODE_ENV = "production";
    delete process.env.ADMIN_USERS;
    process.env.ADMIN_CATALOG_EMAIL = "catalog@medicostbd.local";
    process.env.ADMIN_CATALOG_PASSWORD = "catalog-test-password";
    assert.throws(
      () => getAdminAccount("catalog@medicostbd.local"),
      /Plaintext admin passwords are development-only/
    );
  } finally {
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.users === undefined) delete process.env.ADMIN_USERS;
    else process.env.ADMIN_USERS = previous.users;
    if (previous.catalogEmail === undefined) delete process.env.ADMIN_CATALOG_EMAIL;
    else process.env.ADMIN_CATALOG_EMAIL = previous.catalogEmail;
    if (previous.catalogPassword === undefined) delete process.env.ADMIN_CATALOG_PASSWORD;
    else process.env.ADMIN_CATALOG_PASSWORD = previous.catalogPassword;
  }
});
