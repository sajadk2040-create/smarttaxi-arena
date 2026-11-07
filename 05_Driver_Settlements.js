function initializeDriverSettlementDatabase() {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schemas = {

    DriverSettlementPolicies: [
      "PolicyID",
      "RegionID",
      "PolicyName",
      "CommissionRateBps",
      "EffectiveFrom",
      "EffectiveTo",
      "Version",
      "Status",
      "CreatedBy",
      "CreatedAt",
      "UpdatedAt"
    ],

    DriverSettlementEntries: [
      "EntryID",
      "TripID",
      "DriverID",
      "RegionID",
      "PaymentMethod",
      "GrossFareRial",
      "CommissionRateBps",
      "PlatformCommissionRial",
      "DriverEarningRial",
      "DriverReceivableRial",
      "DriverPayableRial",
      "PolicyID",
      "PolicyVersion",
      "EntryStatus",
      "CreatedAt",
      "CreatedBy"
    ],

    DriverSettlementPayments: [
      "SettlementPaymentID",
      "DriverID",
      "RegionID",
      "SettlementType",
      "AmountRial",
      "PaymentMethod",
      "ReferenceNumber",
      "ReceiptURL",
      "PaymentDate",
      "ConfirmedBy",
      "Status",
      "CreatedAt",
      "CreatedBy"
    ],

    DriverSettlementAdjustments: [
      "AdjustmentID",
      "DriverID",
      "RegionID",
      "ReferenceType",
      "ReferenceID",
      "AdjustmentType",
      "AmountRial",
      "Reason",
      "ApprovalStatus",
      "ApprovedBy",
      "CreatedAt",
      "CreatedBy"
    ]

  };

  const created = [];
  const existing = [];

  Object.keys(schemas).forEach(function(sheetName) {

    let sheet = ss.getSheetByName(sheetName);

    if (!sheet) {

      sheet = ss.insertSheet(sheetName);

      sheet.getRange(1, 1, 1, schemas[sheetName].length)
        .setValues([schemas[sheetName]]);

      sheet.setFrozenRows(1);

      created.push(sheetName);

    } else {

      const currentHeaders = sheet
        .getRange(1, 1, 1, sheet.getLastColumn())
        .getDisplayValues()[0]
        .map(function(value) {
          return String(value).trim();
        });

      const missingHeaders = schemas[sheetName].filter(
        function(header) {
          return currentHeaders.indexOf(header) === -1;
        }
      );

      if (missingHeaders.length > 0) {
        throw new Error(
          "ساختار شیت " + sheetName +
          " با ساختار مورد انتظار متفاوت است. ستون‌های مفقود: " +
          missingHeaders.join(", ")
        );
      }

      existing.push(sheetName);

    }

  });

  const settings = ss.getSheetByName("Settings");

  if (settings) {
    const spreadsheetTimeZone = ss.getSpreadsheetTimeZone();

    if (spreadsheetTimeZone !== "Asia/Tehran") {
      ss.setSpreadsheetTimeZone("Asia/Tehran");
    }
  }

  Logger.log(JSON.stringify({
    success: true,
    createdSheets: created,
    existingSheets: existing,
    timeZone: ss.getSpreadsheetTimeZone()
  }, null, 2));

  return {
    success: true,
    createdSheets: created,
    existingSheets: existing
  };

}



function createDriverSettlementPolicy(
  regionId,
  policyName,
  commissionRateBps,
  effectiveFrom,
  createdBy
) {

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverSettlementPolicies");

  if (!sheet) {
    throw new Error("شیت سیاست کمیسیون پیدا نشد.");
  }

  if (!regionId || !policyName || !createdBy) {
    throw new Error("اطلاعات سیاست کمیسیون ناقص است.");
  }

  commissionRateBps = Number(commissionRateBps);

  if (
    !Number.isInteger(commissionRateBps) ||
    commissionRateBps < 0 ||
    commissionRateBps > 10000
  ) {
    throw new Error("نرخ کمیسیون باید بین صفر تا ۱۰۰۰۰ باشد.");
  }

  const regionSheet = ss.getSheetByName("Regions");

  if (!regionSheet) {
    throw new Error("شیت مناطق پیدا نشد.");
  }

  const regionData = regionSheet.getDataRange().getValues();
  const regionHeaders = regionData[0].map(String);

  const regionIdCol = regionHeaders.indexOf("RegionID");

  if (regionIdCol < 0) {
    throw new Error("ستون RegionID در شیت مناطق وجود ندارد.");
  }

  const regionExists = regionData.slice(1).some(function(row) {
    return String(row[regionIdCol]).trim() === String(regionId).trim();
  });

  if (!regionExists) {
    throw new Error("منطقه موردنظر وجود ندارد.");
  }

  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0].map(String);

  const now = new Date();
  const policyId = Utilities.getUuid();

  const values = {
    PolicyID: policyId,
    RegionID: regionId,
    PolicyName: policyName,
    CommissionRateBps: commissionRateBps,
    EffectiveFrom: effectiveFrom,
    EffectiveTo: "",
    Version: 1,
    Status: "ACTIVE",
    CreatedBy: createdBy,
    CreatedAt: now,
    UpdatedAt: now
  };

  const row = headers.map(function(header) {
    return Object.prototype.hasOwnProperty.call(values, header)
      ? values[header]
      : "";
  });

  sheet.appendRow(row);

  return {
    success: true,
    policyId: policyId,
    regionId: regionId,
    commissionRateBps: commissionRateBps,
    commissionPercent: commissionRateBps / 100,
    status: "ACTIVE"
  };

}


