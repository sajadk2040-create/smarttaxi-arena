function initializeDriverWorkDatabase_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sheetName = "DriverWorkSessions";
  let sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  const headers = [
    "WorkSessionID",
    "DriverID",
    "VehicleID",
    "RegionID",
    "StartedAt",
    "EndedAt",
    "Status",
    "CreatedAt"
  ];

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length)
      .setValues([headers]);
  } else {
    const existing = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    headers.forEach(h => {
      if (!existing.includes(h)) {
        throw new Error(
          "DriverWorkSessions header mismatch. Missing: " + h
        );
      }
    });
  }

  Logger.log("DriverWorkSessions initialized.");
}

function driverAttendanceV1_withFreshActorUnderLock_(token, action) {
  const ss = driverRegionV1_getSpreadsheet_();
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (error) {
    driverRegionV1_fail_("LOCK_TIMEOUT");
  }

  try {
    const fresh = driverRegionV1_buildFreshActorUnderLock_(ss, token);
    let activityUpdated = false;
    const touchActivity = function () {
      if (activityUpdated) {
        return;
      }
      const sheet = ss.getSheetByName("AuthSessions");
      const column = fresh.session.headerMap.LastActivityAt;
      if (!sheet || typeof column !== "number") {
        driverRegionV1_fail_("SCHEMA_INVALID");
      }
      sheet.getRange(fresh.session.rowNumber, column + 1)
        .setValue(new Date());
      activityUpdated = true;
    };
    return action(ss, fresh.actor, fresh.session, touchActivity);
  } finally {
    lock.releaseLock();
  }
}

function driverAttendanceV1_driverForActor_(ss, actor) {
  authzV1_assertActor_(actor);
  const profiles = driverRegionV1_readProfiles_(ss);
  const matches = profiles.rows.filter(function (row) {
    return driverRegionV1_value_(row, "UserID") === actor.UserID;
  });
  if (matches.length !== 1) {
    driverRegionV1_fail_(
      matches.length ? "DRIVER_LINK_INVALID" : "DRIVER_NOT_FOUND"
    );
  }
  return driverRegionV1_resolveDriver_(
    ss, driverRegionV1_value_(matches[0], "DriverID"), true
  );
}

function driverAttendanceV1_profileForDriver_(ss, driverId) {
  const profiles = driverRegionV1_readProfiles_(ss);
  const matches = profiles.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId;
  });
  if (matches.length !== 1) {
    driverRegionV1_fail_(
      matches.length ? "SCHEMA_INVALID" : "DRIVER_NOT_FOUND"
    );
  }
  return matches[0].values;
}

function driverAttendanceV1_requireActiveMembership_(
  ss, driverId, regionId, now
) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const activeMatches = assignments.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_value_(row, "RegionID") === regionId &&
      driverRegionV1_status_(row.values.Status) === "ACTIVE";
  });
  const currentMatches = [];
  activeMatches.forEach(function (row) {
    const type = driverRegionV1_status_(row.values.AssignmentType);
    if (type !== "PRIMARY" && type !== "AUTHORIZED") {
      driverRegionV1_fail_("ASSIGNMENT_STATE_INVALID");
    }
    driverRegionV1_assertValidRange_(row.values);
    if (driverRegionV1_isCurrent_(row.values, now)) {
      currentMatches.push(row);
    }
  });
  if (currentMatches.length !== 1) {
    driverRegionV1_fail_(
      currentMatches.length ? "ASSIGNMENT_AMBIGUOUS" : "REGION_ACCESS_DENIED"
    );
  }
}

function driverAttendanceV1_selectedVehicle_(ss, driverId) {
  const sessions = driverRegionV1_readTable_(
    ss, "DriverSessions", [
      "SessionID", "DriverID", "VehicleID", "StartedAt", "EndedAt", "Status"
    ]
  );
  const active = sessions.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(row.values.Status) === "ACTIVE";
  });
  if (active.length !== 1) {
    driverRegionV1_fail_(
      active.length ? "VEHICLE_SESSION_AMBIGUOUS" : "VEHICLE_NOT_SELECTED"
    );
  }
  const selected = active[0];
  if (
    !driverRegionV1_value_(selected, "SessionID") ||
    !driverRegionV1_value_(selected, "VehicleID") ||
    driverRegionV1_asSheetDate_(selected.values.StartedAt) === null ||
    selected.values.EndedAt !== "" &&
      selected.values.EndedAt !== null &&
      selected.values.EndedAt !== undefined
  ) {
    driverRegionV1_fail_("VEHICLE_SESSION_INVALID");
  }
  const vehicleId = driverRegionV1_value_(selected, "VehicleID");
  const vehicles = driverRegionV1_readTable_(
    ss, "Vehicles", ["VehicleID", "DriverID", "Status", "IsVerified"]
  );
  const matches = vehicles.rows.filter(function (row) {
    return driverRegionV1_value_(row, "VehicleID") === vehicleId;
  });
  if (matches.length !== 1) {
    driverRegionV1_fail_("VEHICLE_INVALID");
  }
  if (
    driverRegionV1_value_(matches[0], "DriverID") !== driverId ||
    driverRegionV1_status_(matches[0].values.Status) !== "APPROVED" ||
    matches[0].values.IsVerified !== true
  ) {
    driverRegionV1_fail_("VEHICLE_INVALID");
  }
  return vehicleId;
}

function driverAttendanceV1_newWorkSessionId_(workSessions) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = Utilities.getUuid();
    const exists = workSessions.rows.some(function (row) {
      return driverRegionV1_value_(row, "WorkSessionID") === id;
    });
    if (!exists) {
      return id;
    }
  }
  driverRegionV1_fail_("ID_GENERATION_FAILED");
}

function driverAttendanceV1_validateWorkSessionId_(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test(value.trim())
  ) {
    driverRegionV1_fail_("WORK_SESSION_ID_INVALID");
  }
  return value.trim();
}

function driverAttendanceV1_legacyOperationBlocked_() {
  throw new Error(
    "این عملیات بدون نشست معتبر و منطقه فعال در دسترس نیست."
  );
}

function driverAttendanceV1_testExecutionBlocked_() {
  throw new Error(
    "اجرای تابع آزمایشی از رابط عمومی مجاز نیست."
  );
}

function driverAttendanceV1_actorForToken_(token, action) {
  return driverRegionV1_api_(token, function (_actor, suppliedToken) {
    return driverAttendanceV1_withFreshActorUnderLock_(
      suppliedToken,
      function (ss, actor, session, touchActivity) {
        touchActivity();
        return action(ss, actor, session, touchActivity);
      }
    );
  }, "عملیات با موفقیت انجام شد.", true);
}

function driverAttendanceV1_validateExceptionRequest_(request) {
  const allowedTypes = [
    "LEAVE", "MISSION", "SICK_LEAVE", "AUTHORIZED_ABSENCE"
  ];
  if (allowedTypes.indexOf(
    driverRegionV1_status_(request.ExceptionType)
  ) < 0) {
    driverRegionV1_fail_("ATTENDANCE_EXCEPTION_INVALID");
  }
  const reason = driverRegionV1_validateText_(
    request.Reason, "ATTENDANCE_EXCEPTION_INVALID", 1000
  );
  const start = new Date(request.WorkDate);
  const end = new Date(request.EndDate || request.WorkDate);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) ||
    end < start) {
    driverRegionV1_fail_("WORK_DATE_INVALID");
  }
  const startTime = request.StartTime || "";
  const endTime = request.EndTime || "";
  const validTime = function (value) {
    return typeof value === "string" &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  };
  if (
    (startTime && !validTime(startTime)) ||
    (endTime && !validTime(endTime)) ||
    (!!startTime !== !!endTime)
  ) {
    driverRegionV1_fail_("ATTENDANCE_EXCEPTION_INVALID");
  }
  return {
    WorkDate: start,
    EndDate: end,
    ExceptionType: driverRegionV1_status_(request.ExceptionType),
    StartTime: startTime || "",
    EndTime: endTime || "",
    Reason: reason
  };
}

function driverAttendanceV1_validateCorrection_(correction, reason) {
  if (!correction || typeof correction !== "object" ||
    Array.isArray(correction)) {
    driverRegionV1_fail_("ATTENDANCE_CORRECTION_INVALID");
  }
  const allowedFields = [
    "AttendanceStatus", "TotalMinutes", "FirstStart", "LastEnd"
  ];
  if (Object.keys(correction).some(function (key) {
    return allowedFields.indexOf(key) < 0;
  })) {
    driverRegionV1_fail_("ATTENDANCE_CORRECTION_INVALID");
  }
  const allowedStatuses = [
    "PRESENT", "LATE", "ABSENT", "NOT_STARTED", "COMPLETED"
  ];
  if (
    correction.AttendanceStatus !== undefined &&
    allowedStatuses.indexOf(
      driverRegionV1_status_(correction.AttendanceStatus)
    ) < 0
  ) {
    driverRegionV1_fail_("ATTENDANCE_CORRECTION_INVALID");
  }
  if (
    correction.TotalMinutes !== undefined &&
    (!Number.isInteger(Number(correction.TotalMinutes)) ||
      Number(correction.TotalMinutes) < 0 ||
      Number(correction.TotalMinutes) > 24 * 60)
  ) {
    driverRegionV1_fail_("ATTENDANCE_CORRECTION_INVALID");
  }
  const normalized = {};
  if (correction.AttendanceStatus !== undefined) {
    normalized.AttendanceStatus =
      driverRegionV1_status_(correction.AttendanceStatus);
  }
  if (correction.TotalMinutes !== undefined) {
    normalized.TotalMinutes = Number(correction.TotalMinutes);
  }
  ["FirstStart", "LastEnd"].forEach(function (field) {
    if (correction[field] === undefined || correction[field] === "") {
      if (correction[field] === "") {
        normalized[field] = "";
      }
      return;
    }
    const date = correction[field] instanceof Date
      ? correction[field] : new Date(correction[field]);
    if (!Number.isFinite(date.getTime())) {
      driverRegionV1_fail_("ATTENDANCE_CORRECTION_INVALID");
    }
    normalized[field] = date;
  });
  if (
    correction.FirstStart && correction.LastEnd &&
    new Date(correction.LastEnd).getTime() <
      new Date(correction.FirstStart).getTime()
  ) {
    driverRegionV1_fail_("ATTENDANCE_CORRECTION_INVALID");
  }
  return {
    correction: normalized,
    reason: driverRegionV1_validateText_(
      reason, "ATTENDANCE_CORRECTION_INVALID", 1000
    )
  };
}

function driverAttendanceV1_resolveTargetDriver_(
  ss, actor, requestedDriverId, permissionCode, dateStart, dateEnd
) {
  authzV1_assertActor_(actor);
  const driverId = requestedDriverId
    ? driverRegionV1_validateId_(requestedDriverId, "DRIVER_ID_INVALID")
    : driverAttendanceV1_driverForActor_(ss, actor).id;
  const driver = driverRegionV1_resolveDriver_(ss, driverId, true);
  if (driver.UserID === actor.UserID) {
    return driver;
  }
  if (!permissionCode) {
    authzV1_fail_("OWNERSHIP_DENIED");
  }
  authzV1_requirePermission_(actor, permissionCode);
  driverAttendanceV1_requireDriverRegionScope_(
    ss, actor, driver.id, dateStart, dateEnd
  );
  return driver;
}

