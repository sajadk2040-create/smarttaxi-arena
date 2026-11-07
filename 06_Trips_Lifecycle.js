const TRIP_REGION_RESOLUTION_STATUS = Object.freeze({
  PENDING: "PENDING",
  VERIFIED: "VERIFIED",
  FAILED: "FAILED",
  REVIEW_REQUIRED: "REVIEW_REQUIRED"
});

function tripV1_withFreshActorUnderLock_(token, action) {
  const ss = driverRegionV1_getSpreadsheet_();
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (error) {
    driverRegionV1_fail_("LOCK_TIMEOUT");
  }
  try {
    const fresh = driverRegionV1_buildFreshActorUnderLock_(ss, token);
    const sessionSheet = ss.getSheetByName("AuthSessions");
    const activityColumn = fresh.session.headerMap.LastActivityAt;
    if (!sessionSheet || typeof activityColumn !== "number") {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }
    sessionSheet.getRange(fresh.session.rowNumber, activityColumn + 1)
      .setValue(new Date());
    return action(ss, fresh.actor);
  } finally {
    lock.releaseLock();
  }
}

function tripV1_api_(token, action, successMessage) {
  const response = driverRegionV1_api_(token, function (_actor, suppliedToken) {
    return tripV1_withFreshActorUnderLock_(
      suppliedToken, action
    );
  }, successMessage, true);
  return response.success ? response.data : response;
}

function tripV1_testExecutionBlocked_() {
  throw new Error("اجرای توابع آزمایشی از رابط عمومی مجاز نیست.");
}

function tripV1_findTrip_(ss, tripId) {
  const id = driverRegionV1_validateId_(tripId, "TRIP_NOT_FOUND");
  const table = driverRegionV1_readTable_(
    ss, "Trips", ["TripID", "PassengerID", "DriverID", "RegionID", "TripStatus"]
  );
  return driverRegionV1_findUnique_(
    table, "TripID", id, "TRIP_NOT_FOUND"
  );
}

function tripV1_tripValue_(trip, column) {
  const values = trip && trip.values ? trip.values : trip;
  const value = values && values[column];
  return value === null || value === undefined
    ? ""
    : String(value).trim();
}

function tripV1_hasServerVerifiedRegion_(ss, trip) {
  const regionId = tripV1_tripValue_(trip, "RegionID");
  const boundaryVersion = tripV1_tripValue_(trip, "BoundaryVersion");
  if (!regionId || !boundaryVersion) return false;

  const boundaries = driverRegionV1_readTable_(
    ss, "RegionBoundaries",
    ["BoundaryID", "RegionID", "GeoJSON", "Version"]
  );
  const matchingBoundaries = boundaries.rows.filter(function (row) {
    return driverRegionV1_value_(row, "RegionID") === regionId &&
      driverRegionV1_value_(row, "Version") === boundaryVersion &&
      !!driverRegionV1_value_(row, "GeoJSON");
  });
  if (matchingBoundaries.length !== 1) return false;

  // Only a future server-side origin resolver may create this evidence.
  const events = driverRegionV1_readTable_(
    ss, "TripEvents", ["TripID", "EventType", "MetadataJSON"]
  );
  const tripId = tripV1_tripValue_(trip, "TripID");
  const verificationEvents = events.rows.filter(function (row) {
    return driverRegionV1_value_(row, "TripID") === tripId &&
      driverRegionV1_value_(row, "EventType") === "TRIP_REGION_VERIFIED";
  });
  if (verificationEvents.length !== 1) return false;

  let metadata;
  try {
    metadata = JSON.parse(
      driverRegionV1_value_(verificationEvents[0], "MetadataJSON") || "{}"
    );
  } catch (error) {
    driverRegionV1_fail_("TRIP_REGION_UNVERIFIED");
  }
  return metadata &&
    metadata.regionSource === "SERVER_ORIGIN" &&
    metadata.regionId === regionId &&
    metadata.boundaryVersion === boundaryVersion;
}

function tripV1_requireServerVerifiedRegion_(ss, trip) {
  if (!tripV1_hasServerVerifiedRegion_(ss, trip)) {
    driverRegionV1_fail_("TRIP_REGION_UNVERIFIED");
  }
}

function tripV1_escapeFormulaText_(value) {
  if (
    typeof value === "string" &&
    /^[\s\x00-\x1F\x7F-\x9F]*[=+\-@]/.test(value)
  ) {
    return "'" + value;
  }
  return value;
}

function tripV1_safeProposedFare_(value) {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed && Number.isFinite(Number(trimmed))) {
    return Number(trimmed);
  }
  return tripV1_escapeFormulaText_(value);
}

function tripV1_driverForActor_(ss, actor) {
  authzV1_assertActor_(actor);
  const profiles = driverRegionV1_readProfiles_(ss);
  const matches = profiles.rows.filter(function (row) {
    return driverRegionV1_value_(row, "UserID") === actor.UserID;
  });
  if (!matches.length) return null;
  if (matches.length !== 1) {
    driverRegionV1_fail_("DRIVER_LINK_INVALID");
  }
  return driverRegionV1_resolveDriver_(
    ss, driverRegionV1_value_(matches[0], "DriverID"), true
  );
}

function tripV1_hasRole_(ss, actor, roleCode) {
  const roles = driverRegionV1_readTable_(
    ss, "Roles", ["RoleID", "RoleCode", "Status"]
  );
  const roleIds = Object.create(null);
  roles.rows.forEach(function (row) {
    if (
      driverRegionV1_status_(row.values.Status) === "ACTIVE" &&
      driverRegionV1_status_(row.values.RoleCode) === roleCode
    ) {
      roleIds[driverRegionV1_value_(row, "RoleID")] = true;
    }
  });
  return actor.RoleIDs.some(function (roleId) {
    return !!roleIds[roleId];
  });
}

function tripV1_requirePassenger_(ss, actor) {
  authzV1_assertActor_(actor);
  authzV1_requirePermission_(actor, "self.trips");
  if (!tripV1_hasRole_(ss, actor, "PASSENGER")) {
    authzV1_fail_("PERMISSION_DENIED");
  }
}

function tripV1_requireTripAccess_(
  ss, actor, trip, permissionCode, allowAssignedDriver
) {
  authzV1_assertActor_(actor);
  if (
    driverRegionV1_value_(trip, "PassengerID") === actor.UserID &&
    actor.PermissionCodes.indexOf("self.trips") >= 0
  ) {
    return { type: "PASSENGER" };
  }
  if (allowAssignedDriver && driverRegionV1_value_(trip, "DriverID")) {
    const driver = tripV1_driverForActor_(ss, actor);
    if (
      driver &&
      driver.id === driverRegionV1_value_(trip, "DriverID")
    ) {
      authzV1_requirePermission_(actor, "self.trips");
      tripV1_requireServerVerifiedRegion_(ss, trip);
      return { type: "DRIVER", driver: driver };
    }
  }
  if (actor.IsSuperAdmin === true) {
    authzV1_requirePermission_(actor, permissionCode);
    return { type: "SUPER_ADMIN" };
  }
  authzV1_requirePermission_(actor, permissionCode);
  tripV1_requireServerVerifiedRegion_(ss, trip);
  driverRegionV1_requireRegionAccess_(
    actor, driverRegionV1_value_(trip, "RegionID")
  );
  return { type: "MANAGER" };
}

function tripV1_requireTripManagementAccess_(ss, actor, trip) {
  authzV1_assertActor_(actor);
  const isOwner =
    tripV1_tripValue_(trip, "PassengerID") === actor.UserID &&
    actor.PermissionCodes.indexOf("self.trips") >= 0;
  if (!isOwner) {
    authzV1_requirePermission_(actor, "trips.manage");
  }
  tripV1_requireServerVerifiedRegion_(ss, trip);
  if (isOwner || actor.IsSuperAdmin === true) return;
  driverRegionV1_requireRegionAccess_(
    actor, tripV1_tripValue_(trip, "RegionID")
  );
}

function tripV1_requireDriverMembership_(ss, driverId, regionId) {
  return driverRegionV1_requireDriverMembershipInRegion_(
    ss, driverId, regionId, new Date()
  );
}

function tripV1_actorRole_(ss, actor) {
  if (actor.IsSuperAdmin) return "SUPER_ADMIN";
  const roles = driverRegionV1_readTable_(
    ss, "Roles", ["RoleID", "RoleCode", "Status"]
  );
  const activeRoleIds = Object.create(null);
  roles.rows.forEach(function (row) {
    if (
      driverRegionV1_status_(row.values.Status) === "ACTIVE" &&
      actor.RoleIDs.indexOf(
        driverRegionV1_value_(row, "RoleID")
      ) >= 0
    ) {
      activeRoleIds[driverRegionV1_value_(row, "RoleCode")] = true;
    }
  });
  if (activeRoleIds.REGION_MANAGER) return "REGION_MANAGER";
  if (tripV1_driverForActor_(ss, actor)) return "DRIVER";
  if (activeRoleIds.PASSENGER) return "PASSENGER";
  return "USER";
}