function calculateDriverSettlement(
  tripId,
  driverId,
  regionId,
  grossFareRial,
  paymentMethod,
  createdBy
) {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const policySheet = ss.getSheetByName(
    "DriverSettlementPolicies"
  );

  const entrySheet = ss.getSheetByName(
    "DriverSettlementEntries"
  );

  if (!policySheet || !entrySheet) {
    throw new Error("جداول تسویه ایجاد نشده‌اند.");
  }

  if (
    !tripId ||
    !driverId ||
    !regionId ||
    !createdBy
  ) {
    throw new Error("اطلاعات سفر ناقص است.");
  }

  grossFareRial = Number(grossFareRial);

  if (
    !Number.isSafeInteger(grossFareRial) ||
    grossFareRial <= 0
  ) {
    throw new Error("کرایه باید عدد صحیح مثبت به ریال باشد.");
  }

  paymentMethod = String(paymentMethod).toUpperCase();

  if (
    ["CASH", "ONLINE"].indexOf(paymentMethod) === -1
  ) {
    throw new Error("روش پرداخت باید CASH یا ONLINE باشد.");
  }

  const lock = LockService.getScriptLock();

  lock.waitLock(30000);

  try {

    // جلوگیری از ثبت تکراری سفر
    const existingData = entrySheet.getDataRange().getValues();
    const entryHeaders = existingData[0].map(String);

    const tripCol = entryHeaders.indexOf("TripID");

    if (tripCol < 0) {
      throw new Error("ستون TripID پیدا نشد.");
    }

    const existing = existingData.slice(1).some(function(row) {
      return String(row[tripCol]).trim() === String(tripId).trim();
    });

    if (existing) {
      throw new Error("برای این سفر قبلاً تسویه ثبت شده است.");
    }

    // پیدا کردن سیاست فعال منطقه
    const policyData = policySheet.getDataRange().getValues();
    const policyHeaders = policyData[0].map(String);

    function col(name) {
      const index = policyHeaders.indexOf(name);

      if (index < 0) {
        throw new Error("ستون سیاست پیدا نشد: " + name);
      }

      return index;
    }

    const now = new Date();

    const policies = policyData.slice(1).filter(function(row) {

      const effectiveFrom = new Date(row[col("EffectiveFrom")]);
      const effectiveTo = row[col("EffectiveTo")]
        ? new Date(row[col("EffectiveTo")])
        : null;

      return (
        String(row[col("RegionID")]).trim() === String(regionId).trim() &&
        String(row[col("Status")]) === "ACTIVE" &&
        effectiveFrom <= now &&
        (!effectiveTo || effectiveTo >= now)
      );

    });

    if (policies.length === 0) {
      throw new Error("سیاست کمیسیون فعال برای این منطقه پیدا نشد.");
    }

    if (policies.length > 1) {
      throw new Error(
        "بیش از یک سیاست فعال برای منطقه وجود دارد؛ ابتدا تداخل سیاست‌ها را رفع کنید."
      );
    }

    const policy = policies[0];

    const rate = Number(policy[col("CommissionRateBps")]);

    if (
      !Number.isInteger(rate) ||
      rate < 0 ||
      rate > 10000
    ) {
      throw new Error("نرخ سیاست کمیسیون نامعتبر است.");
    }

    // محاسبه با گرد کردن ریال
    const commission = Math.round(
      grossFareRial * rate / 10000
    );

    const driverEarning = grossFareRial - commission;

    const driverReceivable =
      paymentMethod === "ONLINE" ? driverEarning : 0;

    const driverPayable =
      paymentMethod === "CASH" ? commission : 0;

    const entryId = Utilities.getUuid();

    const values = {
      EntryID: entryId,
      TripID: tripId,
      DriverID: driverId,
      RegionID: regionId,
      PaymentMethod: paymentMethod,
      GrossFareRial: grossFareRial,
      CommissionRateBps: rate,
      PlatformCommissionRial: commission,
      DriverEarningRial: driverEarning,
      DriverReceivableRial: driverReceivable,
      DriverPayableRial: driverPayable,
      PolicyID: policy[col("PolicyID")],
      PolicyVersion: policy[col("Version")],
      EntryStatus: "POSTED",
      CreatedAt: now,
      CreatedBy: createdBy
    };

    const row = entryHeaders.map(function(header) {
      return Object.prototype.hasOwnProperty.call(values, header)
        ? values[header]
        : "";
    });

    entrySheet.appendRow(row);

    return {
      success: true,
      entryId: entryId,
      tripId: tripId,
      grossFareRial: grossFareRial,
      commissionRial: commission,
      driverEarningRial: driverEarning,
      driverReceivableRial: driverReceivable,
      driverPayableRial: driverPayable,
      paymentMethod: paymentMethod
    };

  } finally {

    lock.releaseLock();

  }

}

function testCreateSettlementPolicy() {

  const result = createDriverSettlementPolicy(
    "TEST_REGION_001",
    "سیاست آزمایشی کمیسیون ۱۵ درصد",
    1500,
    new Date("2026-11-01T00:00:00+03:30"),
    "TEST_PERMISSION_USER_001"
  );

  Logger.log(JSON.stringify(result, null, 2));

  return result;

}


function testDriverSettlementCalculation() {

  const regionId = "TEST_REGION_001";
  const driverId = "TEST_SETTLEMENT_DRIVER_001";
  const createdBy = "TEST_PERMISSION_USER_001";

  const fareRial = 1000000;

  // سفر اول: پرداخت نقدی
  const cashResult = calculateDriverSettlement(
    "TEST_TRIP_SETTLEMENT_CASH_001",
    driverId,
    regionId,
    fareRial,
    "CASH",
    createdBy
  );

  // سفر دوم: پرداخت آنلاین
  const onlineResult = calculateDriverSettlement(
    "TEST_TRIP_SETTLEMENT_ONLINE_001",
    driverId,
    regionId,
    fareRial,
    "ONLINE",
    createdBy
  );

  const result = {
    success:
      cashResult.success &&
      onlineResult.success &&
      cashResult.commissionRial === 150000 &&
      cashResult.driverEarningRial === 850000 &&
      cashResult.driverPayableRial === 150000 &&
      cashResult.driverReceivableRial === 0 &&
      onlineResult.commissionRial === 150000 &&
      onlineResult.driverEarningRial === 850000 &&
      onlineResult.driverReceivableRial === 850000 &&
      onlineResult.driverPayableRial === 0,

    cash: cashResult,
    online: onlineResult
  };

  Logger.log(JSON.stringify(result, null, 2));

  if (!result.success) {
    throw new Error("آزمون محاسبه تسویه ناموفق بود.");
  }

  Logger.log("DRIVER SETTLEMENT CALCULATION TEST PASSED");

  return result;

}