function driverAttendanceV1_requireDriverRegionScope_(
  ss, actor, driverId, dateStart, dateEnd
) {
  authzV1_assertActor_(actor);
  const sessions = driverRegionV1_readTable_(
    ss, "DriverWorkSessions",
    ["DriverID", "RegionID", "StartedAt", "EndedAt", "Status"]
  );
  const start = dateStart instanceof Date ? dateStart : new Date(dateStart);
  const end = dateEnd instanceof Date ? dateEnd : new Date(dateEnd);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    driverRegionV1_fail_("WORK_DATE_INVALID");
  }
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  if (end <= start) {
    end.setDate(start.getDate() + 1);
  }
  const sessionRegions = Object.create(null);
  sessions.rows.forEach(function (row) {
    if (driverRegionV1_value_(row, "DriverID") !== driverId) {
      return;
    }
    const regionId = driverRegionV1_value_(row, "RegionID");
    const started = driverRegionV1_asSheetDate_(row.values.StartedAt);
    const ended = driverRegionV1_asSheetDate_(row.values.EndedAt);
    const sessionEnd = ended || new Date(8640000000000000);
    if (started && started < end && sessionEnd > start) {
      if (!regionId) {
        driverRegionV1_fail_("REGION_SCOPE_INVALID");
      }
      sessionRegions[regionId] = true;
    }
  });
  const regionIds = Object.keys(sessionRegions);
  if (!regionIds.length) {
    driverRegionV1_fail_("REGION_SCOPE_UNAVAILABLE");
  }
  regionIds.forEach(function (regionId) {
    driverRegionV1_requireRegionAccess_(actor, regionId);
  });
}

function driverAttendanceV1_requireAssignmentRegionScope_(
  ss, actor, driverId, dateStart, dateEnd
) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const start = dateStart instanceof Date ? dateStart : new Date(dateStart);
  const end = dateEnd instanceof Date ? dateEnd : new Date(dateEnd);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    driverRegionV1_fail_("WORK_DATE_INVALID");
  }
  const regionIds = Object.create(null);
  assignments.rows.forEach(function (row) {
    if (
      driverRegionV1_value_(row, "DriverID") !== driverId ||
      ["PRIMARY", "AUTHORIZED"].indexOf(
        driverRegionV1_status_(row.values.AssignmentType)
      ) < 0 ||
      ["ACTIVE", "ENDED"].indexOf(
        driverRegionV1_status_(row.values.Status)
      ) < 0
    ) {
      return;
    }
    const range = driverRegionV1_assertValidRange_(row.values);
    if (range.from <= end && (!range.to || range.to >= start)) {
      const regionId = driverRegionV1_value_(row, "RegionID");
      if (!regionId) {
        driverRegionV1_fail_("REGION_SCOPE_INVALID");
      }
      regionIds[regionId] = true;
    }
  });
  const ids = Object.keys(regionIds);
  if (!ids.length) {
    driverRegionV1_fail_("REGION_SCOPE_UNAVAILABLE");
  }
  ids.forEach(function (regionId) {
    driverRegionV1_requireRegionAccess_(actor, regionId);
  });
}

function driverAttendanceV1_requireMembershipOnDate_(
  ss, driverId, regionId, date
) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const matching = assignments.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_value_(row, "RegionID") === regionId &&
      ["PRIMARY", "AUTHORIZED"].indexOf(
        driverRegionV1_status_(row.values.AssignmentType)
      ) >= 0 &&
      driverRegionV1_status_(row.values.Status) === "ACTIVE";
  });
  const valid = matching.filter(function (row) {
    const range = driverRegionV1_assertValidRange_(row.values);
    return range.from.getTime() <= date.getTime() &&
      (!range.to || date.getTime() < range.to.getTime());
  });
  if (valid.length !== 1) {
    driverRegionV1_fail_(
      valid.length ? "ASSIGNMENT_AMBIGUOUS" : "REGION_ACCESS_DENIED"
    );
  }
}

function driverAttendanceApiV1_calculateDailyAttendance(
  token, driverId, workDate
) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor) {
      const date = new Date(workDate);
      if (!Number.isFinite(date.getTime())) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      const driver = driverAttendanceV1_resolveTargetDriver_(
        ss, actor, driverId, "reports.view", date, date
      );
      return calculateDriverDailyAttendance_(driver.id, date);
    }
  );
}

function driverAttendanceApiV1_getMonthlyAttendance(
  token, driverId, year, month
) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      if (
        !Number.isInteger(year) || year < 1 ||
        !Number.isInteger(month) || month < 1 || month > 12
      ) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      const from = new Date(year, month - 1, 1);
      const to = new Date(year, month, 1);
      const driver = driverAttendanceV1_resolveTargetDriver_(
        ss, actor, driverId, "reports.view", from, to
      );
      if (driver.UserID !== actor.UserID) {
        const attendance = driverRegionV1_readTable_(
          ss, "DriverAttendance",
          ["DriverID", "WorkDate", "AttendanceStatus", "TotalHours"]
        );
        attendance.rows.forEach(function (row) {
          const savedDate = driverRegionV1_asSheetDate_(row.values.WorkDate);
          if (
            driverRegionV1_value_(row, "DriverID") === driver.id &&
            savedDate &&
            savedDate >= from && savedDate < to
          ) {
            const dayStart = new Date(savedDate.getTime());
            dayStart.setHours(0, 0, 0, 0);
            const nextDate = new Date(dayStart.getTime());
            nextDate.setDate(nextDate.getDate() + 1);
            driverAttendanceV1_requireDriverRegionScope_(
              ss, actor, driver.id, dayStart, nextDate
            );
          }
        });
      }
      return getDriverMonthlyAttendance_(driver.id, year, month);
    }
  );
}

function driverAttendanceApiV1_evaluateShiftAttendance(
  token, driverId, workDate
) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      const date = new Date(workDate);
      if (!Number.isFinite(date.getTime())) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      const driver = driverAttendanceV1_resolveTargetDriver_(
        ss, actor, driverId, "reports.view", date, date
      );
      return evaluateDriverShiftAttendance_(driver.id, date);
    }
  );
}

function driverAttendanceApiV1_getApprovedAttendanceException(
  token, driverId, workDate
) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      const date = new Date(workDate);
      if (!Number.isFinite(date.getTime())) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      const driver = driverAttendanceV1_resolveTargetDriver_(
        ss, actor, driverId, "reports.view", date, date
      );
      return getApprovedAttendanceException_(driver.id, date);
    }
  );
}

function driverAttendanceApiV1_createAttendanceException(
  token, driverId, request
) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      if (!request || typeof request !== "object" || Array.isArray(request)) {
        driverRegionV1_fail_("ATTENDANCE_EXCEPTION_INVALID");
      }
      const start = new Date(request.WorkDate);
      const end = new Date(request.EndDate || request.WorkDate);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) ||
        end < start) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      const owned = driverAttendanceV1_driverForActor_(ss, actor);
      const targetId = driverId
        ? driverRegionV1_validateId_(driverId, "DRIVER_ID_INVALID")
        : owned.id;
      const driver = driverRegionV1_resolveDriver_(ss, targetId, true);
      if (driver.UserID !== actor.UserID) {
        authzV1_requirePermission_(actor, "drivers.update");
        driverAttendanceV1_requireAssignmentRegionScope_(
          ss, actor, driver.id, start, end
        );
      }
      const safeRequest =
        driverAttendanceV1_validateExceptionRequest_(request);
      return createAttendanceException_(
        driver.id, safeRequest, actor.UserID, true
      );
    }
  );
}

function driverAttendanceApiV1_reviewAttendanceException(
  token, exceptionId, decision, note
) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      authzV1_requirePermission_(actor, "drivers.approve");
      const record = driverAttendanceV1_findException_(
        ss, exceptionId
      );
      const driverId = driverRegionV1_value_(record, "DriverID");
      const start = new Date(record.values.WorkDate);
      const endValue = record.values.EndDate || record.values.WorkDate;
      const end = new Date(endValue);
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      driverAttendanceV1_requireAssignmentRegionScope_(
        ss, actor, driverId, start, end
      );
      const normalizedDecision = driverRegionV1_status_(decision);
      if (note) {
        note = driverRegionV1_validateText_(
          note, "ATTENDANCE_EXCEPTION_INVALID", 500
        );
      }
      return reviewAttendanceException_(
        exceptionId, normalizedDecision, actor.UserID, note, true
      );
    }
  );
}

function driverAttendanceApiV1_correctDriverAttendance(
  token, driverId, workDate, correction, reason
) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      const date = new Date(workDate);
      if (!Number.isFinite(date.getTime())) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      const driver = driverAttendanceV1_resolveTargetDriver_(
        ss, actor, driverId, "drivers.update", date, date
      );
      if (driver.UserID === actor.UserID) {
        authzV1_fail_("PERMISSION_DENIED");
      }
      authzV1_requirePermission_(actor, "drivers.update");
      driverAttendanceV1_requireDriverRegionScope_(
        ss, actor, driver.id, date, date
      );
      const normalized = driverAttendanceV1_validateCorrection_(
        correction, reason
      );
      return correctDriverAttendance_(
        driver.id, date, normalized.correction,
        actor.UserID, normalized.reason, true
      );
    }
  );
}

function driverAttendanceV1_findException_(ss, exceptionId) {
  const id = driverAttendanceV1_validateWorkSessionId_(exceptionId);
  const table = driverRegionV1_readTable_(
    ss, "DriverAttendanceExceptions", [
      "ExceptionID", "DriverID", "WorkDate", "EndDate",
      "ApprovalStatus", "ExceptionType"
    ]
  );
  return driverRegionV1_findUnique_(
    table, "ExceptionID", id, "ATTENDANCE_EXCEPTION_NOT_FOUND"
  );
}

function createDriverShift(token, shift) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      authzV1_requirePermission_(actor, "drivers.update");
      if (!shift || typeof shift !== "object" || Array.isArray(shift)) {
        driverRegionV1_fail_("SHIFT_INVALID");
      }
      const regionId = driverRegionV1_validateId_(
        shift.RegionID, "REGION_ID_INVALID"
      );
      driverRegionV1_requireActiveRegion_(ss, regionId);
      driverRegionV1_requireRegionAccess_(actor, regionId);
      return createDriverShift_(shift, true);
    }
  );
}

function assignDriverShift(token, driverId, shiftId, workDate) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      authzV1_requirePermission_(actor, "drivers.update");
      const id = driverRegionV1_validateId_(driverId, "DRIVER_ID_INVALID");
      const driver = driverRegionV1_resolveDriver_(ss, id, true);
      const date = new Date(workDate);
      if (!Number.isFinite(date.getTime())) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      const shifts = driverRegionV1_readTable_(
        ss, "DriverShifts",
        ["ShiftID", "RegionID", "Status", "StartTime", "EndTime"]
      );
      const shift = driverRegionV1_findUnique_(
        shifts, "ShiftID",
        driverRegionV1_validateId_(shiftId, "SHIFT_ID_INVALID"),
        "SHIFT_NOT_FOUND"
      );
      if (driverRegionV1_status_(shift.values.Status) !== "ACTIVE") {
        driverRegionV1_fail_("SHIFT_NOT_ACTIVE");
      }
      const regionId = driverRegionV1_validateId_(
        driverRegionV1_value_(shift, "RegionID"), "REGION_ID_INVALID"
      );
      driverRegionV1_requireActiveRegion_(ss, regionId);
      driverRegionV1_requireRegionAccess_(actor, regionId);
      driverAttendanceV1_requireMembershipOnDate_(
        ss, driver.id, regionId, date
      );
      return assignDriverShift_(driver.id, shiftId, date, true);
    }
  );
}

