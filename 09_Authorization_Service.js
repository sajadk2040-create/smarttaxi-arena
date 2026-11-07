const AUTHZ_V1_ACTOR_BRAND_ = Symbol("AUTHZ_V1_ACTOR");

function authzV1_requireActor_(token) {
  const authenticatedUser = authV2_getActorFromToken(token);
  const userId = String(authenticatedUser && authenticatedUser.userId || "").trim();

  if (!userId) {
    authzV1_fail_("SESSION_INVALID");
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    authzV1_fail_("SCHEMA_INVALID");
  }

  const users = authzV1_readTable_(
    ss,
    "Users",
    ["UserID", "FullName", "Mobile", "Status"]
  );
  const userRows = users.rows.filter(function (row) {
    return authzV1_value_(row, users.headerMap, "UserID") === userId;
  });

  if (userRows.length !== 1) {
    authzV1_fail_("SESSION_INVALID");
  }

  const user = userRows[0];
  if (
    authzV1_status_(authzV1_value_(user, users.headerMap, "Status")) !==
    "ACTIVE"
  ) {
    authzV1_fail_("USER_INACTIVE");
  }

  const roles = authzV1_readTable_(
    ss,
    "Roles",
    ["RoleID", "RoleCode", "RoleName", "Description", "Status"]
  );
  const userRoles = authzV1_readTable_(
    ss,
    "UserRoles",
    ["ID", "UserID", "RoleID", "RegionID", "AssignedAt", "Status"]
  );
  const rolePermissions = authzV1_readTable_(
    ss,
    "RolePermissions",
    ["ID", "RoleID", "PermissionID", "AssignedAt"]
  );
  const permissions = authzV1_readTable_(
    ss,
    "Permissions",
    ["PermissionID", "PermissionCode", "PermissionName", "Module", "Description"]
  );
  const regions = authzV1_readTable_(
    ss,
    "Regions",
    [
      "RegionID", "RegionCode", "RegionName", "Description",
      "DisplayColor", "Status", "CreatedAt", "UpdatedAt"
    ]
  );
  const regionManagers = authzV1_readTable_(
    ss,
    "RegionManagers",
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

    if (!roleId || !roleCode || !status) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    if (rolesById[roleId] || roleCodes[roleCode]) {
      authzV1_fail_("SCHEMA_INVALID");
    }

    rolesById[roleId] = {
      code: roleCode,
      active: status === "ACTIVE"
    };
    roleCodes[roleCode] = roleId;
  });

  const activeAssignments = [];
  const seenAssignmentIds = Object.create(null);
  const seenAssignmentKeys = Object.create(null);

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

    if (!assignmentId || !roleId || !role) {
      authzV1_fail_("ROLE_ASSIGNMENT_INVALID");
    }
    if (seenAssignmentIds[assignmentId]) {
      authzV1_fail_("ROLE_ASSIGNMENT_INVALID");
    }
    seenAssignmentIds[assignmentId] = true;

    if (!role.active) {
      return;
    }

    const assignmentKey = roleId + "|" + regionId;
    if (seenAssignmentKeys[assignmentKey]) {
      authzV1_fail_("ROLE_ASSIGNMENT_INVALID");
    }
    seenAssignmentKeys[assignmentKey] = true;
    activeAssignments.push({
      roleId: roleId,
      roleCode: role.code,
      regionId: regionId
    });
  });

  const managerRegionsFromRoles = Object.create(null);
  activeAssignments.forEach(function (assignment) {
    if (assignment.roleCode === "REGION_MANAGER" && assignment.regionId) {
      managerRegionsFromRoles[assignment.regionId] = true;
    }
  });

  const managerRegionsFromSheet = Object.create(null);
  const seenManagerAssignments = Object.create(null);
  const seenManagerAssignmentIds = Object.create(null);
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
    const key = regionId;
    if (
      !assignmentId ||
      !regionId ||
      seenManagerAssignmentIds[assignmentId] ||
      seenManagerAssignments[key]
    ) {
      authzV1_fail_("REGION_ASSIGNMENT_CONFLICT");
    }

    seenManagerAssignmentIds[assignmentId] = true;
    seenManagerAssignments[key] = true;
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
    if (!regionId || !status || activeRegions[regionId] !== undefined) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    activeRegions[regionId] = status === "ACTIVE";
  });

  const permissionById = Object.create(null);
  const permissionCodes = Object.create(null);
  const hasPermissionStatus =
    permissions.headerMap.Status !== undefined;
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

    if (!permissionId || !permissionCode || !status) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    if (
      permissionById[permissionId] !== undefined ||
      permissionCodes[permissionCode] !== undefined
    ) {
      authzV1_fail_("SCHEMA_INVALID");
    }

    permissionById[permissionId] = {
      code: permissionCode,
      active: status === "ACTIVE"
    };
    permissionCodes[permissionCode] = true;
  });

  const activeRoleIds = Object.create(null);
  const roleIdList = [];
  const regionIdSet = Object.create(null);
  activeAssignments.forEach(function (assignment) {
    if (!activeRoleIds[assignment.roleId]) {
      activeRoleIds[assignment.roleId] = true;
      roleIdList.push(assignment.roleId);
    }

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
    if (
      authzV1_isBlankRow_(row) ||
      !activeRoleIds[authzV1_value_(row, rolePermissions.headerMap, "RoleID")]
    ) {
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
    if (
      !rolePermissionId ||
      !permissionId ||
      seenRolePermissionIds[rolePermissionId]
    ) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    seenRolePermissionIds[rolePermissionId] = true;

    const permission = permissionById[permissionId];
    if (permission && permission.active) {
      grantedPermissionCodes[permission.code] = true;
    }
  });

  const grantedPermissionList = Object.keys(grantedPermissionCodes);
  const regionIdList = Object.keys(regionIdSet);
  const isSuperAdmin = roleIdList.some(function (roleId) {
    return rolesById[roleId].code === "SUPER_ADMIN";
  });

  const actor = {
    UserID: userId,
    FullName: authzV1_value_(user, users.headerMap, "FullName"),
    Mobile: authzV1_value_(user, users.headerMap, "Mobile"),
    Status: "ACTIVE",
    RoleIDs: Object.freeze(roleIdList),
    PermissionCodes: Object.freeze(grantedPermissionList),
    RegionIDs: Object.freeze(regionIdList),
    IsSuperAdmin: isSuperAdmin
  };

  Object.defineProperty(actor, AUTHZ_V1_ACTOR_BRAND_, {
    value: true,
    enumerable: false,
    writable: false,
    configurable: false
  });

  return Object.freeze(actor);
}

