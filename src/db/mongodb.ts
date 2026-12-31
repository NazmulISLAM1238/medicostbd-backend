import mongoose, { Schema } from "mongoose";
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

let mongoConnected = false;

export function isMongoConfigured(): boolean {
  return Boolean(DB_CONFIG.mongodb.uri);
}

// ── Mongoose Schemas ──────────────────────────────────────────────────────

const HospitalSchema = new Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    tier: { type: String, required: true, index: true },
    name: { type: String, required: true },
    dist: { type: String, required: true, index: true },
    type: { type: String, required: true },
    addr: { type: String, required: true },
    location: {
      city: { type: String },
      upazila: { type: String },
      thana: { type: String },
      area: { type: String },
      road: { type: String },
      building: { type: String },
      landmark: { type: String },
      postalCode: { type: String },
      latitude: { type: Number },
      longitude: { type: Number },
      mapUrl: { type: String },
    },
    cabin: { type: Number, required: true },
    icu: { type: Number }, nicu: { type: Number },
    ccu: { type: Number }, ward: { type: Number },
    phone: { type: String, required: true },
    departments: { type: [String], default: [] },
    services: { type: Schema.Types.Mixed, default: [] },
  },
  { versionKey: false }
);

const DoctorSchema = new Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    hospId: { type: Number, required: true, index: true },
    name: { type: String, required: true },
    deg: { type: String, required: true },
    dept: { type: String, required: true, index: true },
    hosp: { type: String, required: true },
    dist: { type: String, required: true, index: true },
    time: { type: String, required: true },
    fee: { type: Number, required: true },
    status: { type: String, default: "Active" },
    bmdcReg: { type: String },
    serialPhones: { type: [String], default: [] },
  },
  { versionKey: false }
);

const MedicineSchema = new Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    name: { type: String, required: true },
    generic: { type: String, required: true },
    company: { type: String, required: true },
    category: { type: String, required: true, index: true },
    unit: { type: String, required: true },
    mrp: { type: Number, required: true },
    price: { type: Number, required: true },
    icon: { type: String, default: "Pill" },
    rx: { type: Boolean, default: false },
  },
  { versionKey: false }
);

const SymptomSchema = new Schema(
  {
    symptomKey: { type: String, required: true, unique: true, index: true },
    symptomText: { type: String, required: true },
    condition: { type: String, required: true },
    advice: { type: String, required: true },
    dept: { type: String, required: true },
    deptKey: { type: String, required: true },
    tests: { type: [String], default: [] },
    emergencySigns: { type: [String], default: [] },
    costs: { type: Schema.Types.Mixed, required: true },
  },
  { versionKey: false }
);

const CostItemSchema = new Schema(
  {
    id: { type: Number, required: true, unique: true },
    name: { type: String, required: true },
    cat: { type: String, required: true },
    gov: { type: Number, required: true },
    mid: { type: Number, required: true },
    prem: { type: Number, required: true },
  },
  { versionKey: false }
);

const UserSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    phone: { type: String, required: true, unique: true, index: true },
    district: { type: String, required: true },
    createdAt: { type: String, required: true },
    info: { type: Schema.Types.Mixed, default: {} },
    photo: { type: String },
    setupDone: { type: Boolean, default: false },
    salt: { type: String, required: true },
    hash: { type: String, required: true },
  },
  { versionKey: false }
);

const OrderSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    date: { type: String, required: true },
    name: { type: String, required: true },
    phone: { type: String, required: true },
    address: { type: String, required: true },
    district: { type: String, required: true },
    items: { type: Schema.Types.Mixed, required: true },
    subtotal: { type: Number, required: true },
    delivery: { type: Number, required: true },
    total: { type: Number, required: true },
    payment: { type: String, required: true },
    paymentSessionToken: { type: String },
    trxId: { type: String },
    senderBank: { type: String },
    rxConfirmed: { type: Boolean, default: false },
    status: { type: String, default: "unpaid", index: true },
    deliveryStatus: { type: String, default: "pending", index: true },
    paidAt: { type: String },
  },
  { versionKey: false }
);

const AppointmentSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    doctorId: { type: Number, required: true },
    doctorName: { type: String, required: true },
    doctorDept: { type: String, required: true },
    hospitalName: { type: String, required: true },
    district: { type: String, required: true },
    visitTime: { type: String, required: true },
    fee: { type: Number, required: true },
    patientName: { type: String, required: true },
    patientPhone: { type: String, required: true },
    patientAge: { type: String },
    symptomsNote: { type: String },
    preferredDate: { type: String, required: true },
    serialToken: { type: String, required: true },
    status: { type: String, default: "requested" },
    createdAt: { type: String, required: true },
  },
  { versionKey: false }
);

const BundleSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    phone: { type: String },
    name: { type: String, required: true },
    items: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: String, required: true },
    lastOrderedAt: { type: String },
    reminderDay: { type: Number, min: 1, max: 31 },
    lastReminderSentFor: { type: String },
  },
  { versionKey: false }
);

const RxVerificationSchema = new Schema(
  {
    userId: { type: String, index: true },
    verificationId: { type: String, required: true, unique: true, index: true },
    medicineIds: { type: [Number], required: true },
    doctorName: { type: String, required: true },
    bmdcReg: { type: String, required: true },
    rxDate: { type: String, required: true },
    fileName: { type: String, required: true },
    fileMime: { type: String, required: true },
    fileSize: { type: Number, required: true },
    verifiedAt: { type: String, required: true },
  },
  { versionKey: false }
);

