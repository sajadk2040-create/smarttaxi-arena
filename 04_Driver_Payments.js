function initializeDriverPaymentDatabase() {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schemas = {
    DriverPaymentBatches: [
      "BatchID",
      "BatchName",
      "RegionID",
      "Year",
      "Month",
      "TotalDrivers",
      "TotalAmountRial",
      "PaidAmountRial",
      "RemainingAmountRial",
      "BatchStatus",
      "CreatedBy",
      "CreatedAt",
      "UpdatedAt"
    ],

    DriverPaymentBatchItems: [
      "BatchItemID",
      "BatchID",
      "ReportID",
      "DriverID",
      "RegionID",
      "Year",
      "Month",
      "ApprovedAmountRial",
      "PaidAmountRial",
      "RemainingAmountRial",
      "ItemStatus",
      "CreatedAt",
      "UpdatedAt"
    ],

    DriverPayments: [
      "PaymentID",
      "BatchID",
      "BatchItemID",
      "ReportID",
      "DriverID",
      "RegionID",
      "AmountRial",
      "PaymentMethod",
      "ReferenceNumber",
      "ReceiptURL",
      "PaymentDate",
      "ConfirmedBy",
      "Status",
      "CreatedAt"
    ],

    FinancialLedger: [
      "LedgerID",
      "EntryType",
      "ReferenceType",
      "ReferenceID",
      "DriverID",
      "RegionID",
      "AmountRial",
      "Direction",
      "PaymentMethod",
      "ReferenceNumber",
      "Description",
      "CreatedBy",
      "CreatedAt"
    ]
  };

  Object.keys(schemas).forEach(function(sheetName) {

    let sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }

    const requiredHeaders = schemas[sheetName];
    const lastColumn = sheet.getLastColumn();

    if (lastColumn === 0) {

      sheet
        .getRange(1, 1, 1, requiredHeaders.length)
        .setValues([requiredHeaders]);

      sheet.setFrozenRows(1);

      return;
    }

    const existingHeaders = sheet
      .getRange(1, 1, 1, lastColumn)
      .getValues()[0]
      .map(function(value) {
        return String(value).trim();
      });

    requiredHeaders.forEach(function(header) {

      if (existingHeaders.indexOf(header) < 0) {

        const newColumn = sheet.getLastColumn() + 1;

        sheet
          .getRange(1, newColumn)
          .setValue(header);

      }

    });

    sheet.setFrozenRows(1);

  });

  Logger.log("DRIVER PAYMENT DATABASE INITIALIZED");

  return {
    success: true,
    sheets: Object.keys(schemas)
  };

}


/**
 * ایجاد دستور پرداخت گروهی برای یک ماه
 *
 * فقط گزارش‌های APPROVED و LOCKED پذیرفته می‌شوند.
 * گزارش‌های دارای RegionID خالی وارد نمی‌شوند.
 * پرداخت‌های قبلی از مبلغ قابل پرداخت کسر می‌شوند.
 */
