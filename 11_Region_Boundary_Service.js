const REGION_BOUNDARY_V1_CONFIG = Object.freeze({
  MODULE: "REGION_BOUNDARIES",
  CANON_VERSION: "GEOJSON_CANON_V1",
  MAX_CANONICAL_LENGTH: 40000,
  MAX_POSITIONS: 300,
  AUDIT_SCHEMA_VERSION: 1,
  STATUS: Object.freeze({
    DRAFT: "DRAFT",
    ACTIVE: "ACTIVE",
    INACTIVE: "INACTIVE",
    ARCHIVED: "ARCHIVED"
  })
});

function listRegionBoundaries(token, regionId, options) {
  return regionBoundaryV1_api_(token, "boundaries.view", function (ss) {
    const region = regionBoundaryV1_requireRegion_(ss, regionId, false);
    const filters = regionBoundaryV1_listOptions_(options);
    const table = regionBoundaryV1_readTable_(ss, "RegionBoundaries", [
      "BoundaryID", "RegionID", "BoundaryName", "GeometryType", "GeoJSON",
      "GeometryHash", "Version", "Status", "EffectiveFrom", "EffectiveTo",
      "CreatedBy", "CreatedAt", "ApprovedBy", "ApprovedAt"
    ]);
    regionBoundaryV1_assertTableUnique_(table.rows, region.RegionID);

    return table.rows
      .filter(function (row) {
        return row.RegionID === region.RegionID &&
          (!filters.status ||
            regionBoundaryV1_status_(row.Status) === filters.status);
      })
      .map(function (row) {
        const result = {};
        [
          "BoundaryID", "RegionID", "BoundaryName", "GeometryType",
          "GeometryHash", "Version", "Status", "EffectiveFrom",
          "EffectiveTo", "CreatedBy", "CreatedAt", "ApprovedBy",
          "ApprovedAt"
        ].forEach(function (key) {
          result[key] = regionBoundaryV1_outputValue_(row[key]);
        });
        if (filters.includeGeometry) {
          result.GeoJSON = String(row.GeoJSON || "");
        }
        return result;
      });
  });
}

function createRegionBoundaryDraft(token, payload) {
  return regionBoundaryV1_api_(token, "boundaries.edit", function (ss, actor) {
    const draft = regionBoundaryV1_validateDraftPayload_(payload);
    const region = regionBoundaryV1_requireRegion_(ss, draft.regionId, true);
    const geometry = regionBoundaryV1_canonicalizeGeometry_(draft.geoJSON);
    if (draft.geometryType !== geometry.geometryType) {
      regionBoundaryV1_fail_("GEOMETRY_TYPE_MISMATCH");
    }

    const schema = regionBoundaryV1_preflightMutation_(ss);
    regionBoundaryV1_assertNoIncompleteOperations_(ss, {
      regionId: region.RegionID,
      regionWide: true
    });

    const fingerprint = regionBoundaryV1_payloadFingerprint_({
      operationType: "CREATE_DRAFT",
      actorUserId: actor.UserID,
      regionId: region.RegionID,
      boundaryName: draft.boundaryName,
      geometryType: geometry.geometryType,
      canonicalGeoJSON: geometry.canonicalGeoJSON,
      geometryHash: geometry.geometryHash,
      requestId: draft.requestId || ""
    });
    const operationId = draft.requestId
      ? regionBoundaryV1_requestOperationId_(
        "CREATE_DRAFT", actor.UserID, draft.requestId
      )
      : regionBoundaryV1_operationId_(
        "CREATE_DRAFT", "", Utilities.getUuid(), actor.UserID
      );
    const prior = regionBoundaryV1_findIdempotentResult_(
      schema.audit, operationId, {
        operationType: "CREATE_DRAFT",
        boundaryId: "",
        regionId: region.RegionID,
        actorUserId: actor.UserID,
        payloadFingerprint: fingerprint,
        requestId: draft.requestId || ""
      }
    );
    if (prior) {
      regionBoundaryV1_requireCertifiedGeometry_();
      if (!prior.result ||
          typeof prior.result.boundaryId !== "string" ||
          !prior.result.boundaryId ||
          prior.result.regionId !== region.RegionID ||
          prior.result.status !== REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT ||
          !Number.isSafeInteger(Number(prior.result.version))) {
        regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
      }
      return prior.result;
    }

    // No draft is persisted until a certified geometry kernel is available.
    regionBoundaryV1_requireCertifiedGeometry_();
    const boundaries = schema.boundaries;
    regionBoundaryV1_assertTableUnique_(boundaries.rows, region.RegionID);
    const version = regionBoundaryV1_nextVersion_(
      boundaries.rows, region.RegionID
    );
    const boundaryId = Utilities.getUuid();
    const now = new Date();
    const values = {
      BoundaryID: boundaryId,
      RegionID: region.RegionID,
      BoundaryName: draft.boundaryName,
      GeometryType: geometry.geometryType,
      GeoJSON: geometry.canonicalGeoJSON,
      GeometryHash: geometry.geometryHash,
      Version: version,
      Status: REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT,
      EffectiveFrom: "",
      EffectiveTo: "",
      CreatedBy: actor.UserID,
      CreatedAt: now,
      ApprovedBy: "",
      ApprovedAt: ""
    };

    regionBoundaryV1_assertUniqueBoundary_(
      boundaries.rows, boundaryId, region.RegionID, version, false
    );
    const auditPayload = regionBoundaryV1_makeAuditPayload_(
      "CREATE_DRAFT", boundaryId, region.RegionID, actor.UserID,
      fingerprint, draft.requestId || "", {
        version: version,
        geometryHash: geometry.geometryHash
      }
    );
    regionBoundaryV1_prepareAudit_(ss, operationId, auditPayload);
    regionBoundaryV1_appendBoundary_(ss, values);

    const result = {
      boundaryId: boundaryId,
      regionId: region.RegionID,
      version: version,
      status: REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT
    };
    regionBoundaryV1_commitAudit_(
      ss, operationId, auditPayload, result
    );
    return result;
  });
}

function updateRegionBoundaryDraft(token, boundaryId, payload) {
  return regionBoundaryV1_api_(token, "boundaries.edit", function (ss, actor) {
    const id = regionBoundaryV1_validateId_(boundaryId, "BOUNDARY_ID_INVALID");
    const draft = regionBoundaryV1_validateDraftPayload_(payload);
    const schema = regionBoundaryV1_preflightMutation_(ss);
    const table = schema.boundaries;
    const record = regionBoundaryV1_findBoundary_(table, id);
    regionBoundaryV1_assertTableUnique_(table.rows, record.RegionID);
    regionBoundaryV1_assertNoIncompleteOperations_(ss, {
      boundaryId: id,
      regionId: record.RegionID
    });
    if (regionBoundaryV1_status_(record.Status) !==
        REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT) {
      regionBoundaryV1_fail_("BOUNDARY_NOT_DRAFT");
    }
    if (record.RegionID !== draft.regionId) {
      regionBoundaryV1_fail_("BOUNDARY_REGION_IMMUTABLE");
    }
    regionBoundaryV1_requireRegion_(ss, record.RegionID, true);
    const geometry = regionBoundaryV1_canonicalizeGeometry_(draft.geoJSON);
    if (draft.geometryType !== geometry.geometryType) {
      regionBoundaryV1_fail_("GEOMETRY_TYPE_MISMATCH");
    }
    const fingerprint = regionBoundaryV1_payloadFingerprint_({
      operationType: "UPDATE_DRAFT",
      actorUserId: actor.UserID,
      boundaryId: id,
      regionId: record.RegionID,
      boundaryName: draft.boundaryName,
      geometryType: geometry.geometryType,
      canonicalGeoJSON: geometry.canonicalGeoJSON,
      geometryHash: geometry.geometryHash,
      requestId: draft.requestId || ""
    });
    const operationId = draft.requestId
      ? regionBoundaryV1_requestOperationId_(
        "UPDATE_DRAFT", actor.UserID, draft.requestId
      )
      : regionBoundaryV1_operationId_(
        "UPDATE_DRAFT", id, Utilities.getUuid(), actor.UserID
      );
    const prior = regionBoundaryV1_findIdempotentResult_(
      schema.audit, operationId, {
        operationType: "UPDATE_DRAFT",
        boundaryId: id,
        regionId: record.RegionID,
        actorUserId: actor.UserID,
        payloadFingerprint: fingerprint,
        requestId: draft.requestId || ""
      }
    );
    if (prior) {
      regionBoundaryV1_requireCertifiedGeometry_();
      if (!prior.result ||
          prior.result.boundaryId !== id ||
          prior.result.status !== REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT) {
        regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
      }
      return prior.result;
    }

    regionBoundaryV1_requireCertifiedGeometry_();
    const auditPayload = regionBoundaryV1_makeAuditPayload_(
      "UPDATE_DRAFT", id, record.RegionID, actor.UserID, fingerprint,
      draft.requestId || "", {
        geometryHash: geometry.geometryHash,
        boundaryName: draft.boundaryName
      }
    );
    regionBoundaryV1_prepareAudit_(ss, operationId, auditPayload);
    const updates = {
      BoundaryName: draft.boundaryName,
      GeometryType: geometry.geometryType,
      GeoJSON: geometry.canonicalGeoJSON,
      GeometryHash: geometry.geometryHash
    };
    regionBoundaryV1_writeFields_(table, record._row, updates);
    const result = {
      boundaryId: id,
      status: REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT
    };
    regionBoundaryV1_commitAudit_(ss, operationId, auditPayload, result);
    return result;
  });
}