function createShiftTemplate(token, template) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      authzV1_requirePermission_(actor, "drivers.update");
      if (!template || typeof template !== "object" ||
        Array.isArray(template)) {
        driverRegionV1_fail_("SHIFT_TEMPLATE_INVALID");
      }
      const regionId = driverRegionV1_validateId_(
        template.RegionID, "REGION_ID_INVALID"
      );
      driverRegionV1_requireActiveRegion_(ss, regionId);
      driverRegionV1_requireRegionAccess_(actor, regionId);
      return createShiftTemplate_(template, true);
    }
  );
}

function assignShiftTemplateToDriver(
  token, driverId, templateId, workDate
) {
  return driverAttendanceV1_actorForToken_(
    token, function (ss, actor, session, touchActivity) {
      authzV1_requirePermission_(actor, "drivers.update");
      const driver = driverRegionV1_resolveDriver_(
        ss,
        driverRegionV1_validateId_(driverId, "DRIVER_ID_INVALID"),
        true
      );
      const date = new Date(workDate);
      if (!Number.isFinite(date.getTime())) {
        driverRegionV1_fail_("WORK_DATE_INVALID");
      }
      const templates = driverRegionV1_readTable_(
        ss, "DriverShiftTemplates",
        ["TemplateID", "RegionID", "Status"]
      );
      const template = driverRegionV1_findUnique_(
        templates, "TemplateID",
        driverRegionV1_validateId_(templateId, "SHIFT_TEMPLATE_ID_INVALID"),
        "SHIFT_TEMPLATE_NOT_FOUND"
      );
      if (driverRegionV1_status_(template.values.Status) !== "ACTIVE") {
        driverRegionV1_fail_("SHIFT_TEMPLATE_NOT_ACTIVE");
      }
      const regionId = driverRegionV1_validateId_(
        driverRegionV1_value_(template, "RegionID"), "REGION_ID_INVALID"
      );
      driverRegionV1_requireActiveRegion_(ss, regionId);
      driverRegionV1_requireRegionAccess_(actor, regionId);
      driverAttendanceV1_requireMembershipOnDate_(
        ss, driver.id, regionId, date
      );
      return assignShiftTemplateToDriver_(
        driver.id, templateId, date, true
      );
    }
  );
}


function driverAttendanceApiV1_startWork(token, requestedRegionId) {
  return driverRegionV1_api_(token, function (_actor, suppliedToken) {
    return driverAttendanceV1_withFreshActorUnderLock_(
      suppliedToken,
      function (ss, freshActor, _session, touchActivity) {
        const regionId = driverRegionV1_validateId_(
          requestedRegionId, "REGION_ID_INVALID"
        );
        driverRegionV1_requireActiveRegion_(ss, regionId);
        const driver = driverAttendanceV1_driverForActor_(
          ss, freshActor
        );

        const vehicleId = driverAttendanceV1_selectedVehicle_(
          ss, driver.id
        );
        const workSessions = driverRegionV1_readTable_(
          ss, "DriverWorkSessions", [
            "WorkSessionID", "DriverID", "VehicleID", "RegionID",
            "StartedAt", "EndedAt", "Status", "CreatedAt"
          ]
        );
        const existingOnline = workSessions.rows.filter(function (row) {
          return driverRegionV1_value_(row, "DriverID") === driver.id &&
            driverRegionV1_status_(row.values.Status) === "ONLINE";
        });
        if (existingOnline.length) {
          driverRegionV1_fail_("DRIVER_ONLINE");
        }
        driverRegionV1_assertNoActiveTrips_(ss, driver.id);

        const now = new Date();
        driverAttendanceV1_requireActiveMembership_(
          ss, driver.id, regionId, now
        );
        const workSessionId = driverAttendanceV1_newWorkSessionId_(
          workSessions
        );
        const values = {
          WorkSessionID: workSessionId,
          DriverID: driver.id,
          VehicleID: vehicleId,
          RegionID: regionId,
          StartedAt: now,
          EndedAt: "",
          Status: "ONLINE",
          CreatedAt: now
        };
        const rowValues = workSessions.headers.map(function (header) {
          return Object.prototype.hasOwnProperty.call(values, header)
            ? values[header] : "";
        });

        touchActivity();
        try {
          workSessions.sheet.appendRow(rowValues);
        } catch (error) {
          driverRegionV1_fail_(
            "OPERATION_PARTIAL", workSessionId, {
              issue: "WORK_SESSION_START_WRITE_FAILED"
            }
          );
        }
        return {
          workSessionId: workSessionId,
          driverId: driver.id,
          vehicleId: vehicleId,
          regionId: regionId,
          status: "ONLINE"
        };
      }
    );
  }, "حضور کاری آغاز شد.", true);
}

function driverAttendanceApiV1_stopWork(token, workSessionId) {
  return driverRegionV1_api_(token, function (_actor, suppliedToken) {
    return driverAttendanceV1_withFreshActorUnderLock_(
      suppliedToken,
      function (ss, freshActor, _session, touchActivity) {
        authzV1_assertActor_(freshActor);
        const id = driverAttendanceV1_validateWorkSessionId_(workSessionId);
        const workSessions = driverRegionV1_readTable_(
          ss, "DriverWorkSessions", [
            "WorkSessionID", "DriverID", "VehicleID", "RegionID",
            "StartedAt", "EndedAt", "Status", "CreatedAt"
          ]
        );
        const workSession = driverRegionV1_findUnique_(
          workSessions, "WorkSessionID", id, "WORK_SESSION_NOT_FOUND"
        );
        const driverId = driverRegionV1_value_(workSession, "DriverID");
        const profile = driverAttendanceV1_profileForDriver_(
          ss, driverId
        );
        const isOwner = String(profile.UserID || "").trim() ===
          freshActor.UserID;
        if (!isOwner) {
          if (freshActor.PermissionCodes.indexOf("drivers.update") < 0) {
            authzV1_fail_("PERMISSION_DENIED");
          }
          driverRegionV1_requireRegionAccess_(
            freshActor,
            driverRegionV1_value_(workSession, "RegionID")
          );
        }
        if (
          driverRegionV1_status_(workSession.values.Status) !== "ONLINE" ||
          workSession.values.EndedAt !== "" &&
            workSession.values.EndedAt !== null &&
            workSession.values.EndedAt !== undefined
        ) {
          driverRegionV1_fail_("WORK_SESSION_NOT_ONLINE");
        }
        const startedAt = driverRegionV1_asSheetDate_(
          workSession.values.StartedAt
        );
        if (!startedAt) {
          driverRegionV1_fail_("WORK_SESSION_STATE_INVALID");
        }
        const onlineSessions = workSessions.rows.filter(function (row) {
          return driverRegionV1_value_(row, "DriverID") === driverId &&
            driverRegionV1_status_(row.values.Status) === "ONLINE";
        });
        if (onlineSessions.length !== 1 ||
          driverRegionV1_value_(onlineSessions[0], "WorkSessionID") !== id) {
          driverRegionV1_fail_("WORK_SESSION_AMBIGUOUS");
        }
        driverRegionV1_assertNoActiveTrips_(ss, driverId);

        const now = new Date();
        const endColumn = workSessions.headerMap.EndedAt;
        const statusColumn = workSessions.headerMap.Status;
        if (Math.abs(endColumn - statusColumn) !== 1) {
          driverRegionV1_fail_("SCHEMA_INVALID");
        }
        const firstColumn = Math.min(endColumn, statusColumn);
        const columnCount = Math.abs(endColumn - statusColumn) + 1;
        const targetRange = workSessions.sheet.getRange(
          workSession.rowNumber, firstColumn + 1, 1, columnCount
        );
        const currentValues = targetRange.getValues()[0];
        currentValues[endColumn - firstColumn] = now;
        currentValues[statusColumn - firstColumn] = "OFFLINE";

        touchActivity();
        try {
          targetRange.setValues([currentValues]);
        } catch (error) {
          driverRegionV1_fail_(
            "OPERATION_PARTIAL", id, {
              issue: "WORK_SESSION_STOP_WRITE_FAILED"
            }
          );
        }
        return {
          workSessionId: id,
          driverId: driverId,
          status: "OFFLINE"
        };
      }
    );
  }, "حضور کاری پایان یافت.", true);
}

function startDriverWork() {
  return driverAttendanceV1_legacyOperationBlocked_();
}

function stopDriverWork() {
  return driverAttendanceV1_legacyOperationBlocked_();
}


function testDriverWorkLifecycle_() {
  return driverAttendanceV1_testExecutionBlocked_();
}


function initializeDriverAttendanceDatabase_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sheetName = "DriverAttendance";
  let sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  const headers = [
    "AttendanceID",
    "DriverID",
    "WorkDate",
    "FirstStart",
    "LastEnd",
    "TotalMinutes",
    "TotalHours",
    "AttendanceStatus",
    "CreatedAt",
    "UpdatedAt"
  ];

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length)
      .setValues([headers]);
  } else {
    const existing = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    headers.forEach(h => {
      if (!existing.includes(h)) {
        throw new Error("Missing column: " + h);
      }
    });
  }

  Logger.log("DriverAttendance initialized.");
}


function calculateDriverDailyAttendance_(driverId, workDate) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sessions = ss.getSheetByName("DriverWorkSessions");
  const attendance = ss.getSheetByName("DriverAttendance");

  if (!sessions || !attendance) {
    throw new Error("Attendance database not initialized.");
  }

  const targetDate = new Date(workDate);

  if (isNaN(targetDate.getTime())) {
    throw new Error("Invalid work date.");
  }

  const timeZone = ss.getSpreadsheetTimeZone();

  const dateKey = Utilities.formatDate(
    targetDate,
    timeZone,
    "yyyy-MM-dd"
  );

  const sessionData = sessions.getDataRange().getValues();
  const sessionHeaders = sessionData[0].map(String);

  const driverCol = sessionHeaders.indexOf("DriverID");
  const startCol = sessionHeaders.indexOf("StartedAt");
  const endCol = sessionHeaders.indexOf("EndedAt");
  const statusCol = sessionHeaders.indexOf("Status");

  const selectedSessions = sessionData.slice(1).filter(row => {
    if (String(row[driverCol]) !== String(driverId)) {
      return false;
    }

    const start = row[startCol];

    if (!(start instanceof Date) || isNaN(start.getTime())) {
      return false;
    }

    return Utilities.formatDate(
      start,
      timeZone,
      "yyyy-MM-dd"
    ) === dateKey;
  });

  if (selectedSessions.length === 0) {
    throw new Error("No work sessions found for this date.");
  }

  let totalMinutes = 0;
  let firstStart = null;
  let lastEnd = null;
  let hasOpenSession = false;

  selectedSessions.forEach(row => {
    const start = row[startCol];
    const end = row[endCol];

    if (!firstStart || start < firstStart) {
      firstStart = start;
    }

    if (end instanceof Date && !isNaN(end.getTime())) {
      if (!lastEnd || end > lastEnd) {
        lastEnd = end;
      }

      totalMinutes += Math.max(
        0,
        Math.floor((end.getTime() - start.getTime()) / 60000)
      );
    } else if (String(row[statusCol]) === "ONLINE") {
      hasOpenSession = true;
    }
  });

  const totalHours = Math.round(
    (totalMinutes / 60) * 100
  ) / 100;

  const attendanceStatus = hasOpenSession
    ? "IN_PROGRESS"
    : "COMPLETED";

  const attendanceData = attendance.getDataRange().getValues();
  const attendanceHeaders = attendanceData[0].map(String);

  const aDriver = attendanceHeaders.indexOf("DriverID");
  const aDate = attendanceHeaders.indexOf("WorkDate");

  const existingIndex = attendanceData.findIndex((row, index) => {
    if (index === 0) return false;

    const savedDate = row[aDate];

    if (!(savedDate instanceof Date)) return false;

    return String(row[aDriver]) === String(driverId) &&
      Utilities.formatDate(savedDate, timeZone, "yyyy-MM-dd") === dateKey;
  });

  const now = new Date();

  const values = {
    AttendanceID: Utilities.getUuid(),
    DriverID: driverId,
    WorkDate: targetDate,
    FirstStart: firstStart,
    LastEnd: lastEnd || "",
    TotalMinutes: totalMinutes,
    TotalHours: totalHours,
    AttendanceStatus: attendanceStatus,
    CreatedAt: now,
    UpdatedAt: now
  };

  const rowValues = attendanceHeaders.map(h => values[h] ?? "");

  if (existingIndex > 0) {
    const rowNumber = existingIndex + 1;
    const oldValues = attendanceData[existingIndex];

    const createdCol = attendanceHeaders.indexOf("CreatedAt");

    if (createdCol !== -1) {
      rowValues[createdCol] = oldValues[createdCol];
    }

    attendance.getRange(
      rowNumber, 1, 1, rowValues.length
    ).setValues([rowValues]);
  } else {
    attendance.appendRow(rowValues);
  }

  return {
    success: true,
    driverId: driverId,
    workDate: dateKey,
    totalMinutes: totalMinutes,
    totalHours: totalHours,
    attendanceStatus: attendanceStatus
  };
}



