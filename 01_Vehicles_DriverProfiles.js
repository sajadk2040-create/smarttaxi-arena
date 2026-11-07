function initializeVehicleDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schema = {
    VehicleTypes: [
      "VehicleTypeID",
      "Code",
      "Name",
      "Description",
      "Status",
      "CreatedAt",
      "UpdatedAt"
    ],

    Vehicles: [
      "VehicleID",
      "DriverID",
      "VehicleTypeID",
      "Brand",
      "Model",
      "Year",
      "PlateNumber",
      "Color",
      "Status",
      "IsVerified",
      "VerifiedBy",
      "VerifiedAt",
      "CreatedAt",
      "UpdatedAt"
    ],

    DriverSessions: [
      "SessionID",
      "DriverID",
      "VehicleID",
      "StartedAt",
      "EndedAt",
      "Status"
    ]
  };

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const created = [];
    const existing = [];

    Object.entries(schema).forEach(([sheetName, headers]) => {
      let sheet = ss.getSheetByName(sheetName);

      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
        sheet.getRange(1, 1, 1, headers.length)
          .setValues([headers]);

        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, headers.length)
          .setFontWeight("bold");

        created.push(sheetName);
      } else {
        const currentHeaders = sheet
          .getRange(1, 1, 1, headers.length)
          .getValues()[0];

        const matches = headers.every(
          (header, index) => currentHeaders[index] === header
        );

        if (!matches) {
          throw new Error(
            "ساختار ستون‌های برگه " +
            sheetName +
            " با ساختار مورد انتظار مطابقت ندارد."
          );
        }

        existing.push(sheetName);
      }
    });

    const message =
      "ایجاد جداول وسایل نقلیه با موفقیت انجام شد.\n" +
      "برگه‌های جدید: " +
      (created.join(", ") || "هیچ‌کدام") +
      "\nبرگه‌های موجود: " +
      (existing.join(", ") || "هیچ‌کدام");

    Logger.log(message);
    SpreadsheetApp.getUi().alert(message);

  } finally {
    lock.releaseLock();
  }
}



/**
 * SmartTaxi - Initial Vehicle Types
 * ثبت انواع اولیه وسایل نقلیه
 * اجرای مجدد باعث ثبت رکورد تکراری نمی‌شود.
 */

function seedVehicleTypes() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("VehicleTypes");

  if (!sheet) {
    throw new Error("برگه VehicleTypes پیدا نشد.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const types = [
      ["MOTORCYCLE", "موتورسیکلت"],
      ["SEDAN", "سواری معمولی"],
      ["SPECIAL_SEDAN", "سواری ویژه"],
      ["LUXURY", "خودروی لوکس"],
      ["PICKUP", "وانت‌بار"],
      ["VAN", "ون"],
      ["MINIBUS", "مینی‌بوس"],
      ["TRUCK", "کامیونت"]
    ];

    const lastRow = sheet.getLastRow();

    const existingCodes = lastRow > 1
      ? sheet.getRange(2, 2, lastRow - 1, 1)
          .getValues()
          .flat()
          .map(code => String(code).trim())
      : [];

    const existingSet = new Set(existingCodes);

    const now = new Date();

    const newRows = types
      .filter(([code]) => !existingSet.has(code))
      .map(([code, name]) => [
        Utilities.getUuid(),
        code,
        name,
        "نوع وسیله نقلیه در سامانه SmartTaxi",
        "ACTIVE",
        now,
        now
      ]);

    if (newRows.length > 0) {
      sheet.getRange(
        sheet.getLastRow() + 1,
        1,
        newRows.length,
        7
      ).setValues(newRows);
    }

    SpreadsheetApp.getUi().alert(
      "ثبت انواع وسایل نقلیه انجام شد.\n" +
      "تعداد رکورد جدید: " + newRows.length
    );

  } finally {
    lock.releaseLock();
  }
}



function initializeDriverDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schema = {
    DriverProfiles: [
      "DriverID",
      "UserID",
      "NationalCode",
      "BirthDate",
      "Address",
      "EmergencyContact",
      "EmergencyPhone",
      "LicenseNumber",
      "LicenseExpiryDate",
      "ProfileStatus",
      "CreatedAt",
      "UpdatedAt"
    ],

    DriverDocuments: [
      "DocumentID",
      "DriverID",
      "DocumentType",
      "FileID",
      "FileURL",
      "IssueDate",
      "ExpiryDate",
      "ReviewStatus",
      "UploadedAt",
      "ReviewedBy",
      "ReviewedAt",
      "ReviewNote"
    ],

    DriverApprovals: [
      "ApprovalID",
      "DriverID",
      "ApprovalType",
      "Decision",
      "ReviewedBy",
      "ReviewNote",
      "CreatedAt"
    ]
  };

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const created = [];
    const existing = [];

    for (const [name, headers] of Object.entries(schema)) {
      let sheet = ss.getSheetByName(name);

      if (!sheet) {
        sheet = ss.insertSheet(name);
        sheet.getRange(1, 1, 1, headers.length)
          .setValues([headers]);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, headers.length)
          .setFontWeight("bold");

        created.push(name);
      } else {
        const current = sheet
          .getRange(1, 1, 1, headers.length)
          .getValues()[0];

        if (!headers.every((h, i) => current[i] === h)) {
          throw new Error(
            "ساختار برگه " + name + " متفاوت است."
          );
        }

        existing.push(name);
      }
    }

    Logger.log({
      message: "Driver database initialized",
      created,
      existing
    });

  } finally {
    lock.releaseLock();
  }
}



/**
 * SmartTaxi - Authentication Infrastructure
 * ایجاد جداول نشست و تلاش‌های ورود
 * بدون حذف اطلاعات قبلی
 */

function initializeAuthDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schema = {
    AuthSessions: [
      "SessionID",
      "UserID",
      "TokenHash",
      "CreatedAt",
      "ExpiresAt",
      "LastActivityAt",
      "Status",
      "RevokedAt"
    ],

    LoginAttempts: [
      "AttemptID",
      "Mobile",
      "AttemptedAt",
      "Success",
      "IPAddress",
      "FailureReason"
    ]
  };

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const created = [];
    const existing = [];

    for (const [name, headers] of Object.entries(schema)) {
      let sheet = ss.getSheetByName(name);

      if (!sheet) {
        sheet = ss.insertSheet(name);

        sheet.getRange(1, 1, 1, headers.length)
          .setValues([headers]);

        sheet.setFrozenRows(1);

        sheet.getRange(1, 1, 1, headers.length)
          .setFontWeight("bold");

        created.push(name);
      } else {
        const current = sheet
          .getRange(1, 1, 1, headers.length)
          .getValues()[0];

        const valid = headers.every(
          (header, index) => current[index] === header
        );

        if (!valid) {
          throw new Error(
            "ساختار برگه " + name +
            " با ساختار مورد انتظار متفاوت است."
          );
        }

        existing.push(name);
      }
    }

    Logger.log(JSON.stringify({
      message: "Authentication database initialized",
      created: created,
      existing: existing
    }));

  } finally {
    lock.releaseLock();
  }
}


/**
 * SmartTaxi - Authentication Schema Upgrade
 * افزودن ستون‌های امنیتی بدون حذف اطلاعات قبلی
 */

function upgradeUserSecuritySchema() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Users");

  if (!sheet) {
    throw new Error("برگه Users پیدا نشد.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const lastColumn = sheet.getLastColumn();

    const headers = sheet
      .getRange(1, 1, 1, lastColumn)
      .getValues()[0]
      .map(value => String(value).trim());

    const requiredColumns = [
      "PasswordSalt",
      "PasswordIterations",
      "PasswordAlgorithm"
    ];

    const added = [];

    requiredColumns.forEach(column => {
      if (!headers.includes(column)) {
        sheet.getRange(1, sheet.getLastColumn() + 1)
          .setValue(column);

        added.push(column);
      }
    });

    sheet.setFrozenRows(1);

    Logger.log(JSON.stringify({
      message: "User security schema upgraded",
      added: added
    }));

  } finally {
    lock.releaseLock();
  }
}


/**
 * SmartTaxi - Authentication Structure Check
 * بررسی ساختار جداول احراز هویت
 * این تابع هیچ داده‌ای را حذف یا تغییر نمی‌دهد.
 */

