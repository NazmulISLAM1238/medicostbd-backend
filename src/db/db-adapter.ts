import fs from "node:fs";
import path from "node:path";
import { seedData, buildSeededHospitals } from "../data/seed.js";
import { connectMySql, mysqlRepo } from "./mysql.js";
import { connectMongo, mongoRepo } from "./mongodb.js";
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

// ── Persistent JSON File Store (Fallback) ─────────────────────────────────

interface PersistentStoreState {
  hospitals: Hospital[];
  doctors: Doctor[];
  medicines: Medicine[];
  knowledgeBase: Record<string, Symptom>;
  costs: CostItem[];
  deliveryZones: DeliveryZone[];
  users: StoredUserRecord[];
  orders: Order[];
  appointments: Appointment[];
  bundles: Bundle[];
  rxVerifications: RxVerificationRecord[];
}

const DATA_DIR = path.resolve(process.cwd(), ".data");
const DATA_FILE = path.join(DATA_DIR, "medicost-db.json");
const LEGACY_MEDICAL_DEVICE_CATEGORY = "মেডিকেল ডিভাইস";
const GENERIC_MEDICAL_ITEM_CATEGORY = "মেডিক্যাল জেনেরিক আইটেম";

function createInitialSeedCatalog(): DB {
  return {
    hospitals: buildSeededHospitals(),
    doctors: seedData.doctors,
    medicines: seedData.medicines,
    knowledgeBase: seedData.knowledgeBase,
    costs: seedData.costs,
    deliveryZones: seedData.deliveryZones,
  };
}

function loadLocalStore(): PersistentStoreState {
  const seed = createInitialSeedCatalog();
  if (process.env.NODE_ENV === "production") {
    return {
      ...seed,
      users: [],
      orders: [],
      appointments: [],
      bundles: [],
      rxVerifications: [],
    };
  }
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(
        fs.readFileSync(DATA_FILE, "utf-8")
      ) as Partial<PersistentStoreState>;
      return {
        hospitals: raw.hospitals ?? seed.hospitals,
        doctors: raw.doctors ?? seed.doctors,
        medicines: raw.medicines ?? seed.medicines,
        knowledgeBase:
          raw.knowledgeBase && Object.keys(raw.knowledgeBase).length > 0
            ? raw.knowledgeBase : seed.knowledgeBase,
        costs: raw.costs && raw.costs.length > 0 ? raw.costs : seed.costs,
        deliveryZones:
          raw.deliveryZones && raw.deliveryZones.length > 0
            ? raw.deliveryZones
            : seed.deliveryZones,
        users: raw.users ?? [],
        orders: raw.orders ?? [],
        appointments: raw.appointments ?? [],
        bundles: raw.bundles ?? [],
        rxVerifications: raw.rxVerifications ?? [],
      };
    }
  } catch {
    // Fallback to fresh seed if JSON is corrupt
  }

  return {
    ...seed,
    users: [],
    orders: [],
    appointments: [],
    bundles: [],
    rxVerifications: [],
  };
}

let localState: PersistentStoreState = loadLocalStore();

// ── Persistent Local Documents Store (development fallback) ───────────────
// Kept in a separate file so medical-file payloads don't bloat the catalog JSON.

const DOCUMENTS_FILE = path.join(DATA_DIR, "medicost-documents.json");

interface LocalDocumentRecord extends MedicalDocument {
  dataBase64: string;
}

function loadLocalDocuments(): LocalDocumentRecord[] {
  if (process.env.NODE_ENV === "production") return [];
  try {
    if (fs.existsSync(DOCUMENTS_FILE)) {
      const raw = JSON.parse(
        fs.readFileSync(DOCUMENTS_FILE, "utf-8")
      ) as LocalDocumentRecord[];
      if (Array.isArray(raw)) return raw;
    }
  } catch {
    // Corrupt file → start with an empty store
  }
  return [];
}

let localDocuments: LocalDocumentRecord[] = loadLocalDocuments();

function saveLocalDocuments(): void {
  if (process.env.NODE_ENV === "production") return;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DOCUMENTS_FILE, JSON.stringify(localDocuments), "utf-8");
}