function initializeTripDatabase_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const schemas = {
    Trips: [
      "TripID",
      "ClientRequestID",
      "TripCode",
      "PassengerID",
      "DriverID",
      "VehicleID",
      "VehicleTypeID",

      "RegionID",
      "BoundaryID",
      "BoundaryVersion",
      "RegionResolutionStatus",
      "PricingPolicyID",
      "PricingPolicyVersion",

      "TripType",
      "TripStatus",
      "PaymentMethod",

      "OriginTitle",
      "OriginAddress",
      "OriginLatitude",
      "OriginLongitude",

      "DestinationTitle",
      "DestinationAddress",
      "DestinationLatitude",
      "DestinationLongitude",

      "RequestedAt",
      "AcceptedAt",
      "DriverArrivedAt",
      "StartedAt",
      "CompletedAt",
      "CancelledAt",

      "EstimatedDistanceMeters",
      "ActualDistanceMeters",
      "EstimatedDurationMinutes",
      "ActualDurationMinutes",

      "EstimatedFareRial",
      "FinalFareRial",
      "PassengerProposedFareRial",
      "DriverProposedFareRial",
      "ApprovedFareRial",

      "PassengerNote",
      "DriverNote",

      "CancellationReason",
      "CancelledBy",

      "CreatedAt",
      "UpdatedAt",
      "CreatedBy"
    ],

    TripStops: [
      "StopID",
      "TripID",
      "StopOrder",
      "StopType",
      "Title",
      "Address",
      "Latitude",
      "Longitude",
      "ArrivalAt",
      "DepartureAt",
      "WaitingMinutes",
      "StopStatus",
      "CreatedAt"
    ],

    TripEvents: [
      "EventID",
      "TripID",
      "EventType",
      "PreviousStatus",
      "NewStatus",
      "ActorID",
      "ActorRole",
      "Description",
      "MetadataJSON",
      "CreatedAt"
    ],

    TripFareBreakdowns: [
      "BreakdownID",
      "TripID",
      "FareComponent",
      "ComponentTitle",
      "CalculationType",
      "Quantity",
      "UnitPriceRial",
      "AmountRial",
      "IsRefundable",
      "CreatedAt"
    ]
  };

  const results = [];

  Object.keys(schemas).forEach(sheetName => {
    let sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }

    const headers = schemas[sheetName];

    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers]);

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

    results.push({
      sheet: sheetName,
      columns: headers.length,
      status: "READY"
    });
  });

  ss.setSpreadsheetTimeZone("Asia/Tehran");

  return {
    success: true,
    timezone: "Asia/Tehran",
    sheets: results
  };
}

function testTripDatabaseInitialization_() {
  tripV1_testExecutionBlocked_();
  const result = initializeTripDatabase_();

  Logger.log(JSON.stringify(result, null, 2));

  if (!result.success) {
    throw new Error("ایجاد دیتابیس سفر ناموفق بود.");
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const requiredSheets = [
    "Trips",
    "TripStops",
    "TripEvents",
    "TripFareBreakdowns"
  ];

  requiredSheets.forEach(name => {
    const sheet = ss.getSheetByName(name);

    if (!sheet || sheet.getLastRow() < 1) {
      throw new Error("جدول " + name + " ایجاد نشده است.");
    }
  });

  Logger.log("TRIP DATABASE INITIALIZATION TEST PASSED");
}

function createTripRequest(token, payload) {
  return tripV1_api_(token, function (ss, actor) {
    tripV1_requirePassenger_(ss, actor);
    return tripV1_createTripRequest_(ss, payload, actor);
  }, "درخواست سفر با موفقیت ثبت شد.");
}

function tripV1_createTripRequest_(ss, payload, actor) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('اطلاعات درخواست سفر معتبر نیست.');
    }

    const required = [
      'regionId',
      'tripType',
      'paymentMethod',
      'originTitle',
      'originAddress',
      'originLatitude',
      'originLongitude',
      'destinationTitle',
      'destinationAddress',
      'destinationLatitude',
      'destinationLongitude'
    ];

    required.forEach(function (field) {
      if (
        payload[field] === undefined ||
        payload[field] === null ||
        String(payload[field]).trim() === ''
      ) {
        throw new Error('تکمیل فیلد الزامی است: ' + field);
      }
    });

    const validTripTypes = [
      'ONE_WAY',
      'ROUND_TRIP',
      'MULTI_STOP',
      'DELIVERY'
    ];

    const validPaymentMethods = [
      'CASH',
      'ONLINE'
    ];

    if (!validTripTypes.includes(payload.tripType)) {
      throw new Error('نوع سفر معتبر نیست.');
    }

    if (!validPaymentMethods.includes(payload.paymentMethod)) {
      throw new Error('روش پرداخت معتبر نیست.');
    }

    function validateCoordinate(value, min, max, title) {
      const number = Number(value);

      if (!Number.isFinite(number) || number < min || number > max) {
        throw new Error(title + ' معتبر نیست.');
      }

      return number;
    }

    const originLat = validateCoordinate(
      payload.originLatitude, -90, 90, 'عرض جغرافیایی مبدأ'
    );

    const originLng = validateCoordinate(
      payload.originLongitude, -180, 180, 'طول جغرافیایی مبدأ'
    );

    const destinationLat = validateCoordinate(
      payload.destinationLatitude, -90, 90, 'عرض جغرافیایی مقصد'
    );

    const destinationLng = validateCoordinate(
      payload.destinationLongitude, -180, 180, 'طول جغرافیایی مقصد'
    );

    const tripsSheet = ss.getSheetByName('Trips');
    const eventsSheet = ss.getSheetByName('TripEvents');
    const regionsSheet = ss.getSheetByName('Regions');

    if (!tripsSheet || !eventsSheet || !regionsSheet) {
      throw new Error('یکی از شیت‌های موردنیاز پیدا نشد.');
    }

    function getHeaderMap(sheet) {
      const headers = sheet.getRange(
        1, 1, 1, sheet.getLastColumn()
      ).getValues()[0];

      const map = {};
      headers.forEach(function (header, index) {
        map[String(header).trim()] = index;
      });

      return map;
    }

    // The requested region remains unverified until origin-based resolution.
    const requestedRegionId = driverRegionV1_validateId_(
      payload.regionId, "REGION_ID_INVALID"
    );
    driverRegionV1_requireActiveRegion_(ss, requestedRegionId);

    const tripId = Utilities.getUuid();
    const now = new Date();

    const tripCode = 'TR-' +
      Utilities.formatDate(
        now,
        'Asia/Tehran',
        'yyyyMMdd-HHmmss'
      ) +
      '-' +
      Math.floor(Math.random() * 900 + 100);

    const tripHeaders = getHeaderMap(tripsSheet);

    const tripData = {
      TripID: tripId,
      TripCode: tripCode,
      PassengerID: actor.UserID,
      RegionID: requestedRegionId,
      BoundaryVersion: '',
      TripType: payload.tripType,
      TripStatus: 'REQUESTED',
      PaymentMethod: payload.paymentMethod,

      OriginTitle: String(payload.originTitle).trim(),
      OriginAddress: String(payload.originAddress).trim(),
      OriginLatitude: originLat,
      OriginLongitude: originLng,

      DestinationTitle: String(payload.destinationTitle).trim(),
      DestinationAddress: String(payload.destinationAddress).trim(),
      DestinationLatitude: destinationLat,
      DestinationLongitude: destinationLng,

      RequestedAt: now,
      CreatedAt: now,
      UpdatedAt: now,
      CreatedBy: actor.UserID,

      PassengerNote: payload.passengerNote || '',
      PassengerProposedFareRial: tripV1_safeProposedFare_(
        payload.passengerProposedFareRial || ''
      )
    };

    const tripRow = new Array(tripsSheet.getLastColumn()).fill('');

    Object.keys(tripData).forEach(function (key) {
      if (tripHeaders[key] !== undefined) {
        tripRow[tripHeaders[key]] = tripData[key];
      }
    });

    tripsSheet.appendRow(tripRow.map(tripV1_escapeFormulaText_));

    // ثبت رویداد اولیه سفر
    const eventHeaders = getHeaderMap(eventsSheet);

    const eventData = {
      EventID: Utilities.getUuid(),
      TripID: tripId,
      EventType: 'TRIP_REQUESTED',
      PreviousStatus: '',
      NewStatus: 'REQUESTED',
      ActorID: actor.UserID,
      ActorRole: tripV1_actorRole_(ss, actor),
      Description: 'درخواست سفر توسط مسافر ثبت شد.',
      MetadataJSON: JSON.stringify({
        regionId: requestedRegionId,
        regionSource: 'CLIENT_UNVERIFIED',
        tripType: payload.tripType,
        paymentMethod: payload.paymentMethod
      }),
      CreatedAt: now
    };

    const eventRow = new Array(
      eventsSheet.getLastColumn()
    ).fill('');

    Object.keys(eventData).forEach(function (key) {
      if (eventHeaders[key] !== undefined) {
        eventRow[eventHeaders[key]] = eventData[key];
      }
    });

    eventsSheet.appendRow(eventRow.map(tripV1_escapeFormulaText_));

    return {
      success: true,
      message: 'درخواست سفر با موفقیت ثبت شد.',
      tripId: tripId,
      tripCode: tripCode,
      tripStatus: 'REQUESTED',
      regionId: requestedRegionId,
      regionVerified: false
    };
}

function testCreateTripRequest_() {
  tripV1_testExecutionBlocked_();

  const TEST_PASSENGER_ID = 'TEST_PASSENGER_6fd71315-d299-40e2-a62d-ceb23b7fd136';
  const TEST_REGION_ID = 'TEST_REGION_001';

  const payload = {
    passengerId: TEST_PASSENGER_ID,
    regionId: TEST_REGION_ID,

    tripType: 'ONE_WAY',
    paymentMethod: 'CASH',

    originTitle: 'مبدأ آزمایشی',
    originAddress: 'شیراز، محدوده بنکداران',
    originLatitude: 29.6100,
    originLongitude: 52.5400,

    destinationTitle: 'مقصد آزمایشی',
    destinationAddress: 'شیراز، مقصد آزمایشی',
    destinationLatitude: 29.6200,
    destinationLongitude: 52.5500,

    passengerNote: 'درخواست سفر آزمایشی',
    passengerProposedFareRial: 0
  };

  const result = createTripRequest(
    payload,
    TEST_PASSENGER_ID
  );

  Logger.log(JSON.stringify(result, null, 2));

  if (!result.success) {
    throw new Error('ثبت درخواست سفر ناموفق بود.');
  }

  Logger.log('TRIP REQUEST TEST PASSED');
}

function inspectTestPassengers_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName('Users');

  if (!sheet) {
    throw new Error('شیت Users پیدا نشد.');
  }

  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim());

  const idIndex = headers.indexOf('UserID');
  const statusIndex = headers.indexOf('Status');
  const roleIndex = headers.indexOf('Role');

  if (idIndex === -1) {
    throw new Error('ستون UserID در شیت Users وجود ندارد.');
  }

  const result = [];

  for (let i = 1; i < data.length; i++) {
    const id = data[i][idIndex];

    if (!id) continue;

    result.push({
      row: i + 1,
      userId: String(id),
      status: statusIndex >= 0 ? data[i][statusIndex] : 'ستون ندارد',
      role: roleIndex >= 0 ? data[i][roleIndex] : 'ستون ندارد'
    });
  }

  Logger.log(JSON.stringify({
    headers: headers,
    users: result
  }, null, 2));
}