function checkAuthDatabase() {
  const requiredSheets = {
    Users: [
      "UserID",
      "FullName",
      "Mobile",
      "Email",
      "PasswordHash",
      "Status",
      "CreatedAt",
      "UpdatedAt",
      "LastLogin",
      "PasswordSalt",
      "PasswordIterations",
      "PasswordAlgorithm"
    ],

    AuthSessions: [
      "SessionID",
      "UserID",
      "TokenHash",
      "CreatedAt",
      "ExpiresAt",
      "LastActivityAt",
      "Status",
      "RevokedAt"
    ],

    LoginAttempts: [
      "AttemptID",
      "Mobile",
      "AttemptedAt",
      "Success",
      "IPAddress",
      "FailureReason"
    ]
  };

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const report = [];

  Object.entries(requiredSheets).forEach(([sheetName, headers]) => {
    const sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      report.push(sheetName + ": SHEET NOT FOUND");
      return;
    }

    const actualHeaders = sheet
      .getRange(1, 1, 1, sheet.getLastColumn())
      .getValues()[0]
      .map(String);

    const missing = headers.filter(
      header => !actualHeaders.includes(header)
    );

    report.push(
      missing.length === 0
        ? sheetName + ": OK"
        : sheetName + ": MISSING -> " + missing.join(", ")
    );
  });

  Logger.log(report.join("\n"));
  return report;
}



/**
 * SmartTaxi - Cryptographic capability test
 * فقط آزمایش HMAC-SHA256؛ این تابع رمز عبور تولید نمی‌کند.
 */

function testHmacCapability() {
  const testKey = "SmartTaxi-Test-Key";
  const testMessage = "SmartTaxi-Crypto-Test";

  const signature = Utilities.computeHmacSha256Signature(
    testMessage,
    testKey,
    Utilities.Charset.UTF_8
  );

  const hex = signature
    .map(byte => (byte & 255).toString(16).padStart(2, "0"))
    .join("");

  Logger.log("HMAC-SHA256 available: " + (signature.length === 32));
  Logger.log("Output length: " + signature.length + " bytes");
  Logger.log("Test completed.");

  if (signature.length !== 32) {
    throw new Error("HMAC-SHA256 test failed.");
  }

  return true;
}


/**
 * SmartTaxi - PBKDF2-HMAC-SHA256
 * اجرای استاندارد RFC 8018
 * فقط برای تست؛ هنوز به ثبت‌نام کاربران متصل نیست.
 */

function pbkdf2Sha256(password, salt, iterations, keyLength) {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error("Invalid iteration count");
  }

  if (!Number.isInteger(keyLength) || keyLength < 1) {
    throw new Error("Invalid key length");
  }

  const passwordBytes = Utilities.newBlob(password).getBytes();
  const saltBytes = Utilities.newBlob(salt).getBytes();

  const hLen = 32;
  const blocks = Math.ceil(keyLength / hLen);
  const output = [];

  for (let block = 1; block <= blocks; block++) {
    const blockIndex = [
      (block >>> 24) & 255,
      (block >>> 16) & 255,
      (block >>> 8) & 255,
      block & 255
    ];

    const initial = saltBytes.concat(blockIndex);

    let u = Utilities.computeHmacSha256Signature(
      initial,
      passwordBytes
    );

    const t = u.slice();

    for (let i = 1; i < iterations; i++) {
      u = Utilities.computeHmacSha256Signature(
        u,
        passwordBytes
      );

      for (let j = 0; j < hLen; j++) {
        t[j] = t[j] ^ u[j];
      }
    }

    output.push(...t);
  }

  return output.slice(0, keyLength)
    .map(b => (b & 255).toString(16).padStart(2, "0"))
    .join("");
}

/**
 * بردار آزمایشی استاندارد PBKDF2-HMAC-SHA256
 */
function testPbkdf2Sha256() {
  const result = pbkdf2Sha256(
    "password",
    "salt",
    1,
    32
  );

  const expected =
    "120fb6cffcf8b32c43e7225256c4f837" +
    "a86548c92ccc35480805987cb70be17b";

  Logger.log("Expected: " + expected);
  Logger.log("Actual:   " + result);
  Logger.log("Test: " + (result === expected ? "PASSED" : "FAILED"));

  if (result !== expected) {
    throw new Error("PBKDF2 test failed");
  }

  return true;
}


function benchmarkPbkdf2() {
  const tests = [10000, 50000, 100000];
  const results = [];

  tests.forEach(iterations => {
    const start = Date.now();

    pbkdf2Sha256(
      "SmartTaxi-Test-Password",
      "SmartTaxi-Test-Salt",
      iterations,
      32
    );

    const elapsed = Date.now() - start;

    results.push({
      iterations: iterations,
      milliseconds: elapsed
    });

    Logger.log(
      iterations + " iterations: " + elapsed + " ms"
    );
  });

  return results;
}


/**
 * SmartTaxi - Session Maintenance
 * غیرفعال‌سازی نشست‌های منقضی‌شده
 * هیچ نشست فعالی را حذف نمی‌کند.
 */

function expireOldAuthSessions() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("AuthSessions");

    if (!sheet) {
      throw new Error("AuthSessions sheet not found");
    }

    const data = sheet.getDataRange().getValues();

    if (data.length < 2) {
      Logger.log("No sessions found.");
      return 0;
    }

    const headers = data[0].map(String);

    const statusCol = headers.indexOf("Status");
    const expiresCol = headers.indexOf("ExpiresAt");

    if (statusCol === -1 || expiresCol === -1) {
      throw new Error("Required columns are missing.");
    }

    const now = new Date();
    let expiredCount = 0;

    for (let i = 1; i < data.length; i++) {
      const status = String(data[i][statusCol]);
      const expiresAt = data[i][expiresCol];

      if (
        status === "ACTIVE" &&
        expiresAt instanceof Date &&
        expiresAt <= now
      ) {
        sheet.getRange(i + 1, statusCol + 1).setValue("EXPIRED");
        expiredCount++;
      }
    }

    Logger.log("Expired sessions: " + expiredCount);
    return expiredCount;

  } finally {
    lock.releaseLock();
  }
}



/**
 * SmartTaxi - Session Management (TEST ONLY)
 * این نسخه برای آزمایش چرخه عمر نشست است.
 * از آن برای احراز هویت واقعی استفاده نکنید.
 */

function createTestAuthSession(userId) {
  if (!userId) {
    throw new Error("UserID is required.");
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("AuthSessions");

  if (!sheet) {
    throw new Error("AuthSessions sheet not found.");
  }

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0].map(String);

  const required = [
    "SessionID", "UserID", "TokenHash", "CreatedAt",
    "ExpiresAt", "LastActivityAt", "Status", "RevokedAt"
  ];

  required.forEach(name => {
    if (!headers.includes(name)) {
      throw new Error("Missing column: " + name);
    }
  });

  const now = new Date();
  const sessionId = Utilities.getUuid();
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);

  // شناسه آزمایشی است، نه توکن احراز هویت.
  const row = headers.map(header => {
    const values = {
      SessionID: sessionId,
      UserID: userId,
      TokenHash: "TEST_ONLY",
      CreatedAt: now,
      ExpiresAt: expiresAt,
      LastActivityAt: now,
      Status: "ACTIVE",
      RevokedAt: ""
    };

    return Object.prototype.hasOwnProperty.call(values, header)
      ? values[header]
      : "";
  });

  sheet.appendRow(row);

  Logger.log("Test session created: " + sessionId);
  return sessionId;
}


function validateTestAuthSession(sessionId) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName("AuthSessions");

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);

  const idCol = headers.indexOf("SessionID");
  const statusCol = headers.indexOf("Status");
  const expiresCol = headers.indexOf("ExpiresAt");

  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) === String(sessionId)) {
      const active = String(data[i][statusCol]) === "ACTIVE";
      const expiresAt = data[i][expiresCol];

      return active &&
        expiresAt instanceof Date &&
        expiresAt.getTime() > Date.now();
    }
  }

  return false;
}


function revokeTestAuthSession(sessionId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet()
      .getSheetByName("AuthSessions");

    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);

    const idCol = headers.indexOf("SessionID");
    const statusCol = headers.indexOf("Status");
    const revokedCol = headers.indexOf("RevokedAt");

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][idCol]) === String(sessionId)) {
        if (String(data[i][statusCol]) !== "ACTIVE") {
          return false;
        }

        sheet.getRange(i + 1, statusCol + 1).setValue("REVOKED");
        sheet.getRange(i + 1, revokedCol + 1).setValue(new Date());

        return true;
      }
    }

    return false;

  } finally {
    lock.releaseLock();
  }
}



function testSessionLifecycle() {
  const testUserId = "TEST_USER_001";

  const sessionId = createTestAuthSession(testUserId);
  Logger.log("Created: " + sessionId);

  const validBeforeLogout = validateTestAuthSession(sessionId);
  Logger.log("Valid before logout: " + validBeforeLogout);

  const revoked = revokeTestAuthSession(sessionId);
  Logger.log("Revoked: " + revoked);

  const validAfterLogout = validateTestAuthSession(sessionId);
  Logger.log("Valid after logout: " + validAfterLogout);

  if (
    validBeforeLogout !== true ||
    revoked !== true ||
    validAfterLogout !== false
  ) {
    throw new Error("Session lifecycle test failed.");
  }

  Logger.log("SESSION TEST PASSED");
}



