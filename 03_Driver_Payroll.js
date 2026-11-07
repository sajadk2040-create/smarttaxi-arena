function initializeDriverPayrollDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schemas = {
    DriverPayrollPolicies: [
      "PolicyID",
      "RegionID",
      "PolicyName",
      "MonthlyRequiredHours",
      "OvertimeAllowed",
      "Status",
      "CreatedAt",
      "UpdatedAt"
    ],

    DriverMonthlyWorkReports: [
      "ReportID",
      "DriverID",
      "RegionID",
      "Year",
      "Month",
      "RequiredMinutes",
      "WorkedMinutes",
      "LeaveMinutes",
      "MissionMinutes",
      "OvertimeMinutes",
      "UndertimeMinutes",
      "AbsentDays",
      "LateDays",
      "ReportStatus",
      "CreatedAt",
      "UpdatedAt"
    ]
  };

  Object.entries(schemas).forEach(([name, headers]) => {
    let sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.appendRow(headers);
      sheet.setFrozenRows(1);
    } else {
      const existing = sheet.getRange(
        1, 1, 1, sheet.getLastColumn()
      ).getValues()[0].map(String);

      headers.forEach(header => {
        if (!existing.includes(header)) {
          sheet.getRange(
            1, sheet.getLastColumn() + 1
          ).setValue(header);
        }
      });
    }
  });

  Logger.log("DRIVER PAYROLL DATABASE INITIALIZED");
}


function calculateDriverMonthlyWork(driverId, year, month) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();

  const attendance = ss.getSheetByName("DriverAttendance");
  const assignments = ss.getSheetByName("DriverShiftAssignments");
  const shifts = ss.getSheetByName("DriverShifts");
  const exceptions = ss.getSheetByName("DriverAttendanceExceptions");

  if (month < 1 || month > 12) {
    throw new Error("Invalid month.");
  }

  function parseTime(value) {
    if (value instanceof Date) {
      return {
        h: Number(Utilities.formatDate(value, tz, "HH")),
        m: Number(Utilities.formatDate(value, tz, "mm"))
      };
    }

    const match = String(value).match(/^([01]?\d|2[0-3]):([0-5]\d)$/);

    if (!match) {
      throw new Error("Invalid shift time: " + value);
    }

    return {
      h: Number(match[1]),
      m: Number(match[2])
    };
  }

  function shiftMinutes(startValue, endValue) {
    const start = parseTime(startValue);
    const end = parseTime(endValue);

    let minutes =
      (end.h * 60 + end.m) -
      (start.h * 60 + start.m);

    if (minutes <= 0) {
      minutes += 1440;
    }

    return minutes;
  }

  const shiftData = shifts.getDataRange().getValues();
  const sh = shiftData[0].map(String);

  const shiftMap = {};

  shiftData.slice(1).forEach(r => {
    shiftMap[String(r[sh.indexOf("ShiftID")])] = {
      start: r[sh.indexOf("StartTime")],
      end: r[sh.indexOf("EndTime")]
    };
  });

  const assignmentData = assignments.getDataRange().getValues();
  const ah = assignmentData[0].map(String);

  const requiredDates = {};

  assignmentData.slice(1).forEach(r => {
    const assignedDriver = String(r[ah.indexOf("DriverID")]);
    const workDate = r[ah.indexOf("WorkDate")];

    if (
      assignedDriver !== String(driverId) ||
      !(workDate instanceof Date) ||
      String(r[ah.indexOf("AssignmentStatus")]) !== "ASSIGNED"
    ) return;

    const key = Utilities.formatDate(workDate, tz, "yyyy-MM-dd");
    const parts = key.split("-").map(Number);

    if (parts[0] !== Number(year) || parts[1] !== Number(month)) {
      return;
    }

    const shift = shiftMap[
      String(r[ah.indexOf("ShiftID")])
    ];

    if (!shift) return;

    requiredDates[key] =
      (requiredDates[key] || 0) +
      shiftMinutes(shift.start, shift.end);
  });

  const attendanceData = attendance.getDataRange().getValues();
  const dh = attendanceData[0].map(String);

  const daily = {};

  attendanceData.slice(1).forEach(r => {
    if (String(r[dh.indexOf("DriverID")]) !== String(driverId)) {
      return;
    }

    const workDate = r[dh.indexOf("WorkDate")];

    if (!(workDate instanceof Date)) return;

    const key = Utilities.formatDate(workDate, tz, "yyyy-MM-dd");
    const parts = key.split("-").map(Number);

    if (parts[0] !== Number(year) || parts[1] !== Number(month)) {
      return;
    }

    daily[key] = {
      worked: Number(r[dh.indexOf("TotalMinutes")]) || 0,
      status: String(r[dh.indexOf("AttendanceStatus")])
    };
  });

  // محاسبه روزهای دارای مرخصی یا مأموریت تأییدشده
  const exceptionData = exceptions.getDataRange().getValues();
  const eh = exceptionData[0].map(String);

  const approvedDays = {};

  exceptionData.slice(1).forEach(r => {
    if (String(r[eh.indexOf("DriverID")]) !== String(driverId)) {
      return;
    }

    if (String(r[eh.indexOf("ApprovalStatus")]) !== "APPROVED") {
      return;
    }

    const startValue = r[eh.indexOf("WorkDate")];
    const endCol = eh.indexOf("EndDate");
    const endValue = endCol >= 0 ? r[endCol] : startValue;

    if (!(startValue instanceof Date) || !(endValue instanceof Date)) {
      return;
    }

    const type = String(r[eh.indexOf("ExceptionType")]);

    if (!["LEAVE", "SICK_LEAVE", "MISSION"].includes(type)) {
      return;
    }

    let current = new Date(startValue);

    while (current <= endValue) {
      const key = Utilities.formatDate(current, tz, "yyyy-MM-dd");
      const parts = key.split("-").map(Number);

      if (parts[0] === Number(year) && parts[1] === Number(month)) {
        approvedDays[key] = type;
      }

      current.setDate(current.getDate() + 1);
    }
  });

  let requiredMinutes = 0;
  let adjustedRequiredMinutes = 0;
  let workedMinutes = 0;
  let creditedMinutes = 0;
  let leaveMinutes = 0;
  let missionMinutes = 0;
  let overtimeMinutes = 0;
  let undertimeMinutes = 0;
  let absentDays = 0;
  let lateDays = 0;

 
Object.keys(requiredDates).forEach(key => {
  const required = requiredDates[key];
  const record = daily[key] || {
    worked: 0,
    status: "NOT_STARTED"
  };

  const worked = record.worked;
  const exceptionType = approvedDays[key];

  requiredMinutes += required;
  workedMinutes += worked;

  let dailyLeave = 0;
  let dailyMission = 0;

  if (
    exceptionType === "LEAVE" ||
    exceptionType === "SICK_LEAVE"
  ) {
    dailyLeave = required;
  }

  if (exceptionType === "MISSION") {
    dailyMission = required;
  }

  leaveMinutes += dailyLeave;
  missionMinutes += dailyMission;

  // مرخصی، ساعات موظفی را کاهش می‌دهد.
  const adjustedRequired = Math.max(
    0,
    required - dailyLeave
  );

  // مأموریت، انجام وظیفه محسوب می‌شود.
  // در روز مأموریت، کارکرد واقعی و مدت شیفت دوباره با هم جمع نمی‌شوند.
  const credited = Math.max(
    worked,
    dailyMission
  );

  adjustedRequiredMinutes += adjustedRequired;
  creditedMinutes += credited;

  overtimeMinutes += Math.max(
    0,
    credited - adjustedRequired
  );

  undertimeMinutes += Math.max(
    0,
    adjustedRequired - credited
  );

  if (
    record.status === "ABSENT" &&
    !exceptionType
  ) {
    absentDays++;
  }

  if (record.status === "LATE") {
    lateDays++;
  }
});


  return {
    success: true,
    driverId: driverId,
    year: Number(year),
    month: Number(month),
    requiredMinutes: requiredMinutes,
    workedMinutes: workedMinutes,
    leaveMinutes: leaveMinutes,
    missionMinutes: missionMinutes,
    overtimeMinutes: overtimeMinutes,
    undertimeMinutes: undertimeMinutes,
    absentDays: absentDays,
    lateDays: lateDays,
    adjustedRequiredMinutes: adjustedRequiredMinutes,
    creditedMinutes: creditedMinutes,
  };
}