function getDriverMonthlyAttendance_(driverId, year, month) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverAttendance");

  if (!sheet) {
    throw new Error("DriverAttendance not found.");
  }

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new Error("Invalid year or month.");
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);

  const driverCol = headers.indexOf("DriverID");
  const dateCol = headers.indexOf("WorkDate");
  const hoursCol = headers.indexOf("TotalHours");
  const statusCol = headers.indexOf("AttendanceStatus");

  const timeZone = ss.getSpreadsheetTimeZone();

  const records = data.slice(1).filter(row => {
    const date = row[dateCol];

    if (!(date instanceof Date)) return false;

    return String(row[driverCol]) === String(driverId) &&
      Number(Utilities.formatDate(date, timeZone, "yyyy")) === year &&
      Number(Utilities.formatDate(date, timeZone, "M")) === month;
  });

  const totalHours = records.reduce(
    (sum, row) => sum + Number(row[hoursCol] || 0),
    0
  );

  const completedDays = records.filter(
    row => String(row[statusCol]) === "COMPLETED"
  ).length;

  return {
    driverId: driverId,
    year: year,
    month: month,
    attendanceDays: records.length,
    completedDays: completedDays,
    totalHours: Math.round(totalHours * 100) / 100
  };
}


function testDriverAttendanceCalculation_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const drivers = ss.getSheetByName("DriverProfiles");
  const data = drivers.getDataRange().getValues();
  const headers = data[0].map(String);

  const userCol = headers.indexOf("UserID");
  const idCol = headers.indexOf("DriverID");

  const driver = data.slice(1).find(row =>
    String(row[userCol]) === "TEST_DRIVER_USER_001"
  );

  if (!driver) {
    throw new Error("Test driver not found.");
  }

  const driverId = driver[idCol];

  const workSessions = ss.getSheetByName("DriverWorkSessions");
  const sessionData = workSessions.getDataRange().getValues();
  const sessionHeaders = sessionData[0].map(String);

  const driverCol = sessionHeaders.indexOf("DriverID");
  const statusCol = sessionHeaders.indexOf("Status");
  const startCol = sessionHeaders.indexOf("StartedAt");
  const endCol = sessionHeaders.indexOf("EndedAt");

  const sessionIndex = sessionData.findIndex((row, index) =>
    index > 0 &&
    String(row[driverCol]) === String(driverId) &&
    String(row[statusCol]) === "OFFLINE"
  );

  if (sessionIndex === -1) {
    throw new Error("Completed test work session not found.");
  }

  const session = sessionData[sessionIndex];

  const start = session[startCol];
  const end = session[endCol];

  if (!(start instanceof Date) || !(end instanceof Date)) {
    throw new Error("Invalid test session dates.");
  }

  const result = calculateDriverDailyAttendance_(
    driverId,
    start
  );

  Logger.log(JSON.stringify(result));

  const monthly = getDriverMonthlyAttendance_(
    driverId,
    start.getFullYear(),
    start.getMonth() + 1
  );

  Logger.log("MONTHLY REPORT: " + JSON.stringify(monthly));
  Logger.log("DRIVER ATTENDANCE TEST PASSED");
}


function testAttendanceWithTwoHours_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const drivers = ss.getSheetByName("DriverProfiles");
  const workSessions = ss.getSheetByName("DriverWorkSessions");

  const driverData = drivers.getDataRange().getValues();
  const headers = driverData[0].map(String);

  const userCol = headers.indexOf("UserID");
  const idCol = headers.indexOf("DriverID");

  const driver = driverData.slice(1).find(row =>
    String(row[userCol]) === "TEST_DRIVER_USER_001"
  );

  if (!driver) {
    throw new Error("Test driver not found.");
  }

  const driverId = driver[idCol];

  const end = new Date();
  const start = new Date(end.getTime() - 2 * 60 * 60 * 1000);

  const sessionHeaders = workSessions.getRange(
    1, 1, 1, workSessions.getLastColumn()
  ).getValues()[0].map(String);

  const values = {
    WorkSessionID: Utilities.getUuid(),
    DriverID: driverId,
    VehicleID: "",
    RegionID: "",
    StartedAt: start,
    EndedAt: end,
    Status: "OFFLINE",
    CreatedAt: end
  };

  workSessions.appendRow(
    sessionHeaders.map(h => values[h] ?? "")
  );

  const result = calculateDriverDailyAttendance_(
    driverId,
    start
  );

  Logger.log("TWO HOUR TEST: " + JSON.stringify(result));

  if (result.totalMinutes !== 120) {
    throw new Error("Expected 120 minutes.");
  }

  Logger.log("TWO HOUR ATTENDANCE TEST PASSED");
}



function initializeDriverShiftDatabase_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const definitions = {
    DriverShifts: [
      "ShiftID", "ShiftName", "RegionID",
      "StartTime", "EndTime", "GraceMinutes",
      "Status", "CreatedAt"
    ],
    DriverShiftAssignments: [
      "AssignmentID", "DriverID", "ShiftID",
      "WorkDate", "AssignmentStatus", "CreatedAt"
    ]
  };

  Object.entries(definitions).forEach(([name, headers]) => {
    let sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
    }

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers]);
    } else {
      const existing = sheet.getRange(
        1, 1, 1, sheet.getLastColumn()
      ).getValues()[0].map(String);

      headers.forEach(header => {
        if (!existing.includes(header)) {
          throw new Error(
            name + " is missing column: " + header
          );
        }
      });
    }
  });

  Logger.log("DRIVER SHIFT DATABASE INITIALIZED");
}


function createDriverShift_(shift, lockAlreadyHeld) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverShifts");

  if (!sheet) {
    throw new Error("Run initializeDriverShiftDatabase first.");
  }

  const validTime = value =>
    typeof value === "string" &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

  if (!shift || !shift.ShiftName) {
    throw new Error("ShiftName is required.");
  }

  if (!validTime(shift.StartTime) ||
      !validTime(shift.EndTime)) {
    throw new Error("Time must use HH:mm format.");
  }

  if (shift.StartTime === shift.EndTime) {
    throw new Error("Shift duration cannot be zero.");
  }

  const grace = Number(shift.GraceMinutes ?? 15);

  if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
    throw new Error("Invalid GraceMinutes.");
  }

  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0].map(String);

  const values = {
    ShiftID: Utilities.getUuid(),
    ShiftName: shift.ShiftName,
    RegionID: shift.RegionID || "",
    StartTime: shift.StartTime,
    EndTime: shift.EndTime,
    GraceMinutes: grace,
    Status: "ACTIVE",
    CreatedAt: new Date()
  };

  sheet.appendRow(
    headers.map(h => values[h] ?? "")
  );

  return {
    success: true,
    shiftId: values.ShiftID,
    shiftName: values.ShiftName
  };
}



function assignDriverShift_(driverId, shiftId, workDate, lockAlreadyHeld) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const drivers = ss.getSheetByName("DriverProfiles");
  const shifts = ss.getSheetByName("DriverShifts");
  const assignments = ss.getSheetByName("DriverShiftAssignments");

  const lock = lockAlreadyHeld ? null : LockService.getScriptLock();
  if (lock) lock.waitLock(10000);

  try {
    const date = new Date(workDate);

    if (isNaN(date.getTime())) {
      throw new Error("Invalid work date.");
    }

    const driverData = drivers.getDataRange().getValues();
    const dh = driverData[0].map(String);

    const driverIdCol = dh.indexOf("DriverID");
    const driverStatusCol = dh.indexOf("ProfileStatus");

    const driver = driverData.slice(1).find(r =>
      String(r[driverIdCol]) === String(driverId)
    );

    if (!driver || String(driver[driverStatusCol]) !== "ACTIVE") {
      throw new Error("Driver is not active.");
    }

    const shiftData = shifts.getDataRange().getValues();
    const sh = shiftData[0].map(String);

    const shiftIdCol = sh.indexOf("ShiftID");
    const shiftStatusCol = sh.indexOf("Status");

    const shift = shiftData.slice(1).find(r =>
      String(r[shiftIdCol]) === String(shiftId) &&
      String(r[shiftStatusCol]) === "ACTIVE"
    );

    if (!shift) {
      throw new Error("Active shift not found.");
    }

    const ah = assignments.getRange(
      1, 1, 1, assignments.getLastColumn()
    ).getValues()[0].map(String);

    const ad = assignments.getDataRange().getValues();

    const aDriver = ah.indexOf("DriverID");
    const aDate = ah.indexOf("WorkDate");
    const aStatus = ah.indexOf("AssignmentStatus");

    const tz = ss.getSpreadsheetTimeZone();

    const dateKey = Utilities.formatDate(
      date, tz, "yyyy-MM-dd"
    );

    const duplicate = ad.slice(1).some(r =>
      String(r[aDriver]) === String(driverId) &&
      r[aDate] instanceof Date &&
      Utilities.formatDate(r[aDate], tz, "yyyy-MM-dd") === dateKey &&
      String(r[aStatus]) === "ASSIGNED"
    );

    if (duplicate) {
      throw new Error("Driver already has an assigned shift on this date.");
    }

    const values = {
      AssignmentID: Utilities.getUuid(),
      DriverID: driverId,
      ShiftID: shiftId,
      WorkDate: date,
      AssignmentStatus: "ASSIGNED",
      CreatedAt: new Date()
    };

    assignments.appendRow(
      ah.map(h => values[h] ?? "")
    );

    return {
      success: true,
      driverId: driverId,
      shiftId: shiftId,
      workDate: dateKey
    };

  } finally {
    if (lock) lock.releaseLock();
  }
}