function toDocumentMetadata(record: LocalDocumentRecord): MedicalDocument {
  const { dataBase64: _dataBase64, ...doc } = record;
  return doc;
}

function saveLocalStore(): void {
  if (process.env.NODE_ENV === "production") return;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DATA_FILE, JSON.stringify(localState, null, 2), "utf-8");
}

// ── Initialize Databases ──────────────────────────────────────────────────

export async function initializeDatabases(): Promise<{
  mysqlConnected: boolean;
  mongoConnected: boolean;
  activeDriver: string;
}> {
  const seed = createInitialSeedCatalog();
  const driverPref = (DB_CONFIG.driver || "auto").toLowerCase();

  let mysqlPool = null;
  let mongoOk = false;

  if (driverPref === "mysql" || driverPref === "hybrid" || driverPref === "auto") {
    mysqlPool = await connectMySql(seed);
  }
  if (driverPref === "mongodb" || driverPref === "hybrid" || driverPref === "auto") {
    mongoOk = await connectMongo(seed);
  }

  if (process.env.NODE_ENV === "production") {
    const invalidConfiguration =
      driverPref === "mysql"
        ? !mysqlPool
        : driverPref === "mongodb"
          ? !mongoOk
          : driverPref === "hybrid"
            ? !mysqlPool || !mongoOk
            : driverPref === "auto"
              ? !mysqlPool && !mongoOk
              : true;
    if (invalidConfiguration) {
      throw new Error(
        `Production database configuration "${driverPref}" is unavailable; refusing to use the local JSON store.`
      );
    }
  }

  const activeDriver =
    mysqlPool && mongoOk
      ? "hybrid (MySQL + MongoDB)"
      : mysqlPool
        ? "mysql"
        : mongoOk
          ? "mongodb"
          : "persistent-file-db (MySQL/MongoDB ready via .env)";

  return {
    mysqlConnected: Boolean(mysqlPool),
    mongoConnected: mongoOk,
    activeDriver,
  };
}

// ── Unified Database Adapter ──────────────────────────────────────────────