function authzV1_requirePermission_(actor, permissionCode) {
  authzV1_assertActor_(actor);

  if (
    typeof permissionCode !== "string" ||
    !permissionCode.trim()
  ) {
    authzV1_fail_("PERMISSION_INVALID");
  }

  const requestedCode = permissionCode.trim();
  if (actor.PermissionCodes.indexOf(requestedCode) < 0) {
    authzV1_fail_("PERMISSION_DENIED");
  }

  return actor;
}

function authzV1_requireRegionAccess_(actor, regionId) {
  authzV1_assertActor_(actor);

  if (typeof regionId !== "string" || !regionId.trim()) {
    authzV1_fail_("REGION_INVALID");
  }

  const requestedRegionId = regionId.trim();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    authzV1_fail_("SCHEMA_INVALID");
  }

  const regions = authzV1_readTable_(
    ss,
    "Regions",
    [
      "RegionID", "RegionCode", "RegionName", "Description",
      "DisplayColor", "Status", "CreatedAt", "UpdatedAt"
    ]
  );
  const matchingRegions = regions.rows.filter(function (row) {
    return authzV1_value_(row, regions.headerMap, "RegionID") ===
      requestedRegionId;
  });

  if (matchingRegions.length !== 1) {
    authzV1_fail_("REGION_UNKNOWN");
  }
  if (
    authzV1_status_(
      authzV1_value_(matchingRegions[0], regions.headerMap, "Status")
    ) !== "ACTIVE"
  ) {
    authzV1_fail_("REGION_INACTIVE");
  }

  if (
    !actor.IsSuperAdmin &&
    actor.RegionIDs.indexOf(requestedRegionId) < 0
  ) {
    authzV1_fail_("REGION_ACCESS_DENIED");
  }

  return actor;
}

function authzV1_authorize_(
  token,
  permissionCode,
  regionId,
  requiresRegion
) {
  if (typeof requiresRegion !== "boolean") {
    authzV1_fail_("REGION_SCOPE_REQUIRED");
  }

  const actor = authzV1_requireActor_(token);
  authzV1_requirePermission_(actor, permissionCode);

  if (requiresRegion) {
    authzV1_requireRegionAccess_(actor, regionId);
  } else if (regionId !== undefined && regionId !== null && regionId !== "") {
    authzV1_fail_("REGION_SCOPE_INVALID");
  }

  return actor;
}