function createTestPassenger_() {
  tripV1_testExecutionBlocked_();
  const lock = LockService.getScriptLock();

  if (!lock.tryLock(20000)) {
    throw new Error('سامانه مشغول است.');
  }

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const usersSheet = ss.getSheetByName('Users');
    const rolesSheet = ss.getSheetByName('Roles');
    const userRolesSheet = ss.getSheetByName('UserRoles');

    if (!usersSheet || !rolesSheet || !userRolesSheet) {
      throw new Error('یکی از شیت‌های کاربران یا نقش‌ها وجود ندارد.');
    }

    function headersOf(sheet) {
      return sheet.getRange(1, 1, 1, sheet.getLastColumn())
        .getValues()[0].map(h => String(h).trim());
    }

    function appendObject(sheet, obj) {
      const headers = headersOf(sheet);
      const row = headers.map(h =>
        Object.prototype.hasOwnProperty.call(obj, h) ? obj[h] : ''
      );
      sheet.appendRow(row);
    }

    const roleHeaders = headersOf(rolesSheet);
    const roleCodeIndex = roleHeaders.indexOf('RoleCode');
    const roleIdIndex = roleHeaders.indexOf('RoleID');

    if (roleCodeIndex < 0 || roleIdIndex < 0) {
      throw new Error('ستون‌های RoleCode و RoleID در Roles پیدا نشدند.');
    }

    const roles = rolesSheet.getDataRange().getValues();
    let passengerRoleId = '';

    for (let i = 1; i < roles.length; i++) {
      if (String(roles[i][roleCodeIndex]).trim() === 'PASSENGER') {
        passengerRoleId = String(roles[i][roleIdIndex]).trim();
        break;
      }
    }

    if (!passengerRoleId) {
      throw new Error('نقش PASSENGER در شیت Roles پیدا نشد.');
    }

    const userId = 'TEST_PASSENGER_' + Utilities.getUuid();
    const now = new Date();

    appendObject(usersSheet, {
      UserID: userId,
      FullName: 'مسافر آزمایشی',
      Mobile: '',
      Email: '',
      PasswordHash: '',
      PasswordSalt: '',
      PasswordIterations: '',
      PasswordAlgorithm: '',
      Status: 'ACTIVE',
      CreatedAt: now,
      UpdatedAt: now
    });

    const userRoleHeaders = headersOf(userRolesSheet);

    if (
      !userRoleHeaders.includes('UserID') ||
      !userRoleHeaders.includes('RoleID')
    ) {
      throw new Error('ساختار شیت UserRoles معتبر نیست.');
    }

    appendObject(userRolesSheet, {
      UserRoleID: Utilities.getUuid(),
      UserID: userId,
      RoleID: passengerRoleId,
      CreatedAt: now
    });

    const result = {
      success: true,
      userId: userId,
      role: 'PASSENGER',
      status: 'ACTIVE',
      note: 'حساب صرفاً آزمایشی است و ورود واقعی برای آن فعال نشده است.'
    };

    Logger.log(JSON.stringify(result, null, 2));
    return result;

  } finally {
    lock.releaseLock();
  }
}


/* =========================================
   SMART TAXI - TRIP STOPS MANAGEMENT
   Package 3 - Stage 11
========================================= */

function tripStopGetSheet_(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('شیت ' + name + ' پیدا نشد.');
  return sheet;
}

function tripStopGetHeaders_(sheet) {
  if (sheet.getLastRow() < 1) {
    throw new Error('ساختار شیت خالی است: ' + sheet.getName());
  }

  return sheet.getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0].map(String);
}

function tripStopAppendObject_(sheet, data) {
  const headers = tripStopGetHeaders_(sheet);
  const row = headers.map(header =>
    Object.prototype.hasOwnProperty.call(data, header)
      ? tripV1_escapeFormulaText_(data[header])
      : ''
  );
  sheet.appendRow(row);
}

function tripStopReadObjects_(sheet) {
  const headers = tripStopGetHeaders_(sheet);
  if (sheet.getLastRow() < 2) return [];

  return sheet.getRange(
    2, 1, sheet.getLastRow() - 1, headers.length
  ).getValues().map((row, index) => {
    const obj = { _row: index + 2 };
    headers.forEach((header, i) => obj[header] = row[i]);
    return obj;
  });
}

function tripStopFindTrip_(tripId) {
  const sheet = tripStopGetSheet_('Trips');
  const trips = tripStopReadObjects_(sheet);

  return trips.find(t => String(t.TripID) === String(tripId));
}

function tripStopValidateCoordinates_(lat, lng) {
  const latitude = Number(lat);
  const longitude = Number(lng);

  if (!Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 ||
      longitude < -180 || longitude > 180) {
    throw new Error('مختصات جغرافیایی معتبر نیست.');
  }

  return { latitude, longitude };
}

function tripStopAddEvent_(tripId, eventType, actor, description, metadata) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = tripStopGetSheet_('TripEvents');

  tripStopAppendObject_(sheet, {
    EventID: Utilities.getUuid(),
    TripID: tripId,
    EventType: eventType,
    PreviousStatus: '',
    NewStatus: '',
    ActorID: actor.UserID,
    ActorRole: tripV1_actorRole_(ss, actor),
    Description: description,
    MetadataJSON: JSON.stringify(metadata || {}),
    CreatedAt: new Date()
  });
}

/**
 * افزودن توقف جدید به سفر
 * payload:
 * {
 *   tripId, title, address, latitude, longitude
 * }
 */
function addTripStop(token, payload) {
  return tripV1_api_(token, function (ss, actor) {
    const trip = tripV1_findTrip_(ss, payload && payload.tripId);
    tripV1_requireTripManagementAccess_(ss, actor, trip);
    if (driverRegionV1_status_(trip.values.TripStatus) !== "REQUESTED") {
      driverRegionV1_fail_("TRIP_STATE_INVALID");
    }
    return tripV1_addTripStop_(ss, payload, actor);
  }, "توقف سفر ثبت شد.");
}

function tripV1_addTripStop_(ss, payload, actor) {
    if (!payload || !payload.tripId) {
      throw new Error('شناسه سفر الزامی است.');
    }
    if (!payload.title || !payload.address) {
      throw new Error('عنوان و نشانی توقف الزامی است.');
    }

    const coordinates = tripStopValidateCoordinates_(
      payload.latitude,
      payload.longitude
    );

    const stopsSheet = tripStopGetSheet_('TripStops');
    const stops = tripStopReadObjects_(stopsSheet)
      .filter(s =>
        String(s.TripID) === String(payload.tripId) &&
        String(s.StopStatus) !== 'REMOVED'
      );

    const nextOrder = stops.reduce(
      (max, s) => Math.max(max, Number(s.StopOrder) || 0), 0
    ) + 1;

    const stopId = Utilities.getUuid();
    const now = new Date();

    tripStopAppendObject_(stopsSheet, {
      StopID: stopId,
      TripID: payload.tripId,
      StopOrder: nextOrder,
      StopType: 'WAYPOINT',
      Title: String(payload.title).trim(),
      Address: String(payload.address).trim(),
      Latitude: coordinates.latitude,
      Longitude: coordinates.longitude,
      ArrivalAt: '',
      DepartureAt: '',
      WaitingMinutes: 0,
      StopStatus: 'ACTIVE',
      CreatedAt: now
    });

    tripStopAddEvent_(
      payload.tripId,
      'TRIP_STOP_ADDED',
      actor,
      'توقف جدید به سفر اضافه شد.',
      {
        stopId: stopId,
        stopOrder: nextOrder,
        title: payload.title
      }
    );

    return {
      success: true,
      message: 'توقف با موفقیت ثبت شد.',
      stopId: stopId,
      stopOrder: nextOrder
    };

}

/**
 * غیرفعال‌کردن توقف بدون حذف سابقه
 */
function removeTripStop(token, stopId) {
  return tripV1_api_(token, function (ss, actor) {
    const stop = tripStopFindStop_(ss, stopId);
    const trip = tripV1_findTrip_(ss, stop.TripID);
    tripV1_requireTripManagementAccess_(ss, actor, trip);
    if (
      driverRegionV1_status_(trip.values.TripStatus) !== "REQUESTED" ||
      driverRegionV1_status_(stop.StopStatus) === "REMOVED"
    ) {
      driverRegionV1_fail_("TRIP_STATE_INVALID");
    }
    return tripV1_removeTripStop_(ss, stop, trip, actor);
  }, "توقف سفر غیرفعال شد.");
}

function tripStopFindStop_(ss, stopId) {
  const id = driverRegionV1_validateId_(stopId, "TRIP_STOP_NOT_FOUND");
  const sheet = ss.getSheetByName("TripStops");
  if (!sheet) driverRegionV1_fail_("SCHEMA_INVALID");
  const matches = tripStopReadObjects_(sheet).filter(function (stop) {
    return String(stop.StopID) === id;
  });
  if (matches.length !== 1) {
    driverRegionV1_fail_(
      matches.length ? "SCHEMA_INVALID" : "TRIP_STOP_NOT_FOUND"
    );
  }
  return matches[0];
}

function tripV1_removeTripStop_(ss, stop, trip, actor) {
    const sheet = ss.getSheetByName('TripStops');
    const tripId = driverRegionV1_value_(trip, "TripID");

    const headers = tripStopGetHeaders_(sheet);
    const statusColumn = headers.indexOf('StopStatus') + 1;

    if (!statusColumn) {
      throw new Error('ستون StopStatus در شیت وجود ندارد.');
    }

    sheet.getRange(stop._row, statusColumn).setValue('REMOVED');

    tripStopAddEvent_(
      tripId,
      'TRIP_STOP_REMOVED',
      actor,
      'توقف از مسیر سفر غیرفعال شد.',
      { stopId: stop.StopID, title: stop.Title }
    );

    return {
      success: true,
      message: 'توقف با موفقیت غیرفعال شد.',
      stopId: stop.StopID
    };

}

/**
 * دریافت فهرست توقف‌های یک سفر
 */