/**
 * SmartTaxi - Role & Permission Engine
 * بررسی نقش‌ها و مجوزهای کاربر
 */

function getUserPermissions(userId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const userRolesSheet = ss.getSheetByName("UserRoles");
  const rolePermissionsSheet = ss.getSheetByName("RolePermissions");
  const permissionsSheet = ss.getSheetByName("Permissions");

  if (!userRolesSheet || !rolePermissionsSheet || !permissionsSheet) {
    throw new Error("Access control sheets are missing.");
  }

  const userRoles = userRolesSheet.getDataRange().getValues();
  const rolePermissions = rolePermissionsSheet.getDataRange().getValues();
  const permissions = permissionsSheet.getDataRange().getValues();

  const urHeaders = userRoles[0].map(String);
  const rpHeaders = rolePermissions[0].map(String);
  const pHeaders = permissions[0].map(String);

  const urUser = urHeaders.indexOf("UserID");
  const urRole = urHeaders.indexOf("RoleID");
  const rpRole = rpHeaders.indexOf("RoleID");
  const rpPermission = rpHeaders.indexOf("PermissionID");
  const pId = pHeaders.indexOf("PermissionID");
  const pCode = pHeaders.indexOf("PermissionCode");
  if ([urUser, urRole, rpRole, rpPermission, pId, pCode].includes(-1)) {
    throw new Error("Access control column mismatch.");
  }

  const roleIds = userRoles.slice(1)
    .filter(row => String(row[urUser]) === String(userId))
    .map(row => String(row[urRole]));

  const permissionIds = rolePermissions.slice(1)
    .filter(row => roleIds.includes(String(row[rpRole])))
    .map(row => String(row[rpPermission]));

  return [...new Set(
    permissions.slice(1)
      .filter(row => permissionIds.includes(String(row[pId])))
      .map(row => String(row[pCode]))
      .filter(Boolean)
  )];
}


function hasPermission(userId, permissionCode) {
  return getUserPermissions(userId).includes(permissionCode);
}





function testPermissionEngine() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const userId = "TEST_PERMISSION_USER_001";
  const roleCode = "SUPER_ADMIN";

  const rolesSheet = ss.getSheetByName("Roles");
  const userRolesSheet = ss.getSheetByName("UserRoles");

  const roles = rolesSheet.getDataRange().getValues();
  const roleHeaders = roles[0].map(String);

  const roleIdCol = roleHeaders.indexOf("RoleID");
  const roleCodeCol = roleHeaders.indexOf("RoleCode");

  if (roleIdCol === -1 || roleCodeCol === -1) {
    throw new Error("Roles structure is invalid.");
  }

  const role = roles.slice(1).find(
    row => String(row[roleCodeCol]) === roleCode
  );

  if (!role) {
    throw new Error("SUPER_ADMIN role not found.");
  }

  const roleId = String(role[roleIdCol]);

  const urData = userRolesSheet.getDataRange().getValues();
  const urHeaders = urData[0].map(String);

  const urUserCol = urHeaders.indexOf("UserID");
  const urRoleCol = urHeaders.indexOf("RoleID");
  const urStatusCol = urHeaders.indexOf("Status");

  if ([urUserCol, urRoleCol, urStatusCol].includes(-1)) {
    throw new Error("UserRoles structure is invalid.");
  }

  const existing = urData.slice(1).some(
    row =>
      String(row[urUserCol]) === userId &&
      String(row[urRoleCol]) === roleId &&
      String(row[urStatusCol]) === "ACTIVE"
  );

  if (!existing) {
    const newRow = urHeaders.map(header => {
      const values = {
        ID: Utilities.getUuid(),
        UserID: userId,
        RoleID: roleId,
        RegionID: "",
        AssignedAt: new Date(),
        Status: "ACTIVE"
      };

      return Object.prototype.hasOwnProperty.call(values, header)
        ? values[header]
        : "";
    });

    userRolesSheet.appendRow(newRow);
  }

  const permissions = getUserPermissions(userId);

  Logger.log("UserID: " + userId);
  Logger.log("Role: " + roleCode);
  Logger.log("Permission count: " + permissions.length);
  Logger.log("Permissions: " + permissions.join(", "));

  if (permissions.length === 0) {
    throw new Error("No permissions assigned.");
  }

  Logger.log("PERMISSION TEST PASSED");

  return permissions;
}



function createPermissionTestUser() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("Users");

    if (!sheet) {
      throw new Error("Users sheet not found.");
    }

    const headers = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    const userId = "TEST_PERMISSION_USER_001";

    const idCol = headers.indexOf("UserID");
    if (idCol === -1) {
      throw new Error("UserID column not found.");
    }

    const data = sheet.getDataRange().getValues();

    const exists = data.slice(1).some(
      row => String(row[idCol]) === userId
    );

    if (exists) {
      Logger.log("Test user already exists.");
      return userId;
    }

    const values = {
      UserID: userId,
      FullName: "کاربر آزمایشی مجوزها",
      Mobile: "",
      Email: "",
      PasswordHash: "",
      Status: "TEST",
      CreatedAt: new Date(),
      UpdatedAt: new Date(),
      LastLogin: "",
      PasswordSalt: "",
      PasswordIterations: "",
      PasswordAlgorithm: ""
    };

    const row = headers.map(
      header => Object.prototype.hasOwnProperty.call(values, header)
        ? values[header]
        : ""
    );

    sheet.appendRow(row);

    Logger.log("Test user created: " + userId);
    return userId;

  } finally {
    lock.releaseLock();
  }
}



function inspectAccessControlHeaders() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sheetNames = [
    "Users",
    "Roles",
    "Permissions",
    "UserRoles",
    "RolePermissions"
  ];

  sheetNames.forEach(name => {
    const sheet = ss.getSheetByName(name);

    if (!sheet) {
      Logger.log(name + ": SHEET NOT FOUND");
      return;
    }

    const lastColumn = sheet.getLastColumn();

    if (lastColumn === 0) {
      Logger.log(name + ": EMPTY SHEET");
      return;
    }

    const headers = sheet
      .getRange(1, 1, 1, lastColumn)
      .getValues()[0];

    Logger.log(name + ": " + headers.join(" | "));
  });
}


/**
 * SmartTaxi - Regional Access Control
 * بررسی محدوده دسترسی کاربران به مناطق
 */

function getUserRegions(userId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sheet = ss.getSheetByName("UserRoles");
  const rolesSheet = ss.getSheetByName("Roles");

  if (!sheet || !rolesSheet) {
    throw new Error("Required access control sheets not found.");
  }

  const assignments = sheet.getDataRange().getValues();
  const assignmentHeaders = assignments[0].map(String);

  const userCol = assignmentHeaders.indexOf("UserID");
  const roleCol = assignmentHeaders.indexOf("RoleID");
  const regionCol = assignmentHeaders.indexOf("RegionID");
  const statusCol = assignmentHeaders.indexOf("Status");

  if ([userCol, roleCol, regionCol, statusCol].includes(-1)) {
    throw new Error("UserRoles structure is invalid.");
  }

  const roles = rolesSheet.getDataRange().getValues();
  const roleHeaders = roles[0].map(String);

  const roleIdCol = roleHeaders.indexOf("RoleID");
  const roleCodeCol = roleHeaders.indexOf("RoleCode");
  const roleStatusCol = roleHeaders.indexOf("Status");

  if ([roleIdCol, roleCodeCol, roleStatusCol].includes(-1)) {
    throw new Error("Roles structure is invalid.");
  }

  const activeRoles = roles.slice(1).filter(row =>
    String(row[roleStatusCol]) === "ACTIVE"
  );

  const activeRoleCodes = activeRoles.map(row => ({
    id: String(row[roleIdCol]),
    code: String(row[roleCodeCol])
  }));

  const userAssignments = assignments.slice(1).filter(row =>
    String(row[userCol]) === String(userId) &&
    String(row[statusCol]) === "ACTIVE"
  );

  const assignedRoleIds = userAssignments.map(
    row => String(row[roleCol])
  );

  const hasSuperAdmin = activeRoleCodes.some(role =>
    role.code === "SUPER_ADMIN" &&
    assignedRoleIds.includes(role.id)
  );

  if (hasSuperAdmin) {
    return {
      unrestricted: true,
      regionIds: []
    };
  }

  const activeRoleIds = activeRoleCodes.map(role => role.id);

  const regionIds = [...new Set(
    userAssignments
      .filter(row => activeRoleIds.includes(String(row[roleCol])))
      .filter(row => {
        const role = activeRoleCodes.find(
          item => item.id === String(row[roleCol])
        );

        return role && role.code === "REGION_MANAGER";
      })
      .map(row => String(row[regionCol]))
      .filter(Boolean)
  )];

  return {
    unrestricted: false,
    regionIds: regionIds
  };
}