function authzV1_requireOwnership_(actor, resourceType, resourceId) {
  authzV1_assertActor_(actor);

  if (
    (typeof resourceId !== "string" && typeof resourceId !== "number") ||
    !String(resourceId).trim()
  ) {
    authzV1_fail_("OWNERSHIP_DENIED");
  }

  const id = String(resourceId).trim();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    authzV1_fail_("SCHEMA_INVALID");
  }

  if (resourceType === "DRIVER_PROFILE") {
    const table = authzV1_readTable_(
      ss, "DriverProfiles", ["DriverID", "UserID"]
    );
    const row = authzV1_findUniqueRow_(
      table, "DriverID", id, "OWNERSHIP_DENIED"
    );
    if (authzV1_value_(row, table.headerMap, "UserID") !== actor.UserID) {
      authzV1_fail_("OWNERSHIP_DENIED");
    }
    return true;
  }

  if (resourceType === "TRIP_PASSENGER") {
    const table = authzV1_readTable_(
      ss, "Trips", ["TripID", "PassengerID"]
    );
    const row = authzV1_findUniqueRow_(
      table, "TripID", id, "OWNERSHIP_DENIED"
    );
    if (
      authzV1_value_(row, table.headerMap, "PassengerID") !== actor.UserID
    ) {
      authzV1_fail_("OWNERSHIP_DENIED");
    }
    return true;
  }

  if (resourceType === "TRIP_DRIVER") {
    const trips = authzV1_readTable_(
      ss, "Trips", ["TripID", "DriverID"]
    );
    const trip = authzV1_findUniqueRow_(
      trips, "TripID", id, "OWNERSHIP_DENIED"
    );
    const profiles = authzV1_readTable_(
      ss, "DriverProfiles", ["DriverID", "UserID"]
    );
    const profile = authzV1_findUniqueRow_(
      profiles, "UserID", actor.UserID, "OWNERSHIP_DENIED"
    );
    if (
      !authzV1_value_(trip, trips.headerMap, "DriverID") ||
      authzV1_value_(trip, trips.headerMap, "DriverID") !==
        authzV1_value_(profile, profiles.headerMap, "DriverID")
    ) {
      authzV1_fail_("OWNERSHIP_DENIED");
    }
    return true;
  }

  if (resourceType === "DRIVER_DOCUMENT") {
    const documents = authzV1_readTable_(
      ss, "DriverDocuments", ["DocumentID", "DriverID"]
    );
    const document = authzV1_findUniqueRow_(
      documents, "DocumentID", id, "OWNERSHIP_DENIED"
    );
    authzV1_requireDriverProfileOwner_(
      ss,
      actor.UserID,
      authzV1_value_(document, documents.headerMap, "DriverID")
    );
    return true;
  }

  if (resourceType === "DRIVER_VEHICLE") {
    const vehicles = authzV1_readTable_(
      ss, "Vehicles", ["VehicleID", "DriverID"]
    );
    const vehicle = authzV1_findUniqueRow_(
      vehicles, "VehicleID", id, "OWNERSHIP_DENIED"
    );
    authzV1_requireDriverProfileOwner_(
      ss,
      actor.UserID,
      authzV1_value_(vehicle, vehicles.headerMap, "DriverID")
    );
    return true;
  }

  authzV1_fail_("OWNERSHIP_RESOURCE_UNSUPPORTED");
}

function authzV1_requireDriverProfileOwner_(ss, userId, driverId) {
  if (!driverId) {
    authzV1_fail_("OWNERSHIP_DENIED");
  }

  const profiles = authzV1_readTable_(
    ss, "DriverProfiles", ["DriverID", "UserID"]
  );
  const profile = authzV1_findUniqueRow_(
    profiles, "DriverID", driverId, "OWNERSHIP_DENIED"
  );
  if (authzV1_value_(profile, profiles.headerMap, "UserID") !== userId) {
    authzV1_fail_("OWNERSHIP_DENIED");
  }
}

function authzV1_assertActor_(actor) {
  if (
    !actor ||
    actor[AUTHZ_V1_ACTOR_BRAND_] !== true ||
    !Object.isFrozen(actor) ||
    !Object.isFrozen(actor.RoleIDs) ||
    !Object.isFrozen(actor.PermissionCodes) ||
    !Object.isFrozen(actor.RegionIDs) ||
    !actor.UserID ||
    actor.Status !== "ACTIVE"
  ) {
    authzV1_fail_("ACTOR_INVALID");
  }
}

function authzV1_readTable_(ss, sheetName, requiredHeaders) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 1) {
    authzV1_fail_("SCHEMA_INVALID");
  }

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0]
    .map(function (value) {
      return String(value).trim();
    });
  const headerMap = Object.create(null);

  headers.forEach(function (header, index) {
    if (!header || headerMap[header] !== undefined) {
      authzV1_fail_("SCHEMA_INVALID");
    }
    headerMap[header] = index;
  });

  if (requiredHeaders.some(function (header) {
    return headerMap[header] === undefined;
  })) {
    authzV1_fail_("SCHEMA_INVALID");
  }

  const rows = sheet.getLastRow() > 1
    ? sheet.getRange(
      2,
      1,
      sheet.getLastRow() - 1,
      headers.length
    ).getValues()
    : [];

  return {
    sheet: sheet,
    headerMap: headerMap,
    rows: rows
  };
}

function authzV1_findUniqueRow_(table, keyColumn, keyValue, errorCode) {
  const matches = table.rows.filter(function (row) {
    return authzV1_value_(row, table.headerMap, keyColumn) === keyValue;
  });
  if (matches.length !== 1) {
    authzV1_fail_(errorCode);
  }
  return matches[0];
}

function authzV1_value_(row, headerMap, columnName) {
  const index = headerMap[columnName];
  return index === undefined ? "" : String(row[index] === null ? "" : row[index]).trim();
}

function authzV1_status_(value) {
  return String(value || "").trim().toUpperCase();
}

function authzV1_isBlankRow_(row) {
  return row.every(function (value) {
    return value === "" || value === null;
  });
}

function authzV1_sameKeys_(left, right) {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length &&
    leftKeys.every(function (key, index) {
      return key === rightKeys[index];
    });
}

function authzV1_fail_(code) {
  throw new Error("AUTHZ_" + code);
}