function getTripStops(token, tripId) {
  return tripV1_api_(token, function (ss, actor) {
    const trip = tripV1_findTrip_(ss, tripId);
    tripV1_requireTripAccess_(
      ss, actor, trip, "trips.view", true
    );
    const sheet = ss.getSheetByName('TripStops');
    if (!sheet) driverRegionV1_fail_("SCHEMA_INVALID");
    return tripStopReadObjects_(sheet)
    .filter(s =>
      String(s.TripID) === String(tripId) &&
      String(s.StopStatus) !== 'REMOVED'
    )
    .sort((a, b) => Number(a.StopOrder) - Number(b.StopOrder))
    .map(s => ({
      stopId: s.StopID,
      order: Number(s.StopOrder),
      title: s.Title,
      address: s.Address,
      latitude: Number(s.Latitude),
      longitude: Number(s.Longitude),
      status: s.StopStatus
    }));
  }, "توقف‌های سفر دریافت شد.");
}

/**
 * تست بسته سوم با سفر آزمایشی ثبت‌شده
 */
function testTripStopsManagement_() {
  tripV1_testExecutionBlocked_();
  const tripId = '6cfa5112-a1d2-465e-bbbf-c5256da2bbe3';
  const actorId = 'TEST_PASSENGER_6fd71315-d299-40e2-a62d-ceb23b7fd136';

  const first = addTripStop({
    tripId: tripId,
    title: 'توقف آزمایشی اول',
    address: 'شیراز، محدوده آزمایشی اول',
    latitude: 29.6100,
    longitude: 52.5300
  }, actorId);

  const second = addTripStop({
    tripId: tripId,
    title: 'توقف آزمایشی دوم',
    address: 'شیراز، محدوده آزمایشی دوم',
    latitude: 29.6200,
    longitude: 52.5400
  }, actorId);

  const stops = getTripStops(tripId);

  if (!first.success || !second.success || stops.length !== 2) {
    throw new Error('تست ثبت و دریافت توقف‌ها ناموفق بود.');
  }

  if (stops[0].order !== 1 || stops[1].order !== 2) {
    throw new Error('ترتیب توقف‌ها صحیح نیست.');
  }

  const removed = removeTripStop(first.stopId, actorId);

  const remaining = getTripStops(tripId);

  if (!removed.success || remaining.length !== 1) {
    throw new Error('تست غیرفعال‌سازی توقف ناموفق بود.');
  }

  const result = {
    success: true,
    tripId: tripId,
    addedStops: 2,
    removedStopId: first.stopId,
    remainingStops: remaining.length,
    remainingStop: remaining[0],
    test: 'TRIP STOPS MANAGEMENT PASSED'
  };

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}


function inspectTripDriverAssignmentReadiness_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const requiredSheets = [
    'Trips',
    'DriverProfiles',
    'Vehicles',
    'DriverSessions',
    'DriverWorkSessions'
  ];

  const result = {
    success: true,
    schemas: {},
    activeDrivers: [],
    activeTrips: [],
    warnings: []
  };

  const data = {};

  requiredSheets.forEach(name => {
    const sheet = ss.getSheetByName(name);

    if (!sheet) {
      throw new Error('شیت موردنیاز پیدا نشد: ' + name);
    }

    const values = sheet.getDataRange().getValues();
    const headers = values.length
      ? values[0].map(String)
      : [];

    result.schemas[name] = headers;

    data[name] = values.slice(1).map((row, index) => {
      const obj = { _row: index + 2 };
      headers.forEach((h, i) => obj[h] = row[i]);
      return obj;
    });
  });

  const profiles = data.DriverProfiles;
  const vehicles = data.Vehicles;
  const driverSessions = data.DriverSessions;
  const workSessions = data.DriverWorkSessions;
  const trips = data.Trips;

  const activeTripStatuses = [
    'ASSIGNED',
    'ACCEPTED',
    'ARRIVED',
    'ON_TRIP',
    'IN_PROGRESS'
  ];

  result.activeTrips = trips
    .filter(t => activeTripStatuses.includes(
      String(t.TripStatus).toUpperCase()
    ))
    .map(t => ({
      tripId: t.TripID,
      tripCode: t.TripCode,
      driverId: t.DriverID,
      regionId: t.RegionID,
      status: t.TripStatus
    }));

  const onlineSessions = workSessions.filter(s =>
    String(s.Status).toUpperCase() === 'ONLINE' &&
    !s.EndedAt
  );

  onlineSessions.forEach(work => {
    const driver = profiles.find(p =>
      String(p.DriverID) === String(work.DriverID)
    );

    const vehicle = vehicles.find(v =>
      String(v.VehicleID) === String(work.VehicleID) &&
      String(v.DriverID) === String(work.DriverID)
    );

    const activeVehicleSession = driverSessions.find(s =>
      String(s.DriverID) === String(work.DriverID) &&
      String(s.VehicleID) === String(work.VehicleID) &&
      String(s.Status).toUpperCase() === 'ACTIVE' &&
      !s.EndedAt
    );

    const hasActiveTrip = result.activeTrips.some(t =>
      String(t.driverId) === String(work.DriverID)
    );

    const checks = {
      driverExists: !!driver,
      driverActive: !!driver &&
        String(driver.ProfileStatus).toUpperCase() === 'ACTIVE',
      vehicleExists: !!vehicle,
      vehicleApproved: !!vehicle &&
        String(vehicle.Status).toUpperCase() === 'APPROVED',
      vehicleVerified: !!vehicle &&
        (vehicle.IsVerified === true ||
         String(vehicle.IsVerified).toUpperCase() === 'TRUE'),
      activeVehicleSession: !!activeVehicleSession,
      regionAssigned: !!work.RegionID,
      noActiveTrip: !hasActiveTrip
    };

    const eligible = Object.values(checks).every(Boolean);

    result.activeDrivers.push({
      driverId: work.DriverID,
      vehicleId: work.VehicleID,
      regionId: work.RegionID,
      workSessionId: work.WorkSessionID,
      workStatus: work.Status,
      eligible: eligible,
      checks: checks
    });
  });

  result.activeDrivers.sort((a, b) =>
    Number(b.eligible) - Number(a.eligible)
  );

  if (!onlineSessions.length) {
    result.warnings.push(
      'هیچ نشست کاری ONLINE پیدا نشد.'
    );
  }

  if (!result.activeDrivers.some(d => d.eligible)) {
    result.warnings.push(
      'در حال حاضر راننده واجد شرایط برای تخصیص پیدا نشد.'
    );
  }

  result.summary = {
    onlineWorkSessions: onlineSessions.length,
    eligibleDrivers: result.activeDrivers.filter(d => d.eligible).length,
    activeTrips: result.activeTrips.length
  };

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}



function inspectDriverAssignmentTestData_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const sheetNames = [
    'Users',
    'DriverProfiles',
    'Vehicles',
    'DriverSessions',
    'DriverWorkSessions',
    'UserRoles'
  ];

  const result = {};

  sheetNames.forEach(name => {
    const sheet = ss.getSheetByName(name);

    if (!sheet) {
      result[name] = { error: 'شیت پیدا نشد' };
      return;
    }

    const values = sheet.getDataRange().getValues();
    const headers = values.length ? values[0].map(String) : [];

    result[name] = {
      headers: headers,
      rows: values.slice(1).map(row => {
        const obj = {};
        headers.forEach((h, i) => {
          const value = row[i];

          // اطلاعات حساس کاربران نمایش داده نشود
          if ([
            'PasswordHash',
            'PasswordSalt',
            'PasswordIterations',
            'PasswordAlgorithm',
            'NationalCode',
            'LicenseNumber'
          ].includes(h)) {
            return;
          }

          obj[h] = value instanceof Date
            ? value.toISOString()
            : value;
        });
        return obj;
      })
    };
  });

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}


function createTripAssignmentTestOnlineSession_() {
  tripV1_testExecutionBlocked_();
  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(20000);

    const driverId = '4bd260d3-a274-4c6b-8cd1-ccfff345f0dc';
    const vehicleId = '694961a7-ff86-4d9b-a3e9-0e79c389c161';
    const regionId = 'TEST_REGION_001';

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    const profileSheet = ss.getSheetByName('DriverProfiles');
    const vehicleSheet = ss.getSheetByName('Vehicles');
    const workSheet = ss.getSheetByName('DriverWorkSessions');
    const sessionSheet = ss.getSheetByName('DriverSessions');

    if (!profileSheet || !vehicleSheet ||
        !workSheet || !sessionSheet) {
      throw new Error('یکی از شیت‌های موردنیاز موجود نیست.');
    }

    function readRows(sheet) {
      const values = sheet.getDataRange().getValues();
      const headers = values[0].map(String);

      return values.slice(1).map(row => {
        const obj = {};
        headers.forEach((h, i) => obj[h] = row[i]);
        return obj;
      });
    }

    const profile = readRows(profileSheet).find(
      x => String(x.DriverID) === driverId
    );

    const vehicle = readRows(vehicleSheet).find(
      x => String(x.VehicleID) === vehicleId &&
           String(x.DriverID) === driverId
    );

    if (!profile ||
        String(profile.ProfileStatus) !== 'ACTIVE') {
      throw new Error('پروفایل راننده فعال نیست.');
    }

    if (!vehicle ||
        String(vehicle.Status) !== 'APPROVED' ||
        vehicle.IsVerified !== true) {
      throw new Error('خودروی راننده تأیید نشده است.');
    }

    const existing = readRows(workSheet).find(
      x => String(x.DriverID) === driverId &&
           String(x.Status).toUpperCase() === 'ONLINE' &&
           !x.EndedAt
    );

    if (existing) {
      throw new Error('برای این راننده نشست آنلاین فعال وجود دارد.');
    }

    const activeVehicleSession = readRows(sessionSheet).find(
      x => String(x.DriverID) === driverId &&
           String(x.VehicleID) === vehicleId &&
           String(x.Status).toUpperCase() === 'ACTIVE' &&
           !x.EndedAt
    );

    if (!activeVehicleSession) {
      throw new Error('نشست فعال خودرو پیدا نشد.');
    }

    const headers = workSheet.getRange(
      1, 1, 1, workSheet.getLastColumn()
    ).getValues()[0].map(String);

    const session = {
      WorkSessionID: Utilities.getUuid(),
      DriverID: driverId,
      VehicleID: vehicleId,
      RegionID: regionId,
      StartedAt: new Date(),
      EndedAt: '',
      Status: 'ONLINE',
      CreatedAt: new Date()
    };

    workSheet.appendRow(
      headers.map(h =>
        Object.prototype.hasOwnProperty.call(session, h)
          ? session[h]
          : ''
      )
    );

    const result = {
      success: true,
      driverId: driverId,
      vehicleId: vehicleId,
      regionId: regionId,
      workSessionId: session.WorkSessionID,
      status: 'ONLINE',
      note: 'نشست صرفاً برای آزمایش تخصیص سفر ایجاد شده است.'
    };

    Logger.log(JSON.stringify(result, null, 2));
    return result;

  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}