function publishRegionBoundary(token, boundaryId, effectiveFrom) {
  return regionBoundaryV1_api_(token, "boundaries.publish", function (ss, actor) {
    const id = regionBoundaryV1_validateId_(boundaryId, "BOUNDARY_ID_INVALID");
    const start = regionBoundaryV1_date_(effectiveFrom, "EFFECTIVE_FROM_INVALID");
    const schema = regionBoundaryV1_preflightMutation_(ss);
    const table = schema.boundaries;
    const record = regionBoundaryV1_findBoundary_(table, id);
    const startIso = start.toISOString();
    regionBoundaryV1_assertNoIncompleteOperations_(ss, {
      boundaryId: id,
      regionId: record.RegionID
    });

    if (regionBoundaryV1_status_(record.Status) ===
        REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE &&
        regionBoundaryV1_dateValue_(record.EffectiveFrom) === startIso &&
        record.GeometryHash) {
      const currentGeometry =
        regionBoundaryV1_canonicalizeGeometry_(record.GeoJSON);
      if (currentGeometry.geometryHash !== record.GeometryHash ||
          currentGeometry.geometryType !== record.GeometryType) {
        regionBoundaryV1_fail_("BOUNDARY_GEOMETRY_CHANGED");
      }
      if (!record.ApprovedBy || !record.ApprovedAt) {
        regionBoundaryV1_fail_("BOUNDARY_PUBLICATION_UNVERIFIABLE");
      }
      const currentRegion = regionBoundaryV1_requireRegion_(
        ss, record.RegionID, true
      );
      const activeStart = regionBoundaryV1_date_(
        record.EffectiveFrom, "BOUNDARY_DATE_INVALID"
      );
      if (record.EffectiveTo) {
        const activeEnd = regionBoundaryV1_date_(
          record.EffectiveTo, "BOUNDARY_DATE_INVALID"
        );
        if (activeEnd.getTime() <= activeStart.getTime()) {
          regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
        }
      }
      if (String(record.ApprovedBy || "") !== actor.UserID) {
        regionBoundaryV1_fail_("BOUNDARY_PUBLICATION_UNVERIFIABLE");
      }
      const currentApprovedAt = regionBoundaryV1_date_(
        record.ApprovedAt, "BOUNDARY_PUBLICATION_UNVERIFIABLE"
      );
      const allCurrent = regionBoundaryV1_readTable_(
        ss, "RegionBoundaries",
        ["BoundaryID", "RegionID", "Version", "Status", "EffectiveFrom",
          "EffectiveTo", "GeometryHash", "ApprovedBy", "ApprovedAt"]
      );
      regionBoundaryV1_assertTableUnique_(allCurrent.rows, currentRegion.RegionID);
      regionBoundaryV1_assertUniqueBoundary_(
        allCurrent.rows, id, record.RegionID, record.Version, true
      );
      regionBoundaryV1_assertNoActiveOverlap_(
        allCurrent.rows, currentRegion.RegionID
      );
      const closedAtStart = allCurrent.rows.filter(function (row) {
        return row.RegionID === currentRegion.RegionID &&
          row.BoundaryID !== id &&
          regionBoundaryV1_dateValue_(row.EffectiveTo) === startIso;
      });
      if (closedAtStart.length > 1) {
        regionBoundaryV1_fail_("BOUNDARY_PUBLICATION_UNVERIFIABLE");
      }
      const activeFingerprint = regionBoundaryV1_payloadFingerprint_({
        operationType: "PUBLISH",
        actorUserId: actor.UserID,
        boundaryId: id,
        regionId: record.RegionID,
        version: record.Version,
        effectiveFrom: startIso,
        geometryHash: record.GeometryHash,
        canonicalGeoJSON: currentGeometry.canonicalGeoJSON,
        closesBoundaryId: closedAtStart.length
          ? closedAtStart[0].BoundaryID
          : ""
      });
      const operationId = regionBoundaryV1_operationId_(
        "PUBLISH", id, startIso + "|" + record.GeometryHash, actor.UserID
      );
      const prior = regionBoundaryV1_findIdempotentResult_(
        schema.audit, operationId, {
          operationType: "PUBLISH",
          boundaryId: id,
          regionId: record.RegionID,
          actorUserId: actor.UserID,
          payloadFingerprint: activeFingerprint,
          requestId: ""
        }
      );
      if (!prior || !prior.geometryCertified || !prior.result ||
          !prior.payload ||
          prior.payload.approvedBy !== record.ApprovedBy ||
          prior.payload.approvedAt !== currentApprovedAt.toISOString() ||
          prior.result.status !== REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE ||
          prior.result.boundaryId !== id ||
          prior.result.regionId !== record.RegionID ||
          prior.result.version !== record.Version ||
          prior.result.effectiveFrom !== startIso) {
        regionBoundaryV1_fail_("BOUNDARY_PUBLICATION_UNVERIFIABLE");
      }
      regionBoundaryV1_requireCertifiedGeometry_();
      return prior.result;
    }
    if (regionBoundaryV1_status_(record.Status) !==
        REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT) {
      regionBoundaryV1_fail_("BOUNDARY_NOT_DRAFT");
    }
    if (record.EffectiveFrom || record.EffectiveTo ||
        record.ApprovedBy || record.ApprovedAt) {
      regionBoundaryV1_fail_("BOUNDARY_STATUS_INVALID");
    }

    const region = regionBoundaryV1_requireRegion_(ss, record.RegionID, true);
    const geometry = regionBoundaryV1_canonicalizeGeometry_(record.GeoJSON);
    if (geometry.geometryHash !== record.GeometryHash ||
        geometry.geometryType !== record.GeometryType) {
      regionBoundaryV1_fail_("BOUNDARY_GEOMETRY_CHANGED");
    }

    const all = schema.boundaries;
    regionBoundaryV1_assertTableUnique_(all.rows, record.RegionID);
    regionBoundaryV1_assertUniqueBoundary_(
      all.rows, id, record.RegionID, record.Version, true
    );
    const lifecycle = regionBoundaryV1_planPublish_(
      all.rows, record, start
    );
    const operationId = regionBoundaryV1_operationId_(
      "PUBLISH", id, startIso + "|" + record.GeometryHash, actor.UserID
    );
    const fingerprint = regionBoundaryV1_payloadFingerprint_({
      operationType: "PUBLISH",
      actorUserId: actor.UserID,
      boundaryId: id,
      regionId: region.RegionID,
      version: record.Version,
      effectiveFrom: startIso,
      geometryHash: record.GeometryHash,
      canonicalGeoJSON: geometry.canonicalGeoJSON,
      closesBoundaryId: lifecycle.closeRecord
        ? lifecycle.closeRecord.BoundaryID
        : ""
    });
    const approvedAt = new Date();
    const prior = regionBoundaryV1_findIdempotentResult_(
      schema.audit, operationId, {
        operationType: "PUBLISH",
        boundaryId: id,
        regionId: region.RegionID,
        actorUserId: actor.UserID,
        payloadFingerprint: fingerprint,
        requestId: ""
      }
    );
    if (prior) {
      regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
    }

    regionBoundaryV1_requireCertifiedGeometry_();
    const auditPayload = regionBoundaryV1_makeAuditPayload_(
      "PUBLISH", id, region.RegionID, actor.UserID, fingerprint, "", {
        version: record.Version,
        effectiveFrom: startIso,
        geometryHash: record.GeometryHash,
        closesBoundaryId: lifecycle.closeRecord
          ? lifecycle.closeRecord.BoundaryID
          : "",
        geometryCertified: true,
        approvedBy: actor.UserID,
        approvedAt: approvedAt.toISOString()
      }
    );
    if (lifecycle.closeRecord) {
      regionBoundaryV1_assertRecordState_(
        ss, lifecycle.closeRecord.BoundaryID, record.RegionID,
        REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE, {
          EffectiveTo: lifecycle.closeRecord.EffectiveTo
        }
      );
    }
    regionBoundaryV1_assertRecordState_(
      ss, id, record.RegionID, REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT, {
        EffectiveFrom: "",
        EffectiveTo: "",
        ApprovedBy: "",
        ApprovedAt: ""
      }
    );
    regionBoundaryV1_prepareAudit_(ss, operationId, auditPayload);

    if (lifecycle.closeRecord) {
      regionBoundaryV1_assertRecordState_(
        ss, lifecycle.closeRecord.BoundaryID, record.RegionID,
        REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE, {
          EffectiveTo: lifecycle.closeRecord.EffectiveTo
        }
      );
      regionBoundaryV1_writeFields_(
        table, lifecycle.closeRecord._row, { EffectiveTo: start }
      );
      regionBoundaryV1_assertRecordState_(
        ss, lifecycle.closeRecord.BoundaryID, record.RegionID,
        REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE, { EffectiveTo: start }
      );
    }
    regionBoundaryV1_assertRecordState_(ss, id, record.RegionID,
      REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT, {
        EffectiveFrom: "",
        EffectiveTo: "",
        ApprovedBy: "",
        ApprovedAt: ""
      });
    regionBoundaryV1_writePublishActivation_(
      ss, table, record, actor.UserID, start, approvedAt
    );

    const verified = regionBoundaryV1_readTable_(
      ss, "RegionBoundaries",
      ["BoundaryID", "RegionID", "Status", "EffectiveFrom", "EffectiveTo"]
    );
    regionBoundaryV1_assertNoActiveOverlap_(
      verified.rows, region.RegionID
    );
    const result = {
      boundaryId: id,
      regionId: region.RegionID,
      version: record.Version,
      status: REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE,
      effectiveFrom: startIso
    };
    regionBoundaryV1_commitAudit_(ss, operationId, auditPayload, result);
    return result;
  });
}