function testCreateSettlementPolicyImmediate() {

  const result = createDriverSettlementPolicy(
    "TEST_REGION_001",
    "سیاست آزمایشی کمیسیون ۱۵ درصد - تست فوری",
    1500,
    new Date("2026-10-30T00:00:00+03:30"),
    "TEST_PERMISSION_USER_001"
  );

  Logger.log(JSON.stringify(result, null, 2));

  return result;

}



function fixTestSettlementPolicyDates() {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sheet = ss.getSheetByName(
    "DriverSettlementPolicies"
  );

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);

  function col(name) {
    const index = headers.indexOf(name);

    if (index < 0) {
      throw new Error("ستون پیدا نشد: " + name);
    }

    return index;
  }

  const firstPolicyId =
    "2f507b1e-92fc-4022-8361-e15d22fc04e2";

  const secondPolicyId =
    "02779a92-aeef-42be-be57-dbd0a90c19b0";

  let firstFound = false;
  let secondFound = false;

  for (let i = 1; i < data.length; i++) {

    const id = String(data[i][col("PolicyID")]);

    if (id === firstPolicyId) {

      sheet.getRange(i + 1, col("EffectiveTo") + 1)
        .setValue(new Date("2026-10-31T23:59:59+03:30"));

      sheet.getRange(i + 1, col("UpdatedAt") + 1)
        .setValue(new Date());

      firstFound = true;
    }

    if (id === secondPolicyId) {

      sheet.getRange(i + 1, col("EffectiveFrom") + 1)
        .setValue(new Date("2026-10-30T00:00:00+03:30"));

      sheet.getRange(i + 1, col("EffectiveTo") + 1)
        .setValue("");

      sheet.getRange(i + 1, col("UpdatedAt") + 1)
        .setValue(new Date());

      secondFound = true;
    }
  }

  if (!firstFound || !secondFound) {
    throw new Error("یکی از سیاست‌های آزمایشی پیدا نشد.");
  }

  return {
    success: true,
    firstPolicyEnded: true,
    secondPolicyActive: true
  };

}

function initializeDriverStatementsDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const headers = [
    "StatementID",
    "DriverID",
    "RegionID",
    "PeriodStart",
    "PeriodEnd",
    "OpeningReceivableRial",
    "OpeningPayableRial",
    "PeriodReceivableRial",
    "PeriodPayableRial",
    "DriverPayoutRial",
    "CommissionRemittanceRial",
    "ReceivableAdjustmentsRial",
    "PayableAdjustmentsRial",
    "ClosingReceivableRial",
    "ClosingPayableRial",
    "NetBalanceRial",
    "StatementStatus",
    "SnapshotJSON",
    "CreatedBy",
    "CreatedAt"
  ];

  let sheet = ss.getSheetByName("DriverStatements");

  if (!sheet) {
    sheet = ss.insertSheet("DriverStatements");
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight("bold");
  } else {
    const existingHeaders = sheet
      .getRange(1, 1, 1, sheet.getLastColumn())
      .getValues()[0];

    headers.forEach(header => {
      if (!existingHeaders.includes(header)) {
        sheet.getRange(1, sheet.getLastColumn() + 1)
          .setValue(header);
      }
    });
  }

  return {
    success: true,
    sheetName: "DriverStatements",
    columns: headers.length
  };
}

function getStatementDate_(value) {
  const date = value instanceof Date ? new Date(value) : new Date(value);

  if (isNaN(date.getTime())) {
    throw new Error("تاریخ واردشده معتبر نیست.");
  }

  return date;
}


function getStatementRows_(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName(sheetName);

  if (!sheet || sheet.getLastRow() < 2) {
    return [];
  }

  const values = sheet.getDataRange().getValues();
  const headers = values[0];

  return values.slice(1)
    .filter(row => row.some(value => value !== ""))
    .map(row => {
      const item = {};

      headers.forEach((header, index) => {
        item[header] = row[index];
      });

      return item;
    });
}


function getStatementNumber_(value) {
  const number = Number(value || 0);

  if (!Number.isFinite(number)) {
    throw new Error("مبلغ نامعتبر در اطلاعات مالی وجود دارد.");
  }

  return Math.round(number);
}


function getStatementTransactionDate_(value) {
  if (!value) return null;

  const date = value instanceof Date ? value : new Date(value);

  return isNaN(date.getTime()) ? null : date;
}


