const DRIVER_REGION_V1_CONFIG = Object.freeze({
  TIME_ZONE: "Asia/Tehran",
  ACTIVE_TRIP_STATUSES: Object.freeze([
    "ASSIGNED",
    "ACCEPTED",
    "ARRIVED",
    "ON_TRIP",
    "IN_PROGRESS"
  ]),
  ASSIGNMENT_HEADERS: Object.freeze([
    "AssignmentID", "DriverID", "RegionID", "AssignmentType", "Status",
    "ValidFrom", "ValidTo", "CreatedBy", "ApprovedBy", "ApprovedAt",
    "Notes", "SupersedesAssignmentID", "CreatedAt", "UpdatedAt"
  ]),
  EVENT_HEADERS: Object.freeze([
    "EventID", "AssignmentID", "DriverID", "RegionID", "AssignmentType",
    "EventType", "PreviousStatus", "NewStatus", "ActorUserID",
    "ActorRoleCode", "Reason", "CreatedAt"
  ])
});

function driverRegionApiV1_assignPrimary(token, driverId, regionId, note) {
  return driverRegionV1_api_(token, function (actor) {
    return driverRegionV1_withLock_(function (lockedActor) {
      driverRegionV1_requirePermission_(lockedActor, "drivers.approve");
      const ss = driverRegionV1_getSpreadsheet_();
      const driver = driverRegionV1_resolveDriver_(ss, driverId, true);
      const region = driverRegionV1_requireActiveRegion_(ss, regionId);
      driverRegionV1_requireRegionAccess_(lockedActor, region.id);
      const request = driverRegionV1_findPendingRequest_(
        ss, driver.id, region.id, "PRIMARY", note, "PRIMARY_REQUESTED"
      );
      if (request) {
        driverRegionV1_ensureOperationEvents_(ss, request.meta);
        return {
          assignmentId: driverRegionV1_value_(request.row, "AssignmentID"),
          operationId: request.meta.operationId,
          status: "PENDING"
        };
      }
      driverRegionV1_assertNoPrimaryConflict_(
        ss, driver.id, new Date(), null
      );
      driverRegionV1_assertDriverNotWorking_(ss, driver.id);
      driverRegionV1_assertNoActiveTrips_(ss, driver.id);
      const safeNote = driverRegionV1_validateText_(note, "NOTE_INVALID", 500);
      const now = new Date();
      const assignmentId = driverRegionV1_newUniqueId_(
        ss, "DriverRegionAssignments", "AssignmentID"
      );
      const meta = driverRegionV1_newOperation_(
        ss, lockedActor, "ASSIGN_PRIMARY", safeNote, [{
          assignmentId: assignmentId,
          eventType: "PRIMARY_REQUESTED",
          previousStatus: "",
          newStatus: "PENDING"
        }]
      );
      const assignment = driverRegionV1_newAssignment_({
        assignmentId: assignmentId,
        driverId: driver.id,
        regionId: region.id,
        assignmentType: "PRIMARY",
        status: "PENDING",
        validFrom: now,
        createdBy: lockedActor.UserID,
        notes: driverRegionV1_addOperationMarker_(safeNote, meta)
      });
      driverRegionV1_appendAssignment_(
        ss, assignment, "OPERATION_PARTIAL", meta.operationId
      );
      driverRegionV1_ensureOperationEvents_(ss, meta);
      return {
        assignmentId: assignment.AssignmentID,
        operationId: meta.operationId,
        status: "PENDING"
      };
    }, token);
  }, "درخواست تخصیص منطقه ثبت شد.", true);
}

function driverRegionApiV1_approveAssignment(token, assignmentId, reason) {
  return driverRegionV1_api_(token, function (actor) {
    return driverRegionV1_withLock_(function (lockedActor) {
      driverRegionV1_requirePermission_(lockedActor, "drivers.approve");
      const ss = driverRegionV1_getSpreadsheet_();
      const assignments = driverRegionV1_readAssignments_(ss);
      const id = driverRegionV1_validateId_(assignmentId, "ASSIGNMENT_ID_INVALID");
      let assignment = driverRegionV1_findUnique_(
        assignments, "AssignmentID", id, "ASSIGNMENT_NOT_FOUND"
      );
      const driver = driverRegionV1_resolveDriver_(
        ss, assignment.values.DriverID, true
      );
      const region = driverRegionV1_requireActiveRegion_(
        ss, assignment.values.RegionID
      );
      const type = driverRegionV1_status_(assignment.values.AssignmentType);
      if (type !== "PRIMARY" && type !== "AUTHORIZED") {
        driverRegionV1_fail_("ASSIGNMENT_TYPE_INVALID");
      }
      driverRegionV1_assertValidRange_(assignment.values);
      const now = new Date();

      if (type === "PRIMARY" &&
        driverRegionV1_optionalId_(assignment.values.SupersedesAssignmentID)) {
        return driverRegionV1_resumePrimaryChange_(
          ss, assignments, assignment, lockedActor, reason, now
        );
      }

      if (type === "AUTHORIZED") {
        if (driverRegionV1_optionalId_(
          assignment.values.SupersedesAssignmentID
        )) {
          driverRegionV1_fail_("ASSIGNMENT_STATE_INVALID");
        }
        driverRegionV1_assertNoPendingPrimary_(ss, driver.id);
        const primary = driverRegionV1_requireCurrentPrimary_(
          ss, driver.id, now
        );
        driverRegionV1_requireRegionAccess_(lockedActor, primary.RegionID);
        driverRegionV1_requireRegionAccess_(lockedActor, region.id);
        if (primary.RegionID === region.id) {
          driverRegionV1_fail_("PRIMARY_REGION_CANNOT_BE_AUTHORIZED");
        }
      } else {
        driverRegionV1_requireRegionAccess_(lockedActor, region.id);
        driverRegionV1_assertNoPrimaryConflict_(ss, driver.id, now, id);
      }

      const approvalKind = type === "PRIMARY"
        ? "APPROVE_PRIMARY" : "APPROVE_AUTHORIZED";
      const oldMeta = driverRegionV1_findOperation_(
        assignment.values.Notes, approvalKind
      );
      const currentStatus = driverRegionV1_status_(assignment.values.Status);
      if (oldMeta) {
        if (currentStatus === "ACTIVE") {
          driverRegionV1_assertApprovedByMatchesOperation_(
            assignment, oldMeta
          );
          driverRegionV1_ensureOperationEvents_(ss, oldMeta);
          return {
            assignmentId: id,
            operationId: oldMeta.operationId,
            status: "ACTIVE"
          };
        }
        if (currentStatus !== "PENDING" ||
          oldMeta.events.length !== 1 ||
          oldMeta.events[0].assignmentId !== id ||
          oldMeta.events[0].eventType !== type + "_APPROVED") {
          driverRegionV1_fail_("OPERATION_AMBIGUOUS");
        }
        if (type === "AUTHORIZED") {
          driverRegionV1_assertNoOverlappingAuthorized_(
            ss, driver.id, region.id, now, id
          );
        } else {
          driverRegionV1_assertNoPrimaryConflict_(ss, driver.id, now, id);
        }
        driverRegionV1_assertDriverNotWorking_(ss, driver.id);
        driverRegionV1_assertNoActiveTrips_(ss, driver.id);
        assignment = driverRegionV1_ensureAssignmentOperation_(
          assignments, assignment, oldMeta, "OPERATION_PARTIAL"
        );
        driverRegionV1_activateAssignment_(
          assignments, assignment, oldMeta.actorUserId,
          driverRegionV1_operationDate_(oldMeta), "OPERATION_PARTIAL",
          oldMeta.operationId
        );
        driverRegionV1_ensureOperationEvents_(ss, oldMeta);
        return {
          assignmentId: id,
          operationId: oldMeta.operationId,
          status: "ACTIVE"
        };
      }
      if (currentStatus !== "PENDING") {
        driverRegionV1_fail_("ASSIGNMENT_NOT_PENDING");
      }
      if (type === "AUTHORIZED") {
        driverRegionV1_assertNoOverlappingAuthorized_(
          ss, driver.id, region.id, now, id
        );
      }
      driverRegionV1_assertDriverNotWorking_(ss, driver.id);
      driverRegionV1_assertNoActiveTrips_(ss, driver.id);
      const safeReason = driverRegionV1_validateText_(
        reason, "REASON_INVALID", 1000
      );
      const meta = driverRegionV1_newOperation_(
        ss, lockedActor, approvalKind, safeReason, [{
          assignmentId: id,
          eventType: type + "_APPROVED",
          previousStatus: "PENDING",
          newStatus: "ACTIVE"
        }]
      );
      assignment = driverRegionV1_ensureAssignmentOperation_(
        assignments, assignment, meta, "OPERATION_PARTIAL"
      );
      driverRegionV1_activateAssignment_(
        assignments, assignment, meta.actorUserId,
        driverRegionV1_operationDate_(meta), "OPERATION_PARTIAL",
        meta.operationId
      );
      driverRegionV1_ensureOperationEvents_(ss, meta);
      return {
        assignmentId: id,
        operationId: meta.operationId,
        status: "ACTIVE"
      };
    }, token);
  }, "تخصیص منطقه تأیید شد.", true);
}

function driverRegionApiV1_changePrimary(token, driverId, newRegionId, reason) {
  return driverRegionV1_api_(token, function (actor) {
    return driverRegionV1_withLock_(function (lockedActor) {
      driverRegionV1_requireSuperAdmin_(lockedActor);
      driverRegionV1_requirePermission_(lockedActor, "drivers.update");
      const ss = driverRegionV1_getSpreadsheet_();
      const driver = driverRegionV1_resolveDriver_(ss, driverId, true);
      const now = new Date();
      const safeReason = driverRegionV1_validateText_(
        reason, "REASON_INVALID", 1000
      );
      const region = driverRegionV1_requireActiveRegion_(ss, newRegionId);
      const previous = driverRegionV1_requireCurrentPrimary_(
        ss, driver.id, now
      );
      driverRegionV1_requireRegionAccess_(lockedActor, previous.RegionID);
      driverRegionV1_requireRegionAccess_(lockedActor, region.id);
      if (previous.RegionID === region.id) {
        driverRegionV1_fail_("PRIMARY_REGION_UNCHANGED");
      }
      const pending = driverRegionV1_findPendingPrimaryChange_(
        ss, driver.id, region.id, safeReason
      );
      if (pending) {
        driverRegionV1_ensureOperationEvents_(ss, pending.meta);
        return {
          assignmentId: driverRegionV1_value_(pending.row, "AssignmentID"),
          supersedesAssignmentId:
            driverRegionV1_value_(pending.row, "SupersedesAssignmentID"),
          operationId: pending.meta.operationId,
          status: "PENDING"
        };
      }
      driverRegionV1_assertNoPrimaryConflict_(
        ss, driver.id, now, previous.AssignmentID
      );
      driverRegionV1_assertDriverNotWorking_(ss, driver.id);
      driverRegionV1_assertNoActiveTrips_(ss, driver.id);
      const assignmentId = driverRegionV1_newUniqueId_(
        ss, "DriverRegionAssignments", "AssignmentID"
      );
      const meta = driverRegionV1_newOperation_(
        ss, lockedActor, "CHANGE_PRIMARY_REQUEST", safeReason, [{
          assignmentId: assignmentId,
          eventType: "PRIMARY_CHANGE_REQUESTED",
          previousStatus: "",
          newStatus: "PENDING"
        }]
      );
      const assignment = driverRegionV1_newAssignment_({
        assignmentId: assignmentId,
        driverId: driver.id,
        regionId: region.id,
        assignmentType: "PRIMARY",
        status: "PENDING",
        validFrom: now,
        createdBy: lockedActor.UserID,
        notes: driverRegionV1_addOperationMarker_(safeReason, meta),
        supersedesAssignmentId: previous.AssignmentID
      });
      driverRegionV1_appendAssignment_(
        ss, assignment, "OPERATION_PARTIAL", meta.operationId
      );
      driverRegionV1_ensureOperationEvents_(ss, meta);
      return {
        assignmentId: assignment.AssignmentID,
        supersedesAssignmentId: previous.AssignmentID,
        operationId: meta.operationId,
        status: "PENDING"
      };
    }, token);
  }, "درخواست تغییر منطقه اصلی ثبت شد.", true);
}