function archiveRegionBoundary(token, boundaryId, reason) {
  return regionBoundaryV1_api_(token, "boundaries.publish", function (ss, actor) {
    const id = regionBoundaryV1_validateId_(boundaryId, "BOUNDARY_ID_INVALID");
    const note = regionBoundaryV1_text_(reason, "REASON_INVALID", 500);
    const schema = regionBoundaryV1_preflightMutation_(ss);
    const table = schema.boundaries;
    const record = regionBoundaryV1_findBoundary_(table, id);
    const region = regionBoundaryV1_requireRegion_(ss, record.RegionID, false);
    const regionStatus = regionBoundaryV1_status_(region.Status);
    if (regionStatus !== "ACTIVE" && regionStatus !== "INACTIVE") {
      regionBoundaryV1_fail_("SCHEMA_INVALID");
    }
    regionBoundaryV1_assertTableUnique_(table.rows, record.RegionID);
    const operationId = regionBoundaryV1_operationId_(
      "ARCHIVE", id, note, actor.UserID
    );
    const fingerprint = regionBoundaryV1_payloadFingerprint_({
      operationType: "ARCHIVE",
      actorUserId: actor.UserID,
      boundaryId: id,
      regionId: record.RegionID,
      reason: note
    });
    const audit = regionBoundaryV1_readTable_(ss, "AuditLogs", [
      "LogID", "UserID", "Action", "Module", "RecordID", "Description",
      "CreatedAt"
    ]);
    const entries = regionBoundaryV1_auditEntries_(audit, operationId);
    let intent = null;
    let auditPayload = null;
    let allowedPrepared = null;

    if (entries.length === 1 &&
        entries[0].entry.OperationStatus === "PREPARED") {
      intent = regionBoundaryV1_archiveIntentFromEntry_(
        entries[0], operationId, id, record.RegionID,
        actor.UserID, note, fingerprint
      );
      if (intent.legacy) {
        regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
          operationId);
      }
      auditPayload = regionBoundaryV1_makeAuditPayload_(
        "ARCHIVE", id, record.RegionID, actor.UserID, fingerprint, "",
        entries[0].entry.Payload
      );
      allowedPrepared = {
        operationId: operationId,
        payload: auditPayload
      };
    } else if (entries.length) {
      const prior = regionBoundaryV1_findIdempotentResult_(
        audit, operationId, {
          operationType: "ARCHIVE",
          boundaryId: id,
          regionId: record.RegionID,
          actorUserId: actor.UserID,
          payloadFingerprint: fingerprint,
          requestId: ""
        }
      );
      if (!prior || !prior.result ||
          prior.result.status !== REGION_BOUNDARY_V1_CONFIG.STATUS.ARCHIVED ||
          prior.result.boundaryId !== id ||
          !prior.payload || prior.payload.reason !== note) {
        regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
          operationId);
      }

      const payloadKeys = Object.keys(prior.payload).sort().join("|");
      if (payloadKeys === "archivedAt|reason") {
        const current = regionBoundaryV1_readArchiveRecord_(
          ss, id, record.RegionID
        );
        if (current.status !==
              REGION_BOUNDARY_V1_CONFIG.STATUS.ARCHIVED ||
            prior.result.effectiveTo !== regionBoundaryV1_outputValue_(
              current.record.EffectiveTo || ""
            )) {
          regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
            operationId);
        }
      } else {
        const prepared = entries.filter(function (item) {
          return item.entry.OperationStatus === "PREPARED";
        });
        if (prepared.length !== 1) {
          regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
            operationId);
        }
        intent = regionBoundaryV1_archiveIntentFromEntry_(
          prepared[0], operationId, id, record.RegionID,
          actor.UserID, note, fingerprint
        );
        if (intent.legacy) {
          regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
            operationId);
        }
        const current = regionBoundaryV1_readArchiveRecord_(
          ss, id, record.RegionID, intent
        );
        if (!Object.prototype.hasOwnProperty.call(
              prior.result, "effectiveTo"
            ) ||
            prior.result.effectiveTo === null ||
            prior.result.effectiveTo === undefined) {
          regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
            operationId);
        }
        if (current.status !== intent.targetStatus ||
            regionBoundaryV1_archiveDateValue_(
              prior.result.effectiveTo
            ) !== intent.targetEffectiveTo ||
            current.effectiveTo !== intent.targetEffectiveTo) {
          regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
            operationId);
        }
        regionBoundaryV1_assertArchiveSheetFinal_(
          ss, id, record.RegionID, intent
        );
      }
      regionBoundaryV1_assertNoIncompleteOperations_(ss, {
        boundaryId: id,
        regionId: record.RegionID,
        regionWide: true
      });
      return prior.result;
    }

    regionBoundaryV1_assertNoIncompleteOperations_(ss, {
      boundaryId: id,
      regionId: record.RegionID,
      regionWide: true
    }, allowedPrepared);

    if (!allowedPrepared) {
      if (regionBoundaryV1_status_(record.Status) ===
          REGION_BOUNDARY_V1_CONFIG.STATUS.ARCHIVED) {
        regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
          operationId);
      }
      const initialStatus = regionBoundaryV1_status_(record.Status);
      if ([
        REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT,
        REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE,
        REGION_BOUNDARY_V1_CONFIG.STATUS.INACTIVE
      ].indexOf(initialStatus) < 0) {
        regionBoundaryV1_fail_("BOUNDARY_STATUS_INVALID");
      }
      regionBoundaryV1_assertArchiveState_(table, record);
      const archivedAt = new Date().toISOString();
      const initialEffectiveFrom =
        regionBoundaryV1_archiveDateValue_(record.EffectiveFrom);
      const initialEffectiveTo =
        regionBoundaryV1_archiveDateValue_(record.EffectiveTo);
      const initialVersion = Number(record.Version);
      const writeEffectiveTo =
        initialStatus === REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE &&
        !initialEffectiveTo;
      const targetEffectiveTo = writeEffectiveTo
        ? archivedAt
        : initialEffectiveTo;

      if (writeEffectiveTo &&
          new Date(archivedAt).getTime() <=
            new Date(initialEffectiveFrom).getTime()) {
        regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
      }
      intent = {
        initialStatus: initialStatus,
        initialEffectiveFrom: initialEffectiveFrom,
        initialEffectiveTo: initialEffectiveTo,
        initialVersion: initialVersion,
        targetStatus: REGION_BOUNDARY_V1_CONFIG.STATUS.ARCHIVED,
        targetEffectiveTo: targetEffectiveTo,
        archivedAt: archivedAt,
        writeEffectiveTo: writeEffectiveTo
      };
      auditPayload = regionBoundaryV1_makeAuditPayload_(
        "ARCHIVE", id, record.RegionID, actor.UserID, fingerprint, "", {
          reason: note,
          archivedAt: intent.archivedAt,
          initialStatus: intent.initialStatus,
          initialEffectiveFrom: intent.initialEffectiveFrom,
          initialEffectiveTo: intent.initialEffectiveTo,
          initialVersion: intent.initialVersion,
          targetStatus: intent.targetStatus,
          targetEffectiveTo: intent.targetEffectiveTo,
          writeEffectiveTo: intent.writeEffectiveTo
        }
      );
      regionBoundaryV1_prepareAudit_(ss, operationId, auditPayload);
    }

    regionBoundaryV1_recoverArchive_(
      ss, id, record.RegionID, intent
    );
    const result = {
      boundaryId: id,
      status: REGION_BOUNDARY_V1_CONFIG.STATUS.ARCHIVED,
      effectiveTo: intent.targetEffectiveTo
    };
    regionBoundaryV1_commitAudit_(ss, operationId, auditPayload, result);
    return result;
  });
}

function regionBoundaryV1_archiveDateValue_(value) {
  if (value === "" || value === null || value === undefined) return "";
  return regionBoundaryV1_date_(
    value, "BOUNDARY_OPERATION_REVIEW_REQUIRED"
  ).toISOString();
}

function regionBoundaryV1_archiveIntentFromEntry_(
  item, operationId, boundaryId, regionId, actorUserId, reason, fingerprint
) {
  if (!item || !item.entry) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
      operationId);
  }
  const entry = item.entry;
  const details = entry.Payload;
  if (entry.OperationID !== operationId ||
      entry.OperationType !== "ARCHIVE" ||
      entry.BoundaryID !== boundaryId ||
      entry.RegionID !== regionId ||
      entry.ActorUserID !== actorUserId ||
      entry.PayloadFingerprint !== fingerprint ||
      entry.RequestID !== "" ||
      !details || details.reason !== reason) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
      operationId);
  }

  const keys = Object.keys(details).sort().join("|");
  if (keys === "archivedAt|reason") {
    return { legacy: true };
  }
  if (keys !==
      "archivedAt|initialEffectiveFrom|initialEffectiveTo|" +
        "initialStatus|initialVersion|reason|targetEffectiveTo|" +
        "targetStatus|writeEffectiveTo") {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
      operationId);
  }

  const archivedAt = regionBoundaryV1_archiveDateValue_(
    details.archivedAt
  );
  const initialEffectiveFrom = regionBoundaryV1_archiveDateValue_(
    details.initialEffectiveFrom
  );
  const initialEffectiveTo = regionBoundaryV1_archiveDateValue_(
    details.initialEffectiveTo
  );
  const targetEffectiveTo = regionBoundaryV1_archiveDateValue_(
    details.targetEffectiveTo
  );
  const initialStatus = regionBoundaryV1_status_(details.initialStatus);
  const writeEffectiveTo =
    initialStatus === REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE &&
    !initialEffectiveTo;

  if (!archivedAt || archivedAt !== details.archivedAt ||
      (details.initialEffectiveFrom && !initialEffectiveFrom) ||
      (details.initialEffectiveTo && !initialEffectiveTo) ||
      (details.targetEffectiveTo && !targetEffectiveTo) ||
      initialStatus !== details.initialStatus ||
      !Number.isSafeInteger(details.initialVersion) ||
      details.initialVersion < 1 ||
      [
        REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT,
        REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE,
        REGION_BOUNDARY_V1_CONFIG.STATUS.INACTIVE
      ].indexOf(initialStatus) < 0 ||
      details.targetStatus !== REGION_BOUNDARY_V1_CONFIG.STATUS.ARCHIVED ||
      details.writeEffectiveTo !== writeEffectiveTo ||
      targetEffectiveTo !==
        (writeEffectiveTo ? archivedAt : initialEffectiveTo)) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
      operationId);
  }
  if (initialStatus === REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE &&
      !initialEffectiveFrom) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
      operationId);
  }
  if (writeEffectiveTo &&
      new Date(archivedAt).getTime() <=
        new Date(initialEffectiveFrom).getTime()) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
      operationId);
  }
  return {
    legacy: false,
    initialStatus: initialStatus,
    initialEffectiveFrom: initialEffectiveFrom,
    initialEffectiveTo: initialEffectiveTo,
    initialVersion: details.initialVersion,
    targetStatus: details.targetStatus,
    targetEffectiveTo: targetEffectiveTo,
    archivedAt: archivedAt,
    writeEffectiveTo: writeEffectiveTo
  };
}