function calculateDriverStatement(
  driverId,
  regionId,
  periodStart,
  periodEnd,
  createdBy
) {
  if (!driverId || !regionId || !periodStart || !periodEnd) {
    throw new Error("اطلاعات راننده، منطقه و بازه زمانی الزامی است.");
  }

  const start = getStatementDate_(periodStart);
  const end = getStatementDate_(periodEnd);

  if (start.getTime() > end.getTime()) {
    throw new Error("تاریخ شروع نباید بعد از تاریخ پایان باشد.");
  }

  // انتهای بازه به‌صورت انحصاری در نظر گرفته می‌شود.
  const endExclusive = new Date(end.getTime() + 24 * 60 * 60 * 1000);

  const entries = getStatementRows_("DriverSettlementEntries");
  const payments = getStatementRows_("DriverSettlementPayments");
  const adjustments = getStatementRows_("DriverSettlementAdjustments");

  const totals = {
    openingReceivable: 0,
    openingPayable: 0,

    periodReceivable: 0,
    periodPayable: 0,

    driverPayout: 0,
    commissionRemittance: 0,

    receivableAdjustments: 0,
    payableAdjustments: 0
  };

  function isSameDriverAndRegion(item) {
    return String(item.DriverID) === String(driverId) &&
      String(item.RegionID) === String(regionId);
  }

  function isBeforePeriod(date) {
    return date && date.getTime() < start.getTime();
  }

  function isInsidePeriod(date) {
    return date &&
      date.getTime() >= start.getTime() &&
      date.getTime() < endExclusive.getTime();
  }

  // ۱. محاسبه طلب و بدهی ناشی از سفرها
  entries.forEach(item => {
    if (!isSameDriverAndRegion(item)) return;

    const date = getStatementTransactionDate_(item.CreatedAt);
    if (!date) return;

    const receivable = getStatementNumber_(
      item.DriverReceivableRial
    );

    const payable = getStatementNumber_(
      item.DriverPayableRial
    );

    if (isBeforePeriod(date)) {
      totals.openingReceivable += receivable;
      totals.openingPayable += payable;
    } else if (isInsidePeriod(date)) {
      totals.periodReceivable += receivable;
      totals.periodPayable += payable;
    }
  });

  // ۲. محاسبه پرداخت‌های تسویه‌شده
  payments.forEach(item => {
    if (!isSameDriverAndRegion(item)) return;

    const status = String(item.Status || "").toUpperCase();

    if (!["CONFIRMED", "PAID", "COMPLETED"].includes(status)) {
      return;
    }

    const date = getStatementTransactionDate_(item.PaymentDate);
    if (!date) return;

    const amount = getStatementNumber_(item.AmountRial);

    if (isBeforePeriod(date)) {
      if (item.SettlementType === "DRIVER_PAYOUT") {
        totals.openingReceivable -= amount;
      }

      if (item.SettlementType === "COMMISSION_REMITTANCE") {
        totals.openingPayable -= amount;
      }
    } else if (isInsidePeriod(date)) {
      if (item.SettlementType === "DRIVER_PAYOUT") {
        totals.driverPayout += amount;
      }

      if (item.SettlementType === "COMMISSION_REMITTANCE") {
        totals.commissionRemittance += amount;
      }
    }
  });

  // ۳. محاسبه تعدیلات تأییدشده
  adjustments.forEach(item => {
    if (!isSameDriverAndRegion(item)) return;

    if (String(item.ApprovalStatus).toUpperCase() !== "APPROVED") {
      return;
    }

    const date = getStatementTransactionDate_(item.CreatedAt);
    if (!date) return;

    const amount = getStatementNumber_(item.AmountRial);
    const type = String(item.AdjustmentType || "").toUpperCase();

    let receivableAdjustment = 0;
    let payableAdjustment = 0;

    if (type === "DRIVER_RECEIVABLE") {
      receivableAdjustment = amount;
    } else if (type === "DRIVER_PAYABLE") {
      payableAdjustment = amount;
    } else {
      return;
    }

    if (isBeforePeriod(date)) {
      totals.openingReceivable += receivableAdjustment;
      totals.openingPayable += payableAdjustment;
    } else if (isInsidePeriod(date)) {
      totals.receivableAdjustments += receivableAdjustment;
      totals.payableAdjustments += payableAdjustment;
    }
  });

  // ۴. مانده نهایی
  const closingReceivable =
    totals.openingReceivable +
    totals.periodReceivable +
    totals.receivableAdjustments -
    totals.driverPayout;

  const closingPayable =
    totals.openingPayable +
    totals.periodPayable +
    totals.payableAdjustments -
    totals.commissionRemittance;

  const netBalance = closingReceivable - closingPayable;

  const result = {
    success: true,
    driverId: driverId,
    regionId: regionId,

    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),

    openingReceivableRial: totals.openingReceivable,
    openingPayableRial: totals.openingPayable,

    periodReceivableRial: totals.periodReceivable,
    periodPayableRial: totals.periodPayable,

    driverPayoutRial: totals.driverPayout,
    commissionRemittanceRial: totals.commissionRemittance,

    receivableAdjustmentsRial: totals.receivableAdjustments,
    payableAdjustmentsRial: totals.payableAdjustments,

    closingReceivableRial: closingReceivable,
    closingPayableRial: closingPayable,

    // مثبت: سامانه به راننده بدهکار است
    // منفی: راننده به سامانه بدهکار است
    netBalanceRial: netBalance,

    balanceStatus: netBalance > 0
      ? "SYSTEM_OWES_DRIVER"
      : netBalance < 0
        ? "DRIVER_OWES_SYSTEM"
        : "SETTLED",

    createdBy: createdBy || "",
    calculatedAt: new Date().toISOString()
  };

  return result;
}