function driverRegionApiV1_addAuthorized(token, driverId, regionId, note) {
  return driverRegionV1_api_(token, function (actor) {
    return driverRegionV1_withLock_(function (lockedActor) {
      driverRegionV1_requirePermission_(lockedActor, "drivers.update");
      const ss = driverRegionV1_getSpreadsheet_();
      const driver = driverRegionV1_resolveDriver_(ss, driverId, true);
      const safeNote = driverRegionV1_validateText_(note, "NOTE_INVALID", 500);
      const now = new Date();
      const region = driverRegionV1_requireActiveRegion_(ss, regionId);
      const primary = driverRegionV1_requireCurrentPrimary_(
        ss, driver.id, now
      );
      driverRegionV1_requireRegionAccess_(lockedActor, primary.RegionID);
      driverRegionV1_requireRegionAccess_(lockedActor, region.id);
      if (primary.RegionID === region.id) {
        driverRegionV1_fail_("PRIMARY_REGION_CANNOT_BE_AUTHORIZED");
      }
      const request = driverRegionV1_findPendingRequest_(
        ss, driver.id, region.id, "AUTHORIZED", safeNote,
        "AUTHORIZED_REQUESTED"
      );
      if (request) {
        driverRegionV1_ensureOperationEvents_(ss, request.meta);
        return {
          assignmentId: driverRegionV1_value_(request.row, "AssignmentID"),
          operationId: request.meta.operationId,
          status: "PENDING"
        };
      }
      driverRegionV1_assertNoPendingPrimary_(ss, driver.id);
      driverRegionV1_assertNoOverlappingAuthorized_(
        ss, driver.id, region.id, now, null
      );
      const assignmentId = driverRegionV1_newUniqueId_(
        ss, "DriverRegionAssignments", "AssignmentID"
      );
      const meta = driverRegionV1_newOperation_(
        ss, lockedActor, "ADD_AUTHORIZED_REQUEST", safeNote, [{
          assignmentId: assignmentId,
          eventType: "AUTHORIZED_REQUESTED",
          previousStatus: "",
          newStatus: "PENDING"
        }]
      );
      const assignment = driverRegionV1_newAssignment_({
        assignmentId: assignmentId,
        driverId: driver.id,
        regionId: region.id,
        assignmentType: "AUTHORIZED",
        status: "PENDING",
        validFrom: now,
        createdBy: lockedActor.UserID,
        notes: driverRegionV1_addOperationMarker_(safeNote, meta)
      });
      driverRegionV1_appendAssignment_(
        ss, assignment, "OPERATION_PARTIAL", meta.operationId
      );
      driverRegionV1_ensureOperationEvents_(ss, meta);
      return {
        assignmentId: assignment.AssignmentID,
        operationId: meta.operationId,
        status: "PENDING"
      };
    }, token);
  }, "درخواست افزودن منطقه مجاز ثبت شد.", true);
}

function driverRegionApiV1_removeAuthorized(
  token, driverId, regionId, reason
) {
  return driverRegionV1_api_(token, function (actor) {
    return driverRegionV1_withLock_(function (lockedActor) {
      driverRegionV1_requirePermission_(lockedActor, "drivers.update");
      const ss = driverRegionV1_getSpreadsheet_();
      const driver = driverRegionV1_resolveDriver_(ss, driverId, true);
      const now = new Date();
      const primary = driverRegionV1_requireCurrentPrimary_(
        ss, driver.id, now
      );
      const region = driverRegionV1_requireActiveRegion_(ss, regionId);
      driverRegionV1_requireRegionAccess_(lockedActor, primary.RegionID);
      driverRegionV1_requireRegionAccess_(lockedActor, region.id);
      if (primary.RegionID === region.id) {
        driverRegionV1_fail_("PRIMARY_CANNOT_BE_REVOKED");
      }

      const assignments = driverRegionV1_readAssignments_(ss);
      const allMatches = assignments.rows.filter(function (row) {
        return driverRegionV1_value_(row, "DriverID") === driver.id &&
          driverRegionV1_value_(row, "RegionID") === region.id &&
          driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
            "AUTHORIZED";
      });
      const retry = allMatches.filter(function (row) {
        return !!driverRegionV1_findOperation_(
          row.values.Notes, "REMOVE_AUTHORIZED"
        );
      });
      if (retry.length > 1) {
        driverRegionV1_fail_("OPERATION_AMBIGUOUS");
      }
      if (retry.length === 1) {
        const meta = driverRegionV1_findOperation_(
          retry[0].values.Notes, "REMOVE_AUTHORIZED"
        );
        const status = driverRegionV1_status_(
          driverRegionV1_value_(retry[0], "Status")
        );
        if (status === "REVOKED") {
          driverRegionV1_revokeAssignment_(
            assignments, retry[0], meta, "OPERATION_PARTIAL"
          );
          driverRegionV1_ensureOperationEvents_(ss, meta);
          return {
            assignmentId: driverRegionV1_value_(retry[0], "AssignmentID"),
            operationId: meta.operationId,
            status: "REVOKED"
          };
        }
        if (status !== "ACTIVE" || meta.events.length !== 1 ||
          meta.events[0].eventType !== "AUTHORIZED_REVOKED") {
          driverRegionV1_fail_("OPERATION_AMBIGUOUS");
        }
        driverRegionV1_assertNoActiveTripsInRegion_(
          ss, driver.id, region.id
        );
        driverRegionV1_assertNoOnlineWorkInRegion_(
          ss, driver.id, region.id
        );
        const operationAssignment = retry[0];
        driverRegionV1_revokeAssignment_(
          assignments, operationAssignment, meta, "OPERATION_PARTIAL"
        );
        driverRegionV1_ensureOperationEvents_(ss, meta);
        return {
          assignmentId: driverRegionV1_value_(operationAssignment, "AssignmentID"),
          operationId: meta.operationId,
          status: "REVOKED"
        };
      }
      const matches = allMatches.filter(function (row) {
        return driverRegionV1_status_(driverRegionV1_value_(row, "Status")) ===
          "ACTIVE";
      });
      matches.forEach(function (row) {
        driverRegionV1_assertValidRange_(row.values);
      });
      const currentMatches = matches.filter(function (row) {
        return driverRegionV1_isCurrent_(row.values, now);
      });
      if (currentMatches.length !== 1) {
        driverRegionV1_fail_(
          currentMatches.length
            ? "ASSIGNMENT_AMBIGUOUS" : "AUTHORIZED_NOT_ACTIVE"
        );
      }

      driverRegionV1_assertNoActiveTripsInRegion_(
        ss, driver.id, region.id
      );
      driverRegionV1_assertNoOnlineWorkInRegion_(
        ss, driver.id, region.id
      );
      const safeReason = driverRegionV1_validateText_(
        reason, "REASON_INVALID", 1000
      );
      const assignment = currentMatches[0];
      const meta = driverRegionV1_newOperation_(
        ss, lockedActor, "REMOVE_AUTHORIZED", safeReason, [{
          assignmentId: driverRegionV1_value_(assignment, "AssignmentID"),
          eventType: "AUTHORIZED_REVOKED",
          previousStatus: "ACTIVE",
          newStatus: "REVOKED"
        }]
      );
      const marked = driverRegionV1_ensureAssignmentOperation_(
        assignments, assignment, meta, "OPERATION_PARTIAL"
      );
      driverRegionV1_revokeAssignment_(
        assignments, marked, meta, "OPERATION_PARTIAL"
      );
      driverRegionV1_ensureOperationEvents_(ss, meta);
      return {
        assignmentId: driverRegionV1_value_(marked, "AssignmentID"),
        operationId: meta.operationId,
        status: "REVOKED"
      };
    }, token);
  }, "منطقه مجاز راننده لغو شد.", true);
}

function driverRegionApiV1_getDriverRegions(token, driverId) {
  return driverRegionV1_api_(token, function (actor) {
    const ss = driverRegionV1_getSpreadsheet_();
    const driver = driverRegionV1_resolveDriver_(ss, driverId, false);
    const isOwner = String(driver.UserID) === String(actor.UserID);
    if (isOwner) {
      driverRegionV1_requirePermission_(actor, "self.profile");
      authzV1_requireOwnership_(actor, "DRIVER_PROFILE", driver.id);
    } else {
      driverRegionV1_requirePermission_(actor, "drivers.view");
      const primary = driverRegionV1_requireCurrentPrimary_(
        ss, driver.id, new Date()
      );
      driverRegionV1_requireRegionAccess_(actor, primary.RegionID);
    }

    const assignments = driverRegionV1_readAssignments_(ss);
    const history = assignments.rows.filter(function (row) {
      return driverRegionV1_value_(row, "DriverID") === driver.id;
    }).filter(function (row) {
      return isOwner || actor.IsSuperAdmin ||
        actor.RegionIDs.indexOf(
          driverRegionV1_value_(row, "RegionID")
        ) >= 0;
    }).map(driverRegionV1_publicAssignment_);

    return { driverId: driver.id, assignments: history };
  }, "اطلاعات مناطق راننده دریافت شد.");
}

function driverRegionApiV1_listDrivers(token, regionId) {
  return driverRegionV1_api_(token, function (actor) {
    driverRegionV1_requirePermission_(actor, "drivers.view");
    const ss = driverRegionV1_getSpreadsheet_();
    const region = driverRegionV1_requireActiveRegion_(ss, regionId);
    driverRegionV1_requireRegionAccess_(actor, region.id);
    const now = new Date();
    const assignments = driverRegionV1_readAssignments_(ss);
    const validByDriver = Object.create(null);
    const seenPairs = Object.create(null);

    assignments.rows.forEach(function (row) {
      const values = row.values;
      if (
        driverRegionV1_value_(row, "RegionID") !== region.id ||
        driverRegionV1_status_(values.Status) !== "ACTIVE"
      ) {
        return;
      }
      const type = driverRegionV1_status_(values.AssignmentType);
      if (type !== "PRIMARY" && type !== "AUTHORIZED") {
        return;
      }
      driverRegionV1_assertValidRange_(values);
      if (!driverRegionV1_isCurrent_(values, now)) {
        return;
      }
      const driverId = driverRegionV1_value_(row, "DriverID");
      const driver = driverRegionV1_resolveDriver_(ss, driverId, true);
      const primary = driverRegionV1_requireCurrentPrimary_(
        ss, driver.id, now
      );
      if (type === "PRIMARY" && primary.AssignmentID !==
        driverRegionV1_value_(row, "AssignmentID")) {
        driverRegionV1_fail_("ASSIGNMENT_AMBIGUOUS");
      }
      const key = driver.id;
      if (seenPairs[key]) {
        driverRegionV1_fail_("ASSIGNMENT_AMBIGUOUS");
      }
      seenPairs[key] = true;
      if (!validByDriver[key]) {
        validByDriver[key] = {
          driverId: key,
          profileStatus: driver.ProfileStatus,
          membershipTypes: []
        };
      }
      if (validByDriver[key].membershipTypes.indexOf(type) < 0) {
        validByDriver[key].membershipTypes.push(type);
      }
    });

    return {
      regionId: region.id,
      drivers: Object.keys(validByDriver).sort().map(function (key) {
        return validByDriver[key];
      })
    };
  }, "فهرست رانندگان منطقه دریافت شد.");
}

function driverRegionV1_api_(token, action, successMessage, authenticateUnderLock) {
  try {
    const actor = authenticateUnderLock ? null : authzV1_requireActor_(token);
    const data = action(actor, token);
    return {
      success: true,
      code: "OK",
      message: successMessage,
      data: data
    };
  } catch (error) {
    const code = driverRegionV1_errorCode_(error);
    const publicCode = code || "INTERNAL_ERROR";
    return {
      success: false,
      code: publicCode,
      message: driverRegionV1_message_(publicCode),
      data: driverRegionV1_publicErrorData_(error)
    };
  }
}

function driverRegionV1_publicErrorData_(error) {
  if (!error) {
    return null;
  }
  const data = {};
  if (error.operationId) {
    data.operationId = String(error.operationId);
  }
  const context = error.reviewContext;
  if (context && typeof context === "object") {
    ["assignmentId", "eventId", "issue"].forEach(function (key) {
      if (typeof context[key] === "string" && context[key].length <= 256) {
        data[key] = context[key];
      }
    });
  }
  return Object.keys(data).length ? data : null;
}

function driverRegionV1_errorCode_(error) {
  if (error && error.driverRegionCode) {
    return error.driverRegionCode;
  }
  const message = error && String(error.message || "");
  if (message.indexOf("AUTHZ_") === 0) {
    const authzCode = message.substring(6);
    if (authzCode === "PERMISSION_DENIED") {
      return "PERMISSION_DENIED";
    }
    if (
      authzCode.indexOf("REGION_") === 0 ||
      authzCode === "SCHEMA_INVALID"
    ) {
      return authzCode;
    }
    return "AUTHENTICATION_FAILED";
  }
  if (message === "نشست معتبر نیست یا منقضی شده است.") {
    return "AUTHENTICATION_FAILED";
  }
  if (message.indexOf("DRIVER_REGION_") === 0) {
    return message.substring("DRIVER_REGION_".length);
  }
  return null;
}

