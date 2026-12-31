import type { DeliveryZone, Doctor, Hospital, HospitalServiceRate, Medicine } from "../types.js";

export const GENERIC_MEDICAL_ITEM_CATEGORY = "মেডিক্যাল জেনেরিক আইটেম";

export type AdminCatalogCategory =
  | "hospitals"
  | "doctors"
  | "medicines"
  | "genericItems"
  | "deliveryZones";

export interface AdminFieldSchema {
  key: string;
  label: string;
  placeholder: string;
  type?: "number" | "text" | "textarea" | "select" | "list" | "json";
  required?: boolean;
  options?: { value: string; label: string }[];
  helpText?: string;
}

export const ADMIN_CATALOG_FIELDS: Record<AdminCatalogCategory, AdminFieldSchema[]> = {
  hospitals: [
    {
      key: "tier",
      label: "হাসপাতালের ধরন",
      placeholder: "হাসপাতালের ধরন বেছে নিন",
      type: "select",
      required: true,
      options: [
        { value: "gov", label: "সরকারি হাসপাতাল" },
        { value: "mid", label: "বেসরকারি হাসপাতাল" },
        { value: "prem", label: "প্রিমিয়াম হাসপাতাল" },
      ],
    },
    { key: "name", label: "হাসপাতালের নাম", placeholder: "যেমন: সিটি হাসপাতাল", required: true },
    { key: "dist", label: "জেলা", placeholder: "যেমন: ঢাকা", required: true },
    { key: "addr", label: "ঠিকানা", placeholder: "যেমন: মিরপুর-১০, ঢাকা", required: true },
    { key: "location.city", label: "শহর / সিটি কর্পোরেশন (ঐচ্ছিক)", placeholder: "যেমন: ঢাকা উত্তর সিটি কর্পোরেশন" },
    { key: "location.upazila", label: "উপজেলা (ঐচ্ছিক)", placeholder: "যেমন: সাভার" },
    { key: "location.thana", label: "থানা (ঐচ্ছিক)", placeholder: "যেমন: মিরপুর" },
    { key: "location.area", label: "এলাকা / ওয়ার্ড (ঐচ্ছিক)", placeholder: "যেমন: মিরপুর-১০, সেকশন ৬" },
    { key: "location.road", label: "সড়ক / রোড (ঐচ্ছিক)", placeholder: "যেমন: সেনপাড়া পর্বতা, রোড ৩" },
    { key: "location.building", label: "ভবন / হোল্ডিং (ঐচ্ছিক)", placeholder: "যেমন: প্লট ১২, ব্লক বি" },
    { key: "location.landmark", label: "নিকটবর্তী পরিচিত স্থান (ঐচ্ছিক)", placeholder: "যেমন: মেট্রো স্টেশনের পাশে" },
    { key: "location.postalCode", label: "পোস্টকোড (ঐচ্ছিক)", placeholder: "যেমন: ১২১৬" },
    { key: "location.mapUrl", label: "Google Maps লিংক (ঐচ্ছিক)", placeholder: "https://maps.google.com/?q=..." },
    { key: "cabin", label: "কেবিনের সংখ্যা", placeholder: "যেমন: 20", type: "number", required: true },
    { key: "phone", label: "ফোন নম্বর", placeholder: "যেমন: 02-1234567", required: true },
    { key: "icu", label: "ICU বেড (ঐচ্ছিক)", placeholder: "যেমন: 5", type: "number" },
    { key: "nicu", label: "NICU বেড (ঐচ্ছিক)", placeholder: "যেমন: 2", type: "number" },
    { key: "ccu", label: "CCU বেড (ঐচ্ছিক)", placeholder: "যেমন: 3", type: "number" },
    { key: "ward", label: "ওয়ার্ড বেড (ঐচ্ছিক)", placeholder: "যেমন: 40", type: "number" },
    {
      key: "departments",
      label: "বিভাগসমূহ (ঐচ্ছিক)",
      placeholder: "যেমন: Medicine, Cardiology, Surgery",
      type: "list",
      helpText: "একাধিক বিভাগের নাম কমা দিয়ে আলাদা করুন।",
    },
  ],
  doctors: [
    { key: "hospId", label: "হাসপাতালের ID", placeholder: "যেমন: 101", type: "number", required: true },
    { key: "name", label: "ডাক্তারের নাম", placeholder: "যেমন: ডা. উদাহরণ", required: true },
    { key: "deg", label: "ডিগ্রি", placeholder: "যেমন: MBBS, FCPS", required: true },
    { key: "dept", label: "বিভাগ / বিশেষজ্ঞতা", placeholder: "যেমন: Medicine", required: true },
    { key: "hosp", label: "হাসপাতালের নাম", placeholder: "যেমন: সিটি হাসপাতাল", required: true },
    { key: "dist", label: "জেলা", placeholder: "যেমন: ঢাকা", required: true },
    { key: "time", label: "রোগী দেখার সময়", placeholder: "যেমন: সন্ধ্যা ৬টা–৯টা", required: true },
    { key: "fee", label: "ভিজিট ফি (৳)", placeholder: "যেমন: 500", type: "number", required: true },
    {
      key: "status",
      label: "ডাক্তারের অবস্থা",
      placeholder: "অবস্থা নির্বাচন করুন",
      type: "select",
      required: true,
      options: [
        { value: "Active", label: "সক্রিয়" },
        { value: "Inactive", label: "নিষ্ক্রিয়" },
      ],
      helpText: "ডাক্তার আর হাসপাতালে না থাকলে নিষ্ক্রিয় নির্বাচন করুন।",
    },
    { key: "bmdcReg", label: "BMDC রেজিস্ট্রেশন", placeholder: "যেমন: A-12345", required: true },
    {
      key: "serialPhones",
      label: "সিরিয়াল যোগাযোগ নম্বর",
      placeholder: 'যেমন: ["02-12345678","01700000000"]',
      type: "json",
      required: true,
      helpText: "এক বা একাধিক নম্বর JSON array হিসেবে দিন।",
    },
  ],
  medicines: [
    { key: "name", label: "ওষুধের নাম", placeholder: "যেমন: Napa", required: true },
    { key: "generic", label: "জেনেরিক নাম", placeholder: "যেমন: Paracetamol", required: true },
    { key: "company", label: "প্রস্তুতকারক কোম্পানি", placeholder: "যেমন: বেক্সিমকো", required: true },
    { key: "category", label: "ধরন / ক্যাটাগরি", placeholder: "যেমন: Tablet", required: true },
    { key: "unit", label: "পরিমাপ / ইউনিট", placeholder: "যেমন: 500mg", required: true },
    { key: "mrp", label: "গায়ে লেখা দাম (৳)", placeholder: "যেমন: 2.5", type: "number", required: true },
    { key: "price", label: "বিক্রয়মূল্য (৳)", placeholder: "যেমন: 2", type: "number", required: true },
    { key: "icon", label: "আইকন", placeholder: "যেমন: Pill", required: true },
  ],
  genericItems: [
    { key: "name", label: "জেনেরিক আইটেমের নাম", placeholder: "যেমন: সার্জিক্যাল মাস্ক", required: true },
    { key: "company", label: "প্রস্তুতকারক / ব্র্যান্ড", placeholder: "যেমন: XYZ Healthcare", required: true },
    { key: "unit", label: "পরিমাপ / ইউনিট", placeholder: "যেমন: ১টি / ১ প্যাকেট", required: true },
    { key: "mrp", label: "গায়ে লেখা দাম (৳)", placeholder: "যেমন: 100", type: "number", required: true },
    { key: "price", label: "বিক্রয়মূল্য (৳)", placeholder: "যেমন: 85", type: "number", required: true },
  ],
  deliveryZones: [
    { key: "district", label: "জেলা / সেবা এলাকা", placeholder: "যেমন: ঢাকা", required: true },
    { key: "fee", label: "ডেলিভারি চার্জ (৳)", placeholder: "যেমন: 60", type: "number", required: true },
  ],
};

