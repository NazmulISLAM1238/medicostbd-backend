import mysql, { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { DB_CONFIG } from "./db-config.js";
import type {
  Appointment,
  Bundle,
  CostItem,
  DB,
  DeliveryZone,
  Doctor,
  Hospital,
  Medicine,
  Order,
  OrderDeliveryStatus,
  RxVerificationRecord,
  MedicalDocument,
  StoredUserRecord,
  Symptom,
} from "../types.js";

let pool: Pool | null = null;

export function isMySqlConfigured(): boolean {
  const cfg = DB_CONFIG.mysql;
  return Boolean(
    cfg.url ||
      (cfg.host &&
        cfg.user &&
        cfg.database &&
        (DB_CONFIG.driver === "mysql" ||
          DB_CONFIG.driver === "hybrid" ||
          cfg.password ||
          cfg.host !== ""))
  );
}

export async function connectMySql(seedCatalog: DB): Promise<Pool | null> {
  if (!isMySqlConfigured()) return null;

  const cfg = DB_CONFIG.mysql;
  try {
    pool = cfg.url
      ? mysql.createPool({
          uri: cfg.url,
          waitForConnections: true,
          connectionLimit: cfg.connectionLimit || 10,
          charset: "utf8mb4",
        })
      : mysql.createPool({
          host: cfg.host || "localhost",
          port: Number(cfg.port || 3306),
          user: cfg.user || "root",
          password: cfg.password || "",
          database: cfg.database || "medicostbd",
          waitForConnections: true,
          connectionLimit: cfg.connectionLimit || 10,
          charset: "utf8mb4",
        });

    await pool.query("SELECT 1");
    await initMySqlTables(pool);
    await seedMySqlCatalogIfEmpty(pool, seedCatalog);
    console.log("[MySQL] Connected successfully");
    return pool;
  } catch (err) {
    console.warn(
      "[MySQL] Connection failed:",
      err instanceof Error ? err.message : err
    );
    pool = null;
    return null;
  }
}

async function initMySqlTables(p: Pool): Promise<void> {
  await p.query(`
    CREATE TABLE IF NOT EXISTS hospitals (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      tier VARCHAR(16) NOT NULL,
      name VARCHAR(255) NOT NULL,
      dist VARCHAR(100) NOT NULL,
      type VARCHAR(120) NOT NULL,
      addr VARCHAR(300) NOT NULL,
      cabin INT NOT NULL DEFAULT 0,
      icu INT DEFAULT 0,
      nicu INT DEFAULT 0,
      ccu INT DEFAULT 0,
      ward INT DEFAULT 0,
      phone VARCHAR(60) NOT NULL,
      departments_json JSON NULL,
      services_json JSON NULL,
      location_json JSON NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  const [hospitalIdColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM hospitals LIKE 'id'"
  );
  if (!String(hospitalIdColumn[0]?.Extra ?? "").includes("auto_increment")) {
    await p.query(
      "ALTER TABLE hospitals MODIFY COLUMN id INT NOT NULL AUTO_INCREMENT"
    );
  }
  const [hospitalLocationColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM hospitals LIKE 'location_json'"
  );
  if (hospitalLocationColumn.length === 0) {
    await p.query("ALTER TABLE hospitals ADD COLUMN location_json JSON NULL");
  }

  await p.query(`
    CREATE TABLE IF NOT EXISTS doctors (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      hosp_id INT NOT NULL,
      name VARCHAR(200) NOT NULL,
      deg VARCHAR(255) NOT NULL,
      dept VARCHAR(100) NOT NULL,
      hosp VARCHAR(255) NOT NULL,
      dist VARCHAR(100) NOT NULL,
      visit_time VARCHAR(120) NOT NULL,
      fee INT NOT NULL DEFAULT 0,
      status VARCHAR(50) NOT NULL DEFAULT 'Active',
      bmdc_reg VARCHAR(50) NULL,
      serial_phones JSON NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  const [doctorIdColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM doctors LIKE 'id'"
  );
  if (!String(doctorIdColumn[0]?.Extra ?? "").includes("auto_increment")) {
    await p.query(
      "ALTER TABLE doctors MODIFY COLUMN id INT NOT NULL AUTO_INCREMENT"
    );
  }
  const [serialPhonesColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM doctors LIKE 'serial_phones'"
  );
  if (serialPhonesColumn.length === 0) {
    await p.query("ALTER TABLE doctors ADD COLUMN serial_phones JSON NULL");
  }

  await p.query(`
    CREATE TABLE IF NOT EXISTS medicines (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(200) NOT NULL,
      generic_name VARCHAR(200) NOT NULL,
      company VARCHAR(150) NOT NULL,
      category VARCHAR(120) NOT NULL,
      unit VARCHAR(120) NOT NULL,
      mrp DECIMAL(10, 2) NOT NULL,
      price DECIMAL(10, 2) NOT NULL,
      icon VARCHAR(60) NOT NULL DEFAULT 'Pill',
      rx TINYINT(1) NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  const [medicineIdColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM medicines LIKE 'id'"
  );
  if (!String(medicineIdColumn[0]?.Extra ?? "").includes("auto_increment")) {
    await p.query(
      "ALTER TABLE medicines MODIFY COLUMN id INT NOT NULL AUTO_INCREMENT"
    );
  }

  await p.query(`
    CREATE TABLE IF NOT EXISTS knowledge_base (
      symptom_key VARCHAR(60) PRIMARY KEY,
      symptom_text TEXT NOT NULL,
      condition_name VARCHAR(255) NOT NULL,
      advice TEXT NOT NULL,
      dept VARCHAR(150) NOT NULL,
      dept_key VARCHAR(80) NOT NULL,
      tests_json JSON NOT NULL,
      emergency_signs_json JSON NULL,
      costs_json JSON NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS cost_items (
      id INT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      cat VARCHAR(120) NOT NULL,
      gov INT NOT NULL DEFAULT 0,
      mid INT NOT NULL DEFAULT 0,
      prem INT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS delivery_zones (
      district VARCHAR(80) PRIMARY KEY,
      fee INT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      phone VARCHAR(20) NOT NULL UNIQUE,
      district VARCHAR(80) NOT NULL,
      photo LONGTEXT NULL,
      setup_done TINYINT(1) DEFAULT 0,
      info_json JSON NULL,
      salt VARCHAR(128) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      created_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      order_date VARCHAR(40) NOT NULL,
      customer_name VARCHAR(120) NOT NULL,
      phone VARCHAR(20) NOT NULL,
      address VARCHAR(300) NOT NULL,
      district VARCHAR(80) NOT NULL,
      items_json JSON NOT NULL,
      subtotal INT NOT NULL,
      delivery INT NOT NULL,
      total INT NOT NULL,
      payment VARCHAR(30) NOT NULL,
      payment_session_token VARCHAR(120) NULL,
      trx_id VARCHAR(64) NULL,
      sender_bank VARCHAR(120) NULL,
      rx_confirmed TINYINT(1) NOT NULL DEFAULT 0,
      status VARCHAR(30) NOT NULL DEFAULT 'unpaid',
      delivery_status VARCHAR(20) NOT NULL DEFAULT 'pending',
      paid_at VARCHAR(40) NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  const [deliveryStatusColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM orders LIKE 'delivery_status'"
  );
  if (deliveryStatusColumn.length === 0) {
    await p.query(
      "ALTER TABLE orders ADD COLUMN delivery_status VARCHAR(20) NOT NULL DEFAULT 'pending'"
    );
  }

  await p.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      doctor_id INT NOT NULL,
      doctor_name VARCHAR(200) NOT NULL,
      doctor_dept VARCHAR(100) NOT NULL,
      hospital_name VARCHAR(255) NOT NULL,
      district VARCHAR(80) NOT NULL,
      visit_time VARCHAR(120) NOT NULL,
      fee INT NOT NULL,
      patient_name VARCHAR(120) NOT NULL,
      patient_phone VARCHAR(20) NOT NULL,
      patient_age VARCHAR(20) NULL,
      symptoms_note VARCHAR(300) NULL,
      preferred_date VARCHAR(30) NOT NULL,
      serial_token VARCHAR(40) NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'requested',
      created_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS bundles (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      phone VARCHAR(20) NULL,
      name VARCHAR(120) NOT NULL,
      items_json JSON NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      last_ordered_at VARCHAR(40) NULL,
      reminder_day TINYINT UNSIGNED NULL,
      last_reminder_sent_for CHAR(7) NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  const [bundleReminderDayColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM bundles LIKE 'reminder_day'"
  );
  if (bundleReminderDayColumn.length === 0) {
    await p.query("ALTER TABLE bundles ADD COLUMN reminder_day TINYINT UNSIGNED NULL");
  }
  const [bundleReminderSentColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM bundles LIKE 'last_reminder_sent_for'"
  );
  if (bundleReminderSentColumn.length === 0) {
    await p.query("ALTER TABLE bundles ADD COLUMN last_reminder_sent_for CHAR(7) NULL");
  }
  const [bundlePhoneColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM bundles LIKE 'phone'"
  );
  if (bundlePhoneColumn.length === 0) {
    await p.query("ALTER TABLE bundles ADD COLUMN phone VARCHAR(20) NULL");
  }

  await p.query(`
    CREATE TABLE IF NOT EXISTS rx_verifications (
      verification_id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NULL,
      medicine_ids_json JSON NOT NULL,
      doctor_name VARCHAR(160) NOT NULL,
      bmdc_reg VARCHAR(40) NOT NULL,
      rx_date VARCHAR(30) NOT NULL,
      file_name VARCHAR(200) NOT NULL,
      file_mime VARCHAR(80) NOT NULL,
      file_size INT NOT NULL,
      verified_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  const [rxUserIdColumn] = await p.query<RowDataPacket[]>(
    "SHOW COLUMNS FROM rx_verifications LIKE 'user_id'"
  );
  if (rxUserIdColumn.length === 0) {
    await p.query("ALTER TABLE rx_verifications ADD COLUMN user_id VARCHAR(64) NULL");
  }

  await p.query(`
    CREATE TABLE IF NOT EXISTS documents (
      id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      kind VARCHAR(20) NOT NULL,
      title VARCHAR(200) NOT NULL,
      doc_date VARCHAR(30) NOT NULL,
      doctor VARCHAR(200) NULL,
      note VARCHAR(500) NULL,
      file_name VARCHAR(200) NOT NULL,
      mime VARCHAR(80) NOT NULL,
      size INT NOT NULL,
      data MEDIUMBLOB NOT NULL,
      created_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  const [documentsUserIndex] = await p.query<RowDataPacket[]>(
    "SHOW INDEX FROM documents WHERE Key_name = 'idx_documents_user'"
  );
  if (documentsUserIndex.length === 0) {
    await p.query("CREATE INDEX idx_documents_user ON documents (user_id)");
  }
}

function parseJsonColumn<T>(val: unknown, fallback: T): T {
  if (!val) return fallback;
  if (typeof val === "object") return val as T;
  if (typeof val === "string") {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function mapStoredUser(r: RowDataPacket): StoredUserRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    phone: String(r.phone),
    district: String(r.district),
    createdAt: String(r.created_at),
    info: parseJsonColumn(r.info_json, {}),
    photo: r.photo ? String(r.photo) : undefined,
    setupDone: Boolean(r.setup_done),
    salt: String(r.salt),
    hash: String(r.password_hash),
  };
}

async function seedMySqlCatalogIfEmpty(p: Pool, seed: DB): Promise<void> {
  const [hospRows] = await p.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS cnt FROM hospitals"
  );
  if (Number(hospRows[0]?.cnt ?? 0) === 0) {
    for (const h of seed.hospitals) {
      await p.query(
        `INSERT INTO hospitals
          (id, tier, name, dist, type, addr, cabin, icu, nicu, ccu, ward, phone, departments_json, services_json, location_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          h.id, h.tier, h.name, h.dist, h.type, h.addr, h.cabin,
          h.icu ?? 0, h.nicu ?? 0, h.ccu ?? 0, h.ward ?? 0, h.phone,
          JSON.stringify(h.departments ?? []),
          JSON.stringify(h.services ?? []),
          h.location ? JSON.stringify(h.location) : null,
        ]
      );
    }
  }

  const [docRows] = await p.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS cnt FROM doctors"
  );
  if (Number(docRows[0]?.cnt ?? 0) === 0) {
    for (const d of seed.doctors) {
      await p.query(
        `INSERT INTO doctors (id, hosp_id, name, deg, dept, hosp, dist, visit_time, fee, status, bmdc_reg, serial_phones)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [d.id, d.hospId, d.name, d.deg, d.dept, d.hosp, d.dist, d.time, d.fee, d.status, d.bmdcReg ?? null, JSON.stringify(d.serialPhones ?? [])]
      );
    }
  }

  const [medRows] = await p.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS cnt FROM medicines"
  );
  if (Number(medRows[0]?.cnt ?? 0) === 0) {
    for (const m of seed.medicines) {
      await p.query(
        `INSERT INTO medicines (id, name, generic_name, company, category, unit, mrp, price, icon, rx)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [m.id, m.name, m.generic, m.company, m.category, m.unit, m.mrp, m.price, m.icon, m.rx ? 1 : 0]
      );
    }
  }

  const [kbRows] = await p.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS cnt FROM knowledge_base"
  );
  if (Number(kbRows[0]?.cnt ?? 0) === 0) {
    for (const [k, s] of Object.entries(seed.knowledgeBase)) {
      await p.query(
        `INSERT INTO knowledge_base
          (symptom_key, symptom_text, condition_name, advice, dept, dept_key, tests_json, emergency_signs_json, costs_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [k, s.symptomText, s.condition, s.advice, s.dept, s.deptKey,
         JSON.stringify(s.tests), JSON.stringify(s.emergencySigns ?? []), JSON.stringify(s.costs)]
      );
    }
  }

  const [costRows] = await p.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS cnt FROM cost_items"
  );
  if (Number(costRows[0]?.cnt ?? 0) === 0) {
    for (const c of seed.costs) {
      await p.query(
        `INSERT INTO cost_items (id, name, cat, gov, mid, prem) VALUES (?, ?, ?, ?, ?, ?)`,
        [c.id, c.name, c.cat, c.gov, c.mid, c.prem]
      );
    }
  }

  const [zoneRows] = await p.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS cnt FROM delivery_zones"
  );
  if (Number(zoneRows[0]?.cnt ?? 0) === 0) {
    for (const zone of seed.deliveryZones ?? []) {
      if (!zone?.district) continue;
      await p.query(
        "INSERT INTO delivery_zones (district, fee) VALUES (?, ?)",
        [zone.district, Number(zone.fee) || 0]
      );
    }
  }
}

const DOCUMENT_METADATA_COLUMNS =
  "id, user_id, kind, title, doc_date, doctor, note, file_name, mime, size, created_at";

function mapDocumentMetadata(r: RowDataPacket): MedicalDocument {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    kind: r.kind === "prescription" ? "prescription" : "report",
    title: String(r.title),
    date: String(r.doc_date),
    doctor: r.doctor ? String(r.doctor) : undefined,
    note: r.note ? String(r.note) : undefined,
    fileName: String(r.file_name),
    mime: String(r.mime),
    size: Number(r.size),
    createdAt: String(r.created_at),
  };
}

export const mysqlRepo = {
  isConnected(): boolean {
    return pool !== null;
  },

  async getHospitals(): Promise<Hospital[]> {
    if (!pool) return [];
    const [rows] = await pool.query<RowDataPacket[]>("SELECT * FROM hospitals ORDER BY id ASC");
    return rows.map((r) => ({
      id: Number(r.id), tier: r.tier, name: String(r.name), dist: String(r.dist),
      type: String(r.type), addr: String(r.addr), cabin: Number(r.cabin),
      icu: Number(r.icu || 0), nicu: Number(r.nicu || 0), ccu: Number(r.ccu || 0),
      ward: Number(r.ward || 0), phone: String(r.phone),
      departments: parseJsonColumn(r.departments_json, []),
      services: parseJsonColumn(r.services_json, []),
      location: parseJsonColumn(r.location_json, undefined),
    }));
  },

  async createHospital(hospital: Omit<Hospital, "id">): Promise<Hospital> {
    if (!pool) throw new Error("MySQL is not connected.");
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO hospitals
        (tier, name, dist, type, addr, cabin, icu, nicu, ccu, ward, phone, departments_json, services_json, location_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        hospital.tier,
        hospital.name,
        hospital.dist,
        hospital.type,
        hospital.addr,
        hospital.cabin,
        hospital.icu ?? 0,
        hospital.nicu ?? 0,
        hospital.ccu ?? 0,
        hospital.ward ?? 0,
        hospital.phone,
        JSON.stringify(hospital.departments ?? []),
        JSON.stringify(hospital.services ?? []),
        hospital.location ? JSON.stringify(hospital.location) : null,
      ]
    );
    return { ...hospital, id: result.insertId };
  },

  async upsertHospital(h: Hospital): Promise<Hospital> {
    if (!pool) return h;
    await pool.query(
      `INSERT INTO hospitals (id, tier, name, dist, type, addr, cabin, icu, nicu, ccu, ward, phone, departments_json, services_json, location_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE tier=VALUES(tier), name=VALUES(name), dist=VALUES(dist),
         type=VALUES(type), addr=VALUES(addr), cabin=VALUES(cabin), icu=VALUES(icu),
         nicu=VALUES(nicu), ccu=VALUES(ccu), ward=VALUES(ward), phone=VALUES(phone),
         departments_json=VALUES(departments_json), services_json=VALUES(services_json),
         location_json=VALUES(location_json)`,
      [h.id, h.tier, h.name, h.dist, h.type, h.addr, h.cabin,
       h.icu ?? 0, h.nicu ?? 0, h.ccu ?? 0, h.ward ?? 0, h.phone,
       JSON.stringify(h.departments ?? []), JSON.stringify(h.services ?? []),
       h.location ? JSON.stringify(h.location) : null]
    );
    return h;
  },

  async getDoctors(): Promise<Doctor[]> {
    if (!pool) return [];
    const [rows] = await pool.query<RowDataPacket[]>("SELECT * FROM doctors ORDER BY id ASC");
    return rows.map((r) => ({
      id: Number(r.id), hospId: Number(r.hosp_id), name: String(r.name),
      deg: String(r.deg), dept: String(r.dept), hosp: String(r.hosp),
      dist: String(r.dist), time: String(r.visit_time), fee: Number(r.fee),
      status: String(r.status), bmdcReg: r.bmdc_reg ? String(r.bmdc_reg) : undefined,
      serialPhones: parseJsonColumn(r.serial_phones, []),
    }));
  },

  async createDoctor(doctor: Omit<Doctor, "id">): Promise<Doctor> {
    if (!pool) throw new Error("MySQL is not connected.");
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO doctors
        (hosp_id, name, deg, dept, hosp, dist, visit_time, fee, status, bmdc_reg, serial_phones)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        doctor.hospId,
        doctor.name,
        doctor.deg,
        doctor.dept,
        doctor.hosp,
        doctor.dist,
        doctor.time,
        doctor.fee,
        doctor.status,
        doctor.bmdcReg ?? null,
        JSON.stringify(doctor.serialPhones ?? []),
      ]
    );
    return { ...doctor, id: result.insertId };
  },

  async upsertDoctor(d: Doctor): Promise<Doctor> {
    if (!pool) return d;
    await pool.query(
      `INSERT INTO doctors (id, hosp_id, name, deg, dept, hosp, dist, visit_time, fee, status, bmdc_reg, serial_phones)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE hosp_id=VALUES(hosp_id), name=VALUES(name), deg=VALUES(deg),
         dept=VALUES(dept), hosp=VALUES(hosp), dist=VALUES(dist), visit_time=VALUES(visit_time),
         fee=VALUES(fee), status=VALUES(status), bmdc_reg=VALUES(bmdc_reg),
         serial_phones=COALESCE(VALUES(serial_phones), serial_phones)`,
      [d.id, d.hospId, d.name, d.deg, d.dept, d.hosp, d.dist, d.time, d.fee, d.status, d.bmdcReg ?? null, d.serialPhones === undefined ? null : JSON.stringify(d.serialPhones)]
    );
    return d;
  },

  async getMedicines(): Promise<Medicine[]> {
    if (!pool) return [];
    const [rows] = await pool.query<RowDataPacket[]>("SELECT * FROM medicines ORDER BY id ASC");
    return rows.map((r) => ({
      id: Number(r.id), name: String(r.name), generic: String(r.generic_name),
      company: String(r.company), category: String(r.category), unit: String(r.unit),
      mrp: Number(r.mrp), price: Number(r.price), icon: String(r.icon), rx: Boolean(r.rx),
    }));
  },

  async createMedicine(medicine: Omit<Medicine, "id">): Promise<Medicine> {
    if (!pool) throw new Error("MySQL is not connected.");
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO medicines
        (name, generic_name, company, category, unit, mrp, price, icon, rx)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        medicine.name,
        medicine.generic,
        medicine.company,
        medicine.category,
        medicine.unit,
        medicine.mrp,
        medicine.price,
        medicine.icon,
        medicine.rx ? 1 : 0,
      ]
    );
    return { ...medicine, id: result.insertId };
  },

  async upsertMedicine(m: Medicine): Promise<Medicine> {
    if (!pool) return m;
    await pool.query(
      `INSERT INTO medicines (id, name, generic_name, company, category, unit, mrp, price, icon, rx)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), generic_name=VALUES(generic_name),
         company=VALUES(company), category=VALUES(category), unit=VALUES(unit),
         mrp=VALUES(mrp), price=VALUES(price), icon=VALUES(icon), rx=VALUES(rx)`,
      [m.id, m.name, m.generic, m.company, m.category, m.unit, m.mrp, m.price, m.icon, m.rx ? 1 : 0]
    );
    return m;
  },

  async getKnowledgeBase(): Promise<Record<string, Symptom>> {
    if (!pool) return {};
    const [rows] = await pool.query<RowDataPacket[]>("SELECT * FROM knowledge_base");
    const out: Record<string, Symptom> = {};
    for (const r of rows) {
      out[String(r.symptom_key)] = {
        symptomText: String(r.symptom_text), condition: String(r.condition_name),
        advice: String(r.advice), dept: String(r.dept), deptKey: String(r.dept_key),
        tests: parseJsonColumn(r.tests_json, []),
        emergencySigns: parseJsonColumn(r.emergency_signs_json, []),
        costs: parseJsonColumn(r.costs_json, {
          gov: { total: "", doc: "", test: "" },
          mid: { total: "", doc: "", test: "" },
          prem: { total: "", doc: "", test: "" },
        }),
      };
    }
    return out;
  },

  async getCosts(): Promise<CostItem[]> {
    if (!pool) return [];
    const [rows] = await pool.query<RowDataPacket[]>("SELECT * FROM cost_items ORDER BY id ASC");
    return rows.map((r) => ({
      id: Number(r.id), name: String(r.name), cat: String(r.cat),
      gov: Number(r.gov), mid: Number(r.mid), prem: Number(r.prem),
    }));
  },

  async getOrders(userId?: string): Promise<Order[]> {
    if (!pool) return [];
    const [rows] = userId
      ? await pool.query<RowDataPacket[]>("SELECT * FROM orders WHERE user_id = ? ORDER BY order_date DESC", [userId])
      : await pool.query<RowDataPacket[]>("SELECT * FROM orders ORDER BY order_date DESC");
    return rows.map((r) => ({
      id: String(r.id), userId: String(r.user_id), date: String(r.order_date),
      name: String(r.customer_name), phone: String(r.phone), address: String(r.address),
      district: String(r.district), items: parseJsonColumn(r.items_json, []),
      subtotal: Number(r.subtotal), delivery: Number(r.delivery), total: Number(r.total),
      payment: r.payment as Order["payment"],
      paymentSessionToken: r.payment_session_token ? String(r.payment_session_token) : undefined,
      trxId: r.trx_id ? String(r.trx_id) : undefined,
      senderBank: r.sender_bank ? String(r.sender_bank) : undefined,
      rxConfirmed: Boolean(r.rx_confirmed), status: r.status as Order["status"],
      deliveryStatus: r.delivery_status === "complete" ? "complete" : "pending",
      paidAt: r.paid_at ? String(r.paid_at) : undefined,
    }));
  },

  async getOrderById(id: string): Promise<Order | undefined> {
    if (!pool) return undefined;
    const [rows] = await pool.query<RowDataPacket[]>("SELECT * FROM orders WHERE id = ? LIMIT 1", [id]);
    const r = rows[0];
    if (!r) return undefined;
    return {
      id: String(r.id), userId: String(r.user_id), date: String(r.order_date),
      name: String(r.customer_name), phone: String(r.phone), address: String(r.address),
      district: String(r.district), items: parseJsonColumn(r.items_json, []),
      subtotal: Number(r.subtotal), delivery: Number(r.delivery), total: Number(r.total),
      payment: r.payment as Order["payment"],
      paymentSessionToken: r.payment_session_token ? String(r.payment_session_token) : undefined,
      trxId: r.trx_id ? String(r.trx_id) : undefined,
      senderBank: r.sender_bank ? String(r.sender_bank) : undefined,
      rxConfirmed: Boolean(r.rx_confirmed), status: r.status as Order["status"],
      deliveryStatus: r.delivery_status === "complete" ? "complete" : "pending",
      paidAt: r.paid_at ? String(r.paid_at) : undefined,
    };
  },

  async setOrderDeliveryStatus(id: string, status: OrderDeliveryStatus): Promise<boolean> {
    if (!pool) return false;
    const [result] = await pool.query<ResultSetHeader>(
      "UPDATE orders SET delivery_status = ? WHERE id = ?",
      [status, id]
    );
    if (result.affectedRows > 0) return true;
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT id FROM orders WHERE id = ? LIMIT 1",
      [id]
    );
    return rows.length > 0;
  },

  async upsertOrder(o: Order): Promise<Order> {
    if (!pool) return o;
    await pool.query(
      `INSERT INTO orders (id, user_id, order_date, customer_name, phone, address, district,
        items_json, subtotal, delivery, total, payment, payment_session_token, trx_id,
        sender_bank, rx_confirmed, status, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status=VALUES(status), paid_at=VALUES(paid_at),
         payment_session_token=VALUES(payment_session_token), trx_id=VALUES(trx_id),
         sender_bank=VALUES(sender_bank), payment=VALUES(payment)`,
      [o.id, o.userId, o.date, o.name, o.phone, o.address, o.district,
       JSON.stringify(o.items), o.subtotal, o.delivery, o.total, o.payment,
       o.paymentSessionToken ?? null, o.trxId ?? null, o.senderBank ?? null,
       o.rxConfirmed ? 1 : 0, o.status, o.paidAt ?? null]
    );
    return o;
  },

  async getAppointments(userId?: string): Promise<Appointment[]> {
    if (!pool) return [];
    const [rows] = userId
      ? await pool.query<RowDataPacket[]>("SELECT * FROM appointments WHERE user_id = ? ORDER BY created_at DESC", [userId])
      : await pool.query<RowDataPacket[]>("SELECT * FROM appointments ORDER BY created_at DESC");
    return rows.map((r) => ({
      id: String(r.id), userId: String(r.user_id), doctorId: Number(r.doctor_id),
      doctorName: String(r.doctor_name), doctorDept: String(r.doctor_dept),
      hospitalName: String(r.hospital_name), district: String(r.district),
      visitTime: String(r.visit_time), fee: Number(r.fee),
      patientName: String(r.patient_name), patientPhone: String(r.patient_phone),
      patientAge: r.patient_age ? String(r.patient_age) : undefined,
      symptomsNote: r.symptoms_note ? String(r.symptoms_note) : undefined,
      preferredDate: String(r.preferred_date), serialToken: String(r.serial_token),
      status: r.status as Appointment["status"], createdAt: String(r.created_at),
    }));
  },

  async upsertAppointment(a: Appointment): Promise<Appointment> {
    if (!pool) return a;
    await pool.query(
      `INSERT INTO appointments (id, user_id, doctor_id, doctor_name, doctor_dept, hospital_name,
        district, visit_time, fee, patient_name, patient_phone, patient_age, symptoms_note,
        preferred_date, serial_token, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status=VALUES(status)`,
      [a.id, a.userId, a.doctorId, a.doctorName, a.doctorDept, a.hospitalName,
       a.district, a.visitTime, a.fee, a.patientName, a.patientPhone,
       a.patientAge ?? null, a.symptomsNote ?? null, a.preferredDate,
       a.serialToken, a.status, a.createdAt]
    );
    return a;
  },

  async getBundles(userId?: string): Promise<Bundle[]> {
    if (!pool) return [];
    const [rows] = userId
      ? await pool.query<RowDataPacket[]>("SELECT * FROM bundles WHERE user_id = ? ORDER BY created_at DESC", [userId])
      : await pool.query<RowDataPacket[]>("SELECT * FROM bundles ORDER BY created_at DESC");
    return rows.map((r) => ({
      id: String(r.id), userId: String(r.user_id),
      phone: r.phone ? String(r.phone) : undefined, name: String(r.name),
      items: parseJsonColumn(r.items_json, []), createdAt: String(r.created_at),
      lastOrderedAt: r.last_ordered_at ? String(r.last_ordered_at) : undefined,
      reminderDay: r.reminder_day == null ? undefined : Number(r.reminder_day),
      lastReminderSentFor: r.last_reminder_sent_for
        ? String(r.last_reminder_sent_for)
        : undefined,
    }));
  },

  async upsertBundle(b: Bundle): Promise<Bundle> {
    if (!pool) return b;
    await pool.query(
      `INSERT INTO bundles (id, user_id, phone, name, items_json, created_at, last_ordered_at,
        reminder_day, last_reminder_sent_for)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE phone=VALUES(phone), name=VALUES(name), items_json=VALUES(items_json),
         last_ordered_at=VALUES(last_ordered_at), reminder_day=VALUES(reminder_day),
         last_reminder_sent_for=VALUES(last_reminder_sent_for)`,
      [
        b.id, b.userId, b.phone ?? null, b.name, JSON.stringify(b.items), b.createdAt,
        b.lastOrderedAt ?? null, b.reminderDay ?? null,
        b.lastReminderSentFor ?? null,
      ]
    );
    return b;
  },

  async deleteBundle(id: string): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM bundles WHERE id = ?", [id]);
  },

  async getRxVerifications(userId?: string): Promise<RxVerificationRecord[]> {
    if (!pool) return [];
    const [rows] = userId
      ? await pool.query<RowDataPacket[]>(
          "SELECT * FROM rx_verifications WHERE user_id = ? ORDER BY verified_at DESC",
          [userId]
        )
      : await pool.query<RowDataPacket[]>("SELECT * FROM rx_verifications ORDER BY verified_at DESC");
    return rows.map((r) => ({
      userId: r.user_id ? String(r.user_id) : undefined,
      verificationId: String(r.verification_id), medicineIds: parseJsonColumn(r.medicine_ids_json, []),
      doctorName: String(r.doctor_name), bmdcReg: String(r.bmdc_reg),
      rxDate: String(r.rx_date), fileName: String(r.file_name),
      fileMime: String(r.file_mime), fileSize: Number(r.file_size),
      verifiedAt: String(r.verified_at),
    }));
  },

  async getUserByPhone(phone: string): Promise<StoredUserRecord | undefined> {
    if (!pool) return undefined;
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM users WHERE phone = ? LIMIT 1",
      [phone]
    );
    return rows[0] ? mapStoredUser(rows[0]) : undefined;
  },

  async getUserById(id: string): Promise<StoredUserRecord | undefined> {
    if (!pool) return undefined;
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM users WHERE id = ? LIMIT 1",
      [id]
    );
    return rows[0] ? mapStoredUser(rows[0]) : undefined;
  },

  async upsertUser(u: StoredUserRecord): Promise<StoredUserRecord> {
    if (!pool) return u;
    await pool.query(
      `INSERT INTO users (id, name, phone, district, photo, setup_done, info_json, salt, password_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name=VALUES(name), phone=VALUES(phone), district=VALUES(district),
         photo=VALUES(photo), setup_done=VALUES(setup_done), info_json=VALUES(info_json),
         salt=VALUES(salt), password_hash=VALUES(password_hash)`,
      [u.id, u.name, u.phone, u.district, u.photo ?? null,
       u.setupDone ? 1 : 0, JSON.stringify(u.info), u.salt, u.hash, u.createdAt]
    );
    return u;
  },

  async deleteUser(id: string): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM users WHERE id = ?", [id]);
  },
  async deleteOrdersForUser(userId: string): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM orders WHERE user_id = ?", [userId]);
  },
  async deleteAppointmentsForUser(userId: string): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM appointments WHERE user_id = ?", [userId]);
  },
  async deleteBundlesForUser(userId: string): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM bundles WHERE user_id = ?", [userId]);
  },
  async deleteRxVerificationsForUser(userId: string): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM rx_verifications WHERE user_id = ?", [userId]);
  },

  // ── Medical vault documents ───────────────────────────────────────────
  async listDocuments(userId: string): Promise<MedicalDocument[]> {
    if (!pool) return [];
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${DOCUMENT_METADATA_COLUMNS} FROM documents WHERE user_id = ? ORDER BY created_at DESC`,
      [userId]
    );
    return rows.map(mapDocumentMetadata);
  },
  async getDocumentFile(
    userId: string,
    id: string
  ): Promise<(MedicalDocument & { data: Buffer }) | undefined> {
    if (!pool) return undefined;
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT * FROM documents WHERE id = ? AND user_id = ? LIMIT 1",
      [id, userId]
    );
    if (rows.length === 0) return undefined;
    const row = rows[0];
    return {
      ...mapDocumentMetadata(row),
      data: Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data),
    };
  },
  async addDocument(
    doc: MedicalDocument,
    data: Buffer
  ): Promise<MedicalDocument> {
    if (!pool) return doc;
    await pool.query(
      `INSERT INTO documents (id, user_id, kind, title, doc_date, doctor, note,
        file_name, mime, size, data, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        doc.id, doc.userId, doc.kind, doc.title, doc.date,
        doc.doctor ?? null, doc.note ?? null, doc.fileName, doc.mime,
        doc.size, data, doc.createdAt,
      ]
    );
    return doc;
  },
  async deleteDocument(userId: string, id: string): Promise<boolean> {
    if (!pool) return false;
    const [result] = await pool.query<ResultSetHeader>(
      "DELETE FROM documents WHERE id = ? AND user_id = ?",
      [id, userId]
    );
    return result.affectedRows > 0;
  },
  async deleteDocumentsForUser(userId: string): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM documents WHERE user_id = ?", [userId]);
  },

  // ── Admin delete methods ───────────────────────────────────────────────
  async deleteHospital(id: number): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM hospitals WHERE id = ?", [id]);
  },
  async deleteDoctor(id: number): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM doctors WHERE id = ?", [id]);
  },
  async getDeliveryZones(): Promise<DeliveryZone[]> {
    if (!pool) return [];
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT district, fee FROM delivery_zones ORDER BY district ASC"
    );
    return rows.map((r) => ({ district: String(r.district), fee: Number(r.fee) }));
  },

  async upsertDeliveryZone(zone: DeliveryZone): Promise<DeliveryZone> {
    if (!pool) return zone;
    await pool.query(
      `INSERT INTO delivery_zones (district, fee) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE fee = VALUES(fee)`,
      [zone.district, zone.fee]
    );
    return zone;
  },

  async deleteDeliveryZone(district: string): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM delivery_zones WHERE district = ?", [district]);
  },

  async deleteMedicine(id: number): Promise<void> {
    if (!pool) return;
    await pool.query("DELETE FROM medicines WHERE id = ?", [id]);
  },
};