/* =========================================
   SMART TAXI
   STAGE 11 - PACKAGE 4
   DRIVER OFFER & TRIP ACCEPTANCE
========================================= */

const TRIP_OFFER_CONFIG = {
  OFFER_DURATION_MINUTES: 2,
  ACTIVE_TRIP_STATUSES: [
    'ASSIGNED',
    'ACCEPTED',
    'ARRIVED',
    'ON_TRIP',
    'IN_PROGRESS'
  ]
};

function initializeTripDriverOffers_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('TripDriverOffers');

  const headers = [
    'OfferID',
    'TripID',
    'DriverID',
    'VehicleID',
    'RegionID',
    'OfferStatus',
    'OfferedAt',
    'ExpiresAt',
    'RespondedAt',
    'ResponseNote',
    'CreatedBy'
  ];

  if (!sheet) {
    sheet = ss.insertSheet('TripDriverOffers');
    sheet.getRange(1, 1, 1, headers.length)
      .setValues([headers]);
  } else {
    const existing = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    headers.forEach(header => {
      if (!existing.includes(header)) {
        sheet.getRange(1, sheet.getLastColumn() + 1)
          .setValue(header);
      }
    });
  }

  return {
    success: true,
    sheet: 'TripDriverOffers',
    columns: sheet.getLastColumn()
  };
}

function tripOfferRead_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (!values.length) return [];

  const headers = values[0].map(String);

  return values.slice(1).map((row, index) => {
    const obj = { _row: index + 2 };
    headers.forEach((h, i) => obj[h] = row[i]);
    return obj;
  });
}

function tripOfferAppend_(sheet, data) {
  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0].map(String);

  sheet.appendRow(headers.map(h =>
    Object.prototype.hasOwnProperty.call(data, h)
      ? tripV1_escapeFormulaText_(data[h])
      : ''
  ));
}

function tripOfferUpdate_(sheet, rowNumber, updates) {
  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0].map(String);

  Object.keys(updates).forEach(key => {
    const col = headers.indexOf(key) + 1;
    if (col > 0) {
      sheet.getRange(rowNumber, col)
        .setValue(tripV1_escapeFormulaText_(updates[key]));
    }
  });
}

function tripOfferGetTrip_(tripId) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName('Trips');

  if (!sheet) throw new Error('شیت Trips پیدا نشد.');

  const trips = tripOfferRead_(sheet);
  const matches = trips.filter(t =>
    String(t.TripID) === String(tripId)
  );

  if (matches.length !== 1) {
    driverRegionV1_fail_(
      matches.length ? "SCHEMA_INVALID" : "TRIP_NOT_FOUND"
    );
  }

  return { sheet, trip: matches[0] };
}

function tripOfferCheckDriver_(
  driverId, vehicleId, regionId, ignoredTripId
) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const profileSheet = ss.getSheetByName('DriverProfiles');
  const vehicleSheet = ss.getSheetByName('Vehicles');
  const vehicleSessionSheet = ss.getSheetByName('DriverSessions');
  const workSheet = ss.getSheetByName('DriverWorkSessions');
  const tripSheet = ss.getSheetByName('Trips');

  if (!profileSheet || !vehicleSheet ||
      !vehicleSessionSheet || !workSheet || !tripSheet) {
    throw new Error('ساختار اطلاعات راننده کامل نیست.');
  }

  const profiles = tripOfferRead_(profileSheet);
  const vehicles = tripOfferRead_(vehicleSheet);
  const vehicleSessions = tripOfferRead_(vehicleSessionSheet);
  const workSessions = tripOfferRead_(workSheet);
  const trips = tripOfferRead_(tripSheet);

  const profileMatches = profiles.filter(p =>
    String(p.DriverID) === String(driverId)
  );
  if (profileMatches.length !== 1) {
    driverRegionV1_fail_(
      profileMatches.length ? "DRIVER_LINK_INVALID" : "DRIVER_NOT_FOUND"
    );
  }
  const profile = profileMatches[0];

  if (!profile ||
      String(profile.ProfileStatus).toUpperCase() !== 'ACTIVE') {
    throw new Error('پروفایل راننده فعال نیست.');
  }

  const vehicleMatches = vehicles.filter(v =>
    String(v.VehicleID) === String(vehicleId) &&
    String(v.DriverID) === String(driverId)
  );
  if (vehicleMatches.length !== 1) {
    driverRegionV1_fail_(
      vehicleMatches.length ? "SCHEMA_INVALID" : "VEHICLE_INVALID"
    );
  }
  const vehicle = vehicleMatches[0];

  if (!vehicle ||
      String(vehicle.Status).toUpperCase() !== 'APPROVED' ||
      !(vehicle.IsVerified === true ||
        String(vehicle.IsVerified).toUpperCase() === 'TRUE')) {
    throw new Error('خودروی راننده تأیید نشده است.');
  }

  const activeVehicleSessions = vehicleSessions.filter(s =>
    String(s.DriverID) === String(driverId) &&
    String(s.Status).toUpperCase() === 'ACTIVE' &&
    !s.EndedAt
  );
  if (
    activeVehicleSessions.length !== 1 ||
    String(activeVehicleSessions[0].VehicleID) !== String(vehicleId)
  ) {
    driverRegionV1_fail_(
      activeVehicleSessions.length > 1
        ? "VEHICLE_SESSION_AMBIGUOUS" : "VEHICLE_SESSION_NOT_FOUND"
    );
  }
  const vehicleSession = activeVehicleSessions[0];

  const onlineWorkSessions = workSessions.filter(s =>
    String(s.DriverID) === String(driverId) &&
    String(s.Status).toUpperCase() === 'ONLINE' &&
    !s.EndedAt
  );
  if (
    onlineWorkSessions.length !== 1 ||
    String(onlineWorkSessions[0].VehicleID) !== String(vehicleId) ||
    String(onlineWorkSessions[0].RegionID) !== String(regionId)
  ) {
    driverRegionV1_fail_(
      onlineWorkSessions.length > 1
        ? "WORK_SESSION_AMBIGUOUS" : "DRIVER_NOT_ONLINE"
    );
  }
  const workSession = onlineWorkSessions[0];

  tripV1_requireDriverMembership_(ss, driverId, regionId);

  const activeTrips = trips.filter(t =>
    String(t.DriverID) === String(driverId) &&
    String(t.TripID) !== String(ignoredTripId || "") &&
    TRIP_OFFER_CONFIG.ACTIVE_TRIP_STATUSES.includes(
      String(t.TripStatus).toUpperCase()
    )
  );

  if (activeTrips.length) {
    throw new Error('راننده در حال حاضر سفر فعال دیگری دارد.');
  }

  return {
    profile,
    vehicle,
    workSession,
    vehicleSession
  };
}

/**
 * پیشنهاد یک سفر به راننده
 */
function offerTripToDriver(token, payload) {
  return tripV1_api_(token, function (ss, actor) {
    authzV1_requirePermission_(actor, "trips.manage");
    if (!payload || !payload.tripId ||
        !payload.driverId || !payload.vehicleId) {
      throw new Error('اطلاعات سفر، راننده و خودرو الزامی است.');
    }
    const tripRecord = tripV1_findTrip_(ss, payload.tripId);
    const trip = tripRecord.values;
    const safePayload = {
      tripId: driverRegionV1_value_(tripRecord, "TripID"),
      driverId: driverRegionV1_validateId_(
        payload.driverId, "DRIVER_ID_INVALID"
      ),
      vehicleId: driverRegionV1_validateId_(
        payload.vehicleId, "VEHICLE_ID_INVALID"
      )
    };
    const regionId = driverRegionV1_validateId_(
      driverRegionV1_value_(tripRecord, "RegionID"), "REGION_ID_INVALID"
    );
    tripV1_requireServerVerifiedRegion_(ss, trip);
    driverRegionV1_requireActiveRegion_(ss, regionId);
    driverRegionV1_requireRegionAccess_(actor, regionId);
    tripV1_requireDriverMembership_(
      ss, safePayload.driverId, regionId
    );
    return tripV1_offerTripToDriver_(ss, safePayload, actor);
  }, "پیشنهاد سفر ثبت شد.");
}

function tripV1_offerTripToDriver_(ss, payload, actor) {
    const { sheet: tripSheet, trip } =
      tripOfferGetTrip_(payload.tripId);
    if (String(trip.TripStatus).toUpperCase() !== 'REQUESTED') {
      throw new Error('این سفر در وضعیت قابل پیشنهاد نیست.');
    }

    if (trip.DriverID) {
      throw new Error('این سفر قبلاً به راننده‌ای اختصاص یافته است.');
    }

    tripOfferCheckDriver_(
      payload.driverId,
      payload.vehicleId,
      trip.RegionID
    );

    const offerSheet = SpreadsheetApp
      .getActiveSpreadsheet()
      .getSheetByName('TripDriverOffers');

    if (!offerSheet) {
      throw new Error('ابتدا initializeTripDriverOffers را اجرا کن.');
    }

    const offers = tripOfferRead_(offerSheet);

    const duplicate = offers.find(o =>
      String(o.TripID) === String(payload.tripId) &&
      String(o.DriverID) === String(payload.driverId) &&
      ['OFFERED', 'ACCEPTED'].includes(
        String(o.OfferStatus).toUpperCase()
      )
    );

    if (duplicate) {
      throw new Error('برای این راننده پیشنهاد فعال یا پذیرفته‌شده وجود دارد.');
    }

    const now = new Date();
    const expiresAt = new Date(
      now.getTime() +
      TRIP_OFFER_CONFIG.OFFER_DURATION_MINUTES * 60000
    );

    const offerId = Utilities.getUuid();

    tripOfferAppend_(offerSheet, {
      OfferID: offerId,
      TripID: payload.tripId,
      DriverID: payload.driverId,
      VehicleID: payload.vehicleId,
      RegionID: trip.RegionID,
      OfferStatus: 'OFFERED',
      OfferedAt: now,
      ExpiresAt: expiresAt,
      RespondedAt: '',
      ResponseNote: '',
      CreatedBy: actor.UserID
    });

    tripStopAddEvent_(
      payload.tripId,
      'TRIP_DRIVER_OFFERED',
      actor,
      'سفر به راننده پیشنهاد شد.',
      {
        offerId: offerId,
        driverId: payload.driverId,
        vehicleId: payload.vehicleId,
        expiresAt: expiresAt.toISOString()
      }
    );

    return {
      success: true,
      offerId: offerId,
      tripId: payload.tripId,
      driverId: payload.driverId,
      offerStatus: 'OFFERED',
      expiresAt: expiresAt.toISOString()
    };

}