function createDriverPaymentBatch(year, month, createdBy, regionId) {

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {

    year = Number(year);
    month = Number(month);

    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      throw new Error("سال یا ماه معتبر نیست.");
    }

    if (!createdBy) {
      throw new Error("شناسه ایجادکننده دستور پرداخت الزامی است.");
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const reportSheet = ss.getSheetByName(
      "DriverMonthlyWorkReports"
    );

    const batchSheet = ss.getSheetByName(
      "DriverPaymentBatches"
    );

    const itemSheet = ss.getSheetByName(
      "DriverPaymentBatchItems"
    );

    const paymentSheet = ss.getSheetByName(
      "DriverPayments"
    );

    if (!reportSheet || !batchSheet || !itemSheet || !paymentSheet) {
      throw new Error(
        "ابتدا initializeDriverPaymentDatabase را اجرا کنید."
      );
    }

    const reports = reportSheet.getDataRange().getValues();
    const reportHeaders = reports[0].map(String);

    const batches = batchSheet.getDataRange().getValues();
    const batchHeaders = batches[0].map(String);

    const items = itemSheet.getDataRange().getValues();
    const itemHeaders = items[0].map(String);

    const payments = paymentSheet.getDataRange().getValues();
    const paymentHeaders = payments[0].map(String);

    function index(headers, name) {
      const i = headers.indexOf(name);

      if (i < 0) {
        throw new Error("ستون موردنیاز پیدا نشد: " + name);
      }

      return i;
    }

    // گزارش‌های قبلاً تأییدشده
    const r = {
      id: index(reportHeaders, "ReportID"),
      driver: index(reportHeaders, "DriverID"),
      region: index(reportHeaders, "RegionID"),
      year: index(reportHeaders, "Year"),
      month: index(reportHeaders, "Month"),
      amount: index(reportHeaders, "OvertimeAmountRial"),
      approval: index(reportHeaders, "PayrollApprovalStatus"),
      status: index(reportHeaders, "PayrollStatus")
    };

    // پرداخت‌های ثبت‌شده
    const p = {
      report: index(paymentHeaders, "ReportID"),
      amount: index(paymentHeaders, "AmountRial"),
      status: index(paymentHeaders, "Status")
    };

    // آیتم‌های دستور پرداخت
    const i = {
      batch: index(itemHeaders, "BatchID"),
      report: index(itemHeaders, "ReportID")
    };

    // وضعیت دستورهای پرداخت قبلی
    const b = {
      id: index(batchHeaders, "BatchID"),
      status: index(batchHeaders, "BatchStatus")
    };

    const openBatchIds = new Set();

    for (let x = 1; x < batches.length; x++) {

      if (
        String(batches[x][b.status]) === "OPEN"
      ) {
        openBatchIds.add(
          String(batches[x][b.id])
        );
      }

    }

    // جلوگیری از ورود مجدد یک گزارش به دستور پرداخت باز
    const reportsInOpenBatches = new Set();

    for (let x = 1; x < items.length; x++) {

      const batchId = String(items[x][i.batch]);
      const reportId = String(items[x][i.report]);

      if (openBatchIds.has(batchId)) {
        reportsInOpenBatches.add(reportId);
      }

    }

    // جمع پرداخت‌های موفق قبلی هر گزارش
    const paidByReport = {};

    for (let x = 1; x < payments.length; x++) {

      const row = payments[x];

      if (String(row[p.status]) !== "CONFIRMED") {
        continue;
      }

      const reportId = String(row[p.report]);

      paidByReport[reportId] =
        (paidByReport[reportId] || 0) +
        Number(row[p.amount] || 0);

    }

    const eligibleReports = [];

    for (let x = 1; x < reports.length; x++) {

      const row = reports[x];

      const reportId = String(row[r.id] || "");
      const driverId = String(row[r.driver] || "");
      const reportRegion = String(row[r.region] || "");

      if (!reportId || !driverId) continue;

      if (
        Number(row[r.year]) !== year ||
        Number(row[r.month]) !== month
      ) {
        continue;
      }

      if (
        String(row[r.approval]) !== "APPROVED" ||
        String(row[r.status]) !== "LOCKED"
      ) {
        continue;
      }

      if (!reportRegion || reportRegion === "UNASSIGNED") {
        continue;
      }

      if (regionId && reportRegion !== String(regionId)) {
        continue;
      }

      if (reportsInOpenBatches.has(reportId)) {
        continue;
      }

      const approvedAmount = Number(row[r.amount] || 0);

      if (
        !Number.isSafeInteger(approvedAmount) ||
        approvedAmount <= 0
      ) {
        continue;
      }

      const previouslyPaid = paidByReport[reportId] || 0;

      const remaining = approvedAmount - previouslyPaid;

      if (remaining <= 0) continue;

      eligibleReports.push({
        reportId: reportId,
        driverId: driverId,
        regionId: reportRegion,
        approvedAmount: approvedAmount,
        paidAmount: previouslyPaid,
        remainingAmount: remaining
      });

    }

    if (eligibleReports.length === 0) {
      throw new Error(
        "گزارش تأییدشده و پرداخت‌نشده‌ای برای این ماه پیدا نشد."
      );
    }

    const batchId = Utilities.getUuid();
    const now = new Date();

    const totalAmount = eligibleReports.reduce(
      function(sum, item) {
        return sum + item.remainingAmount;
      },
      0
    );

    const batchName =
      "پرداخت اضافه‌کاری " + year + "/" +
      String(month).padStart(2, "0");

    const batchValues = {
      BatchID: batchId,
      BatchName: batchName,
      RegionID: regionId || "MULTI_REGION",
      Year: year,
      Month: month,
      TotalDrivers: eligibleReports.length,
      TotalAmountRial: totalAmount,
      PaidAmountRial: 0,
      RemainingAmountRial: totalAmount,
      BatchStatus: "OPEN",
      CreatedBy: createdBy,
      CreatedAt: now,
      UpdatedAt: now
    };

    const batchRow = batchHeaders.map(function(header) {
      return Object.prototype.hasOwnProperty.call(batchValues, header)
        ? batchValues[header]
        : "";
    });

    batchSheet.appendRow(batchRow);

    const itemRows = eligibleReports.map(function(item) {

      const values = {
        BatchItemID: Utilities.getUuid(),
        BatchID: batchId,
        ReportID: item.reportId,
        DriverID: item.driverId,
        RegionID: item.regionId,
        Year: year,
        Month: month,
        ApprovedAmountRial: item.approvedAmount,
        PaidAmountRial: 0,
        RemainingAmountRial: item.remainingAmount,
        ItemStatus: "PENDING",
        CreatedAt: now,
        UpdatedAt: now
      };

      return itemHeaders.map(function(header) {
        return Object.prototype.hasOwnProperty.call(values, header)
          ? values[header]
          : "";
      });

    });

    itemSheet
      .getRange(
        itemSheet.getLastRow() + 1,
        1,
        itemRows.length,
        itemHeaders.length
      )
      .setValues(itemRows);

    return {
      success: true,
      batchId: batchId,
      year: year,
      month: month,
      drivers: eligibleReports.length,
      totalAmountRial: totalAmount,
      status: "OPEN"
    };

  } finally {
    lock.releaseLock();
  }

}



