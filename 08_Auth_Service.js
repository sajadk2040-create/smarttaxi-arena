const AUTH_V2_CONFIG = {
  TIME_ZONE: "Asia/Tehran",
  PASSWORD_ALGORITHM: "PBKDF2-HMAC-SHA256+HMAC-SHA256-PEPPER-V1",
  PASSWORD_ITERATIONS: 100000,
  MIN_PASSWORD_LENGTH: 12,
  MAX_PASSWORD_LENGTH: 128,
  MAX_LOGIN_PASSWORD_LENGTH: 256,
  MAX_PASSWORD_ITERATIONS: 250000,
  PASSWORD_KEY_LENGTH: 32,
  LOGIN_WINDOW_MILLISECONDS: 15 * 60 * 1000,
  MAX_FAILED_LOGINS: 5,
  SESSION_TTL_MILLISECONDS: 12 * 60 * 60 * 1000,
  SESSION_IDLE_MILLISECONDS: 30 * 60 * 1000,
  PEPPER_PROPERTY: "AUTH_V2_PEPPER",
  TOKEN_KEY_PROPERTY: "AUTH_V2_TOKEN_KEY"
};

const AUTH_V2_SCHEMAS = {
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

/**
 * Explicitly prepares auth sheets without deleting or rewriting existing data.
 * This function is not called automatically by login or session operations.
 */
function authV2_initializeSchema_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  if (!ss) {
    throw new Error("فایل Google Sheets فعال پیدا نشد.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    Object.keys(AUTH_V2_SCHEMAS).forEach(function (sheetName) {
      const requiredHeaders = AUTH_V2_SCHEMAS[sheetName];
      let sheet = ss.getSheetByName(sheetName);

      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
        sheet.getRange(1, 1, 1, requiredHeaders.length)
          .setValues([requiredHeaders]);
        sheet.setFrozenRows(1);
        return;
      }

      const lastColumn = sheet.getLastColumn();
      const existingHeaders = lastColumn > 0
        ? sheet.getRange(1, 1, 1, lastColumn)
          .getValues()[0]
          .map(function (value) {
            return String(value).trim();
          })
        : [];

      const missingHeaders = requiredHeaders.filter(function (header) {
        return existingHeaders.indexOf(header) < 0;
      });

      if (missingHeaders.length > 0) {
        sheet.getRange(
          1,
          lastColumn + 1,
          1,
          missingHeaders.length
        ).setValues([missingHeaders]);
      }

      sheet.setFrozenRows(1);
    });

    ss.setSpreadsheetTimeZone(AUTH_V2_CONFIG.TIME_ZONE);

    return {
      success: true,
      sheets: Object.keys(AUTH_V2_SCHEMAS),
      timeZone: AUTH_V2_CONFIG.TIME_ZONE
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Internal provisioning helper for an existing account.
 * Do not expose this function through a client-callable wrapper.
 */
function authV2_setPasswordForUser_(userId, password) {
  if (!userId) {
    throw new Error("شناسه حساب الزامی است.");
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const sheets = authV2_getRequiredSheets_();
    const users = authV2_readTable_(sheets.Users, AUTH_V2_SCHEMAS.Users);
    const idColumn = users.headerMap.UserID;
    const matches = users.rows.filter(function (item) {
      return String(item.values[idColumn]) === String(userId);
    });

    if (matches.length !== 1) {
      throw new Error("حساب کاربری پیدا نشد یا شناسه تکراری است.");
    }

    const credential = authV2_createPasswordRecord_(password);
    const user = matches[0];
    const row = user.values.slice();

    row[users.headerMap.PasswordHash] = credential.passwordHash;
    row[users.headerMap.PasswordSalt] = credential.passwordSalt;
    row[users.headerMap.PasswordIterations] =
      credential.passwordIterations;
    row[users.headerMap.PasswordAlgorithm] =
      credential.passwordAlgorithm;
    row[users.headerMap.UpdatedAt] = new Date();

    sheets.Users.getRange(
      user.rowNumber,
      1,
      1,
      row.length
    ).setValues([row]);

    authV2_revokeUserSessions_(sheets.AuthSessions, String(userId));

    return { success: true };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Authenticates by mobile and password and returns a one-time bearer token.
 */
function authV2_login(mobile, password) {
  const normalizedMobile = authV2_normalizeMobile_(mobile);
  const passwordText = typeof password === "string" ? password : "";
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const pepper = authV2_getPepper_();
    const sheets = authV2_getRequiredSheets_();
    const users = authV2_readTable_(sheets.Users, AUTH_V2_SCHEMAS.Users);
    const attempts = authV2_readTable_(
      sheets.LoginAttempts,
      AUTH_V2_SCHEMAS.LoginAttempts
    );

    if (
      !normalizedMobile ||
      passwordText.length > AUTH_V2_CONFIG.MAX_LOGIN_PASSWORD_LENGTH
    ) {
      if (normalizedMobile) {
        authV2_appendLoginAttempt_(
          sheets.LoginAttempts,
          attempts.headers,
          normalizedMobile,
          false,
          "INVALID_CREDENTIALS"
        );
      }

      authV2_runDummyPasswordCheck_(passwordText, pepper);
      throw authV2_invalidCredentialsError_();
    }

    const now = new Date();
    const failedCount = authV2_countRecentFailures_(
      attempts,
      normalizedMobile,
      now
    );
    const rateLimited =
      failedCount >= AUTH_V2_CONFIG.MAX_FAILED_LOGINS;

    const mobileColumn = users.headerMap.Mobile;
    const userMatches = users.rows.filter(function (item) {
      return authV2_normalizeMobile_(
        item.values[mobileColumn]
      ) === normalizedMobile;
    });

    if (rateLimited || userMatches.length !== 1) {
      authV2_runDummyPasswordCheck_(passwordText, pepper);

      authV2_appendLoginAttempt_(
        sheets.LoginAttempts,
        attempts.headers,
        normalizedMobile,
        false,
        rateLimited ? "RATE_LIMITED" : "INVALID_CREDENTIALS"
      );

      throw authV2_invalidCredentialsError_();
    }

    const user = userMatches[0];
    const status = String(
      user.values[users.headerMap.Status] || ""
    ).trim().toUpperCase();
    const passwordMatches = authV2_verifyPassword_(
      passwordText,
      user.values,
      users.headerMap,
      pepper
    );

    if (status !== "ACTIVE" || !passwordMatches) {
      authV2_appendLoginAttempt_(
        sheets.LoginAttempts,
        attempts.headers,
        normalizedMobile,
        false,
        "INVALID_CREDENTIALS"
      );

      throw authV2_invalidCredentialsError_();
    }

    const token = authV2_createSession_(
      sheets.AuthSessions,
      user.values[users.headerMap.UserID],
      now
    );

    try {
      authV2_appendLoginAttempt_(
        sheets.LoginAttempts,
        attempts.headers,
        normalizedMobile,
        true,
        ""
      );

      sheets.Users.getRange(
        user.rowNumber,
        users.headerMap.LastLogin + 1
      ).setValue(now);
    } catch (error) {
      authV2_revokeSessionById_(
        sheets.AuthSessions,
        token.sessionId,
        now
      );
      throw error;
    }

    return {
      success: true,
      token: token.value,
      expiresAt: authV2_formatTehran_(token.expiresAt),
      user: authV2_publicUser_(user.values, users.headerMap)
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Validates a bearer token, records activity, and returns the server-resolved user.
 */
function authV2_validateSession(token) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const sheets = authV2_getRequiredSheets_();
    const session = authV2_findActiveSession_(
      sheets.AuthSessions,
      token,
      new Date()
    );
    const users = authV2_readTable_(sheets.Users, AUTH_V2_SCHEMAS.Users);
    const userIdColumn = users.headerMap.UserID;
    const matches = users.rows.filter(function (item) {
      return String(item.values[userIdColumn]) === session.userId;
    });

    if (matches.length !== 1) {
      authV2_setSessionStatus_(
        sheets.AuthSessions,
        session,
        "REVOKED",
        new Date()
      );
      throw authV2_invalidSessionError_();
    }

    const user = matches[0];
    if (
      String(user.values[users.headerMap.Status] || "")
        .trim()
        .toUpperCase() !== "ACTIVE"
    ) {
      authV2_setSessionStatus_(
        sheets.AuthSessions,
        session,
        "REVOKED",
        new Date()
      );
      throw authV2_invalidSessionError_();
    }

    const now = new Date();
    sheets.AuthSessions.getRange(
      session.rowNumber,
      session.headerMap.LastActivityAt + 1
    ).setValue(now);

    return {
      authenticated: true,
      user: authV2_publicUser_(user.values, users.headerMap),
      expiresAt: authV2_formatTehran_(session.expiresAt)
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Returns identity only after validating the supplied bearer token.
 * Callers must never substitute a client-supplied userId for this result.
 */
function authV2_getActorFromToken(token) {
  return authV2_validateSession(token).user;
}

/**
 * Revokes the session represented by the bearer token; repeated logout is safe.
 */
function authV2_logout(token) {
  const tokenText = authV2_validateTokenShape_(token);
  if (!tokenText) {
    return { success: true };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const sheet = authV2_getRequiredSheets_().AuthSessions;
    const table = authV2_readTable_(
      sheet,
      AUTH_V2_SCHEMAS.AuthSessions
    );
    const tokenHash = authV2_hashToken_(tokenText);
    const matches = table.rows.filter(function (item) {
      return authV2_constantTimeEqual_(
        String(item.values[table.headerMap.TokenHash] || ""),
        tokenHash
      );
    });

    if (matches.length > 1) {
      throw new Error("ساختار نشست‌ها معتبر نیست.");
    }

    if (matches.length === 1) {
      const session = authV2_sessionObject_(
        matches[0],
        table.headerMap
      );

      if (session.status === "ACTIVE") {
        const now = new Date();
        const expired =
          !Number.isFinite(session.expiresAt.getTime()) ||
          session.expiresAt.getTime() <= now.getTime();
        authV2_setSessionStatus_(
          sheet,
          session,
          expired ? "EXPIRED" : "REVOKED",
          now
        );
      }
    }

    return { success: true };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Revokes every session for the user identified by the current valid token.
 */
function authV2_logoutAllSessions(token) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    const sheets = authV2_getRequiredSheets_();
    const session = authV2_findActiveSession_(
      sheets.AuthSessions,
      token,
      new Date()
    );
    const revokedCount = authV2_revokeUserSessions_(
      sheets.AuthSessions,
      session.userId
    );

    return {
      success: true,
      revokedSessions: revokedCount
    };
  } finally {
    lock.releaseLock();
  }
}

function authV2_createPasswordRecord_(password) {
  if (typeof password !== "string") {
    throw new Error("رمز عبور معتبر نیست.");
  }

  const length = Array.from(password).length;
  if (
    length < AUTH_V2_CONFIG.MIN_PASSWORD_LENGTH ||
    length > AUTH_V2_CONFIG.MAX_PASSWORD_LENGTH
  ) {
    throw new Error(
      "رمز عبور باید بین ۱۲ تا ۱۲۸ نویسه باشد."
    );
  }

  const pepper = authV2_getPepper_();
  const passwordSalt = authV2_generateSalt_(pepper);
  const passwordHash = authV2_derivePasswordHash_(
    password,
    passwordSalt,
    AUTH_V2_CONFIG.PASSWORD_ITERATIONS,
    pepper
  );

  return {
    passwordHash: passwordHash,
    passwordSalt: passwordSalt,
    passwordIterations: AUTH_V2_CONFIG.PASSWORD_ITERATIONS,
    passwordAlgorithm: AUTH_V2_CONFIG.PASSWORD_ALGORITHM
  };
}

function authV2_derivePasswordHash_(
  password,
  salt,
  iterations,
  pepper
) {
  if (typeof pbkdf2Sha256 !== "function") {
    throw new Error("تابع PBKDF2 موجود نیست.");
  }

  const pepperedPassword = authV2_bytesToHex_(
    Utilities.computeHmacSha256Signature(
      password,
      pepper,
      Utilities.Charset.UTF_8
    )
  );

  return pbkdf2Sha256(
    pepperedPassword,
    salt,
    iterations,
    AUTH_V2_CONFIG.PASSWORD_KEY_LENGTH
  );
}

function authV2_verifyPassword_(password, userRow, headerMap, pepper) {
  const algorithm = String(
    userRow[headerMap.PasswordAlgorithm] || ""
  );
  const salt = String(userRow[headerMap.PasswordSalt] || "");
  const expectedHash = String(userRow[headerMap.PasswordHash] || "")
    .toLowerCase();
  const iterations = Number(
    userRow[headerMap.PasswordIterations]
  );

  const validRecord =
    algorithm === AUTH_V2_CONFIG.PASSWORD_ALGORITHM &&
    /^[a-f0-9]{64}$/i.test(salt) &&
    /^[a-f0-9]{64}$/i.test(expectedHash) &&
    Number.isInteger(iterations) &&
    iterations >= AUTH_V2_CONFIG.PASSWORD_ITERATIONS &&
    iterations <= AUTH_V2_CONFIG.MAX_PASSWORD_ITERATIONS &&
    typeof password === "string" &&
    password.length <= AUTH_V2_CONFIG.MAX_LOGIN_PASSWORD_LENGTH;

  if (!validRecord) {
    authV2_runDummyPasswordCheck_(password, pepper);
    return false;
  }

  const actualHash = authV2_derivePasswordHash_(
    password,
    salt,
    iterations,
    pepper
  );

  return authV2_constantTimeEqual_(actualHash, expectedHash);
}

function authV2_runDummyPasswordCheck_(password, pepper) {
  const safePassword =
    typeof password === "string" &&
    password.length <= AUTH_V2_CONFIG.MAX_LOGIN_PASSWORD_LENGTH
      ? password
      : "invalid-credential";

  authV2_derivePasswordHash_(
    safePassword,
    "0".repeat(64),
    AUTH_V2_CONFIG.PASSWORD_ITERATIONS,
    pepper
  );
}

function authV2_getPepper_() {
  return authV2_getSecret_(
    AUTH_V2_CONFIG.PEPPER_PROPERTY,
    "راز PBKDF2"
  );
}

function authV2_getTokenKey_() {
  return authV2_getSecret_(
    AUTH_V2_CONFIG.TOKEN_KEY_PROPERTY,
    "کلید توکن نشست"
  );
}

function authV2_getSecret_(propertyName, label) {
  const pepper = PropertiesService.getScriptProperties()
    .getProperty(propertyName);
  if (
    typeof pepper !== "string" ||
    !/^[a-f0-9]{64,128}$/i.test(pepper)
  ) {
    throw new Error(
      label + " در Script Properties تنظیم نشده یا قالب آن نامعتبر است."
    );
  }

  return pepper;
}

function authV2_generateSalt_(pepper) {
  const nonce = authV2_createNonce_();
  return authV2_bytesToHex_(
    Utilities.computeHmacSha256Signature(
      "password-salt:" + nonce,
      pepper,
      Utilities.Charset.UTF_8
    )
  );
}

function authV2_generateToken_() {
  const tokenKey = authV2_getTokenKey_();
  const nonce = authV2_createNonce_();
  return authV2_bytesToHex_(
    Utilities.computeHmacSha256Signature(
      "session-token:" + nonce,
      tokenKey,
      Utilities.Charset.UTF_8
    )
  );
}

function authV2_createNonce_() {
  return (
    Utilities.getUuid().replace(/-/g, "") +
    Utilities.getUuid().replace(/-/g, "")
  ).toLowerCase();
}

function authV2_createSession_(sheet, userId, now) {
  const table = authV2_readTable_(
    sheet,
    AUTH_V2_SCHEMAS.AuthSessions
  );
  const token = authV2_generateToken_();
  const expiresAt = new Date(
    now.getTime() + AUTH_V2_CONFIG.SESSION_TTL_MILLISECONDS
  );

  const record = {
    SessionID: Utilities.getUuid(),
    UserID: String(userId),
    TokenHash: authV2_hashToken_(token),
    CreatedAt: now,
    ExpiresAt: expiresAt,
    LastActivityAt: now,
    Status: "ACTIVE",
    RevokedAt: ""
  };

  sheet.appendRow(table.headers.map(function (header) {
    return record[header] === undefined ? "" : record[header];
  }));

  return {
    value: token,
    sessionId: record.SessionID,
    expiresAt: expiresAt
  };
}

function authV2_findActiveSession_(sheet, token, now) {
  const tokenText = authV2_validateTokenShape_(token);
  if (!tokenText) {
    throw authV2_invalidSessionError_();
  }

  const table = authV2_readTable_(
    sheet,
    AUTH_V2_SCHEMAS.AuthSessions
  );
  const tokenHash = authV2_hashToken_(tokenText);
  const matches = table.rows.filter(function (item) {
    return authV2_constantTimeEqual_(
      String(item.values[table.headerMap.TokenHash] || ""),
      tokenHash
    );
  });

  if (matches.length !== 1) {
    throw authV2_invalidSessionError_();
  }

  const session = authV2_sessionObject_(
    matches[0],
    table.headerMap
  );
  const expiresAtMs = session.expiresAt.getTime();
  const lastActivityMs = session.lastActivityAt.getTime();
  const nowMs = now.getTime();

  if (
    session.status !== "ACTIVE" ||
    !Number.isFinite(expiresAtMs) ||
    !Number.isFinite(lastActivityMs) ||
    expiresAtMs <= nowMs ||
    lastActivityMs + AUTH_V2_CONFIG.SESSION_IDLE_MILLISECONDS <= nowMs
  ) {
    if (session.status === "ACTIVE") {
      authV2_setSessionStatus_(
        sheet,
        session,
        "EXPIRED",
        now
      );
    }
    throw authV2_invalidSessionError_();
  }

  return session;
}

function authV2_sessionObject_(item, headerMap) {
  const values = item.values;
  return {
    rowNumber: item.rowNumber,
    headerMap: headerMap,
    userId: String(values[headerMap.UserID] || ""),
    status: String(values[headerMap.Status] || "")
      .trim()
      .toUpperCase(),
    expiresAt: authV2_asDate_(values[headerMap.ExpiresAt]),
    lastActivityAt: authV2_asDate_(
      values[headerMap.LastActivityAt]
    )
  };
}

function authV2_setSessionStatus_(sheet, session, status, now) {
  sheet.getRange(
    session.rowNumber,
    session.headerMap.Status + 1
  ).setValue(status);

  if (status === "REVOKED") {
    sheet.getRange(
      session.rowNumber,
      session.headerMap.RevokedAt + 1
    ).setValue(now);
  }
}

function authV2_revokeUserSessions_(sheet, userId) {
  const table = authV2_readTable_(
    sheet,
    AUTH_V2_SCHEMAS.AuthSessions
  );
  const now = new Date();
  let revokedCount = 0;

  table.rows.forEach(function (item) {
    if (
      String(item.values[table.headerMap.UserID]) ===
        String(userId) &&
      String(item.values[table.headerMap.Status])
        .trim()
        .toUpperCase() === "ACTIVE"
    ) {
      sheet.getRange(
        item.rowNumber,
        table.headerMap.Status + 1
      ).setValue("REVOKED");
      sheet.getRange(
        item.rowNumber,
        table.headerMap.RevokedAt + 1
      ).setValue(now);
      revokedCount++;
    }
  });

  return revokedCount;
}

function authV2_revokeSessionById_(sheet, sessionId, now) {
  const table = authV2_readTable_(
    sheet,
    AUTH_V2_SCHEMAS.AuthSessions
  );
  const sessionIdColumn = table.headerMap.SessionID;
  const matches = table.rows.filter(function (item) {
    return String(item.values[sessionIdColumn]) === String(sessionId);
  });

  if (matches.length !== 1) {
    throw new Error("نشست ایجادشده برای لغو پیدا نشد.");
  }

  authV2_setSessionStatus_(
    sheet,
    authV2_sessionObject_(matches[0], table.headerMap),
    "REVOKED",
    now
  );
}

function authV2_countRecentFailures_(attempts, mobile, now) {
  const mobileColumn = attempts.headerMap.Mobile;
  const attemptedAtColumn = attempts.headerMap.AttemptedAt;
  const successColumn = attempts.headerMap.Success;
  const reasonColumn = attempts.headerMap.FailureReason;
  const cutoff =
    now.getTime() - AUTH_V2_CONFIG.LOGIN_WINDOW_MILLISECONDS;

  return attempts.rows.filter(function (item) {
    const attemptedAt = authV2_asDate_(
      item.values[attemptedAtColumn]
    );
    const success = item.values[successColumn];

    return (
      authV2_normalizeMobile_(item.values[mobileColumn]) === mobile &&
      !authV2_truthy_(success) &&
      String(item.values[reasonColumn] || "") === "INVALID_CREDENTIALS" &&
      Number.isFinite(attemptedAt.getTime()) &&
      attemptedAt.getTime() > cutoff &&
      attemptedAt.getTime() <= now.getTime()
    );
  }).length;
}

function authV2_appendLoginAttempt_(
  sheet,
  headers,
  mobile,
  success,
  failureReason
) {
  const record = {
    AttemptID: Utilities.getUuid(),
    Mobile: mobile,
    AttemptedAt: new Date(),
    Success: success,
    IPAddress: "",
    FailureReason: failureReason
  };

  sheet.appendRow(headers.map(function (header) {
    return record[header] === undefined ? "" : record[header];
  }));
}

function authV2_getRequiredSheets_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error("فایل Google Sheets فعال پیدا نشد.");
  }

  const sheets = {};
  Object.keys(AUTH_V2_SCHEMAS).forEach(function (name) {
    sheets[name] = ss.getSheetByName(name);
    if (!sheets[name]) {
      throw new Error(
        "ساختار احراز هویت آماده نیست؛ ابتدا تابع خصوصی authV2_initializeSchema_ را اجرا کنید."
      );
    }
  });

  return sheets;
}

function authV2_readTable_(sheet, requiredHeaders) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < 1 || sheet.getLastRow() < 1) {
    throw new Error("سرستون‌های شیت " + sheet.getName() + " موجود نیست.");
  }

  const headers = sheet.getRange(1, 1, 1, lastColumn)
    .getValues()[0]
    .map(function (value) {
      return String(value).trim();
    });
  const headerMap = {};

  headers.forEach(function (header, index) {
    if (!header || headerMap[header] !== undefined) {
      throw new Error(
        "سرستون خالی یا تکراری در شیت " + sheet.getName() + " وجود دارد."
      );
    }
    headerMap[header] = index;
  });

  const missingHeaders = requiredHeaders.filter(function (header) {
    return headerMap[header] === undefined;
  });
  if (missingHeaders.length > 0) {
    throw new Error(
      "ستون‌های لازم در شیت " + sheet.getName() +
      " موجود نیستند: " + missingHeaders.join(", ")
    );
  }

  const values = sheet.getLastRow() > 1
    ? sheet.getRange(
      2,
      1,
      sheet.getLastRow() - 1,
      lastColumn
    ).getValues()
    : [];

  return {
    headers: headers,
    headerMap: headerMap,
    rows: values.map(function (row, index) {
      return {
        rowNumber: index + 2,
        values: row
      };
    }).filter(function (item) {
      return item.values.some(function (value) {
        return value !== "" && value !== null;
      });
    })
  };
}

function authV2_publicUser_(row, headerMap) {
  return {
    userId: String(row[headerMap.UserID]),
    fullName: String(row[headerMap.FullName] || ""),
    mobile: String(row[headerMap.Mobile] || ""),
    email: String(row[headerMap.Email] || ""),
    status: String(row[headerMap.Status] || "")
  };
}

function authV2_normalizeMobile_(value) {
  if (typeof value !== "string" && typeof value !== "number") {
    return "";
  }

  let mobile = String(value).trim()
    .replace(/[۰-۹]/g, function (digit) {
      return String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit));
    })
    .replace(/[٠-٩]/g, function (digit) {
      return String("٠١٢٣٤٥٦٧٨٩".indexOf(digit));
    })
    .replace(/[\s().-]/g, "");

  if (mobile.indexOf("+") === 0) {
    mobile = mobile.substring(1);
  }
  if (mobile.indexOf("0098") === 0) {
    mobile = "98" + mobile.substring(4);
  }
  if (mobile.indexOf("98") === 0 && mobile.length === 12) {
    mobile = "0" + mobile.substring(2);
  }
  if (/^9\d{9}$/.test(mobile)) {
    mobile = "0" + mobile;
  }

  return /^09\d{9}$/.test(mobile) ? mobile : "";
}