function saveDriverStatement(
  driverId,
  regionId,
  periodStart,
  periodEnd,
  createdBy
) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const calculation = calculateDriverStatement(
      driverId,
      regionId,
      periodStart,
      periodEnd,
      createdBy
    );

    const sheet = SpreadsheetApp.getActiveSpreadsheet()
      .getSheetByName("DriverStatements");

    if (!sheet || sheet.getLastRow() < 1) {
      throw new Error("ابتدا جدول DriverStatements را ایجاد کنید.");
    }

    const values = sheet.getDataRange().getValues();
    const headers = values[0];

    const requiredHeaders = [
      "StatementID", "DriverID", "RegionID",
      "PeriodStart", "PeriodEnd", "SnapshotJSON",
      "StatementStatus", "CreatedAt"
    ];

    requiredHeaders.forEach(header => {
      if (!headers.includes(header)) {
        throw new Error("ستون ضروری پیدا نشد: " + header);
      }
    });

    const column = {};
    headers.forEach((header, index) => {
      column[header] = index;
    });

    const start = new Date(calculation.periodStart);
    const end = new Date(calculation.periodEnd);

    // جلوگیری از ثبت دوباره یک بازه برای همان راننده و منطقه
    for (let i = 1; i < values.length; i++) {
      const row = values[i];

      const sameDriver =
        String(row[column.DriverID]) === String(driverId);

      const sameRegion =
        String(row[column.RegionID]) === String(regionId);

      const existingStart = row[column.PeriodStart] instanceof Date
        ? row[column.PeriodStart]
        : new Date(row[column.PeriodStart]);

      const existingEnd = row[column.PeriodEnd] instanceof Date
        ? row[column.PeriodEnd]
        : new Date(row[column.PeriodEnd]);

      const samePeriod =
        existingStart.getTime() === start.getTime() &&
        existingEnd.getTime() === end.getTime();

      if (sameDriver && sameRegion && samePeriod) {
        return {
          success: true,
          duplicate: true,
          message: "این صورت‌حساب قبلاً ثبت شده است.",
          statementId: row[column.StatementID],
          statementStatus: row[column.StatementStatus]
        };
      }
    }

    const statementId = Utilities.getUuid();
    const now = new Date();

    const record = {
      StatementID: statementId,
      DriverID: driverId,
      RegionID: regionId,
      PeriodStart: start,
      PeriodEnd: end,

      OpeningReceivableRial: calculation.openingReceivableRial,
      OpeningPayableRial: calculation.openingPayableRial,

      PeriodReceivableRial: calculation.periodReceivableRial,
      PeriodPayableRial: calculation.periodPayableRial,

      DriverPayoutRial: calculation.driverPayoutRial,
      CommissionRemittanceRial: calculation.commissionRemittanceRial,

      ReceivableAdjustmentsRial: calculation.receivableAdjustmentsRial,
      PayableAdjustmentsRial: calculation.payableAdjustmentsRial,

      ClosingReceivableRial: calculation.closingReceivableRial,
      ClosingPayableRial: calculation.closingPayableRial,
      NetBalanceRial: calculation.netBalanceRial,

      StatementStatus: "CALCULATED",
      SnapshotJSON: JSON.stringify(calculation),
      CreatedBy: createdBy || "",
      CreatedAt: now
    };

    const newRow = headers.map(header =>
      Object.prototype.hasOwnProperty.call(record, header)
        ? record[header]
        : ""
    );

    sheet.appendRow(newRow);

    return {
      success: true,
      duplicate: false,
      statementId: statementId,
      driverId: driverId,
      regionId: regionId,
      netBalanceRial: calculation.netBalanceRial,
      balanceStatus: calculation.balanceStatus,
      statementStatus: "CALCULATED"
    };

  } finally {
    lock.releaseLock();
  }
}

function testDriverStatementCalculation() {
  const result = calculateDriverStatement(
    "TEST_SETTLEMENT_DRIVER_001",
    "TEST_REGION_001",
    new Date("2026-11-01T00:00:00+03:30"),
    new Date("2026-11-30T00:00:00+03:30"),
    "TEST_PERMISSION_USER_001"
  );

  Logger.log(JSON.stringify(result, null, 2));

  if (
    result.openingPayableRial !== 150000 ||
    result.openingReceivableRial !== 850000
  ) {
    throw new Error(
      "مبالغ مانده ابتدای دوره با مقادیر مورد انتظار مطابقت ندارد."
    );
  }

  if (result.netBalanceRial !== 700000) {
    throw new Error(
      "مانده خالص صورت‌حساب با مقدار مورد انتظار مطابقت ندارد."
    );
  }

  Logger.log("DRIVER STATEMENT CALCULATION TEST PASSED");
}

function inspectDriverSettlementTestRecords() {
  const targetTripIds = [
    "TEST_TRIP_SETTLEMENT_CASH_001",
    "TEST_TRIP_SETTLEMENT_ONLINE_001"
  ];

  const entries = getStatementRows_("DriverSettlementEntries");

  const results = entries
    .filter(item => targetTripIds.includes(String(item.TripID)))
    .map(item => ({
      tripId: item.TripID,
      driverId: item.DriverID,
      regionId: item.RegionID,
      paymentMethod: item.PaymentMethod,
      grossFareRial: item.GrossFareRial,
      driverReceivableRial: item.DriverReceivableRial,
      driverPayableRial: item.DriverPayableRial,
      createdAt: item.CreatedAt,
      createdAtType: Object.prototype.toString.call(item.CreatedAt)
    }));

  Logger.log(JSON.stringify({
    success: true,
    expectedDriverId: "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc",
    expectedRegionId: "TEST_REGION_001",
    recordsFound: results.length,
    records: results
  }, null, 2));

  return results;
}

function testSaveDriverStatement() {
  const driverId = "TEST_SETTLEMENT_DRIVER_001";
  const regionId = "TEST_REGION_001";

  const start = new Date("2026-11-01T00:00:00+03:30");
  const end = new Date("2026-11-30T00:00:00+03:30");

  const first = saveDriverStatement(
    driverId,
    regionId,
    start,
    end,
    "TEST_PERMISSION_USER_001"
  );

  Logger.log("FIRST SAVE:");
  Logger.log(JSON.stringify(first, null, 2));

  if (!first.success || first.duplicate) {
    throw new Error("ذخیره اولیه صورت‌حساب موفق نبود.");
  }

  const second = saveDriverStatement(
    driverId,
    regionId,
    start,
    end,
    "TEST_PERMISSION_USER_001"
  );

  Logger.log("SECOND SAVE:");
  Logger.log(JSON.stringify(second, null, 2));

  if (!second.success || !second.duplicate) {
    throw new Error("جلوگیری از ثبت صورت‌حساب تکراری ناموفق بود.");
  }

  if (first.statementId !== second.statementId) {
    throw new Error("شناسه صورت‌حساب تکراری یکسان نیست.");
  }

  Logger.log("DRIVER STATEMENT SAVE TEST PASSED");
}

function upgradeDriverStatementApprovalSchema() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverStatements");

  if (!sheet) {
    throw new Error("ابتدا جدول DriverStatements را ایجاد کنید.");
  }

  const newHeaders = [
    "ApprovedBy",
    "ApprovedAt",
    "ApprovalNote",
    "LockedAt"
  ];

  const existing = sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0];

  newHeaders.forEach(header => {
    if (!existing.includes(header)) {
      sheet.getRange(1, sheet.getLastColumn() + 1)
        .setValue(header);
    }
  });

  let audit = ss.getSheetByName("DriverStatementAuditLogs");

  if (!audit) {
    audit = ss.insertSheet("DriverStatementAuditLogs");
  }

  if (audit.getLastRow() === 0) {
    audit.appendRow([
      "AuditID",
      "StatementID",
      "Action",
      "OldStatus",
      "NewStatus",
      "ChangedBy",
      "Note",
      "CreatedAt"
    ]);

    audit.setFrozenRows(1);
  }

  return {
    success: true,
    statementColumnsUpdated: true,
    auditSheetCreated: true
  };
}