export const ADMIN_CSV_PLACEHOLDERS: Record<AdminCatalogCategory, string> = {
  hospitals:
    "tier,name,dist,addr,cabin,phone,location.thana,location.area\ngov,সিটি হাসপাতাল,ঢাকা,মিরপুর-১০,20,02-1234567,মিরপুর,মিরপুর-১০",
  doctors:
    'hospId,name,deg,dept,hosp,dist,time,fee,status,bmdcReg,serialPhones\n1,ডা. উদাহরণ,MBBS,Medicine,সিটি হাসপাতাল,ঢাকা,সন্ধ্যা ৬টা-৯টা,500,Active,A-12345,"[""01700000000""]"',
  medicines:
    "name,generic,company,category,unit,mrp,price,icon\nNapa,Paracetamol,Beximco,Tablet,500mg,2.5,2,Pill",
  genericItems:
    "name,company,unit,mrp,price\nসার্জিক্যাল মাস্ক,XYZ Healthcare,১টি,100,85",
  deliveryZones: "district,fee\nঢাকা,60\nচট্টগ্রাম,120",
};

const REQUIRED_FIELDS: Record<AdminCatalogCategory, readonly string[]> = {
  hospitals: ["tier", "name", "dist", "addr", "cabin", "phone"],
  doctors: ["hospId", "name", "deg", "dept", "hosp", "dist", "time", "fee", "status", "bmdcReg", "serialPhones"],
  medicines: ["name", "generic", "company", "category", "unit", "mrp", "price", "icon"],
  genericItems: ["name", "company", "unit", "mrp", "price"],
  deliveryZones: ["district", "fee"],
};