function canAccessRegion(userId, regionId) {
  if (!userId || !regionId) {
    return false;
  }

  const access = getUserRegions(userId);

  if (access.unrestricted) {
    return true;
  }

  return access.regionIds.includes(String(regionId));
}


function testRegionalAccess() {
  const userId = "TEST_PERMISSION_USER_001";

  const access = getUserRegions(userId);

  Logger.log("UserID: " + userId);
  Logger.log("Unrestricted: " + access.unrestricted);
  Logger.log("Regions: " + access.regionIds.join(", "));

  if (!access.unrestricted) {
    throw new Error("SUPER_ADMIN should have unrestricted access.");
  }

  Logger.log("REGIONAL ACCESS TEST PASSED");
}


function createRegionManagerTestData() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const usersSheet = ss.getSheetByName("Users");
    const rolesSheet = ss.getSheetByName("Roles");
    const userRolesSheet = ss.getSheetByName("UserRoles");
    const regionsSheet = ss.getSheetByName("Regions");

    const testUserId = "TEST_REGION_MANAGER_001";
    const testRegionId = "TEST_REGION_001";

    // بررسی وجود منطقه آزمایشی
    const regions = regionsSheet.getDataRange().getValues();
    const regionHeaders = regions[0].map(String);
    const regionIdCol = regionHeaders.indexOf("RegionID");

    if (regionIdCol === -1) {
      throw new Error("RegionID column not found.");
    }

    const regionExists = regions.slice(1).some(
      row => String(row[regionIdCol]) === testRegionId
    );

    if (!regionExists) {
      throw new Error(
        "Test region not found. No test data was created."
      );
    }

    // ایجاد کاربر آزمایشی
    const users = usersSheet.getDataRange().getValues();
    const userHeaders = users[0].map(String);
    const userIdCol = userHeaders.indexOf("UserID");

    const userExists = users.slice(1).some(
      row => String(row[userIdCol]) === testUserId
    );

    if (!userExists) {
      const values = {
        UserID: testUserId,
        FullName: "مدیر منطقه آزمایشی",
        Status: "TEST",
        CreatedAt: new Date(),
        UpdatedAt: new Date()
      };

      usersSheet.appendRow(
        userHeaders.map(h => values[h] ?? "")
      );
    }

    // یافتن نقش مدیر منطقه
    const roles = rolesSheet.getDataRange().getValues();
    const roleHeaders = roles[0].map(String);
    const roleIdCol = roleHeaders.indexOf("RoleID");
    const roleCodeCol = roleHeaders.indexOf("RoleCode");

    const managerRole = roles.slice(1).find(
      row => String(row[roleCodeCol]) === "REGION_MANAGER"
    );

    if (!managerRole) {
      throw new Error("REGION_MANAGER role not found.");
    }

    const roleId = String(managerRole[roleIdCol]);

    // بررسی تخصیص قبلی
    const assignments = userRolesSheet.getDataRange().getValues();
    const assignmentHeaders = assignments[0].map(String);

    const aUser = assignmentHeaders.indexOf("UserID");
    const aRole = assignmentHeaders.indexOf("RoleID");
    const aRegion = assignmentHeaders.indexOf("RegionID");
    const aStatus = assignmentHeaders.indexOf("Status");

    const exists = assignments.slice(1).some(row =>
      String(row[aUser]) === testUserId &&
      String(row[aRole]) === roleId &&
      String(row[aRegion]) === testRegionId &&
      String(row[aStatus]) === "ACTIVE"
    );

    if (!exists) {
      const values = {
        ID: Utilities.getUuid(),
        UserID: testUserId,
        RoleID: roleId,
        RegionID: testRegionId,
        AssignedAt: new Date(),
        Status: "ACTIVE"
      };

      userRolesSheet.appendRow(
        assignmentHeaders.map(h => values[h] ?? "")
      );
    }

    Logger.log("Test region manager prepared.");
    Logger.log("UserID: " + testUserId);
    Logger.log("RegionID: " + testRegionId);

  } finally {
    lock.releaseLock();
  }
}



function inspectRegions() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName("Regions");

  if (!sheet) {
    throw new Error("Regions sheet not found.");
  }

  const data = sheet.getDataRange().getValues();

  if (data.length < 2) {
    Logger.log("No regions registered.");
    return [];
  }

  const headers = data[0].map(String);

  const idCol = headers.indexOf("RegionID");
  const nameCol = headers.indexOf("RegionName");
  const statusCol = headers.indexOf("Status");

  if (idCol === -1) {
    throw new Error("RegionID column not found.");
  }

  const result = data.slice(1)
    .filter(row => row[idCol] !== "")
    .map(row => ({
      RegionID: row[idCol],
      RegionName: nameCol !== -1 ? row[nameCol] : "",
      Status: statusCol !== -1 ? row[statusCol] : ""
    }));

  result.forEach(region => {
    Logger.log(JSON.stringify(region));
  });

  return result;
}


function inspectRegionsSchema() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName("Regions");

  if (!sheet) {
    throw new Error("Regions sheet not found.");
  }

  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0];

  Logger.log("Regions columns:");
  Logger.log(headers.join(" | "));

  return headers;
}



function createTestRegion() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet()
      .getSheetByName("Regions");

    if (!sheet) {
      throw new Error("Regions sheet not found.");
    }

    const headers = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    const required = [
      "RegionID",
      "RegionCode",
      "RegionName",
      "Description",
      "DisplayColor",
      "Status",
      "CreatedAt",
      "UpdatedAt"
    ];

    required.forEach(header => {
      if (!headers.includes(header)) {
        throw new Error("Missing column: " + header);
      }
    });

    const data = sheet.getDataRange().getValues();

    const id = "TEST_REGION_001";
    const code = "TEST_BONKDARAN";

    const exists = data.slice(1).some(row =>
      String(row[headers.indexOf("RegionID")]) === id ||
      String(row[headers.indexOf("RegionCode")]) === code
    );

    if (exists) {
      Logger.log("Test region already exists.");
      return id;
    }

    const values = {
      RegionID: id,
      RegionCode: code,
      RegionName: "بنکداران - آزمایشی",
      Description: "منطقه آزمایشی برای بررسی دسترسی مدیر منطقه",
      DisplayColor: "#2563EB",
      Status: "ACTIVE",
      CreatedAt: new Date(),
      UpdatedAt: new Date()
    };

    sheet.appendRow(
      headers.map(header => values[header] ?? "")
    );

    Logger.log("Test region created: " + id);
    return id;

  } finally {
    lock.releaseLock();
  }
}



function testRegionManagerAccess() {
  const userId = "TEST_REGION_MANAGER_001";
  const allowedRegion = "TEST_REGION_001";
  const forbiddenRegion = "TEST_REGION_002";

  const access = getUserRegions(userId);

  const allowed = canAccessRegion(userId, allowedRegion);
  const forbidden = canAccessRegion(userId, forbiddenRegion);

  Logger.log("UserID: " + userId);
  Logger.log("Assigned regions: " + access.regionIds.join(", "));
  Logger.log("Access to assigned region: " + allowed);
  Logger.log("Access to other region: " + forbidden);

  if (
    access.unrestricted ||
    !allowed ||
    forbidden
  ) {
    throw new Error("Regional access test failed.");
  }

  Logger.log("REGION MANAGER ACCESS TEST PASSED");
}


/**
 * SmartTaxi - Combined Access Control
 * بررسی هم‌زمان مجوز و محدوده منطقه‌ای
 */

function authorizeRegionAction(userId, permissionCode, regionId) {
  if (!userId || !permissionCode || !regionId) {
    return {
      allowed: false,
      reason: "INVALID_INPUT"
    };
  }

  const hasRequiredPermission = hasPermission(
    userId,
    permissionCode
  );

  if (!hasRequiredPermission) {
    return {
      allowed: false,
      reason: "PERMISSION_DENIED"
    };
  }

  const hasRegionAccess = canAccessRegion(
    userId,
    regionId
  );

  if (!hasRegionAccess) {
    return {
      allowed: false,
      reason: "REGION_ACCESS_DENIED"
    };
  }

  return {
    allowed: true,
    reason: "AUTHORIZED"
  };
}


function testCombinedAccessControl() {
  const managerId = "TEST_REGION_MANAGER_001";
  const adminId = "TEST_PERMISSION_USER_001";

  const managerAllowed = authorizeRegionAction(
    managerId,
    "trips.view",
    "TEST_REGION_001"
  );

  const managerDenied = authorizeRegionAction(
    managerId,
    "trips.view",
    "TEST_REGION_002"
  );

  const adminAllowed = authorizeRegionAction(
    adminId,
    "trips.manage",
    "TEST_REGION_001"
  );

  Logger.log("Manager assigned region: " +
    JSON.stringify(managerAllowed));

  Logger.log("Manager other region: " +
    JSON.stringify(managerDenied));

  Logger.log("Super admin: " +
    JSON.stringify(adminAllowed));

  if (
    !managerAllowed.allowed ||
    managerDenied.allowed ||
    !adminAllowed.allowed
  ) {
    throw new Error("Combined access control test failed.");
  }

  Logger.log("COMBINED ACCESS CONTROL TEST PASSED");
}