function regionBoundaryV1_readArchiveRecord_(
  ss, boundaryId, regionId, intent
) {
  const table = regionBoundaryV1_readTable_(ss, "RegionBoundaries", [
    "BoundaryID", "RegionID", "Version", "Status", "EffectiveFrom",
    "EffectiveTo"
  ]);
  regionBoundaryV1_assertTableUnique_(table.rows, regionId);
  const record = regionBoundaryV1_findBoundary_(table, boundaryId);
  regionBoundaryV1_archiveDateValue_(record.EffectiveFrom);
  regionBoundaryV1_archiveDateValue_(record.EffectiveTo);
  regionBoundaryV1_assertArchiveState_(table, record);
  if (record.RegionID !== regionId ||
      (intent && Number(record.Version) !== intent.initialVersion)) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
  }
  return {
    table: table,
    record: record,
    status: regionBoundaryV1_status_(record.Status),
    effectiveFrom: regionBoundaryV1_archiveDateValue_(record.EffectiveFrom),
    effectiveTo: regionBoundaryV1_archiveDateValue_(record.EffectiveTo)
  };
}

function regionBoundaryV1_archiveSheetState_(
  ss, boundaryId, regionId, intent
) {
  const current = regionBoundaryV1_readArchiveRecord_(
    ss, boundaryId, regionId, intent
  );
  const snapshotMatches =
    current.effectiveFrom === intent.initialEffectiveFrom;
  if (snapshotMatches &&
      current.status === intent.initialStatus &&
      current.effectiveTo === intent.initialEffectiveTo) {
    return { stage: "BEFORE", current: current };
  }
  if (snapshotMatches && intent.writeEffectiveTo &&
      current.status === intent.initialStatus &&
      current.effectiveTo === intent.targetEffectiveTo) {
    return { stage: "AFTER_EFFECTIVE_TO", current: current };
  }
  if (snapshotMatches &&
      current.status === intent.targetStatus &&
      current.effectiveTo === intent.targetEffectiveTo) {
    return { stage: "ARCHIVED", current: current };
  }
  regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
}

function regionBoundaryV1_assertArchiveSheetFinal_(
  ss, boundaryId, regionId, intent
) {
  const state = regionBoundaryV1_archiveSheetState_(
    ss, boundaryId, regionId, intent
  );
  if (state.stage !== "ARCHIVED") {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
  }
  return state;
}

function regionBoundaryV1_recoverArchive_(
  ss, boundaryId, regionId, intent
) {
  let state = regionBoundaryV1_archiveSheetState_(
    ss, boundaryId, regionId, intent
  );
  if (state.stage === "ARCHIVED") return;

  if (state.stage === "BEFORE" && intent.writeEffectiveTo) {
    regionBoundaryV1_writeFields_(
      state.current.table, state.current.record._row, {
        EffectiveTo: regionBoundaryV1_date_(
          intent.targetEffectiveTo,
          "BOUNDARY_OPERATION_REVIEW_REQUIRED"
        )
      }
    );
    state = regionBoundaryV1_archiveSheetState_(
      ss, boundaryId, regionId, intent
    );
    if (state.stage !== "AFTER_EFFECTIVE_TO") {
      regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
    }
  }

  if (state.stage === "BEFORE" ||
      state.stage === "AFTER_EFFECTIVE_TO") {
    regionBoundaryV1_writeFields_(
      state.current.table, state.current.record._row, {
        Status: intent.targetStatus
      }
    );
  }
  regionBoundaryV1_assertArchiveSheetFinal_(
    ss, boundaryId, regionId, intent
  );
}

function regionBoundaryV1_api_(token, permission, action) {
  try {
    return driverRegionV1_withLock_(function (actor) {
      driverRegionV1_requireSuperAdmin_(actor);
      driverRegionV1_requirePermission_(actor, permission);
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      if (!ss) regionBoundaryV1_fail_("SCHEMA_INVALID");
      return {
        success: true,
        code: "OK",
        message: "عملیات مرز با موفقیت انجام شد.",
        data: action(ss, actor)
      };
    }, token);
  } catch (error) {
    const code = regionBoundaryV1_publicCode_(error);
    return {
      success: false,
      code: code,
      message: regionBoundaryV1_publicMessage_(code),
      data: error && error.boundaryOperationId
        ? { operationId: error.boundaryOperationId }
        : null
    };
  }
}

function regionBoundaryV1_publicCode_(error) {
  if (error && error.boundaryCode) return error.boundaryCode;
  const message = error && String(error.message || "");
  if (error && error.driverRegionCode === "PRIMARY_CHANGE_FORBIDDEN") {
    return "PERMISSION_DENIED";
  }
  if (message.indexOf("AUTHZ_PERMISSION_DENIED") === 0) {
    return "PERMISSION_DENIED";
  }
  if (message.indexOf("AUTHZ_") === 0 ||
      message === "نشست معتبر نیست یا منقضی شده است.") {
    return "AUTHENTICATION_FAILED";
  }
  if (error && error.driverRegionCode === "LOCK_TIMEOUT") {
    return "LOCK_TIMEOUT";
  }
  return "INTERNAL_ERROR";
}

function regionBoundaryV1_publicMessage_(code) {
  const messages = {
    AUTHENTICATION_FAILED: "نشست معتبر نیست یا منقضی شده است.",
    PERMISSION_DENIED: "اجازه انجام این عملیات را ندارید.",
    LOCK_TIMEOUT: "عملیات هم‌زمان است؛ وضعیت را بررسی و دوباره تلاش کنید.",
    REGION_INVALID: "شناسه منطقه معتبر نیست.",
    REGION_UNKNOWN: "منطقه موردنظر یافت نشد.",
    REGION_INACTIVE: "منطقه فعال نیست.",
    INPUT_INVALID: "ورودی عملیات مرز معتبر نیست.",
    BOUNDARY_ID_INVALID: "شناسه مرز معتبر نیست.",
    BOUNDARY_ID_CONFLICT: "شناسه مرز تکراری است.",
    BOUNDARY_NAME_INVALID: "نام مرز معتبر نیست.",
    BOUNDARY_NOT_FOUND: "مرز موردنظر یافت نشد.",
    BOUNDARY_NOT_DRAFT: "فقط مرز پیش‌نویس قابل ویرایش یا انتشار است.",
    BOUNDARY_REGION_IMMUTABLE: "منطقه مرز پیش‌نویس قابل تغییر نیست.",
    BOUNDARY_VERSION_CONFLICT: "نسخه مرز با داده موجود تداخل دارد.",
    BOUNDARY_GEOMETRY_CHANGED: "هندسه مرز با هش ثبت‌شده مطابقت ندارد.",
    BOUNDARY_PUBLICATION_UNVERIFIABLE:
      "سابقه انتشار معتبر این مرز قابل اثبات نیست.",
    BOUNDARY_STATUS_INVALID: "وضعیت مرز برای این عملیات معتبر نیست.",
    BOUNDARY_CONFLICT: "بازه مرز با نسخه دیگری تداخل دارد.",
    EFFECTIVE_FROM_INVALID: "زمان شروع اعتبار مرز معتبر نیست.",
    BOUNDARY_DATE_INVALID: "تاریخ اعتبار مرز معتبر نیست.",
    REASON_INVALID: "دلیل آرشیو مرز معتبر نیست.",
    GEOMETRY_TYPE_MISMATCH: "نوع هندسه با GeoJSON مطابقت ندارد.",
    GEOMETRY_TOO_COMPLEX: "هندسه از سقف پیچیدگی مجاز بیشتر است.",
    GEOMETRY_TOO_LARGE: "اندازه GeoJSON از حد مجاز بیشتر است.",
    BOUNDARY_OPERATION_REVIEW_REQUIRED:
      "عملیات مرز ناقص یا مبهم است و نیاز به بررسی مدیریتی دارد.",
    IDEMPOTENCY_CONFLICT:
      "شناسه درخواست قبلاً با محتوای متفاوت استفاده شده است.",
    GEOMETRY_INVALID: "هندسه GeoJSON نامعتبر است.",
    GEOMETRY_VALIDATION_UNAVAILABLE:
      "اعتبارسنجی هندسی مقاوم هنوز در دسترس نیست؛ عملیات متوقف شد.",
    INTERNAL_ERROR: "خطای داخلی رخ داد؛ عملیات تکمیل نشد."
  };
  return messages[code] || "عملیات با خطا متوقف شد.";
}

function regionBoundaryV1_fail_(code, operationId) {
  const error = new Error("BOUNDARY_" + code);
  error.boundaryCode = code;
  if (operationId) error.boundaryOperationId = String(operationId);
  throw error;
}

function regionBoundaryV1_validateDraftPayload_(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    regionBoundaryV1_fail_("INPUT_INVALID");
  }
  const allowed = {
    regionId: true,
    boundaryName: true,
    geometryType: true,
    geoJSON: true,
    requestId: true
  };
  Object.keys(payload).forEach(function (key) {
    if (!allowed[key]) regionBoundaryV1_fail_("INPUT_INVALID");
  });
  return {
    regionId: regionBoundaryV1_validateId_(payload.regionId, "REGION_INVALID"),
    boundaryName: regionBoundaryV1_text_(
      payload.boundaryName, "BOUNDARY_NAME_INVALID", 200
    ),
    geometryType: regionBoundaryV1_text_(
      payload.geometryType, "GEOMETRY_INVALID", 20
    ),
    geoJSON: payload.geoJSON,
    requestId: payload.requestId === undefined
      ? ""
      : regionBoundaryV1_validateId_(payload.requestId, "INPUT_INVALID")
  };
}

function regionBoundaryV1_listOptions_(options) {
  if (options === undefined || options === null) options = {};
  if (typeof options !== "object" || Array.isArray(options)) {
    regionBoundaryV1_fail_("INPUT_INVALID");
  }
  Object.keys(options).forEach(function (key) {
    if (key !== "status" && key !== "includeGeometry") {
      regionBoundaryV1_fail_("INPUT_INVALID");
    }
  });
  const status = options.status === undefined || options.status === ""
    ? ""
    : String(options.status).trim().toUpperCase();
  if (status && !Object.prototype.hasOwnProperty.call(
    REGION_BOUNDARY_V1_CONFIG.STATUS, status
  )) {
    regionBoundaryV1_fail_("BOUNDARY_STATUS_INVALID");
  }
  if (options.includeGeometry !== undefined &&
      typeof options.includeGeometry !== "boolean") {
    regionBoundaryV1_fail_("INPUT_INVALID");
  }
  return { status: status, includeGeometry: options.includeGeometry === true };
}