function driverRegionV1_message_(code) {
  const messages = {
    AUTHENTICATION_FAILED: "نشست معتبر نیست یا منقضی شده است.",
    PERMISSION_DENIED: "اجازه انجام این عملیات را ندارید.",
    SCHEMA_INVALID: "ساختار پایگاه داده کامل یا معتبر نیست.",
    REGION_INVALID: "شناسه منطقه معتبر نیست.",
    REGION_UNKNOWN: "منطقه موردنظر یافت نشد.",
    REGION_INACTIVE: "منطقه فعال نیست.",
    REGION_STATUS_INVALID: "وضعیت منطقه نامعتبر است؛ عملیات متوقف شد.",
    REGION_ACCESS_DENIED: "به این منطقه دسترسی ندارید.",
    LOCK_TIMEOUT: "عملیات به دلیل هم‌زمانی انجام نشد؛ دوباره تلاش کنید.",
    DRIVER_ID_INVALID: "شناسه راننده معتبر نیست.",
    REGION_ID_INVALID: "شناسه منطقه معتبر نیست.",
    ASSIGNMENT_ID_INVALID: "شناسه تخصیص معتبر نیست.",
    ASSIGNMENT_NOT_FOUND: "تخصیص موردنظر یافت نشد.",
    ASSIGNMENT_NOT_PENDING: "تخصیص در انتظار تأیید نیست.",
    ASSIGNMENT_TYPE_INVALID: "نوع تخصیص معتبر نیست.",
    ASSIGNMENT_AMBIGUOUS: "وضعیت تخصیص مبهم است و نیاز به بررسی دارد.",
    ASSIGNMENT_CONFLICT: "تخصیص با وضعیت فعلی راننده تداخل دارد.",
    ASSIGNMENT_STATE_INVALID: "اطلاعات تخصیص معتبر نیست و نیاز به بررسی دارد.",
    DRIVER_NOT_FOUND: "راننده موردنظر یافت نشد.",
    DRIVER_LINK_INVALID: "ارتباط حساب کاربری و پروفایل راننده معتبر نیست.",
    DRIVER_INACTIVE: "پروفایل راننده فعال نیست.",
    DRIVER_USER_INACTIVE: "حساب کاربری راننده فعال نیست.",
    DRIVER_ONLINE: "راننده آنلاین است و این عملیات مجاز نیست.",
    DRIVER_HAS_ACTIVE_TRIP: "راننده سفر فعالی دارد و این عملیات مجاز نیست.",
    PRIMARY_NOT_FOUND: "منطقه اصلی فعال راننده یافت نشد.",
    PRIMARY_ASSIGNMENT_CHANGED: "منطقه اصلی راننده تغییر کرده است؛ دوباره بررسی کنید.",
    PRIMARY_REGION_UNCHANGED: "منطقه جدید با منطقه اصلی فعلی یکسان است.",
    PRIMARY_REGION_CANNOT_BE_AUTHORIZED: "منطقه اصلی را نمی‌توان دوباره مجاز کرد.",
    PRIMARY_CANNOT_BE_REVOKED: "منطقه اصلی با این عملیات قابل لغو نیست.",
    PRIMARY_CHANGE_FORBIDDEN: "تغییر منطقه اصلی فقط برای مدیر کل مجاز است.",
    AUTHORIZED_NOT_ACTIVE: "منطقه مجاز فعال برای لغو یافت نشد.",
    NOTE_INVALID: "یادداشت خالی یا نامعتبر است.",
    REASON_INVALID: "دلیل خالی یا نامعتبر است.",
    WRITE_FAILED: "ثبت تغییر در پایگاه داده انجام نشد.",
    OPERATION_PARTIAL: "عملیات به‌طور کامل ثبت نشد؛ وضعیت نیاز به بررسی مدیریتی دارد.",
    PRIMARY_CHANGE_PARTIAL: "تغییر منطقه اصلی ناقص ماند؛ وضعیت نیاز به بررسی مدیریتی دارد.",
    OPERATION_INCOMPLETE: "عملیات قبلی ناقص است؛ شناسه عملیات را برای پیگیری نگه دارید.",
    OPERATION_AMBIGUOUS: "وضعیت عملیات مبهم است؛ از تکرار خودکار خودداری کنید.",
    INTERNAL_ERROR: "خطای داخلی رخ داد؛ عملیات تکمیل نشد.",
    ID_GENERATION_FAILED: "شناسه یکتای عملیات تولید نشد؛ عملیات متوقف شد."
  };
  return messages[code] || "عملیات با خطا متوقف شد.";
}

function driverRegionV1_fail_(code, operationId, reviewContext) {
  const error = new Error("DRIVER_REGION_" + code);
  error.driverRegionCode = code;
  if (operationId) {
    error.operationId = operationId;
  }
  if (reviewContext) {
    error.reviewContext = reviewContext;
  }
  throw error;
}

function driverRegionV1_withLock_(action, token) {
  const ss = driverRegionV1_getSpreadsheet_();
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (error) {
    driverRegionV1_fail_("LOCK_TIMEOUT");
  }
  try {
    const fresh = driverRegionV1_buildFreshActorUnderLock_(ss, token);
    const now = new Date();
    ss.getSheetByName("AuthSessions").getRange(
      fresh.session.rowNumber,
      fresh.session.headerMap.LastActivityAt + 1
    ).setValue(now);
    return action(fresh.actor);
  } finally {
    lock.releaseLock();
  }
}

function driverRegionV1_getSpreadsheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    driverRegionV1_fail_("SCHEMA_INVALID");
  }
  return ss;
}

function driverRegionV1_readActiveSession_(ss, token, updateExpiredStatus) {
  const authSessions = ss.getSheetByName("AuthSessions");
  if (!authSessions) {
    authzV1_fail_("SCHEMA_INVALID");
  }
  const tokenText = authV2_validateTokenShape_(token);
  if (!tokenText) {
    authzV1_fail_("SESSION_INVALID");
  }
  const sessionTable = authV2_readTable_(
    authSessions, AUTH_V2_SCHEMAS.AuthSessions
  );
  const tokenHash = authV2_hashToken_(tokenText);
  const sessionMatches = sessionTable.rows.filter(function (row) {
    return authV2_constantTimeEqual_(
      String(row.values[sessionTable.headerMap.TokenHash] || ""),
      tokenHash
    );
  });
  if (sessionMatches.length !== 1) {
    authzV1_fail_("SESSION_INVALID");
  }
  const session = authV2_sessionObject_(
    sessionMatches[0], sessionTable.headerMap
  );
  const nowMs = new Date().getTime();
  const expiresAtMs = session.expiresAt.getTime();
  const lastActivityMs = session.lastActivityAt.getTime();
  if (
    session.status !== "ACTIVE" ||
    !Number.isFinite(expiresAtMs) ||
    !Number.isFinite(lastActivityMs) ||
    expiresAtMs <= nowMs ||
    lastActivityMs + AUTH_V2_CONFIG.SESSION_IDLE_MILLISECONDS <= nowMs
  ) {
    if (updateExpiredStatus && session.status === "ACTIVE") {
      authV2_setSessionStatus_(
        authSessions, session, "EXPIRED", new Date()
      );
    }
    authzV1_fail_("SESSION_INVALID");
  }
  return session;
}

function driverRegionV1_buildFreshActorUnderLock_(ss, token) {
  const session = driverRegionV1_readActiveSession_(ss, token, true);
  const userId = String(session.userId || "").trim();
  if (!userId) {
    authzV1_fail_("SESSION_INVALID");
  }

  const users = authzV1_readTable_(
    ss, "Users", ["UserID", "FullName", "Mobile", "Status"]
  );
  const userMatches = users.rows.filter(function (row) {
    return authzV1_value_(row, users.headerMap, "UserID") === userId;
  });
  if (userMatches.length !== 1) {
    authV2_setSessionStatus_(
      ss.getSheetByName("AuthSessions"),
      session,
      "REVOKED",
      new Date()
    );
    authzV1_fail_("SESSION_INVALID");
  }
  const user = userMatches[0];
  if (authzV1_status_(
    authzV1_value_(user, users.headerMap, "Status")
  ) !== "ACTIVE") {
    authV2_setSessionStatus_(
      ss.getSheetByName("AuthSessions"),
      session,
      "REVOKED",
      new Date()
    );
    authzV1_fail_("SESSION_INVALID");
  }

  const roles = authzV1_readTable_(
    ss, "Roles", ["RoleID", "RoleCode", "RoleName", "Description", "Status"]
  );
  const userRoles = authzV1_readTable_(
    ss, "UserRoles",
    ["ID", "UserID", "RoleID", "RegionID", "AssignedAt", "Status"]
  );
  const rolePermissions = authzV1_readTable_(
    ss, "RolePermissions", ["ID", "RoleID", "PermissionID", "AssignedAt"]
  );
  const permissions = authzV1_readTable_(
    ss, "Permissions",
    ["PermissionID", "PermissionCode", "PermissionName", "Module", "Description"]
  );
  const regions = authzV1_readTable_(
    ss, "Regions", [
      "RegionID", "RegionCode", "RegionName", "Description",
      "DisplayColor", "Status", "CreatedAt", "UpdatedAt"
    ]
  );
  const regionManagers = authzV1_readTable_(
    ss, "RegionManagers",
    ["ID", "RegionID", "UserID", "IsPrimary", "Status", "AssignedAt"]
  );

  const rolesById = Object.create(null);
  const roleCodes = Object.create(null);
  roles.rows.forEach(function (row) {
    if (authzV1_isBlankRow_(row)) {
      return;
    }
    const roleId = authzV1_value_(row, roles.headerMap, "RoleID");
    const roleCode = authzV1_value_(row, roles.headerMap, "RoleCode")
      .toUpperCase();
    const status = authzV1_status_(
      authzV1_value_(row, roles.headerMap, "Status")
    );
    if (!roleId || !roleCode || !status ||
      rolesById[roleId] || roleCodes[roleCode]) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    rolesById[roleId] = { code: roleCode, active: status === "ACTIVE" };
    roleCodes[roleCode] = roleId;
  });

  const activeAssignments = [];
  const activeRoleIds = Object.create(null);
  const roleAssignmentIds = Object.create(null);
  const roleAssignmentKeys = Object.create(null);
  userRoles.rows.forEach(function (row) {
    if (
      authzV1_value_(row, userRoles.headerMap, "UserID") !== userId ||
      authzV1_status_(
        authzV1_value_(row, userRoles.headerMap, "Status")
      ) !== "ACTIVE"
    ) {
      return;
    }
    const assignmentId = authzV1_value_(row, userRoles.headerMap, "ID");
    const roleId = authzV1_value_(row, userRoles.headerMap, "RoleID");
    const regionId = authzV1_value_(row, userRoles.headerMap, "RegionID");
    const role = rolesById[roleId];
    if (!assignmentId || !roleId || !role ||
      roleAssignmentIds[assignmentId]) {
      authzV1_fail_("ROLE_ASSIGNMENT_INVALID");
    }
    roleAssignmentIds[assignmentId] = true;
    if (!role.active) {
      return;
    }
    const key = roleId + "|" + regionId;
    if (roleAssignmentKeys[key]) {
      authzV1_fail_("ROLE_ASSIGNMENT_INVALID");
    }
    roleAssignmentKeys[key] = true;
    activeAssignments.push({
      roleId: roleId,
      roleCode: role.code,
      regionId: regionId
    });
    activeRoleIds[roleId] = true;
  });

  const managerRegionsFromRoles = Object.create(null);
  activeAssignments.forEach(function (assignment) {
    if (assignment.roleCode === "REGION_MANAGER" && assignment.regionId) {
      managerRegionsFromRoles[assignment.regionId] = true;
    }
  });
  const managerRegionsFromSheet = Object.create(null);
  const managerAssignmentIds = Object.create(null);
  const managerRegionIds = Object.create(null);
  regionManagers.rows.forEach(function (row) {
    if (
      authzV1_value_(row, regionManagers.headerMap, "UserID") !== userId ||
      authzV1_status_(
        authzV1_value_(row, regionManagers.headerMap, "Status")
      ) !== "ACTIVE"
    ) {
      return;
    }
    const assignmentId = authzV1_value_(row, regionManagers.headerMap, "ID");
    const regionId = authzV1_value_(row, regionManagers.headerMap, "RegionID");
    if (!assignmentId || !regionId ||
      managerAssignmentIds[assignmentId] || managerRegionIds[regionId]) {
      authzV1_fail_("REGION_ASSIGNMENT_CONFLICT");
    }
    managerAssignmentIds[assignmentId] = true;
    managerRegionIds[regionId] = true;
    managerRegionsFromSheet[regionId] = true;
  });
  if (!authzV1_sameKeys_(managerRegionsFromRoles, managerRegionsFromSheet)) {
    authzV1_fail_("REGION_ASSIGNMENT_CONFLICT");
  }

  const activeRegions = Object.create(null);
  regions.rows.forEach(function (row) {
    if (authzV1_isBlankRow_(row)) {
      return;
    }
    const regionId = authzV1_value_(row, regions.headerMap, "RegionID");
    const status = authzV1_status_(
      authzV1_value_(row, regions.headerMap, "Status")
    );
    if (!regionId || !status ||
      Object.prototype.hasOwnProperty.call(activeRegions, regionId)) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    activeRegions[regionId] = status === "ACTIVE";
  });

  const permissionById = Object.create(null);
  const permissionCodes = Object.create(null);
  const hasPermissionStatus = permissions.headerMap.Status !== undefined;
  permissions.rows.forEach(function (row) {
    if (authzV1_isBlankRow_(row)) {
      return;
    }
    const permissionId = authzV1_value_(
      row, permissions.headerMap, "PermissionID"
    );
    const permissionCode = authzV1_value_(
      row, permissions.headerMap, "PermissionCode"
    );
    const status = hasPermissionStatus
      ? authzV1_status_(authzV1_value_(row, permissions.headerMap, "Status"))
      : "ACTIVE";
    if (!permissionId || !permissionCode || !status ||
      Object.prototype.hasOwnProperty.call(permissionById, permissionId) ||
      Object.prototype.hasOwnProperty.call(permissionCodes, permissionCode)) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    permissionById[permissionId] = {
      code: permissionCode,
      active: status === "ACTIVE"
    };
    permissionCodes[permissionCode] = true;
  });

  const regionIdSet = Object.create(null);
  const roleIdList = Object.keys(activeRoleIds);
  activeAssignments.forEach(function (assignment) {
    if (
      assignment.regionId &&
      activeRegions[assignment.regionId] === true
    ) {
      regionIdSet[assignment.regionId] = true;
    }
  });
  const hasRolePermissionStatus =
    rolePermissions.headerMap.Status !== undefined;
  const grantedPermissionCodes = Object.create(null);
  const seenRolePermissionIds = Object.create(null);
  rolePermissions.rows.forEach(function (row) {
    if (authzV1_isBlankRow_(row) ||
      !activeRoleIds[authzV1_value_(row, rolePermissions.headerMap, "RoleID")]) {
      return;
    }
    if (
      hasRolePermissionStatus &&
      authzV1_status_(
        authzV1_value_(row, rolePermissions.headerMap, "Status")
      ) !== "ACTIVE"
    ) {
      return;
    }
    const rolePermissionId = authzV1_value_(
      row, rolePermissions.headerMap, "ID"
    );
    const permissionId = authzV1_value_(
      row, rolePermissions.headerMap, "PermissionID"
    );
    if (!rolePermissionId || !permissionId ||
      seenRolePermissionIds[rolePermissionId]) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    seenRolePermissionIds[rolePermissionId] = true;
    const permission = permissionById[permissionId];
    if (permission && permission.active) {
      grantedPermissionCodes[permission.code] = true;
    }
  });

  const actor = {
    UserID: userId,
    FullName: authzV1_value_(user, users.headerMap, "FullName"),
    Mobile: authzV1_value_(user, users.headerMap, "Mobile"),
    Status: "ACTIVE",
    RoleIDs: Object.freeze(roleIdList),
    PermissionCodes: Object.freeze(Object.keys(grantedPermissionCodes)),
    RegionIDs: Object.freeze(Object.keys(regionIdSet)),
    IsSuperAdmin: roleIdList.some(function (roleId) {
      return rolesById[roleId].code === "SUPER_ADMIN";
    })
  };
  Object.defineProperty(actor, AUTHZ_V1_ACTOR_BRAND_, {
    value: true,
    enumerable: false,
    writable: false,
    configurable: false
  });
  return {
    actor: Object.freeze(actor),
    session: session
  };
}