function testMonthlyWorkCalculation() {
  const result = calculateDriverMonthlyWork(
    "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc",
    2026,
    10
  );

  Logger.log(JSON.stringify(result, null, 2));

  if (!result.success) {
    throw new Error("Monthly work calculation failed.");
  }

  Logger.log("MONTHLY WORK CALCULATION TEST PASSED");
}


function initializePayrollPolicyDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schemas = {
    DriverPayrollPolicies: [
      "PolicyID",
      "RegionID",
      "PolicyName",
      "MonthlyRequiredHours",
      "DailyOvertimeLimitMinutes",
      "MonthlyOvertimeLimitMinutes",
      "OvertimeMultiplier",
      "HourlyBaseRateRial",
      "EffectiveFrom",
      "EffectiveTo",
      "Version",
      "Status",
      "CreatedBy",
      "CreatedAt",
      "UpdatedAt"
    ],

    DriverOvertimeApprovals: [
      "ApprovalID",
      "DriverID",
      "RegionID",
      "WorkDate",
      "CalculatedMinutes",
      "ApprovedMinutes",
      "ApprovalStatus",
      "ApprovedBy",
      "ApprovalNote",
      "PolicyID",
      "PolicyVersion",
      "CreatedAt",
      "UpdatedAt"
    ],

    DriverPayrollAuditLogs: [
      "AuditID",
      "EntityType",
      "EntityID",
      "Action",
      "OldValues",
      "NewValues",
      "ChangedBy",
      "Reason",
      "CreatedAt"
    ]
  };

  Object.entries(schemas).forEach(([name, headers]) => {
    let sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
      sheet.appendRow(headers);
      sheet.setFrozenRows(1);
      return;
    }

    const existing = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    headers.forEach(header => {
      if (!existing.includes(header)) {
        sheet.getRange(
          1, sheet.getLastColumn() + 1
        ).setValue(header);
      }
    });
  });

  Logger.log("PAYROLL POLICY DATABASE INITIALIZED");
}


function createDriverPayrollPolicy(policy, createdBy) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverPayrollPolicies");

  if (!policy || !createdBy) {
    throw new Error("Policy and creator are required.");
  }

  const requiredFields = [
    "PolicyName",
    "MonthlyRequiredHours",
    "DailyOvertimeLimitMinutes",
    "MonthlyOvertimeLimitMinutes",
    "OvertimeMultiplier",
    "HourlyBaseRateRial",
    "EffectiveFrom"
  ];

  requiredFields.forEach(field => {
    if (policy[field] === undefined || policy[field] === "") {
      throw new Error("Missing field: " + field);
    }
  });

  if (
    Number(policy.MonthlyRequiredHours) <= 0 ||
    Number(policy.DailyOvertimeLimitMinutes) < 0 ||
    Number(policy.MonthlyOvertimeLimitMinutes) < 0 ||
    Number(policy.OvertimeMultiplier) < 1 ||
    Number(policy.HourlyBaseRateRial) < 0
  ) {
    throw new Error("Invalid policy values.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);

    const regionId = policy.RegionID || "GLOBAL";

    const versions = data.slice(1)
      .filter(r =>
        String(r[headers.indexOf("RegionID")]) === String(regionId)
      )
      .map(r => Number(r[headers.indexOf("Version")]) || 0);

    const version = versions.length
      ? Math.max(...versions) + 1
      : 1;

    const now = new Date();

    const values = {
      PolicyID: Utilities.getUuid(),
      RegionID: regionId,
      PolicyName: policy.PolicyName,
      MonthlyRequiredHours: Number(policy.MonthlyRequiredHours),
      DailyOvertimeLimitMinutes: Number(policy.DailyOvertimeLimitMinutes),
      MonthlyOvertimeLimitMinutes: Number(policy.MonthlyOvertimeLimitMinutes),
      OvertimeMultiplier: Number(policy.OvertimeMultiplier),
      HourlyBaseRateRial: Number(policy.HourlyBaseRateRial),
      EffectiveFrom: new Date(policy.EffectiveFrom),
      EffectiveTo: policy.EffectiveTo ? new Date(policy.EffectiveTo) : "",
      Version: version,
      Status: "DRAFT",
      CreatedBy: createdBy,
      CreatedAt: now,
      UpdatedAt: now
    };

    if (isNaN(values.EffectiveFrom.getTime())) {
      throw new Error("Invalid EffectiveFrom date.");
    }

    sheet.appendRow(headers.map(h => values[h] ?? ""));

    return {
      success: true,
      policyId: values.PolicyID,
      version: version,
      status: "DRAFT"
    };

  } finally {
    lock.releaseLock();
  }
}


function publishDriverPayrollPolicy(policyId, approvedBy) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverPayrollPolicies");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);

    const idCol = headers.indexOf("PolicyID");
    const statusCol = headers.indexOf("Status");
    const regionCol = headers.indexOf("RegionID");
    const versionCol = headers.indexOf("Version");

    const index = data.findIndex((r, i) =>
      i > 0 && String(r[idCol]) === String(policyId)
    );

    if (index < 1) {
      throw new Error("Policy not found.");
    }

    if (String(data[index][statusCol]) !== "DRAFT") {
      throw new Error("Only draft policies can be published.");
    }

    const regionId = data[index][regionCol];
    const version = data[index][versionCol];

    // جلوگیری از فعال بودن هم‌زمان چند سیاست برای یک منطقه
    for (let i = 1; i < data.length; i++) {
      if (
        i !== index &&
        String(data[i][regionCol]) === String(regionId) &&
        String(data[i][statusCol]) === "ACTIVE"
      ) {
        sheet.getRange(i + 1, statusCol + 1).setValue("ARCHIVED");
      }
    }

    sheet.getRange(index + 1, statusCol + 1).setValue("ACTIVE");

    const updatedCol = headers.indexOf("UpdatedAt");

    if (updatedCol >= 0) {
      sheet.getRange(index + 1, updatedCol + 1).setValue(new Date());
    }

    return {
      success: true,
      policyId: policyId,
      version: version,
      status: "ACTIVE",
      approvedBy: approvedBy
    };

  } finally {
    lock.releaseLock();
  }
}


function testPayrollPolicyLifecycle() {
  const policy = {
    RegionID: "TEST_REGION_001",
    PolicyName: "سیاست آزمایشی حقوق رانندگان",
    MonthlyRequiredHours: 176,
    DailyOvertimeLimitMinutes: 120,
    MonthlyOvertimeLimitMinutes: 3600,
    OvertimeMultiplier: 1.4,
    HourlyBaseRateRial: 1000000,
    EffectiveFrom: "2026-11-01"
  };

  const created = createDriverPayrollPolicy(
    policy,
    "TEST_PERMISSION_USER_001"
  );

  Logger.log("CREATED: " + JSON.stringify(created));

  const published = publishDriverPayrollPolicy(
    created.policyId,
    "TEST_PERMISSION_USER_001"
  );

  Logger.log("PUBLISHED: " + JSON.stringify(published));

  if (
    !published.success ||
    published.status !== "ACTIVE"
  ) {
    throw new Error("Payroll policy test failed.");
  }

  Logger.log("PAYROLL POLICY TEST PASSED");
}