function regionBoundaryV1_canonicalizeGeometry_(input) {
  if (typeof input !== "string" ||
      input.length < 2 ||
      input.length > REGION_BOUNDARY_V1_CONFIG.MAX_CANONICAL_LENGTH) {
    regionBoundaryV1_fail_("GEOMETRY_INVALID");
  }
  const geometry = regionBoundaryV1_parseJson_(input);
  if (!geometry || typeof geometry !== "object" || Array.isArray(geometry)) {
    regionBoundaryV1_fail_("GEOMETRY_INVALID");
  }
  const keys = Object.keys(geometry).sort();
  if (keys.length !== 2 || keys[0] !== "coordinates" || keys[1] !== "type") {
    regionBoundaryV1_fail_("GEOMETRY_INVALID");
  }
  const geometryType = geometry.type;
  if (geometryType !== "Polygon" && geometryType !== "MultiPolygon") {
    regionBoundaryV1_fail_("GEOMETRY_INVALID");
  }
  let positionCount = 0;
  if (geometryType === "Polygon") {
    if (!Array.isArray(geometry.coordinates) ||
        !geometry.coordinates.length) {
      regionBoundaryV1_fail_("GEOMETRY_INVALID");
    }
    geometry.coordinates.forEach(function (ring) {
      positionCount += regionBoundaryV1_validateRingShape_(ring);
    });
  } else {
    if (!Array.isArray(geometry.coordinates) ||
        !geometry.coordinates.length) {
      regionBoundaryV1_fail_("GEOMETRY_INVALID");
    }
    geometry.coordinates.forEach(function (polygon) {
      if (!Array.isArray(polygon) || !polygon.length) {
        regionBoundaryV1_fail_("GEOMETRY_INVALID");
      }
      polygon.forEach(function (ring) {
        positionCount += regionBoundaryV1_validateRingShape_(ring);
      });
    });
  }
  if (positionCount > REGION_BOUNDARY_V1_CONFIG.MAX_POSITIONS) {
    regionBoundaryV1_fail_("GEOMETRY_TOO_COMPLEX");
  }
  const canonicalGeoJSON = regionBoundaryV1_canonicalJson_(geometry);
  if (canonicalGeoJSON.length > REGION_BOUNDARY_V1_CONFIG.MAX_CANONICAL_LENGTH) {
    regionBoundaryV1_fail_("GEOMETRY_TOO_LARGE");
  }
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    REGION_BOUNDARY_V1_CONFIG.CANON_VERSION + "\n" + canonicalGeoJSON,
    Utilities.Charset.UTF_8
  );
  const hash = digest.map(function (byte) {
    return ("0" + ((byte + 256) % 256).toString(16)).slice(-2);
  }).join("");
  return {
    geometryType: geometryType,
    canonicalGeoJSON: canonicalGeoJSON,
    geometryHash: REGION_BOUNDARY_V1_CONFIG.CANON_VERSION + ":" + hash,
    positionCount: positionCount,
    canonicalLength: canonicalGeoJSON.length
  };
}

function regionBoundaryV1_validateRingShape_(ring) {
  if (!Array.isArray(ring) || ring.length < 4) {
    regionBoundaryV1_fail_("GEOMETRY_INVALID");
  }
  const seen = Object.create(null);
  let uniqueCount = 0;
  for (let i = 0; i < ring.length; i++) {
    const position = ring[i];
    if (!Array.isArray(position) || position.length !== 2 ||
        typeof position[0] !== "number" ||
        typeof position[1] !== "number" ||
        !Number.isFinite(position[0]) ||
        !Number.isFinite(position[1]) ||
        position[0] < -180 || position[0] > 180 ||
        position[1] < -90 || position[1] > 90) {
      regionBoundaryV1_fail_("GEOMETRY_INVALID");
    }
    if (Object.is(position[0], -0)) position[0] = 0;
    if (Object.is(position[1], -0)) position[1] = 0;
    if (i > 0) {
      const previous = ring[i - 1];
      if (previous[0] === position[0] &&
          previous[1] === position[1]) {
        regionBoundaryV1_fail_("GEOMETRY_INVALID");
      }
      if (Math.abs(previous[0] - position[0]) > 180) {
        regionBoundaryV1_fail_("GEOMETRY_INVALID");
      }
    }
    const key = String(position[0]) + "," + String(position[1]);
    if (i < ring.length - 1 && !seen[key]) {
      seen[key] = true;
      uniqueCount++;
    }
  }
  if (ring[0][0] !== ring[ring.length - 1][0] ||
      ring[0][1] !== ring[ring.length - 1][1] ||
      uniqueCount < 3) {
    regionBoundaryV1_fail_("GEOMETRY_INVALID");
  }
  if (ring.length > REGION_BOUNDARY_V1_CONFIG.MAX_POSITIONS) {
    regionBoundaryV1_fail_("GEOMETRY_TOO_COMPLEX");
  }
  return ring.length;
}

function regionBoundaryV1_requireCertifiedGeometry_() {
  regionBoundaryV1_fail_("GEOMETRY_VALIDATION_UNAVAILABLE");
}

function regionBoundaryV1_parseJson_(text) {
  const source = String(text);
  let index = 0;

  function whitespace_() {
    while (index < source.length &&
        /[\u0009\u000A\u000D\u0020]/.test(source.charAt(index))) index++;
  }

  function string_() {
    const start = index++;
    while (index < source.length) {
      const character = source.charAt(index++);
      if (character === '"') {
        try {
          return JSON.parse(source.slice(start, index));
        } catch (error) {
          regionBoundaryV1_fail_("GEOMETRY_INVALID");
        }
      }
      if (character === "\\") index++;
      else if (character.charCodeAt(0) < 0x20) {
        regionBoundaryV1_fail_("GEOMETRY_INVALID");
      }
    }
    regionBoundaryV1_fail_("GEOMETRY_INVALID");
  }

  function value_(depth) {
    if (depth > 20) regionBoundaryV1_fail_("GEOMETRY_INVALID");
    whitespace_();
    const character = source.charAt(index);
    if (character === '"') return string_();
    if (character === "[") {
      index++;
      const result = [];
      whitespace_();
      if (source.charAt(index) === "]") {
        index++;
        return result;
      }
      while (index < source.length) {
        result.push(value_(depth + 1));
        whitespace_();
        if (source.charAt(index) === "]") {
          index++;
          return result;
        }
        if (source.charAt(index++) !== ",") {
          regionBoundaryV1_fail_("GEOMETRY_INVALID");
        }
      }
      regionBoundaryV1_fail_("GEOMETRY_INVALID");
    }
    if (character === "{") {
      index++;
      const result = Object.create(null);
      whitespace_();
      if (source.charAt(index) === "}") {
        index++;
        return result;
      }
      while (index < source.length) {
        whitespace_();
        if (source.charAt(index) !== '"') {
          regionBoundaryV1_fail_("GEOMETRY_INVALID");
        }
        const key = string_();
        if (Object.prototype.hasOwnProperty.call(result, key)) {
          regionBoundaryV1_fail_("GEOMETRY_INVALID");
        }
        whitespace_();
        if (source.charAt(index++) !== ":") {
          regionBoundaryV1_fail_("GEOMETRY_INVALID");
        }
        result[key] = value_(depth + 1);
        whitespace_();
        if (source.charAt(index) === "}") {
          index++;
          return result;
        }
        if (source.charAt(index++) !== ",") {
          regionBoundaryV1_fail_("GEOMETRY_INVALID");
        }
      }
      regionBoundaryV1_fail_("GEOMETRY_INVALID");
    }
    const rest = source.slice(index);
    const numberMatch = rest.match(
      /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/
    );
    if (numberMatch) {
      index += numberMatch[0].length;
      const number = Number(numberMatch[0]);
      if (!Number.isFinite(number)) regionBoundaryV1_fail_("GEOMETRY_INVALID");
      return number;
    }
    if (rest.indexOf("true") === 0) {
      index += 4;
      return true;
    }
    if (rest.indexOf("false") === 0) {
      index += 5;
      return false;
    }
    if (rest.indexOf("null") === 0) {
      index += 4;
      return null;
    }
    regionBoundaryV1_fail_("GEOMETRY_INVALID");
  }

  const result = value_(0);
  whitespace_();
  if (index !== source.length) regionBoundaryV1_fail_("GEOMETRY_INVALID");
  return result;
}

function regionBoundaryV1_canonicalJson_(value) {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) regionBoundaryV1_fail_("GEOMETRY_INVALID");
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(regionBoundaryV1_canonicalJson_).join(",") + "]";
  }
  if (typeof value === "object") {
    return "{" + Object.keys(value).sort().map(function (key) {
      return JSON.stringify(key) + ":" +
        regionBoundaryV1_canonicalJson_(value[key]);
    }).join(",") + "}";
  }
  regionBoundaryV1_fail_("GEOMETRY_INVALID");
}

function regionBoundaryV1_requireRegion_(ss, regionId, requireActive) {
  const id = regionBoundaryV1_validateId_(regionId, "REGION_INVALID");
  const table = regionBoundaryV1_readTable_(
    ss, "Regions", ["RegionID", "Status"]
  );
  const matches = table.rows.filter(function (row) {
    return row.RegionID === id;
  });
  if (!matches.length) regionBoundaryV1_fail_("REGION_UNKNOWN");
  if (matches.length !== 1) regionBoundaryV1_fail_("SCHEMA_INVALID");
  if (requireActive && regionBoundaryV1_status_(matches[0].Status) !== "ACTIVE") {
    regionBoundaryV1_fail_("REGION_INACTIVE");
  }
  return matches[0];
}