function driverRegionV1_requirePermission_(actor, permissionCode) {
  authzV1_requirePermission_(actor, permissionCode);
}

function driverRegionV1_requireRegionAccess_(actor, regionId) {
  authzV1_requireRegionAccess_(actor, regionId);
}

function driverRegionV1_requireSuperAdmin_(actor) {
  if (!actor || actor.IsSuperAdmin !== true) {
    driverRegionV1_fail_("PRIMARY_CHANGE_FORBIDDEN");
  }
}

function driverRegionV1_validateId_(value, code) {
  if (
    typeof value !== "string" ||
    value.trim().length < 1 ||
    value.trim().length > 128 ||
    !/^[A-Za-z0-9._:-]+$/.test(value.trim())
  ) {
    driverRegionV1_fail_(code);
  }
  return value.trim();
}

function driverRegionV1_optionalId_(value) {
  if (value === "" || value === null || value === undefined) {
    return "";
  }
  return driverRegionV1_validateId_(value, "ASSIGNMENT_ID_INVALID");
}

function driverRegionV1_validateText_(value, code, maxLength) {
  if (typeof value !== "string") {
    driverRegionV1_fail_(code);
  }
  const text = value.trim();
  if (
    !text ||
    text.length > maxLength ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text) ||
    /^[=+\-@]/.test(text) ||
    /\[\[DR1OP:/i.test(text)
  ) {
    driverRegionV1_fail_(code);
  }
  return text;
}

function driverRegionV1_status_(value) {
  return String(value === null || value === undefined ? "" : value)
    .trim()
    .toUpperCase();
}

function driverRegionV1_readTable_(ss, sheetName, requiredHeaders) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 1) {
    driverRegionV1_fail_("SCHEMA_INVALID");
  }
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0].map(function (value) {
      return String(value).trim();
    });
  const headerMap = Object.create(null);
  headers.forEach(function (header, index) {
    if (!header || Object.prototype.hasOwnProperty.call(headerMap, header)) {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }
    headerMap[header] = index;
  });
  requiredHeaders.forEach(function (header) {
    if (!Object.prototype.hasOwnProperty.call(headerMap, header)) {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }
  });
  const values = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues()
    : [];
  return {
    sheet: sheet,
    headers: headers,
    headerMap: headerMap,
    rows: values.map(function (row, index) {
      const object = Object.create(null);
      headers.forEach(function (header, column) {
        object[header] = row[column];
      });
      return {
        rowNumber: index + 2,
        values: object
      };
    })
  };
}

function driverRegionV1_readAssignments_(ss) {
  return driverRegionV1_readTable_(
    ss, "DriverRegionAssignments",
    DRIVER_REGION_V1_CONFIG.ASSIGNMENT_HEADERS
  );
}

function driverRegionV1_readProfiles_(ss) {
  return driverRegionV1_readTable_(
    ss, "DriverProfiles",
    ["DriverID", "UserID", "ProfileStatus"]
  );
}

function driverRegionV1_value_(row, column) {
  return String(
    row.values[column] === null || row.values[column] === undefined
      ? ""
      : row.values[column]
  ).trim();
}

function driverRegionV1_findUnique_(table, column, value, notFoundCode) {
  const matches = table.rows.filter(function (row) {
    return driverRegionV1_value_(row, column) === value;
  });
  if (matches.length !== 1) {
    driverRegionV1_fail_(matches.length ? "SCHEMA_INVALID" : notFoundCode);
  }
  return matches[0];
}

function driverRegionV1_findActiveUser_(ss, userId) {
  const id = String(userId === null || userId === undefined ? "" : userId).trim();
  if (!id) {
    return null;
  }
  const users = driverRegionV1_readTable_(ss, "Users", ["UserID", "Status"]);
  const matches = users.rows.filter(function (row) {
    return driverRegionV1_value_(row, "UserID") === id;
  });
  return matches.length === 1 &&
    driverRegionV1_status_(matches[0].values.Status) === "ACTIVE"
    ? matches[0] : null;
}

function driverRegionV1_resolveDriver_(ss, driverId, requireActive) {
  const id = driverRegionV1_validateId_(driverId, "DRIVER_ID_INVALID");
  const profiles = driverRegionV1_readProfiles_(ss);
  const profile = driverRegionV1_findUnique_(
    profiles, "DriverID", id, "DRIVER_NOT_FOUND"
  );
  const userId = driverRegionV1_value_(profile, "UserID");
  if (!userId) {
    driverRegionV1_fail_("DRIVER_LINK_INVALID");
  }
  const linkedProfiles = profiles.rows.filter(function (row) {
    return driverRegionV1_value_(row, "UserID") === userId;
  });
  if (linkedProfiles.length !== 1) {
    driverRegionV1_fail_("DRIVER_LINK_INVALID");
  }
  if (!driverRegionV1_findActiveUser_(ss, userId)) {
    driverRegionV1_fail_("DRIVER_USER_INACTIVE");
  }
  if (
    requireActive &&
    driverRegionV1_status_(profile.values.ProfileStatus) !== "ACTIVE"
  ) {
    driverRegionV1_fail_("DRIVER_INACTIVE");
  }
  return {
    id: id,
    UserID: userId,
    ProfileStatus: driverRegionV1_status_(profile.values.ProfileStatus)
  };
}

function driverRegionV1_requireActiveRegion_(ss, regionId) {
  const id = driverRegionV1_validateId_(regionId, "REGION_ID_INVALID");
  const regions = driverRegionV1_readTable_(
    ss, "Regions", ["RegionID", "Status"]
  );
  const matches = regions.rows.filter(function (row) {
    return driverRegionV1_value_(row, "RegionID") === id;
  });
  if (matches.length !== 1) {
    driverRegionV1_fail_(matches.length ? "SCHEMA_INVALID" : "REGION_UNKNOWN");
  }
  const status = driverRegionV1_status_(matches[0].values.Status);
  if (status === "INACTIVE") {
    driverRegionV1_fail_("REGION_INACTIVE");
  }
  if (status !== "ACTIVE") {
    driverRegionV1_fail_("REGION_STATUS_INVALID");
  }
  return { id: id, status: status };
}

function driverRegionV1_asSheetDate_(value) {
  return value instanceof Date && !isNaN(value.getTime())
    ? value : null;
}

function driverRegionV1_isCurrent_(values, now) {
  const from = driverRegionV1_asSheetDate_(values.ValidFrom);
  const toIsEmpty = values.ValidTo === "" ||
    values.ValidTo === null || values.ValidTo === undefined;
  const to = toIsEmpty ? null : driverRegionV1_asSheetDate_(values.ValidTo);
  if (!from || (!toIsEmpty && !to) || (to && from.getTime() >= to.getTime())) {
    return false;
  }
  return from.getTime() <= now.getTime() &&
    (!to || now.getTime() < to.getTime());
}

function driverRegionV1_assertValidRange_(values) {
  const from = driverRegionV1_asSheetDate_(values.ValidFrom);
  const emptyTo = values.ValidTo === "" ||
    values.ValidTo === null || values.ValidTo === undefined;
  const to = emptyTo ? null : driverRegionV1_asSheetDate_(values.ValidTo);
  if (!from || (!emptyTo && !to) || (to && from.getTime() >= to.getTime())) {
    driverRegionV1_fail_("ASSIGNMENT_STATE_INVALID");
  }
  return { from: from, to: to };
}

function driverRegionV1_requireCurrentPrimary_(ss, driverId, now) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const rows = assignments.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
        "PRIMARY" &&
      driverRegionV1_status_(driverRegionV1_value_(row, "Status")) === "ACTIVE";
  });
  const valid = rows.filter(function (row) {
    driverRegionV1_assertValidRange_(row.values);
    driverRegionV1_resolveDriver_(ss, driverId, true);
    driverRegionV1_requireActiveRegion_(ss, row.values.RegionID);
    return driverRegionV1_isCurrent_(row.values, now);
  });
  if (valid.length !== 1) {
    driverRegionV1_fail_(valid.length ? "ASSIGNMENT_AMBIGUOUS" : "PRIMARY_NOT_FOUND");
  }
  return {
    AssignmentID: driverRegionV1_value_(valid[0], "AssignmentID"),
    DriverID: driverId,
    RegionID: driverRegionV1_value_(valid[0], "RegionID"),
    AssignmentType: "PRIMARY",
    Status: "ACTIVE",
    row: valid[0]
  };
}

function driverRegionV1_requireDriverMembershipInRegion_(
  ss, driverId, regionId, now
) {
  const driver = driverRegionV1_resolveDriver_(ss, driverId, true);
  const region = driverRegionV1_requireActiveRegion_(ss, regionId);
  const effectiveAt = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(effectiveAt.getTime())) {
    driverRegionV1_fail_("WORK_DATE_INVALID");
  }
  driverRegionV1_assertExactlyOneValidActivePrimary_(
    ss, driver.id, effectiveAt
  );
  const assignments = driverRegionV1_readAssignments_(ss);
  const matches = assignments.rows.filter(function (row) {
    const type = driverRegionV1_status_(row.values.AssignmentType);
    if (
      driverRegionV1_value_(row, "DriverID") !== driver.id ||
      driverRegionV1_value_(row, "RegionID") !== region.id ||
      driverRegionV1_status_(row.values.Status) !== "ACTIVE" ||
      (type !== "PRIMARY" && type !== "AUTHORIZED")
    ) {
      return false;
    }
    driverRegionV1_assertValidRange_(row.values);
    return driverRegionV1_isCurrent_(row.values, effectiveAt);
  });
  if (matches.length !== 1) {
    driverRegionV1_fail_(
      matches.length ? "ASSIGNMENT_AMBIGUOUS" : "REGION_ACCESS_DENIED"
    );
  }
  return {
    driverId: driver.id,
    regionId: region.id,
    assignmentId: driverRegionV1_value_(matches[0], "AssignmentID"),
    assignmentType: driverRegionV1_status_(matches[0].values.AssignmentType)
  };
}