function requestDriverOvertimeApproval(
  driverId,
  workDate,
  calculatedMinutes,
  regionId,
  policyId,
  requestedBy,
  reason
) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverOvertimeApprovals");
  const policies = ss.getSheetByName("DriverPayrollPolicies");

  if (!sheet || !policies) {
    throw new Error("Payroll sheets are not initialized.");
  }

  if (!driverId || !regionId || !policyId || !requestedBy) {
    throw new Error("Missing required information.");
  }

  calculatedMinutes = Number(calculatedMinutes);

  if (!Number.isInteger(calculatedMinutes) || calculatedMinutes <= 0) {
    throw new Error("Calculated overtime must be a positive integer.");
  }

  const dateParts = String(workDate).split("-").map(Number);

  if (
    dateParts.length !== 3 ||
    dateParts[0] < 2000 ||
    dateParts[1] < 1 || dateParts[1] > 12 ||
    dateParts[2] < 1 || dateParts[2] > 31
  ) {
    throw new Error("WorkDate must use YYYY-MM-DD format.");
  }

  const date = new Date(
    dateParts[0], dateParts[1] - 1, dateParts[2], 12
  );

  if (
    date.getFullYear() !== dateParts[0] ||
    date.getMonth() !== dateParts[1] - 1 ||
    date.getDate() !== dateParts[2]
  ) {
    throw new Error("Invalid work date.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const policyData = policies.getDataRange().getValues();
    const ph = policyData[0].map(String);

    const pIndex = policyData.findIndex((r, i) =>
      i > 0 && String(r[ph.indexOf("PolicyID")]) === String(policyId)
    );

    if (pIndex < 1) {
      throw new Error("Payroll policy not found.");
    }

    const p = policyData[pIndex];

    const getPolicy = name => p[ph.indexOf(name)];

    if (
      String(getPolicy("Status")) !== "ACTIVE" ||
      String(getPolicy("RegionID")) !== String(regionId)
    ) {
      throw new Error("Policy is not active for this region.");
    }

    const effectiveFrom = new Date(getPolicy("EffectiveFrom"));
    const effectiveTo = getPolicy("EffectiveTo")
      ? new Date(getPolicy("EffectiveTo"))
      : null;

    if (date < effectiveFrom || (effectiveTo && date > effectiveTo)) {
      throw new Error("Policy is not effective on the work date.");
    }

    const dailyLimit = Number(getPolicy("DailyOvertimeLimitMinutes"));

    if (calculatedMinutes > dailyLimit) {
      // درخواست کامل ثبت می‌شود؛ سقف در زمان تأیید اعمال خواهد شد.
      Logger.log("Calculated overtime exceeds daily policy limit.");
    }

    const data = sheet.getDataRange().getValues();
    const h = data[0].map(String);

    const col = name => h.indexOf(name);

    const dateKey = Utilities.formatDate(
      date, "Asia/Tehran", "yyyy-MM-dd"
    );

    // جلوگیری از درخواست تکراری برای یک راننده، روز و سیاست
    const duplicate = data.slice(1).some(r => {
      const storedDate = r[col("WorkDate")];

      const storedKey = storedDate instanceof Date
        ? Utilities.formatDate(storedDate, "Asia/Tehran", "yyyy-MM-dd")
        : String(storedDate).slice(0, 10);

      return (
        String(r[col("DriverID")]) === String(driverId) &&
        storedKey === dateKey &&
        String(r[col("PolicyID")]) === String(policyId)
      );
    });

    if (duplicate) {
      throw new Error("An overtime request already exists for this driver and date.");
    }

    const now = new Date();

    const values = {
      ApprovalID: Utilities.getUuid(),
      DriverID: driverId,
      RegionID: regionId,
      WorkDate: date,
      CalculatedMinutes: calculatedMinutes,
      ApprovedMinutes: 0,
      ApprovalStatus: "PENDING",
      ApprovedBy: "",
      ApprovalNote: reason || "",
      PolicyID: policyId,
      PolicyVersion: getPolicy("Version"),
      CreatedAt: now,
      UpdatedAt: now
    };

    sheet.appendRow(h.map(name => values[name] ?? ""));

    return {
      success: true,
      approvalId: values.ApprovalID,
      calculatedMinutes: calculatedMinutes,
      status: "PENDING"
    };

  } finally {
    lock.releaseLock();
  }
}


function reviewDriverOvertimeApproval(
  approvalId,
  decision,
  approvedMinutes,
  reviewerId,
  note
) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverOvertimeApprovals");
  const policies = ss.getSheetByName("DriverPayrollPolicies");

  if (!["APPROVED", "REJECTED"].includes(decision)) {
    throw new Error("Decision must be APPROVED or REJECTED.");
  }

  if (!approvalId || !reviewerId) {
    throw new Error("Approval ID and reviewer are required.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const data = sheet.getDataRange().getValues();
    const h = data[0].map(String);
    const c = name => h.indexOf(name);

    const index = data.findIndex((r, i) =>
      i > 0 && String(r[c("ApprovalID")]) === String(approvalId)
    );

    if (index < 1) {
      throw new Error("Overtime request not found.");
    }

    const row = data[index];

    if (String(row[c("ApprovalStatus")]) !== "PENDING") {
      throw new Error("Only pending requests can be reviewed.");
    }

    let finalMinutes = 0;

    if (decision === "APPROVED") {
      finalMinutes = Number(approvedMinutes);

      const calculated = Number(row[c("CalculatedMinutes")]);

      if (
        !Number.isInteger(finalMinutes) ||
        finalMinutes <= 0 ||
        finalMinutes > calculated
      ) {
        throw new Error("Approved minutes must be between 1 and calculated minutes.");
      }

      const policyData = policies.getDataRange().getValues();
      const ph = policyData[0].map(String);
      const pc = name => ph.indexOf(name);

      const policyRow = policyData.find((r, i) =>
        i > 0 &&
        String(r[pc("PolicyID")]) === String(row[c("PolicyID")]) &&
        String(r[pc("Version")]) === String(row[c("PolicyVersion")])
      );

      if (!policyRow) {
        throw new Error("The original payroll policy version was not found.");
      }

      if (!["ACTIVE", "ARCHIVED"].includes(
  String(policyRow[pc("Status")])
)) {
  throw new Error("The original policy is not valid.");
}

const workDate = new Date(row[c("WorkDate")]);
const effectiveFrom = new Date(policyRow[pc("EffectiveFrom")]);
const effectiveTo = policyRow[pc("EffectiveTo")]
  ? new Date(policyRow[pc("EffectiveTo")])
  : null;

if (
  workDate < effectiveFrom ||
  (effectiveTo && workDate > effectiveTo)
) {
  throw new Error("The policy was not effective on the work date.");
}

      const dailyLimit = Number(
        policyRow[pc("DailyOvertimeLimitMinutes")]
      );

      const monthlyLimit = Number(
        policyRow[pc("MonthlyOvertimeLimitMinutes")]
      );

      if (finalMinutes > dailyLimit) {
        throw new Error("Approved minutes exceed the daily limit.");
      }

      const targetDate = new Date(row[c("WorkDate")]);

      const targetMonth = Utilities.formatDate(
        targetDate, "Asia/Tehran", "yyyy-MM"
      );

      let alreadyApproved = 0;

      data.slice(1).forEach(r => {
        if (
          String(r[c("DriverID")]) === String(row[c("DriverID")]) &&
          String(r[c("PolicyID")]) === String(row[c("PolicyID")]) &&
          String(r[c("ApprovalStatus")]) === "APPROVED"
        ) {
          const d = new Date(r[c("WorkDate")]);

          const month = Utilities.formatDate(
            d, "Asia/Tehran", "yyyy-MM"
          );

          if (month === targetMonth) {
            alreadyApproved += Number(r[c("ApprovedMinutes")]) || 0;
          }
        }
      });

      if (alreadyApproved + finalMinutes > monthlyLimit) {
        throw new Error(
          "Approval exceeds the remaining monthly overtime limit."
        );
      }
    }

    sheet.getRange(index + 1, c("ApprovedMinutes") + 1)
      .setValue(finalMinutes);

    sheet.getRange(index + 1, c("ApprovalStatus") + 1)
      .setValue(decision);

    sheet.getRange(index + 1, c("ApprovedBy") + 1)
      .setValue(reviewerId);

    sheet.getRange(index + 1, c("ApprovalNote") + 1)
      .setValue(note || "");

    sheet.getRange(index + 1, c("UpdatedAt") + 1)
      .setValue(new Date());

    return {
      success: true,
      approvalId: approvalId,
      status: decision,
      approvedMinutes: finalMinutes
    };

  } finally {
    lock.releaseLock();
  }
}



function testDriverOvertimeApproval() {
  const request = requestDriverOvertimeApproval(
    "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc",
    "2026-11-04",
    150,
    "TEST_REGION_001",
    "7e6137e3-ecdc-4b58-97fb-ead977e647f2",
    "TEST_PERMISSION_USER_001",
    "اضافه‌کاری آزمایشی"
  );

  Logger.log("REQUEST: " + JSON.stringify(request));

  const review = reviewDriverOvertimeApproval(
    request.approvalId,
    "APPROVED",
    90,
    "TEST_PERMISSION_USER_001",
    "تأیید آزمایشی ۹۰ دقیقه"
  );

  Logger.log("REVIEW: " + JSON.stringify(review));

  if (
    !review.success ||
    review.status !== "APPROVED" ||
    review.approvedMinutes !== 90
  ) {
    throw new Error("Overtime approval test failed.");
  }

  Logger.log("DRIVER OVERTIME APPROVAL TEST PASSED");
}


function initializeDriverOvertimePaymentDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetName = "DriverOvertimePayments";

  const headers = [
    "PaymentID",
    "ApprovalID",
    "DriverID",
    "RegionID",
    "WorkDate",
    "ApprovedMinutes",
    "HourlyBaseRateRial",
    "OvertimeMultiplier",
    "AmountRial",
    "PolicyID",
    "PolicyVersion",
    "CalculationStatus",
    "CalculatedBy",
    "CalculatedAt"
  ];

  let sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  } else {
    const existing = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    headers.forEach(header => {
      if (!existing.includes(header)) {
        sheet.getRange(
          1, sheet.getLastColumn() + 1
        ).setValue(header);
      }
    });
  }

  Logger.log("OVERTIME PAYMENT DATABASE INITIALIZED");
}


function calculateDriverOvertimePayment(approvalId, calculatedBy) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const approvalSheet = ss.getSheetByName(
    "DriverOvertimeApprovals"
  );
  const policySheet = ss.getSheetByName(
    "DriverPayrollPolicies"
  );
  const paymentSheet = ss.getSheetByName(
    "DriverOvertimePayments"
  );

  if (!approvalSheet || !policySheet || !paymentSheet) {
    throw new Error("Payroll database is not initialized.");
  }

  if (!approvalId || !calculatedBy) {
    throw new Error("Approval ID and calculator are required.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const payments = paymentSheet.getDataRange().getValues();
    const paymentHeaders = payments[0].map(String);
    const pc = name => paymentHeaders.indexOf(name);

    // جلوگیری از محاسبه مجدد یک درخواست
    const existing = payments.find((r, i) =>
      i > 0 &&
      String(r[pc("ApprovalID")]) === String(approvalId)
    );

    if (existing) {
      return {
        success: true,
        alreadyCalculated: true,
        paymentId: existing[pc("PaymentID")],
        amountRial: Number(existing[pc("AmountRial")]),
        status: existing[pc("CalculationStatus")]
      };
    }

    const approvals = approvalSheet.getDataRange().getValues();
    const ah = approvals[0].map(String);
    const ac = name => ah.indexOf(name);

    const approval = approvals.find((r, i) =>
      i > 0 &&
      String(r[ac("ApprovalID")]) === String(approvalId)
    );

    if (!approval) {
      throw new Error("Overtime approval not found.");
    }

    if (String(approval[ac("ApprovalStatus")]) !== "APPROVED") {
      throw new Error("Only approved overtime can be paid.");
    }

    const approvedMinutes = Number(
      approval[ac("ApprovedMinutes")]
    );

    if (!Number.isInteger(approvedMinutes) || approvedMinutes <= 0) {
      throw new Error("Invalid approved overtime minutes.");
    }

    const policies = policySheet.getDataRange().getValues();
    const ph = policies[0].map(String);
    const pc2 = name => ph.indexOf(name);

    const policy = policies.find((r, i) =>
      i > 0 &&
      String(r[pc2("PolicyID")]) === String(approval[ac("PolicyID")]) &&
      String(r[pc2("Version")]) === String(approval[ac("PolicyVersion")])
    );

    if (!policy) {
      throw new Error("Original payroll policy version not found.");
    }

    if (!["ACTIVE", "ARCHIVED"].includes(
      String(policy[pc2("Status")])
    )) {
      throw new Error("Original payroll policy is invalid.");
    }

    const workDate = new Date(approval[ac("WorkDate")]);
    const effectiveFrom = new Date(policy[pc2("EffectiveFrom")]);
    const effectiveTo = policy[pc2("EffectiveTo")]
      ? new Date(policy[pc2("EffectiveTo")])
      : null;

    if (
      isNaN(workDate.getTime()) ||
      workDate < effectiveFrom ||
      (effectiveTo && workDate > effectiveTo)
    ) {
      throw new Error("Policy was not effective on the work date.");
    }

    const hourlyRate = Number(policy[pc2("HourlyBaseRateRial")]);
    const multiplier = Number(policy[pc2("OvertimeMultiplier")]);

    if (
      !Number.isFinite(hourlyRate) ||
      hourlyRate < 0 ||
      !Number.isFinite(multiplier) ||
      multiplier < 1
    ) {
      throw new Error("Invalid payroll policy rate or multiplier.");
    }

    // محاسبه بر اساس ریال و گرد کردن به نزدیک‌ترین ریال
    const amountRial = Math.round(
      hourlyRate * multiplier * approvedMinutes / 60
    );

    const paymentId = Utilities.getUuid();
    const now = new Date();

    const record = {
      PaymentID: paymentId,
      ApprovalID: approvalId,
      DriverID: approval[ac("DriverID")],
      RegionID: approval[ac("RegionID")],
      WorkDate: workDate,
      ApprovedMinutes: approvedMinutes,
      HourlyBaseRateRial: hourlyRate,
      OvertimeMultiplier: multiplier,
      AmountRial: amountRial,
      PolicyID: approval[ac("PolicyID")],
      PolicyVersion: approval[ac("PolicyVersion")],
      CalculationStatus: "CALCULATED",
      CalculatedBy: calculatedBy,
      CalculatedAt: now
    };

    paymentSheet.appendRow(
      paymentHeaders.map(h => record[h] ?? "")
    );

    return {
      success: true,
      alreadyCalculated: false,
      paymentId: paymentId,
      driverId: record.DriverID,
      approvedMinutes: approvedMinutes,
      hourlyRateRial: hourlyRate,
      multiplier: multiplier,
      amountRial: amountRial,
      status: "CALCULATED"
    };

  } finally {
    lock.releaseLock();
  }
}



function testDriverOvertimePayment() {
  const approvalId = "0b8dbb62-8534-44bd-88d6-b4c5e66cab8c";

  const first = calculateDriverOvertimePayment(
    approvalId,
    "TEST_PERMISSION_USER_001"
  );

  Logger.log("FIRST CALCULATION: " + JSON.stringify(first));

  if (
    !first.success ||
    first.amountRial !== 2100000 ||
    first.approvedMinutes !== 90
  ) {
    throw new Error("Overtime payment calculation failed.");
  }

  // اجرای دوباره نباید رکورد یا مبلغ جدید ایجاد کند
  const second = calculateDriverOvertimePayment(
    approvalId,
    "TEST_PERMISSION_USER_001"
  );

  Logger.log("SECOND CALCULATION: " + JSON.stringify(second));

  if (
    !second.success ||
    !second.alreadyCalculated ||
    second.paymentId !== first.paymentId ||
    second.amountRial !== first.amountRial
  ) {
    throw new Error("Duplicate payment prevention failed.");
  }

  Logger.log("OVERTIME PAYMENT TEST PASSED");
}


function upgradeDriverMonthlyPayrollReport() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverMonthlyWorkReports");

  if (!sheet) {
    throw new Error("DriverMonthlyWorkReports sheet not found.");
  }

  const newColumns = [
    "CalculatedOvertimeMinutes",
    "ApprovedOvertimeMinutes",
    "OvertimeAmountRial",
    "PayrollStatus",
    "PayrollCalculatedAt",
    "PayrollCalculatedBy"
  ];

  const lastColumn = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastColumn)
    .getValues()[0].map(String);

  newColumns.forEach(column => {
    if (!headers.includes(column)) {
      sheet.getRange(1, sheet.getLastColumn() + 1)
        .setValue(column);
    }
  });

  Logger.log("MONTHLY PAYROLL REPORT SCHEMA UPGRADED");
}


