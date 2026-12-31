/**
 * MediCostBD — AI Service
 * ========================
 * OpenAI-compatible provider integration for:
 *   1. Symptom Analysis → সম্ভাব্য রোগ, পরামর্শ, টেস্ট সাজেশন
 *   2. Medicine Info    → ওষুধের তথ্য, পার্শ্বপ্রতিক্রিয়া
 *   3. Health Q&A       → সাধারণ স্বাস্থ্য প্রশ্নের উত্তর
 *   4. Hospital Advice  → কোন হাসপাতালে যাবেন পরামর্শ
 *
 * Defaults to DeepSeek's `deepseek-chat` model. OpenAI-compatible providers
 * remain supported through the AI_* environment variables.
 */

import { OpenAI } from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";

// ── Init OpenAI client ──────────────────────────────────────────────────────

let aiClient: OpenAI | null = null;

export function getAiConfig(env: NodeJS.ProcessEnv = process.env): {
  apiKey: string;
  baseUrl: string;
  model: string;
  maxTokens: number;
} {
  const deepSeekKey = env.DEEPSEEK_API_KEY?.trim();
  const openAiKey = env.OPENAI_API_KEY?.trim();
  const apiKey = deepSeekKey || openAiKey || "";
  const baseUrl = (
    env.AI_BASE_URL?.trim() ||
    (deepSeekKey ? "https://api.deepseek.com" : "")
  ).replace(/\/+$/, "");
  const model =
    env.AI_MODEL?.trim() ||
    env.DEEPSEEK_MODEL?.trim() ||
    env.OPENAI_MODEL?.trim() ||
    (deepSeekKey ? "deepseek-chat" : "gpt-4o-mini");
  const parsedMaxTokens = Number(env.AI_MAX_TOKENS || env.OPENAI_MAX_TOKENS || 1000);
  const maxTokens =
    Number.isInteger(parsedMaxTokens) && parsedMaxTokens > 0
      ? parsedMaxTokens
      : 1000;
  return { apiKey, baseUrl, model, maxTokens };
}

function getClient(): OpenAI | null {
  const config = getAiConfig();
  if (!config.apiKey) return null;
  if (!aiClient) {
    aiClient = new OpenAI({
      apiKey: config.apiKey,
      ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
    });
  }
  return aiClient;
}

export function isAiConfigured(): boolean {
  return Boolean(getAiConfig().apiKey);
}

// ── System Prompt (Bengali Medical Context) ───────────────────────────────

const SYSTEM_PROMPT = `তুমি MediCostBD-এর AI স্বাস্থ্য সহকারী।
তোমার কাজ বাংলাদেশের রোগীদের বাংলায় সাধারণ স্বাস্থ্য পরামর্শ দেওয়া।

নিয়ম:
- সব উত্তর বাংলায় দাও (প্রয়োজনে ইংরেজি মেডিকেল টার্ম রাখো)
- সংক্ষিপ্ত ও স্পষ্ট পরামর্শ দাও
- সব সময় বলো "এটি সাধারণ তথ্য, চিকিৎসকের পরামর্শ নিন"
- জরুরি লক্ষণে অবিলম্বে হাসপাতালে যেতে বলো
- কোনো prescription বা specific ওষুধ ডোজ সরাসরি দিও না
- JSON ফরম্যাটে উত্তর দাও যখন চাওয়া হবে`;

// ── Helper ────────────────────────────────────────────────────────────────

async function chat(userMessage: string, systemOverride?: string): Promise<string> {
  const client = getClient();
  if (!client) {
    return "AI সেবা এই মুহূর্তে উপলব্ধ নেই। DEEPSEEK_API_KEY সেট করুন।";
  }
  const config = getAiConfig();

  try {
    const completion = await client.chat.completions.create({
      model: config.model,
      max_tokens: config.maxTokens,
      messages: [
        { role: "system", content: systemOverride || SYSTEM_PROMPT },
        { role: "user", content: userMessage },
      ],
    });
    return completion.choices[0]?.message?.content?.trim() || "উত্তর পাওয়া যায়নি।";
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("insufficient_quota") || msg.includes("rate_limit")) {
      return "AI কোটা শেষ। কিছুক্ষণ পরে আবার চেষ্টা করুন।";
    }
    throw new Error(`AI provider error: ${msg}`);
  }
}

// ── 1. Symptom Analysis ───────────────────────────────────────────────────

export interface SymptomAnalysisResult {
  possibleCondition: string;
  advice: string;
  recommendedDept: string;
  suggestedTests: string[];
  emergencySigns: string[];
  estimatedCost: { gov: string; mid: string; prem: string };
  disclaimer: string;
}

export async function analyzeSymptom(symptomText: string): Promise<SymptomAnalysisResult> {
  const prompt = `রোগীর লক্ষণ: "${symptomText}"

নিচের JSON ফরম্যাটে উত্তর দাও (শুধু JSON, আর কিছু না):
{
  "possibleCondition": "সম্ভাব্য রোগের নাম (বাংলা ও ইংরেজি)",
  "advice": "তাৎক্ষণিক করণীয় পরামর্শ",
  "recommendedDept": "কোন বিভাগের ডাক্তার দেখাবেন",
  "suggestedTests": ["টেস্ট ১", "টেস্ট ২"],
  "emergencySigns": ["জরুরি লক্ষণ ১", "জরুরি লক্ষণ ২"],
  "estimatedCost": {
    "gov": "সরকারি হাসপাতালে আনুমানিক খরচ",
    "mid": "প্রাইভেট হাসপাতালে আনুমানিক খরচ",
    "prem": "কর্পোরেট হাসপাতালে আনুমানিক খরচ"
  },
  "disclaimer": "দায়মুক্তি বার্তা"
}`;

  const raw = await chat(prompt);

  try {
    // Extract JSON from markdown code block if present
    const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, raw];
    const jsonStr = jsonMatch[1] ?? raw;
    return JSON.parse(jsonStr.trim()) as SymptomAnalysisResult;
  } catch {
    // Fallback structured response
    return {
      possibleCondition: "বিশ্লেষণ করা যায়নি",
      advice: raw,
      recommendedDept: "Medicine (মেডিসিন)",
      suggestedTests: [],
      emergencySigns: [],
      estimatedCost: {
        gov: "সরকারি হাসপাতালের সেবার তালিকায় খরচ দেখুন",
        mid: "প্রাইভেট হাসপাতালের সেবার তালিকায় খরচ দেখুন",
        prem: "কর্পোরেট হাসপাতালের সেবার তালিকায় খরচ দেখুন",
      },
      disclaimer: "এটি AI-জেনারেটেড তথ্য। অবশ্যই চিকিৎসকের পরামর্শ নিন।",
    };
  }
}