function driverRegionV1_resumePrimaryChange_(
  ss, assignments, assignment, actor, reason, now
) {
  driverRegionV1_requireSuperAdmin_(actor);
  const driverId = driverRegionV1_value_(assignment, "DriverID");
  const assignmentId = driverRegionV1_value_(assignment, "AssignmentID");
  const previousId = driverRegionV1_validateId_(
    String(assignment.values.SupersedesAssignmentID),
    "ASSIGNMENT_ID_INVALID"
  );
  const driver = driverRegionV1_resolveDriver_(ss, driverId, true);
  const region = driverRegionV1_requireActiveRegion_(
    ss, assignment.values.RegionID
  );
  const previous = driverRegionV1_findUnique_(
    assignments, "AssignmentID", previousId, "ASSIGNMENT_NOT_FOUND"
  );
  if (
    driverRegionV1_value_(previous, "DriverID") !== driverId ||
    driverRegionV1_status_(driverRegionV1_value_(previous, "AssignmentType")) !==
      "PRIMARY"
  ) {
    driverRegionV1_fail_("PRIMARY_ASSIGNMENT_CHANGED");
  }
  driverRegionV1_requireRegionAccess_(
    actor, driverRegionV1_value_(previous, "RegionID")
  );
  driverRegionV1_requireRegionAccess_(actor, region.id);
  if (driverRegionV1_value_(previous, "RegionID") === region.id) {
    driverRegionV1_fail_("PRIMARY_REGION_UNCHANGED");
  }

  const targetOperation = driverRegionV1_findOperation_(
    assignment.values.Notes, "APPROVE_PRIMARY_CHANGE"
  );
  const previousOperation = driverRegionV1_findOperation_(
    previous.values.Notes, "APPROVE_PRIMARY_CHANGE"
  );
  if (
    targetOperation && previousOperation &&
    !driverRegionV1_operationEqual_(targetOperation, previousOperation)
  ) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS");
  }
  let operation = targetOperation || previousOperation;
  const requestOperation = driverRegionV1_findOperation_(
    assignment.values.Notes, "CHANGE_PRIMARY_REQUEST"
  );
  if (
    !requestOperation ||
    requestOperation.events.length !== 1 ||
    requestOperation.events[0].assignmentId !== assignmentId ||
    requestOperation.events[0].eventType !== "PRIMARY_CHANGE_REQUESTED" ||
    !requestOperation.approvalOperationId
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operation && operation.operationId, {
        assignmentId: assignmentId,
        issue: "PRIMARY_CHANGE_REQUEST_MARKER_INVALID"
      }
    );
  }
  driverRegionV1_ensureOperationEvents_(ss, requestOperation);
  driverRegionV1_assertPrimaryChangeReservation_(
    ss, requestOperation, assignmentId
  );
  if (!operation) {
    operation = driverRegionV1_findOperationInEvents_(
      ss, requestOperation.approvalOperationId
    );
  }
  const targetStatus = driverRegionV1_status_(
    driverRegionV1_value_(assignment, "Status")
  );
  const previousStatus = driverRegionV1_status_(
    driverRegionV1_value_(previous, "Status")
  );
  if (!operation) {
    if (targetStatus !== "PENDING" || previousStatus !== "ACTIVE") {
      driverRegionV1_fail_("OPERATION_AMBIGUOUS");
    }
    const currentPrimary = driverRegionV1_requireCurrentPrimary_(
      ss, driver.id, now
    );
    if (currentPrimary.AssignmentID !== previousId) {
      driverRegionV1_fail_("PRIMARY_ASSIGNMENT_CHANGED");
    }
    driverRegionV1_assertNoOtherPrimary_(
      assignments, driverId, [assignmentId, previousId]
    );
    driverRegionV1_assertDriverNotWorking_(ss, driverId);
    driverRegionV1_assertNoActiveTrips_(ss, driverId);
    const safeReason = driverRegionV1_validateText_(
      reason, "REASON_INVALID", 1000
    );
    operation = driverRegionV1_newOperation_(
      ss, actor, "APPROVE_PRIMARY_CHANGE", safeReason, [
        {
          assignmentId: assignmentId,
          eventType: "PRIMARY_CHANGE_PREPARED",
          previousStatus: "PENDING",
          newStatus: "PENDING"
        },
        {
          assignmentId: previousId,
          eventType: "PRIMARY_ENDED",
          previousStatus: "ACTIVE",
          newStatus: "ENDED"
        },
        {
          assignmentId: assignmentId,
          eventType: "PRIMARY_CHANGE_APPROVED",
          previousStatus: "PENDING",
          newStatus: "ACTIVE"
        }
      ],
      requestOperation.approvalOperationId,
      requestOperation.actorUserId
    );
  } else if (
    operation.kind !== "APPROVE_PRIMARY_CHANGE" ||
    operation.operationId !== requestOperation.approvalOperationId ||
    operation.initiatingActorUserId !== requestOperation.actorUserId ||
    operation.events.length !== 3 ||
    operation.events[0].assignmentId !== assignmentId ||
    operation.events[0].eventType !== "PRIMARY_CHANGE_PREPARED" ||
    operation.events[0].previousStatus !== "PENDING" ||
    operation.events[0].newStatus !== "PENDING" ||
    operation.events[1].assignmentId !== previousId ||
    operation.events[1].eventType !== "PRIMARY_ENDED" ||
    operation.events[1].previousStatus !== "ACTIVE" ||
    operation.events[1].newStatus !== "ENDED" ||
    operation.events[2].assignmentId !== assignmentId ||
    operation.events[2].eventType !== "PRIMARY_CHANGE_APPROVED" ||
    operation.events[2].previousStatus !== "PENDING" ||
    operation.events[2].newStatus !== "ACTIVE"
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operation.operationId, {
        assignmentId: assignmentId,
        issue: "PRIMARY_CHANGE_OPERATION_MISMATCH"
      }
    );
  }
  if (
    !((previousStatus === "ACTIVE" && targetStatus === "PENDING") ||
      (previousStatus === "ENDED" && targetStatus === "PENDING") ||
      (previousStatus === "ENDED" && targetStatus === "ACTIVE"))
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operation.operationId, {
        assignmentId: assignmentId,
        issue: "PRIMARY_CHANGE_STATUS_PAIR_INVALID"
      }
    );
  }
  driverRegionV1_assertPrimaryChangeEventsMatchStatus_(
    ss, operation, previousStatus, targetStatus
  );
  if (previousStatus === "ENDED" && targetStatus === "ACTIVE") {
    driverRegionV1_assertApprovedByMatchesOperation_(
      assignment, operation
    );
    driverRegionV1_assertExactlyOneValidActivePrimary_(
      ss, driverId, new Date(), operation.operationId
    );
  }

  driverRegionV1_ensureOperationEvents_(
    ss, operation, ["PRIMARY_CHANGE_PREPARED"], true
  );
  const previousMarked = driverRegionV1_ensureAssignmentOperation_(
    assignments, previous, operation, "PRIMARY_CHANGE_PARTIAL"
  );
  const targetMarked = driverRegionV1_ensureAssignmentOperation_(
    assignments, assignment, operation, "PRIMARY_CHANGE_PARTIAL"
  );
  const currentTargetStatus = driverRegionV1_status_(
    driverRegionV1_value_(targetMarked, "Status")
  );
  const currentPreviousStatus = driverRegionV1_status_(
    driverRegionV1_value_(previousMarked, "Status")
  );

  if (
    currentPreviousStatus === "ENDED" &&
    currentTargetStatus === "ACTIVE"
  ) {
    driverRegionV1_assertApprovedByMatchesOperation_(
      targetMarked, operation
    );
    driverRegionV1_assertExactlyOneValidActivePrimary_(
      ss, driverId, new Date(), operation.operationId
    );
    driverRegionV1_ensureOperationEvents_(ss, operation);
    return {
      assignmentId: assignmentId,
      previousAssignmentId: previousId,
      operationId: operation.operationId,
      status: "ACTIVE"
    };
  }
  if (
    !((currentPreviousStatus === "ACTIVE" &&
        currentTargetStatus === "PENDING") ||
      (currentPreviousStatus === "ENDED" &&
        currentTargetStatus === "PENDING"))
  ) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS");
  }

  driverRegionV1_assertNoOtherPrimary_(
    assignments, driverId, [assignmentId, previousId]
  );
  driverRegionV1_assertDriverNotWorking_(ss, driverId);
  driverRegionV1_assertNoActiveTrips_(ss, driverId);

  if (currentPreviousStatus === "ACTIVE") {
    const primary = driverRegionV1_requireCurrentPrimary_(
      ss, driverId, now
    );
    if (primary.AssignmentID !== previousId) {
      driverRegionV1_fail_("PRIMARY_ASSIGNMENT_CHANGED");
    }
  }
  driverRegionV1_endAssignment_(
    assignments, previousMarked, driverRegionV1_operationDate_(operation),
    "PRIMARY_CHANGE_PARTIAL",
    operation.operationId
  );
  driverRegionV1_activateAssignment_(
    assignments, targetMarked, operation.actorUserId,
    driverRegionV1_operationDate_(operation),
    "PRIMARY_CHANGE_PARTIAL",
    operation.operationId
  );
  driverRegionV1_assertApprovedByMatchesOperation_(
    targetMarked, operation
  );
  driverRegionV1_assertExactlyOneValidActivePrimary_(
    ss, driverId, new Date(), operation.operationId
  );
  driverRegionV1_ensureOperationEvents_(ss, operation);
  return {
    assignmentId: assignmentId,
    previousAssignmentId: previousId,
    operationId: operation.operationId,
    status: "ACTIVE"
  };
}

function driverRegionV1_assertExactlyOneValidActivePrimary_(
  ss, driverId, now, operationId
) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const active = assignments.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
        "PRIMARY" &&
      driverRegionV1_status_(driverRegionV1_value_(row, "Status")) === "ACTIVE";
  });
  const valid = active.filter(function (row) {
    driverRegionV1_assertValidRange_(row.values);
    driverRegionV1_requireActiveRegion_(ss, row.values.RegionID);
    return driverRegionV1_isCurrent_(row.values, now);
  });
  if (valid.length !== 1) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operationId, {
        assignmentId: active.length === 1
          ? driverRegionV1_value_(active[0], "AssignmentID") : null,
        issue: "PRIMARY_COUNT_NOT_ONE"
      }
    );
  }
  return valid[0];
}

function driverRegionV1_assertPrimaryChangeReservation_(
  ss, requestOperation, assignmentId
) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const reservations = [];
  assignments.rows.forEach(function (row) {
    driverRegionV1_parseRecordOperations_(
      row.values.Notes,
      requestOperation.operationId,
      driverRegionV1_value_(row, "AssignmentID"),
      null
    ).forEach(function (operation) {
      if (operation.approvalOperationId ===
        requestOperation.approvalOperationId) {
        reservations.push({
          assignmentId: driverRegionV1_value_(row, "AssignmentID"),
          operation: operation
        });
      }
    });
  });
  if (
    reservations.length !== 1 ||
    reservations[0].assignmentId !== assignmentId ||
    !driverRegionV1_operationEqual_(
      reservations[0].operation, requestOperation
    )
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", requestOperation.approvalOperationId, {
        assignmentId: assignmentId,
        issue: "PRIMARY_CHANGE_OPERATION_ID_RESERVATION_CONFLICT"
      }
    );
  }
}

function driverRegionV1_assertPrimaryChangeEventsMatchStatus_(
  ss, operation, previousStatus, targetStatus
) {
  const events = driverRegionV1_readTable_(
    ss, "DriverRegionEvents", DRIVER_REGION_V1_CONFIG.EVENT_HEADERS
  );
  const present = Object.create(null);
  events.rows.forEach(function (row) {
    const markers = driverRegionV1_parseRecordOperations_(
      row.values.Reason,
      operation.operationId,
      driverRegionV1_value_(row, "AssignmentID"),
      driverRegionV1_value_(row, "EventID")
    );
    if (markers.some(function (item) {
      return item.operationId === operation.operationId;
    })) {
      present[driverRegionV1_value_(row, "EventType")] = true;
    }
  });
  if (
    (previousStatus === "ACTIVE" && targetStatus === "PENDING" &&
      (present.PRIMARY_ENDED || present.PRIMARY_CHANGE_APPROVED)) ||
    (previousStatus === "ENDED" && targetStatus === "PENDING" &&
      present.PRIMARY_CHANGE_APPROVED)
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operation.operationId, {
        assignmentId: operation.events[2].assignmentId,
        issue: "PRIMARY_CHANGE_EVENT_STATUS_CONFLICT"
      }
    );
  }
}