function regionBoundaryV1_readTable_(ss, sheetName, requiredHeaders) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 1) {
    regionBoundaryV1_fail_("SCHEMA_INVALID");
  }
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0].map(function (value) {
      return String(value).trim();
    });
  const map = Object.create(null);
  headers.forEach(function (header, index) {
    if (!header || Object.prototype.hasOwnProperty.call(map, header)) {
      regionBoundaryV1_fail_("SCHEMA_INVALID");
    }
    map[header] = index;
  });
  requiredHeaders.forEach(function (header) {
    if (!Object.prototype.hasOwnProperty.call(map, header)) {
      regionBoundaryV1_fail_("SCHEMA_INVALID");
    }
  });
  const values = sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length)
      .getValues()
    : [];
  return {
    sheet: sheet,
    headers: headers,
    map: map,
    rows: values.map(function (row, index) {
      const object = Object.create(null);
      headers.forEach(function (header, column) {
        object[header] = row[column];
      });
      object._row = index + 2;
      return object;
    })
  };
}

function regionBoundaryV1_findBoundary_(table, boundaryId) {
  const matches = table.rows.filter(function (row) {
    return String(row.BoundaryID || "").trim() === boundaryId;
  });
  if (!matches.length) regionBoundaryV1_fail_("BOUNDARY_NOT_FOUND");
  if (matches.length !== 1) regionBoundaryV1_fail_("SCHEMA_INVALID");
  return matches[0];
}

function regionBoundaryV1_nextVersion_(rows, regionId) {
  let maximum = 0;
  const seen = Object.create(null);
  rows.forEach(function (row) {
    if (String(row.RegionID || "").trim() !== regionId) return;
    const version = Number(row.Version);
    if (!Number.isSafeInteger(version) || version < 1) {
      regionBoundaryV1_fail_("SCHEMA_INVALID");
    }
    if (seen[String(version)]) regionBoundaryV1_fail_("SCHEMA_INVALID");
    seen[String(version)] = true;
    maximum = Math.max(maximum, version);
  });
  return maximum + 1;
}

function regionBoundaryV1_assertUniqueBoundary_(
  rows, boundaryId, regionId, version, allowExisting
) {
  let idCount = 0;
  let versionCount = 0;
  rows.forEach(function (row) {
    if (String(row.BoundaryID || "").trim() === boundaryId) idCount++;
    if (String(row.RegionID || "").trim() === regionId &&
        String(row.Version || "").trim() === String(version)) {
      versionCount++;
    }
  });
  if (allowExisting && idCount !== 1) {
    regionBoundaryV1_fail_("SCHEMA_INVALID");
  }
  if (!allowExisting && idCount) {
    regionBoundaryV1_fail_("BOUNDARY_ID_CONFLICT");
  }
  if (versionCount > 1) regionBoundaryV1_fail_("SCHEMA_INVALID");
  if (versionCount === 1 && !rows.some(function (row) {
    return String(row.BoundaryID || "").trim() === boundaryId &&
      String(row.RegionID || "").trim() === regionId &&
      String(row.Version || "").trim() === String(version);
  })) {
    regionBoundaryV1_fail_("BOUNDARY_VERSION_CONFLICT");
  }
}

function regionBoundaryV1_assertTableUnique_(rows, regionId) {
  const ids = Object.create(null);
  const versions = Object.create(null);
  rows.forEach(function (row) {
    const id = String(row.BoundaryID || "").trim();
    const rowRegionId = String(row.RegionID || "").trim();
    const version = String(row.Version || "").trim();
    if (!id || !rowRegionId || !version) {
      regionBoundaryV1_fail_("SCHEMA_INVALID");
    }
    if (ids[id]) regionBoundaryV1_fail_("SCHEMA_INVALID");
    ids[id] = true;
    if (rowRegionId === regionId) {
      const numericVersion = Number(version);
      if (!Number.isSafeInteger(numericVersion) || numericVersion < 1) {
        regionBoundaryV1_fail_("SCHEMA_INVALID");
      }
      const key = rowRegionId + "|" + numericVersion;
      if (versions[key]) regionBoundaryV1_fail_("SCHEMA_INVALID");
      versions[key] = true;
    }
  });
}

function regionBoundaryV1_planPublish_(rows, draft, start) {
  const regionRows = rows.filter(function (row) {
    return String(row.RegionID || "").trim() ===
      String(draft.RegionID || "").trim();
  });
  const active = regionRows.filter(function (row) {
    return String(row.Status || "").trim().toUpperCase() ===
      REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE;
  });
  const intervals = [];
  active.forEach(function (row) {
    const from = regionBoundaryV1_date_(row.EffectiveFrom, "BOUNDARY_DATE_INVALID");
    const to = row.EffectiveTo
      ? regionBoundaryV1_date_(row.EffectiveTo, "BOUNDARY_DATE_INVALID")
      : null;
    if (to && to.getTime() <= from.getTime()) {
      regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
    }
    intervals.push({ row: row, from: from, to: to });
  });
  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      if (regionBoundaryV1_intervalsOverlap_(
        intervals[i].from, intervals[i].to,
        intervals[j].from, intervals[j].to
      )) {
        regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
      }
    }
  }
  let closeRecord = null;
  intervals.forEach(function (interval) {
    if (start.getTime() > interval.from.getTime() && !interval.to) {
      if (closeRecord) regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
      closeRecord = interval.row;
    } else if (start.getTime() > interval.from.getTime() &&
        interval.to && interval.to.getTime() > start.getTime()) {
      regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
    } else if (regionBoundaryV1_intervalsOverlap_(
      start, null, interval.from, interval.to
    )) {
      regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
    }
  });
  return { closeRecord: closeRecord };
}

function regionBoundaryV1_assertNoActiveOverlap_(rows, regionId) {
  const active = rows.filter(function (row) {
    return String(row.RegionID || "").trim() === regionId &&
      String(row.Status || "").trim().toUpperCase() ===
        REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE;
  });
  const intervals = active.map(function (row) {
    const from = regionBoundaryV1_date_(
      row.EffectiveFrom, "BOUNDARY_DATE_INVALID"
    );
    const to = row.EffectiveTo
      ? regionBoundaryV1_date_(row.EffectiveTo, "BOUNDARY_DATE_INVALID")
      : null;
    if (to && to.getTime() <= from.getTime()) {
      regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
    }
    return {
      from: from,
      to: to
    };
  });
  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      if (regionBoundaryV1_intervalsOverlap_(
        intervals[i].from, intervals[i].to,
        intervals[j].from, intervals[j].to
      )) {
        regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
      }
    }
  }
}

function regionBoundaryV1_intervalsOverlap_(aStart, aEnd, bStart, bEnd) {
  const aEndTime = aEnd ? aEnd.getTime() : Infinity;
  const bEndTime = bEnd ? bEnd.getTime() : Infinity;
  return aStart.getTime() < bEndTime && bStart.getTime() < aEndTime;
}

function regionBoundaryV1_preflightMutation_(ss) {
  const boundaries = regionBoundaryV1_readTable_(ss, "RegionBoundaries", [
    "BoundaryID", "RegionID", "BoundaryName", "GeometryType", "GeoJSON",
    "GeometryHash", "Version", "Status", "EffectiveFrom", "EffectiveTo",
    "CreatedBy", "CreatedAt", "ApprovedBy", "ApprovedAt"
  ]);
  const audit = regionBoundaryV1_readTable_(ss, "AuditLogs", [
    "LogID", "UserID", "Action", "Module", "RecordID", "Description",
    "CreatedAt"
  ]);
  return { boundaries: boundaries, audit: audit };
}

function regionBoundaryV1_makeAuditPayload_(
  operationType, boundaryId, regionId, actorUserId, fingerprint, requestId,
  details
) {
  return {
    SchemaVersion: REGION_BOUNDARY_V1_CONFIG.AUDIT_SCHEMA_VERSION,
    OperationType: operationType,
    BoundaryID: boundaryId,
    RegionID: regionId,
    ActorUserID: actorUserId,
    PayloadFingerprint: fingerprint,
    RequestID: requestId || "",
    Payload: details || {}
  };
}

function regionBoundaryV1_prepareAudit_(ss, operationId, payload) {
  const audit = regionBoundaryV1_readTable_(ss, "AuditLogs", [
    "LogID", "UserID", "Action", "Module", "RecordID", "Description",
    "CreatedAt"
  ]);
  const matches = regionBoundaryV1_auditEntries_(audit, operationId);
  if (matches.length) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
  }
  const now = new Date();
  const row = {
    LogID: Utilities.getUuid(),
    UserID: payload.ActorUserID,
    Action: payload.OperationType + "_PREPARED",
    Module: REGION_BOUNDARY_V1_CONFIG.MODULE,
    RecordID: payload.BoundaryID,
    Description: JSON.stringify(regionBoundaryV1_auditEnvelope_(
      operationId, payload, "PREPARED", now, null
    )),
    CreatedAt: now
  };
  regionBoundaryV1_appendAudit_(audit, row);
  const verified = regionBoundaryV1_readTable_(ss, "AuditLogs", [
    "LogID", "UserID", "Action", "Module", "RecordID", "Description",
    "CreatedAt"
  ]);
  const prepared = regionBoundaryV1_auditEntries_(verified, operationId);
  if (prepared.length !== 1 ||
      !regionBoundaryV1_auditMatches_(prepared[0], payload, "PREPARED")) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
  }
}

function regionBoundaryV1_commitAudit_(ss, operationId, payload, result) {
  const audit = regionBoundaryV1_readTable_(ss, "AuditLogs", [
    "LogID", "UserID", "Action", "Module", "RecordID", "Description",
    "CreatedAt"
  ]);
  const entries = regionBoundaryV1_auditEntries_(audit, operationId);
  if (entries.length !== 1 ||
      entries[0].entry.OperationStatus !== "PREPARED" ||
      !regionBoundaryV1_auditMatches_(entries[0], payload, "PREPARED")) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
  }
  const duplicate = audit.rows.some(function (row) {
    const entry = regionBoundaryV1_parseAuditDescription_(row.Description);
    return row.Module === REGION_BOUNDARY_V1_CONFIG.MODULE &&
      entry && entry.OperationID === operationId &&
      entry.OperationStatus === "COMMITTED";
  });
  if (duplicate) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
  }
  const now = new Date();
  regionBoundaryV1_appendAudit_(audit, {
    LogID: Utilities.getUuid(),
    UserID: payload.ActorUserID,
    Action: payload.OperationType + "_COMMITTED",
    Module: REGION_BOUNDARY_V1_CONFIG.MODULE,
    RecordID: payload.BoundaryID,
    Description: JSON.stringify(regionBoundaryV1_auditEnvelope_(
      operationId, payload, "COMMITTED", now, result
    )),
    CreatedAt: now
  });
  const verified = regionBoundaryV1_readTable_(ss, "AuditLogs", [
    "LogID", "UserID", "Action", "Module", "RecordID", "Description",
    "CreatedAt"
  ]);
  const committed = regionBoundaryV1_auditEntries_(verified, operationId);
  if (committed.length !== 2) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
  }
  const preparedEntry = committed.filter(function (item) {
    return item.entry.OperationStatus === "PREPARED";
  });
  const committedEntry = committed.filter(function (item) {
    return item.entry.OperationStatus === "COMMITTED";
  });
  if (preparedEntry.length !== 1 || committedEntry.length !== 1 ||
      !regionBoundaryV1_auditPairMatches_(
        preparedEntry[0], committedEntry[0]
      )) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
  }
}