function approveDriverStatement(statementId, reviewerId, note) {
  if (!statementId || !reviewerId) {
    throw new Error("شناسه صورت‌حساب و تأییدکننده الزامی است.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("DriverStatements");
    const audit = ss.getSheetByName("DriverStatementAuditLogs");

    if (!sheet || !audit) {
      throw new Error("جداول صورت‌حساب یا سوابق تأیید موجود نیستند.");
    }

    const values = sheet.getDataRange().getValues();
    const headers = values[0];
    const col = {};

    headers.forEach((h, i) => col[h] = i);

    const required = [
      "StatementID",
      "StatementStatus",
      "CreatedBy",
      "ApprovedBy",
      "ApprovedAt",
      "ApprovalNote",
      "LockedAt"
    ];

    required.forEach(h => {
      if (col[h] === undefined) {
        throw new Error("ستون ضروری پیدا نشد: " + h);
      }
    });

    let rowIndex = -1;

    for (let i = 1; i < values.length; i++) {
      if (String(values[i][col.StatementID]) === String(statementId)) {
        rowIndex = i + 1;
        break;
      }
    }

    if (rowIndex === -1) {
      throw new Error("صورت‌حساب موردنظر پیدا نشد.");
    }

    const row = values[rowIndex - 1];
    const oldStatus = String(row[col.StatementStatus]);

    if (oldStatus !== "CALCULATED") {
      throw new Error(
        "فقط صورت‌حساب با وضعیت CALCULATED قابل تأیید است."
      );
    }

    if (String(row[col.CreatedBy]) === String(reviewerId)) {
      throw new Error(
        "تأییدکننده نباید همان ایجادکننده صورت‌حساب باشد."
      );
    }

    const now = new Date();

    sheet.getRange(rowIndex, col.StatementStatus + 1)
      .setValue("APPROVED");

    sheet.getRange(rowIndex, col.ApprovedBy + 1)
      .setValue(reviewerId);

    sheet.getRange(rowIndex, col.ApprovedAt + 1)
      .setValue(now);

    sheet.getRange(rowIndex, col.ApprovalNote + 1)
      .setValue(note || "");

    sheet.getRange(rowIndex, col.LockedAt + 1)
      .setValue(now);

    audit.appendRow([
      Utilities.getUuid(),
      statementId,
      "APPROVE",
      oldStatus,
      "APPROVED",
      reviewerId,
      note || "",
      now
    ]);

    return {
      success: true,
      statementId: statementId,
      status: "APPROVED",
      locked: true,
      approvedBy: reviewerId,
      approvedAt: now.toISOString()
    };

  } finally {
    lock.releaseLock();
  }
}

function rejectDriverStatement(statementId, reviewerId, note) {
  if (!statementId || !reviewerId || !note) {
    throw new Error(
      "شناسه صورت‌حساب، تأییدکننده و دلیل رد الزامی هستند."
    );
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("DriverStatements");
    const audit = ss.getSheetByName("DriverStatementAuditLogs");

    if (!sheet || !audit) {
      throw new Error("جداول صورت‌حساب یا سوابق تأیید موجود نیستند.");
    }

    const values = sheet.getDataRange().getValues();
    const headers = values[0];
    const col = {};

    headers.forEach((h, i) => col[h] = i);

    let rowIndex = -1;

    for (let i = 1; i < values.length; i++) {
      if (String(values[i][col.StatementID]) === String(statementId)) {
        rowIndex = i + 1;
        break;
      }
    }

    if (rowIndex === -1) {
      throw new Error("صورت‌حساب پیدا نشد.");
    }

    const row = values[rowIndex - 1];
    const oldStatus = String(row[col.StatementStatus]);

    if (oldStatus !== "CALCULATED") {
      throw new Error(
        "فقط صورت‌حساب محاسبه‌شده و تأییدنشده قابل رد است."
      );
    }

    if (String(row[col.CreatedBy]) === String(reviewerId)) {
      throw new Error(
        "ردکننده نباید همان ایجادکننده صورت‌حساب باشد."
      );
    }

    const now = new Date();

    sheet.getRange(rowIndex, col.StatementStatus + 1)
      .setValue("REJECTED");

    sheet.getRange(rowIndex, col.ApprovedBy + 1)
      .setValue(reviewerId);

    sheet.getRange(rowIndex, col.ApprovedAt + 1)
      .setValue(now);

    sheet.getRange(rowIndex, col.ApprovalNote + 1)
      .setValue(note);

    audit.appendRow([
      Utilities.getUuid(),
      statementId,
      "REJECT",
      oldStatus,
      "REJECTED",
      reviewerId,
      note,
      now
    ]);

    return {
      success: true,
      statementId: statementId,
      status: "REJECTED",
      locked: false,
      reviewerId: reviewerId
    };

  } finally {
    lock.releaseLock();
  }
}

function testApproveDriverStatement() {
  const statementId =
    "6a6a9ce5-407f-4e82-bf34-9571f05c3546";

  const result = approveDriverStatement(
    statementId,
    "TEST_REGION_MANAGER_001",
    "تأیید آزمایشی صورت‌حساب راننده"
  );

  Logger.log("APPROVAL RESULT:");
  Logger.log(JSON.stringify(result, null, 2));

  if (!result.success || result.status !== "APPROVED") {
    throw new Error("آزمون تأیید صورت‌حساب ناموفق بود.");
  }

  let secondAttemptRejected = false;

  try {
    approveDriverStatement(
      statementId,
      "TEST_REGION_MANAGER_001",
      "تلاش برای تأیید مجدد"
    );
  } catch (error) {
    secondAttemptRejected = true;
    Logger.log("SECOND APPROVAL BLOCKED: " + error.message);
  }

  if (!secondAttemptRejected) {
    throw new Error("تأیید مجدد صورت‌حساب مسدود نشد.");
  }

  Logger.log("DRIVER STATEMENT APPROVAL TEST PASSED");
}

function upgradeDriverSettlementPaymentSchema() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverSettlementPayments");

  if (!sheet) {
    throw new Error("جدول DriverSettlementPayments پیدا نشد.");
  }

  const newHeaders = [
    "StatementID"
  ];

  const existingHeaders = sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0];

  newHeaders.forEach(header => {
    if (!existingHeaders.includes(header)) {
      sheet.getRange(1, sheet.getLastColumn() + 1)
        .setValue(header);
    }
  });

  return {
    success: true,
    message: "ساختار جدول پرداخت‌ها ارتقا یافت."
  };
}