function driverRegionV1_assertNoOtherPrimary_(
  assignments, driverId, excludedIds
) {
  const other = assignments.rows.filter(function (row) {
    const status = driverRegionV1_status_(driverRegionV1_value_(row, "Status"));
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
        "PRIMARY" &&
      (status === "ACTIVE" || status === "PENDING") &&
      excludedIds.indexOf(driverRegionV1_value_(row, "AssignmentID")) < 0;
  });
  if (other.length) {
    driverRegionV1_fail_("ASSIGNMENT_CONFLICT");
  }
}

function driverRegionV1_assertNoPrimaryConflict_(
  ss, driverId, now, exceptAssignmentId
) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const conflicts = assignments.rows.filter(function (row) {
    const id = driverRegionV1_value_(row, "AssignmentID");
    const status = driverRegionV1_status_(driverRegionV1_value_(row, "Status"));
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
        "PRIMARY" &&
      (status === "ACTIVE" || status === "PENDING") &&
      (!exceptAssignmentId ||
       (Array.isArray(exceptAssignmentId)
         ? exceptAssignmentId.indexOf(id) < 0
         : id !== exceptAssignmentId));
  });
  conflicts.forEach(function (row) {
    driverRegionV1_assertValidRange_(row.values);
  });
  if (conflicts.length) {
    driverRegionV1_fail_("ASSIGNMENT_CONFLICT");
  }
}

function driverRegionV1_assertNoPendingPrimary_(ss, driverId) {
  const assignments = driverRegionV1_readAssignments_(ss);
  if (assignments.rows.some(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
        "PRIMARY" &&
      driverRegionV1_status_(driverRegionV1_value_(row, "Status")) ===
        "PENDING";
  })) {
    driverRegionV1_fail_("ASSIGNMENT_CONFLICT");
  }
}

function driverRegionV1_assertNoOverlappingAuthorized_(
  ss, driverId, regionId, now, exceptAssignmentId
) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const matches = assignments.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_value_(row, "RegionID") === regionId &&
      driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
        "AUTHORIZED" &&
      (driverRegionV1_status_(driverRegionV1_value_(row, "Status")) ===
        "ACTIVE" ||
       driverRegionV1_status_(driverRegionV1_value_(row, "Status")) ===
        "PENDING") &&
      (!exceptAssignmentId ||
       driverRegionV1_value_(row, "AssignmentID") !== exceptAssignmentId);
  });
  matches.forEach(function (row) {
    const range = driverRegionV1_assertValidRange_(row.values);
    if (driverRegionV1_status_(row.values.Status) === "PENDING") {
      driverRegionV1_fail_("ASSIGNMENT_CONFLICT");
    }
    if (!range.to || range.to.getTime() > now.getTime()) {
      driverRegionV1_fail_("ASSIGNMENT_CONFLICT");
    }
  });
}

function driverRegionV1_assertDriverNotWorking_(ss, driverId) {
  const sessions = driverRegionV1_readTable_(
    ss, "DriverWorkSessions",
    ["DriverID", "RegionID", "Status", "EndedAt"]
  );
  const online = sessions.rows.some(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(row.values.Status) === "ONLINE";
  });
  if (online) {
    driverRegionV1_fail_("DRIVER_ONLINE");
  }
}

function driverRegionV1_activeTrips_(ss, driverId) {
  const trips = driverRegionV1_readTable_(
    ss, "Trips", ["TripID", "DriverID", "RegionID", "TripStatus"]
  );
  return trips.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      DRIVER_REGION_V1_CONFIG.ACTIVE_TRIP_STATUSES.indexOf(
        driverRegionV1_status_(row.values.TripStatus)
      ) >= 0;
  });
}

function driverRegionV1_assertNoActiveTrips_(ss, driverId) {
  if (driverRegionV1_activeTrips_(ss, driverId).length) {
    driverRegionV1_fail_("DRIVER_HAS_ACTIVE_TRIP");
  }
}

function driverRegionV1_assertNoActiveTripsInRegion_(
  ss, driverId, regionId
) {
  const trips = driverRegionV1_activeTrips_(ss, driverId);
  if (trips.some(function (row) {
    const tripRegion = driverRegionV1_value_(row, "RegionID");
    return !tripRegion || tripRegion === regionId;
  })) {
    driverRegionV1_fail_("DRIVER_HAS_ACTIVE_TRIP");
  }
}

function driverRegionV1_assertNoOnlineWorkInRegion_(
  ss, driverId, regionId
) {
  const sessions = driverRegionV1_readTable_(
    ss, "DriverWorkSessions",
    ["DriverID", "RegionID", "Status", "EndedAt"]
  );
  if (sessions.rows.some(function (row) {
    if (
      driverRegionV1_value_(row, "DriverID") !== driverId ||
      driverRegionV1_status_(row.values.Status) !== "ONLINE"
    ) {
      return false;
    }
    const sessionRegion = driverRegionV1_value_(row, "RegionID");
    return !sessionRegion || sessionRegion === regionId;
  })) {
    driverRegionV1_fail_("DRIVER_ONLINE");
  }
}

function driverRegionV1_actorRoleCode_(ss, actor) {
  const roles = driverRegionV1_readTable_(
    ss, "Roles", ["RoleID", "RoleCode", "Status"]
  );
  const codes = roles.rows.filter(function (row) {
    return actor.RoleIDs.indexOf(driverRegionV1_value_(row, "RoleID")) >= 0 &&
      driverRegionV1_status_(row.values.Status) === "ACTIVE";
  }).map(function (row) {
    return driverRegionV1_status_(row.values.RoleCode);
  }).filter(Boolean);
  if (actor.IsSuperAdmin === true) {
    return "SUPER_ADMIN";
  }
  if (codes.indexOf("REGION_MANAGER") >= 0) {
    return "REGION_MANAGER";
  }
  if (!codes.length) {
    driverRegionV1_fail_("SCHEMA_INVALID");
  }
  return codes.sort()[0];
}

function driverRegionV1_newUniqueId_(ss, sheetName, idColumn) {
  const headers = sheetName === "DriverRegionAssignments"
    ? DRIVER_REGION_V1_CONFIG.ASSIGNMENT_HEADERS
    : DRIVER_REGION_V1_CONFIG.EVENT_HEADERS;
  const table = driverRegionV1_readTable_(ss, sheetName, headers);
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = Utilities.getUuid();
    if (!table.rows.some(function (row) {
      return driverRegionV1_value_(row, idColumn) === id;
    })) {
      return id;
    }
  }
  driverRegionV1_fail_("ID_GENERATION_FAILED");
}

function driverRegionV1_newOperation_(
  ss, actor, kind, reason, events, reservedOperationId, initiatingActorUserId
) {
  const assignments = driverRegionV1_readAssignments_(ss);
  const eventTable = driverRegionV1_readTable_(
    ss, "DriverRegionEvents", DRIVER_REGION_V1_CONFIG.EVENT_HEADERS
  );
  const roleCode = driverRegionV1_actorRoleCode_(ss, actor);
  const operationId = reservedOperationId ||
    driverRegionV1_newOperationId_(assignments, eventTable);
  if (reservedOperationId && driverRegionV1_operationIdInUse_(
    assignments, eventTable, operationId, false
  )) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS", operationId);
  }
  const now = new Date().toISOString();
  const operation = {
    operationId: operationId,
    kind: kind,
    actorUserId: actor.UserID,
    actorRoleCode: roleCode,
    reason: reason,
    events: events,
    createdAt: now,
    effectiveAt: now
  };
  if (kind === "CHANGE_PRIMARY_REQUEST") {
    operation.approvalOperationId = driverRegionV1_newOperationId_(
      assignments, eventTable, operationId
    );
  }
  if (initiatingActorUserId) {
    operation.initiatingActorUserId = initiatingActorUserId;
  }
  return operation;
}

function driverRegionV1_newOperationId_(
  assignments, eventTable, excludedId
) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const operationId = Utilities.getUuid();
    if (operationId !== excludedId &&
      !driverRegionV1_operationIdInUse_(
        assignments, eventTable, operationId
      )) {
      return operationId;
    }
  }
  driverRegionV1_fail_("ID_GENERATION_FAILED");
}

function driverRegionV1_operationIdInUse_(
  assignments, eventTable, operationId, includeReservations
) {
  const checkReservations = includeReservations !== false;
  const inAssignments = assignments.rows.some(function (row) {
    return driverRegionV1_parseOperations_(row.values.Notes).some(
      function (operation) {
        return operation.operationId === operationId ||
          (checkReservations && operation.approvalOperationId === operationId);
      }
    );
  });
  if (inAssignments) {
    return true;
  }
  return eventTable.rows.some(function (row) {
    return driverRegionV1_parseOperations_(row.values.Reason).some(
      function (operation) {
        return operation.operationId === operationId ||
          (checkReservations && operation.approvalOperationId === operationId);
      }
    );
  });
}

function driverRegionV1_operationDate_(operation) {
  const date = new Date(operation.effectiveAt);
  if (isNaN(date.getTime())) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS", operation.operationId);
  }
  return date;
}

function driverRegionV1_operationMarker_(operation) {
  driverRegionV1_assertValidOperation_(operation);
  return "[[DR1OP:" + encodeURIComponent(JSON.stringify(operation)) + "]]";
}

function driverRegionV1_parseOperations_(text) {
  const source = String(text || "");
  const operations = [];
  let searchFrom = 0;
  while (true) {
    const start = source.indexOf("[[DR1OP:", searchFrom);
    if (start < 0) {
      break;
    }
    const end = source.indexOf("]]", start + 8);
    const nestedStart = source.indexOf("[[DR1OP:", start + 8);
    if (end < 0 || (nestedStart >= 0 && nestedStart < end)) {
      driverRegionV1_fail_(
        "OPERATION_AMBIGUOUS", null, {
          issue: "MALFORMED_OPERATION_MARKER"
        }
      );
    }
    const encoded = source.substring(start + 8, end);
    if (!encoded) {
      driverRegionV1_fail_(
        "OPERATION_AMBIGUOUS", null, {
          issue: "MALFORMED_OPERATION_MARKER"
        }
      );
    }
    try {
      const operation = JSON.parse(decodeURIComponent(encoded));
      driverRegionV1_assertValidOperation_(operation);
      operations.push(operation);
    } catch (error) {
      if (error && error.driverRegionCode === "OPERATION_AMBIGUOUS") {
        if (!error.reviewContext) {
          error.reviewContext = {
            issue: "MALFORMED_OPERATION_MARKER"
          };
        }
        throw error;
      }
      driverRegionV1_fail_(
        "OPERATION_AMBIGUOUS", null, {
          issue: "MALFORMED_OPERATION_MARKER"
        }
      );
    }
    searchFrom = end + 2;
  }
  const operationIds = Object.create(null);
  operations.forEach(function (operation) {
    if (operationIds[operation.operationId]) {
      driverRegionV1_fail_(
        "OPERATION_AMBIGUOUS", operation.operationId, {
          issue: "DUPLICATE_OPERATION_MARKER"
        }
      );
    }
    operationIds[operation.operationId] = true;
  });
  return operations;
}

function driverRegionV1_parseRecordOperations_(
  text, operationId, assignmentId, eventId
) {
  try {
    return driverRegionV1_parseOperations_(text);
  } catch (error) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operationId, {
        assignmentId: assignmentId || null,
        eventId: eventId || null,
        issue: "MALFORMED_OPERATION_MARKER"
      }
    );
  }
}