/**
 * SmartTaxi - Driver Profile Module
 * ثبت پروفایل پایه راننده
 *
 * API عمومی توکن‌محور در پایین همین بخش قرار دارد.
 */

function driverApiV1_createProfile(token, profile) {
  const actor = authzV1_authorize_(
    token,
    "self.profile",
    null,
    false
  );
  return driverApiV1_createProfile_(actor, profile);
}

function createDriverProfile(token, profile) {
  return driverApiV1_createProfile(token, profile);
}

function driverApiV1_createProfile_(actor, profile) {
  authzV1_requirePermission_(actor, "self.profile");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
      throw new Error("اطلاعات پروفایل معتبر نیست.");
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const usersSheet = ss.getSheetByName("Users");
    const driverSheet = ss.getSheetByName("DriverProfiles");

    if (!usersSheet || !driverSheet) {
      throw new Error("Required sheets not found.");
    }

    // بررسی ساختار جدول رانندگان
    const headers = driverSheet.getRange(
      1, 1, 1, driverSheet.getLastColumn()
    ).getValues()[0].map(String);

    const requiredHeaders = [
      "DriverID", "UserID", "NationalCode", "BirthDate",
      "Address", "EmergencyContact", "EmergencyPhone",
      "LicenseNumber", "LicenseExpiryDate",
      "ProfileStatus", "CreatedAt", "UpdatedAt"
    ];

    requiredHeaders.forEach(header => {
      if (!headers.includes(header)) {
        throw new Error("Missing DriverProfiles column: " + header);
      }
    });

    // بررسی وجود کاربر
    const users = usersSheet.getDataRange().getValues();
    const userHeaders = users[0].map(String);

    const userIdCol = userHeaders.indexOf("UserID");
    const userStatusCol = userHeaders.indexOf("Status");

    if (userIdCol === -1 || userStatusCol === -1) {
      throw new Error("Users structure is invalid.");
    }

    const matchingUsers = users.slice(1).filter(row =>
      String(row[userIdCol]).trim() === actor.UserID
    );

    if (matchingUsers.length !== 1) {
      throw new Error("حساب کاربری معتبر نیست.");
    }

    const user = matchingUsers[0];
    if (String(user[userStatusCol]) !== "ACTIVE") {
      throw new Error("حساب کاربری فعال نیست.");
    }

    // جلوگیری از پروفایل تکراری
    const existingProfiles = driverSheet.getDataRange().getValues();
    const driverUserCol = headers.indexOf("UserID");

    const existing = existingProfiles.slice(1).some(row =>
      String(row[driverUserCol]).trim() === actor.UserID
    );

    if (existing) {
      throw new Error("برای این حساب پروفایل راننده ثبت شده است.");
    }

    // بررسی اطلاعات ضروری
    const nationalCode = String(profile.NationalCode || "").trim();
    const licenseNumber = String(profile.LicenseNumber || "").trim();

    if (!/^\d{10}$/.test(nationalCode)) {
      throw new Error("NationalCode must contain 10 digits.");
    }

    if (!licenseNumber) {
      throw new Error("LicenseNumber is required.");
    }

    const now = new Date();
    const driverId = Utilities.getUuid();

    const values = {
      DriverID: driverId,
      UserID: actor.UserID,
      NationalCode: nationalCode,
      BirthDate: profile.BirthDate || "",
      Address: profile.Address || "",
      EmergencyContact: profile.EmergencyContact || "",
      EmergencyPhone: profile.EmergencyPhone || "",
      LicenseNumber: licenseNumber,
      LicenseExpiryDate: profile.LicenseExpiryDate || "",
      ProfileStatus: "PENDING",
      CreatedAt: now,
      UpdatedAt: now
    };

    const newRow = headers.map(header =>
      Object.prototype.hasOwnProperty.call(values, header)
        ? values[header]
        : ""
    );

    driverSheet.appendRow(newRow);

    return {
      success: true,
      driverId: driverId,
      profileStatus: "PENDING"
    };

  } finally {
    lock.releaseLock();
  }
}


function testDriverProfileCreation_(token) {
  return driverOpsV1_testExecutionBlocked_();

  const result = driverApiV1_createProfile(token, {
    NationalCode: "1234567890",
    LicenseNumber: "TEST-LICENSE-001",
    Address: "آدرس آزمایشی",
    EmergencyContact: "شخص تماس آزمایشی",
    EmergencyPhone: "09120000000"
  });

  if (!result.success || result.profileStatus !== "PENDING") {
    throw new Error("Driver profile test failed.");
  }

  return result;
}



/**
 * SmartTaxi - Driver Documents
 * ثبت اطلاعات مدارک راننده
 */

function driverApiV1_addDocument(token, document) {
  const actor = authzV1_authorize_(
    token,
    "self.profile",
    null,
    false
  );
  return driverApiV1_addDocument_(actor, document);
}

function addDriverDocument(token, document) {
  return driverApiV1_addDocument(token, document);
}

function driverApiV1_addDocument_(actor, document) {
  authzV1_requirePermission_(actor, "self.profile");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    if (!document || typeof document !== "object" || Array.isArray(document)) {
      throw new Error("اطلاعات مدرک معتبر نیست.");
    }

    const driver = driverApiV1_getOwnedProfile_(actor);
    const driverId = driver.driverId;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const drivers = ss.getSheetByName("DriverProfiles");
    const docs = ss.getSheetByName("DriverDocuments");

    if (!drivers || !docs) {
      throw new Error("Driver sheets not found.");
    }

    const driverHeaders = drivers.getRange(
      1, 1, 1, drivers.getLastColumn()
    ).getValues()[0].map(String);

    const docHeaders = docs.getRange(
      1, 1, 1, docs.getLastColumn()
    ).getValues()[0].map(String);

    const required = [
      "DocumentID", "DriverID", "DocumentType", "FileID",
      "FileURL", "IssueDate", "ExpiryDate", "ReviewStatus",
      "UploadedAt", "ReviewedBy", "ReviewedAt", "ReviewNote"
    ];

    required.forEach(h => {
      if (!docHeaders.includes(h)) {
        throw new Error("Missing document column: " + h);
      }
    });

    const driverIdCol = driverHeaders.indexOf("DriverID");
    const statusCol = driverHeaders.indexOf("ProfileStatus");

    const driverRows = drivers.getDataRange().getValues();

    const driverExists = driverRows.slice(1).some(row =>
      String(row[driverIdCol]).trim() === driverId
    );

    if (!driverExists) {
      throw new Error("Driver not found.");
    }

    const allowedTypes = [
      "NATIONAL_ID",
      "DRIVING_LICENSE",
      "VEHICLE_CARD",
      "INSURANCE",
      "TECHNICAL_INSPECTION",
      "DRIVER_PHOTO"
    ];

    if (!allowedTypes.includes(document.DocumentType)) {
      throw new Error("Invalid document type.");
    }

    // جلوگیری از ثبت تکراری مدرک در وضعیت بررسی
    const existingRows = docs.getDataRange().getValues();
    const typeCol = docHeaders.indexOf("DocumentType");
    const docDriverCol = docHeaders.indexOf("DriverID");
    const reviewCol = docHeaders.indexOf("ReviewStatus");

    const duplicate = existingRows.slice(1).some(row =>
      String(row[docDriverCol]) === String(driverId) &&
      String(row[typeCol]) === String(document.DocumentType) &&
      ["PENDING", "APPROVED"].includes(String(row[reviewCol]))
    );

    if (duplicate) {
      throw new Error(
        "This document already exists in pending or approved status."
      );
    }

    const now = new Date();

    const values = {
      DocumentID: Utilities.getUuid(),
      DriverID: driverId,
      DocumentType: document.DocumentType,
      FileID: "",
      FileURL: "",
      IssueDate: document.IssueDate || "",
      ExpiryDate: document.ExpiryDate || "",
      ReviewStatus: "PENDING",
      UploadedAt: now,
      ReviewedBy: "",
      ReviewedAt: "",
      ReviewNote: ""
    };

    docs.appendRow(
      docHeaders.map(h =>
        Object.prototype.hasOwnProperty.call(values, h)
          ? values[h]
          : ""
      )
    );

    return {
      success: true,
      documentId: values.DocumentID,
      reviewStatus: "PENDING"
    };

  } finally {
    lock.releaseLock();
  }
}


function testDriverDocumentCreation_(token) {
  return driverOpsV1_testExecutionBlocked_();

  const result = driverApiV1_addDocument(token, {
    DocumentType: "DRIVING_LICENSE",
    IssueDate: "2025-01-01",
    ExpiryDate: "2030-01-01"
  });

  if (!result.success) {
    throw new Error("Document test failed.");
  }

  return result;
}