function evaluateDriverShiftAttendance_(driverId, workDate) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();

  const shifts = ss.getSheetByName("DriverShifts");
  const assignments = ss.getSheetByName("DriverShiftAssignments");
  const sessions = ss.getSheetByName("DriverWorkSessions");
  const attendance = ss.getSheetByName("DriverAttendance");

  const date = new Date(workDate);

  if (isNaN(date.getTime())) {
    throw new Error("Invalid work date.");
  }

  const dateKey = Utilities.formatDate(date, tz, "yyyy-MM-dd");

  // بررسی درخواست مرخصی، مأموریت یا غیبت موجه
  const approvedException = getApprovedAttendanceException_(
    driverId,
    dateKey
  );

  function parseTime(value) {
    if (value instanceof Date) {
      return {
        hour: Number(Utilities.formatDate(value, tz, "HH")),
        minute: Number(Utilities.formatDate(value, tz, "mm"))
      };
    }

    const match = String(value).match(/^([01]?\d|2[0-3]):([0-5]\d)$/);

    if (!match) {
      throw new Error("Invalid shift time: " + value);
    }

    return {
      hour: Number(match[1]),
      minute: Number(match[2])
    };
  }

  function makeDateTime(dayKey, time) {
    const p = dayKey.split("-").map(Number);

    return new Date(
      Number(p[0]),
      Number(p[1]) - 1,
      Number(p[2]),
      time.hour,
      time.minute,
      0,
      0
    );
  }

  // اطلاعات شیفت راننده
  const assignmentData = assignments.getDataRange().getValues();
  const ah = assignmentData[0].map(String);

  const assignment = assignmentData.slice(1).find(r =>
    String(r[ah.indexOf("DriverID")]) === String(driverId) &&
    r[ah.indexOf("WorkDate")] instanceof Date &&
    Utilities.formatDate(
      r[ah.indexOf("WorkDate")], tz, "yyyy-MM-dd"
    ) === dateKey &&
    String(r[ah.indexOf("AssignmentStatus")]) === "ASSIGNED"
  );

  let start = null;
  let end = null;
  let grace = 0;

  if (assignment) {
    const shiftData = shifts.getDataRange().getValues();
    const sh = shiftData[0].map(String);

    const shift = shiftData.slice(1).find(r =>
      String(r[sh.indexOf("ShiftID")]) ===
      String(assignment[ah.indexOf("ShiftID")])
    );

    if (!shift) {
      throw new Error("Shift not found.");
    }

    const startTime = parseTime(shift[sh.indexOf("StartTime")]);
    const endTime = parseTime(shift[sh.indexOf("EndTime")]);

    start = makeDateTime(dateKey, startTime);
    end = makeDateTime(dateKey, endTime);

    if (end <= start) {
      end.setDate(end.getDate() + 1);
    }

    grace = Number(shift[sh.indexOf("GraceMinutes")]) || 0;

  } else if (!approvedException) {
    throw new Error("No assigned shift or approved attendance exception found.");
  }

  // محاسبه کارکرد واقعی در محدوده شیفت
  const sessionData = sessions.getDataRange().getValues();
  const wh = sessionData[0].map(String);

  const wDriver = wh.indexOf("DriverID");
  const wStart = wh.indexOf("StartedAt");
  const wEnd = wh.indexOf("EndedAt");

  let workedMinutes = 0;
  let firstStart = null;
  let lastEnd = null;

  if (start && end) {
    sessionData.slice(1).forEach(r => {
      if (String(r[wDriver]) !== String(driverId)) return;

      const actualStart = r[wStart];
      const actualEnd = r[wEnd];

      if (
        !(actualStart instanceof Date) ||
        !(actualEnd instanceof Date) ||
        isNaN(actualStart.getTime()) ||
        isNaN(actualEnd.getTime())
      ) return;

      const overlapStart = Math.max(
        actualStart.getTime(),
        start.getTime()
      );

      const overlapEnd = Math.min(
        actualEnd.getTime(),
        end.getTime()
      );

      if (overlapEnd > overlapStart) {
        workedMinutes += Math.floor(
          (overlapEnd - overlapStart) / 60000
        );
      }

      if (actualEnd > start && actualStart < end) {
        if (!firstStart || actualStart < firstStart) {
          firstStart = actualStart;
        }

        if (!lastEnd || actualEnd > lastEnd) {
          lastEnd = actualEnd;
        }
      }
    });
  }

  const now = new Date();

  let status;

  if (!firstStart) {
    status = end && now < end ? "NOT_STARTED" : "ABSENT";
  } else if (
    firstStart.getTime() > start.getTime() + grace * 60000
  ) {
    status = "LATE";
  } else {
    status = "PRESENT";
  }

  // اعمال استثنای تأییدشده فقط در صورت نداشتن کارکرد
  status = applyApprovedAttendanceException_(
    driverId,
    dateKey,
    workedMinutes,
    status
  );

  // ذخیره نتیجه در جدول حضور و غیاب
  const attendanceHeaders = attendance.getRange(
    1, 1, 1, attendance.getLastColumn()
  ).getValues()[0].map(String);

  const data = attendance.getDataRange().getValues();

  const dDriver = attendanceHeaders.indexOf("DriverID");
  const dDate = attendanceHeaders.indexOf("WorkDate");

  const index = data.findIndex((r, i) =>
    i > 0 &&
    String(r[dDriver]) === String(driverId) &&
    r[dDate] instanceof Date &&
    Utilities.formatDate(
      r[dDate], tz, "yyyy-MM-dd"
    ) === dateKey
  );

  const values = {
    AttendanceID: Utilities.getUuid(),
    DriverID: driverId,
    WorkDate: date,
    FirstStart: firstStart || "",
    LastEnd: lastEnd || "",
    TotalMinutes: workedMinutes,
    TotalHours: Math.round(workedMinutes / 60 * 100) / 100,
    AttendanceStatus: status,
    CreatedAt: new Date(),
    UpdatedAt: new Date()
  };

  const rowValues = attendanceHeaders.map(
    h => values[h] ?? ""
  );

  if (index > 0) {
    const createdCol = attendanceHeaders.indexOf("CreatedAt");

    if (createdCol !== -1) {
      rowValues[createdCol] = data[index][createdCol];
    }

    attendance.getRange(
      index + 1,
      1,
      1,
      rowValues.length
    ).setValues([rowValues]);

  } else {
    attendance.appendRow(rowValues);
  }

  return {
    success: true,
    driverId: driverId,
    workDate: dateKey,
    attendanceStatus: status,
    exceptionType: approvedException
      ? approvedException.exceptionType
      : null,
    workedMinutes: workedMinutes,
    workedHours: values.TotalHours,
    firstStart: firstStart
  };
}





function testDriverShiftAttendance_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const drivers = ss.getSheetByName("DriverProfiles");
  const sessions = ss.getSheetByName("DriverWorkSessions");

  const data = drivers.getDataRange().getValues();
  const headers = data[0].map(String);

  const driver = data.slice(1).find(r =>
    String(r[headers.indexOf("UserID")]) ===
    "TEST_DRIVER_USER_001"
  );

  if (!driver) {
    throw new Error("Test driver not found.");
  }

  const driverId = driver[headers.indexOf("DriverID")];

  const now = new Date();
  const shiftStart = new Date(now.getTime() - 120 * 60000);
  const shiftEnd = new Date(now.getTime() - 60 * 60000);
  const actualStart = new Date(shiftStart.getTime() + 10 * 60000);

  const tz = ss.getSpreadsheetTimeZone();

  const startTime = Utilities.formatDate(
    shiftStart, tz, "HH:mm"
  );

  const endTime = Utilities.formatDate(
    shiftEnd, tz, "HH:mm"
  );

  const shiftResult = createDriverShift_({
    ShiftName: "شیفت آزمایشی",
    StartTime: startTime,
    EndTime: endTime,
    GraceMinutes: 5
  });

  const assignment = assignDriverShift_(
    driverId,
    shiftResult.shiftId,
    now
  );

  const sessionHeaders = sessions.getRange(
    1, 1, 1, sessions.getLastColumn()
  ).getValues()[0].map(String);

  const sessionValues = {
    WorkSessionID: Utilities.getUuid(),
    DriverID: driverId,
    VehicleID: "",
    RegionID: "",
    StartedAt: actualStart,
    EndedAt: shiftEnd,
    Status: "OFFLINE",
    CreatedAt: now
  };

  sessions.appendRow(
    sessionHeaders.map(h => sessionValues[h] ?? "")
  );

  const result = evaluateDriverShiftAttendance_(
    driverId,
    now
  );

  Logger.log("SHIFT: " + JSON.stringify(assignment));
  Logger.log("ATTENDANCE: " + JSON.stringify(result));

  if (
    result.attendanceStatus !== "LATE" ||
    result.workedMinutes !== 50
  ) {
    throw new Error("Shift attendance test failed.");
  }

  Logger.log("DRIVER SHIFT ATTENDANCE TEST PASSED");
}


function testExistingShiftAttendance_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const drivers = ss.getSheetByName("DriverProfiles");

  const data = drivers.getDataRange().getValues();
  const headers = data[0].map(String);

  const driver = data.slice(1).find(r =>
    String(r[headers.indexOf("UserID")]) ===
    "TEST_DRIVER_USER_001"
  );

  if (!driver) {
    throw new Error("Test driver not found.");
  }

  const driverId = driver[headers.indexOf("DriverID")];

  const result = evaluateDriverShiftAttendance_(
    driverId,
    new Date()
  );

  Logger.log("FIXED ATTENDANCE: " + JSON.stringify(result));

  if (
    result.attendanceStatus !== "LATE" ||
    result.workedMinutes !== 50
  ) {
    throw new Error("Attendance calculation still needs correction.");
  }

  Logger.log("FIXED SHIFT TEST PASSED");
}


function diagnoseDriverShiftAttendance_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();

  const driverId = "4bd260d3-a274-4c6b-8cd1-ccfff345f0dc";

  Logger.log("===== TIMEZONE =====");
  Logger.log("Spreadsheet TZ: " + tz);
  Logger.log("Script TZ: " + Session.getScriptTimeZone());
  Logger.log("Now: " + new Date().toISOString());

  const shiftSheet = ss.getSheetByName("DriverShifts");
  const assignmentSheet = ss.getSheetByName("DriverShiftAssignments");
  const sessionSheet = ss.getSheetByName("DriverWorkSessions");

  const shiftData = shiftSheet.getDataRange().getValues();
  const sh = shiftData[0].map(String);

  const assignmentData = assignmentSheet.getDataRange().getValues();
  const ah = assignmentData[0].map(String);

  const sessionData = sessionSheet.getDataRange().getValues();
  const wh = sessionData[0].map(String);

  const assignments = assignmentData.slice(1).filter(r =>
    String(r[ah.indexOf("DriverID")]) === driverId
  );

  Logger.log("===== ASSIGNMENTS =====");

  assignments.forEach(r => {
    Logger.log(JSON.stringify({
      AssignmentID: r[ah.indexOf("AssignmentID")],
      ShiftID: r[ah.indexOf("ShiftID")],
      WorkDate: r[ah.indexOf("WorkDate")],
      WorkDateISO: r[ah.indexOf("WorkDate")] instanceof Date
        ? r[ah.indexOf("WorkDate")].toISOString()
        : "NOT A DATE",
      Status: r[ah.indexOf("AssignmentStatus")]
    }));
  });

  Logger.log("===== SHIFTS =====");

  assignments.forEach(a => {
    const shift = shiftData.slice(1).find(r =>
      String(r[sh.indexOf("ShiftID")]) ===
      String(a[ah.indexOf("ShiftID")])
    );

    if (shift) {
      const startValue = shift[sh.indexOf("StartTime")];
      const endValue = shift[sh.indexOf("EndTime")];

      Logger.log(JSON.stringify({
        ShiftID: shift[sh.indexOf("ShiftID")],
        StartTime: startValue,
        StartType: Object.prototype.toString.call(startValue),
        EndTime: endValue,
        EndType: Object.prototype.toString.call(endValue),
        GraceMinutes: shift[sh.indexOf("GraceMinutes")]
      }));
    }
  });

  Logger.log("===== DRIVER SESSIONS =====");

  sessionData.slice(1).forEach(r => {
    if (String(r[wh.indexOf("DriverID")]) !== driverId) return;

    const start = r[wh.indexOf("StartedAt")];
    const end = r[wh.indexOf("EndedAt")];

    Logger.log(JSON.stringify({
      WorkSessionID: r[wh.indexOf("WorkSessionID")],
      StartedAt: start,
      StartedAtISO: start instanceof Date ? start.toISOString() : "NOT A DATE",
      EndedAt: end,
      EndedAtISO: end instanceof Date ? end.toISOString() : "NOT A DATE",
      Status: r[wh.indexOf("Status")]
    }));
  });

  Logger.log("===== END DIAGNOSTIC =====");
}