function driverRegionV1_assertValidOperation_(operation) {
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validDateText = function (value) {
    return typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
      Number.isFinite(new Date(value).getTime());
  };
  const allowedKeys = [
    "operationId", "kind", "actorUserId", "actorRoleCode", "reason",
    "events", "createdAt", "effectiveAt", "approvalOperationId",
    "initiatingActorUserId"
  ];
  if (
    !operation || typeof operation !== "object" ||
    Array.isArray(operation) ||
    Object.keys(operation).some(function (key) {
      return allowedKeys.indexOf(key) < 0;
    }) ||
    typeof operation.operationId !== "string" ||
    !uuidPattern.test(operation.operationId) ||
    typeof operation.kind !== "string" ||
    [
      "ASSIGN_PRIMARY", "APPROVE_PRIMARY", "APPROVE_AUTHORIZED",
      "CHANGE_PRIMARY_REQUEST", "ADD_AUTHORIZED_REQUEST",
      "APPROVE_PRIMARY_CHANGE", "REMOVE_AUTHORIZED"
    ].indexOf(operation.kind) < 0 ||
    typeof operation.actorUserId !== "string" ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test(operation.actorUserId) ||
    typeof operation.actorRoleCode !== "string" ||
    !/^[A-Z_]{1,64}$/.test(operation.actorRoleCode) ||
    typeof operation.reason !== "string" ||
    operation.reason.length > 1000 ||
    !validDateText(operation.createdAt) ||
    !validDateText(operation.effectiveAt) ||
    !Array.isArray(operation.events) ||
    !operation.events.length
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS",
      operation && operation.operationId
    );
  }
  if (
    operation.approvalOperationId !== undefined &&
    (typeof operation.approvalOperationId !== "string" ||
      !uuidPattern.test(operation.approvalOperationId))
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operation.operationId
    );
  }
  if (
    operation.initiatingActorUserId !== undefined &&
    (typeof operation.initiatingActorUserId !== "string" ||
      !/^[A-Za-z0-9._:-]{1,128}$/.test(operation.initiatingActorUserId))
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operation.operationId
    );
  }
  operation.events.forEach(function (spec) {
    const allowedSpecKeys = [
      "assignmentId", "eventType", "previousStatus", "newStatus"
    ];
    if (
      !spec || typeof spec !== "object" || Array.isArray(spec) ||
      Object.keys(spec).some(function (key) {
        return allowedSpecKeys.indexOf(key) < 0;
      }) ||
      typeof spec.assignmentId !== "string" ||
      !/^[A-Za-z0-9._:-]{1,128}$/.test(spec.assignmentId) ||
      typeof spec.eventType !== "string" ||
      [
        "PRIMARY_REQUESTED", "PRIMARY_APPROVED", "AUTHORIZED_REQUESTED",
        "AUTHORIZED_APPROVED", "PRIMARY_CHANGE_REQUESTED",
        "PRIMARY_CHANGE_PREPARED", "PRIMARY_ENDED",
        "PRIMARY_CHANGE_APPROVED", "AUTHORIZED_REVOKED"
      ].indexOf(spec.eventType) < 0 ||
      typeof spec.previousStatus !== "string" ||
      ["", "PENDING", "ACTIVE", "ENDED", "REVOKED"].indexOf(
        spec.previousStatus
      ) < 0 ||
      ["PENDING", "ACTIVE", "ENDED", "REVOKED"].indexOf(
        spec.newStatus
      ) < 0
    ) {
      driverRegionV1_fail_(
        "OPERATION_AMBIGUOUS", operation.operationId
      );
    }
  });
}

function driverRegionV1_operationEqual_(left, right) {
  const canonicalize = function (value) {
    if (Array.isArray(value)) {
      return value.map(canonicalize);
    }
    if (value && typeof value === "object") {
      const result = {};
      Object.keys(value).sort().forEach(function (key) {
        result[key] = canonicalize(value[key]);
      });
      return result;
    }
    return value;
  };
  return JSON.stringify(canonicalize(left)) ===
    JSON.stringify(canonicalize(right));
}

function driverRegionV1_findOperationInEvents_(ss, operationId) {
  const events = driverRegionV1_readTable_(
    ss, "DriverRegionEvents", DRIVER_REGION_V1_CONFIG.EVENT_HEADERS
  );
  const matches = [];
  events.rows.forEach(function (row) {
    const markers = driverRegionV1_parseRecordOperations_(
      row.values.Reason,
      operationId,
      driverRegionV1_value_(row, "AssignmentID"),
      driverRegionV1_value_(row, "EventID")
    );
    markers.forEach(function (operation) {
      if (operation.operationId === operationId) {
        matches.push({ row: row, operation: operation });
      }
    });
  });
  if (!matches.length) {
    return null;
  }
  const operation = matches[0].operation;
  if (matches.some(function (match) {
    return !driverRegionV1_operationEqual_(match.operation, operation);
  })) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operationId, {
        eventId: driverRegionV1_value_(matches[0].row, "EventID"),
        issue: "OPERATION_METADATA_CONFLICT"
      }
    );
  }
  const prepared = matches.filter(function (match) {
    return driverRegionV1_value_(match.row, "EventType") ===
      "PRIMARY_CHANGE_PREPARED";
  });
  if (
    prepared.length !== 1 ||
    driverRegionV1_value_(prepared[0].row, "AssignmentID") !==
      operation.events[0].assignmentId ||
    operation.kind !== "APPROVE_PRIMARY_CHANGE"
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operationId, {
        eventId: driverRegionV1_value_(matches[0].row, "EventID"),
        issue: "PRIMARY_CHANGE_PREPARATION_EVENT_MISSING_OR_INVALID"
      }
    );
  }
  return operation;
}

function driverRegionV1_findOperation_(text, kind) {
  const matches = driverRegionV1_parseOperations_(text).filter(
    function (operation) {
      return operation.kind === kind;
    }
  );
  if (matches.length > 1) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS");
  }
  return matches.length ? matches[0] : null;
}

function driverRegionV1_addOperationMarker_(text, operation) {
  const existing = driverRegionV1_parseOperations_(text);
  const matches = existing.filter(function (item) {
    return item.operationId === operation.operationId;
  });
  if (matches.length > 1) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS");
  }
  if (matches.length === 1) {
    if (!driverRegionV1_operationEqual_(matches[0], operation)) {
      driverRegionV1_fail_("OPERATION_AMBIGUOUS");
    }
    return String(text || "");
  }
  return String(text || "") + "\n" +
    driverRegionV1_operationMarker_(operation);
}

function driverRegionV1_plainNote_(text) {
  driverRegionV1_parseOperations_(text);
  return String(text || "")
    .replace(/\[\[DR1OP:[^\]]+\]\]/g, "")
    .trim();
}

function driverRegionV1_ensureAssignmentOperation_(
  table, assignment, operation, failureCode
) {
  const existing = driverRegionV1_parseRecordOperations_(
    assignment.values.Notes,
    operation.operationId,
    driverRegionV1_value_(assignment, "AssignmentID"),
    null
  )
    .filter(function (item) {
      return item.operationId === operation.operationId;
    });
  if (existing.length > 1) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS");
  }
  if (existing.length === 1) {
    if (!driverRegionV1_operationEqual_(existing[0], operation)) {
      driverRegionV1_fail_("OPERATION_AMBIGUOUS");
    }
    return assignment;
  }
  return driverRegionV1_writeFields_(table, assignment, {
    Notes: driverRegionV1_addOperationMarker_(
      assignment.values.Notes, operation
    )
  }, failureCode, operation.operationId);
}

function driverRegionV1_findPendingRequest_(
  ss, driverId, regionId, assignmentType, note, eventType
) {
  const requestedNote = driverRegionV1_validateText_(
    note, "NOTE_INVALID", 500
  );
  const assignments = driverRegionV1_readAssignments_(ss);
  const primary = assignmentType === "PRIMARY";
  const matches = assignments.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
        assignmentType &&
      driverRegionV1_status_(driverRegionV1_value_(row, "Status")) ===
        "PENDING" &&
      (primary || driverRegionV1_value_(row, "RegionID") === regionId);
  });
  if (!matches.length) {
    return null;
  }
  if (matches.length !== 1) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS");
  }
  const row = matches[0];
  if (
    driverRegionV1_value_(row, "RegionID") !== regionId ||
    driverRegionV1_plainNote_(row.values.Notes) !== requestedNote
  ) {
    driverRegionV1_fail_("ASSIGNMENT_CONFLICT");
  }
  const meta = driverRegionV1_findOperation_(
    row.values.Notes,
    assignmentType === "PRIMARY"
      ? "ASSIGN_PRIMARY" : "ADD_AUTHORIZED_REQUEST"
  );
  if (!meta || meta.events.length !== 1 ||
    meta.events[0].eventType !== eventType ||
    meta.events[0].assignmentId !== driverRegionV1_value_(row, "AssignmentID") ||
    meta.reason !== requestedNote) {
    driverRegionV1_fail_("OPERATION_INCOMPLETE", meta && meta.operationId);
  }
  return { row: row, meta: meta };
}

function driverRegionV1_findPendingPrimaryChange_(
  ss, driverId, newRegionId, reason
) {
  const regionId = driverRegionV1_validateId_(
    newRegionId, "REGION_ID_INVALID"
  );
  const assignments = driverRegionV1_readAssignments_(ss);
  const matches = assignments.rows.filter(function (row) {
    return driverRegionV1_value_(row, "DriverID") === driverId &&
      driverRegionV1_status_(driverRegionV1_value_(row, "AssignmentType")) ===
        "PRIMARY" &&
      driverRegionV1_status_(driverRegionV1_value_(row, "Status")) ===
        "PENDING" &&
      !!driverRegionV1_optionalId_(row.values.SupersedesAssignmentID);
  });
  if (!matches.length) {
    return null;
  }
  if (matches.length !== 1) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS");
  }
  const row = matches[0];
  if (
    driverRegionV1_value_(row, "RegionID") !== regionId ||
    driverRegionV1_plainNote_(row.values.Notes) !== reason
  ) {
    driverRegionV1_fail_("ASSIGNMENT_CONFLICT");
  }
  const meta = driverRegionV1_findOperation_(
    row.values.Notes, "CHANGE_PRIMARY_REQUEST"
  );
  if (!meta || meta.events.length !== 1 ||
    meta.events[0].eventType !== "PRIMARY_CHANGE_REQUESTED" ||
    meta.events[0].assignmentId !== driverRegionV1_value_(row, "AssignmentID") ||
    meta.reason !== reason) {
    driverRegionV1_fail_("OPERATION_INCOMPLETE", meta && meta.operationId);
  }
  return { row: row, meta: meta };
}