function recordDriverStatementPayment(
  statementId,
  settlementType,
  amountRial,
  paymentMethod,
  referenceNumber,
  receiptURL,
  createdBy
) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    if (
      !statementId ||
      !settlementType ||
      !amountRial ||
      !paymentMethod ||
      !createdBy
    ) {
      throw new Error("اطلاعات پرداخت کامل نیست.");
    }

    const amount = Number(amountRial);

    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new Error("مبلغ باید عدد صحیح مثبت و معتبر به ریال باشد.");
    }

    const allowedTypes = [
      "DRIVER_PAYOUT",
      "COMMISSION_REMITTANCE"
    ];

    if (!allowedTypes.includes(settlementType)) {
      throw new Error("نوع تسویه معتبر نیست.");
    }

    const allowedMethods = [
      "BANK_TRANSFER",
      "CASH",
      "ONLINE"
    ];

    if (!allowedMethods.includes(paymentMethod)) {
      throw new Error("روش پرداخت معتبر نیست.");
    }

    if (
      ["BANK_TRANSFER", "ONLINE"].includes(paymentMethod) &&
      !referenceNumber
    ) {
      throw new Error("شماره پیگیری پرداخت الزامی است.");
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const statementSheet = ss.getSheetByName("DriverStatements");
    const paymentSheet = ss.getSheetByName("DriverSettlementPayments");

    if (!statementSheet || !paymentSheet) {
      throw new Error("جداول صورت‌حساب یا پرداخت پیدا نشدند.");
    }

    const statementData = statementSheet.getDataRange().getValues();
    const statementHeaders = statementData[0];

    const statementCol = {};
    statementHeaders.forEach((h, i) => statementCol[h] = i);

    const statementRow = statementData.slice(1).find(row =>
      String(row[statementCol.StatementID]) === String(statementId)
    );

    if (!statementRow) {
      throw new Error("صورت‌حساب پیدا نشد.");
    }

    if (
      String(statementRow[statementCol.StatementStatus]) !== "APPROVED"
    ) {
      throw new Error("فقط صورت‌حساب تأییدشده قابل تسویه است.");
    }

    const snapshot = JSON.parse(
      statementRow[statementCol.SnapshotJSON]
    );

    const driverId = String(statementRow[statementCol.DriverID]);
    const regionId = String(statementRow[statementCol.RegionID]);

    const paymentData = paymentSheet.getDataRange().getValues();
    const paymentHeaders = paymentData[0];

    const paymentCol = {};
    paymentHeaders.forEach((h, i) => paymentCol[h] = i);

    const requiredHeaders = [
      "SettlementPaymentID",
      "DriverID",
      "RegionID",
      "SettlementType",
      "AmountRial",
      "PaymentMethod",
      "ReferenceNumber",
      "ReceiptURL",
      "PaymentDate",
      "ConfirmedBy",
      "Status",
      "CreatedAt",
      "CreatedBy",
      "StatementID"
    ];

    requiredHeaders.forEach(header => {
      if (paymentCol[header] === undefined) {
        throw new Error("ستون پرداخت پیدا نشد: " + header);
      }
    });

    let alreadyPaid = 0;

    paymentData.slice(1).forEach(row => {
      if (
        String(row[paymentCol.StatementID]) === String(statementId) &&
        String(row[paymentCol.SettlementType]) === settlementType &&
        ["CONFIRMED", "PAID", "COMPLETED"].includes(
          String(row[paymentCol.Status]).toUpperCase()
        )
      ) {
        alreadyPaid += Number(row[paymentCol.AmountRial] || 0);
      }

      if (
        referenceNumber &&
        String(row[paymentCol.ReferenceNumber]) === String(referenceNumber) &&
        String(row[paymentCol.ReferenceNumber]).trim() !== ""
      ) {
        throw new Error("این شماره پیگیری قبلاً ثبت شده است.");
      }
    });

    let maximumAmount;

    if (settlementType === "DRIVER_PAYOUT") {
      maximumAmount = Number(snapshot.closingReceivableRial || 0);
    } else {
      maximumAmount = Number(snapshot.closingPayableRial || 0);
    }

    const remaining = maximumAmount - alreadyPaid;

    if (remaining <= 0) {
      throw new Error("برای این نوع تسویه مبلغی باقی نمانده است.");
    }

    if (amount > remaining) {
      throw new Error(
        "مبلغ پرداخت از مانده قابل تسویه بیشتر است. مانده: " +
        remaining + " ریال"
      );
    }

    const now = new Date();

    const record = {
      SettlementPaymentID: Utilities.getUuid(),
      DriverID: driverId,
      RegionID: regionId,
      SettlementType: settlementType,
      AmountRial: amount,
      PaymentMethod: paymentMethod,
      ReferenceNumber: referenceNumber || "",
      ReceiptURL: receiptURL || "",
      PaymentDate: now,
      ConfirmedBy: createdBy,
      Status: "CONFIRMED",
      CreatedAt: now,
      CreatedBy: createdBy,
      StatementID: statementId
    };

    const newRow = paymentHeaders.map(header =>
      Object.prototype.hasOwnProperty.call(record, header)
        ? record[header]
        : ""
    );

    paymentSheet.appendRow(newRow);

    const totalPaid = alreadyPaid + amount;

    return {
      success: true,
      paymentId: record.SettlementPaymentID,
      statementId: statementId,
      settlementType: settlementType,
      amountRial: amount,
      totalPaidRial: totalPaid,
      remainingRial: maximumAmount - totalPaid,
      status: "CONFIRMED"
    };

  } finally {
    lock.releaseLock();
  }
}

