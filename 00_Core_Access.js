
/**
 * SmartTaxi
 * Database Initialization - Version 1
 * Google Apps Script + Google Sheets
 */

const DATABASE_SCHEMA = {

  Settings: [
    "SettingID",
    "SettingKey",
    "SettingValue",
    "Description",
    "UpdatedAt"
  ],

  Users: [
    "UserID",
    "FullName",
    "Mobile",
    "Email",
    "PasswordHash",
    "Status",
    "CreatedAt",
    "UpdatedAt",
    "LastLogin"
  ],

  Roles: [
    "RoleID",
    "RoleCode",
    "RoleName",
    "Description",
    "Status"
  ],

  Permissions: [
    "PermissionID",
    "PermissionCode",
    "PermissionName",
    "Module",
    "Description"
  ],

  UserRoles: [
    "ID",
    "UserID",
    "RoleID",
    "RegionID",
    "AssignedAt",
    "Status"
  ],

  Regions: [
    "RegionID",
    "RegionCode",
    "RegionName",
    "Description",
    "DisplayColor",
    "Status",
    "CreatedAt",
    "UpdatedAt"
  ],

  RegionBoundaries: [
    "BoundaryID",
    "RegionID",
    "BoundaryName",
    "GeometryType",
    "GeoJSON",
    "GeometryHash",
    "Version",
    "Status",
    "EffectiveFrom",
    "EffectiveTo",
    "CreatedBy",
    "CreatedAt",
    "ApprovedBy",
    "ApprovedAt"
  ],

  RegionManagers: [
    "ID",
    "RegionID",
    "UserID",
    "IsPrimary",
    "Status",
    "AssignedAt"
  ],

  DriverRegionAssignments: [
    "AssignmentID",
    "DriverID",
    "RegionID",
    "AssignmentType",
    "Status",
    "ValidFrom",
    "ValidTo",
    "CreatedBy",
    "ApprovedBy",
    "ApprovedAt",
    "Notes",
    "SupersedesAssignmentID",
    "CreatedAt",
    "UpdatedAt"
  ],

  DriverRegionEvents: [
    "EventID",
    "AssignmentID",
    "DriverID",
    "RegionID",
    "AssignmentType",
    "EventType",
    "PreviousStatus",
    "NewStatus",
    "ActorUserID",
    "ActorRoleCode",
    "Reason",
    "CreatedAt"
  ],

  AuditLogs: [
    "LogID",
    "UserID",
    "Action",
    "Module",
    "RecordID",
    "Description",
    "CreatedAt"
  ],

  
  RolePermissions: [
    "ID",
    "RoleID",
    "PermissionID",
    "AssignedAt"
  ]


};


/**
 * Main database initialization
 */
function initializeDatabase() {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  if (!ss) {
    throw new Error("Google Spreadsheet not found.");
  }

  Object.entries(DATABASE_SCHEMA).forEach(
    ([sheetName, headers]) => {

      let sheet = ss.getSheetByName(sheetName);

      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
      }

      const lastRow = sheet.getLastRow();

      if (lastRow === 0) {

        sheet
          .getRange(1, 1, 1, headers.length)
          .setValues([headers]);

      } else {
        const existingHeaders = sheet
          .getRange(1, 1, 1, sheet.getLastColumn())
          .getValues()[0];
        const missingHeaders = headers.filter(
          header => !existingHeaders.includes(header)
        );

        if (missingHeaders.length > 0) {
          throw new Error(
            "Missing required columns in sheet " +
            sheetName +
            ": " +
            missingHeaders.join(", ")
          );
        }

        const matches = headers.every(
          (header, index) =>
            existingHeaders[index] === header
        );

        if (!matches) {
          throw new Error(
            "Header mismatch in sheet: " + sheetName
          );
        }

      }

      // Format header
      sheet.getRange(1, 1, 1, headers.length)
        .setFontWeight("bold")
        .setBackground("#26364A")
        .setFontColor("#FFFFFF");

      sheet.setFrozenRows(1);
      sheet.autoResizeColumns(1, headers.length);

    }
  );

  SpreadsheetApp.flush();

  Logger.log("SmartTaxi database initialized successfully.");

}

