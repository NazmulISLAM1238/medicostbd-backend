#!/usr/bin/env node
import { randomBytes, scryptSync } from "node:crypto";
import {
  chmodSync,
  readFileSync,
  rmSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";

const accounts = [
  { email: "owner@medicostbd.local", role: "owner" },
  { email: "catalog@medicostbd.local", role: "catalog_manager" },
  { email: "orders@medicostbd.local", role: "order_manager" },
  { email: "reports@medicostbd.local", role: "report_viewer" },
];

function readHidden(prompt) {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) {
    throw new Error("Run this command in an interactive terminal.");
  }

  process.stdout.write(prompt);
  process.stdin.setEncoding("utf8");
  process.stdin.setRawMode(true);
  process.stdin.resume();

  return new Promise((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      process.stdin.removeListener("data", onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    };
    const onData = (chunk) => {
      for (const key of chunk) {
        if (key === "\u0003") {
          cleanup();
          reject(new Error("Cancelled."));
          return;
        }
        if (key === "\r" || key === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (key === "\u007f" || key === "\b") {
          value = value.slice(0, -1);
        } else if (key >= " " && key !== "\u007f") {
          value += key;
        }
      }
    };
    process.stdin.on("data", onData);
  });
}

function makeHash(password) {
  const salt = randomBytes(16).toString("hex");
  const key = scryptSync(password, salt, 64, {
    N: 1 << 15,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return `${salt}:scrypt$${key.toString("hex")}`;
}

async function main() {
  const passwords = new Set();
  for (const account of accounts) {
    let password;
    do {
      password = await readHidden(
        `${account.role} password (12+ characters): `
      );
      if (
        password.length < 12 ||
        password.trim() !== password ||
        passwords.has(password)
      ) {
        process.stdout.write(
          "Use a unique password with 12+ characters and no surrounding spaces.\n"
        );
        password = "";
        continue;
      }
      const confirmation = await readHidden("Confirm password: ");
      if (password !== confirmation) {
        process.stdout.write("Passwords did not match. Try again.\n");
        password = "";
      }
    } while (!password);
    passwords.add(password);
    account.passwordHash = makeHash(password);
  }

  const envPath = fileURLToPath(new URL("../.env", import.meta.url));
  const current = readFileSync(envPath, "utf8");
  const lines = current.split(/\r?\n/).filter(
    (line) =>
      !/^\s*(ADMIN_USERS|ADMIN_EMAIL|ADMIN_PASSWORD_HASH|ADMIN_PASSWORD|ADMIN_CATALOG_EMAIL|ADMIN_CATALOG_PASSWORD|ADMIN_ORDERS_EMAIL|ADMIN_ORDERS_PASSWORD|ADMIN_REPORTS_EMAIL|ADMIN_REPORTS_PASSWORD)\s*=/.test(line)
  );
  lines.push(`ADMIN_USERS='${JSON.stringify(accounts)}'`);
  const tempPath = `${envPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempPath, lines.join("\n"), { flag: "wx", mode: 0o600 });
    renameSync(tempPath, envPath);
    chmodSync(envPath, 0o600);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw new Error("Could not securely update backend/.env.", { cause: error });
  }

  process.stdout.write(
    "Admin accounts saved to backend/.env:\n" +
      accounts.map(({ email, role }) => `- ${role}: ${email}`).join("\n") +
      "\nEach account has a unique scrypt password hash. Restart the backend to apply.\n"
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Admin setup failed.");
  process.exitCode = 1;
});