/**
 * پذیرش پیشنهاد توسط راننده
 */
function acceptTripOffer(token, offerId) {
  return tripV1_api_(token, function (ss, actor) {
    authzV1_requirePermission_(actor, "self.trips");
    const driver = tripV1_driverForActor_(ss, actor);
    if (!driver) authzV1_fail_("PERMISSION_DENIED");
    const safeOfferId = driverRegionV1_validateId_(
      offerId, "TRIP_OFFER_NOT_FOUND"
    );
    const sheet = ss.getSheetByName("TripDriverOffers");
    if (!sheet) driverRegionV1_fail_("SCHEMA_INVALID");
    const matches = tripOfferRead_(sheet).filter(function (offer) {
      return String(offer.OfferID) === safeOfferId;
    });
    if (matches.length !== 1) {
      driverRegionV1_fail_(
        matches.length ? "SCHEMA_INVALID" : "TRIP_OFFER_NOT_FOUND"
      );
    }
    const offer = matches[0];
    if (String(offer.DriverID) !== driver.id) {
      authzV1_fail_("PERMISSION_DENIED");
    }
    return tripV1_acceptTripOffer_(ss, sheet, offer, driver, actor);
  }, "سفر پذیرفته شد.");
}

function tripV1_acceptTripOffer_(ss, offerSheet, offer, driver, actor) {
    const driverId = driver.id;
    if (String(offer.OfferStatus).toUpperCase() !== 'OFFERED') {
      throw new Error('وضعیت پیشنهاد قابل پذیرش نیست.');
    }

    const tripRecord = tripV1_findTrip_(ss, offer.TripID);
    const trip = tripRecord.values;
    tripV1_requireServerVerifiedRegion_(ss, trip);
    if (
      String(offer.RegionID) !== driverRegionV1_value_(tripRecord, "RegionID")
    ) {
      driverRegionV1_fail_("TRIP_REGION_MISMATCH");
    }
    driverRegionV1_requireActiveRegion_(
      ss, driverRegionV1_value_(tripRecord, "RegionID")
    );

    const offerLastColumn = offerSheet.getLastColumn();
    const offerLastRow = offerSheet.getLastRow();
    if (offerLastColumn < 1 || offerLastRow < 1) {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }
    const offerHeaders = offerSheet.getRange(
      1, 1, 1, offerLastColumn
    ).getValues()[0].map(String);
    const offerRequiredHeaders = [
      "OfferID", "TripID", "DriverID", "RegionID", "VehicleID",
      "OfferStatus", "ExpiresAt", "RespondedAt", "ResponseNote"
    ];
    const offerHeaderIndex = Object.create(null);
    offerRequiredHeaders.forEach(function (header) {
      const matches = [];
      offerHeaders.forEach(function (value, index) {
        if (value === header) matches.push(index);
      });
      if (matches.length !== 1) {
        driverRegionV1_fail_("SCHEMA_INVALID");
      }
      offerHeaderIndex[header] = matches[0];
    });
    if (offerLastRow < 2) {
      driverRegionV1_fail_("TRIP_OFFER_NOT_FOUND");
    }
    const offerValues = offerSheet.getRange(
      2, 1, offerLastRow - 1, offerLastColumn
    ).getValues();
    const offerMatches = [];
    offerValues.forEach(function (row, index) {
      if (String(row[offerHeaderIndex.OfferID]) === String(offer.OfferID)) {
        offerMatches.push({ rowNumber: index + 2, values: row });
      }
    });
    if (offerMatches.length !== 1) {
      driverRegionV1_fail_(
        offerMatches.length ? "SCHEMA_INVALID" : "TRIP_OFFER_NOT_FOUND"
      );
    }
    const offerRow = offerMatches[0];
    const currentOffer = Object.create(null);
    offerRequiredHeaders.forEach(function (header) {
      currentOffer[header] = offerRow.values[offerHeaderIndex[header]];
    });
    if (
      String(currentOffer.OfferID) !== String(offer.OfferID) ||
      String(currentOffer.TripID) !== String(offer.TripID) ||
      String(currentOffer.DriverID) !== String(offer.DriverID) ||
      String(currentOffer.RegionID) !== String(offer.RegionID)
    ) {
      throw new Error('اطلاعات پیشنهاد تغییر کرده است؛ دوباره تلاش کنید.');
    }
    const initialOfferStatus = String(offer.OfferStatus).toUpperCase();
    const currentOfferStatus = String(currentOffer.OfferStatus).toUpperCase();
    if (
      currentOfferStatus !== 'OFFERED' ||
      currentOfferStatus !== initialOfferStatus
    ) {
      throw new Error('وضعیت پیشنهاد قابل پذیرش نیست.');
    }

    const now = new Date();
    const expiresAt = new Date(currentOffer.ExpiresAt);

    if (isNaN(expiresAt.getTime()) || now > expiresAt) {
      tripOfferUpdate_(offerSheet, offerRow.rowNumber, {
        OfferStatus: 'EXPIRED',
        RespondedAt: now,
        ResponseNote: 'مهلت پذیرش به پایان رسید.'
      });

      throw new Error('مهلت پذیرش این پیشنهاد به پایان رسیده است.');
    }
    const initialExpiresAt = new Date(offer.ExpiresAt);
    if (
      String(currentOffer.VehicleID) !== String(offer.VehicleID) ||
      isNaN(initialExpiresAt.getTime()) ||
      initialExpiresAt.getTime() !== expiresAt.getTime()
    ) {
      throw new Error('اطلاعات پیشنهاد تغییر کرده است؛ دوباره تلاش کنید.');
    }

    const { sheet: tripSheet, trip: currentTrip } =
      tripOfferGetTrip_(offer.TripID);

    const safeTripId = driverRegionV1_validateId_(
      offer.TripID, "TRIP_NOT_FOUND"
    );
    const tripHeaderTable = driverRegionV1_readTable_(
      ss, "Trips",
      ["TripID", "PassengerID", "DriverID", "RegionID", "TripStatus"]
    );
    if (
      tripRecord.rowNumber < 2 ||
      tripRecord.rowNumber > tripSheet.getLastRow() ||
      tripSheet.getLastColumn() !== tripHeaderTable.headers.length
    ) {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }
    const physicalTripRow = tripSheet.getRange(
      tripRecord.rowNumber, 1, 1, tripHeaderTable.headers.length
    ).getValues()[0];
    const physicalTripValues = Object.create(null);
    tripHeaderTable.headers.forEach(function (header, index) {
      physicalTripValues[header] = physicalTripRow[index];
    });
    const physicalTripRecord = { values: physicalTripValues };
    if (
      driverRegionV1_value_(physicalTripRecord, "TripID") !== safeTripId
    ) {
      driverRegionV1_fail_("TRIP_NOT_FOUND");
    }
    if (
      String(physicalTripValues.TripStatus).toUpperCase() !== 'REQUESTED' ||
      physicalTripValues.DriverID) {
      throw new Error('این سفر قبلاً تخصیص یافته یا وضعیت آن تغییر کرده است.');
    }

    const initialRegionId = tripV1_tripValue_(
      tripRecord, "RegionID"
    );
    const physicalRegionId = tripV1_tripValue_(
      physicalTripRecord, "RegionID"
    );
    const initialBoundaryVersion = tripV1_tripValue_(
      tripRecord, "BoundaryVersion"
    );
    const physicalBoundaryVersion = tripV1_tripValue_(
      physicalTripRecord, "BoundaryVersion"
    );
    if (
      physicalRegionId !== initialRegionId ||
      physicalRegionId !== String(offer.RegionID)
    ) {
      driverRegionV1_fail_("TRIP_REGION_MISMATCH");
    }
    if (physicalBoundaryVersion !== initialBoundaryVersion) {
      driverRegionV1_fail_("TRIP_REGION_UNVERIFIED");
    }
    tripV1_requireServerVerifiedRegion_(ss, physicalTripRecord);
    driverRegionV1_requireActiveRegion_(ss, physicalRegionId);

    tripOfferCheckDriver_(
      driverId,
      offer.VehicleID,
      trip.RegionID
    );

    [
      "DriverID", "VehicleID", "VehicleTypeID",
      "TripStatus", "AcceptedAt", "UpdatedAt"
    ].forEach(function (header) {
      if (!Object.prototype.hasOwnProperty.call(
        tripHeaderTable.headerMap, header
      )) {
        driverRegionV1_fail_("SCHEMA_INVALID");
      }
    });

    const tripUpdates = {
      DriverID: driverId,
      VehicleID: offer.VehicleID,
      VehicleTypeID: '',
      TripStatus: 'ACCEPTED',
      AcceptedAt: now,
      UpdatedAt: now
    };

    const vehicleSheet = ss.getSheetByName('Vehicles');
    const vehicles = tripOfferRead_(vehicleSheet);
    const vehicleMatches = vehicles.filter(v =>
      String(v.VehicleID) === String(offer.VehicleID)
    );
    if (vehicleMatches.length !== 1) {
      driverRegionV1_fail_(
        vehicleMatches.length ? "SCHEMA_INVALID" : "VEHICLE_INVALID"
      );
    }
    const vehicle = vehicleMatches[0];

    tripUpdates.VehicleTypeID = vehicle.VehicleTypeID;

    Object.keys(tripUpdates).forEach(key => {
      const col = tripHeaderTable.headerMap[key] + 1;
      if (col > 0) {
        tripSheet.getRange(tripRecord.rowNumber, col)
          .setValue(tripUpdates[key]);
      }
    });

    tripOfferUpdate_(offerSheet, offerRow.rowNumber, {
      OfferStatus: 'ACCEPTED',
      RespondedAt: now,
      ResponseNote: 'راننده سفر را پذیرفت.'
    });

    // پیشنهادهای دیگر همین سفر دیگر قابل پذیرش نیستند.
    const refreshedOffers = tripOfferRead_(offerSheet);

    refreshedOffers.forEach(other => {
      if (
        String(other.TripID) === String(offer.TripID) &&
        String(other.OfferID) !== String(offer.OfferID) &&
        String(other.OfferStatus).toUpperCase() === 'OFFERED'
      ) {
        tripOfferUpdate_(offerSheet, other._row, {
          OfferStatus: 'EXPIRED',
          RespondedAt: now,
          ResponseNote: 'سفر توسط راننده دیگری پذیرفته شد.'
        });
      }
    });

    tripStopAddEvent_(
      offer.TripID,
      'TRIP_DRIVER_ACCEPTED',
      actor,
      'راننده پیشنهاد سفر را پذیرفت.',
      {
        offerId: offer.OfferID,
        driverId: driverId,
        vehicleId: offer.VehicleID
      }
    );

    return {
      success: true,
      message: 'سفر با موفقیت به راننده اختصاص یافت.',
      tripId: offer.TripID,
      driverId: driverId,
      vehicleId: offer.VehicleID,
      tripStatus: 'ACCEPTED'
    };

}

