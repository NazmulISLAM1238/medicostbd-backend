import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { dbAdapter } from "../db/db-adapter.js";
import { hashAdminPassword } from "../services/auth.service.js";
import type { Order } from "../types.js";
import apiRoutes from "./api.js";

test("all non-owner roles can read every admin section but cannot write", async () => {
  const previous = {
    users: process.env.ADMIN_USERS,
    email: process.env.ADMIN_EMAIL,
    hash: process.env.ADMIN_PASSWORD_HASH,
    password: process.env.ADMIN_PASSWORD,
    nodeEnv: process.env.NODE_ENV,
  };
  const email = "catalog@example.com";
  const orderEmail = "orders@example.com";
  const reportEmail = "reports@example.com";
  const password = "secure-test-password";
  const passwordHash = await hashAdminPassword(password);
  const originalGetOrders = dbAdapter.getOrders;
  const testOrders: Order[] = [
    {
      id: "rbac-performance-paid",
      userId: "performance-test-user",
      date: "2026-12-13T05:00:00.000Z",
      name: "Paid Customer",
      phone: "01700000000",
      address: "Test address",
      district: "ঢাকা",
      items: [],
      subtotal: 100,
      delivery: 10,
      total: 110,
      payment: "sslcommerz",
      status: "paid",
      deliveryStatus: "complete",
    },
    {
      id: "rbac-performance-pending",
      userId: "performance-test-user",
      date: "2026-12-12T05:00:00.000Z",
      name: "Pending Customer",
      phone: "01800000000",
      address: "Test address",
      district: "চট্টগ্রাম",
      items: [],
      subtotal: 40,
      delivery: 10,
      total: 50,
      payment: "cod",
      status: "placed",
      deliveryStatus: "pending",
    },
  ];
  dbAdapter.getOrders = async () => testOrders;
  process.env.NODE_ENV = "test";
  process.env.ADMIN_USERS = JSON.stringify([
    {
      email: "owner@example.com",
      role: "owner",
      passwordHash,
    },
    {
      email,
      role: "catalog_manager",
      passwordHash,
    },
    {
      email: orderEmail,
      role: "order_manager",
      passwordHash,
    },
    {
      email: reportEmail,
      role: "report_viewer",
      passwordHash,
    },
  ]);
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.ADMIN_PASSWORD;

  const app = express();
  app.use(express.json());
  app.use("/api", apiRoutes);
  const server = app.listen(0);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const allSections = [
      "dashboard",
      "hospitals",
      "doctors",
      "medicines",
      "deliveryZones",
      "orders",
      "payments",
    ];
    for (const roleEmail of [email, orderEmail, reportEmail]) {
      const loginResponse = await fetch(`http://127.0.0.1:${address.port}/api/admin/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: roleEmail, password }),
      });
      assert.equal(loginResponse.status, 200);
      const loginBody = (await loginResponse.json()) as {
        token?: string;
        data?: { sections?: { key: string }[] };
      };
      assert.equal(loginBody.token, undefined);
      assert.deepEqual(loginBody.data?.sections?.map((s) => s.key), allSections);
      const cookie = loginResponse.headers.get("set-cookie");
      assert.match(cookie ?? "", /mc_admin_session=.*HttpOnly/);
      assert.match(cookie ?? "", /SameSite=Strict/);
      const cookieHeader = { Cookie: cookie!.split(";")[0] };

      for (const path of [
        "/api/admin/stats",
        "/api/admin/hospitals",
        "/api/admin/doctors",
        "/api/admin/medicines",
        "/api/admin/delivery-zones",
        "/api/admin/orders",
        "/api/admin/payments",
      ]) {
        const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
          headers: cookieHeader,
        });
        assert.equal(response.status, 200, `${roleEmail} should read ${path}`);
      }

      const publicOrdersResponse = await fetch(`http://127.0.0.1:${address.port}/api/orders`, {
        headers: cookieHeader,
      });
      assert.equal(publicOrdersResponse.status, 200);

      const adminOrdersResponse = await fetch(
        `http://127.0.0.1:${address.port}/api/admin/orders?period=all&tab=all`,
        { headers: cookieHeader }
      );
      assert.equal(adminOrdersResponse.status, 200);
      const adminOrdersBody = (await adminOrdersResponse.json()) as {
        data: {
          items: Order[];
          summary: {
            orders: number;
            total: number;
            subtotal: number;
            delivery: number;
            delivered: number;
            deliveredAmount: number;
            pending: number;
            pendingAmount: number;
            paidAmount: number;
          };
          tabCounts: { all: number; pending: number; complete: number };
        };
      };
      assert.deepEqual(
        adminOrdersBody.data.items.map((order) => order.id),
        ["rbac-performance-paid", "rbac-performance-pending"]
      );
      assert.deepEqual(adminOrdersBody.data.summary, {
        orders: 2,
        total: 160,
        subtotal: 140,
        delivery: 20,
        delivered: 1,
        deliveredAmount: 110,
        pending: 1,
        pendingAmount: 50,
        paidAmount: 110,
      });
      assert.deepEqual(adminOrdersBody.data.tabCounts, {
        all: 2,
        pending: 1,
        complete: 1,
      });

      const pendingResponse = await fetch(
        `http://127.0.0.1:${address.port}/api/admin/orders?period=all&tab=pending`,
        { headers: cookieHeader }
      );
      assert.equal(pendingResponse.status, 200);
      const pendingBody = (await pendingResponse.json()) as {
        data: { items: Order[] };
      };
      assert.deepEqual(
        pendingBody.data.items.map((order) => order.id),
        ["rbac-performance-pending"]
      );

      const paymentsResponse = await fetch(
        `http://127.0.0.1:${address.port}/api/admin/payments?q=performance`,
        { headers: cookieHeader }
      );
      assert.equal(paymentsResponse.status, 200);
      const paymentsBody = (await paymentsResponse.json()) as {
        data: {
          items: Order[];
          summary: {
            collected: number;
            onlinePaid: number;
            codPaid: number;
            codPending: number;
            unpaid: number;
            paidCount: number;
            unpaidCount: number;
          };
        };
      };
      assert.deepEqual(
        paymentsBody.data.items.map((order) => order.id),
        ["rbac-performance-paid", "rbac-performance-pending"]
      );
      assert.deepEqual(paymentsBody.data.summary, {
        collected: 110,
        onlinePaid: 110,
        codPaid: 0,
        codPending: 50,
        unpaid: 0,
        paidCount: 1,
        unpaidCount: 0,
      });

      const catalogWriteResponse = await fetch(
        `http://127.0.0.1:${address.port}/api/admin/hospitals`,
        {
          method: "POST",
          headers: { ...cookieHeader, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }
      );
      assert.equal(catalogWriteResponse.status, 403);

      const doctorUpdateResponse = await fetch(
        `http://127.0.0.1:${address.port}/api/admin/doctors/1`,
        {
          method: "PUT",
          headers: { ...cookieHeader, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }
      );
      assert.equal(doctorUpdateResponse.status, 403);

      const orderWriteResponse = await fetch(
        `http://127.0.0.1:${address.port}/api/admin/orders/order-1/delivery`,
        { method: "PATCH", headers: cookieHeader }
      );
      assert.equal(orderWriteResponse.status, 403);
    }

    const ownerLogin = await fetch(`http://127.0.0.1:${address.port}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner@example.com", password }),
    });
    assert.equal(ownerLogin.status, 200);
    const ownerLoginBody = (await ownerLogin.json()) as {
      data?: {
        sections?: {
          key: string;
          actions: { update?: boolean };
          formFields?: { key: string; type?: string; options?: { value: string }[] }[];
        }[];
      };
    };
    const doctorSection = ownerLoginBody.data?.sections?.find(
      (section) => section.key === "doctors"
    );
    assert.equal(doctorSection?.actions.update, true);
    const doctorStatusField = doctorSection?.formFields?.find(
      (field) => field.key === "status"
    );
    assert.equal(doctorStatusField?.type, "select");
    assert.deepEqual(
      doctorStatusField?.options?.map((option) => option.value),
      ["Active", "Inactive"]
    );
    const ownerCookie = ownerLogin.headers.get("set-cookie")!.split(";")[0];
    const ownerWriteResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/admin/hospitals`,
      {
        method: "POST",
        headers: { Cookie: ownerCookie, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }
    );
    assert.equal(ownerWriteResponse.status, 400);

    const ownerDoctorUpdateResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/admin/doctors/1`,
      {
        method: "PUT",
        headers: { Cookie: ownerCookie, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }
    );
    assert.equal(ownerDoctorUpdateResponse.status, 400);

    const ownerDeliveryResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/admin/orders/nonexistent-rbac-test-order/delivery`,
      { method: "PATCH", headers: { Cookie: ownerCookie } }
    );
    assert.equal(ownerDeliveryResponse.status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    if (previous.users === undefined) delete process.env.ADMIN_USERS;
    else process.env.ADMIN_USERS = previous.users;
    if (previous.email === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = previous.email;
    if (previous.hash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = previous.hash;
    if (previous.password === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previous.password;
    dbAdapter.getOrders = originalGetOrders;
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
  }
});