function checkIndependentShiftTestDriver_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverProfiles");

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);

  const userCol = headers.indexOf("UserID");
  const idCol = headers.indexOf("DriverID");
  const statusCol = headers.indexOf("ProfileStatus");

  const testUserId = "TEST_SHIFT_DRIVER_001";

  const found = data.slice(1).find(r =>
    String(r[userCol]) === testUserId
  );

  if (found) {
    Logger.log(JSON.stringify({
      exists: true,
      driverId: found[idCol],
      profileStatus: found[statusCol]
    }));
  } else {
    Logger.log(JSON.stringify({
      exists: false,
      testUserId: testUserId
    }));
  }
}


function createIndependentShiftTestDriver_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const users = ss.getSheetByName("Users");
  const profiles = ss.getSheetByName("DriverProfiles");

  const userId = "TEST_SHIFT_DRIVER_001";

  const userData = users.getDataRange().getValues();
  const uh = userData[0].map(String);

  const mobileCol = uh.indexOf("Mobile");
  const userIdCol = uh.indexOf("UserID");
  const statusCol = uh.indexOf("Status");
  const nameCol = uh.indexOf("FullName");

  if (userData.slice(1).some(r =>
    String(r[userIdCol]) === userId
  )) {
    throw new Error("Test user already exists.");
  }

  const userValues = {
    UserID: userId,
    FullName: "راننده آزمایشی شیفت",
    Mobile: "TEST-SHIFT-001",
    Email: "",
    PasswordHash: "",
    Status: "ACTIVE",
    CreatedAt: new Date(),
    UpdatedAt: new Date(),
    LastLogin: "",
    PasswordSalt: "",
    PasswordIterations: "",
    PasswordAlgorithm: ""
  };

  users.appendRow(uh.map(h => userValues[h] ?? ""));

  const driverId = Utilities.getUuid();

  const profileHeaders = profiles.getRange(
    1, 1, 1, profiles.getLastColumn()
  ).getValues()[0].map(String);

  const profileValues = {
    DriverID: driverId,
    UserID: userId,
    NationalCode: "",
    BirthDate: "",
    Address: "",
    EmergencyContact: "",
    EmergencyPhone: "",
    LicenseNumber: "",
    LicenseExpiryDate: "",
    ProfileStatus: "ACTIVE",
    CreatedAt: new Date(),
    UpdatedAt: new Date()
  };

  profiles.appendRow(
    profileHeaders.map(h => profileValues[h] ?? "")
  );

  Logger.log(JSON.stringify({
    success: true,
    userId: userId,
    driverId: driverId
  }));
}



function testIndependentShiftAttendance_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const driverId = "4b5687f9-af33-4395-93e6-a81ab5ae8cd9";

  const now = new Date();

  // شیفت از دو ساعت قبل تا یک ساعت قبل از اجرای تست
  const shiftStart = new Date(now.getTime() - 120 * 60000);
  const shiftEnd = new Date(now.getTime() - 60 * 60000);

  // ورود راننده با 10 دقیقه تأخیر
  const actualStart = new Date(
    shiftStart.getTime() + 10 * 60000
  );

  const actualEnd = shiftEnd;

  const tz = ss.getSpreadsheetTimeZone();

  const startTime = Utilities.formatDate(
    shiftStart, tz, "HH:mm"
  );

  const endTime = Utilities.formatDate(
    shiftEnd, tz, "HH:mm"
  );

  // ایجاد شیفت
  const shift = createDriverShift_({
    ShiftName: "شیفت تست مستقل",
    StartTime: startTime,
    EndTime: endTime,
    GraceMinutes: 5
  });

  // اختصاص شیفت
  assignDriverShift_(
    driverId,
    shift.shiftId,
    now
  );

  // ثبت نشست آزمایشی
  const sessionSheet = ss.getSheetByName("DriverWorkSessions");

  const headers = sessionSheet.getRange(
    1, 1, 1, sessionSheet.getLastColumn()
  ).getValues()[0].map(String);

  const values = {
    WorkSessionID: Utilities.getUuid(),
    DriverID: driverId,
    VehicleID: "",
    RegionID: "",
    StartedAt: actualStart,
    EndedAt: actualEnd,
    Status: "OFFLINE",
    CreatedAt: now
  };

  sessionSheet.appendRow(
    headers.map(h => values[h] ?? "")
  );

  // محاسبه حضور و غیاب
  const result = evaluateDriverShiftAttendance_(
    driverId,
    now
  );

  Logger.log("INDEPENDENT SHIFT RESULT: " +
    JSON.stringify(result));

  if (
  result.attendanceStatus !== "LATE" ||
  result.workedMinutes < 49 ||
  result.workedMinutes > 50
) {
  throw new Error("Independent shift test failed.");
}



  Logger.log("INDEPENDENT SHIFT ATTENDANCE TEST PASSED");
}


function verifyIndependentShiftAttendance_() {
  driverAttendanceV1_testExecutionBlocked_();
  const driverId = "4b5687f9-af33-4395-93e6-a81ab5ae8cd9";

  const result = evaluateDriverShiftAttendance_(
    driverId,
    new Date("2026-10-31T12:42:19.583Z")
  );

  Logger.log("VERIFICATION RESULT: " + JSON.stringify(result));

  if (
    result.attendanceStatus !== "LATE" ||
    result.workedMinutes < 49 ||
    result.workedMinutes > 50
  ) {
    throw new Error("Attendance verification failed.");
  }

  Logger.log("INDEPENDENT SHIFT ATTENDANCE TEST PASSED");
}


function initializeAdvancedShiftDatabase_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const definitions = {
    DriverShiftTemplates: [
      "TemplateID", "TemplateName", "RegionID",
      "StartTime", "EndTime", "GraceMinutes",
      "Status", "CreatedAt", "UpdatedAt"
    ],
    DriverAttendanceExceptions: [
      "ExceptionID", "DriverID", "WorkDate",
      "ExceptionType", "StartTime", "EndTime",
      "Reason", "ApprovalStatus", "ReviewedBy",
      "ReviewedAt", "CreatedAt"
    ],
    DriverAttendanceAuditLogs: [
      "AuditID", "DriverID", "WorkDate",
      "Action", "OldValues", "NewValues",
      "Reason", "ChangedBy", "CreatedAt"
    ]
  };

  Object.entries(definitions).forEach(([name, headers]) => {
    let sheet = ss.getSheetByName(name);

    if (!sheet) {
      sheet = ss.insertSheet(name);
    }

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers]);
    } else {
      const existing = sheet.getRange(
        1, 1, 1, sheet.getLastColumn()
      ).getValues()[0].map(String);

      headers.forEach(header => {
        if (!existing.includes(header)) {
          throw new Error(
            name + " is missing column: " + header
          );
        }
      });
    }
  });

  Logger.log("ADVANCED SHIFT DATABASE INITIALIZED");
}


function createShiftTemplate_(template, lockAlreadyHeld) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverShiftTemplates");

  if (!sheet) {
    throw new Error("Run initializeAdvancedShiftDatabase first.");
  }

  if (!template || !String(template.TemplateName || "").trim()) {
    throw new Error("TemplateName is required.");
  }

  function validTime(value) {
    return typeof value === "string" &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  }

  if (!validTime(template.StartTime) ||
      !validTime(template.EndTime)) {
    throw new Error("Time must use HH:mm format.");
  }

  if (template.StartTime === template.EndTime) {
    throw new Error("Shift duration cannot be zero.");
  }

  const grace = Number(template.GraceMinutes ?? 15);

  if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
    throw new Error("Invalid GraceMinutes.");
  }

  const lock = lockAlreadyHeld ? null : LockService.getScriptLock();
  if (lock) lock.waitLock(10000);

  try {
    const headers = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    const nameCol = headers.indexOf("TemplateName");
    const statusCol = headers.indexOf("Status");

    const data = sheet.getDataRange().getValues();

    const duplicate = data.slice(1).some(r =>
      String(r[nameCol]).trim() ===
        String(template.TemplateName).trim() &&
      String(r[statusCol]) === "ACTIVE"
    );

    if (duplicate) {
      throw new Error("An active template with this name already exists.");
    }

    const now = new Date();

    const values = {
      TemplateID: Utilities.getUuid(),
      TemplateName: String(template.TemplateName).trim(),
      RegionID: template.RegionID || "",
      StartTime: template.StartTime,
      EndTime: template.EndTime,
      GraceMinutes: grace,
      Status: "ACTIVE",
      CreatedAt: now,
      UpdatedAt: now
    };

    sheet.appendRow(headers.map(h => values[h] ?? ""));

    return {
      success: true,
      templateId: values.TemplateID,
      templateName: values.TemplateName
    };

  } finally {
    if (lock) lock.releaseLock();
  }
}