function driverApiV1_getOwnedProfile_(actor) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName("DriverProfiles");
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 1) {
    throw new Error("ساختار پروفایل راننده آماده نیست.");
  }

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0]
    .map(function (value) {
      return String(value).trim();
    });
  const userIdColumn = headers.indexOf("UserID");
  const driverIdColumn = headers.indexOf("DriverID");
  if (userIdColumn < 0 || driverIdColumn < 0) {
    throw new Error("ساختار پروفایل راننده معتبر نیست.");
  }

  const rows = sheet.getLastRow() > 1
    ? sheet.getRange(
      2,
      1,
      sheet.getLastRow() - 1,
      headers.length
    ).getValues()
    : [];
  const matches = rows.filter(function (row) {
    return String(row[userIdColumn] || "").trim() === actor.UserID;
  });

  if (
    matches.length !== 1 ||
    !String(matches[0][driverIdColumn] || "").trim()
  ) {
    throw new Error("پروفایل راننده برای حساب احرازشده پیدا نشد.");
  }

  const driverId = String(matches[0][driverIdColumn]).trim();
  authzV1_requireOwnership_(actor, "DRIVER_PROFILE", driverId);
  return {
    driverId: driverId,
    row: matches[0],
    headers: headers
  };
}


/**
 * SmartTaxi - Driver Document Review
 * ثبت تصمیم مدیر درباره یک مدرک
 *
 * نسخه آزمایشی؛ احراز هویت مدیر هنوز به نشست واقعی متصل نیست.
 */

function reviewDriverDocument(documentId, decision, reviewerId, note) {
  return driverOpsV1_legacyOperationBlocked_();
}

function driverOpsV1_reviewDriverDocument_(documentId, decision, reviewerId, note) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    if (!documentId || !reviewerId) {
      throw new Error("DocumentID and ReviewerID are required.");
    }

    if (!["APPROVED", "REJECTED"].includes(decision)) {
      throw new Error("Invalid review decision.");
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const docs = ss.getSheetByName("DriverDocuments");
    const approvals = ss.getSheetByName("DriverApprovals");

    if (!docs || !approvals) {
      throw new Error("Required sheets not found.");
    }

    const headers = docs.getRange(
      1, 1, 1, docs.getLastColumn()
    ).getValues()[0].map(String);

    const data = docs.getDataRange().getValues();

    const idCol = headers.indexOf("DocumentID");
    const statusCol = headers.indexOf("ReviewStatus");
    const reviewerCol = headers.indexOf("ReviewedBy");
    const reviewedAtCol = headers.indexOf("ReviewedAt");
    const noteCol = headers.indexOf("ReviewNote");
    const driverCol = headers.indexOf("DriverID");
    const typeCol = headers.indexOf("DocumentType");

    const indexes = [
      idCol, statusCol, reviewerCol,
      reviewedAtCol, noteCol, driverCol, typeCol
    ];

    if (indexes.some(i => i === -1)) {
      throw new Error("DriverDocuments structure is invalid.");
    }

    const rowIndex = data.findIndex((row, index) =>
      index > 0 && String(row[idCol]) === String(documentId)
    );

    if (rowIndex === -1) {
      throw new Error("Document not found.");
    }

    if (String(data[rowIndex][statusCol]) !== "PENDING") {
      throw new Error("Only pending documents can be reviewed.");
    }

    const driverId = data[rowIndex][driverCol];
    const documentType = data[rowIndex][typeCol];
    const now = new Date();

    const sheetRow = rowIndex + 1;

    docs.getRange(sheetRow, statusCol + 1).setValue(decision);
    docs.getRange(sheetRow, reviewerCol + 1).setValue(reviewerId);
    docs.getRange(sheetRow, reviewedAtCol + 1).setValue(now);
    docs.getRange(sheetRow, noteCol + 1).setValue(note || "");

    // ثبت سابقه تصمیم در DriverApprovals
    const approvalHeaders = approvals.getRange(
      1, 1, 1, approvals.getLastColumn()
    ).getValues()[0].map(String);

    const approvalValues = {
      ApprovalID: Utilities.getUuid(),
      DriverID: driverId,
      ApprovalType: "DOCUMENT_" + documentType,
      Decision: decision,
      ReviewedBy: reviewerId,
      ReviewNote: note || "",
      CreatedAt: now
    };

    approvals.appendRow(
      approvalHeaders.map(h =>
        Object.prototype.hasOwnProperty.call(approvalValues, h)
          ? approvalValues[h]
          : ""
      )
    );

    Logger.log("Document review completed.");

    return {
      success: true,
      documentId: documentId,
      decision: decision
    };

  } finally {
    lock.releaseLock();
  }
}



function testDriverDocumentReview_() {
  return driverOpsV1_testExecutionBlocked_();

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const docs = ss.getSheetByName("DriverDocuments");

  const data = docs.getDataRange().getValues();
  const headers = data[0].map(String);

  const idCol = headers.indexOf("DocumentID");
  const typeCol = headers.indexOf("DocumentType");
  const statusCol = headers.indexOf("ReviewStatus");
  const driverCol = headers.indexOf("DriverID");

  const row = data.slice(1).find(r =>
    String(r[typeCol]) === "DRIVING_LICENSE" &&
    String(r[statusCol]) === "PENDING" &&
    String(r[driverCol]) !== ""
  );

  if (!row) {
    throw new Error("Pending test document not found.");
  }

  const result = reviewDriverDocument(
    row[idCol],
    "APPROVED",
    "TEST_PERMISSION_USER_001",
    "تأیید آزمایشی گواهینامه"
  );

  Logger.log(JSON.stringify(result));
  Logger.log("DRIVER DOCUMENT REVIEW TEST PASSED");
}


/**
 * SmartTaxi - Final Driver Approval
 * بررسی مدارک و فعال‌سازی نهایی راننده
 */

function approveDriver(driverId, reviewerId, note) {
  return driverOpsV1_legacyOperationBlocked_();
}

function driverOpsV1_approveDriver_(driverId, reviewerId, note) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const drivers = ss.getSheetByName("DriverProfiles");
    const docs = ss.getSheetByName("DriverDocuments");
    const approvals = ss.getSheetByName("DriverApprovals");

    if (!drivers || !docs || !approvals) {
      throw new Error("Required sheets not found.");
    }

    const driverData = drivers.getDataRange().getValues();
    const driverHeaders = driverData[0].map(String);

    const driverIdCol = driverHeaders.indexOf("DriverID");
    const profileStatusCol = driverHeaders.indexOf("ProfileStatus");
    const updatedAtCol = driverHeaders.indexOf("UpdatedAt");

    if ([driverIdCol, profileStatusCol, updatedAtCol].includes(-1)) {
      throw new Error("DriverProfiles structure is invalid.");
    }

    const driverIndex = driverData.findIndex((row, index) =>
      index > 0 &&
      String(row[driverIdCol]) === String(driverId)
    );

    if (driverIndex === -1) {
      throw new Error("Driver not found.");
    }

    const currentStatus = String(
      driverData[driverIndex][profileStatusCol]
    );

    if (currentStatus === "ACTIVE") {
      throw new Error("Driver is already active.");
    }

    if (currentStatus === "REJECTED") {
      throw new Error("Rejected driver cannot be activated directly.");
    }

    const documentData = docs.getDataRange().getValues();
    const documentHeaders = documentData[0].map(String);

    const docDriverCol = documentHeaders.indexOf("DriverID");
    const docTypeCol = documentHeaders.indexOf("DocumentType");
    const docStatusCol = documentHeaders.indexOf("ReviewStatus");

    if ([docDriverCol, docTypeCol, docStatusCol].includes(-1)) {
      throw new Error("DriverDocuments structure is invalid.");
    }

    const requiredDocuments = [
      "NATIONAL_ID",
      "DRIVING_LICENSE",
      "DRIVER_PHOTO"
    ];

    const missingOrRejected = [];

    requiredDocuments.forEach(type => {
      const matching = documentData.slice(1).filter(row =>
        String(row[docDriverCol]) === String(driverId) &&
        String(row[docTypeCol]) === type
      );

      const approved = matching.some(row =>
        String(row[docStatusCol]) === "APPROVED"
      );

      if (!approved) {
        missingOrRejected.push(type);
      }
    });

    if (missingOrRejected.length > 0) {
      throw new Error(
        "Required documents are not approved: " +
        missingOrRejected.join(", ")
      );
    }

    const approvalHeaders = approvals.getRange(
      1, 1, 1, approvals.getLastColumn()
    ).getValues()[0].map(String);

    const approvalValues = {
      ApprovalID: Utilities.getUuid(),
      DriverID: driverId,
      ApprovalType: "FINAL_DRIVER_APPROVAL",
      Decision: "APPROVED",
      ReviewedBy: reviewerId,
      ReviewNote: note || "تأیید نهایی راننده",
      CreatedAt: new Date()
    };

    approvals.appendRow(
      approvalHeaders.map(h =>
        Object.prototype.hasOwnProperty.call(approvalValues, h)
          ? approvalValues[h]
          : ""
      )
    );

    const sheetRow = driverIndex + 1;

    drivers.getRange(
      sheetRow, profileStatusCol + 1
    ).setValue("ACTIVE");

    drivers.getRange(
      sheetRow, updatedAtCol + 1
    ).setValue(new Date());

    return {
      success: true,
      driverId: driverId,
      profileStatus: "ACTIVE"
    };

  } finally {
    lock.releaseLock();
  }
}