function driverRegionV1_ensureOperationEvents_(
  ss, operation, selectedEventTypes, allowMissingAssignmentMarker
) {
  try {
    driverRegionV1_assertValidOperation_(operation);
    const seenSpecs = Object.create(null);
    const assignments = driverRegionV1_readAssignments_(ss);
    const events = driverRegionV1_readTable_(
      ss, "DriverRegionEvents", DRIVER_REGION_V1_CONFIG.EVENT_HEADERS
    );
    const eventIds = Object.create(null);
    events.rows.forEach(function (row) {
      const eventId = driverRegionV1_value_(row, "EventID");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(eventId) || eventIds[eventId]) {
        driverRegionV1_fail_(
          "OPERATION_AMBIGUOUS", operation.operationId, {
            eventId: eventId || null,
            issue: "EVENT_ID_INVALID_OR_DUPLICATE"
          }
        );
      }
      eventIds[eventId] = true;
    });

    const assignmentById = Object.create(null);
    operation.events.forEach(function (spec) {
      const key = spec.assignmentId + "|" + spec.eventType;
      if (seenSpecs[key]) {
        driverRegionV1_fail_(
          "OPERATION_AMBIGUOUS", operation.operationId, {
            assignmentId: spec.assignmentId,
            issue: "DUPLICATE_EVENT_SPEC"
          }
        );
      }
      seenSpecs[key] = true;
      const assignment = driverRegionV1_findUnique_(
        assignments, "AssignmentID", spec.assignmentId, "ASSIGNMENT_NOT_FOUND"
      );
      assignmentById[spec.assignmentId] = assignment;
      const markers = driverRegionV1_parseRecordOperations_(
        assignment.values.Notes,
        operation.operationId,
        spec.assignmentId,
        null
      ).filter(function (item) {
        return item.operationId === operation.operationId;
      });
      const markerCanBePrepared =
        allowMissingAssignmentMarker && markers.length === 0;
      if (!markerCanBePrepared && (markers.length !== 1 ||
        !driverRegionV1_operationEqual_(markers[0], operation))) {
        driverRegionV1_fail_(
          "OPERATION_INCOMPLETE", operation.operationId, {
            assignmentId: spec.assignmentId,
            issue: "ASSIGNMENT_OPERATION_MARKER_MISSING_OR_MISMATCHED"
          }
        );
      }
    });

    const operationEvents = [];
    events.rows.forEach(function (row) {
      const markers = driverRegionV1_parseRecordOperations_(
        row.values.Reason,
        operation.operationId,
        driverRegionV1_value_(row, "AssignmentID"),
        driverRegionV1_value_(row, "EventID")
      );
      const operationMarkers = markers.filter(function (item) {
        return item.operationId === operation.operationId;
      });
      if (!operationMarkers.length) {
        return;
      }
      const assignmentId = driverRegionV1_value_(row, "AssignmentID");
      const eventId = driverRegionV1_value_(row, "EventID");
      const eventType = driverRegionV1_value_(row, "EventType");
      const assignment = assignmentById[assignmentId];
      const specs = operation.events.filter(function (spec) {
        return spec.assignmentId === assignmentId &&
          spec.eventType === eventType;
      });
      let issue = "";
      if (
        operationMarkers.length !== 1 ||
        markers.length !== 1 ||
        !driverRegionV1_operationEqual_(operationMarkers[0], operation)
      ) {
        issue = "EVENT_OPERATION_MARKER_MISMATCH";
      } else if (!assignment || specs.length !== 1) {
        issue = "EVENT_ASSIGNMENT_OR_SPEC_MISMATCH";
      } else {
        const spec = specs[0];
        const createdAt = driverRegionV1_asSheetDate_(
          row.values.CreatedAt
        );
        const expectedReason = String(operation.reason || "");
        const plainReason = driverRegionV1_plainNote_(row.values.Reason);
        const mismatches = [];
        if (!eventId || !eventIds[eventId]) mismatches.push("EventID");
        if (driverRegionV1_value_(row, "AssignmentID") !== spec.assignmentId) {
          mismatches.push("AssignmentID");
        }
        if (driverRegionV1_value_(row, "DriverID") !==
          driverRegionV1_value_(assignment, "DriverID")) {
          mismatches.push("DriverID");
        }
        if (driverRegionV1_value_(row, "RegionID") !==
          driverRegionV1_value_(assignment, "RegionID")) {
          mismatches.push("RegionID");
        }
        if (driverRegionV1_status_(driverRegionV1_value_(
          row, "AssignmentType"
        )) !== driverRegionV1_status_(driverRegionV1_value_(
          assignment, "AssignmentType"
        ))) {
          mismatches.push("AssignmentType");
        }
        if (eventType !== spec.eventType) mismatches.push("EventType");
        if (driverRegionV1_value_(row, "PreviousStatus") !==
          spec.previousStatus) mismatches.push("PreviousStatus");
        if (driverRegionV1_value_(row, "NewStatus") !==
          spec.newStatus) mismatches.push("NewStatus");
        if (driverRegionV1_value_(row, "ActorUserID") !==
          operation.actorUserId) mismatches.push("ActorUserID");
        if (driverRegionV1_value_(row, "ActorRoleCode") !==
          operation.actorRoleCode) mismatches.push("ActorRoleCode");
        if (plainReason !== expectedReason) mismatches.push("Reason");
        if (!createdAt) mismatches.push("CreatedAt");
        if ([
          "PRIMARY_APPROVED", "AUTHORIZED_APPROVED",
          "PRIMARY_CHANGE_APPROVED"
        ].indexOf(spec.eventType) >= 0) {
          if (driverRegionV1_value_(assignment, "ApprovedBy") !==
            operation.actorUserId) mismatches.push("ApprovedBy");
          if (!driverRegionV1_asSheetDate_(
            assignment.values.ApprovedAt
          )) {
            mismatches.push("ApprovedAt");
          }
        }
        if (mismatches.length) {
          issue = mismatches.join(",");
        }
      }
      if (issue) {
        driverRegionV1_fail_(
          "OPERATION_AMBIGUOUS", operation.operationId, {
            assignmentId: assignmentId || null,
            eventId: eventId || null,
            issue: issue
          }
        );
      }
      operationEvents.push(row);
    });

    operationEvents.forEach(function (row) {
      const matchingSpecs = operation.events.filter(function (spec) {
        return spec.assignmentId ===
            driverRegionV1_value_(row, "AssignmentID") &&
          spec.eventType === driverRegionV1_value_(row, "EventType");
      });
      if (matchingSpecs.length !== 1) {
        driverRegionV1_fail_(
          "OPERATION_AMBIGUOUS", operation.operationId, {
            assignmentId: driverRegionV1_value_(row, "AssignmentID"),
            eventId: driverRegionV1_value_(row, "EventID"),
            issue: "UNEXPECTED_EVENT"
          }
        );
      }
    });

    const specsToEnsure = operation.events.filter(function (spec) {
      return !selectedEventTypes ||
        selectedEventTypes.indexOf(spec.eventType) >= 0;
    });
    specsToEnsure.forEach(function (spec) {
      const matchedEvents = operationEvents.filter(function (row) {
        return driverRegionV1_value_(row, "AssignmentID") === spec.assignmentId &&
          driverRegionV1_value_(row, "EventType") === spec.eventType;
      });
      if (matchedEvents.length > 1) {
        driverRegionV1_fail_(
          "OPERATION_AMBIGUOUS", operation.operationId, {
            assignmentId: spec.assignmentId,
            issue: "DUPLICATE_OPERATION_EVENT"
          }
        );
      }
      if (!matchedEvents.length) {
        const assignment = assignmentById[spec.assignmentId];
        const eventId = driverRegionV1_newUniqueId_(
          ss, "DriverRegionEvents", "EventID"
        );
        const values = {
          EventID: eventId,
          AssignmentID: spec.assignmentId,
          DriverID: driverRegionV1_value_(assignment, "DriverID"),
          RegionID: driverRegionV1_value_(assignment, "RegionID"),
          AssignmentType: driverRegionV1_status_(
            driverRegionV1_value_(assignment, "AssignmentType")
          ),
          EventType: spec.eventType,
          PreviousStatus: spec.previousStatus,
          NewStatus: spec.newStatus,
          ActorUserID: operation.actorUserId,
          ActorRoleCode: operation.actorRoleCode,
          Reason: String(operation.reason || "") + "\n" +
            driverRegionV1_operationMarker_(operation),
          CreatedAt: new Date()
        };
        try {
          events.sheet.appendRow(events.headers.map(function (header) {
            return values[header];
          }));
        } catch (error) {
          driverRegionV1_fail_(
            operation.kind === "APPROVE_PRIMARY_CHANGE"
              ? "PRIMARY_CHANGE_PARTIAL" : "OPERATION_PARTIAL",
            operation.operationId,
            { assignmentId: spec.assignmentId, eventId: eventId }
          );
        }
      }
    });
  } catch (error) {
    if (error && !error.operationId) {
      error.operationId = operation && operation.operationId;
    }
    throw error;
  }
}

function driverRegionV1_newAssignment_(values) {
  const now = new Date();
  return {
    AssignmentID: values.assignmentId || Utilities.getUuid(),
    DriverID: values.driverId,
    RegionID: values.regionId,
    AssignmentType: values.assignmentType,
    Status: values.status,
    ValidFrom: values.validFrom,
    ValidTo: "",
    CreatedBy: values.createdBy,
    ApprovedBy: "",
    ApprovedAt: "",
    Notes: values.notes || "",
    SupersedesAssignmentID: values.supersedesAssignmentId || "",
    CreatedAt: now,
    UpdatedAt: now
  };
}

function driverRegionV1_appendAssignment_(
  ss, values, failureCode, operationId
) {
  const table = driverRegionV1_readAssignments_(ss);
  if (table.rows.some(function (row) {
    return driverRegionV1_value_(row, "AssignmentID") === values.AssignmentID;
  })) {
    driverRegionV1_fail_("OPERATION_AMBIGUOUS", operationId);
  }
  try {
    table.sheet.appendRow(table.headers.map(function (header) {
      return Object.prototype.hasOwnProperty.call(values, header)
        ? values[header] : "";
    }));
  } catch (error) {
    driverRegionV1_fail_(failureCode || "WRITE_FAILED", operationId);
  }
}

function driverRegionV1_writeFields_(
  table, row, fields, failureCode, operationId
) {
  const updated = row.values;
  Object.keys(fields).forEach(function (field) {
    const column = table.headerMap[field];
    if (column === undefined) {
      driverRegionV1_fail_("SCHEMA_INVALID", operationId);
    }
    try {
      table.sheet.getRange(row.rowNumber, column + 1).setValue(fields[field]);
      updated[field] = fields[field];
    } catch (error) {
      driverRegionV1_fail_(failureCode, operationId);
    }
  });
  return row;
}

function driverRegionV1_endAssignment_(
  table, assignment, now, failureCode, operationId
) {
  driverRegionV1_writeFields_(
    table, assignment, { Status: "ENDED" }, failureCode, operationId
  );
  driverRegionV1_writeFields_(
    table, assignment,
    { ValidTo: now, UpdatedAt: now }, failureCode, operationId
  );
}

function driverRegionV1_activateAssignment_(
  table, assignment, approverUserId, now, failureCode, operationId
) {
  const approvedBy = driverRegionV1_value_(assignment, "ApprovedBy");
  const approvedAtValue = assignment.values.ApprovedAt;
  const approvedAtEmpty = approvedAtValue === "" ||
    approvedAtValue === null || approvedAtValue === undefined;
  const approvedAt = approvedAtEmpty
    ? null : driverRegionV1_asSheetDate_(approvedAtValue);
  if (
    (approvedBy && approvedBy !== approverUserId) ||
    (!!approvedBy !== !!approvedAt) ||
    (!approvedAtEmpty && !approvedAt)
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operationId, {
        assignmentId: driverRegionV1_value_(assignment, "AssignmentID"),
        issue: "APPROVAL_ACTOR_OR_TIMESTAMP_MISMATCH"
      }
    );
  }
  const fields = {
    ValidFrom: now,
    ValidTo: "",
    UpdatedAt: now
  };
  if (!approvedBy) {
    fields.ApprovedBy = approverUserId;
    fields.ApprovedAt = now;
  }
  driverRegionV1_writeFields_(
    table, assignment, fields, failureCode, operationId
  );
  driverRegionV1_writeFields_(
    table, assignment, { Status: "ACTIVE" }, failureCode, operationId
  );
}

function driverRegionV1_assertApprovedByMatchesOperation_(
  assignment, operation
) {
  const approvedBy = driverRegionV1_value_(assignment, "ApprovedBy");
  const approvedAt = driverRegionV1_asSheetDate_(
    assignment.values.ApprovedAt
  );
  if (
    approvedBy !== operation.actorUserId ||
    !approvedAt ||
    approvedAt.getTime() < new Date(operation.effectiveAt).getTime()
  ) {
    driverRegionV1_fail_(
      "OPERATION_AMBIGUOUS", operation.operationId, {
        assignmentId: driverRegionV1_value_(assignment, "AssignmentID"),
        issue: "APPROVED_BY_MISMATCH"
      }
    );
  }
}

function driverRegionV1_revokeAssignment_(
  table, assignment, operation, failureCode
) {
  const at = driverRegionV1_operationDate_(operation);
  driverRegionV1_writeFields_(
    table, assignment, { Status: "REVOKED" },
    failureCode, operation.operationId
  );
  const validTo = driverRegionV1_asSheetDate_(assignment.values.ValidTo);
  const updatedAt = driverRegionV1_asSheetDate_(assignment.values.UpdatedAt);
  const fields = {};
  if (!validTo || validTo.getTime() !== at.getTime()) {
    fields.ValidTo = at;
  }
  if (!updatedAt || updatedAt.getTime() !== at.getTime()) {
    fields.UpdatedAt = at;
  }
  if (Object.keys(fields).length) {
    driverRegionV1_writeFields_(
      table, assignment, fields, failureCode, operation.operationId
    );
  }
}

function driverRegionV1_publicAssignment_(row) {
  const values = row.values;
  const type = driverRegionV1_status_(values.AssignmentType);
  const status = driverRegionV1_status_(values.Status);
  const issues = [];
  if (type !== "PRIMARY" && type !== "AUTHORIZED") {
    issues.push("INVALID_ASSIGNMENT_TYPE");
  }
  if (["PENDING", "ACTIVE", "ENDED", "REVOKED"].indexOf(status) < 0) {
    issues.push("INVALID_ASSIGNMENT_STATUS");
  }
  if (!driverRegionV1_asSheetDate_(values.ValidFrom)) {
    issues.push("INVALID_VALID_FROM");
  }
  if (
    values.ValidTo !== "" &&
    values.ValidTo !== null &&
    values.ValidTo !== undefined &&
    !driverRegionV1_asSheetDate_(values.ValidTo)
  ) {
    issues.push("INVALID_VALID_TO");
  }
  if (
    driverRegionV1_asSheetDate_(values.ValidFrom) &&
    driverRegionV1_asSheetDate_(values.ValidTo) &&
    driverRegionV1_asSheetDate_(values.ValidFrom).getTime() >=
      driverRegionV1_asSheetDate_(values.ValidTo).getTime()
  ) {
    issues.push("INVALID_DATE_RANGE");
  }
  return {
    assignmentId: driverRegionV1_value_(row, "AssignmentID"),
    regionId: driverRegionV1_value_(row, "RegionID"),
    assignmentType: type,
    status: status,
    validFrom: driverRegionV1_formatDate_(values.ValidFrom),
    validTo: driverRegionV1_formatDate_(values.ValidTo),
    approvedAt: driverRegionV1_formatDate_(values.ApprovedAt),
    createdAt: driverRegionV1_formatDate_(values.CreatedAt),
    updatedAt: driverRegionV1_formatDate_(values.UpdatedAt),
    supersedesAssignmentId: driverRegionV1_value_(
      row, "SupersedesAssignmentID"
    ),
    issues: issues
  };
}

function driverRegionV1_formatDate_(value) {
  const date = driverRegionV1_asSheetDate_(value);
  return date
    ? Utilities.formatDate(
        date, DRIVER_REGION_V1_CONFIG.TIME_ZONE,
        "yyyy-MM-dd'T'HH:mm:ssXXX"
      )
    : null;
}