function generateDriverMonthlyPayrollReport(
  driverId,
  year,
  month,
  calculatedBy
) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const workReports = ss.getSheetByName("DriverMonthlyWorkReports");
  const payments = ss.getSheetByName("DriverOvertimePayments");
  const approvals = ss.getSheetByName("DriverOvertimeApprovals");

  if (!workReports || !payments || !approvals) {
    throw new Error("Required payroll sheets are missing.");
  }

  year = Number(year);
  month = Number(month);

  if (
    !driverId ||
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 || month > 12 ||
    !calculatedBy
  ) {
    throw new Error("Invalid report parameters.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    // گزارش کارکرد ماهانه موجود
    const reportData = workReports.getDataRange().getValues();
    const rh = reportData[0].map(String);
    const rc = name => rh.indexOf(name);

    const reportIndex = reportData.findIndex((r, i) =>
      i > 0 &&
      String(r[rc("DriverID")]) === String(driverId) &&
      Number(r[rc("Year")]) === year &&
      Number(r[rc("Month")]) === month
    );

    if (reportIndex < 1) {
      throw new Error("Monthly work report not found. Calculate monthly work first.");
    }

    
const approvalStatusCol = rc("PayrollApprovalStatus");
const payrollStatusCol = rc("PayrollStatus");

const approvalStatus = approvalStatusCol >= 0
  ? String(reportData[reportIndex][approvalStatusCol] || "")
  : "";

const payrollStatus = payrollStatusCol >= 0
  ? String(reportData[reportIndex][payrollStatusCol] || "")
  : "";

if (
  ["APPROVED", "LOCKED"].includes(approvalStatus) ||
  payrollStatus === "LOCKED"
) {
  throw new Error("Approved payroll report cannot be recalculated.");
}


    const work = reportData[reportIndex];

    const getWork = name => {
      const index = rc(name);
      return index >= 0 ? Number(work[index]) || 0 : 0;
    };

    const regionIndex = rc("RegionID");
    const regionId = regionIndex >= 0 ? work[regionIndex] : "";

    // جمع اضافه‌کاری محاسبه‌شده و تأییدشده
    const approvalData = approvals.getDataRange().getValues();
    const ah = approvalData[0].map(String);
    const ac = name => ah.indexOf(name);

    let calculatedOvertimeMinutes = 0;
    let approvedOvertimeMinutes = 0;

    approvalData.slice(1).forEach(row => {
      if (
        String(row[ac("DriverID")]) !== String(driverId) ||
        String(row[ac("ApprovalStatus")]) === "REJECTED"
      ) {
        return;
      }

     const date = new Date(row[ac("WorkDate")]);
const dateKey = Utilities.formatDate(
  date, "Asia/Tehran", "yyyy-MM"
);

if (dateKey !==
    year + "-" + String(month).padStart(2, "0")) {
  return;
}

      calculatedOvertimeMinutes +=
        Number(row[ac("CalculatedMinutes")]) || 0;

      if (String(row[ac("ApprovalStatus")]) === "APPROVED") {
        approvedOvertimeMinutes +=
          Number(row[ac("ApprovedMinutes")]) || 0;
      }
    });

    // جمع مبلغ اضافه‌کاری محاسبه‌شده
    const paymentData = payments.getDataRange().getValues();
    const ph = paymentData[0].map(String);
    const pc = name => ph.indexOf(name);

    let overtimeAmountRial = 0;

    paymentData.slice(1).forEach(row => {
      if (String(row[pc("DriverID")]) !== String(driverId)) {
        return;
      }

      const date = new Date(row[pc("WorkDate")]);
const dateKey = Utilities.formatDate(
  date, "Asia/Tehran", "yyyy-MM"
);

if (dateKey ===
    year + "-" + String(month).padStart(2, "0")) {
  overtimeAmountRial += Number(row[pc("AmountRial")]) || 0;
}
    });

    const values = {
      CalculatedOvertimeMinutes: calculatedOvertimeMinutes,
      ApprovedOvertimeMinutes: approvedOvertimeMinutes,
      OvertimeAmountRial: overtimeAmountRial,
      PayrollStatus: "CALCULATED",
      PayrollCalculatedAt: new Date(),
      PayrollCalculatedBy: calculatedBy
    };

    // به‌روزرسانی همان ردیف گزارش ماهانه
    Object.entries(values).forEach(([name, value]) => {
      const column = rc(name);

      if (column >= 0) {
        workReports.getRange(
          reportIndex + 1,
          column + 1
        ).setValue(value);
      }
    });

    return {
      success: true,
      driverId: driverId,
      regionId: regionId,
      year: year,
      month: month,
      requiredMinutes: getWork("RequiredMinutes"),
      workedMinutes: getWork("WorkedMinutes"),
      leaveMinutes: getWork("LeaveMinutes"),
      missionMinutes: getWork("MissionMinutes"),
      overtimeCalculatedMinutes: calculatedOvertimeMinutes,
      overtimeApprovedMinutes: approvedOvertimeMinutes,
      overtimeAmountRial: overtimeAmountRial,
      undertimeMinutes: getWork("UndertimeMinutes"),
      absentDays: getWork("AbsentDays"),
      lateDays: getWork("LateDays"),
      payrollStatus: "CALCULATED"
    };

  } finally {
    lock.releaseLock();
  }
}


function testDriverMonthlyPayrollReport() {
  const driverId = "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc";

  // ابتدا گزارش کارکرد ماه نوامبر را ایجاد یا محاسبه می‌کنیم
  const workResult = calculateDriverMonthlyWork(
    driverId,
    2026,
    11
  );

  Logger.log("WORK REPORT: " + JSON.stringify(workResult));

  if (!workResult.success) {
    throw new Error("Monthly work calculation failed.");
  }

  const result = generateDriverMonthlyPayrollReport(
    driverId,
    2026,
    11,
    "TEST_PERMISSION_USER_001"
  );

  Logger.log("PAYROLL REPORT: " + JSON.stringify(result));

  if (
    !result.success ||
    result.overtimeApprovedMinutes !== 90 ||
    result.overtimeAmountRial !== 2100000
  ) {
    throw new Error("Monthly payroll report test failed.");
  }

  Logger.log("MONTHLY PAYROLL REPORT TEST PASSED");
}


function diagnoseMonthlyWorkReport() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverMonthlyWorkReports");

  if (!sheet) {
    throw new Error("DriverMonthlyWorkReports sheet not found.");
  }

  const data = sheet.getDataRange().getValues();

  Logger.log("HEADERS: " + JSON.stringify(data[0]));

  const driverId = "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc";

  const matches = data.slice(1).filter(row =>
    String(row[1]) === String(driverId)
  );

  Logger.log("DRIVER ROWS: " + JSON.stringify(matches));

  data.slice(1).forEach((row, index) => {
    if (String(row[1]) === driverId) {
      Logger.log(
        "ROW " + (index + 2) + ": " + JSON.stringify(row)
      );
    }
  });

  Logger.log("TOTAL ROWS: " + data.length);
}


/**
 * ذخیره گزارش ماهانه کارکرد راننده
 * نسخه اصلاح‌شده با تشخیص خودکار RegionID
 *
 * نکته:
 * ستون‌های خارج از مقادیر محاسباتی را هنگام ویرایش حفظ می‌کند.
 * گزارش‌های در حال تأیید، تأییدشده و قفل‌شده قابل بازنویسی نیستند.
 */
function saveDriverMonthlyWorkReport(driverId, year, month, result) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("DriverMonthlyWorkReports");

    if (!sheet) {
      throw new Error("شیت DriverMonthlyWorkReports پیدا نشد.");
    }

    if (!driverId || !year || !month || !result) {
      throw new Error("اطلاعات ورودی گزارش ناقص است.");
    }

    const headers = sheet
      .getRange(1, 1, 1, sheet.getLastColumn())
      .getValues()[0]
      .map(h => String(h).trim());

    const requiredColumns = [
      "ReportID",
      "DriverID",
      "RegionID",
      "Year",
      "Month",
      "RequiredMinutes",
      "WorkedMinutes",
      "LeaveMinutes",
      "MissionMinutes",
      "OvertimeMinutes",
      "UndertimeMinutes",
      "AbsentDays",
      "LateDays",
      "ReportStatus",
      "CreatedAt",
      "UpdatedAt"
    ];

    requiredColumns.forEach(name => {
      if (headers.indexOf(name) < 0) {
        throw new Error("ستون ضروری وجود ندارد: " + name);
      }
    });

    const data = sheet.getDataRange().getValues();

    const col = name => headers.indexOf(name);

    // تشخیص منطقه از سوابق همان ماه
    const regionResult = resolveDriverRegionForMonth(
      driverId,
      year,
      month
    );

    const regionId = regionResult.regionId;

    if (!regionId) {
      throw new Error(
        "منطقه راننده برای این ماه مشخص نشد. " +
        "ابتدا سوابق شیفت، حضور کاری یا اضافه‌کاری را بررسی کنید."
      );
    }

    // پیدا کردن گزارش قبلی راننده
    let reportIndex = -1;

    for (let i = 1; i < data.length; i++) {
      if (
        String(data[i][col("DriverID")]) === String(driverId) &&
        Number(data[i][col("Year")]) === Number(year) &&
        Number(data[i][col("Month")]) === Number(month)
      ) {
        reportIndex = i;
        break;
      }
    }

    // جلوگیری از بازنویسی گزارش‌های حساس
    if (reportIndex >= 1) {
      const oldRow = data[reportIndex];

      const approvalIndex = col("PayrollApprovalStatus");
      const payrollStatusIndex = col("PayrollStatus");

      const approvalStatus = approvalIndex >= 0
        ? String(oldRow[approvalIndex] || "")
        : "";

      const payrollStatus = payrollStatusIndex >= 0
        ? String(oldRow[payrollStatusIndex] || "")
        : "";

      if (
        ["PENDING_APPROVAL", "APPROVED", "LOCKED"]
          .includes(approvalStatus) ||
        payrollStatus === "LOCKED"
      ) {
        throw new Error(
          "این گزارش در مرحله تأیید یا قفل نهایی قرار دارد و قابل بازنویسی نیست."
        );
      }
    }

    const now = new Date();

    const values = {
      DriverID: driverId,
      RegionID: regionId,
      Year: Number(year),
      Month: Number(month),

      RequiredMinutes: Number(result.requiredMinutes || 0),
      WorkedMinutes: Number(result.workedMinutes || 0),
      LeaveMinutes: Number(result.leaveMinutes || 0),
      MissionMinutes: Number(result.missionMinutes || 0),
      OvertimeMinutes: Number(result.overtimeMinutes || 0),
      UndertimeMinutes: Number(result.undertimeMinutes || 0),
      AbsentDays: Number(result.absentDays || 0),
      LateDays: Number(result.lateDays || 0),

      ReportStatus: "CALCULATED",
      UpdatedAt: now
    };

    let reportId;

    if (reportIndex >= 1) {
      reportId = data[reportIndex][col("ReportID")];

      // به‌روزرسانی گزارش موجود، بدون پاک کردن ستون‌های دیگر
      const oldRow = data[reportIndex];

      const newRow = headers.map((header, index) => {
        if (Object.prototype.hasOwnProperty.call(values, header)) {
          return values[header];
        }

        return oldRow[index];
      });

      sheet
        .getRange(reportIndex + 1, 1, 1, headers.length)
        .setValues([newRow]);

    } else {
      reportId = Utilities.getUuid();

      values.ReportID = reportId;
      values.CreatedAt = now;

      const newRow = headers.map(header => {
        return Object.prototype.hasOwnProperty.call(values, header)
          ? values[header]
          : "";
      });

      sheet.appendRow(newRow);
    }

    return {
      success: true,
      reportId: reportId,
      driverId: driverId,
      regionId: regionId,
      year: Number(year),
      month: Number(month),
      status: "CALCULATED",
      regionSource: regionResult.source
    };

  } finally {
    lock.releaseLock();
  }
}