function authV2_validateTokenShape_(token) {
  if (typeof token !== "string") {
    return "";
  }
  const value = token.trim();
  return /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : "";
}

function authV2_hashToken_(token) {
  return authV2_bytesToHex_(
    Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      token,
      Utilities.Charset.UTF_8
    )
  );
}

function authV2_bytesToHex_(bytes) {
  return bytes.map(function (byte) {
    return (byte & 255).toString(16).padStart(2, "0");
  }).join("");
}

function authV2_constantTimeEqual_(left, right) {
  if (typeof left !== "string" || typeof right !== "string") {
    return false;
  }

  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);

  for (let index = 0; index < length; index++) {
    difference |=
      (left.charCodeAt(index) || 0) ^
      (right.charCodeAt(index) || 0);
  }

  return difference === 0;
}

function authV2_asDate_(value) {
  const date = value instanceof Date
    ? new Date(value.getTime())
    : new Date(value);
  return date;
}

function authV2_formatTehran_(date) {
  return Utilities.formatDate(
    date,
    AUTH_V2_CONFIG.TIME_ZONE,
    "yyyy-MM-dd'T'HH:mm:ssXXX"
  );
}

function authV2_truthy_(value) {
  return value === true ||
    String(value).trim().toUpperCase() === "TRUE";
}

function authV2_invalidCredentialsError_() {
  return new Error("شماره موبایل یا رمز عبور نادرست است.");
}

function authV2_invalidSessionError_() {
  return new Error("نشست معتبر نیست یا منقضی شده است.");
}