const DocumentSchema = new Schema(
  {
    id: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    kind: { type: String, required: true, enum: ["report", "prescription"] },
    title: { type: String, required: true },
    date: { type: String, required: true },
    doctor: { type: String },
    note: { type: String },
    fileName: { type: String, required: true },
    mime: { type: String, required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    createdAt: { type: String, required: true },
  },
  { versionKey: false }
);

// ── Models ────────────────────────────────────────────────────────────────

const HospitalModel = mongoose.models.Hospital || mongoose.model("Hospital", HospitalSchema);
const CounterModel =
  mongoose.models.Counter ||
  mongoose.model(
    "Counter",
    new Schema(
      { _id: { type: String, required: true }, seq: { type: Number, required: true } },
      { versionKey: false, collection: "counters" }
    )
  );
const DoctorModel = mongoose.models.Doctor || mongoose.model("Doctor", DoctorSchema);
const MedicineModel = mongoose.models.Medicine || mongoose.model("Medicine", MedicineSchema);
const SymptomModel = mongoose.models.Symptom || mongoose.model("Symptom", SymptomSchema);
const CostItemModel = mongoose.models.CostItem || mongoose.model("CostItem", CostItemSchema);
const UserModel = mongoose.models.User || mongoose.model("User", UserSchema);
const OrderModel = mongoose.models.Order || mongoose.model("Order", OrderSchema);
const AppointmentModel = mongoose.models.Appointment || mongoose.model("Appointment", AppointmentSchema);
const BundleModel = mongoose.models.Bundle || mongoose.model("Bundle", BundleSchema);
const DeliveryZoneSchema = new Schema(
  {
    district: { type: String, required: true, unique: true, index: true },
    fee: { type: Number, required: true, min: 0 },
  },
  { collection: "delivery_zones", versionKey: false }
);
const DeliveryZoneModel = mongoose.models.DeliveryZone || mongoose.model("DeliveryZone", DeliveryZoneSchema);

const RxVerificationModel = mongoose.models.RxVerification || mongoose.model("RxVerification", RxVerificationSchema);
const DocumentModel = mongoose.models.Document || mongoose.model("Document", DocumentSchema);

// ── Connection ────────────────────────────────────────────────────────────

export async function connectMongo(seedCatalog: DB): Promise<boolean> {
  if (!isMongoConfigured()) return false;

  try {
    await mongoose.connect(DB_CONFIG.mongodb.uri, {
      dbName: DB_CONFIG.mongodb.dbName || "medicostbd",
      serverSelectionTimeoutMS: 5000,
    });
    mongoConnected = true;
    await seedMongoCatalogIfEmpty(seedCatalog);
    const highestHospital = await HospitalModel.findOne()
      .sort({ id: -1 })
      .select({ id: 1 })
      .lean();
    await CounterModel.updateOne(
      { _id: "hospital" },
      { $max: { seq: Number(highestHospital?.id ?? 0) } },
      { upsert: true }
    );
    const highestDoctor = await DoctorModel.findOne()
      .sort({ id: -1 })
      .select({ id: 1 })
      .lean();
    await CounterModel.updateOne(
      { _id: "doctor" },
      { $max: { seq: Number(highestDoctor?.id ?? 0) } },
      { upsert: true }
    );
    const highestMedicine = await MedicineModel.findOne()
      .sort({ id: -1 })
      .select({ id: 1 })
      .lean();
    await CounterModel.updateOne(
      { _id: "medicine" },
      { $max: { seq: Number(highestMedicine?.id ?? 0) } },
      { upsert: true }
    );
    console.log("[MongoDB] Connected successfully");
    return true;
  } catch (err) {
    console.warn(
      "[MongoDB] Connection failed:",
      err instanceof Error ? err.message : err
    );
    mongoConnected = false;
    return false;
  }
}

async function seedMongoCatalogIfEmpty(seed: DB): Promise<void> {
  if ((await HospitalModel.countDocuments()) === 0) await HospitalModel.insertMany(seed.hospitals);
  if ((await DoctorModel.countDocuments()) === 0) await DoctorModel.insertMany(seed.doctors);
  if ((await MedicineModel.countDocuments()) === 0) await MedicineModel.insertMany(seed.medicines);
  if ((await SymptomModel.countDocuments()) === 0) {
    const docs = Object.entries(seed.knowledgeBase).map(([symptomKey, s]) => ({ symptomKey, ...s }));
    await SymptomModel.insertMany(docs);
  }
  if ((await CostItemModel.countDocuments()) === 0) await CostItemModel.insertMany(seed.costs);
  if ((await DeliveryZoneModel.countDocuments()) === 0 && (seed.deliveryZones ?? []).length > 0) {
    await DeliveryZoneModel.insertMany(seed.deliveryZones);
  }
}

function stripMongoId<T>(doc: unknown): T {
  if (!doc || typeof doc !== "object") return doc as T;
  const copy = { ...(doc as Record<string, unknown>) };
  delete copy._id;
  return copy as T;
}

// ── Repository ────────────────────────────────────────────────────────────

export const mongoRepo = {
  isConnected(): boolean {
    return mongoConnected;
  },

  async getHospitals(): Promise<Hospital[]> {
    if (!mongoConnected) return [];
    return (await HospitalModel.find().sort({ id: 1 }).lean()).map((d) => stripMongoId<Hospital>(d));
  },
  async createHospital(hospital: Omit<Hospital, "id">): Promise<Hospital> {
    if (!mongoConnected) throw new Error("MongoDB is not connected.");
    const counter = await CounterModel.findOneAndUpdate(
      { _id: "hospital" },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    if (!counter) throw new Error("হাসপাতালের ID তৈরি করা যায়নি।");
    const created = { ...hospital, id: counter.seq };
    await HospitalModel.create(created);
    return created;
  },
  async upsertHospital(h: Hospital): Promise<Hospital> {
    if (!mongoConnected) return h;
    await HospitalModel.findOneAndUpdate({ id: h.id }, h, { upsert: true, new: true });
    await CounterModel.updateOne(
      { _id: "hospital" },
      { $max: { seq: h.id } },
      { upsert: true }
    );
    return h;
  },

  async getDoctors(): Promise<Doctor[]> {
    if (!mongoConnected) return [];
    return (await DoctorModel.find().sort({ id: 1 }).lean()).map((d) => stripMongoId<Doctor>(d));
  },
  async upsertDoctor(d: Doctor): Promise<Doctor> {
    if (!mongoConnected) return d;
    await DoctorModel.findOneAndUpdate({ id: d.id }, d, { upsert: true, new: true });
    await CounterModel.updateOne(
      { _id: "doctor" },
      { $max: { seq: d.id } },
      { upsert: true }
    );
    return d;
  },
  async createDoctor(doctor: Omit<Doctor, "id">): Promise<Doctor> {
    if (!mongoConnected) throw new Error("MongoDB is not connected.");
    const counter = await CounterModel.findOneAndUpdate(
      { _id: "doctor" },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    if (!counter) throw new Error("ডাক্তারের ID তৈরি করা যায়নি।");
    const created = { ...doctor, id: counter.seq };
    await DoctorModel.create(created);
    return created;
  },

  async getMedicines(): Promise<Medicine[]> {
    if (!mongoConnected) return [];
    return (await MedicineModel.find().sort({ id: 1 }).lean()).map((d) => stripMongoId<Medicine>(d));
  },
  async upsertMedicine(m: Medicine): Promise<Medicine> {
    if (!mongoConnected) return m;
    await MedicineModel.findOneAndUpdate({ id: m.id }, m, { upsert: true, new: true });
    await CounterModel.updateOne(
      { _id: "medicine" },
      { $max: { seq: m.id } },
      { upsert: true }
    );
    return m;
  },
  async createMedicine(medicine: Omit<Medicine, "id">): Promise<Medicine> {
    if (!mongoConnected) throw new Error("MongoDB is not connected.");
    const counter = await CounterModel.findOneAndUpdate(
      { _id: "medicine" },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    if (!counter) throw new Error("ওষুধের ID তৈরি করা যায়নি।");
    const created = { ...medicine, id: counter.seq };
    await MedicineModel.create(created);
    return created;
  },

  async getKnowledgeBase(): Promise<Record<string, Symptom>> {
    if (!mongoConnected) return {};
    const docs = await SymptomModel.find().lean();
    const out: Record<string, Symptom> = {};
    for (const d of docs) {
      const rec = d as unknown as Symptom & { symptomKey: string };
      out[rec.symptomKey] = {
        symptomText: rec.symptomText, condition: rec.condition, advice: rec.advice,
        dept: rec.dept, deptKey: rec.deptKey, tests: rec.tests ?? [],
        emergencySigns: rec.emergencySigns ?? [], costs: rec.costs,
      };
    }
    return out;
  },

  async getCosts(): Promise<CostItem[]> {
    if (!mongoConnected) return [];
    return (await CostItemModel.find().sort({ id: 1 }).lean()).map((d) => stripMongoId<CostItem>(d));
  },

  async getOrders(userId?: string): Promise<Order[]> {
    if (!mongoConnected) return [];
    const filter = userId ? { userId } : {};
    return (await OrderModel.find(filter).sort({ date: -1 }).lean()).map((d) => stripMongoId<Order>(d));
  },
  async getOrderById(id: string): Promise<Order | undefined> {
    if (!mongoConnected) return undefined;
    const doc = await OrderModel.findOne({ id }).lean();
    return doc ? stripMongoId<Order>(doc) : undefined;
  },
  async upsertOrder(o: Order): Promise<Order> {
    if (!mongoConnected) return o;
    await OrderModel.findOneAndUpdate({ id: o.id }, o, { upsert: true, new: true });
    return o;
  },
  async setOrderDeliveryStatus(id: string, status: OrderDeliveryStatus): Promise<boolean> {
    if (!mongoConnected) return false;
    const result = await OrderModel.updateOne({ id }, { $set: { deliveryStatus: status } });
    return result.matchedCount > 0;
  },

  async getAppointments(userId?: string): Promise<Appointment[]> {
    if (!mongoConnected) return [];
    const filter = userId ? { userId } : {};
    return (await AppointmentModel.find(filter).sort({ createdAt: -1 }).lean()).map((d) => stripMongoId<Appointment>(d));
  },
  async upsertAppointment(a: Appointment): Promise<Appointment> {
    if (!mongoConnected) return a;
    await AppointmentModel.findOneAndUpdate({ id: a.id }, a, { upsert: true, new: true });
    return a;
  },

  async getBundles(userId?: string): Promise<Bundle[]> {
    if (!mongoConnected) return [];
    const filter = userId ? { userId } : {};
    return (await BundleModel.find(filter).sort({ createdAt: -1 }).lean()).map((d) => stripMongoId<Bundle>(d));
  },
  async upsertBundle(b: Bundle): Promise<Bundle> {
    if (!mongoConnected) return b;
    await BundleModel.findOneAndUpdate(
      { id: b.id },
      { $set: { ...b, reminderDay: b.reminderDay ?? null } },
      { upsert: true, new: true }
    );
    return b;
  },
  async deleteBundle(id: string): Promise<void> {
    if (!mongoConnected) return;
    await BundleModel.deleteOne({ id });
  },

  async getRxVerifications(userId?: string): Promise<RxVerificationRecord[]> {
    if (!mongoConnected) return [];
    const filter = userId ? { userId } : {};
    return (await RxVerificationModel.find(filter).sort({ verifiedAt: -1 }).lean()).map((d) => stripMongoId<RxVerificationRecord>(d));
  },

  async getUserByPhone(phone: string): Promise<StoredUserRecord | undefined> {
    if (!mongoConnected) return undefined;
    const user = await UserModel.findOne({ phone }).lean();
    return user ? stripMongoId<StoredUserRecord>(user) : undefined;
  },
  async getUserById(id: string): Promise<StoredUserRecord | undefined> {
    if (!mongoConnected) return undefined;
    const user = await UserModel.findOne({ id }).lean();
    return user ? stripMongoId<StoredUserRecord>(user) : undefined;
  },
  async upsertUser(u: StoredUserRecord): Promise<StoredUserRecord> {
    if (!mongoConnected) return u;
    await UserModel.findOneAndUpdate({ id: u.id }, u, { upsert: true, new: true });
    return u;
  },
  async deleteUser(id: string): Promise<void> {
    if (!mongoConnected) return;
    await UserModel.deleteOne({ id });
  },
  async deleteOrdersForUser(userId: string): Promise<void> {
    if (!mongoConnected) return;
    await OrderModel.deleteMany({ userId });
  },
  async deleteAppointmentsForUser(userId: string): Promise<void> {
    if (!mongoConnected) return;
    await AppointmentModel.deleteMany({ userId });
  },
  async deleteBundlesForUser(userId: string): Promise<void> {
    if (!mongoConnected) return;
    await BundleModel.deleteMany({ userId });
  },
  async deleteRxVerificationsForUser(userId: string): Promise<void> {
    if (!mongoConnected) return;
    await RxVerificationModel.deleteMany({ userId });
  },

  // ── Medical vault documents ───────────────────────────────────────────
  async listDocuments(userId: string): Promise<MedicalDocument[]> {
    if (!mongoConnected) return [];
    return (await DocumentModel.find({ userId })
      .select("-data")
      .sort({ createdAt: -1 })
      .lean()).map((d) => stripMongoId<MedicalDocument>(d));
  },
  async getDocumentFile(
    userId: string,
    id: string
  ): Promise<(MedicalDocument & { data: Buffer }) | undefined> {
    if (!mongoConnected) return undefined;
    const doc = await DocumentModel.findOne({ id, userId }).lean();
    if (!doc) return undefined;
    const { data, ...metadata } = stripMongoId<MedicalDocument & { data?: Buffer }>(doc);
    return { ...metadata, data: data as Buffer };
  },
  async addDocument(
    doc: MedicalDocument,
    data: Buffer
  ): Promise<MedicalDocument> {
    if (!mongoConnected) return doc;
    await DocumentModel.create({ ...doc, data });
    return doc;
  },
  async deleteDocument(userId: string, id: string): Promise<boolean> {
    if (!mongoConnected) return false;
    const result = await DocumentModel.deleteOne({ id, userId });
    return result.deletedCount > 0;
  },
  async deleteDocumentsForUser(userId: string): Promise<void> {
    if (!mongoConnected) return;
    await DocumentModel.deleteMany({ userId });
  },

  // ── Admin delete methods ───────────────────────────────────────────────
  async deleteHospital(id: number): Promise<void> {
    if (!mongoConnected) return;
    await HospitalModel.deleteOne({ id });
  },
  async deleteDoctor(id: number): Promise<void> {
    if (!mongoConnected) return;
    await DoctorModel.deleteOne({ id });
  },
  async getDeliveryZones(): Promise<DeliveryZone[]> {
    const rows = await DeliveryZoneModel.find().sort({ district: 1 }).lean();
    return rows.map((r) => ({ district: String(r.district), fee: Number(r.fee) }));
  },

  async upsertDeliveryZone(zone: DeliveryZone): Promise<DeliveryZone> {
    await DeliveryZoneModel.findOneAndUpdate(
      { district: zone.district },
      { $set: { fee: zone.fee } },
      { upsert: true }
    );
    return zone;
  },

  async deleteDeliveryZone(district: string): Promise<void> {
    await DeliveryZoneModel.deleteOne({ district });
  },

  async deleteMedicine(id: number): Promise<void> {
    if (!mongoConnected) return;
    await MedicineModel.deleteOne({ id });
  },
};