function driverRegionV1_buildReadOnlyAuditReport_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error("DRIVER_REGION_AUDIT_SPREADSHEET_NOT_FOUND");
  }

  function readTable(sheetName, requiredHeaders) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      throw new Error(
        "DRIVER_REGION_AUDIT_SCHEMA_INVALID: missing sheet " + sheetName
      );
    }

    const lastRow = sheet.getLastRow();
    const lastColumn = sheet.getLastColumn();
    if (lastRow < 1 || lastColumn < 1) {
      throw new Error(
        "DRIVER_REGION_AUDIT_SCHEMA_INVALID: empty sheet " + sheetName
      );
    }

    const values = sheet.getRange(1, 1, lastRow, lastColumn).getValues();
    const headers = values[0].map(value => String(value).trim());
    const headerMap = Object.create(null);

    headers.forEach((header, index) => {
      if (!header || headerMap[header] !== undefined) {
        throw new Error(
          "DRIVER_REGION_AUDIT_SCHEMA_INVALID: invalid headers in " +
          sheetName
        );
      }
      headerMap[header] = index;
    });

    const missingHeaders = requiredHeaders.filter(
      header => headerMap[header] === undefined
    );
    if (missingHeaders.length > 0) {
      throw new Error(
        "DRIVER_REGION_AUDIT_SCHEMA_INVALID: missing columns in " +
        sheetName +
        ": " +
        missingHeaders.join(", ")
      );
    }

    return {
      rows: values.slice(1),
      headerMap: headerMap
    };
  }

  function cell(row, headerMap, columnName) {
    const value = row[headerMap[columnName]];
    return value === null || value === undefined
      ? ""
      : String(value).trim();
  }

  function dateValue(value) {
    if (value instanceof Date) {
      const time = value.getTime();
      return Number.isFinite(time) ? time : null;
    }

    if (typeof value !== "string") return null;

    const match = value.match(
      /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|([+-])(\d{2}):(\d{2}))$/
    );
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    const offsetHour = match[8] ? Number(match[9]) : 0;
    const offsetMinute = match[8] ? Number(match[10]) : 0;
    const leapYear =
      year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [
      31, leapYear ? 29 : 28, 31, 30, 31, 30,
      31, 31, 30, 31, 30, 31
    ];

    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > daysInMonth[month - 1] ||
      hour > 23 ||
      minute > 59 ||
      second > 59 ||
      offsetHour > 14 ||
      offsetMinute > 59 ||
      (offsetHour === 14 && offsetMinute !== 0)
    ) {
      return null;
    }

    const time = Date.parse(value);
    return Number.isFinite(time) ? time : null;
  }

  function addIssue(target, code, details) {
    const issue = { code: code };
    if (details) issue.details = details;
    target.push(issue);
  }

  function statusOfReport(report) {
    const issueCodes = report.Issues.map(issue => issue.code);

    // Summary priority: multiple valid PRIMARYs; history without a valid
    // PRIMARY; invalid regions; duplicates; malformed/out-of-period dates;
    // other review conditions; valid membership; then no history.
    if (report.ValidPrimaryCount > 1) {
      return "MULTIPLE_PRIMARY";
    }
    if (report.HasAssignmentHistory && report.ValidPrimaryCount === 0) {
      return "NEEDS_MANUAL_REVIEW";
    }
    if (issueCodes.some(code =>
      code === "REGION_NOT_FOUND" ||
      code === "REGION_ID_AMBIGUOUS" ||
      code === "REGION_INACTIVE" ||
      code === "REGION_STATUS_MISSING" ||
      code === "REGION_STATUS_UNKNOWN" ||
      code === "REGION_ID_MISSING"
    )) {
      return "INVALID_REGION";
    }
    if (issueCodes.includes("DUPLICATE_ASSIGNMENT")) {
      return "DUPLICATE_ASSIGNMENT";
    }
    if (issueCodes.includes("INVALID_DATE_RANGE")) {
      return "INVALID_DATE_RANGE";
    }
    if (issueCodes.includes("OUTSIDE_VALIDITY_PERIOD")) {
      return "OUTSIDE_VALIDITY_PERIOD";
    }
    if (report.Issues.length > 0) {
      return "NEEDS_MANUAL_REVIEW";
    }
    if (report.ValidPrimaryCount === 1) {
      return "VALID_PRIMARY";
    }
    return report.HasAssignmentHistory ? "NEEDS_MANUAL_REVIEW" : "NO_REGION";
  }

  const profiles = readTable(
    "DriverProfiles",
    ["DriverID", "UserID", "ProfileStatus"]
  );
  const assignments = readTable(
    "DriverRegionAssignments",
    [
      "AssignmentID",
      "DriverID",
      "RegionID",
      "AssignmentType",
      "Status",
      "ValidFrom",
      "ValidTo"
    ]
  );
  const regions = readTable(
    "Regions",
    ["RegionID", "Status"]
  );

  const profileByDriverId = Object.create(null);
  const driverReports = Object.create(null);
  const dataIssues = [];
  const orphanAssignments = [];
  const regionById = Object.create(null);
  const now = new Date().getTime();

  profiles.rows.forEach(function (row, index) {
    const driverId = cell(row, profiles.headerMap, "DriverID");
    if (!driverId) {
      dataIssues.push({
        code: "PROFILE_DRIVER_ID_MISSING",
        rowNumber: index + 2
      });
      return;
    }

    if (profileByDriverId[driverId]) {
      profileByDriverId[driverId].duplicateProfile = true;
      addIssue(
        profileByDriverId[driverId].Issues,
        "DUPLICATE_DRIVER_PROFILE",
        { rowNumber: index + 2 }
      );
      dataIssues.push({
        code: "DUPLICATE_DRIVER_PROFILE",
        driverId: driverId,
        rowNumber: index + 2
      });
      return;
    }

    const report = {
      DriverID: driverId,
      ProfileStatus: cell(row, profiles.headerMap, "ProfileStatus"),
      Status: "NO_REGION",
      ActivePrimaryCount: 0, // Current valid PRIMARY assignments; same as ValidPrimaryCount.
      ValidPrimaryCount: 0,
      ValidAuthorizedCount: 0,
      AuthorizedRegionIDs: [],
      HasAssignmentHistory: false,
      Issues: []
    };
    profileByDriverId[driverId] = report;
    driverReports[driverId] = report;
  });

  regions.rows.forEach(function (row, index) {
    const regionId = cell(row, regions.headerMap, "RegionID");
    const status = cell(row, regions.headerMap, "Status").toUpperCase();

    const knownStatus = status === "ACTIVE" || status === "INACTIVE";
    if (!status) {
      dataIssues.push({
        code: "REGION_STATUS_MISSING",
        regionId: regionId || "",
        rowNumber: index + 2
      });
    } else if (!knownStatus) {
      dataIssues.push({
        code: "REGION_STATUS_UNKNOWN",
        regionId: regionId || "",
        status: status,
        rowNumber: index + 2
      });
    } else if (status === "INACTIVE") {
      dataIssues.push({
        code: "REGION_INACTIVE",
        regionId: regionId || "",
        rowNumber: index + 2
      });
    }

    if (!regionId) {
      dataIssues.push({
        code: "REGION_ID_MISSING",
        rowNumber: index + 2
      });
      return;
    }

    if (regionById[regionId] !== undefined) {
      regionById[regionId].duplicate = true;
      dataIssues.push({
        code: "REGION_ID_DUPLICATE",
        regionId: regionId,
        rowNumber: index + 2
      });
      return;
    }

    regionById[regionId] = {
      status: status,
      duplicate: false
    };
  });

  const assignmentsByDriverRegion = Object.create(null);

  assignments.rows.forEach(function (row, index) {
    const rowNumber = index + 2;
    const driverId = cell(row, assignments.headerMap, "DriverID");
    const assignmentId = cell(row, assignments.headerMap, "AssignmentID");
    const regionId = cell(row, assignments.headerMap, "RegionID");
    const assignmentType = cell(
      row, assignments.headerMap, "AssignmentType"
    ).toUpperCase();
    const status = cell(row, assignments.headerMap, "Status").toUpperCase();
    const report = profileByDriverId[driverId];
    const assignmentIssues = [];

    if (report) {
      report.HasAssignmentHistory = true;
    }

    function addAssignmentIssue(code, details) {
      const issueDetails = Object.assign({ rowNumber: rowNumber }, details || {});
      addIssue(assignmentIssues, code, issueDetails);
      if (report) {
        addIssue(report.Issues, code, issueDetails);
      }
    }

    if (!assignmentId) {
      addAssignmentIssue("ASSIGNMENT_ID_MISSING");
    }
    if (!["PRIMARY", "AUTHORIZED"].includes(assignmentType)) {
      addAssignmentIssue("ASSIGNMENT_TYPE_INVALID", {
        AssignmentType: assignmentType
      });
    }
    if (!["PENDING", "ACTIVE", "ENDED", "REVOKED"].includes(status)) {
      addAssignmentIssue("ASSIGNMENT_STATUS_INVALID", { Status: status });
    }

    const region = regionById[regionId];
    if (!regionId) {
      addAssignmentIssue("REGION_ID_MISSING");
    } else if (!region) {
      addAssignmentIssue("REGION_NOT_FOUND", { RegionID: regionId });
    } else if (region.duplicate) {
      addAssignmentIssue("REGION_ID_AMBIGUOUS", { RegionID: regionId });
    } else if (!region.status) {
      addAssignmentIssue("REGION_STATUS_MISSING", { RegionID: regionId });
    } else if (region.status !== "ACTIVE" && region.status !== "INACTIVE") {
      addAssignmentIssue("REGION_STATUS_UNKNOWN", {
        RegionID: regionId,
        RegionStatus: region.status
      });
    } else if (region.status === "INACTIVE") {
      addAssignmentIssue("REGION_INACTIVE", { RegionID: regionId });
    }

    if (!driverId) {
      addAssignmentIssue("DRIVER_ID_MISSING");
    } else if (!report) {
      addAssignmentIssue("DRIVER_NOT_FOUND", { DriverID: driverId });
    }

    const validFromValue = row[assignments.headerMap.ValidFrom];
    const validToValue = row[assignments.headerMap.ValidTo];
    const validFrom = dateValue(validFromValue);
    const hasValidTo =
      validToValue !== null &&
      validToValue !== undefined &&
      !(typeof validToValue === "string" && validToValue.trim() === "");
    const validTo = hasValidTo ? dateValue(validToValue) : null;

    if (
      validFrom === null ||
      (hasValidTo && validTo === null) ||
      (validFrom !== null && validTo !== null && validTo < validFrom)
    ) {
      addAssignmentIssue("INVALID_DATE_RANGE");
    }

    const dateIsValid =
      validFrom !== null &&
      (!hasValidTo || (validTo !== null && validTo >= validFrom));
    const outsideValidityPeriod =
      dateIsValid &&
      (now < validFrom || (validTo !== null && now >= validTo));
    if (status === "ACTIVE" && outsideValidityPeriod) {
      addAssignmentIssue("OUTSIDE_VALIDITY_PERIOD", {
        PeriodState: now < validFrom ? "FUTURE" : "EXPIRED"
      });
    }

    const currentlyInRange =
      dateIsValid &&
      now >= validFrom &&
      (validTo === null || now < validTo);
    const regionIsActive = !!region &&
      !region.duplicate &&
      region.status === "ACTIVE";
    const activeAndValid =
      status === "ACTIVE" &&
      ["PRIMARY", "AUTHORIZED"].includes(assignmentType) &&
      !!report &&
      !report.duplicateProfile &&
      currentlyInRange &&
      regionIsActive;

    if (activeAndValid && assignmentType === "PRIMARY") {
      report.ActivePrimaryCount += 1;
      report.ValidPrimaryCount += 1;
    } else if (activeAndValid && assignmentType === "AUTHORIZED") {
      report.ValidAuthorizedCount += 1;
      if (report.AuthorizedRegionIDs.indexOf(regionId) < 0) {
        report.AuthorizedRegionIDs.push(regionId);
      }
    }

    const processed = {
      rowNumber: rowNumber,
      AssignmentID: assignmentId,
      DriverID: driverId,
      RegionID: regionId,
      AssignmentType: assignmentType,
      Status: status,
      ValidFrom: validFrom,
      ValidTo: hasValidTo ? validTo : null,
      DateIsValid: dateIsValid,
      Issues: assignmentIssues,
      Report: report
    };

    if (
      status === "ACTIVE" &&
      driverId &&
      regionId &&
      dateIsValid &&
      ["PRIMARY", "AUTHORIZED"].includes(assignmentType)
    ) {
      const key = JSON.stringify([driverId, regionId]);
      if (!assignmentsByDriverRegion[key]) {
        assignmentsByDriverRegion[key] = [];
      }
      assignmentsByDriverRegion[key].push(processed);
    }

    if (!report) {
      orphanAssignments.push({
        rowNumber: rowNumber,
        AssignmentID: assignmentId,
        DriverID: driverId,
        RegionID: regionId,
        AssignmentType: assignmentType,
        Status: status,
        Issues: assignmentIssues
      });
    }
  });

  Object.keys(assignmentsByDriverRegion).forEach(function (key) {
    const grouped = assignmentsByDriverRegion[key];
    for (let i = 0; i < grouped.length; i++) {
      for (let j = i + 1; j < grouped.length; j++) {
        const left = grouped[i];
        const right = grouped[j];
        const leftEnd = left.ValidTo === null
          ? Number.POSITIVE_INFINITY
          : left.ValidTo;
        const rightEnd = right.ValidTo === null
          ? Number.POSITIVE_INFINITY
          : right.ValidTo;
        const overlaps =
          left.ValidFrom < rightEnd &&
          right.ValidFrom < leftEnd;

        if (!overlaps) continue;

        const details = {
          DriverID: left.DriverID,
          RegionID: left.RegionID,
          AssignmentID: right.AssignmentID,
          ConflictingRowNumber: right.rowNumber
        };
        addIssue(left.Issues, "DUPLICATE_ASSIGNMENT", details);
        addIssue(right.Issues, "DUPLICATE_ASSIGNMENT", {
          DriverID: right.DriverID,
          RegionID: right.RegionID,
          AssignmentID: left.AssignmentID,
          ConflictingRowNumber: left.rowNumber
        });

        if (left.Report) {
          addIssue(left.Report.Issues, "DUPLICATE_ASSIGNMENT", {
            rowNumber: left.rowNumber,
            ...details
          });
        }
        if (right.Report) {
          addIssue(right.Report.Issues, "DUPLICATE_ASSIGNMENT", {
            rowNumber: right.rowNumber,
            DriverID: right.DriverID,
            RegionID: right.RegionID,
            AssignmentID: left.AssignmentID,
            ConflictingRowNumber: left.rowNumber
          });
        }
      }
    });
  });

  Object.keys(driverReports).forEach(function (driverId) {
    const report = driverReports[driverId];
    report.Status = statusOfReport(report);

    report.AuthorizedRegionIDs.sort();
    report.AuthorizedRegionCount = report.AuthorizedRegionIDs.length;
  });

  const statusCounts = Object.create(null);
  Object.keys(driverReports).forEach(function (driverId) {
    const status = driverReports[driverId].Status;
    statusCounts[status] = (statusCounts[status] || 0) + 1;
  });

  return {
    success: true,
    generatedAt: new Date(),
    timezone: "Asia/Tehran",
    statusPriority: [
      "MULTIPLE_PRIMARY",
      "NEEDS_MANUAL_REVIEW (history without a valid current PRIMARY)",
      "INVALID_REGION",
      "DUPLICATE_ASSIGNMENT",
      "INVALID_DATE_RANGE",
      "OUTSIDE_VALIDITY_PERIOD",
      "NEEDS_MANUAL_REVIEW (other issues)",
      "VALID_PRIMARY",
      "NO_REGION (no assignment history)"
    ],
    driverCount: Object.keys(driverReports).length,
    statusCounts: statusCounts,
    drivers: Object.keys(driverReports).map(
      driverId => driverReports[driverId]
    ),
    orphanAssignments: orphanAssignments,
    dataIssues: dataIssues
  };
}


