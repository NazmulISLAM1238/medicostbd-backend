/**
 * MediCostBD — Central Database Configuration (MySQL & MongoDB)
 * ==============================================================
 * .env ফাইলে অথবা সরাসরি environment variable-এ আপনার নিজের ভ্যালু
 * (Host, User, Password, URI) বসিয়ে দিলেই পুরো Backend স্বয়ংক্রিয়ভাবে
 * MySQL ও MongoDB-র সাথে কাজ শুরু করবে।
 */

export type DbDriverMode = "auto" | "mysql" | "mongodb" | "hybrid";

export const DB_CONFIG = {
  /**
   * কোন ডাটাবেস ব্যবহার করবেন:
   * - "auto"    : উপলভ্য কনফিগারেশন অনুযায়ী ডাটাবেসে কানেক্ট হবে
   * - "mysql"   : শুধুমাত্র MySQL ব্যবহার করবে
   * - "mongodb" : শুধুমাত্র MongoDB ব্যবহার করবে
   * - "hybrid"  : রিলেশনাল ডাটা MySQL-এ এবং ডকুমেন্ট/ক্যাটালগ MongoDB-তে রাখবে
   */
  driver: (process.env.DB_DRIVER || "auto") as DbDriverMode,

  mysql: {
    url: process.env.MYSQL_URL || "",
    host: process.env.MYSQL_HOST || "",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE || "medicostbd",
    connectionLimit: Number(process.env.MYSQL_POOL_LIMIT || 10),
  },

  mongodb: {
    uri: process.env.MONGODB_URI || "",
    dbName: process.env.MONGODB_DB_NAME || "medicostbd",
  },
};