/**
 * رد پیشنهاد توسط راننده
 */
function rejectTripOffer(token, offerId, reason) {
  return tripV1_api_(token, function (ss, actor) {
    const safeOfferId = driverRegionV1_validateId_(
      offerId, "TRIP_OFFER_NOT_FOUND"
    );
    const sheet = ss.getSheetByName('TripDriverOffers');
    if (!sheet) driverRegionV1_fail_("SCHEMA_INVALID");
    const matches = tripOfferRead_(sheet).filter(function (offer) {
      return String(offer.OfferID) === safeOfferId;
    });
    if (matches.length !== 1) {
      driverRegionV1_fail_(
        matches.length ? "SCHEMA_INVALID" : "TRIP_OFFER_NOT_FOUND"
      );
    }
    const offer = matches[0];
    const trip = tripV1_findTrip_(ss, offer.TripID);
    if (String(offer.RegionID) !== driverRegionV1_value_(trip, "RegionID")) {
      driverRegionV1_fail_("TRIP_REGION_MISMATCH");
    }
    const driver = tripV1_driverForActor_(ss, actor);
    const ownsOffer = driver && driver.id === String(offer.DriverID);
    if (ownsOffer) authzV1_requirePermission_(actor, "self.trips");
    if (!ownsOffer) {
      authzV1_requirePermission_(actor, "trips.manage");
    }
    tripV1_requireServerVerifiedRegion_(ss, trip.values);
    if (!ownsOffer) {
      driverRegionV1_requireRegionAccess_(
        actor, driverRegionV1_value_(trip, "RegionID")
      );
    }
    if (driverRegionV1_status_(trip.values.TripStatus) !== "REQUESTED") {
      driverRegionV1_fail_("TRIP_STATE_INVALID");
    }
    return tripV1_rejectTripOffer_(ss, sheet, offer, actor, reason);
  }, "پیشنهاد سفر رد شد.");
}

function tripV1_rejectTripOffer_(ss, sheet, offer, actor, reason) {
    if (String(offer.OfferStatus).toUpperCase() !== 'OFFERED') {
      throw new Error('این پیشنهاد قابل رد نیست.');
    }
    const now = new Date();
    const expiresAt = new Date(offer.ExpiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || now > expiresAt) {
      tripOfferUpdate_(sheet, offer._row, {
        OfferStatus: 'EXPIRED',
        RespondedAt: now,
        ResponseNote: 'مهلت پاسخ به پایان رسید.'
      });
      driverRegionV1_fail_("TRIP_OFFER_EXPIRED");
    }
    const safeReason = reason
      ? driverRegionV1_validateText_(reason, "TRIP_OFFER_INVALID", 500)
      : 'راننده پیشنهاد را رد کرد.';

    tripOfferUpdate_(sheet, offer._row, {
      OfferStatus: 'REJECTED',
      RespondedAt: now,
      ResponseNote: safeReason
    });

    tripStopAddEvent_(
      offer.TripID,
      'TRIP_DRIVER_REJECTED',
      actor,
      'راننده پیشنهاد سفر را رد کرد.',
      { offerId: offer.OfferID, reason: safeReason }
    );

    return {
      success: true,
      offerId: offer.OfferID,
      offerStatus: 'REJECTED'
    };
}

/**
 * تست انتها به انتهای پیشنهاد و پذیرش
 */
function testTripDriverOfferAcceptance_() {
  tripV1_testExecutionBlocked_();
  const tripId = '6cfa5112-a1d2-465e-bbbf-c5256da2bbe3';
  const driverId = '4bd260d3-a274-4c6b-8cd1-ccfff345f0dc';
  const vehicleId = '694961a7-ff86-4d9b-a3e9-0e79c389c161';

  const setup = initializeTripDriverOffers_();

  if (!setup.success) {
    throw new Error('ساختار پیشنهادهای سفر آماده نشد.');
  }

  const offer = offerTripToDriver({
    tripId: tripId,
    driverId: driverId,
    vehicleId: vehicleId
  }, 'TEST_PERMISSION_USER_001');

  if (!offer.success) {
    throw new Error('پیشنهاد سفر ایجاد نشد.');
  }

  const accepted = acceptTripOffer(
    offer.offerId,
    driverId
  );

  if (!accepted.success ||
      accepted.tripStatus !== 'ACCEPTED') {
    throw new Error('پذیرش سفر ناموفق بود.');
  }

  const { trip } = tripOfferGetTrip_(tripId);

  if (
    String(trip.DriverID) !== driverId ||
    String(trip.VehicleID) !== vehicleId ||
    String(trip.TripStatus) !== 'ACCEPTED'
  ) {
    throw new Error('اطلاعات تخصیص سفر صحیح ذخیره نشده است.');
  }

  const result = {
    success: true,
    tripId: tripId,
    offerId: offer.offerId,
    driverId: driverId,
    vehicleId: vehicleId,
    tripStatus: trip.TripStatus,
    test: 'TRIP DRIVER OFFER ACCEPTANCE PASSED'
  };

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}


/* =========================================
   SMART TAXI
   STAGE 11 - PACKAGE 5
   TRIP LIFECYCLE MANAGEMENT
========================================= */

const TRIP_LIFECYCLE = {
  ACCEPTED: 'ARRIVED',
  ARRIVED: 'ON_TRIP',
  ON_TRIP: 'COMPLETED'
};

/**
 * تغییر وضعیت سفر با کنترل ترتیب مراحل
 */


/**
 * تغییر وضعیت سفر با کنترل ترتیب مراحل
 *
 * هنگام شروع سفر:
 * رزروهای تخفیف از RESERVED به IN_PROGRESS منتقل می‌شوند.
 *
 * هنگام تکمیل سفر:
 * مسافت و مدت واقعی سفر ثبت می‌شوند.
 *
 * محاسبه کرایه نهایی در مرحله مستقل قیمت‌گذاری نهایی انجام خواهد شد.
 */

function changeTripLifecycleStatus(token, payload) {
  return tripV1_api_(token, function (ss, actor) {
    if (!payload || !payload.tripId) {
      throw new Error('شناسه سفر الزامی است.');
    }
    const nextStatus = String(payload.nextStatus || '')
      .toUpperCase();
    if (!Object.values(TRIP_LIFECYCLE).includes(nextStatus)) {
      throw new Error('وضعیت مقصد معتبر نیست.');
    }
    const tripRecord = tripV1_findTrip_(ss, payload.tripId);
    const trip = tripRecord.values;
    if (!driverRegionV1_value_(tripRecord, "DriverID")) {
      driverRegionV1_fail_("TRIP_DRIVER_NOT_ASSIGNED");
    }
    const driver = tripV1_driverForActor_(ss, actor);
    if (driver && driver.id === driverRegionV1_value_(tripRecord, "DriverID")) {
      if (actor.PermissionCodes.indexOf("self.trips") < 0) {
        authzV1_fail_("PERMISSION_DENIED");
      }
      tripV1_requireServerVerifiedRegion_(ss, trip);
      tripOfferCheckDriver_(
        driver.id, driverRegionV1_value_(tripRecord, "VehicleID"),
        driverRegionV1_value_(tripRecord, "RegionID"),
        driverRegionV1_value_(tripRecord, "TripID")
      );
    } else {
      authzV1_requirePermission_(actor, "trips.manage");
      tripV1_requireServerVerifiedRegion_(ss, trip);
      driverRegionV1_requireRegionAccess_(
        actor, driverRegionV1_value_(tripRecord, "RegionID")
      );
    }
    return tripV1_changeTripLifecycleStatus_(
      ss, tripRecord, actor, nextStatus, payload.actualDistanceMeters
    );
  }, "وضعیت سفر به‌روزرسانی شد.");
}