/**
 * Add initial system settings
 */
function initializeSettings() {

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Settings");

  const settings = [
    [
      Utilities.getUuid(),
      "SYSTEM_NAME",
      "SmartTaxi",
      "Application name",
      new Date()
    ],
    [
      Utilities.getUuid(),
      "SYSTEM_LANGUAGE",
      "fa",
      "Default language",
      new Date()
    ],
    [
      Utilities.getUuid(),
      "SYSTEM_DIRECTION",
      "rtl",
      "Interface direction",
      new Date()
    ],
    [
      Utilities.getUuid(),
      "CURRENCY",
      "IRR",
      "Currency code; configure the actual unit before transactions",
      new Date()
    ],
    [
      Utilities.getUuid(),
      "DEFAULT_TIMEZONE",
      "Asia/Tehran",
      "System timezone",
      new Date()
    ]
  ];

  if (sheet.getLastRow() === 1) {

    sheet.getRange(
      2,
      1,
      settings.length,
      settings[0].length
    ).setValues(settings);

  }

}


/**
 * Custom menu
 */
function onOpen() {

  SpreadsheetApp.getUi()
    .createMenu("SmartTaxi")
    .addItem(
      "Initialize Database",
      "initializeDatabase"
    )
    .addItem(
      "Initialize Settings",
      "initializeSettings"
    )
    .addToUi();

}