function regionBoundaryV1_auditEnvelope_(
  operationId, payload, status, createdAt, result
) {
  const envelope = {
    SchemaVersion: payload.SchemaVersion,
    OperationID: operationId,
    OperationType: payload.OperationType,
    BoundaryID: payload.BoundaryID,
    RegionID: payload.RegionID,
    ActorUserID: payload.ActorUserID,
    PayloadFingerprint: payload.PayloadFingerprint,
    OperationStatus: status,
    CreatedAt: createdAt.toISOString(),
    RequestID: payload.RequestID,
    Payload: payload.Payload
  };
  if (result !== null) envelope.Result = result;
  return envelope;
}

function regionBoundaryV1_assertNoIncompleteOperations_(
  ss, scope, allowedPrepared
) {
  const audit = regionBoundaryV1_readTable_(ss, "AuditLogs", [
    "LogID", "UserID", "Action", "Module", "RecordID", "Description",
    "CreatedAt"
  ]);
  const groups = regionBoundaryV1_groupAuditOperations_(audit);
  let allowedPreparedMatched = false;
  Object.keys(groups).forEach(function (id) {
    const group = groups[id];
    if (group.prepared.length === 1 && group.committed.length === 1 &&
        regionBoundaryV1_auditPairMatches_(
          group.prepared[0], group.committed[0]
        )) return;
    if (allowedPrepared && id === allowedPrepared.operationId) {
      if (group.entries.length !== 1 ||
          group.prepared.length !== 1 ||
          group.committed.length !== 0 ||
          !regionBoundaryV1_auditMatches_(
            group.prepared[0], allowedPrepared.payload, "PREPARED"
          )) {
        regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", id);
      }
      allowedPreparedMatched = true;
      return;
    }
    if (!scope || regionBoundaryV1_auditInScope_(group, scope)) {
      regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", id);
    }
  });
  if (allowedPrepared && !allowedPreparedMatched) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED",
      allowedPrepared.operationId);
  }
}

function regionBoundaryV1_auditInScope_(group, scope) {
  if (!scope) return true;
  return group.entries.some(function (item) {
    const entry = item.entry;
    if (scope.boundaryId && entry.BoundaryID === scope.boundaryId) return true;
    return scope.regionWide && scope.regionId &&
      entry.RegionID === scope.regionId;
  });
}

function regionBoundaryV1_groupAuditOperations_(audit) {
  const groups = Object.create(null);
  audit.rows.forEach(function (row) {
    if (row.Module !== REGION_BOUNDARY_V1_CONFIG.MODULE) {
      const boundaryAction = /^(CREATE_DRAFT|UPDATE_DRAFT|PUBLISH|ARCHIVE)_(PREPARED|COMMITTED)$/.test(
        String(row.Action || "")
      );
      if (boundaryAction) {
        regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
      }
      return;
    }
    const entry = regionBoundaryV1_parseAuditDescription_(row.Description);
    if (!regionBoundaryV1_validAuditEntry_(row, entry)) {
      regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
    }
    const id = entry.OperationID;
    const group = groups[id] || (groups[id] = {
      prepared: [],
      committed: [],
      entries: []
    });
    const item = { row: row, entry: entry };
    group.entries.push(item);
    if (entry.OperationStatus === "PREPARED") group.prepared.push(item);
    else group.committed.push(item);
  });
  return groups;
}

function regionBoundaryV1_validAuditEntry_(row, entry) {
  const operationTypes = [
    "CREATE_DRAFT", "UPDATE_DRAFT", "PUBLISH", "ARCHIVE"
  ];
  if (!entry || entry.SchemaVersion !==
        REGION_BOUNDARY_V1_CONFIG.AUDIT_SCHEMA_VERSION ||
      typeof entry.OperationID !== "string" || !entry.OperationID ||
      typeof entry.OperationType !== "string" || !entry.OperationType ||
      operationTypes.indexOf(entry.OperationType) < 0 ||
      entry.OperationID.indexOf(entry.OperationType + ":") !== 0 ||
      typeof entry.BoundaryID !== "string" || !entry.BoundaryID ||
      typeof entry.RegionID !== "string" || !entry.RegionID ||
      typeof entry.ActorUserID !== "string" || !entry.ActorUserID ||
      typeof entry.PayloadFingerprint !== "string" ||
      !/^[0-9a-f]{64}$/.test(entry.PayloadFingerprint) ||
      ["PREPARED", "COMMITTED"].indexOf(entry.OperationStatus) < 0 ||
      typeof entry.CreatedAt !== "string" ||
      !Number.isFinite(new Date(entry.CreatedAt).getTime()) ||
      typeof entry.RequestID !== "string" ||
      !entry.Payload || typeof entry.Payload !== "object" ||
      Array.isArray(entry.Payload)) return false;
  if (!String(row.LogID || "")) return false;
  if (entry.RequestID &&
      regionBoundaryV1_requestOperationId_(
        entry.OperationType, entry.ActorUserID, entry.RequestID
      ) !== entry.OperationID) return false;
  return !!regionBoundaryV1_dateValue_(row.CreatedAt) &&
    String(row.UserID) === entry.ActorUserID &&
    String(row.RecordID || "") === entry.BoundaryID &&
    String(row.Action || "") ===
      entry.OperationType + "_" + entry.OperationStatus;
}

function regionBoundaryV1_auditPairMatches_(prepared, committed) {
  const a = prepared.entry;
  const b = committed.entry;
  return regionBoundaryV1_auditEntriesCoreEqual_(a, b) &&
    b.Result && typeof b.Result === "object" &&
    !Array.isArray(b.Result) && Object.keys(b.Result).length > 0;
}

function regionBoundaryV1_auditEntriesCoreEqual_(a, b) {
  return a.SchemaVersion === b.SchemaVersion &&
    a.OperationID === b.OperationID &&
    a.OperationType === b.OperationType &&
    a.BoundaryID === b.BoundaryID &&
    a.RegionID === b.RegionID &&
    a.ActorUserID === b.ActorUserID &&
    a.PayloadFingerprint === b.PayloadFingerprint &&
    a.RequestID === b.RequestID &&
    regionBoundaryV1_canonicalJson_(a.Payload) ===
      regionBoundaryV1_canonicalJson_(b.Payload);
}

function regionBoundaryV1_auditMatches_(item, payload, status) {
  const entry = item.entry;
  return entry.OperationStatus === status &&
    entry.SchemaVersion === payload.SchemaVersion &&
    entry.OperationType === payload.OperationType &&
    entry.BoundaryID === payload.BoundaryID &&
    entry.RegionID === payload.RegionID &&
    entry.ActorUserID === payload.ActorUserID &&
    entry.PayloadFingerprint === payload.PayloadFingerprint &&
    entry.RequestID === payload.RequestID &&
    regionBoundaryV1_canonicalJson_(entry.Payload) ===
      regionBoundaryV1_canonicalJson_(payload.Payload) &&
    String(item.row.UserID) === payload.ActorUserID &&
    String(item.row.RecordID || "") === payload.BoundaryID &&
    String(item.row.Action || "") === payload.OperationType + "_" + status;
}

function regionBoundaryV1_findIdempotentResult_(
  audit, operationId, expected
) {
  const entries = regionBoundaryV1_auditEntries_(audit, operationId);
  if (!entries.length) return null;
  if (entries.length !== 2) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
  }
  const prepared = entries.filter(function (item) {
    return item.entry.OperationStatus === "PREPARED";
  });
  const committed = entries.filter(function (item) {
    return item.entry.OperationStatus === "COMMITTED";
  });
  if (prepared.length !== 1 || committed.length !== 1 ||
      !regionBoundaryV1_auditPairMatches_(prepared[0], committed[0])) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
  }
  const validCore = entries.every(function (item) {
    const entry = item.entry;
    return entry.OperationType === expected.operationType &&
      entry.ActorUserID === expected.actorUserId &&
      entry.RegionID === expected.regionId &&
      entry.PayloadFingerprint === expected.payloadFingerprint &&
      entry.RequestID === expected.requestId &&
      (!expected.boundaryId || entry.BoundaryID === expected.boundaryId);
  });
  if (!validCore) regionBoundaryV1_fail_("IDEMPOTENCY_CONFLICT");
  const entry = committed[0].entry;
  return {
    result: entry.Result,
    geometryCertified: entry.Payload.geometryCertified === true,
    payload: entry.Payload
  };
}

function regionBoundaryV1_findArchiveResult_(
  audit, boundaryId, regionId, actorUserId, reason
) {
  const fingerprint = regionBoundaryV1_payloadFingerprint_({
    operationType: "ARCHIVE",
    actorUserId: actorUserId,
    boundaryId: boundaryId,
    regionId: regionId,
    reason: reason
  });
  const operationId = regionBoundaryV1_operationId_(
    "ARCHIVE", boundaryId, reason, actorUserId
  );
  const prior = regionBoundaryV1_findIdempotentResult_(
    audit, operationId, {
      operationType: "ARCHIVE",
      boundaryId: boundaryId,
      regionId: regionId,
      actorUserId: actorUserId,
      payloadFingerprint: fingerprint,
      requestId: ""
    }
  );
  return prior ? prior.result : null;
}

