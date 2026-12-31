import assert from "node:assert/strict";
import test from "node:test";
import {
  GENERIC_MEDICAL_ITEM_CATEGORY,
  parseAdminCsvImport,
  parseAdminFormInput,
} from "./admin-catalog.service.js";

test("parseAdminFormInput normalizes hospital tier, location, departments, and services", () => {
  const result = parseAdminFormInput(
    {
      tier: "gov",
      name: "সিটি হাসপাতাল",
      dist: "ঢাকা",
      addr: "মিরপুর-১০",
      "location.thana": "মিরপুর",
      cabin: "20",
      phone: "02-1234567",
      departments: "Medicine, Cardiology",
      services: [{ name: "CBC", category: "Lab Test", unit: "প্রতি পরীক্ষা", price: "500", discount: "10" }],
    },
    "hospitals"
  );

  assert.equal(result.type, "সরকারি (Govt)");
  assert.equal(result.cabin, 20);
  assert.deepEqual(result.location, { thana: "মিরপুর" });
  assert.deepEqual(result.departments, ["Medicine", "Cardiology"]);
  assert.deepEqual(result.services, [
    { id: "service-1", name: "CBC", category: "Lab Test", unit: "প্রতি পরীক্ষা", price: 500, discountPercent: 10 },
  ]);
});

test("parseAdminFormInput normalizes generic medical items and disables rx", () => {
  const result = parseAdminFormInput(
    {
      name: "সার্জিক্যাল মাস্ক",
      company: "XYZ",
      unit: "১টি",
      mrp: "100",
      price: "85",
    },
    "genericItems"
  );

  assert.equal(result.generic, "সার্জিক্যাল মাস্ক");
  assert.equal(result.category, GENERIC_MEDICAL_ITEM_CATEGORY);
  assert.equal(result.icon, "fa-kit-medical");
  assert.equal(result.rx, false);
});

test("parseAdminCsvImport parses hospitals and rejects malformed CSV", () => {
  const items = parseAdminCsvImport(
    "tier,name,dist,addr,cabin,phone,location.area\nprem,স্কয়ার,ঢাকা,পান্থপথ,50,10616,পান্থপথ",
    "hospitals"
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].type, "কর্পোরেট (Premium)");
  assert.deepEqual(items[0].location, { area: "পান্থপথ" });

  assert.throws(
    () => parseAdminCsvImport("tier,name\ngov,Test", "hospitals"),
    /field-গুলো আবশ্যক/
  );
});