function assignShiftTemplateToDriver_(
  driverId, templateId, workDate, lockAlreadyHeld
) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();

  const lock = lockAlreadyHeld ? null : LockService.getScriptLock();
  if (lock) lock.waitLock(15000);

  try {
    const profiles = ss.getSheetByName("DriverProfiles");
    const templates = ss.getSheetByName("DriverShiftTemplates");
    const shifts = ss.getSheetByName("DriverShifts");
    const assignments = ss.getSheetByName("DriverShiftAssignments");

    const date = new Date(workDate);

    if (isNaN(date.getTime())) {
      throw new Error("Invalid work date.");
    }

    const dateKey = Utilities.formatDate(date, tz, "yyyy-MM-dd");

    function dateFromKey(key, timeValue) {
      const p = key.split("-").map(Number);
      let hour;
      let minute;

      if (timeValue instanceof Date) {
        hour = Number(Utilities.formatDate(timeValue, tz, "HH"));
        minute = Number(Utilities.formatDate(timeValue, tz, "mm"));
      } else {
        const match = String(timeValue).match(
          /^([01]?\d|2[0-3]):([0-5]\d)$/
        );

        if (!match) {
          throw new Error("Invalid shift time: " + timeValue);
        }

        hour = Number(match[1]);
        minute = Number(match[2]);
      }

      return new Date(p[0], p[1] - 1, p[2], hour, minute, 0, 0);
    }

    function getInterval(dayKey, startValue, endValue) {
      const start = dateFromKey(dayKey, startValue);
      let end = dateFromKey(dayKey, endValue);

      if (end <= start) {
        end.setDate(end.getDate() + 1);
      }

      return { start: start.getTime(), end: end.getTime() };
    }

    function overlaps(a, b) {
      return a.start < b.end && b.start < a.end;
    }

    // بررسی فعال بودن راننده
    const driverData = profiles.getDataRange().getValues();
    const dh = driverData[0].map(String);

    const driver = driverData.slice(1).find(r =>
      String(r[dh.indexOf("DriverID")]) === String(driverId)
    );

    if (!driver ||
        String(driver[dh.indexOf("ProfileStatus")]) !== "ACTIVE") {
      throw new Error("Driver is not active.");
    }

    // بررسی الگوی شیفت
    const templateData = templates.getDataRange().getValues();
    const th = templateData[0].map(String);

    const template = templateData.slice(1).find(r =>
      String(r[th.indexOf("TemplateID")]) === String(templateId) &&
      String(r[th.indexOf("Status")]) === "ACTIVE"
    );

    if (!template) {
      throw new Error("Active shift template not found.");
    }

    const templateStart = template[th.indexOf("StartTime")];
    const templateEnd = template[th.indexOf("EndTime")];

    const newInterval = getInterval(
      dateKey, templateStart, templateEnd
    );

    // بررسی تخصیص‌های موجود
    const assignmentData = assignments.getDataRange().getValues();
    const ah = assignmentData[0].map(String);

    const shiftData = shifts.getDataRange().getValues();
    const sh = shiftData[0].map(String);

    const existingAssignments = assignmentData.slice(1).filter(r =>
      String(r[ah.indexOf("DriverID")]) === String(driverId) &&
      String(r[ah.indexOf("AssignmentStatus")]) === "ASSIGNED"
    );

    existingAssignments.forEach(a => {
      const assignedDate = a[ah.indexOf("WorkDate")];

      if (!(assignedDate instanceof Date)) return;

      const assignedKey = Utilities.formatDate(
        assignedDate, tz, "yyyy-MM-dd"
      );

      const assignedShift = shiftData.slice(1).find(s =>
        String(s[sh.indexOf("ShiftID")]) ===
        String(a[ah.indexOf("ShiftID")])
      );

      if (!assignedShift) return;

      const existingInterval = getInterval(
        assignedKey,
        assignedShift[sh.indexOf("StartTime")],
        assignedShift[sh.indexOf("EndTime")]
      );

      if (overlaps(newInterval, existingInterval)) {
        throw new Error(
          "Shift overlaps with an existing assignment on " +
          assignedKey
        );
      }
    });

    // ثبت شیفت و تخصیص در یک عملیات قفل‌شده
    const shiftHeaders = shifts.getRange(
      1, 1, 1, shifts.getLastColumn()
    ).getValues()[0].map(String);

    const shiftId = Utilities.getUuid();
    const now = new Date();

    const shiftValues = {
      ShiftID: shiftId,
      ShiftName: String(template[th.indexOf("TemplateName")]),
      RegionID: template[th.indexOf("RegionID")] || "",
      StartTime: templateStart,
      EndTime: templateEnd,
      GraceMinutes: Number(template[th.indexOf("GraceMinutes")]) || 0,
      Status: "ACTIVE",
      CreatedAt: now
    };

    try {
      shifts.appendRow(
        shiftHeaders.map(h => shiftValues[h] ?? "")
      );
    } catch (error) {
      driverRegionV1_fail_("OPERATION_PARTIAL", shiftId, {
        issue: "SHIFT_TEMPLATE_SHIFT_WRITE_FAILED"
      });
    }

    const assignmentHeaders = assignments.getRange(
      1, 1, 1, assignments.getLastColumn()
    ).getValues()[0].map(String);

    const assignmentValues = {
      AssignmentID: Utilities.getUuid(),
      DriverID: driverId,
      ShiftID: shiftId,
      WorkDate: date,
      AssignmentStatus: "ASSIGNED",
      CreatedAt: now
    };

    try {
      assignments.appendRow(
        assignmentHeaders.map(h => assignmentValues[h] ?? "")
      );
    } catch (error) {
      driverRegionV1_fail_("OPERATION_PARTIAL", shiftId, {
        issue: "SHIFT_TEMPLATE_ASSIGNMENT_WRITE_FAILED"
      });
    }

    return {
      success: true,
      driverId: driverId,
      shiftId: shiftId,
      templateId: templateId,
      workDate: dateKey
    };

  } finally {
    if (lock) lock.releaseLock();
  }
}


function testAdvancedShiftManagement_() {
  driverAttendanceV1_testExecutionBlocked_();
  const driverId = "4b5687f9-af33-4395-93e6-a81ab5ae8cd9";
  const workDate = new Date(2026, 10, 2);

  const morning = createShiftTemplate_({
    TemplateName: "TEST_MORNING_SHIFT",
    StartTime: "08:00",
    EndTime: "16:00",
    GraceMinutes: 15
  });

  const evening = createShiftTemplate_({
    TemplateName: "TEST_OVERLAP_SHIFT",
    StartTime: "15:00",
    EndTime: "23:00",
    GraceMinutes: 10
  });

  const firstAssignment = assignShiftTemplateToDriver_(
    driverId,
    morning.templateId,
    workDate
  );

  Logger.log("FIRST ASSIGNMENT: " +
    JSON.stringify(firstAssignment));

  let overlapRejected = false;

  try {
    assignShiftTemplateToDriver_(
      driverId,
      evening.templateId,
      workDate
    );
  } catch (error) {
    Logger.log("EXPECTED OVERLAP REJECTION: " + error.message);

    if (String(error.message).includes("overlaps")) {
      overlapRejected = true;
    } else {
      throw error;
    }
  }

  if (!overlapRejected) {
    throw new Error("Overlapping shift was not rejected.");
  }

  Logger.log("ADVANCED SHIFT MANAGEMENT TEST PASSED");
}


function upgradeAttendanceExceptionSchema_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const additions = {
    DriverAttendanceExceptions: [
      "EndDate", "RequestedBy", "UpdatedAt"
    ],
    DriverAttendanceAuditLogs: [
      "Source", "RelatedExceptionID"
    ]
  };

  Object.entries(additions).forEach(([name, newColumns]) => {
    const sheet = ss.getSheetByName(name);

    if (!sheet) {
      throw new Error("Sheet not found: " + name);
    }

    const lastCol = sheet.getLastColumn();

    const headers = sheet.getRange(
      1, 1, 1, lastCol
    ).getValues()[0].map(String);

    newColumns.forEach(column => {
      if (!headers.includes(column)) {
        sheet.getRange(1, sheet.getLastColumn() + 1)
          .setValue(column);
      }
    });
  });

  Logger.log("ATTENDANCE EXCEPTION SCHEMA UPGRADED");
}


function createAttendanceException_(
  driverId, request, requestedBy, lockAlreadyHeld
) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverAttendanceExceptions");

  if (!request || !driverId) {
    throw new Error("Driver and request are required.");
  }

  const allowedTypes = [
    "LEAVE",
    "MISSION",
    "SICK_LEAVE",
    "AUTHORIZED_ABSENCE"
  ];

  if (!allowedTypes.includes(request.ExceptionType)) {
    throw new Error("Invalid exception type.");
  }

  const startDate = new Date(request.WorkDate);
  const endDate = new Date(request.EndDate || request.WorkDate);

  if (
    isNaN(startDate.getTime()) ||
    isNaN(endDate.getTime()) ||
    endDate < startDate
  ) {
    throw new Error("Invalid date range.");
  }

  if (!String(request.Reason || "").trim()) {
    throw new Error("Reason is required.");
  }

  const lock = lockAlreadyHeld ? null : LockService.getScriptLock();
  if (lock) lock.waitLock(10000);

  try {
    const headers = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);
    const data = sheet.getDataRange().getValues();
    const driverCol = headers.indexOf("DriverID");
    const dateCol = headers.indexOf("WorkDate");
    const endDateCol = headers.indexOf("EndDate");
    const typeCol = headers.indexOf("ExceptionType");
    const statusCol = headers.indexOf("ApprovalStatus");
    if ([driverCol, dateCol, endDateCol, typeCol, statusCol].some(
      function (index) { return index < 0; }
    )) {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }
    const startDateKey = Utilities.formatDate(
      new Date(request.WorkDate),
      SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
      "yyyy-MM-dd"
    );
    const endDateKey = Utilities.formatDate(
      new Date(request.EndDate || request.WorkDate),
      SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
      "yyyy-MM-dd"
    );
    const duplicate = data.slice(1).some(function (row) {
      const savedStart = row[dateCol] instanceof Date
        ? Utilities.formatDate(
          row[dateCol],
          SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
          "yyyy-MM-dd"
        ) : "";
      const savedEndValue = row[endDateCol] || row[dateCol];
      const savedEnd = savedEndValue instanceof Date
        ? Utilities.formatDate(
          savedEndValue,
          SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
          "yyyy-MM-dd"
        ) : "";
      return String(row[driverCol]) === String(driverId) &&
        savedStart === startDateKey && savedEnd === endDateKey &&
        driverRegionV1_status_(row[typeCol]) ===
          driverRegionV1_status_(request.ExceptionType) &&
        driverRegionV1_status_(row[statusCol]) === "PENDING";
    });
    if (duplicate) {
      driverRegionV1_fail_("ATTENDANCE_EXCEPTION_DUPLICATE");
    }

    const now = new Date();

    const values = {
      ExceptionID: Utilities.getUuid(),
      DriverID: driverId,
      WorkDate: startDate,
      EndDate: endDate,
      ExceptionType: request.ExceptionType,
      StartTime: request.StartTime || "",
      EndTime: request.EndTime || "",
      Reason: String(request.Reason).trim(),
      ApprovalStatus: "PENDING",
      RequestedBy: requestedBy || "",
      ReviewedBy: "",
      ReviewedAt: "",
      CreatedAt: now,
      UpdatedAt: now
    };

    sheet.appendRow(
      headers.map(h => values[h] ?? "")
    );

    return {
      success: true,
      exceptionId: values.ExceptionID,
      approvalStatus: "PENDING"
    };

  } finally {
    if (lock) lock.releaseLock();
  }
}



function reviewAttendanceException_(
  exceptionId, decision, reviewerId, note, lockAlreadyHeld
) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverAttendanceExceptions");

  if (!["APPROVED", "REJECTED"].includes(decision)) {
    throw new Error("Invalid decision.");
  }

  if (!reviewerId) {
    throw new Error("Reviewer is required.");
  }

  const lock = lockAlreadyHeld ? null : LockService.getScriptLock();
  if (lock) lock.waitLock(10000);

  try {
    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);

    const idCol = headers.indexOf("ExceptionID");
    const statusCol = headers.indexOf("ApprovalStatus");
    const reviewerCol = headers.indexOf("ReviewedBy");
    const reviewedAtCol = headers.indexOf("ReviewedAt");
    if ([idCol, statusCol, reviewerCol, reviewedAtCol].some(
      function (column) { return column < 0; }
    )) {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }

    const index = data.findIndex((r, i) =>
      i > 0 && String(r[idCol]) === String(exceptionId)
    );

    if (index < 1) {
      throw new Error("Request not found.");
    }

    if (String(data[index][statusCol]) !== "PENDING") {
      throw new Error("Only pending requests can be reviewed.");
    }

    const row = index + 1;
    const now = new Date();
    const updatedCol = headers.indexOf("UpdatedAt");
    const noteCol = headers.indexOf("ReviewNote");
    try {
      sheet.getRange(row, reviewerCol + 1).setValue(reviewerId);
      sheet.getRange(row, reviewedAtCol + 1).setValue(now);
      if (updatedCol >= 0) {
        sheet.getRange(row, updatedCol + 1).setValue(now);
      }
      if (noteCol >= 0) {
        sheet.getRange(row, noteCol + 1).setValue(note || "");
      }
      sheet.getRange(row, statusCol + 1).setValue(decision);
    } catch (error) {
      driverRegionV1_fail_(
        "OPERATION_PARTIAL", exceptionId, {
          issue: "ATTENDANCE_EXCEPTION_REVIEW_WRITE_FAILED"
        }
      );
    }

    return {
      success: true,
      exceptionId: exceptionId,
      decision: decision
    };

  } finally {
    if (lock) lock.releaseLock();
  }
}