function testFinalDriverApproval_(token) {
  return driverOpsV1_testExecutionBlocked_();

  const actor = authzV1_requireActor_(token);
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const drivers = ss.getSheetByName("DriverProfiles");
  const data = drivers.getDataRange().getValues();
  const headers = data[0].map(String);

  const userCol = headers.indexOf("UserID");
  const driverCol = headers.indexOf("DriverID");

  const driver = data.slice(1).find(row =>
    String(row[userCol]).trim() === actor.UserID
  );

  if (!driver) {
    throw new Error("Driver profile not found for the authenticated user.");
  }

  const driverId = driver[driverCol];

  const requiredTypes = [
    "NATIONAL_ID",
    "DRIVER_PHOTO"
  ];

  requiredTypes.forEach(type => {
    const result = driverApiV1_addDocument(token, {
      DocumentType: type
    });

    reviewDriverDocument(
      result.documentId,
      "APPROVED",
      "TEST_PERMISSION_USER_001",
      "تأیید آزمایشی"
    );
  });

  const result = approveDriver(
    driverId,
    "TEST_PERMISSION_USER_001",
    "تأیید نهایی آزمایشی"
  );

  Logger.log(JSON.stringify(result));

  if (!result.success || result.profileStatus !== "ACTIVE") {
    throw new Error("Final driver approval failed.");
  }

  Logger.log("FINAL DRIVER APPROVAL TEST PASSED");
}


/**
 * SmartTaxi - Driver Vehicle Registration
 * ثبت وسیله نقلیه برای راننده
 */

function driverApiV1_registerVehicle(token, vehicle) {
  const actor = authzV1_authorize_(
    token,
    "self.profile",
    null,
    false
  );
  return driverApiV1_registerVehicle_(actor, vehicle);
}

function registerDriverVehicle(token, vehicle) {
  return driverApiV1_registerVehicle(token, vehicle);
}

function driverApiV1_registerVehicle_(actor, vehicle) {
  authzV1_requirePermission_(actor, "self.profile");

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    if (!vehicle || typeof vehicle !== "object" || Array.isArray(vehicle)) {
      throw new Error("اطلاعات وسیله نقلیه معتبر نیست.");
    }

    const driverProfile = driverApiV1_getOwnedProfile_(actor);
    const driverId = driverProfile.driverId;
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const drivers = ss.getSheetByName("DriverProfiles");
    const vehicles = ss.getSheetByName("Vehicles");
    const types = ss.getSheetByName("VehicleTypes");

    if (!drivers || !vehicles || !types) {
      throw new Error("Vehicle database is not initialized.");
    }

    const driverData = drivers.getDataRange().getValues();
    const driverHeaders = driverData[0].map(String);

    const driverIdCol = driverHeaders.indexOf("DriverID");
    const profileStatusCol = driverHeaders.indexOf("ProfileStatus");
    if ([driverIdCol, profileStatusCol].includes(-1)) {
      throw new Error("DriverProfiles structure is invalid.");
    }

    const driver = driverData.slice(1).find(row =>
      String(row[driverIdCol]) === String(driverId)
    );

    if (!driver) {
      throw new Error("Driver not found.");
    }

    if (String(driver[profileStatusCol]) !== "ACTIVE") {
      throw new Error("Driver is not approved.");
    }

    const typeData = types.getDataRange().getValues();
    const typeHeaders = typeData[0].map(String);

    const typeIdCol = typeHeaders.indexOf("VehicleTypeID");
    const codeCol = typeHeaders.indexOf("Code");
    const typeStatusCol = typeHeaders.indexOf("Status");
    if ([typeIdCol, codeCol, typeStatusCol].includes(-1)) {
      throw new Error("VehicleTypes structure is invalid.");
    }

    const vehicleType = typeData.slice(1).find(row =>
      String(row[typeIdCol]) === String(vehicle.VehicleTypeID) &&
      String(row[typeStatusCol]) === "ACTIVE"
    );

    if (!vehicleType) {
      throw new Error("Invalid or inactive vehicle type.");
    }

    const vehicleData = vehicles.getDataRange().getValues();
    const vehicleHeaders = vehicleData[0].map(String);

    const vDriverCol = vehicleHeaders.indexOf("DriverID");
    const vTypeCol = vehicleHeaders.indexOf("VehicleTypeID");
    const plateCol = vehicleHeaders.indexOf("PlateNumber");
    if ([vDriverCol, vTypeCol, plateCol].includes(-1)) {
      throw new Error("Vehicles structure is invalid.");
    }

    // هر راننده از هر نوع فقط یک وسیله
    const duplicateType = vehicleData.slice(1).some(row =>
      String(row[vDriverCol]) === String(driverId) &&
      String(row[vTypeCol]) === String(vehicle.VehicleTypeID)
    );

    if (duplicateType) {
      throw new Error("Driver already has a vehicle of this type.");
    }

    const plateNumber = String(vehicle.PlateNumber || "").trim();

    if (!plateNumber) {
      throw new Error("PlateNumber is required.");
    }

    const duplicatePlate = vehicleData.slice(1).some(row =>
      String(row[plateCol]).trim() === plateNumber
    );

    if (duplicatePlate) {
      throw new Error("This plate number is already registered.");
    }

    const values = {
      VehicleID: Utilities.getUuid(),
      DriverID: driverId,
      VehicleTypeID: vehicle.VehicleTypeID,
      Brand: vehicle.Brand || "",
      Model: vehicle.Model || "",
      Year: vehicle.Year || "",
      PlateNumber: plateNumber,
      Color: vehicle.Color || "",
      Status: "PENDING",
      IsVerified: false,
      VerifiedBy: "",
      VerifiedAt: "",
      CreatedAt: new Date(),
      UpdatedAt: new Date()
    };

    vehicles.appendRow(
      vehicleHeaders.map(h =>
        Object.prototype.hasOwnProperty.call(values, h)
          ? values[h]
          : ""
      )
    );

    return {
      success: true,
      vehicleId: values.VehicleID,
      status: "PENDING",
      vehicleType: vehicleType[codeCol]
    };

  } finally {
    lock.releaseLock();
  }
}


function testDriverVehicleRegistration_(token) {
  return driverOpsV1_testExecutionBlocked_();

  const types = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName("VehicleTypes");
  if (!types) {
    throw new Error("VehicleTypes sheet not found.");
  }

  const typeData = types.getDataRange().getValues();
  const typeHeaders = typeData[0].map(String);

  const typeIdCol = typeHeaders.indexOf("VehicleTypeID");
  const codeCol = typeHeaders.indexOf("Code");
  const statusCol = typeHeaders.indexOf("Status");

  const sedan = typeData.slice(1).find(row =>
    String(row[codeCol]) === "SEDAN" &&
    String(row[statusCol]) === "ACTIVE"
  );

  if (!sedan) {
    throw new Error("Active SEDAN vehicle type not found.");
  }

  const result = driverApiV1_registerVehicle(token, {
    VehicleTypeID: sedan[typeIdCol],
    Brand: "پژو",
    Model: "۲۰۶",
    Year: 1402,
    PlateNumber: "TEST-123",
    Color: "سفید"
  });

  if (!result.success || result.status !== "PENDING") {
    throw new Error("Driver vehicle registration test failed.");
  }
  return result;
}



function reviewDriverVehicle(vehicleId, decision, reviewerId, note) {
  return driverOpsV1_legacyOperationBlocked_();
}