function regionBoundaryV1_auditEntries_(audit, operationId) {
  const matches = [];
  audit.rows.forEach(function (row) {
    if (row.Module !== REGION_BOUNDARY_V1_CONFIG.MODULE) return;
    const entry = regionBoundaryV1_parseAuditDescription_(row.Description);
    if (!entry || entry.OperationID !== operationId) return;
    if (!regionBoundaryV1_validAuditEntry_(row, entry)) {
      regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED", operationId);
    }
    matches.push({ row: row, entry: entry });
  });
  return matches;
}

function regionBoundaryV1_parseAuditDescription_(description) {
  try {
    const value = JSON.parse(String(description || ""));
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : null;
  } catch (error) {
    return null;
  }
}

function regionBoundaryV1_appendAudit_(table, record) {
  const row = table.headers.map(function (header) {
    return Object.prototype.hasOwnProperty.call(record, header)
      ? record[header]
      : "";
  });
  table.sheet.appendRow(row);
}

function regionBoundaryV1_assertRecordState_(
  ss, boundaryId, regionId, expectedStatus, expectedFields
) {
  const table = regionBoundaryV1_readTable_(ss, "RegionBoundaries", [
    "BoundaryID", "RegionID", "Status", "EffectiveFrom", "EffectiveTo",
    "ApprovedBy", "ApprovedAt"
  ]);
  const record = regionBoundaryV1_findBoundary_(table, boundaryId);
  if (record.RegionID !== regionId ||
      regionBoundaryV1_status_(record.Status) !== expectedStatus) {
    regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
  }
  Object.keys(expectedFields).forEach(function (field) {
    const expected = expectedFields[field];
    const actual = record[field];
    let matches;
    if (expected instanceof Date || actual instanceof Date ||
        field === "EffectiveFrom" || field === "EffectiveTo" ||
        field === "ApprovedAt") {
      const expectedDate = regionBoundaryV1_dateValue_(expected);
      const actualDate = regionBoundaryV1_dateValue_(actual);
      matches = expectedDate
        ? actualDate === expectedDate
        : !actualDate && !expected && !actual;
    } else {
      matches = String(actual === null || actual === undefined ? "" : actual) ===
        String(expected === null || expected === undefined ? "" : expected);
    }
    if (!matches) {
      regionBoundaryV1_fail_("BOUNDARY_OPERATION_REVIEW_REQUIRED");
    }
  });
  return record;
}

function regionBoundaryV1_assertArchiveState_(table, record) {
  if (!record.BoundaryID || !record.RegionID ||
      !Number.isSafeInteger(Number(record.Version)) ||
      Number(record.Version) < 1) {
    regionBoundaryV1_fail_("SCHEMA_INVALID");
  }
  const status = regionBoundaryV1_status_(record.Status);
  const start = record.EffectiveFrom
    ? regionBoundaryV1_date_(record.EffectiveFrom, "BOUNDARY_DATE_INVALID")
    : null;
  const end = record.EffectiveTo
    ? regionBoundaryV1_date_(record.EffectiveTo, "BOUNDARY_DATE_INVALID")
    : null;
  if (status === REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE && !start) {
    regionBoundaryV1_fail_("BOUNDARY_DATE_INVALID");
  }
  if (start && end && end.getTime() <= start.getTime()) {
    regionBoundaryV1_fail_("BOUNDARY_CONFLICT");
  }
  regionBoundaryV1_assertUniqueBoundary_(
    table.rows, record.BoundaryID, record.RegionID, record.Version, true
  );
}

function regionBoundaryV1_writePublishActivation_(
  ss, table, record, actorUserId, effectiveFrom, approvedAt
) {
  const steps = [
    { field: "EffectiveFrom", value: effectiveFrom },
    { field: "ApprovedBy", value: actorUserId },
    { field: "ApprovedAt", value: approvedAt },
    { field: "Status", value: REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE }
  ];
  const expected = {
    EffectiveFrom: "",
    EffectiveTo: "",
    ApprovedBy: "",
    ApprovedAt: ""
  };
  let status = REGION_BOUNDARY_V1_CONFIG.STATUS.DRAFT;
  steps.forEach(function (step) {
    regionBoundaryV1_assertRecordState_(
      ss, record.BoundaryID, record.RegionID, status, expected
    );
    regionBoundaryV1_writeFields_(
      table, record._row, (function () {
        const update = {};
        update[step.field] = step.value;
        return update;
      })()
    );
    expected[step.field] = step.value;
    if (step.field === "Status") {
      status = REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE;
      delete expected.Status;
    }
    regionBoundaryV1_assertRecordState_(
      ss, record.BoundaryID, record.RegionID, status, expected
    );
  });
}

function regionBoundaryV1_writeArchiveTransition_(
  ss, table, record, updates
) {
  const currentStatus = regionBoundaryV1_status_(record.Status);
  const updateEffectiveTo =
    Object.prototype.hasOwnProperty.call(updates, "EffectiveTo");
  if (updateEffectiveTo) {
    regionBoundaryV1_assertRecordState_(
      ss, record.BoundaryID, record.RegionID, currentStatus, {
        EffectiveTo: record.EffectiveTo
      }
    );
    regionBoundaryV1_writeFields_(table, record._row, {
      EffectiveTo: updates.EffectiveTo
    });
    regionBoundaryV1_assertRecordState_(
      ss, record.BoundaryID, record.RegionID, currentStatus, {
        EffectiveTo: updates.EffectiveTo
      }
    );
  }
  regionBoundaryV1_assertRecordState_(
    ss, record.BoundaryID, record.RegionID, currentStatus, {
      EffectiveTo: updateEffectiveTo ? updates.EffectiveTo : record.EffectiveTo
    }
  );
  regionBoundaryV1_writeFields_(table, record._row, {
    Status: REGION_BOUNDARY_V1_CONFIG.STATUS.ARCHIVED
  });
  regionBoundaryV1_assertRecordState_(
    ss, record.BoundaryID, record.RegionID,
    REGION_BOUNDARY_V1_CONFIG.STATUS.ARCHIVED, {
      EffectiveTo: updateEffectiveTo ? updates.EffectiveTo : record.EffectiveTo
    }
  );
}

function regionBoundaryV1_appendBoundary_(ss, record) {
  regionBoundaryV1_requireCertifiedGeometry_();
  const table = regionBoundaryV1_readTable_(
    ss, "RegionBoundaries",
    Object.keys(record)
  );
  const row = table.headers.map(function (header) {
    return Object.prototype.hasOwnProperty.call(record, header)
      ? record[header]
      : "";
  });
  table.sheet.appendRow(row);
}

function regionBoundaryV1_writeFields_(table, rowNumber, updates) {
  Object.keys(updates).forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(table.map, key)) {
      regionBoundaryV1_fail_("SCHEMA_INVALID");
    }
  });
  if (Object.prototype.hasOwnProperty.call(updates, "GeometryType") ||
      Object.prototype.hasOwnProperty.call(updates, "GeoJSON") ||
      Object.prototype.hasOwnProperty.call(updates, "GeometryHash") ||
      updates.Status === REGION_BOUNDARY_V1_CONFIG.STATUS.ACTIVE ||
      Object.prototype.hasOwnProperty.call(updates, "EffectiveFrom") ||
      Object.prototype.hasOwnProperty.call(updates, "ApprovedBy") ||
      Object.prototype.hasOwnProperty.call(updates, "ApprovedAt")) {
    regionBoundaryV1_requireCertifiedGeometry_();
  }
  Object.keys(updates).forEach(function (key) {
    table.sheet.getRange(rowNumber, table.map[key] + 1).setValue(updates[key]);
  });
}

function regionBoundaryV1_date_(value, code) {
  if (typeof value === "string" &&
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    regionBoundaryV1_fail_(code);
  }
  if (!(value instanceof Date) && typeof value !== "string") {
    regionBoundaryV1_fail_(code);
  }
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) regionBoundaryV1_fail_(code);
  return date;
}

function regionBoundaryV1_dateValue_(value) {
  if (!value) return "";
  try {
    return regionBoundaryV1_date_(value, "BOUNDARY_DATE_INVALID").toISOString();
  } catch (error) {
    return "";
  }
}

function regionBoundaryV1_outputValue_(value) {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return "";
    return value.toISOString();
  }
  return value === null || value === undefined ? "" : value;
}

function regionBoundaryV1_validateId_(value, code) {
  if (typeof value !== "string" ||
      value.trim().length < 1 ||
      value.trim().length > 128 ||
      !/^[A-Za-z0-9._:-]+$/.test(value.trim())) {
    regionBoundaryV1_fail_(code);
  }
  return value.trim();
}

function regionBoundaryV1_text_(value, code, maxLength) {
  if (typeof value !== "string") regionBoundaryV1_fail_(code);
  const text = value.trim();
  if (!text || text.length > maxLength ||
      /[\u0000-\u001F\u007F-\u009F]/.test(text) ||
      /^[\s\u0000-\u001F\u007F-\u009F]*[=+\-@]/.test(text)) {
    regionBoundaryV1_fail_(code);
  }
  return text;
}

function regionBoundaryV1_status_(value) {
  return String(value === null || value === undefined ? "" : value)
    .trim()
    .toUpperCase();
}

function regionBoundaryV1_operationId_(action, boundaryId, input, actorUserId) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    action + "\n" + String(actorUserId || "") + "\n" +
      boundaryId + "\n" + input,
    Utilities.Charset.UTF_8
  );
  return action + ":" + digest.map(function (byte) {
    return ("0" + ((byte + 256) % 256).toString(16)).slice(-2);
  }).join("");
}

function regionBoundaryV1_requestOperationId_(operationType, actorUserId, requestId) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    operationType + "\n" + actorUserId + "\n" + requestId,
    Utilities.Charset.UTF_8
  );
  return operationType + ":REQUEST:" + digest.map(function (byte) {
    return ("0" + ((byte + 256) % 256).toString(16)).slice(-2);
  }).join("");
}

function regionBoundaryV1_payloadFingerprint_(payload) {
  const canonical = regionBoundaryV1_canonicalJson_(payload);
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    "REGION_BOUNDARY_PAYLOAD_V1\n" + canonical,
    Utilities.Charset.UTF_8
  );
  return digest.map(function (byte) {
    return ("0" + ((byte + 256) % 256).toString(16)).slice(-2);
  }).join("");
}