// ── 2. Medicine Info ──────────────────────────────────────────────────────

export interface MedicineInfoResult {
  genericName: string;
  uses: string;
  sideEffects: string[];
  warnings: string[];
  foodInteraction: string;
  dosageNote: string;
  disclaimer: string;
}

export async function getMedicineInfo(medicineName: string, generic: string): Promise<MedicineInfoResult> {
  const prompt = `ওষুধের নাম: "${medicineName}" (Generic: "${generic}")

নিচের JSON ফরম্যাটে ওষুধের তথ্য দাও (বাংলায়, শুধু JSON):
{
  "genericName": "জেনেরিক নাম",
  "uses": "কী কাজে ব্যবহার হয়",
  "sideEffects": ["পার্শ্বপ্রতিক্রিয়া ১", "পার্শ্বপ্রতিক্রিয়া ২"],
  "warnings": ["সতর্কতা ১", "সতর্কতা ২"],
  "foodInteraction": "কোন খাবারের সাথে সমস্যা আছে কিনা",
  "dosageNote": "সাধারণ নোট (ডোজ নির্ধারণ করবেন না)",
  "disclaimer": "চিকিৎসকের পরামর্শ ছাড়া সেবন করবেন না"
}`;

  const raw = await chat(prompt);
  try {
    const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, raw];
    const jsonStr = jsonMatch[1] ?? raw;
    return JSON.parse(jsonStr.trim()) as MedicineInfoResult;
  } catch {
    return {
      genericName: generic,
      uses: raw,
      sideEffects: [],
      warnings: ["চিকিৎসকের পরামর্শ ছাড়া সেবন করবেন না"],
      foodInteraction: "চিকিৎসককে জিজ্ঞেস করুন",
      dosageNote: "ডাক্তারের নির্দেশ মেনে চলুন",
      disclaimer: "এটি সাধারণ তথ্য। বিস্তারিত জানতে চিকিৎসক বা ফার্মাসিস্টের পরামর্শ নিন।",
    };
  }
}

// ── 3. Health Q&A (Chat) ─────────────────────────────────────────────────

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export async function healthChat(
  userMessage: string,
  history: ChatMessage[] = []
): Promise<string> {
  const client = getClient();
  if (!client) return "AI সেবা উপলব্ধ নেই। DEEPSEEK_API_KEY সেট করুন।";

  try {
    const config = getAiConfig();
    const messages: ChatCompletionMessageParam[] = [
      { role: "system", content: SYSTEM_PROMPT },
      ...history.map((m) => ({ role: m.role, content: m.content }) as ChatCompletionMessageParam),
      { role: "user", content: userMessage },
    ];

    const completion = await client.chat.completions.create({
      model: config.model,
      max_tokens: config.maxTokens,
      messages,
    });
    return completion.choices[0]?.message?.content?.trim() || "উত্তর পাওয়া যায়নি।";
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("insufficient_quota") || msg.includes("rate_limit")) {
      return "AI কোটা শেষ। কিছুক্ষণ পরে আবার চেষ্টা করুন।";
    }
    throw new Error(`AI provider error: ${msg}`);
  }
}

// ── 4. Hospital Recommendation ────────────────────────────────────────────

export interface HospitalRecommendation {
  recommendedTier: "gov" | "mid" | "prem";
  reason: string;
  tips: string[];
  estimatedBudget: string;
}

export async function recommendHospitalTier(
  symptoms: string,
  district: string,
  budget?: string
): Promise<HospitalRecommendation> {
  const prompt = `রোগীর তথ্য:
- লক্ষণ: "${symptoms}"
- জেলা: "${district}"
- বাজেট: "${budget || "উল্লেখ নেই"}"

বাংলাদেশে হাসপাতালের ৩টি tier আছে: gov (সরকারি), mid (প্রাইভেট), prem (কর্পোরেট)।

JSON ফরম্যাটে পরামর্শ দাও:
{
  "recommendedTier": "gov" বা "mid" বা "prem",
  "reason": "কেন এই tier বেছে নিচ্ছেন",
  "tips": ["পরামর্শ ১", "পরামর্শ ২"],
  "estimatedBudget": "আনুমানিক মোট খরচ"
}`;

  const raw = await chat(prompt);
  try {
    const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, raw];
    const jsonStr = jsonMatch[1] ?? raw;
    return JSON.parse(jsonStr.trim()) as HospitalRecommendation;
  } catch {
    return {
      recommendedTier: "mid",
      reason: raw,
      tips: ["নিকটস্থ হাসপাতালে যোগাযোগ করুন"],
      estimatedBudget: "হাসপাতালের সেবার তালিকায় প্রকৃত খরচ যাচাই করুন",
    };
  }
}