function driverOpsV1_reviewDriverVehicle_(vehicleId, decision, reviewerId, note) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    if (!["APPROVED", "REJECTED"].includes(decision)) {
      throw new Error("Invalid decision.");
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("Vehicles");

    if (!sheet) {
      throw new Error("Vehicles sheet not found.");
    }

    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);

    const idCol = headers.indexOf("VehicleID");
    const statusCol = headers.indexOf("Status");
    const verifiedCol = headers.indexOf("IsVerified");
    const reviewerCol = headers.indexOf("VerifiedBy");
    const verifiedAtCol = headers.indexOf("VerifiedAt");
    const updatedCol = headers.indexOf("UpdatedAt");

    if ([idCol, statusCol, verifiedCol, reviewerCol,
      verifiedAtCol, updatedCol].includes(-1)) {
      throw new Error("Vehicles structure is invalid.");
    }

    const index = data.findIndex((row, i) =>
      i > 0 && String(row[idCol]) === String(vehicleId)
    );

    if (index === -1) {
      throw new Error("Vehicle not found.");
    }

    if (String(data[index][statusCol]) !== "PENDING") {
      throw new Error("Only pending vehicles can be reviewed.");
    }

    const rowNumber = index + 1;
    const now = new Date();

    sheet.getRange(rowNumber, statusCol + 1)
      .setValue(decision);

    sheet.getRange(rowNumber, verifiedCol + 1)
      .setValue(decision === "APPROVED");

    sheet.getRange(rowNumber, reviewerCol + 1)
      .setValue(reviewerId);

    sheet.getRange(rowNumber, verifiedAtCol + 1)
      .setValue(now);

    sheet.getRange(rowNumber, updatedCol + 1)
      .setValue(now);

    // ثبت سابقه بررسی
    const approvals = ss.getSheetByName("DriverApprovals");
    const approvalHeaders = approvals.getRange(
      1, 1, 1, approvals.getLastColumn()
    ).getValues()[0].map(String);

    const vehicleData = {
      ApprovalID: Utilities.getUuid(),
      DriverID: data[index][headers.indexOf("DriverID")],
      ApprovalType: "VEHICLE_REVIEW",
      Decision: decision,
      ReviewedBy: reviewerId,
      ReviewNote: note || "",
      CreatedAt: now
    };

    approvals.appendRow(
      approvalHeaders.map(h =>
        Object.prototype.hasOwnProperty.call(vehicleData, h)
          ? vehicleData[h]
          : ""
      )
    );

    return {
      success: true,
      vehicleId: vehicleId,
      status: decision,
      isVerified: decision === "APPROVED"
    };

  } finally {
    lock.releaseLock();
  }
}


function testDriverVehicleReview_() {
  return driverOpsV1_testExecutionBlocked_();

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("Vehicles");

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);

  const idCol = headers.indexOf("VehicleID");
  const statusCol = headers.indexOf("Status");
  const driverCol = headers.indexOf("DriverID");

  const row = data.slice(1).find(r =>
    String(r[statusCol]) === "PENDING" &&
    String(r[driverCol]) !== ""
  );

  if (!row) {
    throw new Error("Pending test vehicle not found.");
  }

  const result = reviewDriverVehicle(
    row[idCol],
    "APPROVED",
    "TEST_PERMISSION_USER_001",
    "تأیید آزمایشی وسیله نقلیه"
  );

  Logger.log(JSON.stringify(result));

  if (!result.success || !result.isVerified) {
    throw new Error("Vehicle review test failed.");
  }

  Logger.log("DRIVER VEHICLE REVIEW TEST PASSED");
}


/**
 * SmartTaxi - Active Vehicle Selection
 * انتخاب وسیله فعال راننده
 */

function selectActiveVehicle(driverId, vehicleId) {
  return driverOpsV1_legacyOperationBlocked_();
}

function driverOpsV1_selectActiveVehicle_(driverId, vehicleId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const drivers = ss.getSheetByName("DriverProfiles");
    const vehicles = ss.getSheetByName("Vehicles");
    const sessions = ss.getSheetByName("DriverSessions");

    if (!drivers || !vehicles || !sessions) {
      throw new Error("Required sheets not found.");
    }

    // بررسی وضعیت راننده
    const driverData = drivers.getDataRange().getValues();
    const driverHeaders = driverData[0].map(String);

    const driverIdCol = driverHeaders.indexOf("DriverID");
    const profileStatusCol = driverHeaders.indexOf("ProfileStatus");

    const driver = driverData.slice(1).find(row =>
      String(row[driverIdCol]) === String(driverId)
    );

    if (!driver) {
      throw new Error("Driver not found.");
    }

    if (String(driver[profileStatusCol]) !== "ACTIVE") {
      throw new Error("Driver is not active.");
    }

    // بررسی وسیله
    const vehicleData = vehicles.getDataRange().getValues();
    const vehicleHeaders = vehicleData[0].map(String);

    const vehicleIdCol = vehicleHeaders.indexOf("VehicleID");
    const vehicleDriverCol = vehicleHeaders.indexOf("DriverID");
    const vehicleStatusCol = vehicleHeaders.indexOf("Status");
    const verifiedCol = vehicleHeaders.indexOf("IsVerified");

    const vehicle = vehicleData.slice(1).find(row =>
      String(row[vehicleIdCol]) === String(vehicleId) &&
      String(row[vehicleDriverCol]) === String(driverId)
    );

    if (!vehicle) {
      throw new Error("Vehicle does not belong to this driver.");
    }

    if (
      String(vehicle[vehicleStatusCol]) !== "APPROVED" ||
      vehicle[verifiedCol] !== true
    ) {
      throw new Error("Vehicle is not verified.");
    }

    // بررسی سفر فعال
    const sessionData = sessions.getDataRange().getValues();
    const sessionHeaders = sessionData[0].map(String);

    const sessionDriverCol = sessionHeaders.indexOf("DriverID");
    const sessionVehicleCol = sessionHeaders.indexOf("VehicleID");
    const sessionStatusCol = sessionHeaders.indexOf("Status");
    const sessionEndedCol = sessionHeaders.indexOf("EndedAt");

    const activeTripStatuses = [
      "ON_TRIP",
      "ASSIGNED",
      "ARRIVED",
      "IN_PROGRESS"
    ];

    const hasActiveTrip = sessionData.slice(1).some(row =>
      String(row[sessionDriverCol]) === String(driverId) &&
      activeTripStatuses.includes(String(row[sessionStatusCol]))
    );

    if (hasActiveTrip) {
      throw new Error("Cannot change vehicle during an active trip.");
    }

    // پایان نشست وسیله قبلی
    const now = new Date();

    for (let i = 1; i < sessionData.length; i++) {
      const row = sessionData[i];

      if (
        String(row[sessionDriverCol]) === String(driverId) &&
        String(row[sessionStatusCol]) === "ACTIVE"
      ) {
        sessions.getRange(i + 1, sessionStatusCol + 1)
          .setValue("ENDED");

        sessions.getRange(i + 1, sessionEndedCol + 1)
          .setValue(now);
      }
    }

    // ایجاد نشست جدید برای وسیله انتخابی
    const sessionValues = {
      SessionID: Utilities.getUuid(),
      DriverID: driverId,
      VehicleID: vehicleId,
      StartedAt: now,
      EndedAt: "",
      Status: "ACTIVE"
    };

    sessions.appendRow(
      sessionHeaders.map(h =>
        Object.prototype.hasOwnProperty.call(sessionValues, h)
          ? sessionValues[h]
          : ""
      )
    );

    return {
      success: true,
      driverId: driverId,
      vehicleId: vehicleId,
      status: "ACTIVE"
    };

  } finally {
    lock.releaseLock();
  }
}



function testActiveVehicleSelection_() {
  return driverOpsV1_testExecutionBlocked_();

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const drivers = ss.getSheetByName("DriverProfiles");
  const vehicles = ss.getSheetByName("Vehicles");

  const driverData = drivers.getDataRange().getValues();
  const driverHeaders = driverData[0].map(String);

  const userCol = driverHeaders.indexOf("UserID");
  const driverIdCol = driverHeaders.indexOf("DriverID");

  const driver = driverData.slice(1).find(row =>
    String(row[userCol]) === "TEST_DRIVER_USER_001"
  );

  if (!driver) {
    throw new Error("Test driver not found.");
  }

  const driverId = driver[driverIdCol];

  const vehicleData = vehicles.getDataRange().getValues();
  const vehicleHeaders = vehicleData[0].map(String);

  const vDriverCol = vehicleHeaders.indexOf("DriverID");
  const vIdCol = vehicleHeaders.indexOf("VehicleID");
  const vStatusCol = vehicleHeaders.indexOf("Status");

  const vehicle = vehicleData.slice(1).find(row =>
    String(row[vDriverCol]) === String(driverId) &&
    String(row[vStatusCol]) === "APPROVED"
  );

  if (!vehicle) {
    throw new Error("Approved test vehicle not found.");
  }

  const result = selectActiveVehicle(
    driverId,
    vehicle[vIdCol]
  );

  Logger.log(JSON.stringify(result));

  if (!result.success) {
    throw new Error("Active vehicle selection failed.");
  }

  Logger.log("ACTIVE VEHICLE TEST PASSED");
}

function driverOpsV1_legacyOperationBlocked_() {
  throw new Error(
    "این عملیات قدیمی تا پیاده‌سازی API مدیریتی توکن‌محور غیرفعال است."
  );
}

function driverOpsV1_testExecutionBlocked_() {
  throw new Error(
    "اجرای تست‌های تغییردهنده تا فراهم‌شدن محیط آزمایشی مستقل غیرفعال است."
  );
}