const NUMERIC_FIELDS = new Set([
  "id",
  "hospId",
  "fee",
  "mrp",
  "price",
  "cabin",
  "icu",
  "nicu",
  "ccu",
  "ward",
  "location.latitude",
  "location.longitude",
]);

const JSON_FIELDS = new Set(["departments", "services", "serialPhones"]);

function resolveHospitalType(tier: string): string {
  if (tier === "gov") return "সরকারি (Govt)";
  if (tier === "prem") return "কর্পোরেট (Premium)";
  return "প্রাইভেট (Mid-Range)";
}

export function normalizeHospitalServices(rawServices: unknown): HospitalServiceRate[] | undefined {
  if (rawServices === undefined) return undefined;
  if (!Array.isArray(rawServices)) {
    throw new Error("হাসপাতালের সেবার তালিকা সঠিক নয়।");
  }
  const normalized: HospitalServiceRate[] = [];
  rawServices.forEach((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${index + 1} নম্বর সেবার তথ্য সঠিক নয়।`);
    }
    const service = entry as Record<string, unknown>;
    const name = typeof service.name === "string" ? service.name.trim() : "";
    const category = typeof service.category === "string" ? service.category.trim() : "";
    const unit = typeof service.unit === "string" ? service.unit.trim() : "";
    const rawPrice = service.price === undefined || service.price === null ? "" : String(service.price).trim();
    const rawDiscount =
      service.discountPercent !== undefined && service.discountPercent !== null
        ? String(service.discountPercent).trim()
        : service.discount !== undefined && service.discount !== null
          ? String(service.discount).trim()
          : "";

    if (!name && !category && !unit && !rawPrice && !rawDiscount) return;
    if (!name || !category || !unit || !rawPrice) {
      throw new Error(`${index + 1} নম্বর সেবার নাম, ধরন, একক ও খরচ পূরণ করুন।`);
    }
    const price = Number(rawPrice);
    if (!Number.isFinite(price) || price < 0) {
      throw new Error(`${index + 1} নম্বর সেবার খরচ সঠিকভাবে লিখুন।`);
    }
    let discountPercent: number | undefined;
    if (rawDiscount !== "") {
      discountPercent = Number(rawDiscount);
      if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
        throw new Error(`${index + 1} নম্বর সেবার ডিসকাউন্ট ০ থেকে ১০০ এর মধ্যে লিখুন।`);
      }
      if (discountPercent === 0) discountPercent = undefined;
    }
    const id =
      typeof service.id === "string" && service.id.trim().length > 0
        ? service.id.trim()
        : `service-${normalized.length + 1}`;
    normalized.push({
      id,
      name,
      category,
      unit,
      price,
      ...(discountPercent !== undefined ? { discountPercent } : {}),
    });
  });
  return normalized;
}

export function normalizeHospitalRecord(
  raw: Record<string, unknown>
): Omit<Hospital, "id"> & { id?: number } {
  const item = { ...raw };
  if (typeof item.tier === "string" && (!item.type || typeof item.type !== "string" || !item.type.trim())) {
    item.type = resolveHospitalType(item.tier.trim());
  }
  if (item.services !== undefined) {
    const services = normalizeHospitalServices(item.services);
    if (services !== undefined) item.services = services;
  }
  return item as Omit<Hospital, "id"> & { id?: number };
}

export function normalizeMedicineRecord(
  raw: Record<string, unknown>,
  entryType?: "medicine" | "genericItems"
): Omit<Medicine, "id"> & { id?: number } {
  const item = { ...raw };
  const isGeneric =
    entryType === "genericItems" || item.category === GENERIC_MEDICAL_ITEM_CATEGORY;
  if (isGeneric) {
    item.generic = String(item.generic ?? item.name ?? "").trim();
    item.category = GENERIC_MEDICAL_ITEM_CATEGORY;
    item.icon = String(item.icon ?? "fa-kit-medical").trim() || "fa-kit-medical";
  }
  item.rx = false;
  return item as Omit<Medicine, "id"> & { id?: number };
}

export function parseAdminFormInput(
  rawBody: Record<string, unknown>,
  category: AdminCatalogCategory
): Record<string, unknown> {
  // Support both flat UI form maps ({ "location.city": "...", ... }) and structured JSON payloads.
  const isFlatForm = Object.keys(rawBody).some((k) => k.startsWith("location.")) ||
    typeof rawBody.departments === "string" ||
    typeof rawBody.serialPhones === "string" ||
    (category !== "deliveryZones" && typeof rawBody.cabin === "string") ||
    typeof rawBody.hospId === "string" ||
    typeof rawBody.mrp === "string" ||
    typeof rawBody.fee === "string";

  if (!isFlatForm) {
    if (category === "hospitals") return normalizeHospitalRecord(rawBody);
    if (category === "medicines" || category === "genericItems") {
      return normalizeMedicineRecord(rawBody, category === "genericItems" ? "genericItems" : "medicine");
    }
    return rawBody;
  }

  const item: Record<string, unknown> = {};
  const location: Record<string, unknown> =
    rawBody.location && typeof rawBody.location === "object" && !Array.isArray(rawBody.location)
      ? { ...(rawBody.location as Record<string, unknown>) }
      : {};

  for (const field of ADMIN_CATALOG_FIELDS[category]) {
    const rawVal = rawBody[field.key];
    const value = rawVal === undefined || rawVal === null ? "" : String(rawVal).trim();
    if (!value) {
      if (field.required) throw new Error(`${field.label} পূরণ করুন।`);
      continue;
    }

    if (NUMERIC_FIELDS.has(field.key)) {
      const num = Number(value);
      if (!Number.isFinite(num)) throw new Error(`${field.label}-এ সঠিক সংখ্যা লিখুন।`);
      if ((field.key === "id" || field.key === "hospId") && (!Number.isInteger(num) || num < 1)) {
        throw new Error(`${field.label}-এ ১ বা তার বেশি পূর্ণসংখ্যা লিখুন।`);
      }
      if (field.key.startsWith("location.")) {
        location[field.key.slice("location.".length)] = num;
      } else {
        item[field.key] = num;
      }
    } else if (field.key === "departments") {
      item[field.key] = value.split(",").map((entry) => entry.trim()).filter(Boolean);
    } else if (JSON_FIELDS.has(field.key)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value) as unknown;
      } catch {
        throw new Error(`${field.label}-এ সঠিক JSON দিন।`);
      }
      if (!Array.isArray(parsed)) throw new Error(`${field.label}-এ JSON array দিন।`);
      if (
        field.key === "serialPhones" &&
        (!parsed.length || !parsed.every((phone) => typeof phone === "string" && phone.trim()))
      ) {
        throw new Error(`${field.label}-এ অন্তত একটি তথ্য দিন।`);
      }
      item[field.key] = parsed;
    } else if (field.key.startsWith("location.")) {
      location[field.key.slice("location.".length)] = value;
    } else {
      item[field.key] = value;
    }
  }

  if (Object.keys(location).length > 0) item.location = location;
  if (category === "hospitals") {
    if (rawBody.services !== undefined) item.services = rawBody.services;
    return normalizeHospitalRecord(item);
  }
  if (category === "medicines" || category === "genericItems") {
    return normalizeMedicineRecord(item, category === "genericItems" ? "genericItems" : "medicine");
  }
  return item;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const normalized = text.replace(/\r\n?/g, "\n");

  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index];
    if (quoted) {
      if (character === '"' && normalized[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (character === "\n") {
      row.push(cell.trim());
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }

  if (quoted) throw new Error("CSV-তে একটি quotation mark বন্ধ হয়নি।");
  row.push(cell.trim());
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

export function parseAdminCsvImport(
  text: string,
  category: AdminCatalogCategory
): Record<string, unknown>[] {
  const rows = parseCsvRows(text);
  const headers = rows.shift()?.map((header, index) =>
    index === 0 ? header.replace(/^\uFEFF/, "") : header
  );
  if (!headers?.length || headers.some((header) => !header)) {
    throw new Error("প্রথম লাইনে field header দিন (যেমন: name,dist)।");
  }
  if (new Set(headers).size !== headers.length) {
    throw new Error("CSV header-এ একই field একাধিকবার আছে।");
  }
  const missingHeaders = REQUIRED_FIELDS[category].filter((field) => !headers.includes(field));
  if (missingHeaders.length) {
    throw new Error(`CSV header-এ এই field-গুলো আবশ্যক: ${missingHeaders.join(", ")}`);
  }

  const items = rows.map((values, rowIndex) => {
    if (values.length !== headers.length) {
      throw new Error(`${rowIndex + 2} নম্বর লাইনে field-এর সংখ্যা মেলেনি।`);
    }

    const item: Record<string, unknown> = {};
    const location: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      const value = values[index];
      if (value === "") return;

      if (NUMERIC_FIELDS.has(header)) {
        const number = Number(value);
        if (!Number.isFinite(number)) {
          throw new Error(`${rowIndex + 2} নম্বর লাইনের ${header} field-এ বৈধ সংখ্যা দিন।`);
        }
        if (header.startsWith("location.")) {
          location[header.slice("location.".length)] = number;
        } else {
          item[header] = number;
        }
      } else if (header === "rx") {
        item[header] = false;
      } else if (header === "departments") {
        item[header] = value.split(",").map((entry) => entry.trim()).filter(Boolean);
      } else if (JSON_FIELDS.has(header)) {
        try {
          item[header] = JSON.parse(value) as unknown;
        } catch {
          throw new Error(`${rowIndex + 2} নম্বর লাইনের ${header} field-এ বৈধ JSON দিন।`);
        }
        if (
          header === "serialPhones" &&
          (!Array.isArray(item[header]) ||
            !(item[header] as unknown[]).length ||
            !(item[header] as unknown[]).every((phone) => typeof phone === "string" && phone.trim()))
        ) {
          throw new Error(`${rowIndex + 2} নম্বর লাইনে ${header}-এর অন্তত একটি তথ্য দিন।`);
        }
      } else if (header.startsWith("location.")) {
        location[header.slice("location.".length)] = value;
      } else {
        item[header] = value;
      }
    });
    if (Object.keys(location).length > 0) item.location = location;

    const missingFields = REQUIRED_FIELDS[category].filter((field) => {
      const value = field.startsWith("location.")
        ? location[field.slice("location.".length)]
        : item[field];
      return value === undefined || value === "";
    });
    if (missingFields.length) {
      throw new Error(`${rowIndex + 2} নম্বর লাইনে এই field-গুলো আবশ্যক: ${missingFields.join(", ")}`);
    }

    if (category === "hospitals") return normalizeHospitalRecord(item);
    if (category === "medicines" || category === "genericItems") {
      return normalizeMedicineRecord(item, category === "genericItems" ? "genericItems" : "medicine");
    }
    if (category === "deliveryZones") {
      return {
        district: String(item.district).trim(),
        fee: Number(item.fee),
      } satisfies DeliveryZone;
    }
    return item as unknown as Doctor;
  });

  if (!items.length) throw new Error("Import করার জন্য অন্তত একটি data row দিন।");
  if (items.length > 500) throw new Error("একবারে সর্বোচ্চ ৫০০টি রেকর্ড import করা যাবে।");
  return items as Record<string, unknown>[];
}