function testSaveMonthlyWorkReport() {
  const driverId = "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc";

  const result = calculateDriverMonthlyWork(
    driverId,
    2026,
    11
  );

  Logger.log("CALCULATION: " + JSON.stringify(result));

  const saved = saveDriverMonthlyWorkReport(
    driverId,
    2026,
    11,
    result
  );

  Logger.log("SAVED: " + JSON.stringify(saved));

  if (!saved.success) {
    throw new Error("Saving monthly report failed.");
  }

  Logger.log("MONTHLY WORK REPORT SAVE TEST PASSED");
}



function upgradePayrollFinalApprovalSchema() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverMonthlyWorkReports");

  if (!sheet) {
    throw new Error("DriverMonthlyWorkReports not found.");
  }

  const columns = [
    "PayrollApprovalStatus",
    "PayrollApprovedBy",
    "PayrollApprovedAt",
    "PayrollApprovalNote",
    "PayrollSnapshotJSON",
    "PayrollLockedAt"
  ];

  columns.forEach(name => {
    const headers = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    if (!headers.includes(name)) {
      sheet.getRange(1, sheet.getLastColumn() + 1)
        .setValue(name);
    }
  });

  Logger.log("FINAL PAYROLL APPROVAL SCHEMA READY");
}



function submitPayrollReportForApproval(reportId, submittedBy) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverMonthlyWorkReports");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);
    const col = name => headers.indexOf(name);

    const index = data.findIndex((r, i) =>
      i > 0 && String(r[col("ReportID")]) === String(reportId)
    );

    if (index < 1) {
      throw new Error("Payroll report not found.");
    }

    const row = data[index];

    const currentStatus = String(
      row[col("PayrollApprovalStatus")] || "DRAFT"
    );

    if (!["DRAFT", "REJECTED"].includes(currentStatus)) {
      throw new Error("Report cannot be submitted in its current status.");
    }

    if (String(row[col("PayrollStatus")]) !== "CALCULATED") {
      throw new Error("Report must be calculated before submission.");
    }

    const amount = Number(row[col("OvertimeAmountRial")]) || 0;

    if (amount < 0) {
      throw new Error("Invalid payroll amount.");
    }

    sheet.getRange(index + 1, col("PayrollApprovalStatus") + 1)
      .setValue("PENDING_APPROVAL");

    sheet.getRange(index + 1, col("PayrollApprovalNote") + 1)
      .setValue("Submitted by: " + submittedBy);

    Logger.log("PAYROLL REPORT SUBMITTED");

    return {
      success: true,
      reportId: reportId,
      status: "PENDING_APPROVAL"
    };

  } finally {
    lock.releaseLock();
  }
}



function approvePayrollReport(reportId, reviewerId, note) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverMonthlyWorkReports");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);
    const col = name => headers.indexOf(name);

    const index = data.findIndex((r, i) =>
      i > 0 && String(r[col("ReportID")]) === String(reportId)
    );

    if (index < 1) {
      throw new Error("Payroll report not found.");
    }

    const row = data[index];

    if (
      String(row[col("PayrollApprovalStatus")]) !==
      "PENDING_APPROVAL"
    ) {
      throw new Error("Only pending reports can be approved.");
    }

    const snapshot = {
      reportId: reportId,
      driverId: row[col("DriverID")],
      regionId: row[col("RegionID")],
      year: row[col("Year")],
      month: row[col("Month")],
      requiredMinutes: row[col("RequiredMinutes")],
      workedMinutes: row[col("WorkedMinutes")],
      leaveMinutes: row[col("LeaveMinutes")],
      missionMinutes: row[col("MissionMinutes")],
      calculatedOvertimeMinutes: row[col("CalculatedOvertimeMinutes")],
      approvedOvertimeMinutes: row[col("ApprovedOvertimeMinutes")],
      overtimeAmountRial: row[col("OvertimeAmountRial")],
      approvedBy: reviewerId,
      approvedAt: new Date().toISOString(),
      note: note || ""
    };

    const now = new Date();

    sheet.getRange(index + 1, col("PayrollApprovalStatus") + 1)
      .setValue("APPROVED");

    sheet.getRange(index + 1, col("PayrollApprovedBy") + 1)
      .setValue(reviewerId);

    sheet.getRange(index + 1, col("PayrollApprovedAt") + 1)
      .setValue(now);

    sheet.getRange(index + 1, col("PayrollApprovalNote") + 1)
      .setValue(note || "");

    sheet.getRange(index + 1, col("PayrollSnapshotJSON") + 1)
      .setValue(JSON.stringify(snapshot));

    sheet.getRange(index + 1, col("PayrollLockedAt") + 1)
      .setValue(now);

    sheet.getRange(index + 1, col("PayrollStatus") + 1)
      .setValue("LOCKED");

    return {
      success: true,
      reportId: reportId,
      status: "APPROVED",
      locked: true,
      amountRial: snapshot.overtimeAmountRial
    };

  } finally {
    lock.releaseLock();
  }
}



function rejectPayrollReport(reportId, reviewerId, reason) {
  if (!reason || !String(reason).trim()) {
    throw new Error("Rejection reason is required.");
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverMonthlyWorkReports");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);
    const col = name => headers.indexOf(name);

    const index = data.findIndex((r, i) =>
      i > 0 && String(r[col("ReportID")]) === String(reportId)
    );

    if (index < 1) {
      throw new Error("Payroll report not found.");
    }

    if (
      String(data[index][col("PayrollApprovalStatus")]) !==
      "PENDING_APPROVAL"
    ) {
      throw new Error("Only pending reports can be rejected.");
    }

    sheet.getRange(index + 1, col("PayrollApprovalStatus") + 1)
      .setValue("REJECTED");

    sheet.getRange(index + 1, col("PayrollApprovalNote") + 1)
      .setValue("Rejected by " + reviewerId + ": " + reason);

    return {
      success: true,
      reportId: reportId,
      status: "REJECTED"
    };

  } finally {
    lock.releaseLock();
  }
}