function tripV1_changeTripLifecycleStatus_(
  ss, tripRecord, actor, nextStatus, actualDistanceMeters
) {
    const trip = tripRecord.values;
    const tripId = driverRegionV1_value_(tripRecord, "TripID");
    const sheet = ss.getSheetByName("Trips");
    if (!sheet) driverRegionV1_fail_("SCHEMA_INVALID");
    const currentStatus = driverRegionV1_status_(trip.TripStatus);
    if (TRIP_LIFECYCLE[currentStatus] !== nextStatus) {
      throw new Error(
        'تغییر وضعیت نامعتبر است. وضعیت فعلی: ' + currentStatus
      );
    }
    const now = new Date();

    const updates = {
      TripStatus: nextStatus,
      UpdatedAt: now
    };

    if (nextStatus === 'ARRIVED') {
      updates.DriverArrivedAt = now;
    }

    if (nextStatus === 'ON_TRIP') {
      updates.StartedAt = now;
    }

    if (nextStatus === 'COMPLETED') {
      const actualDistance = Number(
        actualDistanceMeters
      );

      if (
        !Number.isFinite(actualDistance) ||
        actualDistance < 0 ||
        actualDistance > 1000000
      ) {
        throw new Error('مسافت واقعی سفر معتبر نیست.');
      }

      const tripForDuration = Object.assign({}, trip, {
        CompletedAt: now
      });

      const actualDuration =
        getTripActualDurationMinutes_(tripForDuration);

      updates.CompletedAt = now;
      updates.ActualDistanceMeters = actualDistance;
      updates.ActualDurationMinutes = actualDuration;
    }

    const headers = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(h => String(h).trim());
    if (headers.indexOf("TripStatus") < 0) {
      driverRegionV1_fail_("SCHEMA_INVALID");
    }

    Object.keys(updates).forEach(key => {
      const col = headers.indexOf(key) + 1;

      if (col > 0) {
        sheet.getRange(tripRecord.rowNumber, col).setValue(updates[key]);
      }
    });

    SpreadsheetApp.flush();

    if (nextStatus === 'ON_TRIP') {
      setDiscountUsageInProgressForTrip_(tripId);
    }

    tripStopAddEvent_(
      tripId,
      'TRIP_STATUS_CHANGED',
      actor,
      'وضعیت سفر تغییر کرد.',
      {
        previousStatus: currentStatus,
        newStatus: nextStatus,
        actualDistanceMeters:
          nextStatus === 'COMPLETED'
            ? updates.ActualDistanceMeters
            : null,
        actualDurationMinutes:
          nextStatus === 'COMPLETED'
            ? updates.ActualDurationMinutes
            : null
      }
    );

    return {
      success: true,
      tripId: tripId,
      previousStatus: currentStatus,
      newStatus: nextStatus,
      updatedAt: now.toISOString(),
      actualDistanceMeters:
        nextStatus === 'COMPLETED'
          ? updates.ActualDistanceMeters
          : null,
      actualDurationMinutes:
        nextStatus === 'COMPLETED'
          ? updates.ActualDurationMinutes
          : null
    };

}


/**
 * رسیدن راننده به مبدأ
 */
function markDriverArrived(token, tripId) {
  return changeTripLifecycleStatus(token, {
    tripId: tripId,
    nextStatus: 'ARRIVED'
  });
}

/**
 * شروع سفر
 */
function startTrip(token, tripId) {
  return changeTripLifecycleStatus(token, {
    tripId: tripId,
    nextStatus: 'ON_TRIP'
  });
}

/**
 * تکمیل سفر
 */
function completeTrip(token, tripId, actualDistanceMeters) {
  return changeTripLifecycleStatus(token, {
    tripId: tripId,
    nextStatus: 'COMPLETED',
    actualDistanceMeters: actualDistanceMeters
  });
}

/**
 * دریافت وضعیت و تاریخچه سفر
 */
function getTripLifecycleDetails(token, tripId) {
  return tripV1_api_(token, function (ss, actor) {
  const tripRecord = tripV1_findTrip_(ss, tripId);
  tripV1_requireTripAccess_(
    ss, actor, tripRecord, "trips.view", true
  );
  const trip = tripRecord.values;
  const eventsSheet = ss.getSheetByName('TripEvents');
  if (!eventsSheet) driverRegionV1_fail_("SCHEMA_INVALID");
  const events = tripStopReadObjects_(eventsSheet)
    .filter(e => String(e.TripID) === String(tripId))
    .sort((a, b) => {
      return new Date(a.CreatedAt).getTime() -
             new Date(b.CreatedAt).getTime();
    });

  return {
    success: true,
    tripId: trip.TripID,
    tripCode: trip.TripCode,
    status: trip.TripStatus,
    driverId: trip.DriverID,
    vehicleId: trip.VehicleID,
    requestedAt: trip.RequestedAt,
    acceptedAt: trip.AcceptedAt,
    driverArrivedAt: trip.DriverArrivedAt,
    startedAt: trip.StartedAt,
    completedAt: trip.CompletedAt,
    actualDistanceMeters: trip.ActualDistanceMeters,
    actualDurationMinutes: trip.ActualDurationMinutes,
    events: events.map(e => ({
      eventType: e.EventType,
      previousStatus: e.PreviousStatus,
      newStatus: e.NewStatus,
      description: e.Description,
      createdAt: e.CreatedAt
    }))
  };
  }, "جزئیات سفر دریافت شد.");
}

/**
 * تست کامل چرخه عمر سفر
 */
function testTripLifecycleEndToEnd_() {
  tripV1_testExecutionBlocked_();
  const tripId = '6cfa5112-a1d2-465e-bbbf-c5256da2bbe3';
  const driverId = '4bd260d3-a274-4c6b-8cd1-ccfff345f0dc';

  const first = markDriverArrived(tripId, driverId);

  if (first.newStatus !== 'ARRIVED') {
    throw new Error('ثبت رسیدن راننده ناموفق بود.');
  }

  const second = startTrip(tripId, driverId);

  if (second.newStatus !== 'ON_TRIP') {
    throw new Error('شروع سفر ناموفق بود.');
  }

  Utilities.sleep(1100);

  const third = completeTrip(tripId, driverId, 5200);

  if (third.newStatus !== 'COMPLETED') {
    throw new Error('تکمیل سفر ناموفق بود.');
  }

  const details = getTripLifecycleDetails(tripId);

  if (details.status !== 'COMPLETED') {
    throw new Error('وضعیت نهایی سفر صحیح نیست.');
  }

  if (Number(details.actualDistanceMeters) !== 5200) {
    throw new Error('مسافت واقعی سفر صحیح ذخیره نشده است.');
  }

  const result = {
    success: true,
    tripId: tripId,
    tripCode: details.tripCode,
    finalStatus: details.status,
    actualDistanceMeters: details.actualDistanceMeters,
    actualDurationMinutes: details.actualDurationMinutes,
    eventCount: details.events.length,
    test: 'TRIP LIFECYCLE END TO END PASSED'
  };

  Logger.log(JSON.stringify(result, null, 2));
  return result;
}


/* =========================================
   SMART TAXI
   STAGE 11 - PACKAGE 6
   TRIP PRICING ENGINE
========================================= */

const TRIP_PRICING_CONFIG = {
  POLICY_SHEET: 'TripPricingPolicies',
  BREAKDOWN_SHEET: 'TripFareBreakdowns',

  POLICY_HEADERS: [
    'PolicyID',
    'RegionID',
    'PolicyName',
    'Version',
    'BaseFareRial',
    'PricePerKmRial',
    'PricePerMinuteRial',
    'MinimumFareRial',
    'StopFeeRial',
    'VehicleMultipliersJSON',
    'DiscountEnabled',
    'RoundingUnitRial',
    'EffectiveFrom',
    'EffectiveTo',
    'Status',
    'CreatedBy',
    'CreatedAt',
    'UpdatedAt'
  ],

  BREAKDOWN_EXTRA_HEADERS: [
    'QuoteID',
    'PolicyID',
    'PolicyVersion'
  ]
};



/**
 * افزودن غیرمخرب ستون DiscountUsageID به شیت Trips
 * هیچ ستون یا سابقه‌ای حذف یا بازنویسی نمی‌شود.
 */
function ensureTripDiscountUsageColumn_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Trips');

  if (!sheet) {
    throw new Error('شیت Trips پیدا نشد.');
  }

  const lastColumn = sheet.getLastColumn();

  if (lastColumn < 1) {
    throw new Error('ساختار شیت Trips معتبر نیست.');
  }

  const headers = sheet
    .getRange(1, 1, 1, lastColumn)
    .getValues()[0]
    .map(function(value) {
      return String(value).trim();
    });

  const existingIndex = headers.indexOf('DiscountUsageID');

  if (existingIndex !== -1) {
    return {
      success: true,
      alreadyExists: true,
      column: existingIndex + 1
    };
  }

  const newColumn = lastColumn + 1;

  sheet.getRange(1, newColumn).setValue('DiscountUsageID');

  SpreadsheetApp.flush();

  return {
    success: true,
    alreadyExists: false,
    column: newColumn
  };
}



/**
 * ثبت شناسه رزرو تخفیف روی سفر
 */
function linkDiscountUsageToTripInternal_(tripId, usageId) {
  if (!tripId || !usageId) {
    throw new Error('TripID و UsageID الزامی هستند.');
  }

  ensureTripDiscountUsageColumn_();

  const sheet = SpreadsheetApp
    .getActiveSpreadsheet()
    .getSheetByName('Trips');

  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();

  if (lastRow < 2) {
    throw new Error('هیچ سفری در شیت Trips وجود ندارد.');
  }

  const headers = sheet
    .getRange(1, 1, 1, lastColumn)
    .getValues()[0]
    .map(function(value) {
      return String(value).trim();
    });

  const tripIdColumn = headers.indexOf('TripID') + 1;
  const usageIdColumn = headers.indexOf('DiscountUsageID') + 1;

  if (!tripIdColumn || !usageIdColumn) {
    throw new Error('ستون‌های موردنیاز در Trips پیدا نشدند.');
  }

  const tripIds = sheet
    .getRange(2, tripIdColumn, lastRow - 1, 1)
    .getValues();

  let targetRow = -1;

  for (let i = 0; i < tripIds.length; i++) {
    if (String(tripIds[i][0]) === String(tripId)) {
      targetRow = i + 2;
      break;
    }
  }

  if (targetRow === -1) {
    throw new Error('سفر موردنظر پیدا نشد: ' + tripId);
  }

  const currentUsageId = sheet
    .getRange(targetRow, usageIdColumn)
    .getValue();

  if (currentUsageId && String(currentUsageId) !== String(usageId)) {
    throw new Error('این سفر قبلاً به رزرو تخفیف دیگری متصل شده است.');
  }

  sheet.getRange(targetRow, usageIdColumn).setValue(usageId);

  SpreadsheetApp.flush();

  return {
    success: true,
    TripID: tripId,
    UsageID: usageId
  };
}


/**
 * ایجاد ساختار دیتابیس قیمت‌گذاری
 */
