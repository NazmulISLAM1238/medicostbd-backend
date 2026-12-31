import { timingSafeEqual } from "node:crypto";
import { verifyAdminPassword, verifyAdminPasswordHash } from "./auth.service.js";
import {
  ADMIN_CATALOG_FIELDS,
  ADMIN_CSV_PLACEHOLDERS,
  type AdminFieldSchema,
} from "./admin-catalog.service.js";

export const ADMIN_PERMISSIONS = [
  "dashboard:read",
  "catalog:read",
  "catalog:write",
  "orders:read",
  "orders:write",
  "payments:read",
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];
export type AdminRole =
  | "owner"
  | "catalog_manager"
  | "order_manager"
  | "report_viewer";

export type AdminSectionKey =
  | "dashboard"
  | "hospitals"
  | "doctors"
  | "medicines"
  | "deliveryZones"
  | "orders"
  | "payments";

export interface AdminSectionActions {
  read: boolean;
  create?: boolean;
  update?: boolean;
  delete?: boolean;
  importCsv?: boolean;
  markDelivered?: boolean;
  viewReceipt?: boolean;
}

export interface AdminSectionDescriptor {
  key: AdminSectionKey;
  label: string;
  route: string;
  actions: AdminSectionActions;
  formFields?: AdminFieldSchema[];
  genericFormFields?: AdminFieldSchema[];
  csvPlaceholder?: string;
  genericCsvPlaceholder?: string;
}

export interface AdminCapabilities {
  role: AdminRole;
  roleLabel: string;
  permissions: readonly AdminPermission[];
  defaultSection: AdminSectionKey;
  sections: AdminSectionDescriptor[];
}

interface AdminCredentials {
  email: string;
  role: AdminRole;
  passwordHash?: string;
  password?: string;
  legacyCredential?: true;
}

const ROLE_LABELS: Record<AdminRole, string> = {
  owner: "Owner (Full Access)",
  catalog_manager: "Catalog Manager (Read-Only)",
  order_manager: "Order Manager (Read-Only)",
  report_viewer: "Report Viewer (Read-Only)",
};

const READ_ONLY_PERMISSIONS = [
  "dashboard:read",
  "catalog:read",
  "orders:read",
  "payments:read",
] as const satisfies readonly AdminPermission[];

const ROLE_PERMISSIONS: Record<AdminRole, readonly AdminPermission[]> = {
  owner: ADMIN_PERMISSIONS,
  catalog_manager: READ_ONLY_PERMISSIONS,
  order_manager: READ_ONLY_PERMISSIONS,
  report_viewer: READ_ONLY_PERMISSIONS,
};

const isAdminRole = (value: unknown): value is AdminRole =>
  value === "owner" ||
  value === "catalog_manager" ||
  value === "order_manager" ||
  value === "report_viewer";

function configuredAdmins(): AdminCredentials[] {
  const plaintextAdminKeys = [
    "ADMIN_PASSWORD",
    "ADMIN_CATALOG_PASSWORD",
    "ADMIN_ORDERS_PASSWORD",
    "ADMIN_REPORTS_PASSWORD",
  ];
  if (
    process.env.NODE_ENV === "production" &&
    plaintextAdminKeys.some((key) => process.env[key]?.trim())
  ) {
    throw new Error(
      "Plaintext admin passwords are development-only. Configure ADMIN_USERS with scrypt password hashes."
    );
  }

  const serialized = process.env.ADMIN_USERS?.trim();
  if (serialized) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(serialized);
    } catch {
      throw new Error("ADMIN_USERS must be a valid JSON array.");
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error("ADMIN_USERS must be a non-empty JSON array.");
    }
    const emails = new Set<string>();
    return parsed.map((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error(`ADMIN_USERS entry ${index + 1} must be an object.`);
      }
      const record = entry as Record<string, unknown>;
      const email = typeof record.email === "string" ? record.email.trim() : "";
      const role = record.role;
      const passwordHash =
        typeof record.passwordHash === "string" ? record.passwordHash.trim() : "";
      if (
        !email ||
        !email.includes("@") ||
        !isAdminRole(role) ||
        !/^[\da-f]{32}:scrypt\$[\da-f]{128}$/i.test(passwordHash)
      ) {
        throw new Error(
          `ADMIN_USERS entry ${index + 1} requires a valid email, role, and scrypt passwordHash.`
        );
      }
      const normalizedEmail = email.toLowerCase();
      if (emails.has(normalizedEmail)) {
        throw new Error(`ADMIN_USERS contains duplicate email "${email}".`);
      }
      emails.add(normalizedEmail);
      return { email, role, passwordHash };
    });
  }

  const email = process.env.ADMIN_EMAIL?.trim();
  const ownerPasswordHash = process.env.ADMIN_PASSWORD_HASH?.trim();
  const ownerPassword = process.env.ADMIN_PASSWORD;
  const accounts: AdminCredentials[] =
    email && (ownerPasswordHash || ownerPassword)
      ? [{ email, role: "owner", legacyCredential: true }]
      : [];
  const roleAccounts = [
    {
      email: process.env.ADMIN_CATALOG_EMAIL?.trim(),
      password: process.env.ADMIN_CATALOG_PASSWORD,
      role: "catalog_manager" as const,
    },
    {
      email: process.env.ADMIN_ORDERS_EMAIL?.trim(),
      password: process.env.ADMIN_ORDERS_PASSWORD,
      role: "order_manager" as const,
    },
    {
      email: process.env.ADMIN_REPORTS_EMAIL?.trim(),
      password: process.env.ADMIN_REPORTS_PASSWORD,
      role: "report_viewer" as const,
    },
  ];
  for (const account of roleAccounts) {
    if (!account.email && !account.password) continue;
    if (!account.email?.includes("@") || !account.password?.trim()) {
      throw new Error(`${account.role} requires both an email and password.`);
    }
    accounts.push({
      email: account.email,
      password: account.password,
      role: account.role,
    });
  }

  const emails = new Set<string>();
  for (const account of accounts) {
    const normalizedEmail = account.email.toLowerCase();
    if (emails.has(normalizedEmail)) {
      throw new Error(`Admin email "${account.email}" is configured more than once.`);
    }
    emails.add(normalizedEmail);
  }
  return accounts;
}