function getMonthlyRegionalPayrollSummary(year, month) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName("DriverMonthlyWorkReports");

  if (!sheet) {
    throw new Error("Monthly payroll report sheet not found.");
  }

  year = Number(year);
  month = Number(month);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 || month > 12
  ) {
    throw new Error("Invalid year or month.");
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);
  const col = name => headers.indexOf(name);

  const summary = {};
  const total = {
    drivers: 0,
    approvedDrivers: 0,
    pendingDrivers: 0,
    approvedOvertimeMinutes: 0,
    approvedAmountRial: 0,
    pendingAmountRial: 0
  };

  data.slice(1).forEach(row => {
    if (
      Number(row[col("Year")]) !== year ||
      Number(row[col("Month")]) !== month
    ) {
      return;
    }

    const regionId = String(row[col("RegionID")] || "UNASSIGNED");
    const status = String(row[col("PayrollApprovalStatus")] || "DRAFT");

    if (!summary[regionId]) {
      summary[regionId] = {
        regionId: regionId,
        drivers: 0,
        approvedDrivers: 0,
        pendingDrivers: 0,
        approvedOvertimeMinutes: 0,
        approvedAmountRial: 0,
        pendingAmountRial: 0
      };
    }

    const item = summary[regionId];
    const amount = Number(row[col("OvertimeAmountRial")]) || 0;

    item.drivers++;
    total.drivers++;

    if (["APPROVED", "LOCKED"].includes(status)) {
      item.approvedDrivers++;
      item.approvedOvertimeMinutes +=
        Number(row[col("ApprovedOvertimeMinutes")]) || 0;
      item.approvedAmountRial += amount;

      total.approvedDrivers++;
      total.approvedOvertimeMinutes +=
        Number(row[col("ApprovedOvertimeMinutes")]) || 0;
      total.approvedAmountRial += amount;

    } else if (status === "PENDING_APPROVAL") {
      item.pendingDrivers++;
      item.pendingAmountRial += amount;

      total.pendingDrivers++;
      total.pendingAmountRial += amount;
    }
  });

  return {
    success: true,
    year: year,
    month: month,
    regions: Object.values(summary),
    total: total
  };
}



function testFinalPayrollApproval() {
  const reportId = "aded1507-31e9-4e26-804e-f1709506f044";

  const submitted = submitPayrollReportForApproval(
    reportId,
    "TEST_PERMISSION_USER_001"
  );

  Logger.log("SUBMITTED: " + JSON.stringify(submitted));

  const approved = approvePayrollReport(
    reportId,
    "TEST_PERMISSION_USER_001",
    "تأیید آزمایشی گزارش حقوق"
  );

  Logger.log("APPROVED: " + JSON.stringify(approved));

  if (
    !approved.success ||
    !approved.locked ||
    approved.amountRial !== 2100000
  ) {
    throw new Error("Final payroll approval test failed.");
  }

  const summary = getMonthlyRegionalPayrollSummary(2026, 11);

  Logger.log("REGIONAL SUMMARY: " + JSON.stringify(summary));

  if (
    !summary.success ||
    summary.total.approvedAmountRial !== 2100000
  ) {
    throw new Error("Regional payroll summary test failed.");
  }

  Logger.log("FINAL PAYROLL APPROVAL TEST PASSED");
}


/**
 * تشخیص منطقه راننده در یک ماه مشخص
 * منابع:
 * 1) DriverWorkSessions
 * 2) DriverShiftAssignments + DriverShifts
 * 3) DriverOvertimeApprovals
 *
 * اگر چند منطقه متفاوت پیدا شود، از ثبت گزارش جلوگیری می‌کند.
 */

/**
 * تشخیص منطقه راننده در یک ماه مشخص
 * منطقه از سوابق کاری، شیفت‌ها و اضافه‌کاری استخراج می‌شود.
 *
 * ورودی:
 * driverId: شناسه راننده
 * year: سال میلادی
 * month: ماه میلادی (1 تا 12)
 *
 * خروجی:
 * {
 *   success: true,
 *   regionId: "...",
 *   source: "MONTHLY_RECORDS"
 * }
 */
function resolveDriverRegionForMonth(driverId, year, month) {

  const timeZone = "Asia/Tehran";

  // اعتبارسنجی ورودی‌ها
  if (!driverId) {
    throw new Error("شناسه راننده الزامی است.");
  }

  year = Number(year);
  month = Number(month);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new Error("سال یا ماه واردشده معتبر نیست.");
  }

  const targetMonth =
    String(year) + "-" + String(month).padStart(2, "0");

  const regionIds = new Set();

  // افزودن منطقه معتبر به مجموعه
  function addRegion(regionId) {
    const value = String(regionId || "").trim();

    if (value && value !== "UNASSIGNED") {
      regionIds.add(value);
    }
  }

  // بررسی اینکه تاریخ متعلق به ماه موردنظر است
  function isTargetMonth(dateValue) {

    if (!dateValue) return false;

    let date;

    if (dateValue instanceof Date) {
      date = dateValue;
    } else {
      date = new Date(dateValue);
    }

    if (isNaN(date.getTime())) {
      return false;
    }

    const formattedDate = Utilities.formatDate(
      date,
      timeZone,
      "yyyy-MM"
    );

    return formattedDate === targetMonth;
  }

  // دریافت اطلاعات یک شیت
  function getSheetData(sheetName) {

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      return {
        headers: [],
        rows: []
      };
    }

    if (sheet.getLastRow() < 2) {
      return {
        headers: [],
        rows: []
      };
    }

    const values = sheet.getDataRange().getValues();

    return {
      headers: values[0].map(function(header) {
        return String(header).trim();
      }),
      rows: values.slice(1)
    };
  }

  // پیدا کردن شماره ستون
  function getColumnIndex(headers, columnName) {
    return headers.indexOf(columnName);
  }

  // ==================================================
  // منبع اول: DriverWorkSessions
  // ==================================================

  const workData = getSheetData("DriverWorkSessions");

  const wDriver = getColumnIndex(
    workData.headers,
    "DriverID"
  );

  const wRegion = getColumnIndex(
    workData.headers,
    "RegionID"
  );

  const wStart = getColumnIndex(
    workData.headers,
    "StartedAt"
  );

  if (
    wDriver >= 0 &&
    wRegion >= 0 &&
    wStart >= 0
  ) {

    workData.rows.forEach(function(row) {

      const sameDriver =
        String(row[wDriver]) === String(driverId);

      const sameMonth =
        isTargetMonth(row[wStart]);

      if (sameDriver && sameMonth) {
        addRegion(row[wRegion]);
      }

    });
  }

  // ==================================================
  // منبع دوم: DriverShiftAssignments + DriverShifts
  // ==================================================

  const assignmentData = getSheetData(
    "DriverShiftAssignments"
  );

  const shiftData = getSheetData(
    "DriverShifts"
  );

  const aDriver = getColumnIndex(
    assignmentData.headers,
    "DriverID"
  );

  const aShift = getColumnIndex(
    assignmentData.headers,
    "ShiftID"
  );

  const aDate = getColumnIndex(
    assignmentData.headers,
    "WorkDate"
  );

  const aStatus = getColumnIndex(
    assignmentData.headers,
    "AssignmentStatus"
  );

  const sId = getColumnIndex(
    shiftData.headers,
    "ShiftID"
  );

  const sRegion = getColumnIndex(
    shiftData.headers,
    "RegionID"
  );

  if (
    aDriver >= 0 &&
    aShift >= 0 &&
    aDate >= 0 &&
    sId >= 0 &&
    sRegion >= 0
  ) {

    const shiftRegionMap = {};

    // ساخت ارتباط شناسه شیفت با منطقه
    shiftData.rows.forEach(function(row) {

      const shiftId = String(row[sId] || "");

      if (shiftId) {
        shiftRegionMap[shiftId] = row[sRegion];
      }

    });

    // بررسی شیفت‌های راننده
    assignmentData.rows.forEach(function(row) {

      const sameDriver =
        String(row[aDriver]) === String(driverId);

      const sameMonth =
        isTargetMonth(row[aDate]);

      const assignmentStatusValid =
        aStatus < 0 ||
        String(row[aStatus] || "ASSIGNED") === "ASSIGNED";

      if (
        sameDriver &&
        sameMonth &&
        assignmentStatusValid
      ) {

        const shiftId = String(row[aShift] || "");

        addRegion(shiftRegionMap[shiftId]);
      }

    });
  }

  // ==================================================
  // منبع سوم: DriverOvertimeApprovals
  // ==================================================

  const overtimeData = getSheetData(
    "DriverOvertimeApprovals"
  );

  const oDriver = getColumnIndex(
    overtimeData.headers,
    "DriverID"
  );

  const oRegion = getColumnIndex(
    overtimeData.headers,
    "RegionID"
  );

  const oDate = getColumnIndex(
    overtimeData.headers,
    "WorkDate"
  );

  if (
    oDriver >= 0 &&
    oRegion >= 0 &&
    oDate >= 0
  ) {

    overtimeData.rows.forEach(function(row) {

      const sameDriver =
        String(row[oDriver]) === String(driverId);

      const sameMonth =
        isTargetMonth(row[oDate]);

      if (sameDriver && sameMonth) {
        addRegion(row[oRegion]);
      }

    });
  }

  // ==================================================
  // تعیین نتیجه نهایی
  // ==================================================

  const foundRegions = Array.from(regionIds);

  // هیچ منطقه‌ای پیدا نشده است
  if (foundRegions.length === 0) {

    return {
      success: true,
      regionId: "",
      source: "NOT_FOUND"
    };

  }

  // راننده در چند منطقه فعالیت داشته است
  if (foundRegions.length > 1) {

    throw new Error(
      "راننده در ماه " +
      targetMonth +
      " به چند منطقه منتسب شده است: " +
      foundRegions.join(", ") +
      ". ابتدا باید منطقه گزارش مشخص شود."
    );

  }

  // فقط یک منطقه پیدا شده است
  return {
    success: true,
    regionId: foundRegions[0],
    source: "MONTHLY_RECORDS"
  };

}