export const dbAdapter = {
  getStatus() {
    return {
      mysqlConnected: mysqlRepo.isConnected(),
      mongoConnected: mongoRepo.isConnected(),
      driver:
        mysqlRepo.isConnected() && mongoRepo.isConnected()
          ? "hybrid"
          : mysqlRepo.isConnected()
            ? "mysql"
            : mongoRepo.isConnected()
              ? "mongodb"
              : "persistent-json",
    };
  },

  async getFullCatalog(): Promise<DB> {
    const [hospitals, doctors, medicines, knowledgeBase, costs, deliveryZones] =
      await Promise.all([
        this.getHospitals(),
        this.getDoctors(),
        this.getMedicines(),
        this.getKnowledgeBase(),
        this.getCosts(),
        this.getDeliveryZones(),
      ]);
    return { hospitals, doctors, medicines, knowledgeBase, costs, deliveryZones };
  },

  // ── Hospitals ─────────────────────────────────────────────────────────

  async getHospitals(): Promise<Hospital[]> {
    if (mongoRepo.isConnected()) return mongoRepo.getHospitals();
    if (mysqlRepo.isConnected()) return mysqlRepo.getHospitals();
    return localState.hospitals;
  },

  async createHospital(hospital: Omit<Hospital, "id">): Promise<Hospital> {
    let created: Hospital;
    if (mysqlRepo.isConnected()) {
      created = await mysqlRepo.createHospital(hospital);
      if (mongoRepo.isConnected()) await mongoRepo.upsertHospital(created);
    } else if (mongoRepo.isConnected()) {
      created = await mongoRepo.createHospital(hospital);
    } else {
      const id =
        localState.hospitals.reduce((highest, current) => Math.max(highest, current.id), 0) +
        1;
      created = { ...hospital, id };
    }

    localState.hospitals = [...localState.hospitals, created];
    saveLocalStore();
    return created;
  },

  async upsertHospital(h: Hospital): Promise<Hospital> {
    if (mongoRepo.isConnected()) await mongoRepo.upsertHospital(h);
    if (mysqlRepo.isConnected()) await mysqlRepo.upsertHospital(h);

    const exists = localState.hospitals.some((x) => x.id === h.id);
    localState.hospitals = exists
      ? localState.hospitals.map((x) => (x.id === h.id ? { ...x, ...h } : x))
      : [...localState.hospitals, h];
    saveLocalStore();
    return h;
  },

  async deleteHospital(id: string | number): Promise<void> {
    const numId = Number(id);
    if (mongoRepo.isConnected()) await mongoRepo.deleteHospital(numId);
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteHospital(numId);
    localState.hospitals = localState.hospitals.filter((x) => x.id !== numId);
    saveLocalStore();
  },

  // ── Doctors ───────────────────────────────────────────────────────────

  async getDoctors(): Promise<Doctor[]> {
    if (mongoRepo.isConnected()) return mongoRepo.getDoctors();
    if (mysqlRepo.isConnected()) return mysqlRepo.getDoctors();
    return localState.doctors;
  },

  async createDoctor(doctor: Omit<Doctor, "id">): Promise<Doctor> {
    let created: Doctor;
    if (mysqlRepo.isConnected()) {
      created = await mysqlRepo.createDoctor(doctor);
      if (mongoRepo.isConnected()) await mongoRepo.upsertDoctor(created);
    } else if (mongoRepo.isConnected()) {
      created = await mongoRepo.createDoctor(doctor);
    } else {
      const id =
        localState.doctors.reduce((highest, current) => Math.max(highest, current.id), 0) +
        1;
      created = { ...doctor, id };
    }

    localState.doctors = [...localState.doctors, created];
    saveLocalStore();
    return created;
  },

  async upsertDoctor(d: Doctor): Promise<Doctor> {
    if (mongoRepo.isConnected()) await mongoRepo.upsertDoctor(d);
    if (mysqlRepo.isConnected()) await mysqlRepo.upsertDoctor(d);

    const exists = localState.doctors.some((x) => x.id === d.id);
    localState.doctors = exists
      ? localState.doctors.map((x) => (x.id === d.id ? { ...x, ...d } : x))
      : [...localState.doctors, d];
    saveLocalStore();
    return d;
  },

  async deleteDoctor(id: string | number): Promise<void> {
    const numId = Number(id);
    if (mongoRepo.isConnected()) await mongoRepo.deleteDoctor(numId);
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteDoctor(numId);
    localState.doctors = localState.doctors.filter((x) => x.id !== numId);
    saveLocalStore();
  },

  // ── Medicines ─────────────────────────────────────────────────────────

  async getMedicines(): Promise<Medicine[]> {
    const medicines = mongoRepo.isConnected()
      ? await mongoRepo.getMedicines()
      : mysqlRepo.isConnected()
        ? await mysqlRepo.getMedicines()
        : localState.medicines;
    return medicines.map((medicine) => ({
      ...medicine,
      category:
        medicine.category === LEGACY_MEDICAL_DEVICE_CATEGORY
          ? GENERIC_MEDICAL_ITEM_CATEGORY
          : medicine.category,
      rx: false,
    }));
  },

  async createMedicine(medicine: Omit<Medicine, "id">): Promise<Medicine> {
    const medicineWithoutRx = { ...medicine, rx: false };
    let created: Medicine;
    if (mysqlRepo.isConnected()) {
      created = await mysqlRepo.createMedicine(medicineWithoutRx);
      if (mongoRepo.isConnected()) await mongoRepo.upsertMedicine(created);
    } else if (mongoRepo.isConnected()) {
      created = await mongoRepo.createMedicine(medicineWithoutRx);
    } else {
      const id =
        localState.medicines.reduce((highest, current) => Math.max(highest, current.id), 0) +
        1;
      created = { ...medicineWithoutRx, id };
    }

    localState.medicines = [...localState.medicines, created];
    saveLocalStore();
    return created;
  },

  async upsertMedicine(m: Medicine): Promise<Medicine> {
    const medicineWithoutRx = { ...m, rx: false };
    if (mongoRepo.isConnected()) await mongoRepo.upsertMedicine(medicineWithoutRx);
    if (mysqlRepo.isConnected()) await mysqlRepo.upsertMedicine(medicineWithoutRx);

    const exists = localState.medicines.some(
      (x) => x.id === medicineWithoutRx.id
    );
    localState.medicines = exists
      ? localState.medicines.map((x) =>
          x.id === medicineWithoutRx.id ? { ...x, ...medicineWithoutRx } : x
        )
      : [...localState.medicines, medicineWithoutRx];
    saveLocalStore();
    return medicineWithoutRx;
  },

  async deleteMedicine(id: string | number): Promise<void> {
    const numId = Number(id);
    if (mongoRepo.isConnected()) await mongoRepo.deleteMedicine(numId);
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteMedicine(numId);
    localState.medicines = localState.medicines.filter((x) => x.id !== numId);
    saveLocalStore();
  },

  // ── Knowledge Base & Costs ────────────────────────────────────────────

  async getKnowledgeBase(): Promise<Record<string, Symptom>> {
    if (mongoRepo.isConnected()) return mongoRepo.getKnowledgeBase();
    if (mysqlRepo.isConnected()) return mysqlRepo.getKnowledgeBase();
    return localState.knowledgeBase;
  },

  async getCosts(): Promise<CostItem[]> {
    if (mongoRepo.isConnected()) return mongoRepo.getCosts();
    if (mysqlRepo.isConnected()) return mysqlRepo.getCosts();
    return localState.costs;
  },

  // ── Delivery Zones ────────────────────────────────────────────────────

  async getDeliveryZones(): Promise<DeliveryZone[]> {
    if (mongoRepo.isConnected()) return mongoRepo.getDeliveryZones();
    if (mysqlRepo.isConnected()) return mysqlRepo.getDeliveryZones();
    return [...localState.deliveryZones].sort((a, b) => a.district.localeCompare(b.district));
  },

  async upsertDeliveryZone(zone: DeliveryZone): Promise<DeliveryZone> {
    if (mongoRepo.isConnected()) await mongoRepo.upsertDeliveryZone(zone);
    if (mysqlRepo.isConnected()) await mysqlRepo.upsertDeliveryZone(zone);

    const exists = localState.deliveryZones.some((z) => z.district === zone.district);
    localState.deliveryZones = exists
      ? localState.deliveryZones.map((z) => (z.district === zone.district ? zone : z))
      : [...localState.deliveryZones, zone];
    saveLocalStore();
    return zone;
  },

  async deleteDeliveryZone(district: string): Promise<void> {
    if (mongoRepo.isConnected()) await mongoRepo.deleteDeliveryZone(district);
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteDeliveryZone(district);
    localState.deliveryZones = localState.deliveryZones.filter((z) => z.district !== district);
    saveLocalStore();
  },

  // ── Orders ────────────────────────────────────────────────────────────

  async getOrders(userId?: string): Promise<Order[]> {
    if (mysqlRepo.isConnected()) return mysqlRepo.getOrders(userId);
    if (mongoRepo.isConnected()) return mongoRepo.getOrders(userId);
    const list = userId
      ? localState.orders.filter((o) => o.userId === userId)
      : localState.orders;
    return [...list].sort((a, b) => b.date.localeCompare(a.date));
  },

  async getOrderById(id: string): Promise<Order | undefined> {
    if (mysqlRepo.isConnected()) return mysqlRepo.getOrderById(id);
    if (mongoRepo.isConnected()) return mongoRepo.getOrderById(id);
    return localState.orders.find((o) => o.id === id);
  },

  async upsertOrder(o: Order): Promise<Order> {
    if (mysqlRepo.isConnected()) await mysqlRepo.upsertOrder(o);
    if (mongoRepo.isConnected()) await mongoRepo.upsertOrder(o);

    const idx = localState.orders.findIndex((x) => x.id === o.id);
    if (idx >= 0) {
      localState.orders[idx] = { ...localState.orders[idx], ...o };
    } else {
      localState.orders.unshift(o);
    }
    saveLocalStore();
    return o;
  },

  async setOrderDeliveryStatus(id: string, status: OrderDeliveryStatus): Promise<boolean> {
    if (mysqlRepo.isConnected()) {
      const updated = await mysqlRepo.setOrderDeliveryStatus(id, status);
      if (mongoRepo.isConnected()) {
        await mongoRepo.setOrderDeliveryStatus(id, status);
      }
      return updated;
    }
    if (mongoRepo.isConnected()) return mongoRepo.setOrderDeliveryStatus(id, status);

    const order = localState.orders.find((item) => item.id === id);
    if (!order) return false;
    order.deliveryStatus = status;
    saveLocalStore();
    return true;
  },

  // ── Appointments ──────────────────────────────────────────────────────

  async getAppointments(userId?: string): Promise<Appointment[]> {
    if (mysqlRepo.isConnected()) return mysqlRepo.getAppointments(userId);
    if (mongoRepo.isConnected()) return mongoRepo.getAppointments(userId);
    const list = userId
      ? localState.appointments.filter((a) => a.userId === userId)
      : localState.appointments;
    return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async upsertAppointment(a: Appointment): Promise<Appointment> {
    if (mysqlRepo.isConnected()) await mysqlRepo.upsertAppointment(a);
    if (mongoRepo.isConnected()) await mongoRepo.upsertAppointment(a);

    const idx = localState.appointments.findIndex((x) => x.id === a.id);
    if (idx >= 0) {
      localState.appointments[idx] = { ...localState.appointments[idx], ...a };
    } else {
      localState.appointments.unshift(a);
    }
    saveLocalStore();
    return a;
  },

  // ── Bundles ───────────────────────────────────────────────────────────

  async getBundles(userId?: string): Promise<Bundle[]> {
    if (mysqlRepo.isConnected()) return mysqlRepo.getBundles(userId);
    if (mongoRepo.isConnected()) return mongoRepo.getBundles(userId);
    return userId
      ? localState.bundles.filter((b) => b.userId === userId)
      : localState.bundles;
  },

  async upsertBundle(b: Bundle): Promise<Bundle> {
    if (mysqlRepo.isConnected()) await mysqlRepo.upsertBundle(b);
    if (mongoRepo.isConnected()) await mongoRepo.upsertBundle(b);

    const idx = localState.bundles.findIndex((x) => x.id === b.id);
    if (idx >= 0) {
      localState.bundles[idx] = { ...localState.bundles[idx], ...b };
    } else {
      localState.bundles.push(b);
    }
    saveLocalStore();
    return b;
  },

  async deleteBundle(id: string): Promise<void> {
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteBundle(id);
    if (mongoRepo.isConnected()) await mongoRepo.deleteBundle(id);
    localState.bundles = localState.bundles.filter((b) => b.id !== id);
    saveLocalStore();
  },

  // ── Medical Vault Documents ───────────────────────────────────────────

  async listDocuments(userId: string): Promise<MedicalDocument[]> {
    if (mongoRepo.isConnected()) return mongoRepo.listDocuments(userId);
    if (mysqlRepo.isConnected()) return mysqlRepo.listDocuments(userId);
    return localDocuments
      .filter((d) => d.userId === userId)
      .map(toDocumentMetadata)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async getDocumentFile(
    userId: string,
    id: string
  ): Promise<(MedicalDocument & { data: Buffer }) | undefined> {
    if (mongoRepo.isConnected()) return mongoRepo.getDocumentFile(userId, id);
    if (mysqlRepo.isConnected()) return mysqlRepo.getDocumentFile(userId, id);
    const found = localDocuments.find((d) => d.id === id && d.userId === userId);
    if (!found) return undefined;
    return {
      ...toDocumentMetadata(found),
      data: Buffer.from(found.dataBase64, "base64"),
    };
  },

  async addDocument(
    doc: MedicalDocument,
    data: Buffer
  ): Promise<MedicalDocument> {
    if (mongoRepo.isConnected()) await mongoRepo.addDocument(doc, data);
    if (mysqlRepo.isConnected()) await mysqlRepo.addDocument(doc, data);

    localDocuments = [
      { ...doc, dataBase64: data.toString("base64") },
      ...localDocuments,
    ];
    saveLocalDocuments();
    return doc;
  },

  async deleteDocument(userId: string, id: string): Promise<boolean> {
    let removed = false;
    if (mongoRepo.isConnected()) {
      removed = (await mongoRepo.deleteDocument(userId, id)) || removed;
    }
    if (mysqlRepo.isConnected()) {
      removed = (await mysqlRepo.deleteDocument(userId, id)) || removed;
    }
    const before = localDocuments.length;
    localDocuments = localDocuments.filter(
      (d) => !(d.id === id && d.userId === userId)
    );
    if (localDocuments.length !== before) removed = true;
    saveLocalDocuments();
    return removed;
  },

  async deleteDocumentsForUser(userId: string): Promise<void> {
    if (mongoRepo.isConnected()) await mongoRepo.deleteDocumentsForUser(userId);
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteDocumentsForUser(userId);
    localDocuments = localDocuments.filter((d) => d.userId !== userId);
    saveLocalDocuments();
  },

  // ── Rx Verifications ──────────────────────────────────────────────────

  async getRxVerifications(userId?: string): Promise<RxVerificationRecord[]> {
    if (mongoRepo.isConnected()) return mongoRepo.getRxVerifications(userId);
    if (mysqlRepo.isConnected()) return mysqlRepo.getRxVerifications(userId);
    return userId
      ? localState.rxVerifications.filter((record) => record.userId === userId)
      : localState.rxVerifications;
  },

  // ── Users ─────────────────────────────────────────────────────────────

  async getUserByPhone(phone: string): Promise<StoredUserRecord | undefined> {
    if (mysqlRepo.isConnected()) return mysqlRepo.getUserByPhone(phone);
    if (mongoRepo.isConnected()) return mongoRepo.getUserByPhone(phone);
    return localState.users.find((user) => user.phone === phone);
  },

  async getUserById(id: string): Promise<StoredUserRecord | undefined> {
    if (mysqlRepo.isConnected()) return mysqlRepo.getUserById(id);
    if (mongoRepo.isConnected()) return mongoRepo.getUserById(id);
    return localState.users.find((user) => user.id === id);
  },

  async upsertUser(u: StoredUserRecord): Promise<StoredUserRecord> {
    if (mysqlRepo.isConnected()) await mysqlRepo.upsertUser(u);
    if (mongoRepo.isConnected()) await mongoRepo.upsertUser(u);

    const idx = localState.users.findIndex((x) => x.id === u.id);
    if (idx >= 0) {
      localState.users[idx] = { ...localState.users[idx], ...u };
    } else {
      localState.users.push(u);
    }
    saveLocalStore();
    return u;
  },

  async deleteUser(id: string): Promise<void> {
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteUser(id);
    if (mongoRepo.isConnected()) await mongoRepo.deleteUser(id);
    localState.users = localState.users.filter((user) => user.id !== id);
    saveLocalStore();
  },

  async deleteOrdersForUser(userId: string): Promise<void> {
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteOrdersForUser(userId);
    if (mongoRepo.isConnected()) await mongoRepo.deleteOrdersForUser(userId);
    localState.orders = localState.orders.filter((order) => order.userId !== userId);
    saveLocalStore();
  },

  async deleteAppointmentsForUser(userId: string): Promise<void> {
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteAppointmentsForUser(userId);
    if (mongoRepo.isConnected()) await mongoRepo.deleteAppointmentsForUser(userId);
    localState.appointments = localState.appointments.filter(
      (appointment) => appointment.userId !== userId
    );
    saveLocalStore();
  },

  async deleteBundlesForUser(userId: string): Promise<void> {
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteBundlesForUser(userId);
    if (mongoRepo.isConnected()) await mongoRepo.deleteBundlesForUser(userId);
    localState.bundles = localState.bundles.filter((bundle) => bundle.userId !== userId);
    saveLocalStore();
  },

  async deleteRxVerificationsForUser(userId: string): Promise<void> {
    if (mysqlRepo.isConnected()) await mysqlRepo.deleteRxVerificationsForUser(userId);
    if (mongoRepo.isConnected()) await mongoRepo.deleteRxVerificationsForUser(userId);
    localState.rxVerifications = localState.rxVerifications.filter(
      (record) => record.userId !== userId
    );
    saveLocalStore();
  },
};