/**
 * SmartTaxi
 * Access Control Initialization
 */

function seedAccessControl() {

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const rolesSheet = ss.getSheetByName("Roles");
    const permissionsSheet = ss.getSheetByName("Permissions");
    const rolePermissionsSheet =
      ss.getSheetByName("RolePermissions");

    if (
      !rolesSheet ||
      !permissionsSheet ||
      !rolePermissionsSheet
    ) {
      throw new Error("Database tables are missing.");
    }

    // 1. Define roles

    const roles = [
      ["SUPER_ADMIN", "مدیر کل", "دسترسی کامل سامانه"],
      ["REGION_MANAGER", "مدیر منطقه", "مدیریت مناطق مجاز"],
      ["FINANCE_MANAGER", "مدیر مالی", "مدیریت امور مالی مجاز"],
      ["SUPPORT", "پشتیبان", "رسیدگی به درخواست‌های پشتیبانی"],
      ["DRIVER", "راننده", "دسترسی به پنل راننده"],
      ["PASSENGER", "مسافر", "دسترسی به پنل مسافر"]
    ];

    const roleIds = {};

    roles.forEach(role => {

      const id = upsertByCode_(
        rolesSheet,
        1,
        2,
        role[0],
        [
          Utilities.getUuid(),
          role[0],
          role[1],
          role[2],
          "ACTIVE"
        ]
      );

      roleIds[role[0]] = id;

    });


    // 2. Define permissions

    const permissions = [

      ["users.view", "مشاهده کاربران", "users"],
      ["users.create", "ایجاد کاربران", "users"],
      ["users.update", "ویرایش کاربران", "users"],
      ["users.disable", "غیرفعال‌سازی کاربران", "users"],

      ["regions.view", "مشاهده مناطق", "regions"],
      ["regions.create", "ایجاد مناطق", "regions"],
      ["regions.update", "ویرایش مناطق", "regions"],
      ["regions.delete", "حذف مناطق", "regions"],

      ["boundaries.view", "مشاهده محدوده‌ها", "boundaries"],
      ["boundaries.edit", "ویرایش محدوده‌ها", "boundaries"],
      ["boundaries.publish", "انتشار محدوده‌ها", "boundaries"],

      ["drivers.view", "مشاهده رانندگان", "drivers"],
      ["drivers.approve", "تأیید رانندگان", "drivers"],
      ["drivers.update", "ویرایش رانندگان", "drivers"],

      ["trips.view", "مشاهده سفرها", "trips"],
      ["trips.manage", "مدیریت سفرها", "trips"],

      ["finance.view", "مشاهده امور مالی", "finance"],
      ["finance.manage", "مدیریت امور مالی", "finance"],
      ["finance.settle", "تسویه حساب", "finance"],

      ["support.view", "مشاهده پشتیبانی", "support"],
      ["support.manage", "رسیدگی به پشتیبانی", "support"],

      ["reports.view", "مشاهده گزارش‌ها", "reports"],

      ["settings.manage", "مدیریت تنظیمات", "settings"],

      ["self.profile", "مدیریت پروفایل شخصی", "self"],
      ["self.trips", "مشاهده سفرهای شخصی", "self"]

    ];

    const permissionIds = {};

    permissions.forEach(permission => {

      const id = upsertByCode_(
        permissionsSheet,
        1,
        2,
        permission[0],
        [
          Utilities.getUuid(),
          permission[0],
          permission[1],
          permission[2],
          ""
        ]
      );

      permissionIds[permission[0]] = id;

    });


    // 3. Map permissions to roles

    const roleAccess = {

      SUPER_ADMIN: permissions.map(p => p[0]),

      REGION_MANAGER: [
        "users.view",
        "regions.view",
        "drivers.view",
        "drivers.approve",
        "drivers.update",
        "trips.view",
        "trips.manage",
        "finance.view",
        "support.view",
        "support.manage",
        "reports.view"
      ],

      FINANCE_MANAGER: [
        "trips.view",
        "finance.view",
        "finance.manage",
        "finance.settle",
        "reports.view"
      ],

      SUPPORT: [
        "trips.view",
        "support.view",
        "support.manage"
      ],

      DRIVER: [
        "self.profile",
        "self.trips"
      ],

      PASSENGER: [
        "self.profile",
        "self.trips"
      ]

    };


    // 4. Save role-permission relationships

    const existing = rolePermissionsSheet.getDataRange()
      .getValues();

    const existingKeys = new Set(
      existing.slice(1).map(row =>
        row[1] + "|" + row[2]
      )
    );

    const newRows = [];

    Object.entries(roleAccess).forEach(
      ([roleCode, codes]) => {

        codes.forEach(permissionCode => {

          const roleId = roleIds[roleCode];
          const permissionId =
            permissionIds[permissionCode];

          const key = roleId + "|" + permissionId;

          if (!existingKeys.has(key)) {

            newRows.push([
              Utilities.getUuid(),
              roleId,
              permissionId,
              new Date()
            ]);

            existingKeys.add(key);

          }

        });

      }
    );

    if (newRows.length > 0) {

      rolePermissionsSheet
        .getRange(
          rolePermissionsSheet.getLastRow() + 1,
          1,
          newRows.length,
          4
        )
        .setValues(newRows);

    }

    SpreadsheetApp.flush();

    Logger.log("Access control initialized.");

  } finally {

    lock.releaseLock();

  }

}


/**
 * Find a record by code or create it.
 */
function upsertByCode_(
  sheet,
  idColumn,
  codeColumn,
  code,
  newRow
) {

  const lastRow = sheet.getLastRow();

  if (lastRow >= 2) {

    const data = sheet
      .getRange(2, 1, lastRow - 1, sheet.getLastColumn())
      .getValues();

    for (let i = 0; i < data.length; i++) {

      if (data[i][codeColumn - 1] === code) {
        return data[i][idColumn - 1];
      }

    }

  }

  sheet.appendRow(newRow);

  return newRow[idColumn - 1];

}


/**
 * SmartTaxi - Vehicle Management
 * ایجاد جداول مدیریت وسایل نقلیه
 * اطلاعات موجود را حذف یا بازنویسی نمی‌کند.
 */