function testResolveDriverRegion() {

  const result = resolveDriverRegionForMonth(
    "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc",
    2026,
    11
  );

  Logger.log(
    "REGION RESULT: " + JSON.stringify(result)
  );

}


function testSaveMonthlyWorkReportWithRegion() {

  const driverId = "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc";

  const year = 2026;
  const month = 12;

  // تشخیص منطقه
  const regionResult = resolveDriverRegionForMonth(
    driverId,
    year,
    month
  );

  Logger.log(
    "REGION CHECK: " + JSON.stringify(regionResult)
  );

  if (!regionResult.regionId) {
    throw new Error(
      "منطقه راننده برای این ماه مشخص نشده است. ذخیره متوقف شد."
    );
  }

  // داده آزمایشی مستقل
  const testResult = {
    requiredMinutes: 0,
    workedMinutes: 0,
    leaveMinutes: 0,
    missionMinutes: 0,
    overtimeMinutes: 0,
    undertimeMinutes: 0,
    absentDays: 0,
    lateDays: 0
  };

  // ذخیره گزارش
  const saved = saveDriverMonthlyWorkReport(
    driverId,
    year,
    month,
    testResult
  );

  Logger.log(
    "SAVED REPORT: " + JSON.stringify(saved)
  );

  if (saved.regionId !== "TEST_REGION_001") {
    throw new Error(
      "منطقه گزارش به‌درستی ذخیره نشده است."
    );
  }

  Logger.log("MONTHLY REGION SAVE TEST PASSED");

}



function testIndependentRegionalPayrollReport() {

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const driverId = "TEST_PAYROLL_REGION_DRIVER_202612";
    const regionId = "TEST_REGION_001";

    const year = 2026;
    const month = 12;

    const workDate = new Date(
      "2026-12-01T09:00:00+03:30"
    );

    // ------------------------------------------
    // 1. بررسی وجود شیت سوابق کاری
    // ------------------------------------------

    const workSheet = ss.getSheetByName(
      "DriverWorkSessions"
    );

    if (!workSheet) {
      throw new Error(
        "شیت DriverWorkSessions پیدا نشد."
      );
    }

    const workData = workSheet.getDataRange().getValues();

    const workHeaders = workData[0].map(function(h) {
      return String(h).trim();
    });

    const requiredWorkColumns = [
      "WorkSessionID",
      "DriverID",
      "RegionID",
      "StartedAt"
    ];

    requiredWorkColumns.forEach(function(name) {
      if (workHeaders.indexOf(name) < 0) {
        throw new Error(
          "ستون موردنیاز در DriverWorkSessions وجود ندارد: " +
          name
        );
      }
    });

    // ------------------------------------------
    // 2. جلوگیری از ایجاد سابقه تکراری
    // ------------------------------------------

    const driverCol = workHeaders.indexOf("DriverID");
    const regionCol = workHeaders.indexOf("RegionID");
    const startCol = workHeaders.indexOf("StartedAt");

    let sessionExists = false;

    for (let i = 1; i < workData.length; i++) {

      const sameDriver =
        String(workData[i][driverCol]) === driverId;

      const sameRegion =
        String(workData[i][regionCol]) === regionId;

      const startValue = workData[i][startCol];

      const sameMonth =
        startValue instanceof Date &&
        Utilities.formatDate(
          startValue,
          "Asia/Tehran",
          "yyyy-MM"
        ) === "2026-12";

      if (sameDriver && sameRegion && sameMonth) {
        sessionExists = true;
        break;
      }
    }

    // ------------------------------------------
    // 3. ایجاد سابقه کاری آزمایشی
    // ------------------------------------------

    if (!sessionExists) {

      const sessionValues = {
        WorkSessionID: "TEST_PAYROLL_REGION_SESSION_202612",
        DriverID: driverId,
        VehicleID: "TEST_VEHICLE_202612",
        RegionID: regionId,
        StartedAt: workDate,
        EndedAt: new Date(
          "2026-12-01T10:00:00+03:30"
        ),
        Status: "OFFLINE",
        CreatedAt: new Date()
      };

      const newWorkRow = workHeaders.map(function(header) {

        return Object.prototype.hasOwnProperty.call(
          sessionValues,
          header
        )
          ? sessionValues[header]
          : "";

      });

      workSheet.appendRow(newWorkRow);

      Logger.log(
        "TEST WORK SESSION CREATED"
      );

    } else {

      Logger.log(
        "TEST WORK SESSION ALREADY EXISTS"
      );

    }

    // ------------------------------------------
    // 4. تشخیص منطقه
    // ------------------------------------------

    const regionResult = resolveDriverRegionForMonth(
      driverId,
      year,
      month
    );

    Logger.log(
      "REGION RESULT: " +
      JSON.stringify(regionResult)
    );

    if (regionResult.regionId !== regionId) {
      throw new Error(
        "منطقه راننده به‌درستی تشخیص داده نشد."
      );
    }

    // ------------------------------------------
    // 5. ساخت اطلاعات گزارش آزمایشی
    // ------------------------------------------

    const testResult = {
      requiredMinutes: 0,
      workedMinutes: 0,
      leaveMinutes: 0,
      missionMinutes: 0,
      overtimeMinutes: 0,
      undertimeMinutes: 0,
      absentDays: 0,
      lateDays: 0
    };

    // ------------------------------------------
    // 6. ذخیره گزارش
    // ------------------------------------------

    const saved = saveDriverMonthlyWorkReport(
      driverId,
      year,
      month,
      testResult
    );

    Logger.log(
      "SAVED REPORT: " +
      JSON.stringify(saved)
    );

    if (
      !saved.success ||
      saved.regionId !== regionId
    ) {
      throw new Error(
        "ذخیره گزارش با منطقه صحیح انجام نشد."
      );
    }

    // ------------------------------------------
    // 7. بررسی مستقیم اطلاعات در شیت
    // ------------------------------------------

    const reportSheet = ss.getSheetByName(
      "DriverMonthlyWorkReports"
    );

    const reportData = reportSheet.getDataRange().getValues();

    const reportHeaders = reportData[0].map(function(h) {
      return String(h).trim();
    });

    const reportDriverCol =
      reportHeaders.indexOf("DriverID");

    const reportRegionCol =
      reportHeaders.indexOf("RegionID");

    const reportYearCol =
      reportHeaders.indexOf("Year");

    const reportMonthCol =
      reportHeaders.indexOf("Month");

    let verified = false;

    for (let i = 1; i < reportData.length; i++) {

      const row = reportData[i];

      if (
        String(row[reportDriverCol]) === driverId &&
        Number(row[reportYearCol]) === year &&
        Number(row[reportMonthCol]) === month
      ) {

        const actualRegion = String(
          row[reportRegionCol] || ""
        );

        Logger.log(
          "SHEET REGION: " + actualRegion
        );

        if (actualRegion === regionId) {
          verified = true;
        }

        break;
      }
    }

    if (!verified) {
      throw new Error(
        "RegionID در شیت گزارش حقوقی صحیح ذخیره نشده است."
      );
    }

    Logger.log(
      "INDEPENDENT REGIONAL PAYROLL TEST PASSED"
    );

    return {
      success: true,
      driverId: driverId,
      regionId: regionId,
      reportId: saved.reportId,
      year: year,
      month: month
    };

  } finally {

    lock.releaseLock();

  }
}


/**
 * ایجاد جداول مدیریت پرداخت رانندگان
 */