function correctDriverAttendance_(
  driverId, workDate, correction, changedBy, reason, lockAlreadyHeld
) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sheet = ss.getSheetByName("DriverAttendance");
  const audit = ss.getSheetByName("DriverAttendanceAuditLogs");

  if (!correction || !changedBy || !String(reason || "").trim()) {
    throw new Error("Correction, editor and reason are required.");
  }

  const allowedStatuses = [
    "PRESENT", "LATE", "ABSENT",
    "NOT_STARTED", "COMPLETED"
  ];

  if (
    correction.AttendanceStatus &&
    !allowedStatuses.includes(correction.AttendanceStatus)
  ) {
    throw new Error("Invalid attendance status.");
  }

  if (
    correction.TotalMinutes !== undefined &&
    (!Number.isInteger(Number(correction.TotalMinutes)) ||
      Number(correction.TotalMinutes) < 0)
  ) {
    throw new Error("Invalid TotalMinutes.");
  }

  const lock = lockAlreadyHeld ? null : LockService.getScriptLock();
  if (lock) lock.waitLock(10000);

  try {
    const tz = ss.getSpreadsheetTimeZone();
    const date = new Date(workDate);

    if (isNaN(date.getTime())) {
      throw new Error("Invalid work date.");
    }

    const dateKey = Utilities.formatDate(
      date, tz, "yyyy-MM-dd"
    );

    const data = sheet.getDataRange().getValues();
    const headers = data[0].map(String);

    const driverCol = headers.indexOf("DriverID");
    const dateCol = headers.indexOf("WorkDate");

    if (driverCol < 0 || dateCol < 0) {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }
    const indexes = [];
    data.forEach(function (row, index) {
      if (
        index > 0 &&
        String(row[driverCol]) === String(driverId) &&
        row[dateCol] instanceof Date &&
        Utilities.formatDate(row[dateCol], tz, "yyyy-MM-dd") === dateKey
      ) {
        indexes.push(index);
      }
    });

    if (indexes.length === 0) {
      throw new Error("Attendance record not found.");
    }
    if (indexes.length !== 1) {
      driverRegionV1_fail_("OPERATION_AMBIGUOUS", null, {
        issue: "ATTENDANCE_RECORD_NOT_UNIQUE"
      });
    }
    const index = indexes[0];

    const rowNumber = index + 1;
    const oldRow = data[index].slice();
    const newRow = oldRow.slice();

    const editableFields = [
      "AttendanceStatus",
      "TotalMinutes",
      "FirstStart",
      "LastEnd"
    ];

    editableFields.forEach(field => {
      if (correction[field] !== undefined) {
        const col = headers.indexOf(field);

        if (col < 0) {
          throw new Error("Column not found: " + field);
        }

        newRow[col] = correction[field];
      }
    });

    const totalMinutesCol = headers.indexOf("TotalMinutes");
    const totalHoursCol = headers.indexOf("TotalHours");

    if (totalHoursCol >= 0 && totalMinutesCol >= 0) {
      newRow[totalHoursCol] =
        Math.round(Number(newRow[totalMinutesCol]) / 60 * 100) / 100;
    }

    const updatedCol = headers.indexOf("UpdatedAt");

    if (updatedCol >= 0) {
      newRow[updatedCol] = new Date();
    }

    const auditHeaders = audit.getRange(
      1, 1, 1, audit.getLastColumn()
    ).getValues()[0].map(String);

    const oldValues = {};
    const newValues = {};

    editableFields.forEach(field => {
      const col = headers.indexOf(field);

      if (col >= 0 && oldRow[col] !== newRow[col]) {
        oldValues[field] = oldRow[col];
        newValues[field] = newRow[col];
      }
    });

    if (Object.keys(newValues).length === 0) {
      throw new Error("No changes detected.");
    }

    const auditValues = {
      AuditID: Utilities.getUuid(),
      DriverID: driverId,
      WorkDate: date,
      Action: "ATTENDANCE_CORRECTION",
      OldValues: JSON.stringify(oldValues),
      NewValues: JSON.stringify(newValues),
      Reason: reason,
      ChangedBy: changedBy,
      CreatedAt: new Date(),
      Source: "MANUAL"
    };

    audit.appendRow(
      auditHeaders.map(h => auditValues[h] ?? "")
    );

    sheet.getRange(
      rowNumber, 1, 1, newRow.length
    ).setValues([newRow]);

    return {
      success: true,
      driverId: driverId,
      workDate: dateKey,
      changes: newValues
    };

  } finally {
    if (lock) lock.releaseLock();
  }
}


function testAttendanceExceptionLifecycle_() {
  driverAttendanceV1_testExecutionBlocked_();
  const driverId = "4b5687f9-af33-4395-93e6-a81ab5ae8cd9";

  const request = createAttendanceException_(driverId, {
    WorkDate: "2026-11-03",
    EndDate: "2026-11-03",
    ExceptionType: "LEAVE",
    Reason: "آزمایش درخواست مرخصی",
    RequestedBy: driverId
  });

  Logger.log("REQUEST: " + JSON.stringify(request));

  const result = reviewAttendanceException_(
    request.exceptionId,
    "APPROVED",
    "TEST_PERMISSION_USER_001",
    "تأیید آزمایشی"
  );

  Logger.log("REVIEW: " + JSON.stringify(result));

  if (
    !result.success ||
    result.decision !== "APPROVED"
  ) {
    throw new Error("Attendance exception test failed.");
  }

  Logger.log("ATTENDANCE EXCEPTION TEST PASSED");
}


function getApprovedAttendanceException_(driverId, workDate) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverAttendanceExceptions");

  if (!sheet || sheet.getLastRow() < 2) {
    return null;
  }

  const tz = ss.getSpreadsheetTimeZone();

  function dateKey(value) {
    const d = value instanceof Date ? value : new Date(value);

    if (isNaN(d.getTime())) {
      return null;
    }

    return Utilities.formatDate(d, tz, "yyyy-MM-dd");
  }

  const targetDate = dateKey(workDate);

  if (!targetDate) {
    throw new Error("Invalid work date.");
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);

  const col = name => headers.indexOf(name);

  const required = [
    "DriverID",
    "WorkDate",
    "ExceptionType",
    "ApprovalStatus"
  ];

  required.forEach(name => {
    if (col(name) < 0) {
      throw new Error("Missing column: " + name);
    }
  });

  const matches = data.slice(1).filter(row => {
    if (String(row[col("DriverID")]) !== String(driverId)) {
      return false;
    }

    if (String(row[col("ApprovalStatus")]) !== "APPROVED") {
      return false;
    }

    const start = dateKey(row[col("WorkDate")]);
    const endValue = col("EndDate") >= 0
      ? row[col("EndDate")]
      : row[col("WorkDate")];

    const end = dateKey(endValue) || start;

    // درخواست ساعتی در این مرحله اعمال نمی‌شود.
    const startTime = col("StartTime") >= 0
      ? row[col("StartTime")]
      : "";

    const endTime = col("EndTime") >= 0
      ? row[col("EndTime")]
      : "";

    const fullDay = !startTime && !endTime;

    return fullDay &&
      start &&
      end &&
      targetDate >= start &&
      targetDate <= end;
  });

  if (matches.length === 0) {
    return null;
  }

  if (matches.length > 1) {
    throw new Error(
      "Multiple approved full-day exceptions found for this driver and date."
    );
  }

  const row = matches[0];

  const type = String(row[col("ExceptionType")]);

  const statusMap = {
    LEAVE: "ON_LEAVE",
    SICK_LEAVE: "ON_SICK_LEAVE",
    MISSION: "ON_MISSION",
    AUTHORIZED_ABSENCE: "EXCUSED_ABSENCE"
  };

  return {
    exceptionType: type,
    attendanceStatus: statusMap[type] || null
  };
}



function applyApprovedAttendanceException_(
  driverId,
  workDate,
  workedMinutes,
  currentStatus
) {
  const exception = getApprovedAttendanceException_(
    driverId,
    workDate
  );

  if (!exception) {
    return currentStatus;
  }

  // اگر راننده واقعاً کار کرده، وضعیت حضور واقعی حفظ شود.
  if (Number(workedMinutes) > 0) {
    return currentStatus;
  }

  return exception.attendanceStatus;
}



function testApprovedLeaveIntegration_() {
  driverAttendanceV1_testExecutionBlocked_();
  const driverId = "4b5687f9-af33-4395-93e6-a81ab5ae8cd9";
  const workDate = "2026-11-03";

  const exception = getApprovedAttendanceException_(
    driverId,
    workDate
  );

  Logger.log("EXCEPTION: " + JSON.stringify(exception));

  if (!exception || exception.attendanceStatus !== "ON_LEAVE") {
    throw new Error("Approved leave was not detected.");
  }

  const result = applyApprovedAttendanceException_(
    driverId,
    workDate,
    0,
    "ABSENT"
  );

  Logger.log("FINAL STATUS: " + result);

  if (result !== "ON_LEAVE") {
    throw new Error("Leave status integration failed.");
  }

  Logger.log("APPROVED LEAVE INTEGRATION TEST PASSED");
}



function testAttendanceWithApprovedLeave_() {
  driverAttendanceV1_testExecutionBlocked_();
  const driverId = "4b5687f9-af33-4395-93e6-a81ab5ae8cd9";
  const workDate = "2026-11-03";

  const result = evaluateDriverShiftAttendance_(
    driverId,
    workDate
  );

  Logger.log(JSON.stringify(result));

  if (result.attendanceStatus !== "ON_LEAVE") {
    throw new Error("Expected ON_LEAVE but got: " +
      result.attendanceStatus);
  }

  Logger.log("ATTENDANCE LEAVE INTEGRATION PASSED");
}


function testAttendanceCorrection_() {
  driverAttendanceV1_testExecutionBlocked_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("DriverAttendance");

  const driverId = "TEST_CORRECTION_DRIVER_001";
  const workDate = "2026-11-05";
  const tz = ss.getSpreadsheetTimeZone();

  const date = new Date(workDate + "T12:00:00");

  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0].map(String);

  const data = sheet.getDataRange().getValues();

  const driverCol = headers.indexOf("DriverID");
  const dateCol = headers.indexOf("WorkDate");

  const exists = data.slice(1).some(r =>
    String(r[driverCol]) === driverId &&
    r[dateCol] instanceof Date &&
    Utilities.formatDate(r[dateCol], tz, "yyyy-MM-dd") === workDate
  );

  if (!exists) {
    const values = {
      AttendanceID: Utilities.getUuid(),
      DriverID: driverId,
      WorkDate: date,
      FirstStart: "",
      LastEnd: "",
      TotalMinutes: 0,
      TotalHours: 0,
      AttendanceStatus: "ABSENT",
      CreatedAt: new Date(),
      UpdatedAt: new Date()
    };

    sheet.appendRow(
      headers.map(h => values[h] ?? "")
    );
  }

  const result = correctDriverAttendance_(
    driverId,
    workDate,
    {
      AttendanceStatus: "PRESENT",
      TotalMinutes: 120
    },
    "TEST_PERMISSION_USER_001",
    "آزمایش اصلاح حضور و غیاب"
  );

  Logger.log("CORRECTION RESULT: " + JSON.stringify(result));

  if (
    !result.success ||
    result.changes.AttendanceStatus !== "PRESENT" ||
    result.changes.TotalMinutes !== 120
  ) {
    throw new Error("Attendance correction test failed.");
  }

  Logger.log("ATTENDANCE CORRECTION TEST PASSED");
}