export function validateAdminConfiguration(): void {
  configuredAdmins();
}

export function getAdminAccount(email: string): Pick<AdminCredentials, "email" | "role"> | undefined {
  const normalizedEmail = email.trim().toLowerCase();
  const account = configuredAdmins().find(
    (candidate) => candidate.email.toLowerCase() === normalizedEmail
  );
  return account ? { email: account.email, role: account.role } : undefined;
}

export function getAdminPermissions(role: AdminRole): readonly AdminPermission[] {
  return ROLE_PERMISSIONS[role];
}

export function buildAdminCapabilities(role: AdminRole): AdminCapabilities {
  const permissions = getAdminPermissions(role);
  const can = (permission: AdminPermission) => permissions.includes(permission);
  const canWriteCatalog = can("catalog:write");
  const canWriteOrders = can("orders:write");

  const sections: AdminSectionDescriptor[] = [];

  if (can("dashboard:read")) {
    sections.push({
      key: "dashboard",
      label: "Dashboard",
      route: "/dashboard",
      actions: { read: true },
    });
  }

  if (can("catalog:read")) {
    sections.push(
      {
        key: "hospitals",
        label: "হাসপাতাল",
        route: "/hospitals",
        actions: {
          read: true,
          create: canWriteCatalog,
          update: canWriteCatalog,
          delete: canWriteCatalog,
          importCsv: canWriteCatalog,
        },
        ...(canWriteCatalog
          ? {
              formFields: ADMIN_CATALOG_FIELDS.hospitals,
              csvPlaceholder: ADMIN_CSV_PLACEHOLDERS.hospitals,
            }
          : {}),
      },
      {
        key: "doctors",
        label: "ডাক্তার",
        route: "/doctors",
        actions: {
          read: true,
          create: canWriteCatalog,
          update: canWriteCatalog,
          delete: canWriteCatalog,
          importCsv: canWriteCatalog,
        },
        ...(canWriteCatalog
          ? {
              formFields: ADMIN_CATALOG_FIELDS.doctors,
              csvPlaceholder: ADMIN_CSV_PLACEHOLDERS.doctors,
            }
          : {}),
      },
      {
        key: "medicines",
        label: "ওষুধ ও জেনেরিক আইটেম",
        route: "/medicines",
        actions: {
          read: true,
          create: canWriteCatalog,
          update: canWriteCatalog,
          delete: canWriteCatalog,
          importCsv: canWriteCatalog,
        },
        ...(canWriteCatalog
          ? {
              formFields: ADMIN_CATALOG_FIELDS.medicines,
              genericFormFields: ADMIN_CATALOG_FIELDS.genericItems,
              csvPlaceholder: ADMIN_CSV_PLACEHOLDERS.medicines,
              genericCsvPlaceholder: ADMIN_CSV_PLACEHOLDERS.genericItems,
            }
          : {}),
      },
      {
        key: "deliveryZones",
        label: "ডেলিভারি চার্জ",
        route: "/delivery-zones",
        actions: {
          read: true,
          create: canWriteCatalog,
          update: canWriteCatalog,
          delete: canWriteCatalog,
          importCsv: canWriteCatalog,
        },
        ...(canWriteCatalog
          ? {
              formFields: ADMIN_CATALOG_FIELDS.deliveryZones,
              csvPlaceholder: ADMIN_CSV_PLACEHOLDERS.deliveryZones,
            }
          : {}),
      }
    );
  }

  if (can("orders:read")) {
    sections.push({
      key: "orders",
      label: "অর্ডার",
      route: "/orders",
      actions: {
        read: true,
        markDelivered: canWriteOrders,
      },
    });
  }

  if (can("payments:read")) {
    sections.push({
      key: "payments",
      label: "পেমেন্ট",
      route: "/payments",
      actions: {
        read: true,
        viewReceipt: true,
      },
    });
  }

  return {
    role,
    roleLabel: ROLE_LABELS[role],
    permissions,
    defaultSection: sections[0]?.key ?? "dashboard",
    sections,
  };
}

export async function authenticateAdmin(
  email: string,
  password: string
): Promise<Pick<AdminCredentials, "email" | "role"> | undefined> {
  const accounts = configuredAdmins();
  const account = accounts.find(
    (candidate) => candidate.email.toLowerCase() === email.trim().toLowerCase()
  );
  const credentialToVerify = account ?? accounts[0];
  if (!credentialToVerify) return undefined;
  let valid: boolean;
  if (credentialToVerify.password !== undefined) {
    const supplied = Buffer.from(password);
    const expected = Buffer.from(credentialToVerify.password);
    valid =
      supplied.length === expected.length &&
      timingSafeEqual(supplied, expected);
  } else if (credentialToVerify.legacyCredential) {
    valid = await verifyAdminPassword(password);
  } else {
    valid = await verifyAdminPasswordHash(password, credentialToVerify.passwordHash!);
  }
  return account && valid
    ? { email: account.email, role: account.role }
    : undefined;
}