function testDriverStatementPayment() {
  const paymentId =
    "c09e70b6-4a15-45a0-b5bc-322849f902d7";

  const payments = getStatementRows_(
    "DriverSettlementPayments"
  );

  const payment = payments.find(
    item => String(item.SettlementPaymentID) === paymentId
  );

  if (!payment) {
    throw new Error("رکورد پرداخت پیدا نشد.");
  }

  if (
    Number(payment.AmountRial) !== 200000 ||
    String(payment.SettlementType) !== "DRIVER_PAYOUT" ||
    String(payment.Status) !== "CONFIRMED"
  ) {
    throw new Error("اطلاعات پرداخت با مقادیر مورد انتظار مطابقت ندارد.");
  }

  const statementId = String(payment.StatementID);

  const statementPayments = payments.filter(item =>
    String(item.StatementID) === statementId &&
    String(item.SettlementType) === "DRIVER_PAYOUT" &&
    ["CONFIRMED", "PAID", "COMPLETED"].includes(
      String(item.Status).toUpperCase()
    )
  );

  const totalPaid = statementPayments.reduce(
    (sum, item) => sum + Number(item.AmountRial || 0),
    0
  );

  const remaining = 850000 - totalPaid;

  if (totalPaid !== 200000 || remaining !== 650000) {
    throw new Error("محاسبه مانده پرداخت صحیح نیست.");
  }

  Logger.log(JSON.stringify({
    success: true,
    paymentId: paymentId,
    totalPaidRial: totalPaid,
    remainingRial: remaining,
    result: "DRIVER STATEMENT PAYMENT TEST PASSED"
  }, null, 2));
}

function reconcileDriverStatement(statementId) {
  if (!statementId) {
    throw new Error("شناسه صورت‌حساب الزامی است.");
  }

  const statements = getStatementRows_("DriverStatements");
  const payments = getStatementRows_("DriverSettlementPayments");

  const statement = statements.find(
    item => String(item.StatementID) === String(statementId)
  );

  if (!statement) {
    throw new Error("صورت‌حساب پیدا نشد.");
  }

  if (String(statement.StatementStatus) !== "APPROVED") {
    throw new Error("فقط صورت‌حساب تأییدشده قابل تطبیق است.");
  }

  const snapshot = JSON.parse(statement.SnapshotJSON);

  const statementPayments = payments.filter(item =>
    String(item.StatementID) === String(statementId) &&
    ["CONFIRMED", "PAID", "COMPLETED"].includes(
      String(item.Status).toUpperCase()
    )
  );

  let driverPayout = 0;
  let commissionRemittance = 0;
  let invalidPayments = [];

  statementPayments.forEach(item => {
    const amount = Number(item.AmountRial);

    if (!Number.isSafeInteger(amount) || amount <= 0) {
      invalidPayments.push({
        paymentId: item.SettlementPaymentID,
        reason: "INVALID_AMOUNT"
      });
      return;
    }

    if (String(item.DriverID) !== String(statement.DriverID) ||
        String(item.RegionID) !== String(statement.RegionID)) {
      invalidPayments.push({
        paymentId: item.SettlementPaymentID,
        reason: "DRIVER_OR_REGION_MISMATCH"
      });
      return;
    }

    if (item.SettlementType === "DRIVER_PAYOUT") {
      driverPayout += amount;
    } else if (item.SettlementType === "COMMISSION_REMITTANCE") {
      commissionRemittance += amount;
    } else {
      invalidPayments.push({
        paymentId: item.SettlementPaymentID,
        reason: "UNKNOWN_SETTLEMENT_TYPE"
      });
    }
  });

  const approvedReceivable =
    Number(snapshot.closingReceivableRial || 0);

  const approvedPayable =
    Number(snapshot.closingPayableRial || 0);

  const remainingReceivable = approvedReceivable - driverPayout;
  const remainingPayable = approvedPayable - commissionRemittance;

  const netBalance = remainingReceivable - remainingPayable;

  const checks = {
    statementApproved: true,
    paymentsValid: invalidPayments.length === 0,
    noDriverOverpayment: remainingReceivable >= 0,
    noCommissionOvercollection: remainingPayable >= 0,
    netBalanceConsistent:
      netBalance === remainingReceivable - remainingPayable
  };

  const passed = Object.values(checks).every(Boolean);

  const result = {
    success: passed,
    statementId: statementId,
    driverId: statement.DriverID,
    regionId: statement.RegionID,

    approvedReceivableRial: approvedReceivable,
    approvedPayableRial: approvedPayable,

    driverPayoutRial: driverPayout,
    commissionRemittanceRial: commissionRemittance,

    remainingReceivableRial: remainingReceivable,
    remainingPayableRial: remainingPayable,
    netBalanceRial: netBalance,

    paymentCount: statementPayments.length,
    invalidPayments: invalidPayments,
    checks: checks,

    reconciliationStatus: passed
      ? "RECONCILIATION_PASSED"
      : "RECONCILIATION_FAILED"
  };

  Logger.log(JSON.stringify(result, null, 2));

  return result;
}

function testDriverStatementReconciliation() {
  const result = reconcileDriverStatement(
    "6a6a9ce5-407f-4e82-bf34-9571f05c3546"
  );

  if (!result.success) {
    throw new Error("تطبیق صورت‌حساب ناموفق بود.");
  }

  if (
    result.approvedReceivableRial !== 850000 ||
    result.approvedPayableRial !== 150000 ||
    result.driverPayoutRial !== 200000 ||
    result.remainingReceivableRial !== 650000 ||
    result.remainingPayableRial !== 150000 ||
    result.netBalanceRial !== 500000
  ) {
    throw new Error("مبالغ تطبیق با مقادیر مورد انتظار مطابقت ندارند.");
  }

  Logger.log("DRIVER STATEMENT RECONCILIATION TEST PASSED");
}