/**
 * ثبت پرداخت واقعی راننده
 *
 * مبلغ باید ریال و عدد صحیح باشد.
 * پرداخت بیشتر از مانده مجاز نیست.
 * ثبت تکراری شماره پیگیری ممنوع است.
 * پس از ثبت، رکورد دفتر کل ایجاد می‌شود.
 */
function recordDriverPayment(
  batchId,
  reportId,
  amountRial,
  paymentMethod,
  referenceNumber,
  receiptURL,
  confirmedBy
) {

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {

    amountRial = Number(amountRial);

    if (
      !Number.isSafeInteger(amountRial) ||
      amountRial <= 0
    ) {
      throw new Error("مبلغ پرداخت باید عدد صحیح مثبت به ریال باشد.");
    }

    if (!batchId || !reportId || !confirmedBy) {
      throw new Error("اطلاعات پرداخت ناقص است.");
    }

    const allowedMethods = [
      "BANK_TRANSFER",
      "CASH",
      "ONLINE"
    ];

    if (allowedMethods.indexOf(paymentMethod) < 0) {
      throw new Error("روش پرداخت معتبر نیست.");
    }

    if (
      paymentMethod === "BANK_TRANSFER" ||
      paymentMethod === "ONLINE"
    ) {
      if (!referenceNumber) {
        throw new Error(
          "برای پرداخت بانکی یا آنلاین، شماره پیگیری الزامی است."
        );
      }
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const batchSheet = ss.getSheetByName("DriverPaymentBatches");
    const itemSheet = ss.getSheetByName("DriverPaymentBatchItems");
    const paymentSheet = ss.getSheetByName("DriverPayments");
    const ledgerSheet = ss.getSheetByName("FinancialLedger");

    const batchData = batchSheet.getDataRange().getValues();
    const itemData = itemSheet.getDataRange().getValues();
    const paymentData = paymentSheet.getDataRange().getValues();

    const batchHeaders = batchData[0].map(String);
    const itemHeaders = itemData[0].map(String);
    const paymentHeaders = paymentData[0].map(String);
    const ledgerHeaders = ledgerSheet.getDataRange().getValues()[0].map(String);

    function idx(headers, name) {
      const value = headers.indexOf(name);

      if (value < 0) {
        throw new Error("ستون پیدا نشد: " + name);
      }

      return value;
    }

    // پیدا کردن دستور پرداخت
    const bId = idx(batchHeaders, "BatchID");
    const bStatus = idx(batchHeaders, "BatchStatus");

    let batchRowIndex = -1;

    for (let x = 1; x < batchData.length; x++) {
      if (String(batchData[x][bId]) === String(batchId)) {
        batchRowIndex = x;
        break;
      }
    }

    if (batchRowIndex < 0) {
      throw new Error("دستور پرداخت پیدا نشد.");
    }

    if (String(batchData[batchRowIndex][bStatus]) !== "OPEN") {
      throw new Error("دستور پرداخت باز نیست.");
    }

    // پیدا کردن آیتم پرداخت
    const iBatch = idx(itemHeaders, "BatchID");
    const iReport = idx(itemHeaders, "ReportID");
    const iDriver = idx(itemHeaders, "DriverID");
    const iRegion = idx(itemHeaders, "RegionID");
    const iApproved = idx(itemHeaders, "ApprovedAmountRial");
    const iPaid = idx(itemHeaders, "PaidAmountRial");
    const iRemaining = idx(itemHeaders, "RemainingAmountRial");
    const iStatus = idx(itemHeaders, "ItemStatus");
    const iUpdated = idx(itemHeaders, "UpdatedAt");
    const iItemId = idx(itemHeaders, "BatchItemID");

    let itemRowIndex = -1;

    for (let x = 1; x < itemData.length; x++) {

      if (
        String(itemData[x][iBatch]) === String(batchId) &&
        String(itemData[x][iReport]) === String(reportId)
      ) {
        itemRowIndex = x;
        break;
      }

    }

    if (itemRowIndex < 0) {
      throw new Error(
        "گزارش موردنظر در این دستور پرداخت وجود ندارد."
      );
    }

    const item = itemData[itemRowIndex];

    const approvedAmount = Number(item[iApproved] || 0);
    const itemPaid = Number(item[iPaid] || 0);
    const itemRemaining = Number(item[iRemaining] || 0);

    if (amountRial > itemRemaining) {
      throw new Error(
        "مبلغ پرداخت بیشتر از مانده این دستور است. مانده: " +
        itemRemaining + " ریال"
      );
    }

    // جلوگیری از پرداخت بیش از مبلغ مصوب گزارش
    const pReport = idx(paymentHeaders, "ReportID");
    const pAmount = idx(paymentHeaders, "AmountRial");
    const pStatus = idx(paymentHeaders, "Status");
    const pReference = idx(paymentHeaders, "ReferenceNumber");

    let totalPreviouslyPaid = 0;

    for (let x = 1; x < paymentData.length; x++) {

      const paymentRow = paymentData[x];

      if (
        String(paymentRow[pReport]) === String(reportId) &&
        String(paymentRow[pStatus]) === "CONFIRMED"
      ) {
        totalPreviouslyPaid += Number(paymentRow[pAmount] || 0);
      }

      if (
        referenceNumber &&
        String(paymentRow[pReference] || "") === String(referenceNumber) &&
        String(paymentRow[pStatus]) === "CONFIRMED"
      ) {
        throw new Error(
          "این شماره پیگیری قبلاً ثبت شده است."
        );
      }

    }

    if (totalPreviouslyPaid + amountRial > approvedAmount) {
      throw new Error(
        "مجموع پرداخت‌ها از مبلغ مصوب گزارش بیشتر می‌شود."
      );
    }

    const now = new Date();

    const paymentId = Utilities.getUuid();

    const paymentValues = {
      PaymentID: paymentId,
      BatchID: batchId,
      BatchItemID: item[iItemId],
      ReportID: reportId,
      DriverID: item[iDriver],
      RegionID: item[iRegion],
      AmountRial: amountRial,
      PaymentMethod: paymentMethod,
      ReferenceNumber: referenceNumber || "",
      ReceiptURL: receiptURL || "",
      PaymentDate: now,
      ConfirmedBy: confirmedBy,
      Status: "CONFIRMED",
      CreatedAt: now
    };

    const paymentRow = paymentHeaders.map(function(header) {
      return Object.prototype.hasOwnProperty.call(paymentValues, header)
        ? paymentValues[header]
        : "";
    });

    // ثبت پرداخت
    paymentSheet.appendRow(paymentRow);

    // به‌روزرسانی آیتم دستور پرداخت
    const newPaid = itemPaid + amountRial;
    const newRemaining = approvedAmount - newPaid;

    const newItem = item.slice();

    newItem[iPaid] = newPaid;
    newItem[iRemaining] = newRemaining;
    newItem[iStatus] = newRemaining === 0 ? "PAID" : "PARTIALLY_PAID";
    newItem[iUpdated] = now;

    itemSheet
      .getRange(itemRowIndex + 1, 1, 1, itemHeaders.length)
      .setValues([newItem]);

    // ثبت دفتر کل عملیاتی
    const ledgerValues = {
      LedgerID: Utilities.getUuid(),
      EntryType: "DRIVER_PAYMENT",
      ReferenceType: "DRIVER_PAYMENT",
      ReferenceID: paymentId,
      DriverID: item[iDriver],
      RegionID: item[iRegion],
      AmountRial: amountRial,
      Direction: "OUTGOING",
      PaymentMethod: paymentMethod,
      ReferenceNumber: referenceNumber || "",
      Description: "پرداخت اضافه‌کاری راننده",
      CreatedBy: confirmedBy,
      CreatedAt: now
    };

    const ledgerRow = ledgerHeaders.map(function(header) {
      return Object.prototype.hasOwnProperty.call(ledgerValues, header)
        ? ledgerValues[header]
        : "";
    });

    ledgerSheet.appendRow(ledgerRow);

    // به‌روزرسانی وضعیت دستور پرداخت
    const totalBatchPaid = Number(
      batchData[batchRowIndex][
        idx(batchHeaders, "PaidAmountRial")
      ] || 0
    ) + amountRial;

    const totalBatchAmount = Number(
      batchData[batchRowIndex][
        idx(batchHeaders, "TotalAmountRial")
      ] || 0
    );

    const batchPaidCol = idx(batchHeaders, "PaidAmountRial");
    const batchRemainingCol = idx(batchHeaders, "RemainingAmountRial");
    const batchUpdatedCol = idx(batchHeaders, "UpdatedAt");
    const batchStatusCol = idx(batchHeaders, "BatchStatus");

    const updatedBatchRow = batchData[batchRowIndex].slice();

    updatedBatchRow[batchPaidCol] = totalBatchPaid;
    updatedBatchRow[batchRemainingCol] =
      Math.max(0, totalBatchAmount - totalBatchPaid);

    updatedBatchRow[batchStatusCol] =
      totalBatchPaid >= totalBatchAmount ? "PAID" : "OPEN";

    updatedBatchRow[batchUpdatedCol] = now;

    batchSheet
      .getRange(batchRowIndex + 1, 1, 1, batchHeaders.length)
      .setValues([updatedBatchRow]);

    return {
      success: true,
      paymentId: paymentId,
      driverId: item[iDriver],
      amountRial: amountRial,
      totalPaidRial: newPaid,
      remainingRial: newRemaining,
      status: newRemaining === 0 ? "PAID" : "PARTIALLY_PAID"
    };

  } finally {
    lock.releaseLock();
  }

}



/**
 * مشاهده وضعیت پرداخت یک گزارش حقوقی
 */
function getDriverPaymentStatus(reportId) {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const reportSheet = ss.getSheetByName("DriverMonthlyWorkReports");
  const paymentSheet = ss.getSheetByName("DriverPayments");

  if (!reportSheet || !paymentSheet) {
    throw new Error("جداول پرداخت پیدا نشدند.");
  }

  const reports = reportSheet.getDataRange().getValues();
  const payments = paymentSheet.getDataRange().getValues();

  const rh = reports[0].map(String);
  const ph = payments[0].map(String);

  const rId = rh.indexOf("ReportID");
  const rDriver = rh.indexOf("DriverID");
  const rRegion = rh.indexOf("RegionID");
  const rAmount = rh.indexOf("OvertimeAmountRial");

  const pReport = ph.indexOf("ReportID");
  const pAmount = ph.indexOf("AmountRial");
  const pStatus = ph.indexOf("Status");

  let report = null;

  for (let i = 1; i < reports.length; i++) {

    if (String(reports[i][rId]) === String(reportId)) {
      report = reports[i];
      break;
    }

  }

  if (!report) {
    throw new Error("گزارش حقوقی پیدا نشد.");
  }

  let paid = 0;

  for (let i = 1; i < payments.length; i++) {

    if (
      String(payments[i][pReport]) === String(reportId) &&
      String(payments[i][pStatus]) === "CONFIRMED"
    ) {
      paid += Number(payments[i][pAmount] || 0);
    }

  }

  const approved = Number(report[rAmount] || 0);
  const remaining = Math.max(0, approved - paid);

  return {
    success: true,
    reportId: reportId,
    driverId: report[rDriver],
    regionId: report[rRegion],
    approvedAmountRial: approved,
    paidAmountRial: paid,
    remainingAmountRial: remaining,
    paymentStatus:
      remaining === 0
        ? "PAID"
        : paid > 0
          ? "PARTIALLY_PAID"
          : "UNPAID"
  };

}



function testCreateDriverPaymentBatch() {

  const result = createDriverPaymentBatch(
    2026,
    12,
    "TEST_PERMISSION_USER_001",
    "TEST_REGION_001"
  );

  Logger.log(
    "PAYMENT BATCH RESULT: " + JSON.stringify(result)
  );

  if (!result.success) {
    throw new Error("ایجاد دستور پرداخت ناموفق بود.");
  }

  Logger.log("PAYMENT BATCH TEST PASSED");

}


/**
 * تست کامل چرخه پرداخت اضافه کاری راننده
 *
 * مراحل:
 * 1. ایجاد گزارش حقوقی آزمایشی
 * 2. ارسال برای تأیید
 * 3. تأیید و قفل گزارش
 * 4. ایجاد دستور پرداخت
 * 5. پرداخت جزئی
 * 6. پرداخت مانده
 * 7. بررسی وضعیت نهایی
 *
 * فقط برای تست؛ انتقال واقعی وجه انجام نمی‌شود.
 */
function testDriverPaymentEndToEnd() {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const reportId = "TEST_PAYMENT_REPORT_202612_001";
  const driverId = "TEST_PAYMENT_DRIVER_202612_001";
  const regionId = "TEST_REGION_001";

  const year = 2026;
  const month = 12;

  const testAmountRial = 2100000;
  const firstPaymentRial = 1000000;
  const secondPaymentRial = 1100000;

  const testUser = "TEST_PERMISSION_USER_001";

  // ------------------------------------------------
  // مرحله اول: بررسی جداول
  // ------------------------------------------------

  const reportSheet = ss.getSheetByName(
    "DriverMonthlyWorkReports"
  );

  if (!reportSheet) {
    throw new Error("شیت گزارش حقوقی پیدا نشد.");
  }

  const reportData = reportSheet.getDataRange().getValues();

  const headers = reportData[0].map(function(h) {
    return String(h).trim();
  });

  const requiredColumns = [
    "ReportID",
    "DriverID",
    "RegionID",
    "Year",
    "Month",
    "OvertimeAmountRial",
    "CalculatedOvertimeMinutes",
    "ApprovedOvertimeMinutes",
    "PayrollStatus",
    "PayrollApprovalStatus"
  ];

  requiredColumns.forEach(function(name) {
    if (headers.indexOf(name) < 0) {
      throw new Error(
        "ستون موردنیاز پیدا نشد: " + name
      );
    }
  });

  // ------------------------------------------------
  // مرحله دوم: جلوگیری از اجرای تکراری
  // ------------------------------------------------

  for (let i = 1; i < reportData.length; i++) {

    if (
      String(reportData[i][headers.indexOf("ReportID")]) ===
      reportId
    ) {
      throw new Error(
        "گزارش آزمایشی قبلاً ایجاد شده است. " +
        "این تست را دوباره اجرا نکنید."
      );
    }

  }

  // ------------------------------------------------
  // مرحله سوم: ایجاد گزارش آزمایشی
  // ------------------------------------------------

  const now = new Date();

  const reportValues = {
    ReportID: reportId,
    DriverID: driverId,
    RegionID: regionId,
    Year: year,
    Month: month,

    RequiredMinutes: 0,
    WorkedMinutes: 90,
    LeaveMinutes: 0,
    MissionMinutes: 0,
    OvertimeMinutes: 90,
    UndertimeMinutes: 0,
    AbsentDays: 0,
    LateDays: 0,

    CalculatedOvertimeMinutes: 90,
    ApprovedOvertimeMinutes: 90,
    OvertimeAmountRial: testAmountRial,

    ReportStatus: "CALCULATED",
    PayrollStatus: "CALCULATED",
    PayrollApprovalStatus: "DRAFT",

    CreatedAt: now,
    UpdatedAt: now
  };

  const reportRow = headers.map(function(header) {

    return Object.prototype.hasOwnProperty.call(
      reportValues,
      header
    )
      ? reportValues[header]
      : "";

  });

  reportSheet.appendRow(reportRow);

  Logger.log("TEST PAYROLL REPORT CREATED");

  // ------------------------------------------------
  // مرحله چهارم: ارسال گزارش برای تأیید
  // ------------------------------------------------

  const submitted = submitPayrollReportForApproval(
    reportId,
    testUser
  );

  Logger.log(
    "SUBMITTED: " + JSON.stringify(submitted)
  );

  if (!submitted.success) {
    throw new Error("ارسال گزارش برای تأیید ناموفق بود.");
  }

  // ------------------------------------------------
  // مرحله پنجم: تأیید نهایی گزارش
  // ------------------------------------------------

  const approved = approvePayrollReport(
    reportId,
    testUser,
    "تأیید آزمایشی گزارش پرداخت"
  );

  Logger.log(
    "APPROVED: " + JSON.stringify(approved)
  );

  if (
    !approved.success ||
    approved.locked !== true
  ) {
    throw new Error("تأیید نهایی گزارش ناموفق بود.");
  }

  // ------------------------------------------------
  // مرحله ششم: ایجاد دستور پرداخت
  // ------------------------------------------------

  const batch = createDriverPaymentBatch(
    year,
    month,
    testUser,
    regionId
  );

  Logger.log(
    "PAYMENT BATCH: " + JSON.stringify(batch)
  );

  if (
    !batch.success ||
    batch.totalAmountRial !== testAmountRial
  ) {
    throw new Error("ایجاد دستور پرداخت ناموفق بود.");
  }

  // ------------------------------------------------
  // مرحله هفتم: پرداخت جزئی
  // ------------------------------------------------

  const firstPayment = recordDriverPayment(
    batch.batchId,
    reportId,
    firstPaymentRial,
    "BANK_TRANSFER",
    "TEST-PAYMENT-202612-001",
    "",
    testUser
  );

  Logger.log(
    "FIRST PAYMENT: " + JSON.stringify(firstPayment)
  );

  if (
    !firstPayment.success ||
    firstPayment.remainingRial !== secondPaymentRial
  ) {
    throw new Error("پرداخت جزئی به‌درستی ثبت نشد.");
  }

  // بررسی مانده بعد از پرداخت اول
  const statusAfterFirst = getDriverPaymentStatus(
    reportId
  );

  Logger.log(
    "STATUS AFTER FIRST PAYMENT: " +
    JSON.stringify(statusAfterFirst)
  );

  if (
    statusAfterFirst.paidAmountRial !== firstPaymentRial ||
    statusAfterFirst.remainingAmountRial !== secondPaymentRial
  ) {
    throw new Error("محاسبه مانده پس از پرداخت اول اشتباه است.");
  }

  // ------------------------------------------------
  // مرحله هشتم: پرداخت مانده
  // ------------------------------------------------

  const secondPayment = recordDriverPayment(
    batch.batchId,
    reportId,
    secondPaymentRial,
    "BANK_TRANSFER",
    "TEST-PAYMENT-202612-002",
    "",
    testUser
  );

  Logger.log(
    "SECOND PAYMENT: " + JSON.stringify(secondPayment)
  );

  if (
    !secondPayment.success ||
    secondPayment.remainingRial !== 0
  ) {
    throw new Error("پرداخت نهایی ناموفق بود.");
  }

  // ------------------------------------------------
  // مرحله نهم: بررسی وضعیت نهایی
  // ------------------------------------------------

  const finalStatus = getDriverPaymentStatus(
    reportId
  );

  Logger.log(
    "FINAL PAYMENT STATUS: " +
    JSON.stringify(finalStatus)
  );

  if (
    finalStatus.paymentStatus !== "PAID" ||
    finalStatus.approvedAmountRial !== testAmountRial ||
    finalStatus.paidAmountRial !== testAmountRial ||
    finalStatus.remainingAmountRial !== 0
  ) {
    throw new Error("وضعیت نهایی پرداخت صحیح نیست.");
  }

  // ------------------------------------------------
  // مرحله دهم: بررسی دفتر کل
  // ------------------------------------------------

  const ledgerSheet = ss.getSheetByName(
    "FinancialLedger"
  );

  const ledgerData = ledgerSheet.getDataRange().getValues();

  const ledgerHeaders = ledgerData[0].map(String);

  const ledgerReferenceCol =
    ledgerHeaders.indexOf("ReferenceID");

  const ledgerTypeCol =
    ledgerHeaders.indexOf("EntryType");

  let ledgerCount = 0;
  let ledgerTotal = 0;

  for (let i = 1; i < ledgerData.length; i++) {

    if (
      String(ledgerData[i][ledgerTypeCol]) ===
      "DRIVER_PAYMENT"
    ) {

      const paymentId = String(
        ledgerData[i][ledgerReferenceCol]
      );

      const paymentSheet = ss.getSheetByName(
        "DriverPayments"
      );

      const paymentRows = paymentSheet.getDataRange().getValues();
      const paymentHeaders = paymentRows[0].map(String);

      const paymentIdCol =
        paymentHeaders.indexOf("PaymentID");

      const paymentReportCol =
        paymentHeaders.indexOf("ReportID");

      const paymentAmountCol =
        paymentHeaders.indexOf("AmountRial");

      for (let j = 1; j < paymentRows.length; j++) {

        if (
          String(paymentRows[j][paymentIdCol]) === paymentId &&
          String(paymentRows[j][paymentReportCol]) === reportId
        ) {

          ledgerCount++;
          ledgerTotal += Number(
            paymentRows[j][paymentAmountCol] || 0
          );

        }

      }

    }

  }

  if (
    ledgerCount !== 2 ||
    ledgerTotal !== testAmountRial
  ) {
    throw new Error(
      "تعداد یا مبلغ رکوردهای پرداخت در دفتر کل صحیح نیست."
    );
  }

  Logger.log(
    "PAYMENT LEDGER VERIFIED: " +
    JSON.stringify({
      entries: ledgerCount,
      totalAmountRial: ledgerTotal
    })
  );

  Logger.log(
    "DRIVER PAYMENT END TO END TEST PASSED"
  );

  return {
    success: true,
    reportId: reportId,
    batchId: batch.batchId,
    approvedAmountRial: testAmountRial,
    paidAmountRial: finalStatus.paidAmountRial,
    remainingAmountRial: finalStatus.remainingAmountRial,
    paymentStatus: finalStatus.paymentStatus,
    ledgerEntries: ledgerCount
  };

}



function reconcileDriverPaymentBatch(batchId) {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // شناسه پیش‌فرض برای آزمون فعلی
  batchId = String(
    batchId || "a5c9f297-2ddc-4238-abb0-449d8aff348d"
  ).trim();

  function loadSheet(name) {

    const sheet = ss.getSheetByName(name);

    if (!sheet) {
      throw new Error("شیت پیدا نشد: " + name);
    }

    const values = sheet.getDataRange().getValues();

    if (values.length < 2) {
      throw new Error("داده‌ای در شیت " + name + " وجود ندارد.");
    }

    const headers = values[0].map(function(value) {
      return String(value).trim();
    });

    return {
      rows: values.slice(1),
      get: function(row, column) {

        const index = headers.indexOf(column);

        if (index === -1) {
          throw new Error(
            "ستون " + column + " در شیت " + name + " پیدا نشد."
          );
        }

        return row[index];
      }
    };
  }

  function num(value) {
    return Number(value || 0);
  }

  const batches = loadSheet("DriverPaymentBatches");
  const items = loadSheet("DriverPaymentBatchItems");
  const payments = loadSheet("DriverPayments");
  const ledger = loadSheet("FinancialLedger");

  // پیدا کردن دستور پرداخت
  const batch = batches.rows.find(function(row) {
    return String(batches.get(row, "BatchID")).trim() === batchId;
  });

  if (!batch) {
    throw new Error(
      "دستور پرداخت پیدا نشد. شناسه مورد جستجو: " + batchId
    );
  }

  const batchTotal = num(batches.get(batch, "TotalAmountRial"));
  const batchPaid = num(batches.get(batch, "PaidAmountRial"));
  const batchRemaining = num(
    batches.get(batch, "RemainingAmountRial")
  );

  // اقلام دستور پرداخت
  const batchItems = items.rows.filter(function(row) {
    return String(items.get(row, "BatchID")).trim() === batchId;
  });

  const itemTotal = batchItems.reduce(function(sum, row) {
    return sum + num(items.get(row, "ApprovedAmountRial"));
  }, 0);

  const itemPaid = batchItems.reduce(function(sum, row) {
    return sum + num(items.get(row, "PaidAmountRial"));
  }, 0);

  const itemRemaining = batchItems.reduce(function(sum, row) {
    return sum + num(items.get(row, "RemainingAmountRial"));
  }, 0);

  // پرداخت‌های تأییدشده
  const batchPayments = payments.rows.filter(function(row) {
    return (
      String(payments.get(row, "BatchID")).trim() === batchId &&
      String(payments.get(row, "Status")).trim() === "CONFIRMED"
    );
  });

  const paymentTotal = batchPayments.reduce(function(sum, row) {
    return sum + num(payments.get(row, "AmountRial"));
  }, 0);

  const paymentIds = batchPayments.map(function(row) {
    return String(payments.get(row, "PaymentID")).trim();
  });

  // ثبت‌های دفتر کل
  const ledgerEntries = ledger.rows.filter(function(row) {
    return (
      String(ledger.get(row, "EntryType")).trim() === "DRIVER_PAYMENT" &&
      paymentIds.indexOf(
        String(ledger.get(row, "ReferenceID")).trim()
      ) !== -1
    );
  });

  const ledgerTotal = ledgerEntries.reduce(function(sum, row) {
    return sum + num(ledger.get(row, "AmountRial"));
  }, 0);

  const checks = {
    batchVsItems: batchTotal === itemTotal,
    batchPaidVsItems: batchPaid === itemPaid,
    batchRemainingVsItems: batchRemaining === itemRemaining,
    itemsVsPayments: itemPaid === paymentTotal,
    paymentsVsLedger: paymentTotal === ledgerTotal,
    paymentCountVsLedger:
      batchPayments.length === ledgerEntries.length
  };

  const passed = Object.keys(checks).every(function(key) {
    return checks[key] === true;
  });

  const result = {
    success: passed,
    batchId: batchId,
    batchStatus: batches.get(batch, "BatchStatus"),
    totalAmountRial: batchTotal,
    paidAmountRial: batchPaid,
    remainingAmountRial: batchRemaining,
    itemCount: batchItems.length,
    paymentCount: batchPayments.length,
    ledgerEntryCount: ledgerEntries.length,
    checks: checks,
    result: passed
      ? "RECONCILIATION_PASSED"
      : "RECONCILIATION_FAILED"
  };

  Logger.log(JSON.stringify(result, null, 2));

  return result;
}



function diagnoseDriverPaymentBatch() {

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverPaymentBatches");

  if (!sheet) {
    throw new Error("شیت DriverPaymentBatches وجود ندارد.");
  }

  const data = sheet.getDataRange().getDisplayValues();

  const result = {
    sheetName: sheet.getName(),
    lastRow: sheet.getLastRow(),
    lastColumn: sheet.getLastColumn(),
    headers: data.length ? data[0] : [],
    rows: data.slice(1).map(function(row, index) {
      return {
        rowNumber: index + 2,
        values: row
      };
    })
  };

  Logger.log(JSON.stringify(result, null, 2));

  return result;
}


