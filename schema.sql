-- ============================================================================
-- MediCostBD — MySQL Schema
-- ============================================================================
-- এই ফাইলটি ম্যানুয়ালি ডাটাবেস তৈরি করার জন্য। Hosting panel (cPanel /
-- phpMyAdmin) অথবা mysql CLI থেকে চালান:
--
--   mysql -u root -p < schema.sql
--
-- অথবা phpMyAdmin-এ Import করুন।
--
-- নোট: backend সার্ভার প্রথমবার চালু হলে এই টেবিলগুলো নিজেই
-- CREATE TABLE IF NOT EXISTS দিয়ে তৈরি হয়ে যায় এবং ডাটাবেস খালি থাকলে
-- seed ডাটা auto-insert হয়। তাই এই ফাইল আলাদা করে চালানো বাধ্যতামূলক
-- নয় — শুধু তখনই চালান যখন আপনি নিজে ডাটাবেস আগে থেকে তৈরি রাখতে চান।
-- ============================================================================

CREATE DATABASE IF NOT EXISTS `medicostbd`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `medicostbd`;

-- ── হাসপাতাল ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `hospitals` (
  `id`              INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `tier`            VARCHAR(16)  NOT NULL,
  `name`            VARCHAR(255) NOT NULL,
  `dist`            VARCHAR(100) NOT NULL,
  `type`            VARCHAR(120) NOT NULL,
  `addr`            VARCHAR(300) NOT NULL,
  `cabin`           INT          NOT NULL DEFAULT 0,
  `icu`             INT          DEFAULT 0,
  `nicu`            INT          DEFAULT 0,
  `ccu`             INT          DEFAULT 0,
  `ward`            INT          DEFAULT 0,
  `phone`           VARCHAR(60)  NOT NULL,
  `departments_json` JSON        NULL,
  `services_json`   JSON         NULL,
  `location_json`   JSON         NULL,
  INDEX `idx_hospitals_tier` (`tier`),
  INDEX `idx_hospitals_dist` (`dist`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── ডাক্তার ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `doctors` (
  `id`            INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `hosp_id`       INT          NOT NULL,
  `name`          VARCHAR(200) NOT NULL,
  `deg`           VARCHAR(255) NOT NULL,
  `dept`          VARCHAR(100) NOT NULL,
  `hosp`          VARCHAR(255) NOT NULL,
  `dist`          VARCHAR(100) NOT NULL,
  `visit_time`    VARCHAR(120) NOT NULL,
  `fee`           INT          NOT NULL DEFAULT 0,
  `status`        VARCHAR(50)  NOT NULL DEFAULT 'Active',
  `bmdc_reg`      VARCHAR(50)  NULL,
  `serial_phones` JSON         NULL,
  INDEX `idx_doctors_hosp` (`hosp_id`),
  INDEX `idx_doctors_dept` (`dept`),
  INDEX `idx_doctors_dist` (`dist`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── ওষুধ ও জেনেরিক আইটেম ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `medicines` (
  `id`           INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `name`         VARCHAR(200) NOT NULL,
  `generic_name` VARCHAR(200) NOT NULL,
  `company`      VARCHAR(150) NOT NULL,
  `category`     VARCHAR(120) NOT NULL,
  `unit`         VARCHAR(120) NOT NULL,
  `mrp`          DECIMAL(10, 2) NOT NULL,
  `price`        DECIMAL(10, 2) NOT NULL,
  `icon`         VARCHAR(60)  NOT NULL DEFAULT 'Pill',
  `rx`           TINYINT(1)   NOT NULL DEFAULT 0,
  INDEX `idx_medicines_category` (`category`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── লক্ষণভিত্তিক নলেজ বেস ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `knowledge_base` (
  `symptom_key`          VARCHAR(60) PRIMARY KEY,
  `symptom_text`         TEXT        NOT NULL,
  `condition_name`       VARCHAR(255) NOT NULL,
  `advice`               TEXT        NOT NULL,
  `dept`                 VARCHAR(150) NOT NULL,
  `dept_key`             VARCHAR(80)  NOT NULL,
  `tests_json`           JSON        NOT NULL,
  `emergency_signs_json` JSON        NULL,
  `costs_json`           JSON        NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── খরচের তালিকা (সরকারি / বেসরকারি / প্রিমিয়াম) ───────────────────────
CREATE TABLE IF NOT EXISTS `cost_items` (
  `id`   INT          PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `cat`  VARCHAR(120) NOT NULL,
  `gov`  INT          NOT NULL DEFAULT 0,
  `mid`  INT          NOT NULL DEFAULT 0,
  `prem` INT          NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── ডেলিভারি এরিয়া ও ডেলিভারি চার্জ ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS `delivery_zones` (
  `district` VARCHAR(80) PRIMARY KEY,
  `fee`      INT         NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── ব্যবহারকারী (পাসওয়ার্ড hash + salt সহ) ──────────────────────────────
CREATE TABLE IF NOT EXISTS `users` (
  `id`            VARCHAR(64)  PRIMARY KEY,
  `name`          VARCHAR(120) NOT NULL,
  `phone`         VARCHAR(20)  NOT NULL UNIQUE,
  `district`      VARCHAR(80)  NOT NULL,
  `photo`         LONGTEXT     NULL,
  `setup_done`    TINYINT(1)   DEFAULT 0,
  `info_json`     JSON         NULL,
  `salt`          VARCHAR(128) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `created_at`    VARCHAR(40)  NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── অর্ডার ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `orders` (
  `id`                   VARCHAR(64)  PRIMARY KEY,
  `user_id`              VARCHAR(64)  NOT NULL,
  `order_date`           VARCHAR(40)  NOT NULL,
  `customer_name`        VARCHAR(120) NOT NULL,
  `phone`                VARCHAR(20)  NOT NULL,
  `address`              VARCHAR(300) NOT NULL,
  `district`             VARCHAR(80)  NOT NULL,
  `items_json`           JSON         NOT NULL,
  `subtotal`             INT          NOT NULL,
  `delivery`             INT          NOT NULL,
  `total`                INT          NOT NULL,
  `payment`              VARCHAR(30)  NOT NULL,
  `payment_session_token` VARCHAR(120) NULL,
  `trx_id`               VARCHAR(64)  NULL,
  `sender_bank`          VARCHAR(120) NULL,
  `rx_confirmed`         TINYINT(1)   NOT NULL DEFAULT 0,
  `status`               VARCHAR(30)  NOT NULL DEFAULT 'unpaid',
  `delivery_status`      VARCHAR(20)  NOT NULL DEFAULT 'pending',
  `paid_at`              VARCHAR(40)  NULL,
  INDEX `idx_orders_user`   (`user_id`),
  INDEX `idx_orders_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── অ্যাপয়েন্টমেন্ট ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `appointments` (
  `id`             VARCHAR(64)  PRIMARY KEY,
  `user_id`        VARCHAR(64)  NOT NULL,
  `doctor_id`      INT          NOT NULL,
  `doctor_name`    VARCHAR(200) NOT NULL,
  `doctor_dept`    VARCHAR(100) NOT NULL,
  `hospital_name`  VARCHAR(255) NOT NULL,
  `district`       VARCHAR(80)  NOT NULL,
  `visit_time`     VARCHAR(120) NOT NULL,
  `fee`            INT          NOT NULL,
  `patient_name`   VARCHAR(120) NOT NULL,
  `patient_phone`  VARCHAR(20)  NOT NULL,
  `patient_age`    VARCHAR(20)  NULL,
  `symptoms_note`  VARCHAR(300) NULL,
  `preferred_date` VARCHAR(30)  NOT NULL,
  `serial_token`   VARCHAR(40)  NOT NULL,
  `status`         VARCHAR(30)  NOT NULL DEFAULT 'requested',
  `created_at`     VARCHAR(40)  NOT NULL,
  INDEX `idx_appointments_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── ওষুধের বান্ডেল ও মাসিক SMS রিমাইন্ডার ───────────────────────────────
CREATE TABLE IF NOT EXISTS `bundles` (
  `id`                    VARCHAR(64)  PRIMARY KEY,
  `user_id`               VARCHAR(64)  NOT NULL,
  `phone`                 VARCHAR(20)  NULL,
  `name`                  VARCHAR(120) NOT NULL,
  `items_json`            JSON         NOT NULL,
  `created_at`            VARCHAR(40)  NOT NULL,
  `last_ordered_at`       VARCHAR(40)  NULL,
  `reminder_day`          TINYINT UNSIGNED NULL,
  `last_reminder_sent_for` CHAR(7)     NULL,
  INDEX `idx_bundles_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── প্রেসক্রিপশন যাচাই রেকর্ড ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `rx_verifications` (
  `verification_id`  VARCHAR(64) PRIMARY KEY,
  `user_id`          VARCHAR(64) NULL,
  `medicine_ids_json` JSON       NOT NULL,
  `doctor_name`      VARCHAR(160) NOT NULL,
  `bmdc_reg`         VARCHAR(40)  NOT NULL,
  `rx_date`          VARCHAR(30)  NOT NULL,
  `file_name`        VARCHAR(200) NOT NULL,
  `file_mime`        VARCHAR(80)  NOT NULL,
  `file_size`        INT          NOT NULL,
  `verified_at`      VARCHAR(40)  NOT NULL,
  INDEX `idx_rx_verifications_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── মেডিকেল ভল্ট (ফাইলসহ নথি) ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `documents` (
  `id`         VARCHAR(64) PRIMARY KEY,
  `user_id`    VARCHAR(64) NOT NULL,
  `kind`       VARCHAR(20) NOT NULL,
  `title`      VARCHAR(200) NOT NULL,
  `doc_date`   VARCHAR(30)  NOT NULL,
  `doctor`     VARCHAR(200) NULL,
  `note`       VARCHAR(500) NULL,
  `file_name`  VARCHAR(200) NOT NULL,
  `mime`       VARCHAR(80)  NOT NULL,
  `size`       INT          NOT NULL,
  `data`       MEDIUMBLOB   NOT NULL,
  `created_at` VARCHAR(40)  NOT NULL,
  INDEX `idx_documents_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
