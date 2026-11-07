function initializeTripPricingDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let policySheet = ss.getSheetByName(
    TRIP_PRICING_CONFIG.POLICY_SHEET
  );

  if (!policySheet) {
    policySheet = ss.insertSheet(
      TRIP_PRICING_CONFIG.POLICY_SHEET
    );
  }

  tripPricingEnsureHeaders_(
    policySheet,
    TRIP_PRICING_CONFIG.POLICY_HEADERS
  );

  let breakdownSheet = ss.getSheetByName(
    TRIP_PRICING_CONFIG.BREAKDOWN_SHEET
  );

  if (!breakdownSheet) {
    breakdownSheet = ss.insertSheet(
      TRIP_PRICING_CONFIG.BREAKDOWN_SHEET
    );
  }

  tripPricingEnsureHeaders_(
    breakdownSheet,
    [
      'BreakdownID',
      'TripID',
      'FareComponent',
      'ComponentTitle',
      'CalculationType',
      'Quantity',
      'UnitPriceRial',
      'AmountRial',
      'IsRefundable',
      'CreatedAt',
      ...TRIP_PRICING_CONFIG.BREAKDOWN_EXTRA_HEADERS
    ]
  );

  return {
    success: true,
    sheets: [
      TRIP_PRICING_CONFIG.POLICY_SHEET,
      TRIP_PRICING_CONFIG.BREAKDOWN_SHEET
    ],
    message: 'ساختار قیمت‌گذاری آماده است.'
  };
}


/**
 * اطمینان از وجود ستون‌ها بدون حذف اطلاعات قبلی
 */
function tripPricingEnsureHeaders_(sheet, requiredHeaders) {
  const lastColumn = sheet.getLastColumn();

  let currentHeaders = lastColumn > 0
    ? sheet.getRange(1, 1, 1, lastColumn)
      .getValues()[0].map(String)
    : [];

  if (currentHeaders.length === 0) {
    sheet.getRange(
      1, 1, 1, requiredHeaders.length
    ).setValues([requiredHeaders]);

    sheet.setFrozenRows(1);
    return;
  }

  const missing = requiredHeaders.filter(
    header => !currentHeaders.includes(header)
  );

  if (missing.length > 0) {
    sheet.getRange(
      1,
      currentHeaders.length + 1,
      1,
      missing.length
    ).setValues([missing]);
  }

  sheet.setFrozenRows(1);
}


/**
 * ایجاد سیاست آزمایشی قیمت‌گذاری
 * اجرای مجدد باعث ایجاد سیاست تکراری نمی‌شود.
 */
function createTestTripPricingPolicy() {
  initializeTripPricingDatabase();

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(
    TRIP_PRICING_CONFIG.POLICY_SHEET
  );

  const policyId = 'TEST_PRICING_POLICY_001';

  const values = sheet.getDataRange().getValues();
  const headers = values[0].map(String);

  const existing = values.slice(1).find(row =>
    String(row[headers.indexOf('PolicyID')]) === policyId
  );

  if (existing) {
    return {
      success: true,
      policyId: policyId,
      message: 'سیاست آزمایشی از قبل وجود دارد.'
    };
  }

  const now = new Date();

  const policy = {
    PolicyID: policyId,
    RegionID: 'TEST_REGION_001',
    PolicyName: 'سیاست آزمایشی قیمت‌گذاری',
    Version: 1,

    BaseFareRial: 50000,
    PricePerKmRial: 12000,
    PricePerMinuteRial: 3000,
    MinimumFareRial: 120000,
    StopFeeRial: 20000,

    VehicleMultipliersJSON: '{}',

    DiscountEnabled: true,
    RoundingUnitRial: 1000,

    EffectiveFrom: new Date('2026-10-31T00:00:00+03:30'),
    EffectiveTo: '',

    Status: 'ACTIVE',
    CreatedBy: 'SYSTEM_TEST',
    CreatedAt: now,
    UpdatedAt: now
  };

  sheet.appendRow(
    headers.map(header =>
      Object.prototype.hasOwnProperty.call(policy, header)
        ? policy[header]
        : ''
    )
  );

  return {
    success: true,
    policyId: policyId,
    regionId: policy.RegionID,
    version: policy.Version,
    message: 'سیاست آزمایشی ایجاد شد.'
  };
}


/**
 * تبدیل ردیف شیت به شیء
 */
function tripPricingRowToObject_(headers, row) {
  const obj = {};

  headers.forEach((header, index) => {
    obj[header] = row[index];
  });

  return obj;
}


/**
 * پیدا کردن سیاست معتبر در تاریخ موردنظر
 */
function getActiveTripPricingPolicy(regionId, effectiveDate) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName(TRIP_PRICING_CONFIG.POLICY_SHEET);

  if (!sheet) {
    throw new Error('جدول سیاست‌های قیمت‌گذاری وجود ندارد.');
  }

  const data = sheet.getDataRange().getValues();

  if (data.length < 2) {
    throw new Error('هیچ سیاست قیمت‌گذاری ثبت نشده است.');
  }

  const headers = data[0].map(String);
  const targetDate = effectiveDate
    ? new Date(effectiveDate)
    : new Date();

  if (isNaN(targetDate.getTime())) {
    throw new Error('تاریخ اعتبار سیاست نامعتبر است.');
  }

  const policies = data.slice(1)
    .map(row => tripPricingRowToObject_(headers, row))
    .filter(policy => {
      if (String(policy.RegionID) !== String(regionId)) {
        return false;
      }

      if (String(policy.Status).toUpperCase() !== 'ACTIVE') {
        return false;
      }

      const from = new Date(policy.EffectiveFrom);

      if (isNaN(from.getTime()) || from > targetDate) {
        return false;
      }

      if (policy.EffectiveTo) {
        const to = new Date(policy.EffectiveTo);

        if (isNaN(to.getTime()) || to < targetDate) {
          return false;
        }
      }

      return true;
    });

  if (policies.length === 0) {
    throw new Error(
      'برای این منطقه در تاریخ موردنظر سیاست قیمت‌گذاری فعالی وجود ندارد.'
    );
  }

  if (policies.length > 1) {
    throw new Error(
      'بیش از یک سیاست قیمت‌گذاری فعال وجود دارد؛ هم‌پوشانی سیاست‌ها باید اصلاح شود.'
    );
  }

  return policies[0];
}


/**
 * گرد کردن مبلغ به واحد تعیین‌شده
 */
function tripPricingRound_(amount, unit) {
  const roundingUnit = Math.max(1, Number(unit) || 1);

  return Math.round(amount / roundingUnit) * roundingUnit;
}


/**
 * محاسبه پیش‌فاکتور سفر
 *
 * ورودی:
 * {
 *   tripId,
 *   distanceMeters,
 *   durationMinutes,
 *   stopCount,
 *   discountRial
 * }
 */


function calculateTripFareQuote(payload) {
  if (!payload || !payload.tripId) {
    throw new Error('شناسه سفر الزامی است.');
  }

  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(20000);

    const result = tripOfferGetTrip_(payload.tripId);
    const trip = result.trip;
    const tripSheet = result.sheet;

    const status = String(
      trip.TripStatus || trip.Status || ''
    ).toUpperCase();

    const closedStatuses = [
      'ACCEPTED',
      'ARRIVED',
      'ON_TRIP',
      'COMPLETED',
      'CANCELLED'
    ];

    if (closedStatuses.includes(status)) {
      throw new Error(
        'برای سفری که وارد مرحله پذیرش یا مراحل بعدی شده است، امکان صدور پیش‌فاکتور جدید وجود ندارد.'
      );
    }

    // جلوگیری از صدور پیش‌فاکتور پس از شروع یا پایان سفر




    const roundRial = value => Math.round(Number(value));

    const distanceMeters = Number(payload.distanceMeters);
    const durationMinutes = Number(payload.durationMinutes);
    const stopCount = Number(payload.stopCount || 0);
    const discountRial = Number(payload.discountRial || 0);

    if (
      !Number.isFinite(distanceMeters) ||
      distanceMeters < 0 ||
      distanceMeters > 1000000
    ) {
      throw new Error('مسافت سفر معتبر نیست.');
    }

    if (
      !Number.isFinite(durationMinutes) ||
      durationMinutes < 0 ||
      durationMinutes > 1440
    ) {
      throw new Error('مدت سفر معتبر نیست.');
    }

    if (
      !Number.isInteger(stopCount) ||
      stopCount < 0 ||
      stopCount > 50
    ) {
      throw new Error('تعداد توقف‌ها معتبر نیست.');
    }

    if (
      !Number.isFinite(discountRial) ||
      discountRial < 0
    ) {
      throw new Error('مبلغ تخفیف معتبر نیست.');
    }

    const pricingDate = trip.RequestedAt || new Date();

    const policy = getActiveTripPricingPolicy(
      trip.RegionID,
      pricingDate
    );

    const baseFare = Number(policy.BaseFareRial);
    const perKm = Number(policy.PricePerKmRial);
    const perMinute = Number(policy.PricePerMinuteRial);
    const minimumFare = Number(policy.MinimumFareRial);
    const stopFee = Number(policy.StopFeeRial);
    const roundingUnit = Number(policy.RoundingUnitRial);

    const multipliers = policy.VehicleMultipliersJSON
      ? JSON.parse(policy.VehicleMultipliersJSON)
      : {};

    const vehicleMultiplier = Number(
      multipliers[String(trip.VehicleTypeID)] || 1
    );

    const rates = [
      baseFare,
      perKm,
      perMinute,
      minimumFare,
      stopFee,
      roundingUnit,
      vehicleMultiplier
    ];

    if (
      rates.some(value =>
        !Number.isFinite(value) || value < 0
      )
    ) {
      throw new Error('نرخ‌های سیاست قیمت‌گذاری نامعتبر هستند.');
    }

    if (vehicleMultiplier <= 0 || roundingUnit <= 0) {
      throw new Error('ضریب وسیله و واحد گرد کردن باید مثبت باشند.');
    }

    // محاسبه اجزای پایه با گرد کردن به ریال صحیح
    const distanceKm = distanceMeters / 1000;

    const baseAmount = roundRial(baseFare);
    const distanceAmount = roundRial(distanceKm * perKm);
    const durationAmount = roundRial(durationMinutes * perMinute);
    const stopsAmount = roundRial(stopCount * stopFee);
    const minimumFareRial = roundRial(minimumFare);

    const rawSubtotal =
      baseAmount +
      distanceAmount +
      durationAmount +
      stopsAmount;

    // اعمال ضریب نوع وسیله
    const afterVehicleMultiplier = roundRial(
      rawSubtotal * vehicleMultiplier
    );

    // اعمال حداقل کرایه
    const beforeDiscount = Math.max(
      minimumFareRial,
      afterVehicleMultiplier
    );

    const minimumFareAdjustment =
      beforeDiscount - afterVehicleMultiplier;

    // بررسی مجاز بودن تخفیف
    const discountEnabled =
      String(policy.DiscountEnabled).toUpperCase() === 'TRUE' ||
      policy.DiscountEnabled === true;

    // تخفیف نباید کرایه را از حداقل مجاز پایین‌تر ببرد
    const maximumDiscount = Math.max(
      0,
      beforeDiscount - minimumFareRial
    );

    const appliedDiscount = discountEnabled
      ? Math.min(roundRial(discountRial), maximumDiscount)
      : 0;

    const beforeRounding =
      beforeDiscount - appliedDiscount;

    // گرد کردن مبلغ نهایی
    let finalQuote = tripPricingRound_(
      beforeRounding,
      roundingUnit
    );

    finalQuote = Math.max(
      minimumFareRial,
      roundRial(finalQuote)
    );

    const roundingAdjustment =
      finalQuote - beforeRounding;

    // اجزای محاسبه
    const components = [
      {
        code: 'BASE_FARE',
        title: 'کرایه پایه',
        quantity: 1,
        unitPrice: baseAmount,
        amount: baseAmount
      },
      {
        code: 'DISTANCE',
        title: 'هزینه مسافت',
        quantity: distanceKm,
        unitPrice: perKm,
        amount: distanceAmount
      },
      {
        code: 'DURATION',
        title: 'هزینه زمان',
        quantity: durationMinutes,
        unitPrice: perMinute,
        amount: durationAmount
      },
      {
        code: 'STOPS',
        title: 'هزینه توقف‌ها',
        quantity: stopCount,
        unitPrice: stopFee,
        amount: stopsAmount
      },
      {
        code: 'VEHICLE_MULTIPLIER',
        title: 'ضریب نوع وسیله',
        quantity: vehicleMultiplier,
        unitPrice: 1,
        amount: afterVehicleMultiplier - rawSubtotal
      },
      {
        code: 'MINIMUM_FARE_ADJUSTMENT',
        title: 'تعدیل حداقل کرایه',
        quantity: 1,
        unitPrice: 1,
        amount: minimumFareAdjustment
      },
      {
        code: 'DISCOUNT',
        title: 'تخفیف',
        quantity: 1,
        unitPrice: -appliedDiscount,
        amount: -appliedDiscount
      },
      {
        code: 'ROUNDING',
        title: 'تعدیل گرد کردن مبلغ',
        quantity: 1,
        unitPrice: 1,
        amount: roundingAdjustment
      }
    ];

    // کنترل تطابق اجزای محاسبه با مبلغ نهایی
    const componentsTotal = components.reduce(
      (sum, item) => sum + item.amount,
      0
    );

    if (componentsTotal !== finalQuote) {
      throw new Error(
        'مجموع اجزای کرایه با مبلغ نهایی مطابقت ندارد.'
      );
    }

    const quoteId = Utilities.getUuid();
    const now = new Date();

        // ------------------------------------------------
    // 8.0 رزرو تخفیف کمپین برای سفر
    // ------------------------------------------------

    let discountReservation = null;
    let discountUsageId = '';

    if (discountSource === 'CAMPAIGN') {

      if (!appliedCampaign || !discountCampaignCode) {
        throw new Error(
          'اطلاعات کمپین برای رزرو تخفیف ناقص است.'
        );
      }

      if (appliedDiscount <= 0) {
        throw new Error(
          'مبلغ تخفیف قابل اعمال صفر است؛ رزرو کمپین انجام نشد.'
        );
      }

      // استفاده از تابع داخلی برای جلوگیری از قفل تو در تو
      discountReservation = reserveDiscountUsageInternal_({

        CampaignCode: discountCampaignCode,

        TripID: payload.tripId,

        QuoteID: quoteId,

        PassengerID: trip.PassengerID,

        RegionID: trip.RegionID,

        ServiceType: payload.serviceType || '',

        TripType: trip.TripType || '',

        OriginalFare: beforeDiscount,

        CurrencyCode: 'IRR',

        ReservationMinutes: 10

      });

      discountUsageId = String(
        discountReservation.UsageID || ''
      );

      if (!discountUsageId) {
        throw new Error(
          'رزرو تخفیف انجام شد اما شناسه رزرو بازگردانده نشد.'
        );
      }

      // هماهنگ‌سازی مبلغ رزرو با مبلغ واقعی تخفیف
      // پس از رعایت حداقل کرایه و سقف تخفیف

      const usageRecords = getDiscountUsageRecords_();

      const usageRecord = usageRecords.find(item =>
        String(item.data.UsageID) === discountUsageId
      );

      if (!usageRecord) {
        throw new Error(
          'رکورد رزرو تخفیف پس از ثبت پیدا نشد.'
        );
      }

      updateDiscountUsageRow_(
        getDiscountSheet_(DISCOUNT_CONFIG.USAGE_SHEET),
        usageRecord.rowNumber,
        {
          DiscountAmount: appliedDiscount,
          FinalFare: beforeDiscount - appliedDiscount
        }
      );

      SpreadsheetApp.flush();

      Logger.log(
        'DISCOUNT RESERVED: ' +
        JSON.stringify({
          UsageID: discountUsageId,
          TripID: payload.tripId,
          QuoteID: quoteId,
          CampaignCode: discountCampaignCode,
          DiscountAmount: appliedDiscount,
          Status: 'RESERVED'
        })
      );
    }

    // ثبت جزئیات اجزای پیش‌فاکتور
    const breakdownSheet = SpreadsheetApp
      .getActiveSpreadsheet()
      .getSheetByName(TRIP_PRICING_CONFIG.BREAKDOWN_SHEET);

    if (!breakdownSheet) {
      throw new Error('شیت جزئیات محاسبه کرایه پیدا نشد.');
    }

    const breakdownHeaders = breakdownSheet
      .getRange(1, 1, 1, breakdownSheet.getLastColumn())
      .getValues()[0].map(String);

    const breakdownRows = components
      .filter(component => component.amount !== 0)
      .map(component => {
        const record = {
          BreakdownID: Utilities.getUuid(),
          TripID: payload.tripId,
          FareComponent: component.code,
          ComponentTitle: component.title,
          CalculationType: 'QUOTE',
          Quantity: component.quantity,
          UnitPriceRial: roundRial(component.unitPrice),
          AmountRial: roundRial(component.amount),
          IsRefundable: false,
          CreatedAt: now,
          QuoteID: quoteId,
          PolicyID: policy.PolicyID,
          PolicyVersion: policy.Version
        };

        return breakdownHeaders.map(header =>
          Object.prototype.hasOwnProperty.call(record, header)
            ? record[header]
            : ''
        );
      });

    // ثبت تصویر ثابت پیش‌فاکتور
    // این تابع باید قبلاً در پروژه تعریف شده باشد.
    saveTripPricingQuoteSnapshot_({
      quoteId: quoteId,
      tripId: payload.tripId,
      regionId: trip.RegionID,
      calculationType: 'STANDARD_QUOTE',
      currencyCode: 'IRR',

      policy: policy,

      rules: [],

      inputs: {
        distanceMeters: distanceMeters,
        durationMinutes: durationMinutes,
        stopCount: stopCount,
        requestedDiscountRial: discountRial,
        vehicleTypeId: trip.VehicleTypeID,
        pricingDate: pricingDate,
        discountUsageId: discountUsageId
      },

      appliedFactors: {
        vehicleMultiplier: vehicleMultiplier
      },

      components: components,

      baseSubtotal: rawSubtotal,
      afterVehicleMultiplier: afterVehicleMultiplier,
      beforeDiscount: beforeDiscount,
      requestedDiscount: discountRial,
      appliedDiscount: appliedDiscount,
      finalFare: finalQuote
    });

    if (breakdownRows.length > 0) {
      breakdownSheet.getRange(
        breakdownSheet.getLastRow() + 1,
        1,
        breakdownRows.length,
        breakdownHeaders.length
      ).setValues(breakdownRows);
    }

    // به‌روزرسانی اطلاعات پیش‌فاکتور در سفر
    const tripHeaders = tripSheet
      .getRange(1, 1, 1, tripSheet.getLastColumn())
      .getValues()[0].map(String);

    const tripUpdates = {
      EstimatedDistanceMeters: distanceMeters,
      EstimatedDurationMinutes: durationMinutes,
      EstimatedFareRial: finalQuote,
      PricingPolicyID: policy.PolicyID,
      PricingPolicyVersion: policy.Version,
      UpdatedAt: now
    };

    Object.keys(tripUpdates).forEach(key => {
      const column = tripHeaders.indexOf(key) + 1;

      if (column > 0) {
        tripSheet.getRange(trip._row, column)
          .setValue(tripUpdates[key]);
      }
    });

    const output = {
      success: true,
      quoteId: quoteId,
      tripId: payload.tripId,
      regionId: trip.RegionID,
      policyId: policy.PolicyID,
      policyVersion: policy.Version,
      distanceKm: distanceKm,
      durationMinutes: durationMinutes,
      stopCount: stopCount,
      vehicleMultiplier: vehicleMultiplier,
      subtotalRial: rawSubtotal,
      discountRial: appliedDiscount,
      estimatedFareRial: finalQuote,
      breakdownTotalRial: componentsTotal,
      currency: 'ریال',
      components: components
    };

    Logger.log(JSON.stringify(output, null, 2));

    return output;

  } finally {
    if (lock.hasLock()) {
      lock.releaseLock();
    }
  }
}



/**
 * تست موتور محاسبه کرایه
 */
function testTripPricingEngine() {
  initializeTripPricingDatabase();
  createTestTripPricingPolicy();

  const tripId = '6cfa5112-a1d2-465e-bbbf-c5256da2bbe3';

  const result = calculateTripFareQuote({
    tripId: tripId,
    distanceMeters: 5200,
    durationMinutes: 18,
    stopCount: 1,
    discountRial: 0
  });

  if (!result.success || result.estimatedFareRial <= 0) {
    throw new Error('تست موتور قیمت‌گذاری ناموفق بود.');
  }

  if (result.policyId !== 'TEST_PRICING_POLICY_001') {
    throw new Error('سیاست قیمت‌گذاری مورد انتظار استفاده نشد.');
  }

  Logger.log(
    'TRIP PRICING ENGINE TEST PASSED'
  );

  return result;
}



/* =========================================
   SMART TAXI
   STAGE 11 - PACKAGE 7
   DYNAMIC PRICING ENGINE
========================================= */

const DYNAMIC_PRICING = {
  SHEET: 'TripDynamicPricingRules',

  HEADERS: [
    'RuleID',
    'RegionID',
    'FactorCode',
    'FactorTitle',
    'FactorType',
    'FactorValue',
    'Enabled',
    'EffectiveFrom',
    'EffectiveTo',
    'Version',
    'CreatedBy',
    'CreatedAt',
    'UpdatedAt'
  ]
};


/**
 * ایجاد جدول قوانین قیمت‌گذاری پویا
 */
function initializeDynamicPricingDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let sheet = ss.getSheetByName(DYNAMIC_PRICING.SHEET);

  if (!sheet) {
    sheet = ss.insertSheet(DYNAMIC_PRICING.SHEET);
  }

  tripPricingEnsureHeaders_(
    sheet,
    DYNAMIC_PRICING.HEADERS
  );

  return {
    success: true,
    sheet: DYNAMIC_PRICING.SHEET,
    message: 'جدول قیمت‌گذاری پویا آماده است.'
  };
}


/**
 * ثبت قانون قیمت‌گذاری
 *
 * FactorType:
 * MULTIPLIER = ضریب
 * FIXED      = مبلغ ثابت
 *
 * RegionID خالی = سیاست سراسری
 */
function createDynamicPricingRule(payload) {
  if (!payload) {
    throw new Error('اطلاعات قانون الزامی است.');
  }

  const factorCode = String(payload.factorCode || '')
    .trim().toUpperCase();

  const factorType = String(payload.factorType || '')
    .trim().toUpperCase();

  const allowedFactors = [
    'PEAK_HOUR',
    'NIGHT',
    'RAIN',
    'TRAFFIC',
    'CARGO'
  ];

  if (!allowedFactors.includes(factorCode)) {
    throw new Error('نوع عامل قیمت‌گذاری معتبر نیست.');
  }

  if (!['MULTIPLIER', 'FIXED'].includes(factorType)) {
    throw new Error('نوع محاسبه باید MULTIPLIER یا FIXED باشد.');
  }

  const factorValue = Number(payload.factorValue);

  if (!Number.isFinite(factorValue) || factorValue < 0) {
    throw new Error('مقدار عامل قیمت‌گذاری معتبر نیست.');
  }

  if (factorType === 'MULTIPLIER' && factorValue <= 0) {
    throw new Error('ضریب باید بزرگ‌تر از صفر باشد.');
  }

  if (factorCode === 'CARGO' && factorType !== 'FIXED') {
    throw new Error('عامل بار در این نسخه باید مبلغ ثابت باشد.');
  }

  if (factorCode !== 'CARGO' && factorType !== 'MULTIPLIER') {
    throw new Error('این عامل باید از نوع ضریب باشد.');
  }

  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(20000);

    initializeDynamicPricingDatabase();

    const sheet = SpreadsheetApp.getActiveSpreadsheet()
      .getSheetByName(DYNAMIC_PRICING.SHEET);

    const headers = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(String);

    const regionId = String(payload.regionId || '').trim();

    const effectiveFrom = payload.effectiveFrom
      ? new Date(payload.effectiveFrom)
      : new Date();

    const effectiveTo = payload.effectiveTo
      ? new Date(payload.effectiveTo)
      : '';

    if (isNaN(effectiveFrom.getTime())) {
      throw new Error('تاریخ شروع اعتبار نامعتبر است.');
    }

    if (
      effectiveTo &&
      (
        isNaN(effectiveTo.getTime()) ||
        effectiveTo <= effectiveFrom
      )
    ) {
      throw new Error('تاریخ پایان باید بعد از تاریخ شروع باشد.');
    }

    const now = new Date();

    const record = {
      RuleID: Utilities.getUuid(),
      RegionID: regionId,
      FactorCode: factorCode,
      FactorTitle: String(payload.factorTitle || factorCode),
      FactorType: factorType,
      FactorValue: factorValue,
      Enabled: payload.enabled !== false,
      EffectiveFrom: effectiveFrom,
      EffectiveTo: effectiveTo,
      Version: 1,
      CreatedBy: String(payload.createdBy || 'SYSTEM_TEST'),
      CreatedAt: now,
      UpdatedAt: now
    };

    sheet.appendRow(
      headers.map(header =>
        Object.prototype.hasOwnProperty.call(record, header)
          ? record[header]
          : ''
      )
    );

    return {
      success: true,
      ruleId: record.RuleID,
      factorCode: factorCode,
      regionId: regionId || 'GLOBAL',
      factorValue: factorValue
    };

  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}


/**
 * خواندن قوانین معتبر
 * قانون منطقه‌ای بر قانون سراسری اولویت دارد.
 */
function getDynamicPricingRules(regionId, effectiveDate) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName(DYNAMIC_PRICING.SHEET);

  if (!sheet) {
    throw new Error('جدول قیمت‌گذاری پویا وجود ندارد.');
  }

  const data = sheet.getDataRange().getValues();

  if (data.length < 2) return [];

  const headers = data[0].map(String);

  const targetDate = effectiveDate
    ? new Date(effectiveDate)
    : new Date();

  if (isNaN(targetDate.getTime())) {
    throw new Error('تاریخ بررسی قوانین نامعتبر است.');
  }

  // 1. استخراج قوانین فعال
  const activeRules = data.slice(1)
    .map(row => tripPricingRowToObject_(headers, row))
    .filter(rule => {
      const enabled =
        rule.Enabled === true ||
        String(rule.Enabled).toUpperCase() === 'TRUE';

      if (!enabled) return false;

      const ruleRegion = String(rule.RegionID || '');

      if (
        ruleRegion !== '' &&
        ruleRegion !== String(regionId)
      ) {
        return false;
      }

      const from = new Date(rule.EffectiveFrom);

      if (isNaN(from.getTime()) || from > targetDate) {
        return false;
      }

      if (rule.EffectiveTo) {
        const to = new Date(rule.EffectiveTo);

        if (isNaN(to.getTime()) || to < targetDate) {
          return false;
        }
      }

      return true;
    });

  // 2. انتخاب قانون منطقه‌ای یا عمومی
  const selected = {};

  activeRules.forEach(rule => {
    const code = String(rule.FactorCode || '').trim();

    if (!code) {
      throw new Error('کد عامل قیمت‌گذاری خالی است.');
    }

    const currentRegion = String(rule.RegionID || '');

    if (!selected[code]) {
      selected[code] = rule;
      return;
    }

    const previousRegion = String(
      selected[code].RegionID || ''
    );

    // قانون منطقه‌ای بر قانون عمومی اولویت دارد.
    if (
      currentRegion === String(regionId) &&
      previousRegion === ''
    ) {
      selected[code] = rule;

    } else if (
      currentRegion === previousRegion
    ) {
      throw new Error(
        'برای عامل ' + code +
        ' چند قانون فعال هم‌زمان وجود دارد.'
      );
    }
  });

  // 3. ترتیب قطعی عوامل ضریبی
  const multiplierOrder = {
    PEAK_HOUR: 10,
    NIGHT: 20,
    RAIN: 30,
    TRAFFIC: 40
  };

  // 4. تبدیل قوانین انتخاب‌شده به آرایه و مرتب‌سازی مستقل
  const rules = Object.keys(selected)
    .map(code => selected[code]);

  return sortDynamicPricingRules_(rules);

}


/**
 * محاسبه کرایه با عوامل پویا
 *
 * ورودی:
 * {
 *   tripId,
 *   distanceMeters,
 *   durationMinutes,
 *   stopCount,
 *   discountRial,
 *   isPeakHour,
 *   isNight,
 *   isRaining,
 *   trafficLevel,
 *   hasCargo,
 *   cargoUnits
 * }
 */


function calculateDynamicTripFareQuote(payload) {
  if (!payload || !payload.tripId) {
    throw new Error('شناسه سفر الزامی است.');
  }

  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(20000);

    initializeTripPricingDatabase();

    const result = tripOfferGetTrip_(payload.tripId);
    const trip = result.trip;
    const tripSheet = result.sheet;

    const status = String(
      trip.TripStatus || trip.Status || ''
    ).toUpperCase();

    const closedStatuses = [
      'ACCEPTED',
      'ARRIVED',
      'ON_TRIP',
      'COMPLETED',
      'CANCELLED'
    ];

    if (closedStatuses.includes(status)) {
      throw new Error(
        'برای سفری که وارد مرحله پذیرش یا مراحل بعدی شده است، امکان صدور پیش‌فاکتور جدید وجود ندارد.'
      );
    }


    // تمام مبالغ مالی باید عدد صحیح ریال باشند.
    const roundRial = value => {
      const number = Number(value);

      if (!Number.isFinite(number)) {
        throw new Error('مبلغ نامعتبر است.');
      }

      const rounded = Math.round(number);

      if (!Number.isSafeInteger(rounded)) {
        throw new Error('مبلغ خارج از محدوده مجاز است.');
      }

      return rounded;
    };

    const actualDistance = Number(trip.ActualDistanceMeters || 0);
    const estimatedDistance = Number(trip.EstimatedDistanceMeters || 0);

    const distanceMeters =
      actualDistance > 0
        ? actualDistance
        : (
          estimatedDistance > 0
            ? estimatedDistance
            : Number(payload.distanceMeters || 0)
        );

    const actualDuration = Number(trip.ActualDurationMinutes || 0);
    const estimatedDuration = Number(trip.EstimatedDurationMinutes || 0);

    const durationMinutes =
      actualDuration > 0
        ? actualDuration
        : (
          estimatedDuration > 0
            ? estimatedDuration
            : Number(payload.durationMinutes || 0)
        );

    const stopCount = Number(payload.stopCount || 0);
    const requestedDiscount = Number(payload.discountRial || 0);
    const cargoUnits = Number(payload.cargoUnits || 1);

    const discountCampaignCode = String(
      payload.discountCampaignCode || ''
    ).trim();
    if (
      !Number.isFinite(distanceMeters) ||
      distanceMeters <= 0 ||
      distanceMeters > 1000000
    ) {
      throw new Error('مسافت سفر نامعتبر است.');
    }

    if (
      !Number.isFinite(durationMinutes) ||
      durationMinutes <= 0 ||
      durationMinutes > 1440
    ) {
      throw new Error('مدت سفر نامعتبر است.');
    }

    if (
      !Number.isInteger(stopCount) ||
      stopCount < 0 ||
      stopCount > 50
    ) {
      throw new Error('تعداد توقف نامعتبر است.');
    }

    if (
      !Number.isFinite(requestedDiscount) ||
      requestedDiscount < 0
    ) {
      throw new Error('تخفیف نامعتبر است.');
    }

    if (
      !Number.isFinite(cargoUnits) ||
      cargoUnits <= 0 ||
      cargoUnits > 100
    ) {
      throw new Error('تعداد واحد بار نامعتبر است.');
    }

    const discountRial = roundRial(requestedDiscount);
    const pricingDate = trip.RequestedAt || new Date();

    const policy = getActiveTripPricingPolicy(
      trip.RegionID,
      pricingDate
    );

    const rules = getDynamicPricingRules(
      trip.RegionID,
      pricingDate
    );

    const distanceKm = distanceMeters / 1000;

    const baseFare = roundRial(policy.BaseFareRial);
    const perKm = roundRial(policy.PricePerKmRial);
    const perMinute = roundRial(policy.PricePerMinuteRial);
    const minimumFare = roundRial(policy.MinimumFareRial);
    const stopFee = roundRial(policy.StopFeeRial);
    const roundingUnit = roundRial(policy.RoundingUnitRial);

    const multipliers = policy.VehicleMultipliersJSON
      ? JSON.parse(policy.VehicleMultipliersJSON)
      : {};

    const vehicleMultiplier = Number(
      multipliers[String(trip.VehicleTypeID)] || 1
    );

    const numericRates = [
      baseFare,
      perKm,
      perMinute,
      minimumFare,
      stopFee,
      roundingUnit,
      vehicleMultiplier
    ];

    if (
      numericRates.some(
        value => !Number.isFinite(value) || value < 0
      ) ||
      roundingUnit <= 0 ||
      vehicleMultiplier <= 0
    ) {
      throw new Error('نرخ‌های سیاست پایه معتبر نیستند.');
    }

    // 1. محاسبه اجزای پایه با مبلغ صحیح ریال

    const baseComponents = [
      {
        code: 'BASE_FARE',
        title: 'کرایه پایه',
        quantity: 1,
        unitPrice: baseFare,
        amount: baseFare
      },
      {
        code: 'DISTANCE',
        title: 'هزینه مسافت',
        quantity: distanceKm,
        unitPrice: perKm,
        amount: roundRial(distanceKm * perKm)
      },
      {
        code: 'DURATION',
        title: 'هزینه زمان',
        quantity: durationMinutes,
        unitPrice: perMinute,
        amount: roundRial(durationMinutes * perMinute)
      },
      {
        code: 'STOPS',
        title: 'هزینه توقف‌ها',
        quantity: stopCount,
        unitPrice: stopFee,
        amount: roundRial(stopCount * stopFee)
      }
    ];

    const rawSubtotal = baseComponents.reduce(
      (sum, item) => sum + item.amount,
      0
    );

    const afterVehicle = roundRial(
      rawSubtotal * vehicleMultiplier
    );

    const components = baseComponents.slice();

    components.push({
      code: 'VEHICLE_MULTIPLIER',
      title: 'تعدیل نوع وسیله',
      quantity: vehicleMultiplier,
      unitPrice: rawSubtotal,
      amount: afterVehicle - rawSubtotal
    });

    // 2. بررسی شرایط قیمت‌گذاری پویا

    let dynamicMultiplier = 1;
    let dynamicFixedAmount = 0;

    const appliedFactors = [];

    const conditions = {
      PEAK_HOUR: payload.isPeakHour === true,
      NIGHT: payload.isNight === true,
      RAIN: payload.isRaining === true,
      TRAFFIC: Number(payload.trafficLevel || 0) >= 1,
      CARGO: payload.hasCargo === true
    };

    rules.forEach(rule => {
      const code = String(rule.FactorCode);
      const active = conditions[code] === true;

      if (!active) return;

      const value = Number(rule.FactorValue);

      if (!Number.isFinite(value) || value < 0) {
        throw new Error(
          'مقدار قانون ' + code + ' نامعتبر است.'
        );
      }

      if (rule.FactorType === 'MULTIPLIER') {
        if (value <= 0) {
          throw new Error('ضریب پویا باید مثبت باشد.');
        }

        dynamicMultiplier *= value;

        if (!Number.isFinite(dynamicMultiplier)) {
          throw new Error('ضریب نهایی قیمت‌گذاری نامعتبر است.');
        }

        appliedFactors.push({
          code: code,
          title: rule.FactorTitle,
          type: 'MULTIPLIER',
          value: value,
          ruleId: rule.RuleID,
          version: rule.Version
        });

      } else if (rule.FactorType === 'FIXED') {
        const quantity = code === 'CARGO'
          ? cargoUnits
          : 1;

        const amount = roundRial(value * quantity);

        dynamicFixedAmount += amount;

        appliedFactors.push({
          code: code,
          title: rule.FactorTitle,
          type: 'FIXED',
          value: value,
          quantity: quantity,
          amount: amount,
          ruleId: rule.RuleID,
          version: rule.Version
        });

      } else {
        throw new Error(
          'نوع قانون قیمت‌گذاری نامعتبر است: ' + code
        );
      }
    });

    // 3. اعمال ضرایب پویا به ترتیب

    let runningDynamicAmount = afterVehicle;

    appliedFactors.forEach(factor => {
      if (factor.type === 'MULTIPLIER') {

        const previousAmount = runningDynamicAmount;

        const newAmount = roundRial(
          previousAmount * factor.value
        );

        const difference = newAmount - previousAmount;

        runningDynamicAmount = newAmount;

        components.push({
          code: factor.code,
          title: factor.title,
          quantity: factor.value,
          unitPrice: previousAmount,
          amount: difference
        });

      } else if (factor.type === 'FIXED') {

        components.push({
          code: factor.code,
          title: factor.title,
          quantity: factor.quantity,
          unitPrice: roundRial(factor.value),
          amount: factor.amount
        });

      }
    });

    const afterDynamicFixed =
      runningDynamicAmount + dynamicFixedAmount;

    // 4. اعمال حداقل کرایه

    const beforeMinimum = afterDynamicFixed;

    const beforeDiscount = Math.max(
      minimumFare,
      beforeMinimum
    );

    const minimumAdjustment = beforeDiscount - beforeMinimum;

    components.push({
      code: 'MINIMUM_FARE_ADJUSTMENT',
      title: 'تعدیل حداقل کرایه',
      quantity: 1,
      unitPrice: 1,
      amount: minimumAdjustment
    });

    // 5. محاسبه تخفیف کمپینی یا تخفیف دستی

    const discountEnabled =
      policy.DiscountEnabled === true ||
      String(policy.DiscountEnabled).toUpperCase() === 'TRUE';

    const maximumAllowedDiscount = Math.max(
      0,
      beforeDiscount - minimumFare
    );

    let appliedDiscount = 0;
    let discountSource = 'NONE';
    let appliedCampaign = null;
    let campaignDiscountDetails = null;

    if (discountCampaignCode) {

      if (!discountEnabled) {
        throw new Error(
          'اعمال تخفیف در سیاست قیمت‌گذاری این منطقه غیرفعال است.'
        );
      }

      const campaign = getDiscountCampaign(
        discountCampaignCode
      );

      if (!campaign) {
        throw new Error('کد کمپین تخفیف یافت نشد.');
      }

      const validation = validateDiscountCampaign(
        campaign,
        {
          now: new Date(),
          OriginalFare: beforeDiscount,
          CurrencyCode: 'IRR',
          RegionID: trip.RegionID,
          ServiceType: payload.serviceType || '',
          TripType: trip.TripType || '',
          PassengerID: trip.PassengerID || ''
        }
      );

      if (!validation.valid) {
        throw new Error(
          'کمپین تخفیف قابل استفاده نیست: ' +
          validation.errors.join(' ')
        );
      }

      campaignDiscountDetails = calculateDiscountAmount(
        campaign,
        beforeDiscount
      );

      appliedDiscount = Math.min(
        campaignDiscountDetails.DiscountAmount,
        maximumAllowedDiscount
      );

      discountSource = 'CAMPAIGN';

      appliedCampaign = {
        campaignId: campaign.CampaignID,
        campaignCode: campaign.CampaignCode,
        campaignTitle: campaign.CampaignTitle,
        discountType: campaign.DiscountType,
        discountValue: campaign.DiscountValue
      };

    } else {

      if (!Number.isFinite(requestedDiscount) || requestedDiscount < 0) {
        throw new Error('تخفیف دستی نامعتبر است.');
      }

      const manualDiscount = roundRial(requestedDiscount);

      appliedDiscount = discountEnabled
        ? Math.min(manualDiscount, maximumAllowedDiscount)
        : 0;

      discountSource = appliedDiscount > 0
        ? 'MANUAL'
        : 'NONE';
    }

    const beforeRounding =
      beforeDiscount - appliedDiscount;

    components.push({
      code: discountSource === 'CAMPAIGN'
        ? 'DISCOUNT_CAMPAIGN'
        : 'DISCOUNT',
      title: discountSource === 'CAMPAIGN'
        ? 'تخفیف کمپین'
        : 'تخفیف',
      quantity: 1,
      unitPrice: -appliedDiscount,
      amount: -appliedDiscount
    });

    // 6. گرد کردن مبلغ نهایی

    const roundedFare = roundRial(
      tripPricingRound_(
        beforeRounding,
        roundingUnit
      )
    );

    // مبلغ نهایی نباید کمتر از حداقل کرایه شود.
    const finalFare = Math.max(
      minimumFare,
      roundedFare
    );

    components.push({
      code: 'ROUNDING',
      title: 'تعدیل گرد کردن مبلغ',
      quantity: 1,
      unitPrice: 1,
      amount: finalFare - beforeRounding
    });

    // 7. کنترل تطابق مجموع اجزا با کرایه نهایی

    const componentsTotal = components.reduce(
      (sum, component) => sum + component.amount,
      0
    );

    if (componentsTotal !== finalFare) {
      throw new Error(
        'خطای تطابق محاسبات: مجموع اجزا با کرایه نهایی برابر نیست.'
      );
    }

    // 8. ذخیره ریزمحاسبات

    const quoteId = Utilities.getUuid();
    const now = new Date();

    const breakdownSheet = SpreadsheetApp
      .getActiveSpreadsheet()
      .getSheetByName(TRIP_PRICING_CONFIG.BREAKDOWN_SHEET);

    if (!breakdownSheet) {
      throw new Error('جدول ریزمحاسبات قیمت‌گذاری یافت نشد.');
    }

    const breakdownHeaders = breakdownSheet
      .getRange(1, 1, 1, breakdownSheet.getLastColumn())
      .getValues()[0]
      .map(String);

    const rows = components
      .filter(component => component.amount !== 0)
      .map(component => {

        const record = {
          BreakdownID: Utilities.getUuid(),
          TripID: payload.tripId,
          FareComponent: component.code,
          ComponentTitle: component.title,
          CalculationType: 'DYNAMIC_QUOTE',
          Quantity: component.quantity,
          UnitPriceRial: roundRial(component.unitPrice),
          AmountRial: roundRial(component.amount),
          IsRefundable: false,
          CreatedAt: now,
          QuoteID: quoteId,
          PolicyID: policy.PolicyID,
          PolicyVersion: policy.Version
        };

        return breakdownHeaders.map(header =>
          Object.prototype.hasOwnProperty.call(record, header)
            ? record[header]
            : ''
        );
      });

    if (rows.length > 0) {
      breakdownSheet.getRange(
        breakdownSheet.getLastRow() + 1,
        1,
        rows.length,
        breakdownHeaders.length
      ).setValues(rows);
    }


    // 8.1 ثبت نسخه ثابت محاسبه قیمت

    const snapshotResult = saveTripPricingQuoteSnapshot_({
      quoteId: quoteId,
      tripId: payload.tripId,
      regionId: trip.RegionID,
      calculationType: 'DYNAMIC_QUOTE',
      currencyCode: 'IRR',

      policy: policy,
      rules: rules,

      inputs: {
        distanceMeters: distanceMeters,
        distanceKm: distanceKm,
        durationMinutes: durationMinutes,
        stopCount: stopCount,
        requestedDiscountRial: discountRial,
        discountCampaignCode: discountCampaignCode,
        discountSource: discountSource,
        appliedCampaign: appliedCampaign,
        cargoUnits: cargoUnits,

        vehicleTypeId: trip.VehicleTypeID,

        isPeakHour: payload.isPeakHour === true,
        isNight: payload.isNight === true,
        isRaining: payload.isRaining === true,
        trafficLevel: Number(payload.trafficLevel || 0),
        hasCargo: payload.hasCargo === true,

        pricingDate: new Date(pricingDate).toISOString()
      },

      appliedFactors: appliedFactors,
      components: components,

      baseSubtotalRial: rawSubtotal,
      afterVehicleMultiplierRial: afterVehicle,

      dynamicMultiplier: dynamicMultiplier,
      dynamicFixedAmountRial: dynamicFixedAmount,

      beforeDiscountRial: beforeDiscount,
      requestedDiscountRial: discountRial,
      appliedDiscountRial: appliedDiscount,
      discountSource: discountSource,
      appliedCampaign: appliedCampaign,

      finalFareRial: finalFare,
      createdAt: now
    });

    Logger.log(
      'Pricing Snapshot saved: ' +
      snapshotResult.snapshotId
    );


    // 8.2 رزرو تخفیف کمپینی پس از ثبت Snapshot

    let discountReservation = null;

    if (discountCampaignCode) {
      try {
        discountReservation = reserveDiscountUsageInternal_({
          CampaignCode: discountCampaignCode,
          TripID: payload.tripId,
          QuoteID: quoteId,
          PassengerID: trip.PassengerID,
          RegionID: trip.RegionID,
          TripType: trip.TripType || '',
          ServiceType: payload.serviceType || '',
          OriginalFare: beforeDiscount,
          CurrencyCode: 'IRR',
          ReservationMinutes: 10
        });

        if (
          !discountReservation ||
          !discountReservation.success ||
          !discountReservation.UsageID
        ) {
          throw new Error('رزرو تخفیف با موفقیت ثبت نشد.');
        }

        // هماهنگ‌سازی مبلغ رزرو با مبلغ واقعی پیش‌فاکتور
        updateDiscountUsageAmountsInternal_(
          discountReservation.UsageID,
          quoteId,
          {
            OriginalFare: beforeDiscount,
            DiscountAmount: appliedDiscount,
            FinalFare: finalFare
          }
        );

        // اتصال رزرو به همان سفر
        linkDiscountUsageToTripInternal_(
          payload.tripId,
          discountReservation.UsageID
        );

      } catch (reservationError) {

        // اگر رزرو ایجاد شده ولی اتصال یا اصلاح مبلغ شکست خورد،
        // رزرو را آزاد می‌کنیم.
        if (
          discountReservation &&
          discountReservation.UsageID
        ) {
          try {
            releaseDiscountUsageInternal_(
              discountReservation.UsageID,
              'QUOTE_RESERVATION_FAILED'
            );
          } catch (releaseError) {
            Logger.log(
              'CRITICAL: Discount reservation release failed: ' +
              releaseError.message
            );
          }
        }

        throw new Error(
          'صدور پیش‌فاکتور به دلیل ناموفق بودن رزرو تخفیف انجام نشد: ' +
          reservationError.message
        );
      }
    }



    // 9. به‌روزرسانی کرایه تخمینی سفر

    const tripHeaders = tripSheet
      .getRange(1, 1, 1, tripSheet.getLastColumn())
      .getValues()[0]
      .map(String);

    const updates = {
      EstimatedDistanceMeters: distanceMeters,
      EstimatedDurationMinutes: durationMinutes,
      EstimatedFareRial: finalFare,
      PricingPolicyID: policy.PolicyID,
      PricingPolicyVersion: policy.Version,
      UpdatedAt: now
    };

    Object.keys(updates).forEach(key => {
      const col = tripHeaders.indexOf(key) + 1;

      if (col > 0) {
        tripSheet.getRange(trip._row, col)
          .setValue(updates[key]);
      }
    });

    SpreadsheetApp.flush();

    // 10. خروجی نهایی

    const output = {
      success: true,
      quoteId: quoteId,
      tripId: payload.tripId,
      regionId: trip.RegionID,
      policyId: policy.PolicyID,
      policyVersion: policy.Version,
      distanceKm: distanceKm,
      durationMinutes: durationMinutes,
      stopCount: stopCount,
      baseSubtotalRial: rawSubtotal,
      vehicleMultiplier: vehicleMultiplier,
      dynamicMultiplier: dynamicMultiplier,
      dynamicFixedAmountRial: dynamicFixedAmount,
      appliedFactors: appliedFactors,
      discountRial: appliedDiscount,
      discountSource: discountSource,
      appliedCampaign: appliedCampaign,
      discountUsageId: discountReservation
        ? discountReservation.UsageID
        : null,

      discountReservationStatus: discountReservation
        ? discountReservation.UsageStatus
        : null,
      estimatedFareRial: finalFare,
      breakdownTotalRial: componentsTotal,
      currency: 'ریال',
      components: components
    };

    Logger.log(JSON.stringify(output, null, 2));

    return output;

  } finally {
    if (lock.hasLock()) {
      lock.releaseLock();
    }
  }
}



/**
 * ساخت قوانین آزمایشی قیمت‌گذاری پویا
 */
function seedTestDynamicPricingRules() {
  initializeDynamicPricingDatabase();

  const sheet = SpreadsheetApp.getActiveSpreadsheet()
    .getSheetByName(DYNAMIC_PRICING.SHEET);

  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0].map(String);

  const data = sheet.getDataRange().getValues();

  const existingIds = data.slice(1).map(row =>
    String(row[headers.indexOf('RuleID')])
  );

  const definitions = [
    {
      factorCode: 'PEAK_HOUR',
      factorTitle: 'افزایش ساعت پرتردد',
      factorType: 'MULTIPLIER',
      factorValue: 1.2
    },
    {
      factorCode: 'NIGHT',
      factorTitle: 'افزایش نرخ شبانه',
      factorType: 'MULTIPLIER',
      factorValue: 1.1
    },
    {
      factorCode: 'RAIN',
      factorTitle: 'افزایش نرخ بارندگی',
      factorType: 'MULTIPLIER',
      factorValue: 1.15
    },
    {
      factorCode: 'TRAFFIC',
      factorTitle: 'افزایش نرخ ترافیک سنگین',
      factorType: 'MULTIPLIER',
      factorValue: 1.3
    },
    {
      factorCode: 'CARGO',
      factorTitle: 'هزینه حمل بار',
      factorType: 'FIXED',
      factorValue: 30000
    }
  ];

  const results = [];

  definitions.forEach(item => {
    const existing = data.slice(1).some(row =>
      String(row[headers.indexOf('RegionID')]) === 'TEST_REGION_001' &&
      String(row[headers.indexOf('FactorCode')]) === item.factorCode
    );

    if (existing) {
      results.push({
        factorCode: item.factorCode,
        status: 'ALREADY_EXISTS'
      });
      return;
    }

    const created = createDynamicPricingRule({
      ...item,
      regionId: 'TEST_REGION_001',
      effectiveFrom: '2026-10-31T00:00:00+03:30',
      enabled: true,
      createdBy: 'SYSTEM_TEST'
    });

    results.push({
      factorCode: item.factorCode,
      ruleId: created.ruleId,
      status: 'CREATED'
    });
  });

  return {
    success: true,
    results: results
  };
}


/**
 * تست قیمت‌گذاری پویا
 */
function testDynamicTripPricingEngine() {
  initializeTripPricingDatabase();
  seedTestDynamicPricingRules();

  const tripId =
    '6cfa5112-a1d2-465e-bbbf-c5256da2bbe3';

  const result = calculateDynamicTripFareQuote({
    tripId: tripId,
    distanceMeters: 5200,
    durationMinutes: 18,
    stopCount: 1,
    discountRial: 0,
    isPeakHour: true,
    isNight: true,
    isRaining: true,
    trafficLevel: 3,
    hasCargo: true,
    cargoUnits: 1
  });

  if (result.appliedFactors.length !== 5) {
    throw new Error('تعداد عوامل اعمال‌شده صحیح نیست.');
  }

  if (result.estimatedFareRial !== 398000) {
    throw new Error(
      'مبلغ مورد انتظار 398000 ریال است؛ مبلغ محاسبه‌شده: ' +
      result.estimatedFareRial
    );
  }

  const breakdownTotal = Math.round(
    result.components.reduce(
      (sum, item) => sum + item.amount,
      0
    )
  );

  if (breakdownTotal !== result.estimatedFareRial) {
    throw new Error(
      'جمع ریز محاسبات با مبلغ نهایی برابر نیست.'
    );
  }

  Logger.log(JSON.stringify({
    success: true,
    estimatedFareRial: result.estimatedFareRial,
    breakdownTotalRial: breakdownTotal,
    appliedFactors: result.appliedFactors.length,
    test: 'DYNAMIC TRIP PRICING TEST PASSED'
  }, null, 2));

  return result;
}



const TRIP_PRICING_SNAPSHOT_CONFIG = {
  SHEET_NAME: 'TripPricingQuoteSnapshots',
  HEADERS: [
    'SnapshotID',
    'QuoteID',
    'TripID',
    'RegionID',
    'PolicyID',
    'PolicyVersion',
    'CalculationType',
    'CurrencyCode',
    'InputSnapshotJSON',
    'PolicySnapshotJSON',
    'DynamicRulesSnapshotJSON',
    'AppliedFactorsSnapshotJSON',
    'ComponentsSnapshotJSON',
    'BaseSubtotalRial',
    'AfterVehicleMultiplierRial',
    'DynamicMultiplier',
    'DynamicFixedAmountRial',
    'BeforeDiscountRial',
    'RequestedDiscountRial',
    'AppliedDiscountRial',
    'FinalFareRial',
    'CreatedAt',
    'CreatedBy'
  ]
};


/**
 * ایجاد یا کنترل جدول نسخه‌های ثابت قیمت‌گذاری
 */
function initializeTripPricingSnapshotSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let sheet = ss.getSheetByName(
    TRIP_PRICING_SNAPSHOT_CONFIG.SHEET_NAME
  );

  if (!sheet) {
    sheet = ss.insertSheet(
      TRIP_PRICING_SNAPSHOT_CONFIG.SHEET_NAME
    );

    sheet.getRange(
      1,
      1,
      1,
      TRIP_PRICING_SNAPSHOT_CONFIG.HEADERS.length
    ).setValues([
      TRIP_PRICING_SNAPSHOT_CONFIG.HEADERS
    ]);

    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1,
      TRIP_PRICING_SNAPSHOT_CONFIG.HEADERS.length
    ).setFontWeight('bold');

    return sheet;
  }

  const lastColumn = sheet.getLastColumn();

  if (lastColumn === 0) {
    throw new Error(
      'شیت Snapshot وجود دارد اما عنوان ستون ندارد.'
    );
  }

  const existingHeaders = sheet
    .getRange(1, 1, 1, lastColumn)
    .getValues()[0]
    .map(String);

  const expectedHeaders =
    TRIP_PRICING_SNAPSHOT_CONFIG.HEADERS;

  const headersMatch =
    existingHeaders.length === expectedHeaders.length &&
    expectedHeaders.every(
      (header, index) => existingHeaders[index] === header
    );

  if (!headersMatch) {
    throw new Error(
      'ساختار ستون‌های شیت TripPricingQuoteSnapshots با ساختار مورد انتظار مطابقت ندارد.'
    );
  }

  return sheet;
}


/**
 * ذخیره یک نسخه مستقل از محاسبه کرایه
 * هر QuoteID فقط یک بار قابل ثبت است.
 */


function saveTripPricingQuoteSnapshot_(data) {
  if (!data || !data.quoteId || !data.tripId) {
    throw new Error(
      'اطلاعات شناسه سفر و پیشنهاد قیمت برای ثبت Snapshot الزامی است.'
    );
  }

  if (!data.policy || !data.policy.PolicyID) {
    throw new Error(
      'اطلاعات سیاست قیمت‌گذاری برای ثبت Snapshot معتبر نیست.'
    );
  }

  const sheet = initializeTripPricingSnapshotSheet_();

  const headers = TRIP_PRICING_SNAPSHOT_CONFIG.HEADERS;

  if (!headers || !headers.length) {
    throw new Error('ساختار ستون‌های Snapshot معتبر نیست.');
  }

  const lastRow = sheet.getLastRow();

  // جلوگیری از ثبت تکراری QuoteID
  if (lastRow >= 2) {
    const quoteIdColumn =
      headers.indexOf('QuoteID') + 1;

    if (quoteIdColumn <= 0) {
      throw new Error('ستون QuoteID در شیت Snapshot وجود ندارد.');
    }

    const existingQuoteIds = sheet
      .getRange(2, quoteIdColumn, lastRow - 1, 1)
      .getValues()
      .flat()
      .map(String);

    if (existingQuoteIds.includes(String(data.quoteId))) {
      throw new Error(
        'برای این QuoteID قبلاً Snapshot ثبت شده است.'
      );
    }
  }

  const json = value => JSON.stringify(
    value === undefined ? null : value
  );

  // پشتیبانی از نام فیلدهای قدیمی و جدید
  const getValue = (primary, legacy) => {
    if (Object.prototype.hasOwnProperty.call(data, primary)) {
      return data[primary];
    }

    if (
      legacy &&
      Object.prototype.hasOwnProperty.call(data, legacy)
    ) {
      return data[legacy];
    }

    return '';
  };

  const record = {
    SnapshotID: Utilities.getUuid(),

    QuoteID: data.quoteId,
    TripID: data.tripId,
    RegionID: data.regionId || '',

    PolicyID: data.policy.PolicyID,
    PolicyVersion: data.policy.Version,

    CalculationType:
      data.calculationType || 'DYNAMIC_QUOTE',

    CurrencyCode:
      data.currencyCode || 'IRR',

    InputSnapshotJSON: json(data.inputs),
    PolicySnapshotJSON: json(data.policy),
    DynamicRulesSnapshotJSON: json(data.rules),
    AppliedFactorsSnapshotJSON: json(data.appliedFactors),
    ComponentsSnapshotJSON: json(data.components),

    BaseSubtotalRial:
      getValue('baseSubtotalRial', 'baseSubtotal'),

    AfterVehicleMultiplierRial:
      getValue(
        'afterVehicleMultiplierRial',
        'afterVehicleMultiplier'
      ),

    DynamicMultiplier:
      getValue('dynamicMultiplier'),

    DynamicFixedAmountRial:
      getValue(
        'dynamicFixedAmountRial',
        'dynamicFixedAmount'
      ),

    BeforeDiscountRial:
      getValue('beforeDiscountRial', 'beforeDiscount'),

    RequestedDiscountRial:
      getValue('requestedDiscountRial', 'requestedDiscount'),

    AppliedDiscountRial:
      getValue('appliedDiscountRial', 'appliedDiscount'),

    FinalFareRial:
      getValue('finalFareRial', 'finalFare'),

    CreatedAt: data.createdAt || new Date(),

    CreatedBy: data.createdBy || ''
  };

  // کنترل وجود ستون‌های ضروری
  const requiredHeaders = [
    'SnapshotID',
    'QuoteID',
    'TripID',
    'PolicyID',
    'PolicyVersion',
    'CalculationType',
    'CurrencyCode',
    'FinalFareRial'
  ];

  const missingHeaders = requiredHeaders.filter(
    header => !headers.includes(header)
  );

  if (missingHeaders.length > 0) {
    throw new Error(
      'ستون‌های ضروری Snapshot موجود نیستند: ' +
      missingHeaders.join(', ')
    );
  }

  const row = headers.map(header =>
    Object.prototype.hasOwnProperty.call(record, header)
      ? record[header]
      : ''
  );

  sheet.getRange(
    sheet.getLastRow() + 1,
    1,
    1,
    headers.length
  ).setValues([row]);

  SpreadsheetApp.flush();

  return {
    success: true,
    snapshotId: record.SnapshotID,
    quoteId: record.QuoteID,
    calculationType: record.CalculationType,
    finalFareRial: record.FinalFareRial
  };
}


function testDynamicTripFareQuoteWithSnapshot() {
  const payload = {
    tripId: '6cfa5112-a1d2-465e-bbbf-c5256da2bbe3',

    isPeakHour: false,
    isNight: false,
    isRaining: false,
    trafficLevel: 0,

    hasCargo: false,
    cargoUnits: 0,

    discountRial: 0
  };

  const result = calculateDynamicTripFareQuote(payload);

  Logger.log(JSON.stringify(result, null, 2));
}



function testTripPricingSnapshotEndToEnd_() {
  tripV1_testExecutionBlocked_();
  const passengerId =
    'TEST_PASSENGER_6fd71315-d299-40e2-a62d-ceb23b7fd136';

  const regionId = 'TEST_REGION_001';

  const distanceMeters = 5200;
  const durationMinutes = 18;

  Logger.log('========== START PRICING SNAPSHOT TEST ==========');

  // 1. آماده‌سازی دیتابیس
  initializeTripPricingDatabase();
  initializeTripPricingSnapshotSheet_();

  // 2. بررسی سیاست قیمت‌گذاری قبل از ساخت سفر
  const pricingDate = new Date();

  const policy = getActiveTripPricingPolicy(
    regionId,
    pricingDate
  );

  if (!policy || !policy.PolicyID) {
    throw new Error(
      'سیاست قیمت‌گذاری فعال برای منطقه آزمایشی پیدا نشد.'
    );
  }

  // بررسی قابل دسترس بودن قوانین پویا
  const rules = getDynamicPricingRules(
    regionId,
    pricingDate
  );

  Logger.log(
    'Pricing Policy: ' + policy.PolicyID
  );

  Logger.log(
    'Dynamic Rules Count: ' + rules.length
  );

  // 3. ایجاد سفر آزمایشی جدید
  const tripPayload = {
    passengerId: passengerId,
    regionId: regionId,

    tripType: 'ONE_WAY',
    paymentMethod: 'CASH',

    originTitle: 'مبدأ آزمایشی قیمت‌گذاری',
    originAddress: 'آدرس آزمایشی مبدأ',
    originLatitude: 29.5918,
    originLongitude: 52.5837,

    destinationTitle: 'مقصد آزمایشی قیمت‌گذاری',
    destinationAddress: 'آدرس آزمایشی مقصد',
    destinationLatitude: 29.6018,
    destinationLongitude: 52.5937,

    passengerNote: 'TEST_PRICING_SNAPSHOT_END_TO_END'
  };

  const createdTrip = createTripRequest(
    tripPayload,
    'TEST_PRICING_SNAPSHOT'
  );

  if (!createdTrip || !createdTrip.success || !createdTrip.tripId) {
    throw new Error(
      'ایجاد سفر آزمایشی ناموفق بود.'
    );
  }

  const tripId = createdTrip.tripId;

  Logger.log('TEST TRIP CREATED: ' + tripId);

  // 4. ثبت مسافت و زمان تخمینی برای موتور پویا
  const tripResult = tripOfferGetTrip_(tripId);

  const tripSheet = tripResult.sheet;
  const trip = tripResult.trip;

  const tripHeaders = tripSheet
    .getRange(1, 1, 1, tripSheet.getLastColumn())
    .getValues()[0]
    .map(String);

  const distanceColumn =
    tripHeaders.indexOf('EstimatedDistanceMeters') + 1;

  const durationColumn =
    tripHeaders.indexOf('EstimatedDurationMinutes') + 1;

  if (distanceColumn <= 0 || durationColumn <= 0) {
    throw new Error(
      'ستون‌های مسافت یا زمان تخمینی در شیت Trips وجود ندارند.'
    );
  }

  tripSheet.getRange(trip._row, distanceColumn)
    .setValue(distanceMeters);

  tripSheet.getRange(trip._row, durationColumn)
    .setValue(durationMinutes);

  SpreadsheetApp.flush();

  // 5. اجرای پیش‌فاکتور استاندارد
  const standardQuote = calculateTripFareQuote({
    tripId: tripId,
    distanceMeters: distanceMeters,
    durationMinutes: durationMinutes,
    stopCount: 0,
    discountRial: 0
  });

  if (
    !standardQuote ||
    !standardQuote.success ||
    !standardQuote.quoteId
  ) {
    throw new Error(
      'محاسبه پیش‌فاکتور استاندارد ناموفق بود.'
    );
  }

  Logger.log(
    'STANDARD QUOTE: ' +
    JSON.stringify(standardQuote)
  );

  // 6. اجرای پیش‌فاکتور پویا
  const dynamicQuote = calculateDynamicTripFareQuote({
    tripId: tripId,
    stopCount: 0,
    discountRial: 0,
    cargoUnits: 1,

    isPeakHour: false,
    isNight: false,
    isRaining: false,
    trafficLevel: 0,
    hasCargo: false
  });

  if (
    !dynamicQuote ||
    !dynamicQuote.success ||
    !dynamicQuote.quoteId
  ) {
    throw new Error(
      'محاسبه پیش‌فاکتور پویا ناموفق بود.'
    );
  }

  Logger.log(
    'DYNAMIC QUOTE: ' +
    JSON.stringify(dynamicQuote)
  );

  // 7. بررسی Snapshotها
  const snapshotSheet =
    initializeTripPricingSnapshotSheet_();

  const snapshotData = snapshotSheet
    .getDataRange()
    .getValues();

  const snapshotHeaders = snapshotData[0].map(String);

  function getSnapshot(quoteId) {
    const quoteIndex = snapshotHeaders.indexOf('QuoteID');

    return snapshotData.slice(1).find(row =>
      String(row[quoteIndex]) === String(quoteId)
    );
  }

  const standardSnapshot = getSnapshot(
    standardQuote.quoteId
  );

  const dynamicSnapshot = getSnapshot(
    dynamicQuote.quoteId
  );

  if (!standardSnapshot || !dynamicSnapshot) {
    throw new Error(
      'یکی از Snapshotهای استاندارد یا پویا ثبت نشده است.'
    );
  }

  const calculationTypeIndex =
    snapshotHeaders.indexOf('CalculationType');

  const finalFareIndex =
    snapshotHeaders.indexOf('FinalFareRial');

  if (
    String(standardSnapshot[calculationTypeIndex]) !==
    'STANDARD_QUOTE'
  ) {
    throw new Error(
      'نوع Snapshot استاندارد اشتباه ثبت شده است.'
    );
  }

  if (
    String(dynamicSnapshot[calculationTypeIndex]) !==
    'DYNAMIC_QUOTE'
  ) {
    throw new Error(
      'نوع Snapshot پویا اشتباه ثبت شده است.'
    );
  }

  // 8. بررسی Breakdownها
  const breakdownSheet = SpreadsheetApp
    .getActiveSpreadsheet()
    .getSheetByName(TRIP_PRICING_CONFIG.BREAKDOWN_SHEET);

  if (!breakdownSheet) {
    throw new Error(
      'شیت TripFareBreakdowns پیدا نشد.'
    );
  }

  const breakdownData = breakdownSheet
    .getDataRange()
    .getValues();

  const breakdownHeaders = breakdownData[0].map(String);

  const quoteIndex =
    breakdownHeaders.indexOf('QuoteID');

  const amountIndex =
    breakdownHeaders.indexOf('AmountRial');

  function calculateBreakdownTotal(quoteId) {
    return breakdownData.slice(1)
      .filter(row =>
        String(row[quoteIndex]) === String(quoteId)
      )
      .reduce(
        (sum, row) => sum + Number(row[amountIndex] || 0),
        0
      );
  }

  const standardBreakdownTotal =
    calculateBreakdownTotal(standardQuote.quoteId);

  const dynamicBreakdownTotal =
    calculateBreakdownTotal(dynamicQuote.quoteId);

  // 9. تطبیق مبالغ
  const checks = {
    standardSnapshotFare:
      Number(standardSnapshot[finalFareIndex]) ===
      Number(standardQuote.estimatedFareRial),

    dynamicSnapshotFare:
      Number(dynamicSnapshot[finalFareIndex]) ===
      Number(dynamicQuote.estimatedFareRial),

    standardBreakdown:
      standardBreakdownTotal ===
      Number(standardQuote.estimatedFareRial),

    dynamicBreakdown:
      dynamicBreakdownTotal ===
      Number(dynamicQuote.estimatedFareRial),

    standardQuoteIdDifferent:
      standardQuote.quoteId !== dynamicQuote.quoteId
  };

  const failedChecks = Object.keys(checks).filter(
    key => checks[key] !== true
  );

  const output = {
    success: failedChecks.length === 0,

    tripId: tripId,

    standardQuoteId: standardQuote.quoteId,
    standardFareRial: standardQuote.estimatedFareRial,
    standardBreakdownTotalRial: standardBreakdownTotal,

    dynamicQuoteId: dynamicQuote.quoteId,
    dynamicFareRial: dynamicQuote.estimatedFareRial,
    dynamicBreakdownTotalRial: dynamicBreakdownTotal,

    checks: checks,
    failedChecks: failedChecks
  };

  Logger.log(
    '========== PRICING TEST RESULT =========='
  );

  Logger.log(
    JSON.stringify(output, null, 2)
  );

  if (failedChecks.length > 0) {
    throw new Error(
      'تست قیمت‌گذاری ناموفق بود: ' +
      failedChecks.join(', ')
    );
  }

  Logger.log(
    '========== ALL PRICING TESTS PASSED =========='
  );

  return output;
}


function testDynamicPricingRulesEndToEnd_() {
  tripV1_testExecutionBlocked_();
  const TAG = 'DYNAMIC_RULES_TEST';

  Logger.log('========== START DYNAMIC RULES TEST ==========');

  const passengerId =
    'TEST_PASSENGER_6fd71315-d299-40e2-a62d-ceb23b7fd136';

  const regionId = 'TEST_REGION_001';

  initializeTripPricingDatabase();
  initializeTripPricingSnapshotSheet_();

  const pricingDate = new Date();

  const policy = getActiveTripPricingPolicy(
    regionId,
    pricingDate
  );

  const rules = getDynamicPricingRules(
    regionId,
    pricingDate
  );

  const expectedCodes = [
    'PEAK_HOUR',
    'NIGHT',
    'RAIN',
    'TRAFFIC',
    'CARGO'
  ];

  const ruleMap = {};

  rules.forEach(rule => {
    ruleMap[String(rule.FactorCode)] = rule;
  });

  expectedCodes.forEach(code => {
    if (!ruleMap[code]) {
      throw new Error(
        'قانون فعال یافت نشد: ' + code
      );
    }
  });

  Logger.log('ACTIVE RULES: ' + rules.length);

  const tripResult = createTripRequest({
    passengerId: passengerId,
    regionId: regionId,
    tripType: 'ONE_WAY',
    paymentMethod: 'CASH',

    originTitle: 'مبدأ آزمون قوانین پویا',
    originAddress: 'آدرس آزمایشی مبدأ',
    originLatitude: 29.5918,
    originLongitude: 52.5837,

    destinationTitle: 'مقصد آزمون قوانین پویا',
    destinationAddress: 'آدرس آزمایشی مقصد',
    destinationLatitude: 29.6018,
    destinationLongitude: 52.5937,

    passengerNote: TAG,
    createdBy: TAG
  }, TAG);

  const tripId =
    tripResult.tripId ||
    tripResult.TripID;

  if (!tripId) {
    throw new Error(
      'سفر آزمایشی ایجاد شد اما TripID دریافت نشد.'
    );
  }

  Logger.log('TEST TRIP: ' + tripId);

  const tripInfo = tripOfferGetTrip_(tripId);

  const trip = tripInfo.trip;
  const tripSheet = tripInfo.sheet;

  const headers = tripSheet
    .getRange(1, 1, 1, tripSheet.getLastColumn())
    .getValues()[0]
    .map(String);

  const distanceCol =
    headers.indexOf('EstimatedDistanceMeters') + 1;

  const durationCol =
    headers.indexOf('EstimatedDurationMinutes') + 1;

  if (!distanceCol || !durationCol) {
    throw new Error(
      'ستون‌های مسافت یا مدت تخمینی یافت نشدند.'
    );
  }

  tripSheet.getRange(trip._row, distanceCol).setValue(5200);
  tripSheet.getRange(trip._row, durationCol).setValue(18);

  SpreadsheetApp.flush();

  const scenarios = [
    {
      name: 'PEAK_ONLY',
      payload: { isPeakHour: true },
      expectedCodes: ['PEAK_HOUR']
    },
    {
      name: 'NIGHT_ONLY',
      payload: { isNight: true },
      expectedCodes: ['NIGHT']
    },
    {
      name: 'RAIN_ONLY',
      payload: { isRaining: true },
      expectedCodes: ['RAIN']
    },
    {
      name: 'TRAFFIC_ONLY',
      payload: { trafficLevel: 1 },
      expectedCodes: ['TRAFFIC']
    },
    {
      name: 'CARGO_ONLY',
      payload: {
        hasCargo: true,
        cargoUnits: 2
      },
      expectedCodes: ['CARGO']
    },
    {
      name: 'ALL_FACTORS',
      payload: {
        isPeakHour: true,
        isNight: true,
        isRaining: true,
        trafficLevel: 1,
        hasCargo: true,
        cargoUnits: 2
      },
      expectedCodes: expectedCodes
    }
  ];

  const results = [];

  scenarios.forEach(scenario => {
    Logger.log('--- SCENARIO: ' + scenario.name + ' ---');

    const output = calculateDynamicTripFareQuote({
      tripId: tripId,
      distanceMeters: 5200,
      durationMinutes: 18,
      stopCount: 0,
      discountRial: 0,
      cargoUnits: scenario.payload.cargoUnits || 1,

      isPeakHour:
        scenario.payload.isPeakHour === true,

      isNight:
        scenario.payload.isNight === true,

      isRaining:
        scenario.payload.isRaining === true,

      trafficLevel:
        scenario.payload.trafficLevel || 0,

      hasCargo:
        scenario.payload.hasCargo === true
    });

    const actualCodes = output.appliedFactors
      .map(factor => factor.code)
      .sort();

    const expectedSorted =
      scenario.expectedCodes.slice().sort();

    const codesMatch =
      JSON.stringify(actualCodes) ===
      JSON.stringify(expectedSorted);

    const breakdownMatch =
      output.estimatedFareRial ===
      output.breakdownTotalRial;

    const snapshotSheet =
      initializeTripPricingSnapshotSheet_();

    const snapshotData =
      snapshotSheet.getDataRange().getValues();

    const snapshotHeaders =
      snapshotData[0].map(String);

    const quoteCol =
      snapshotHeaders.indexOf('QuoteID');

    const calculationCol =
      snapshotHeaders.indexOf('CalculationType');

    const factorsCol =
      snapshotHeaders.indexOf('AppliedFactorsSnapshotJSON');

    const fareCol =
      snapshotHeaders.indexOf('FinalFareRial');

    const snapshotRow = snapshotData
      .slice(1)
      .find(row =>
        String(row[quoteCol]) === output.quoteId
      );

    if (!snapshotRow) {
      throw new Error(
        'Snapshot یافت نشد: ' + scenario.name
      );
    }

    const snapshotFactors =
      JSON.parse(snapshotRow[factorsCol] || '[]');

    const snapshotCodes = snapshotFactors
      .map(factor => factor.code)
      .sort();

    const snapshotCodesMatch =
      JSON.stringify(snapshotCodes) ===
      JSON.stringify(expectedSorted);

    const snapshotFareMatch =
      Number(snapshotRow[fareCol]) ===
      output.estimatedFareRial;

    const snapshotTypeMatch =
      String(snapshotRow[calculationCol]) ===
      'DYNAMIC_QUOTE';

    const result = {
      scenario: scenario.name,
      quoteId: output.quoteId,
      fareRial: output.estimatedFareRial,
      dynamicMultiplier: output.dynamicMultiplier,
      fixedAmountRial: output.dynamicFixedAmountRial,
      appliedCodes: actualCodes,
      codesMatch: codesMatch,
      breakdownMatch: breakdownMatch,
      snapshotCodesMatch: snapshotCodesMatch,
      snapshotFareMatch: snapshotFareMatch,
      snapshotTypeMatch: snapshotTypeMatch
    };

    results.push(result);

    Logger.log(JSON.stringify(result, null, 2));

    if (
      !codesMatch ||
      !breakdownMatch ||
      !snapshotCodesMatch ||
      !snapshotFareMatch ||
      !snapshotTypeMatch
    ) {
      throw new Error(
        'آزمون سناریو ناموفق بود: ' + scenario.name
      );
    }
  });

  const allPassed = results.length === 6;

  const finalResult = {
    success: allPassed,
    tripId: tripId,
    scenarioCount: results.length,
    results: results
  };

  Logger.log('========== FINAL DYNAMIC TEST RESULT ==========');
  Logger.log(JSON.stringify(finalResult, null, 2));

  if (!allPassed) {
    throw new Error('آزمون قوانین پویا کامل نشد.');
  }

  Logger.log('========== ALL DYNAMIC TESTS PASSED ==========');

  return finalResult;
}


function testDynamicPricingRuleOrder() {

  Logger.log('========== START RULE ORDER TEST ==========');

  const regionId = 'TEST_REGION_001';
  const rules = getDynamicPricingRules(regionId, new Date());

  if (!rules || rules.length === 0) {
    throw new Error('هیچ قانون فعالی برای آزمون یافت نشد.');
  }

  const expectedOrder = [
    'PEAK_HOUR',
    'NIGHT',
    'RAIN',
    'TRAFFIC',
    'CARGO'
  ];

  const actualOrder = rules.map(rule =>
    String(rule.FactorCode || '')
  );

  Logger.log('ACTUAL ORDER: ' + JSON.stringify(actualOrder));

  // کنترل تعداد قوانین
  if (actualOrder.length !== expectedOrder.length) {
    throw new Error(
      'تعداد قوانین با مقدار مورد انتظار برابر نیست. Expected: ' +
      expectedOrder.length +
      ' Actual: ' +
      actualOrder.length
    );
  }

  // کنترل ترتیب عوامل
  const orderMatch = expectedOrder.every(
    (code, index) => code === actualOrder[index]
  );

  if (!orderMatch) {
    throw new Error(
      'ترتیب قوانین صحیح نیست. Expected: ' +
      JSON.stringify(expectedOrder) +
      ' Actual: ' +
      JSON.stringify(actualOrder)
    );
  }

  // کنترل قرارگیری ضرایب قبل از هزینه‌های ثابت
  let fixedFactorFound = false;

  rules.forEach(rule => {

    const type = String(rule.FactorType || '').toUpperCase();

    if (type === 'FIXED') {
      fixedFactorFound = true;
    }

    if (type === 'MULTIPLIER' && fixedFactorFound) {
      throw new Error(
        'خطا: یک ضریب بعد از عامل هزینه ثابت قرار گرفته است: ' +
        rule.FactorCode
      );
    }

    if (
      type !== 'MULTIPLIER' &&
      type !== 'FIXED'
    ) {
      throw new Error(
        'نوع عامل نامعتبر است: ' + rule.FactorCode
      );
    }
  });

  // گزارش نهایی
  Logger.log('ORDER MATCH: true');
  Logger.log('FIXED FACTORS AFTER MULTIPLIERS: true');
  Logger.log('TOTAL RULES: ' + rules.length);

  Logger.log('========== RULE ORDER TEST PASSED ==========');

  return {
    success: true,
    actualOrder: actualOrder,
    expectedOrder: expectedOrder,
    orderMatch: true,
    fixedFactorsAfterMultipliers: true,
    totalRules: rules.length
  };
}

/**
 * مرتب‌سازی مستقل قوانین قیمت‌گذاری پویا
 * ترتیب عوامل از ترتیب ردیف‌های شیت مستقل است.
 */
function sortDynamicPricingRules_(rules) {

  const multiplierOrder = {
    PEAK_HOUR: 10,
    NIGHT: 20,
    RAIN: 30,
    TRAFFIC: 40
  };

  return (rules || []).slice().sort((a, b) => {

    const typeA = String(a.FactorType || '').toUpperCase();
    const typeB = String(b.FactorType || '').toUpperCase();

    const typeRank = {
      MULTIPLIER: 1,
      FIXED: 2
    };

    const rankA = typeRank[typeA] || 3;
    const rankB = typeRank[typeB] || 3;

    // ابتدا مرتب‌سازی بر اساس نوع عامل
    if (rankA !== rankB) {
      return rankA - rankB;
    }

    const codeA = String(a.FactorCode || '').toUpperCase();
    const codeB = String(b.FactorCode || '').toUpperCase();

    // ترتیب اختصاصی ضرایب شناخته‌شده
    if (typeA === 'MULTIPLIER') {
      const orderA = multiplierOrder[codeA] || 100;
      const orderB = multiplierOrder[codeB] || 100;

      if (orderA !== orderB) {
        return orderA - orderB;
      }
    }

    // سایر موارد بر اساس نام کد
    return codeA.localeCompare(codeB);
  });
}

function testDynamicPricingSortIndependence() {

  Logger.log('========== START SORT INDEPENDENCE TEST ==========');

  const originalRules = getDynamicPricingRules(
    'TEST_REGION_001',
    new Date()
  );

  if (!originalRules || originalRules.length !== 5) {
    throw new Error('تعداد قوانین برای آزمون باید دقیقاً 5 باشد.');
  }

  const expected = [
    'PEAK_HOUR',
    'NIGHT',
    'RAIN',
    'TRAFFIC',
    'CARGO'
  ];

  // چند ترتیب متفاوت از همان قوانین
  const testOrders = [
    [0, 1, 2, 3, 4],
    [4, 3, 2, 1, 0],
    [2, 4, 0, 3, 1],
    [1, 3, 4, 0, 2],
    [3, 0, 1, 4, 2],
    [4, 0, 2, 1, 3]
  ];

  testOrders.forEach((indexes, testIndex) => {

    const shuffledRules = indexes.map(index =>
      originalRules[index]
    );

    const sortedRules = sortDynamicPricingRules_(shuffledRules);

    const actual = sortedRules.map(rule =>
      String(rule.FactorCode || '').toUpperCase()
    );

    const passed = JSON.stringify(actual) === JSON.stringify(expected);

    Logger.log(
      'TEST ' + (testIndex + 1) +
      ' | INPUT: ' + JSON.stringify(indexes) +
      ' | OUTPUT: ' + JSON.stringify(actual) +
      ' | PASSED: ' + passed
    );

    if (!passed) {
      throw new Error(
        'آزمون شماره ' + (testIndex + 1) + ' ناموفق بود.'
      );
    }
  });

  Logger.log('ALL SORT INDEPENDENCE TESTS PASSED');

  return {
    success: true,
    totalTests: testOrders.length,
    expectedOrder: expected
  };
}



function setupDiscountSheets() {

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const definitions = {
    DiscountCampaigns: [
      'CampaignID',
      'CampaignCode',
      'CampaignTitle',
      'DiscountType',
      'DiscountValue',
      'CurrencyCode',
      'MaxDiscountAmount',
      'MinTripFare',
      'RegionID',
      'ServiceType',
      'TripType',
      'PassengerID',
      'MaxTotalUsage',
      'MaxUsagePerPassenger',
      'StartAt',
      'EndAt',
      'IsCombinable',
      'Status',
      'CreatedBy',
      'CreatedAt',
      'UpdatedAt'
    ],

    DiscountUsage: [
      'UsageID',
      'CampaignID',
      'CampaignCode',
      'TripID',
      'QuoteID',
      'PassengerID',
      'RegionID',
      'OriginalFare',
      'DiscountAmount',
      'FinalFare',
      'CurrencyCode',
      'UsageStatus',
      'ReservedAt',
      'RedeemedAt',
      'ReleasedAt',
      'CreatedAt',
      'ReservationExpiresAt'

    ]
  };

  const results = [];

  Object.keys(definitions).forEach(sheetName => {

    let sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
    }

    const headers = definitions[sheetName];

    const existingHeaders = sheet
      .getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1))
      .getValues()[0];

    const emptyHeaderRow = existingHeaders.every(
      value => value === ''
    );

    if (emptyHeaderRow) {

      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers]);

      results.push({
        sheet: sheetName,
        status: 'CREATED',
        columns: headers.length
      });

    } else {

      const existingSet = new Set(
        existingHeaders
          .map(value => String(value).trim())
          .filter(Boolean)
      );

      const missingHeaders = headers.filter(
        header => !existingSet.has(header)
      );

      if (missingHeaders.length > 0) {

        const startColumn = sheet.getLastColumn() + 1;

        sheet.getRange(
          1,
          startColumn,
          1,
          missingHeaders.length
        ).setValues([missingHeaders]);
      }

      results.push({
        sheet: sheetName,
        status: 'CHECKED',
        addedColumns: missingHeaders.length,
        missingHeaders: missingHeaders
      });
    }

    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, sheet.getLastColumn())
      .setFontWeight('bold');

    sheet.autoResizeColumns(
      1,
      sheet.getLastColumn()
    );
  });

  SpreadsheetApp.flush();

  Logger.log('========== DISCOUNT SHEETS SETUP ==========');
  Logger.log(JSON.stringify(results, null, 2));

  return results;
}



/* =========================================================
   DISCOUNT CAMPAIGN MANAGEMENT
   ========================================================= */

const DISCOUNT_CONFIG = {
  CAMPAIGNS_SHEET: 'DiscountCampaigns',
  USAGE_SHEET: 'DiscountUsage',
  TYPES: {
    PERCENTAGE: 'PERCENTAGE',
    FIXED: 'FIXED'
  },
  STATUS: {
    ACTIVE: 'ACTIVE',
    INACTIVE: 'INACTIVE',
    DRAFT: 'DRAFT'
  }
};


/**
 * تبدیل ردیف شیت به آبجکت
 */
function discountRowToObject_(headers, row) {

  const result = {};

  headers.forEach((header, index) => {
    result[String(header).trim()] = row[index];
  });

  return result;
}


/**
 * دریافت شیت و بررسی وجود آن
 */
function getDiscountSheet_(sheetName) {

  const sheet = SpreadsheetApp
    .getActiveSpreadsheet()
    .getSheetByName(sheetName);

  if (!sheet) {
    throw new Error('شیت یافت نشد: ' + sheetName);
  }

  return sheet;
}


/**
 * خواندن تمام کمپین‌ها
 */
function getAllDiscountCampaigns_() {

  const sheet = getDiscountSheet_(
    DISCOUNT_CONFIG.CAMPAIGNS_SHEET
  );

  const data = sheet.getDataRange().getValues();

  if (data.length < 2) {
    return [];
  }

  const headers = data[0].map(h => String(h).trim());

  return data.slice(1)
    .filter(row => row.some(value => value !== ''))
    .map(row => discountRowToObject_(headers, row));
}


/**
 * دریافت کمپین با شناسه یا کد
 */
function getDiscountCampaign(identifier) {

  if (!identifier) {
    throw new Error('شناسه یا کد کمپین الزامی است.');
  }

  const key = String(identifier).trim();

  const campaigns = getAllDiscountCampaigns_();

  const campaign = campaigns.find(item =>
    String(item.CampaignID || '').trim() === key ||
    String(item.CampaignCode || '').trim().toUpperCase() ===
    key.toUpperCase()
  );

  if (!campaign) {
    throw new Error('کمپین موردنظر یافت نشد.');
  }

  return campaign;
}


/**
 * ایجاد کمپین جدید
 */
function createDiscountCampaign(payload, createdBy) {

  if (!payload || typeof payload !== 'object') {
    throw new Error('اطلاعات کمپین معتبر نیست.');
  }

  const code = String(payload.CampaignCode || '')
    .trim()
    .toUpperCase();

  const title = String(payload.CampaignTitle || '').trim();

  const type = String(payload.DiscountType || '')
    .trim()
    .toUpperCase();

  const value = Number(payload.DiscountValue);

  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    throw new Error('کد کمپین باید ۳ تا ۴۰ کاراکتر و شامل حروف انگلیسی، عدد، _ یا - باشد.');
  }

  if (!title) {
    throw new Error('عنوان کمپین الزامی است.');
  }

  if (!['PERCENTAGE', 'FIXED'].includes(type)) {
    throw new Error('نوع تخفیف باید PERCENTAGE یا FIXED باشد.');
  }

  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('مقدار تخفیف باید بیشتر از صفر باشد.');
  }

  if (type === 'PERCENTAGE' && value > 10000) {
    throw new Error('تخفیف درصدی نمی‌تواند بیشتر از ۱۰۰ درصد باشد.');
  }

  const currencyCode = String(
    payload.CurrencyCode || 'IRR'
  ).trim().toUpperCase();

  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    throw new Error('کد ارز باید سه حرف انگلیسی باشد.');
  }

  const maxDiscount = payload.MaxDiscountAmount === '' ||
    payload.MaxDiscountAmount == null
    ? ''
    : Number(payload.MaxDiscountAmount);

  const minFare = payload.MinTripFare === '' ||
    payload.MinTripFare == null
    ? 0
    : Number(payload.MinTripFare);

  if (maxDiscount !== '' &&
    (!Number.isSafeInteger(maxDiscount) || maxDiscount < 0)) {
    throw new Error('سقف تخفیف باید عدد صحیح و نامنفی باشد.');
  }

  if (!Number.isSafeInteger(minFare) || minFare < 0) {
    throw new Error('حداقل کرایه باید عدد صحیح و نامنفی باشد.');
  }

  if (type === 'FIXED' && maxDiscount !== '' &&
    maxDiscount < value) {
    throw new Error('سقف تخفیف ثابت نمی‌تواند کمتر از مبلغ تخفیف باشد.');
  }

  const maxTotal = payload.MaxTotalUsage === '' ||
    payload.MaxTotalUsage == null
    ? ''
    : Number(payload.MaxTotalUsage);

  const maxPerPassenger = payload.MaxUsagePerPassenger === '' ||
    payload.MaxUsagePerPassenger == null
    ? 1
    : Number(payload.MaxUsagePerPassenger);

  if (maxTotal !== '' &&
    (!Number.isSafeInteger(maxTotal) || maxTotal < 1)) {
    throw new Error('سقف استفاده کل باید عدد صحیح مثبت باشد.');
  }

  if (!Number.isSafeInteger(maxPerPassenger) ||
    maxPerPassenger < 1) {
    throw new Error('سقف استفاده هر مسافر باید عدد صحیح مثبت باشد.');
  }

  const startAt = payload.StartAt instanceof Date
    ? payload.StartAt
    : new Date(payload.StartAt);

  const endAt = payload.EndAt instanceof Date
    ? payload.EndAt
    : new Date(payload.EndAt);

  if (isNaN(startAt.getTime()) || isNaN(endAt.getTime())) {
    throw new Error('تاریخ شروع یا پایان کمپین معتبر نیست.');
  }

  if (endAt <= startAt) {
    throw new Error('تاریخ پایان باید بعد از تاریخ شروع باشد.');
  }

  const status = String(
    payload.Status || 'DRAFT'
  ).trim().toUpperCase();

  if (!['ACTIVE', 'INACTIVE', 'DRAFT'].includes(status)) {
    throw new Error('وضعیت کمپین معتبر نیست.');
  }

  const lock = LockService.getScriptLock();

  lock.waitLock(30000);

  try {

    const sheet = getDiscountSheet_(
      DISCOUNT_CONFIG.CAMPAIGNS_SHEET
    );

    const campaigns = getAllDiscountCampaigns_();

    const duplicate = campaigns.some(item =>
      String(item.CampaignCode || '').trim().toUpperCase() === code
    );

    if (duplicate) {
      throw new Error('این کد کمپین قبلاً ثبت شده است.');
    }

    const now = new Date();

    const campaignId = Utilities.getUuid();

    const record = {
      CampaignID: campaignId,
      CampaignCode: code,
      CampaignTitle: title,
      DiscountType: type,
      DiscountValue: value,
      CurrencyCode: currencyCode,
      MaxDiscountAmount: maxDiscount,
      MinTripFare: minFare,
      RegionID: payload.RegionID || '',
      ServiceType: payload.ServiceType || '',
      TripType: payload.TripType || '',
      PassengerID: payload.PassengerID || '',
      MaxTotalUsage: maxTotal,
      MaxUsagePerPassenger: maxPerPassenger,
      StartAt: startAt,
      EndAt: endAt,
      IsCombinable: payload.IsCombinable === true,
      Status: status,
      CreatedBy: createdBy || '',
      CreatedAt: now,
      UpdatedAt: now
    };

    const headers = sheet.getRange(
      1, 1, 1, sheet.getLastColumn()
    ).getValues()[0].map(h => String(h).trim());

    const row = headers.map(header =>
      record[header] !== undefined ? record[header] : ''
    );

    sheet.appendRow(row);

    return {
      success: true,
      CampaignID: campaignId,
      CampaignCode: code,
      Status: status
    };

  } finally {
    lock.releaseLock();
  }
}


/**
 * اعتبارسنجی کمپین برای یک سفر
 */
function validateDiscountCampaign(campaign, context) {

  const errors = [];

  if (!campaign || !context) {
    return {
      valid: false,
      errors: ['اطلاعات کمپین یا سفر ناقص است.']
    };
  }

  if (campaign.Status !== 'ACTIVE') {
    errors.push('کمپین فعال نیست.');
  }

  const now = context.now
    ? new Date(context.now)
    : new Date();

  const start = new Date(campaign.StartAt);
  const end = new Date(campaign.EndAt);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    errors.push('تاریخ کمپین معتبر نیست.');
  } else {

    if (now < start) {
      errors.push('زمان شروع کمپین فرا نرسیده است.');
    }

    if (now >= end) {
      errors.push('مهلت کمپین به پایان رسیده است.');
    }
  }

  const fare = Number(context.OriginalFare);

  if (!Number.isSafeInteger(fare) || fare < 0) {
    errors.push('مبلغ کرایه معتبر نیست.');
  } else if (fare < Number(campaign.MinTripFare || 0)) {
    errors.push('کرایه سفر کمتر از حداقل کرایه کمپین است.');
  }

  if (
    campaign.CurrencyCode &&
    context.CurrencyCode &&
    String(campaign.CurrencyCode).toUpperCase() !==
    String(context.CurrencyCode).toUpperCase()
  ) {
    errors.push('ارز کمپین با ارز سفر یکسان نیست.');
  }

  if (campaign.RegionID &&
    String(campaign.RegionID) !== String(context.RegionID || '')) {
    errors.push('کمپین برای این منطقه معتبر نیست.');
  }

  if (campaign.ServiceType &&
    String(campaign.ServiceType) !== String(context.ServiceType || '')) {
    errors.push('کمپین برای این سرویس معتبر نیست.');
  }

  if (campaign.TripType &&
    String(campaign.TripType) !== String(context.TripType || '')) {
    errors.push('کمپین برای این نوع سفر معتبر نیست.');
  }

  if (campaign.PassengerID &&
    String(campaign.PassengerID) !== String(context.PassengerID || '')) {
    errors.push('این کمپین برای مسافر دیگری تعریف شده است.');
  }

  return {
    valid: errors.length === 0,
    errors: errors
  };
}


/**
 * محاسبه مبلغ تخفیف
 */
function calculateDiscountAmount(campaign, originalFare) {

  const fare = Number(originalFare);

  if (!campaign) {
    throw new Error('اطلاعات کمپین موجود نیست.');
  }

  if (!Number.isSafeInteger(fare) || fare < 0) {
    throw new Error('مبلغ کرایه معتبر نیست.');
  }

  const type = String(campaign.DiscountType || '').toUpperCase();

  const value = Number(campaign.DiscountValue);

  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('مقدار تخفیف معتبر نیست.');
  }

  let discount = 0;

  if (type === 'PERCENTAGE') {

    if (value > 10000) {
      throw new Error('درصد تخفیف نامعتبر است.');
    }

    discount = Math.floor(
      fare * value / 10000
    );

  } else if (type === 'FIXED') {

    if (!Number.isSafeInteger(value)) {
      throw new Error('مبلغ تخفیف ثابت باید عدد صحیح باشد.');
    }

    discount = value;

  } else {

    throw new Error('نوع تخفیف پشتیبانی نمی‌شود.');
  }

  const maxDiscount = campaign.MaxDiscountAmount;

  if (maxDiscount !== '' && maxDiscount != null) {

    const cap = Number(maxDiscount);

    if (!Number.isSafeInteger(cap) || cap < 0) {
      throw new Error('سقف تخفیف معتبر نیست.');
    }

    discount = Math.min(discount, cap);
  }

  // تخفیف هرگز نباید از مبلغ کرایه بیشتر شود.
  discount = Math.min(discount, fare);

  return {
    OriginalFare: fare,
    DiscountAmount: discount,
    FinalFare: fare - discount,
    CurrencyCode: campaign.CurrencyCode || 'IRR'
  };
}



function testDiscountEngine() {

  Logger.log('========== DISCOUNT ENGINE TEST ==========');

  const now = new Date();

  const campaign = {
    CampaignID: 'TEST_DISCOUNT_001',
    CampaignCode: 'TEST10',
    DiscountType: 'PERCENTAGE',
    DiscountValue: 1000,
    CurrencyCode: 'IRR',
    MaxDiscountAmount: 50000,
    MinTripFare: 100000,
    RegionID: 'TEST_REGION_001',
    ServiceType: '',
    TripType: '',
    PassengerID: '',
    StartAt: new Date(now.getTime() - 86400000),
    EndAt: new Date(now.getTime() + 86400000),
    Status: 'ACTIVE'
  };

  // آزمون ۱: تخفیف درصدی
  const percentageResult = calculateDiscountAmount(
    campaign,
    300000
  );

  if (
    percentageResult.DiscountAmount !== 30000 ||
    percentageResult.FinalFare !== 270000
  ) {
    throw new Error('آزمون تخفیف درصدی ناموفق بود.');
  }

  Logger.log('TEST 1 PERCENTAGE: PASSED');

  // آزمون ۲: کنترل سقف تخفیف
  const cappedResult = calculateDiscountAmount(
    campaign,
    1000000
  );

  if (
    cappedResult.DiscountAmount !== 50000 ||
    cappedResult.FinalFare !== 950000
  ) {
    throw new Error('آزمون سقف تخفیف ناموفق بود.');
  }

  Logger.log('TEST 2 MAX DISCOUNT: PASSED');

  // آزمون ۳: تخفیف مبلغ ثابت
  const fixedCampaign = {
    DiscountType: 'FIXED',
    DiscountValue: 40000,
    MaxDiscountAmount: 50000,
    CurrencyCode: 'IRR'
  };

  const fixedResult = calculateDiscountAmount(
    fixedCampaign,
    200000
  );

  if (
    fixedResult.DiscountAmount !== 40000 ||
    fixedResult.FinalFare !== 160000
  ) {
    throw new Error('آزمون تخفیف ثابت ناموفق بود.');
  }

  Logger.log('TEST 3 FIXED DISCOUNT: PASSED');

  // آزمون ۴: تخفیف نباید از مبلغ کرایه بیشتر شود
  const excessiveCampaign = {
    DiscountType: 'FIXED',
    DiscountValue: 500000,
    MaxDiscountAmount: '',
    CurrencyCode: 'IRR'
  };

  const limitedResult = calculateDiscountAmount(
    excessiveCampaign,
    100000
  );

  if (
    limitedResult.DiscountAmount !== 100000 ||
    limitedResult.FinalFare !== 0
  ) {
    throw new Error('آزمون محدودیت مبلغ تخفیف ناموفق بود.');
  }

  Logger.log('TEST 4 FARE LIMIT: PASSED');

  // آزمون ۵: اعتبار کمپین
  const validationResult = validateDiscountCampaign(
    campaign,
    {
      OriginalFare: 300000,
      CurrencyCode: 'IRR',
      RegionID: 'TEST_REGION_001',
      PassengerID: 'TEST_PASSENGER_001',
      now: now
    }
  );

  if (!validationResult.valid) {
    throw new Error(
      'آزمون اعتبار کمپین ناموفق بود: ' +
      JSON.stringify(validationResult.errors)
    );
  }

  Logger.log('TEST 5 CAMPAIGN VALIDATION: PASSED');

  // آزمون ۶: منطقه نامعتبر
  const invalidRegionResult = validateDiscountCampaign(
    campaign,
    {
      OriginalFare: 300000,
      CurrencyCode: 'IRR',
      RegionID: 'OTHER_REGION',
      now: now
    }
  );

  if (invalidRegionResult.valid) {
    throw new Error('آزمون کنترل منطقه ناموفق بود.');
  }

  Logger.log('TEST 6 REGION RESTRICTION: PASSED');

  // آزمون ۷: حداقل کرایه
  const lowFareResult = validateDiscountCampaign(
    campaign,
    {
      OriginalFare: 50000,
      CurrencyCode: 'IRR',
      RegionID: 'TEST_REGION_001',
      now: now
    }
  );

  if (lowFareResult.valid) {
    throw new Error('آزمون حداقل کرایه ناموفق بود.');
  }

  Logger.log('TEST 7 MINIMUM FARE: PASSED');

  Logger.log('========== ALL DISCOUNT TESTS PASSED ==========');

  return {
    success: true,
    totalTests: 7
  };
}



/* =========================================================
   DISCOUNT USAGE AND RESERVATION MANAGEMENT
   ========================================================= */

/**
 * خواندن اطلاعات استفاده از تخفیف
 */
function getDiscountUsageRecords_() {

  const sheet = getDiscountSheet_(
    DISCOUNT_CONFIG.USAGE_SHEET
  );

  const data = sheet.getDataRange().getValues();

  if (data.length < 2) return [];

  const headers = data[0].map(h => String(h).trim());

  return data.slice(1)
    .map((row, index) => ({
      rowNumber: index + 2,
      data: discountRowToObject_(headers, row)
    }))
    .filter(item =>
      item.data.UsageID
    );
}


/**
 * تغییر وضعیت یک رکورد استفاده
 */
function updateDiscountUsageRow_(sheet, rowNumber, updates) {

  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0].map(h => String(h).trim());

  const row = sheet.getRange(
    rowNumber, 1, 1, headers.length
  ).getValues()[0];

  Object.keys(updates).forEach(key => {

    const index = headers.indexOf(key);

    if (index === -1) {
      throw new Error('ستون یافت نشد: ' + key);
    }

    row[index] = updates[key];
  });

  sheet.getRange(
    rowNumber, 1, 1, headers.length
  ).setValues([row]);
}


/**
 * آزادسازی خودکار رزروهای منقضی‌شده
 * این تابع فقط رزروهای RESERVED را بررسی می‌کند.
 */

/**
 * انقضای رزروهای تخفیف
 *
 * رزرو فقط زمانی منقضی می‌شود که سفر هنوز پذیرفته نشده باشد.
 * پس از پذیرش سفر، رزرو تا شروع یا تعیین تکلیف سفر حفظ می‌شود.
 */
function expireDiscountReservations_() {

  const sheet = getDiscountSheet_(
    DISCOUNT_CONFIG.USAGE_SHEET
  );

  const records = getDiscountUsageRecords_();

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tripSheet = ss.getSheetByName('Trips');

  const tripStatuses = {};

  if (tripSheet && tripSheet.getLastRow() >= 2) {

    const values = tripSheet.getDataRange().getValues();
    const headers = values[0].map(h => String(h).trim());

    const tripIdIndex = headers.indexOf('TripID');
    const statusIndex = headers.indexOf('TripStatus');

    if (tripIdIndex >= 0 && statusIndex >= 0) {

      values.slice(1).forEach(row => {

        const tripId = String(row[tripIdIndex] || '').trim();

        if (tripId) {
          tripStatuses[tripId] = String(
            row[statusIndex] || ''
          ).trim().toUpperCase();
        }
      });
    }
  }

  const now = new Date();

  let expiredCount = 0;

  records.forEach(item => {

    const usage = item.data;

    const status = String(
      usage.UsageStatus || ''
    ).trim().toUpperCase();

    if (status !== 'RESERVED') return;

    const tripId = String(
      usage.TripID || ''
    ).trim();

    const tripStatus = tripStatuses[tripId] || '';

    // سفر پذیرفته‌شده نباید با مهلت اولیه رزرو منقضی شود.
    const protectedTripStatuses = [
      'ACCEPTED',
      'ARRIVED',
      'ON_TRIP',
      'COMPLETED',
      'IN_PROGRESS'
    ];

    if (protectedTripStatuses.includes(tripStatus)) {
      return;
    }

    const expiresAt = new Date(
      usage.ReservationExpiresAt
    );

    if (
      !isNaN(expiresAt.getTime()) &&
      expiresAt <= now
    ) {

      updateDiscountUsageRow_(
        sheet,
        item.rowNumber,
        {
          UsageStatus: 'EXPIRED',
          ReleasedAt: now
        }
      );

      expiredCount++;
    }
  });

  if (expiredCount > 0) {
    SpreadsheetApp.flush();
  }

  return expiredCount;
}


/**
 * انتقال رزروهای تخفیف یک سفر به وضعیت IN_PROGRESS
 *
 * این تابع قفل مستقل نمی‌گیرد.
 * باید از داخل توابعی فراخوانی شود که ScriptLock را در اختیار دارند،
 * یا در تست مستقل و بدون اجرای هم‌زمان استفاده شود.
 */
function setDiscountUsageInProgressForTrip_(tripId) {

  const id = String(tripId || '').trim();

  if (!id) {
    throw new Error('شناسه سفر برای تغییر وضعیت تخفیف الزامی است.');
  }

  const sheet = getDiscountSheet_(
    DISCOUNT_CONFIG.USAGE_SHEET
  );

  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();

  if (lastRow < 2) {
    return {
      success: true,
      tripId: id,
      updatedCount: 0,
      alreadyInProgressCount: 0
    };
  }

  const values = sheet.getRange(
    1,
    1,
    lastRow,
    lastColumn
  ).getValues();

  const headers = values[0].map(h => String(h).trim());

  const tripIdIndex = headers.indexOf('TripID');
  const statusIndex = headers.indexOf('UsageStatus');

  if (tripIdIndex < 0 || statusIndex < 0) {
    throw new Error(
      'ستون‌های TripID یا UsageStatus در شیت DiscountUsage موجود نیستند.'
    );
  }

  let updatedCount = 0;
  let alreadyInProgressCount = 0;

  const rows = values.slice(1);

  rows.forEach(row => {

    const rowTripId = String(
      row[tripIdIndex] || ''
    ).trim();

    if (rowTripId !== id) return;

    const status = String(
      row[statusIndex] || ''
    ).trim().toUpperCase();

    if (status === 'IN_PROGRESS') {
      alreadyInProgressCount++;
      return;
    }

    if (status === 'RESERVED') {

      row[statusIndex] = 'IN_PROGRESS';
      updatedCount++;
    }
  });

  if (updatedCount > 0) {

    sheet.getRange(
      2,
      1,
      rows.length,
      lastColumn
    ).setValues(rows);

    SpreadsheetApp.flush();
  }

  return {
    success: true,
    tripId: id,
    updatedCount: updatedCount,
    alreadyInProgressCount: alreadyInProgressCount
  };
}


/**
 * رزرو تخفیف برای یک سفر
 *
 * ورودی:
 * {
 *   CampaignCode,
 *   TripID,
 *   QuoteID,
 *   PassengerID,
 *   RegionID,
 *   ServiceType,
 *   TripType,
 *   OriginalFare,
 *   CurrencyCode,
 *   ReservationMinutes
 * }
 */


/**
 * رزرو عمومی تخفیف با مدیریت قفل
 */

/**
 * رزرو تخفیف برای سفر
 *
 * تابع عمومی:
 * 1. دریافت قفل
 * 2. فراخوانی تابع داخلی
 * 3. آزادسازی قفل
 */


/**
 * رزرو تخفیف با ذخیره نسخه کمپین
 */
function reserveDiscountUsage(payload) {

  const lock = LockService.getScriptLock();

  lock.waitLock(30000);

  try {

    const result = reserveDiscountUsageInternal_(payload);

    if (result && result.success) {

      try {

        saveDiscountCampaignSnapshotForUsage_(
          result.UsageID,
          payload.CampaignCode
        );

      } catch (snapshotError) {

        Logger.log(
          'WARNING: Campaign snapshot could not be saved: ' +
          snapshotError.message
        );
      }
    }

    return result;

  } finally {

    lock.releaseLock();
  }
}


/**
 * ذخیره نسخه کامل کمپین در رکورد رزرو
 */
function saveDiscountCampaignSnapshotForUsage_(
  usageId,
  campaignCode
) {

  const sheet = getDiscountSheet_(
    DISCOUNT_CONFIG.USAGE_SHEET
  );

  const campaign = getDiscountCampaign(campaignCode);

  const lastColumn = sheet.getLastColumn();

  let headers = sheet.getRange(
    1, 1, 1, lastColumn
  ).getValues()[0].map(h => String(h).trim());

  if (!headers.includes('CampaignSnapshotJSON')) {

    sheet.getRange(
      1,
      lastColumn + 1
    ).setValue('CampaignSnapshotJSON');

    headers.push('CampaignSnapshotJSON');
  }

  const records = getDiscountUsageRecords_();

  const item = records.find(record =>
    String(record.data.UsageID) === String(usageId)
  );

  if (!item) {
    throw new Error(
      'رکورد رزرو برای ثبت نسخه کمپین پیدا نشد.'
    );
  }

  const column = headers.indexOf('CampaignSnapshotJSON') + 1;

  sheet.getRange(
    item.rowNumber,
    column
  ).setValue(JSON.stringify(campaign));

  SpreadsheetApp.flush();

  return {
    success: true,
    UsageID: usageId,
    CampaignSnapshotSaved: true
  };
}


/**
 * منطق اصلی رزرو تخفیف
 *
 * مهم:
 * این تابع قفل مستقل دریافت نمی‌کند.
 * فقط از طریق تابع عمومی reserveDiscountUsage
 * یا توابعی که از قبل قفل ScriptLock را دارند فراخوانی شود.
 */
function reserveDiscountUsageInternal_(payload) {

  // --------------------------------------------------
  // 1. بررسی اطلاعات ورودی
  // --------------------------------------------------

  if (!payload || typeof payload !== 'object') {
    throw new Error('اطلاعات رزرو تخفیف معتبر نیست.');
  }

  const campaignCode = String(
    payload.CampaignCode || ''
  ).trim().toUpperCase();

  const tripId = String(
    payload.TripID || ''
  ).trim();

  const quoteId = String(
    payload.QuoteID || ''
  ).trim();

  const passengerId = String(
    payload.PassengerID || ''
  ).trim();

  if (
    !campaignCode ||
    !tripId ||
    !quoteId ||
    !passengerId
  ) {
    throw new Error(
      'کد کمپین، شناسه سفر، شناسه پیش‌فاکتور و شناسه مسافر الزامی هستند.'
    );
  }

  const fare = Number(payload.OriginalFare);

  if (
    !Number.isSafeInteger(fare) ||
    fare <= 0
  ) {
    throw new Error('مبلغ کرایه معتبر نیست.');
  }

  const reservationMinutes =
    payload.ReservationMinutes == null
      ? 10
      : Number(payload.ReservationMinutes);

  if (
    !Number.isInteger(reservationMinutes) ||
    reservationMinutes < 1 ||
    reservationMinutes > 60
  ) {
    throw new Error(
      'مدت اعتبار رزرو باید بین ۱ تا ۶۰ دقیقه باشد.'
    );
  }

  // --------------------------------------------------
  // 2. پاک‌سازی رزروهای منقضی‌شده
  // --------------------------------------------------

  const now = new Date();

  expireDiscountReservations_();

  // --------------------------------------------------
  // 3. دریافت و اعتبارسنجی کمپین
  // --------------------------------------------------

  const campaign = getDiscountCampaign(campaignCode);

  if (!campaign || !campaign.CampaignID) {
    throw new Error('اطلاعات کمپین معتبر نیست.');
  }

  const regionId = String(
    payload.RegionID || ''
  ).trim();

  const serviceType = String(
    payload.ServiceType || ''
  ).trim();

  const tripType = String(
    payload.TripType || ''
  ).trim();

  const currencyCode = String(
    payload.CurrencyCode || 'IRR'
  ).trim().toUpperCase();

  const validation = validateDiscountCampaign(
    campaign,
    {
      OriginalFare: fare,
      CurrencyCode: currencyCode,
      RegionID: regionId,
      ServiceType: serviceType,
      TripType: tripType,
      PassengerID: passengerId,
      now: now
    }
  );

  if (!validation.valid) {
    throw new Error(
      'کمپین معتبر نیست: ' +
      validation.errors.join(' | ')
    );
  }

  // --------------------------------------------------
  // 4. دریافت شیت و سوابق استفاده
  // --------------------------------------------------

  const sheet = getDiscountSheet_(
    DISCOUNT_CONFIG.USAGE_SHEET
  );

  const records = getDiscountUsageRecords_();

  // وضعیت‌هایی که سهمیه کمپین را اشغال می‌کنند
  const activeStatuses = [
    'RESERVED',
    'IN_PROGRESS',
    'REDEEMED'
  ];

  // --------------------------------------------------
  // 5. جلوگیری از رزرو تکراری برای یک سفر
  // --------------------------------------------------

  const existing = records.find(item => {

    const usage = item.data;

    const sameCampaign =
      String(usage.CampaignID) ===
      String(campaign.CampaignID);

    const sameTrip =
      String(usage.TripID).trim() === tripId;

    const status = String(
      usage.UsageStatus || ''
    ).trim().toUpperCase();

    return (
      sameCampaign &&
      sameTrip &&
      activeStatuses.includes(status)
    );
  });

  if (existing) {

    const status = String(
      existing.data.UsageStatus
    ).toUpperCase();

    if (status === 'REDEEMED') {
      throw new Error(
        'این تخفیف قبلاً برای این سفر مصرف شده است.'
      );
    }

    if (status === 'IN_PROGRESS') {
      throw new Error(
        'تخفیف این سفر در حال پردازش است.'
      );
    }

    throw new Error(
      'برای این سفر قبلاً رزرو فعال تخفیف ثبت شده است.'
    );
  }

  // --------------------------------------------------
  // 6. محاسبه سهمیه مصرف‌شده کمپین
  // --------------------------------------------------

  const campaignRecords = records.filter(item => {

    const usage = item.data;

    const sameCampaign =
      String(usage.CampaignID) ===
      String(campaign.CampaignID);

    const status = String(
      usage.UsageStatus || ''
    ).trim().toUpperCase();

    return (
      sameCampaign &&
      activeStatuses.includes(status)
    );
  });

  // --------------------------------------------------
  // 7. کنترل سقف کل مصرف کمپین
  // --------------------------------------------------

  const maxTotal = campaign.MaxTotalUsage;

  if (
    maxTotal !== '' &&
    maxTotal != null
  ) {

    const totalLimit = Number(maxTotal);

    if (
      !Number.isSafeInteger(totalLimit) ||
      totalLimit < 1
    ) {
      throw new Error(
        'سقف کل استفاده کمپین معتبر نیست.'
      );
    }

    if (campaignRecords.length >= totalLimit) {
      throw new Error(
        'سهمیه کل کمپین تکمیل شده است.'
      );
    }
  }

  // --------------------------------------------------
  // 8. کنترل سقف مصرف هر مسافر
  // --------------------------------------------------

  const passengerUsage = campaignRecords.filter(item => {

    return (
      String(item.data.PassengerID).trim() ===
      passengerId
    );

  }).length;

  const maxPerPassenger = Number(
    campaign.MaxUsagePerPassenger || 1
  );

  if (
    !Number.isSafeInteger(maxPerPassenger) ||
    maxPerPassenger < 1
  ) {
    throw new Error(
      'سقف استفاده هر مسافر در کمپین معتبر نیست.'
    );
  }

  if (passengerUsage >= maxPerPassenger) {
    throw new Error(
      'سهمیه استفاده این مسافر تکمیل شده است.'
    );
  }

  // --------------------------------------------------
  // 9. محاسبه مبلغ تخفیف
  // --------------------------------------------------

  const calculation = calculateDiscountAmount(
    campaign,
    fare
  );

  // --------------------------------------------------
  // 10. ایجاد شناسه و زمان انقضای رزرو
  // --------------------------------------------------

  const usageId = Utilities.getUuid();

  const expiresAt = new Date(
    now.getTime() +
    reservationMinutes * 60000
  );

  // --------------------------------------------------
  // 11. ساخت رکورد رزرو
  // --------------------------------------------------

  const record = {

    UsageID: usageId,

    CampaignID: campaign.CampaignID,

    CampaignCode: campaign.CampaignCode,

    TripID: tripId,

    QuoteID: quoteId,

    PassengerID: passengerId,

    RegionID: regionId,

    OriginalFare: calculation.OriginalFare,

    DiscountAmount: calculation.DiscountAmount,

    FinalFare: calculation.FinalFare,

    CurrencyCode: calculation.CurrencyCode,

    UsageStatus: 'RESERVED',

    ReservedAt: now,

    RedeemedAt: '',

    ReleasedAt: '',

    CreatedAt: now,

    ReservationExpiresAt: expiresAt
  };

  // --------------------------------------------------
  // 12. کنترل ساختار ستون‌های شیت
  // --------------------------------------------------

  const lastColumn = sheet.getLastColumn();

  if (lastColumn < 1) {
    throw new Error(
      'ساختار شیت استفاده از تخفیف معتبر نیست.'
    );
  }

  const headers = sheet.getRange(
    1,
    1,
    1,
    lastColumn
  ).getValues()[0].map(header =>
    String(header).trim()
  );

  const requiredHeaders = [
    'UsageID',
    'CampaignID',
    'CampaignCode',
    'TripID',
    'QuoteID',
    'PassengerID',
    'OriginalFare',
    'DiscountAmount',
    'FinalFare',
    'UsageStatus',
    'ReservedAt',
    'ReservationExpiresAt'
  ];

  const missingHeaders = requiredHeaders.filter(
    header => !headers.includes(header)
  );

  if (missingHeaders.length > 0) {
    throw new Error(
      'ستون‌های ضروری شیت تخفیف موجود نیستند: ' +
      missingHeaders.join(', ')
    );
  }

  // --------------------------------------------------
  // 13. ثبت رکورد در شیت
  // --------------------------------------------------

  const row = headers.map(header => {

    return record[header] !== undefined
      ? record[header]
      : '';

  });

  sheet.appendRow(row);

  SpreadsheetApp.flush();

  // --------------------------------------------------
  // 14. خروجی موفقیت
  // --------------------------------------------------

  return {

    success: true,

    UsageID: usageId,

    CampaignID: campaign.CampaignID,

    CampaignCode: campaign.CampaignCode,

    TripID: tripId,

    QuoteID: quoteId,

    PassengerID: passengerId,

    UsageStatus: 'RESERVED',

    OriginalFare: calculation.OriginalFare,

    DiscountAmount: calculation.DiscountAmount,

    FinalFare: calculation.FinalFare,

    CurrencyCode: calculation.CurrencyCode,

    ReservedAt: now,

    ReservationExpiresAt: expiresAt
  };
}



/**
 * منطق داخلی رزرو تخفیف بدون گرفتن قفل مستقل
 * قابل فراخوانی از قیمت‌گذاری که خودش قفل دارد.
 */




/**
 * قطعی‌کردن مصرف تخفیف
 */
/**
 * قطعی‌سازی مصرف تخفیف
 *
 * این تابع عمومی قفل را دریافت می‌کند و سپس تابع داخلی را اجرا می‌کند.
 * اگر تابع دیگری از قبل قفل را گرفته باشد، باید مستقیماً تابع داخلی
 * redeemDiscountUsageInternal_ را فراخوانی کند.
 */
function redeemDiscountUsage(usageId) {

  const id = String(usageId || '').trim();

  if (!id) {
    throw new Error('شناسه استفاده از تخفیف الزامی است.');
  }

  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(30000);

    return redeemDiscountUsageInternal_(id);

  } finally {
    if (lock.hasLock()) {
      lock.releaseLock();
    }
  }
}


/**
 * تابع داخلی قطعی‌سازی تخفیف
 *
 * این تابع قفل مستقل دریافت نمی‌کند.
 * فقط از داخل توابعی فراخوانی شود که قفل ScriptLock را در اختیار دارند.
 *
 * وضعیت‌های مجاز برای قطعی‌سازی:
 * RESERVED
 * IN_PROGRESS
 *
 * وضعیت REDEEMED به‌صورت تکرارپذیر مدیریت می‌شود.
 */
function redeemDiscountUsageInternal_(usageId) {

  const id = String(usageId || '').trim();

  if (!id) {
    throw new Error('شناسه استفاده از تخفیف الزامی است.');
  }

  // منقضی‌کردن رزروهایی که مهلت آن‌ها به پایان رسیده است.
  // وضعیت IN_PROGRESS توسط این تابع منقضی نمی‌شود.
  expireDiscountReservations_();

  const sheet = getDiscountSheet_(
    DISCOUNT_CONFIG.USAGE_SHEET
  );

  const records = getDiscountUsageRecords_();

  const item = records.find(record =>
    String(record.data.UsageID || '').trim() === id
  );

  if (!item) {
    throw new Error('رکورد رزرو تخفیف یافت نشد.');
  }

  const currentStatus = String(
    item.data.UsageStatus || ''
  ).trim().toUpperCase();

  // جلوگیری از ثبت چندباره مصرف تخفیف
  if (currentStatus === 'REDEEMED') {

    return {
      success: true,
      alreadyRedeemed: true,
      UsageID: id,
      UsageStatus: 'REDEEMED',
      TripID: item.data.TripID || '',
      CampaignCode: item.data.CampaignCode || '',
      OriginalFare: Number(item.data.OriginalFare || 0),
      DiscountAmount: Number(item.data.DiscountAmount || 0),
      FinalFare: Number(item.data.FinalFare || 0)
    };
  }

  // فقط رزرو فعال یا رزروی که سفر آن شروع شده قابل قطعی‌سازی است.
  const allowedStatuses = [
    'RESERVED',
    'IN_PROGRESS'
  ];

  if (!allowedStatuses.includes(currentStatus)) {

    const messages = {
      RELEASED: 'این رزرو قبلاً آزاد شده است.',
      EXPIRED: 'مهلت رزرو تخفیف به پایان رسیده است.'
    };

    throw new Error(
      messages[currentStatus] ||
      'وضعیت فعلی رزرو برای قطعی‌سازی تخفیف مجاز نیست. وضعیت: ' +
      currentStatus
    );
  }

  const now = new Date();

  updateDiscountUsageRow_(
    sheet,
    item.rowNumber,
    {
      UsageStatus: 'REDEEMED',
      RedeemedAt: now
    }
  );

  SpreadsheetApp.flush();

  return {
    success: true,
    alreadyRedeemed: false,
    UsageID: id,
    UsageStatus: 'REDEEMED',
    TripID: item.data.TripID || '',
    CampaignCode: item.data.CampaignCode || '',
    OriginalFare: Number(item.data.OriginalFare || 0),
    DiscountAmount: Number(item.data.DiscountAmount || 0),
    FinalFare: Number(item.data.FinalFare || 0),
    RedeemedAt: now
  };
}


/**
 * قطعی کردن رزرو تخفیف بدون گرفتن قفل مستقل.
 * وضعیت‌های RESERVED و IN_PROGRESS قابل مصرف هستند.
 */
function redeemDiscountUsageInternal_(usageId) {
  if (!usageId) {
    throw new Error('شناسه رزرو تخفیف الزامی است.');
  }

  const sheet = getDiscountSheet_(DISCOUNT_CONFIG.USAGE_SHEET);
  const records = getDiscountUsageRecords_();

  const item = records.find(function (record) {
    return String(record.data.UsageID) === String(usageId);
  });

  if (!item) {
    throw new Error('رزرو تخفیف موردنظر پیدا نشد.');
  }

  const status = String(item.data.UsageStatus || '');

  if (status === 'REDEEMED') {
    return {
      success: true,
      UsageID: usageId,
      UsageStatus: 'REDEEMED',
      alreadyRedeemed: true
    };
  }

  if (status !== 'RESERVED' && status !== 'IN_PROGRESS') {
    throw new Error(
      'فقط رزروهای RESERVED یا IN_PROGRESS قابل مصرف هستند.'
    );
  }

  // رزرو RESERVED ممکن است منقضی شده باشد؛
  // اما رزرو IN_PROGRESS نباید منقضی شود.
  if (status === 'RESERVED') {
    const expiresAt = item.data.ReservationExpiresAt
      ? new Date(item.data.ReservationExpiresAt)
      : null;

    if (
      expiresAt &&
      !isNaN(expiresAt.getTime()) &&
      expiresAt.getTime() <= Date.now()
    ) {
      expireDiscountReservations_();

      throw new Error('مهلت رزرو تخفیف پایان یافته است.');
    }
  }

  const now = new Date();

  updateDiscountUsageRow_(sheet, item.rowNumber, {
    UsageStatus: 'REDEEMED',
    RedeemedAt: now
  });

  SpreadsheetApp.flush();

  return {
    success: true,
    UsageID: usageId,
    UsageStatus: 'REDEEMED',
    RedeemedAt: now
  };
}



/**
 * آزادسازی رزرو تخفیف
 */

function releaseDiscountUsage(usageId, reason) {
  if (!usageId) {
    throw new Error('شناسه رزرو تخفیف الزامی است.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  try {
    return releaseDiscountUsageInternal_(usageId, reason);
  } finally {
    lock.releaseLock();
  }
}

/**
 * آزادسازی رزرو بدون گرفتن قفل مستقل.
 * برای فراخوانی از توابعی که از قبل ScriptLock دارند نیز مناسب است.
 */
function releaseDiscountUsageInternal_(usageId, reason) {
  if (!usageId) {
    throw new Error('شناسه رزرو تخفیف الزامی است.');
  }

  const sheet = getDiscountSheet_(DISCOUNT_CONFIG.USAGE_SHEET);
  const records = getDiscountUsageRecords_();

  const item = records.find(function (record) {
    return String(record.data.UsageID) === String(usageId);
  });

  if (!item) {
    throw new Error('رزرو تخفیف موردنظر پیدا نشد.');
  }

  const currentStatus = String(item.data.UsageStatus || '');

  if (currentStatus === 'RELEASED') {
    return {
      success: true,
      UsageID: usageId,
      UsageStatus: 'RELEASED',
      alreadyReleased: true
    };
  }

  if (
    currentStatus !== 'RESERVED' &&
    currentStatus !== 'IN_PROGRESS'
  ) {
    throw new Error(
      'فقط رزروهای RESERVED یا IN_PROGRESS قابل آزادسازی هستند.'
    );
  }

  const now = new Date();

  updateDiscountUsageRow_(sheet, item.rowNumber, {
    UsageStatus: 'RELEASED',
    ReleasedAt: now
  });

  SpreadsheetApp.flush();

  return {
    success: true,
    UsageID: usageId,
    UsageStatus: 'RELEASED',
    Reason: reason || '',
    ReleasedAt: now
  };
}





function testDiscountReservationFlow() {

  Logger.log('========== DISCOUNT RESERVATION TEST ==========');

  const now = new Date();

  // شناسه یکتا برای جلوگیری از تداخل اجرای مجدد تست
  const testRunId = Utilities.getUuid()
    .replace(/-/g, '')
    .substring(0, 10)
    .toUpperCase();

  const campaignCode = 'TEST_RESERVE_' + testRunId;
  const passengerId = 'TEST_PASSENGER_' + testRunId;
  const tripId1 = 'TEST_TRIP_1_' + testRunId;
  const tripId2 = 'TEST_TRIP_2_' + testRunId;

  // --------------------------------------------------
  // 1. ایجاد کمپین آزمایشی یکتا
  // --------------------------------------------------

  const campaign = createDiscountCampaign(
    {
      CampaignCode: campaignCode,
      CampaignTitle: 'آزمون رزرو تخفیف ' + testRunId,
      DiscountType: 'PERCENTAGE',
      DiscountValue: 1000,
      CurrencyCode: 'IRR',
      MaxDiscountAmount: 50000,
      MinTripFare: 100000,
      RegionID: 'TEST_REGION_001',
      MaxTotalUsage: 2,
      MaxUsagePerPassenger: 1,
      StartAt: new Date(now.getTime() - 60000),
      EndAt: new Date(now.getTime() + 86400000),
      Status: 'ACTIVE'
    },
    'SYSTEM_TEST'
  );

  Logger.log('TEST CAMPAIGN CREATED: ' + campaign.CampaignCode);

  // --------------------------------------------------
  // 2. آزمون رزرو تخفیف
  // --------------------------------------------------

  const reservation = reserveDiscountUsage({
    CampaignCode: campaignCode,
    TripID: tripId1,
    QuoteID: 'TEST_QUOTE_1_' + testRunId,
    PassengerID: passengerId,
    RegionID: 'TEST_REGION_001',
    OriginalFare: 300000,
    CurrencyCode: 'IRR',
    ReservationMinutes: 10
  });

  if (
    reservation.UsageStatus !== 'RESERVED' ||
    reservation.DiscountAmount !== 30000 ||
    reservation.FinalFare !== 270000
  ) {
    throw new Error('آزمون رزرو تخفیف ناموفق بود.');
  }

  Logger.log('TEST 1 RESERVATION: PASSED');

  // --------------------------------------------------
  // 3. آزمون جلوگیری از رزرو تکراری برای یک سفر
  // --------------------------------------------------

  let duplicateRejected = false;

  try {

    reserveDiscountUsage({
      CampaignCode: campaignCode,
      TripID: tripId1,
      QuoteID: 'TEST_QUOTE_DUPLICATE_' + testRunId,
      PassengerID: passengerId,
      RegionID: 'TEST_REGION_001',
      OriginalFare: 300000,
      CurrencyCode: 'IRR'
    });

  } catch (error) {
    duplicateRejected = true;
    Logger.log('EXPECTED DUPLICATE ERROR: ' + error.message);
  }

  if (!duplicateRejected) {
    throw new Error('رزرو تکراری رد نشد.');
  }

  Logger.log('TEST 2 DUPLICATE RESERVATION: PASSED');

  // --------------------------------------------------
  // 4. آزمون آزادسازی رزرو
  // --------------------------------------------------

  const released = releaseDiscountUsage(
    reservation.UsageID,
    'TEST_RELEASE'
  );

  if (released.UsageStatus !== 'RELEASED') {
    throw new Error('آزادسازی رزرو ناموفق بود.');
  }

  Logger.log('TEST 3 RELEASE: PASSED');

  // --------------------------------------------------
  // 5. آزمون آزادسازی تکراری
  // --------------------------------------------------

  const releasedAgain = releaseDiscountUsage(
    reservation.UsageID,
    'TEST_RELEASE_AGAIN'
  );

  if (!releasedAgain.success || !releasedAgain.alreadyReleased) {
    throw new Error('آزادسازی تکراری به‌درستی مدیریت نشد.');
  }

  Logger.log('TEST 4 IDEMPOTENT RELEASE: PASSED');

  // --------------------------------------------------
  // 6. آزمون رزرو مجدد پس از آزادسازی
  // --------------------------------------------------

  const secondReservation = reserveDiscountUsage({
    CampaignCode: campaignCode,
    TripID: tripId2,
    QuoteID: 'TEST_QUOTE_2_' + testRunId,
    PassengerID: passengerId,
    RegionID: 'TEST_REGION_001',
    OriginalFare: 300000,
    CurrencyCode: 'IRR'
  });

  if (
    secondReservation.UsageStatus !== 'RESERVED' ||
    secondReservation.DiscountAmount !== 30000
  ) {
    throw new Error('رزرو مجدد پس از آزادسازی ناموفق بود.');
  }

  Logger.log('TEST 5 REUSE AFTER RELEASE: PASSED');

  // --------------------------------------------------
  // 7. آزمون قطعی‌سازی مصرف تخفیف
  // --------------------------------------------------

  const redeemed = redeemDiscountUsage(
    secondReservation.UsageID
  );

  if (
    !redeemed.success ||
    redeemed.UsageStatus !== 'REDEEMED'
  ) {
    throw new Error('قطعی‌سازی تخفیف ناموفق بود.');
  }

  Logger.log('TEST 6 REDEEM: PASSED');

  // --------------------------------------------------
  // 8. آزمون قطعی‌سازی تکراری
  // --------------------------------------------------

  const redeemedAgain = redeemDiscountUsage(
    secondReservation.UsageID
  );

  if (
    !redeemedAgain.success ||
    !redeemedAgain.alreadyRedeemed ||
    redeemedAgain.UsageStatus !== 'REDEEMED'
  ) {
    throw new Error('قطعی‌سازی تکراری به‌درستی مدیریت نشد.');
  }

  Logger.log('TEST 7 IDEMPOTENT REDEEM: PASSED');

  Logger.log('========== ALL RESERVATION TESTS PASSED ==========');

  const result = {
    success: true,
    campaignCode: campaignCode,
    testRunId: testRunId,
    firstUsageID: reservation.UsageID,
    secondUsageID: secondReservation.UsageID,
    totalTests: 7
  };

  Logger.log(JSON.stringify(result, null, 2));

  return result;
}


function testDynamicPricingWithDiscountCampaign() {

  const campaignCode = 'TEST_RESERVE_01';

  const campaign = getDiscountCampaign(campaignCode);

  if (!campaign) {
    throw new Error('کمپین آزمایشی پیدا نشد.');
  }

  const testFare = 300000;

  const validation = validateDiscountCampaign(
    campaign,
    {
      now: new Date(campaign.StartAt),
      OriginalFare: testFare,
      CurrencyCode: 'IRR',
      RegionID: 'TEST_REGION_001',
      ServiceType: '',
      TripType: '',
      PassengerID: ''
    }
  );

  if (!validation.valid) {
    throw new Error(
      'اعتبارسنجی کمپین ناموفق بود: ' +
      validation.errors.join(' ')
    );
  }

  const discount = calculateDiscountAmount(
    campaign,
    testFare
  );

  const expectedDiscount = 30000;
  const expectedFinalFare = 270000;

  if (
    discount.DiscountAmount !== expectedDiscount ||
    discount.FinalFare !== expectedFinalFare
  ) {
    throw new Error('نتیجه محاسبه تخفیف با مقدار مورد انتظار برابر نیست.');
  }

  const result = {
    success: true,
    campaignCode: campaignCode,
    originalFare: testFare,
    discountAmount: discount.DiscountAmount,
    finalFare: discount.FinalFare,
    currency: discount.CurrencyCode,
    validation: validation
  };

  Logger.log(JSON.stringify(result, null, 2));

  return result;
}


function testDynamicPricingWithCampaignEndToEnd_() {
  tripV1_testExecutionBlocked_();

  const passengerId =
    'TEST_PASSENGER_6fd71315-d299-40e2-a62d-ceb23b7fd136';

  const regionId = 'TEST_REGION_001';

  // 1. ایجاد سفر آزمایشی جدید
  const tripResult = createTripRequest(
    {
      passengerId: passengerId,
      regionId: regionId,
      tripType: 'ONE_WAY',
      paymentMethod: 'CASH',

      originTitle: 'مبدأ آزمون تخفیف کمپینی',
      originAddress: 'آدرس آزمایشی مبدأ',
      originLatitude: 29.5918,
      originLongitude: 52.5837,

      destinationTitle: 'مقصد آزمون تخفیف کمپینی',
      destinationAddress: 'آدرس آزمایشی مقصد',
      destinationLatitude: 29.6018,
      destinationLongitude: 52.5937
    },
    passengerId
  );

  const tripId = tripResult.tripId || tripResult.TripID;

  if (!tripId) {
    throw new Error(
      'سفر آزمایشی ایجاد شد اما شناسه آن دریافت نشد.'
    );
  }

  // 2. محاسبه قیمت پویا با کمپین تخفیف
  const quote = calculateDynamicTripFareQuote({

    tripId: tripId,

    discountCampaignCode: 'TEST_RESERVE_01',

    // مقادیر مسافت و زمان برای سفر آزمایشی
    distanceMeters: 5200,
    durationMinutes: 18,

    stopCount: 0,
    cargoUnits: 1,

    isPeakHour: false,
    isNight: false,
    isRaining: false,
    trafficLevel: 0,
    hasCargo: false

  });

  // 3. کنترل نتیجه
  if (!quote.success) {
    throw new Error('صدور پیش‌فاکتور ناموفق بود.');
  }

  if (quote.discountSource !== 'CAMPAIGN') {
    throw new Error('تخفیف کمپینی اعمال نشده است.');
  }

  if (
    !quote.appliedCampaign ||
    quote.appliedCampaign.campaignCode !== 'TEST_RESERVE_01'
  ) {
    throw new Error('اطلاعات کمپین در خروجی صحیح نیست.');
  }

  const expectedTotal =
    quote.baseSubtotalRial +
    quote.components
      .filter(item =>
        item.code !== 'BASE_FARE' &&
        item.code !== 'DISTANCE' &&
        item.code !== 'DURATION' &&
        item.code !== 'STOPS'
      )
      .reduce((sum, item) => sum + item.amount, 0);

  if (expectedTotal !== quote.estimatedFareRial) {
    throw new Error('مجموع اجزای کرایه صحیح نیست.');
  }

  const output = {
    success: true,
    tripId: tripId,
    quoteId: quote.quoteId,

    originalFareRial:
      quote.estimatedFareRial + quote.discountRial,

    discountRial: quote.discountRial,

    finalFareRial:
      quote.estimatedFareRial,

    discountSource:
      quote.discountSource,

    appliedCampaign:
      quote.appliedCampaign,

    breakdownTotalRial:
      quote.breakdownTotalRial,

    expectedTotalRial:
      expectedTotal
  };

  Logger.log(JSON.stringify(output, null, 2));

  return output;
}


/**
 * بازیابی Snapshot قیمت‌گذاری بر اساس QuoteID
 * این تابع فقط اطلاعات را می‌خواند و هیچ داده‌ای را تغییر نمی‌دهد.
 */
function getTripPricingQuoteSnapshot_(quoteId) {
  if (!quoteId) {
    throw new Error('شناسه QuoteID برای بازیابی Snapshot الزامی است.');
  }

  const sheet = initializeTripPricingSnapshotSheet_();
  const headers = TRIP_PRICING_SNAPSHOT_CONFIG.HEADERS;

  const lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    throw new Error('هیچ Snapshot قیمت‌گذاری ثبت نشده است.');
  }

  const quoteIdColumn = headers.indexOf('QuoteID') + 1;

  if (quoteIdColumn <= 0) {
    throw new Error('ستون QuoteID در شیت Snapshot وجود ندارد.');
  }

  const quoteIds = sheet
    .getRange(2, quoteIdColumn, lastRow - 1, 1)
    .getValues()
    .flat()
    .map(String);

  const index = quoteIds.indexOf(String(quoteId));

  if (index < 0) {
    throw new Error('Snapshot مربوط به این QuoteID پیدا نشد.');
  }

  const rowNumber = index + 2;

  const values = sheet
    .getRange(rowNumber, 1, 1, headers.length)
    .getValues()[0];

  const record = {};

  headers.forEach((header, i) => {
    record[header] = values[i];
  });

  const parseJSON = (value, fieldName) => {
    if (value === '' || value === null || value === undefined) {
      return null;
    }

    try {
      return JSON.parse(value);
    } catch (error) {
      throw new Error(
        'ساختار JSON ستون ' + fieldName + ' معتبر نیست.'
      );
    }
  };

  record.InputSnapshot = parseJSON(
    record.InputSnapshotJSON,
    'InputSnapshotJSON'
  );

  record.PolicySnapshot = parseJSON(
    record.PolicySnapshotJSON,
    'PolicySnapshotJSON'
  );

  record.DynamicRulesSnapshot = parseJSON(
    record.DynamicRulesSnapshotJSON,
    'DynamicRulesSnapshotJSON'
  );

  record.AppliedFactorsSnapshot = parseJSON(
    record.AppliedFactorsSnapshotJSON,
    'AppliedFactorsSnapshotJSON'
  );

  record.ComponentsSnapshot = parseJSON(
    record.ComponentsSnapshotJSON,
    'ComponentsSnapshotJSON'
  );

  return {
    success: true,
    snapshot: record
  };
}


function markDiscountUsageInProgressInternal_(usageId) {
  if (!usageId) {
    throw new Error('شناسه رزرو تخفیف الزامی است.');
  }

  const sheet = getDiscountSheet_(DISCOUNT_CONFIG.USAGE_SHEET);
  const records = getDiscountUsageRecords_();

  const item = records.find(function (record) {
    return String(record.data.UsageID) === String(usageId);
  });

  if (!item) {
    throw new Error('رزرو تخفیف موردنظر پیدا نشد.');
  }

  const status = String(item.data.UsageStatus || '');

  if (status === 'IN_PROGRESS') {
    return {
      success: true,
      UsageID: usageId,
      UsageStatus: 'IN_PROGRESS',
      alreadyInProgress: true
    };
  }

  if (status !== 'RESERVED') {
    throw new Error(
      'فقط رزرو با وضعیت RESERVED قابل انتقال به IN_PROGRESS است.'
    );
  }

  updateDiscountUsageRow_(sheet, item.rowNumber, {
    UsageStatus: 'IN_PROGRESS'
  });

  SpreadsheetApp.flush();

  return {
    success: true,
    UsageID: usageId,
    UsageStatus: 'IN_PROGRESS'
  };
}



/**
 * رزرو تخفیف بدون گرفتن ScriptLock مستقل.
 * فقط از داخل توابعی فراخوانی شود که از قبل قفل گرفته‌اند.
 */



/**
 * هماهنگ‌سازی مبلغ رزرو تخفیف با مبلغ قطعی پیش‌فاکتور
 * این تابع قفل مستقل نمی‌گیرد.
 */
function updateDiscountUsageAmountsInternal_(usageId, quoteId, amounts) {
  if (!usageId || !quoteId || !amounts) {
    throw new Error('اطلاعات اصلاح مبلغ رزرو ناقص است.');
  }

  const sheet = getDiscountSheet_(DISCOUNT_CONFIG.USAGE_SHEET);
  const records = getDiscountUsageRecords_();

  const item = records.find(function (record) {
    return String(record.data.UsageID) === String(usageId);
  });

  if (!item) {
    throw new Error('رزرو تخفیف برای اصلاح مبلغ پیدا نشد.');
  }

  if (String(item.data.QuoteID) !== String(quoteId)) {
    throw new Error('شناسه پیش‌فاکتور با رزرو تخفیف مطابقت ندارد.');
  }

  if (String(item.data.UsageStatus) !== 'RESERVED') {
    throw new Error('فقط رزرو RESERVED قابل اصلاح مبلغ است.');
  }

  const originalFare = Number(amounts.OriginalFare);
  const discountAmount = Number(amounts.DiscountAmount);
  const finalFare = Number(amounts.FinalFare);

  if (
    !Number.isSafeInteger(originalFare) ||
    !Number.isSafeInteger(discountAmount) ||
    !Number.isSafeInteger(finalFare) ||
    originalFare < 0 ||
    discountAmount < 0 ||
    finalFare < 0 ||
    discountAmount > originalFare ||
    originalFare - discountAmount !== finalFare
  ) {
    throw new Error('مبالغ نهایی رزرو تخفیف معتبر نیستند.');
  }

  updateDiscountUsageRow_(sheet, item.rowNumber, {
    OriginalFare: originalFare,
    DiscountAmount: discountAmount,
    FinalFare: finalFare
  });

  SpreadsheetApp.flush();

  return {
    success: true,
    UsageID: usageId,
    QuoteID: quoteId,
    OriginalFare: originalFare,
    DiscountAmount: discountAmount,
    FinalFare: finalFare
  };
}


/**
 * تست انتقال رزرو تخفیف به IN_PROGRESS
 * و قطعی‌سازی پس از انتقال
 */
function testDiscountInProgressTransition() {

  Logger.log('========== DISCOUNT IN_PROGRESS TEST ==========');

  const suffix = Utilities.getUuid()
    .replace(/-/g, '')
    .substring(0, 10)
    .toUpperCase();

  const campaignCode = 'TEST_PROGRESS_' + suffix;
  const tripId = 'TEST_PROGRESS_TRIP_' + suffix;
  const passengerId = 'TEST_PROGRESS_PASSENGER_' + suffix;

  const now = new Date();

  // 1. ایجاد کمپین آزمایشی
  const campaign = createDiscountCampaign(
    {
      CampaignCode: campaignCode,
      CampaignTitle: 'آزمون انتقال تخفیف به سفر',
      DiscountType: 'PERCENTAGE',
      DiscountValue: 1000,
      CurrencyCode: 'IRR',
      MaxDiscountAmount: 50000,
      MinTripFare: 100000,
      RegionID: 'TEST_REGION_001',
      MaxTotalUsage: 1,
      MaxUsagePerPassenger: 1,
      StartAt: new Date(now.getTime() - 60000),
      EndAt: new Date(now.getTime() + 86400000),
      Status: 'ACTIVE'
    },
    'SYSTEM_TEST'
  );

  // 2. رزرو تخفیف
  const reservation = reserveDiscountUsage({
    CampaignCode: campaign.CampaignCode,
    TripID: tripId,
    QuoteID: 'TEST_PROGRESS_QUOTE_' + suffix,
    PassengerID: passengerId,
    RegionID: 'TEST_REGION_001',
    OriginalFare: 300000,
    CurrencyCode: 'IRR',
    ReservationMinutes: 60
  });

  if (reservation.UsageStatus !== 'RESERVED') {
    throw new Error('رزرو اولیه تخفیف ناموفق بود.');
  }

  Logger.log('TEST 1 RESERVED: PASSED');

  // 3. انتقال رزرو به IN_PROGRESS
  const transition = setDiscountUsageInProgressForTrip_(
    tripId
  );

  if (
    !transition.success ||
    transition.updatedCount !== 1
  ) {
    throw new Error(
      'انتقال رزرو به IN_PROGRESS ناموفق بود.'
    );
  }

  Logger.log('TEST 2 IN_PROGRESS TRANSITION: PASSED');

  // 4. بررسی وضعیت ذخیره‌شده در شیت
  const records = getDiscountUsageRecords_();

  const usage = records.find(item =>
    String(item.data.UsageID) ===
    String(reservation.UsageID)
  );

  if (
    !usage ||
    String(usage.data.UsageStatus).toUpperCase() !==
    'IN_PROGRESS'
  ) {
    throw new Error(
      'وضعیت IN_PROGRESS در شیت ذخیره نشده است.'
    );
  }

  Logger.log('TEST 3 PERSISTED STATUS: PASSED');

  // 5. آزمون انتقال تکراری
  const repeated = setDiscountUsageInProgressForTrip_(
    tripId
  );

  if (
    !repeated.success ||
    repeated.updatedCount !== 0 ||
    repeated.alreadyInProgressCount !== 1
  ) {
    throw new Error(
      'انتقال تکراری به IN_PROGRESS به‌درستی مدیریت نشد.'
    );
  }

  Logger.log('TEST 4 IDEMPOTENT TRANSITION: PASSED');

  // 6. قطعی‌سازی تخفیف پس از IN_PROGRESS
  const redeemed = redeemDiscountUsage(
    reservation.UsageID
  );

  if (
    !redeemed.success ||
    redeemed.UsageStatus !== 'REDEEMED'
  ) {
    throw new Error(
      'قطعی‌سازی تخفیف پس از شروع سفر ناموفق بود.'
    );
  }

  Logger.log('TEST 5 REDEEM AFTER IN_PROGRESS: PASSED');

  Logger.log('========== ALL IN_PROGRESS TESTS PASSED ==========');

  return {
    success: true,
    campaignCode: campaignCode,
    tripId: tripId,
    usageId: reservation.UsageID,
    totalTests: 5
  };
}


/**
 * محاسبه کرایه نهایی بر اساس اطلاعات واقعی سفر
 *
 * CalculationType = FINAL_ACTUAL
 *
 * ویژگی‌ها:
 * - استفاده از Snapshot سیاست اولیه سفر
 * - استفاده از قوانین پویای ثبت‌شده در Snapshot
 * - محاسبه بر اساس مسافت و زمان واقعی
 * - محاسبه تخفیف کمپین بر اساس نسخه ذخیره‌شده کمپین
 * - جلوگیری از ثبت چندباره محاسبه نهایی
 * - ثبت ریزمحاسبات
 * - به‌روزرسانی FinalFareRial
 * - قطعی‌سازی تخفیف پس از ثبت موفق کرایه
 */
function calculateFinalTripFare(payload) {

  if (!payload || !payload.tripId) {
    throw new Error('شناسه سفر الزامی است.');
  }

  const lock = LockService.getScriptLock();

  lock.waitLock(30000);

  try {

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    initializeTripPricingDatabase();

    const tripResult = tripOfferGetTrip_(payload.tripId);

    const trip = tripResult.trip;
    const tripSheet = tripResult.sheet;

    const tripStatus = String(
      trip.TripStatus || ''
    ).trim().toUpperCase();

    if (tripStatus !== 'COMPLETED') {
      throw new Error(
        'محاسبه کرایه نهایی فقط برای سفر تکمیل‌شده مجاز است.'
      );
    }

    const actualDistance = Number(
      trip.ActualDistanceMeters
    );

    let actualDuration = getTripActualDurationMinutes_(trip);

    if (
      !Number.isFinite(actualDistance) ||
      actualDistance <= 0 ||
      actualDistance > 1000000
    ) {
      throw new Error('مسافت واقعی سفر معتبر نیست.');
    }

    if (
      !Number.isFinite(actualDuration) ||
      actualDuration <= 0 ||
      actualDuration > 1440
    ) {
      throw new Error('مدت واقعی سفر معتبر نیست.');
    }

    const roundRial = function (value) {

      const number = Number(value);

      if (!Number.isFinite(number)) {
        throw new Error('مبلغ محاسباتی معتبر نیست.');
      }

      const rounded = Math.round(number);

      if (!Number.isSafeInteger(rounded)) {
        throw new Error('مبلغ خارج از محدوده مجاز است.');
      }

      return rounded;
    };

    const parseJSON = function (value, fallback) {

      if (value === null || value === undefined || value === '') {
        return fallback;
      }

      try {
        return JSON.parse(value);
      } catch (error) {
        throw new Error(
          'اطلاعات Snapshot قابل بازیابی نیست: ' +
          error.message
        );
      }
    };

    // ------------------------------------------------
    // 1. دریافت Snapshotها
    // ------------------------------------------------

    const snapshotSheet =
      initializeTripPricingSnapshotSheet_();

    const snapshotValues =
      snapshotSheet.getDataRange().getValues();

    const snapshotHeaders =
      snapshotValues[0].map(h => String(h).trim());

    const snapshotRows = snapshotValues
      .slice(1)
      .map(row => {

        const obj = {};

        snapshotHeaders.forEach((header, index) => {
          obj[header] = row[index];
        });

        return obj;
      })
      .filter(row =>
        String(row.TripID) === String(payload.tripId)
      );

    // ------------------------------------------------
    // 2. بررسی محاسبه نهایی قبلی
    // ------------------------------------------------

    const existingFinalSnapshots = snapshotRows.filter(
      row =>
        String(row.CalculationType).toUpperCase() ===
        'FINAL_ACTUAL'
    );

    if (existingFinalSnapshots.length > 1) {
      throw new Error(
        'برای این سفر بیش از یک Snapshot نهایی وجود دارد؛ بررسی مالی لازم است.'
      );
    }

    let finalSnapshot;
    let quoteId;
    let finalFare;
    let components;
    let alreadyCalculated = false;

    if (existingFinalSnapshots.length === 1) {

      finalSnapshot = existingFinalSnapshots[0];

      quoteId = String(finalSnapshot.QuoteID);

      finalFare = Number(finalSnapshot.FinalFareRial);

      components = parseJSON(
        finalSnapshot.ComponentsSnapshotJSON,
        []
      );

      const savedFinalInputs = parseJSON(
        finalSnapshot.InputSnapshotJSON,
        {}
      );

      const savedDuration = Number(
        savedFinalInputs.actualDurationMinutes
      );

      if (
        Number.isFinite(savedDuration) &&
        savedDuration > 0 &&
        savedDuration <= 1440
      ) {
        actualDuration = savedDuration;
      }

      alreadyCalculated = true;

      if (
        !Number.isSafeInteger(finalFare) ||
        finalFare < 0 ||
        !Array.isArray(components)
      ) {
        throw new Error(
          'Snapshot نهایی قبلی دارای اطلاعات ناقص است.'
        );
      }

    } else {

      // ----------------------------------------------
      // 3. پیدا کردن Snapshot پیش‌فاکتور اولیه
      // ----------------------------------------------

      const sourceSnapshots = snapshotRows.filter(row => {

        const type = String(
          row.CalculationType || ''
        ).toUpperCase();

        return [
          'DYNAMIC_QUOTE',
          'STANDARD_QUOTE'
        ].includes(type);
      });

      if (sourceSnapshots.length === 0) {
        throw new Error(
          'Snapshot اولیه قیمت‌گذاری برای این سفر پیدا نشد.'
        );
      }

      sourceSnapshots.sort((a, b) => {

        return new Date(b.CreatedAt).getTime() -
          new Date(a.CreatedAt).getTime();

      });

      const sourceSnapshot = sourceSnapshots[0];

      const policy = parseJSON(
        sourceSnapshot.PolicySnapshotJSON,
        null
      );

      const rules = parseJSON(
        sourceSnapshot.DynamicRulesSnapshotJSON,
        []
      );

      const inputs = parseJSON(
        sourceSnapshot.InputSnapshotJSON,
        null
      );

      if (
        !policy ||
        !policy.PolicyID ||
        !inputs ||
        !Array.isArray(rules)
      ) {
        throw new Error(
          'اطلاعات سیاست، قوانین یا ورودی Snapshot اولیه ناقص است.'
        );
      }

      // ----------------------------------------------
      // 4. بازیابی ورودی‌های قیمت‌گذاری
      // ----------------------------------------------

      const distanceKm = actualDistance / 1000;

      const stopCount = Number(
        inputs.stopCount || 0
      );

      const cargoUnits = Number(
        inputs.cargoUnits || 1
      );

      const conditions = {
        PEAK_HOUR: inputs.isPeakHour === true,
        NIGHT: inputs.isNight === true,
        RAIN: inputs.isRaining === true,
        TRAFFIC: Number(inputs.trafficLevel || 0) >= 1,
        CARGO: inputs.hasCargo === true
      };

      if (
        !Number.isInteger(stopCount) ||
        stopCount < 0 ||
        stopCount > 50
      ) {
        throw new Error('تعداد توقف‌های Snapshot معتبر نیست.');
      }

      if (
        !Number.isFinite(cargoUnits) ||
        cargoUnits <= 0 ||
        cargoUnits > 100
      ) {
        throw new Error('تعداد واحد بار معتبر نیست.');
      }

      // ----------------------------------------------
      // 5. بازیابی سیاست پایه
      // ----------------------------------------------

      const baseFare = roundRial(policy.BaseFareRial);
      const perKm = roundRial(policy.PricePerKmRial);
      const perMinute = roundRial(policy.PricePerMinuteRial);
      const minimumFare = roundRial(policy.MinimumFareRial);
      const stopFee = roundRial(policy.StopFeeRial);
      const roundingUnit = roundRial(policy.RoundingUnitRial);

      const multipliers = policy.VehicleMultipliersJSON
        ? parseJSON(policy.VehicleMultipliersJSON, {})
        : {};

      const vehicleMultiplier = Number(
        multipliers[String(trip.VehicleTypeID)] || 1
      );

      if (
        roundingUnit <= 0 ||
        vehicleMultiplier <= 0 ||
        [
          baseFare,
          perKm,
          perMinute,
          minimumFare,
          stopFee,
          vehicleMultiplier
        ].some(value =>
          !Number.isFinite(value) || value < 0
        )
      ) {
        throw new Error(
          'اطلاعات سیاست قیمت‌گذاری Snapshot معتبر نیست.'
        );
      }

      // ----------------------------------------------
      // 6. محاسبه اجزای پایه
      // ----------------------------------------------

      components = [

        {
          code: 'BASE_FARE',
          title: 'کرایه پایه',
          quantity: 1,
          unitPrice: baseFare,
          amount: baseFare
        },

        {
          code: 'DISTANCE',
          title: 'هزینه مسافت واقعی',
          quantity: distanceKm,
          unitPrice: perKm,
          amount: roundRial(distanceKm * perKm)
        },

        {
          code: 'DURATION',
          title: 'هزینه مدت واقعی سفر',
          quantity: actualDuration,
          unitPrice: perMinute,
          amount: roundRial(actualDuration * perMinute)
        },

        {
          code: 'STOPS',
          title: 'هزینه توقف‌ها',
          quantity: stopCount,
          unitPrice: stopFee,
          amount: roundRial(stopCount * stopFee)
        }
      ];

      const rawSubtotal = components.reduce(
        (sum, item) => sum + item.amount,
        0
      );

      const afterVehicle = roundRial(
        rawSubtotal * vehicleMultiplier
      );

      components.push({
        code: 'VEHICLE_MULTIPLIER',
        title: 'تعدیل نوع وسیله',
        quantity: vehicleMultiplier,
        unitPrice: rawSubtotal,
        amount: afterVehicle - rawSubtotal
      });

      // ----------------------------------------------
      // 7. اعمال عوامل قیمت‌گذاری پویا
      // ----------------------------------------------

      let dynamicAmount = afterVehicle;

      let dynamicMultiplier = 1;
      let dynamicFixedAmount = 0;

      const appliedFactors = [];

      rules.forEach(rule => {

        const code = String(
          rule.FactorCode || ''
        ).toUpperCase();

        if (!conditions[code]) return;

        const value = Number(rule.FactorValue);

        const factorType = String(
          rule.FactorType || ''
        ).toUpperCase();

        if (!Number.isFinite(value) || value < 0) {
          throw new Error(
            'قانون قیمت‌گذاری نامعتبر است: ' + code
          );
        }

        if (factorType === 'MULTIPLIER') {

          if (value <= 0) {
            throw new Error(
              'ضریب قیمت‌گذاری باید مثبت باشد.'
            );
          }

          const previous = dynamicAmount;

          dynamicAmount = roundRial(
            dynamicAmount * value
          );

          dynamicMultiplier *= value;

          components.push({
            code: code,
            title: rule.FactorTitle || code,
            quantity: value,
            unitPrice: previous,
            amount: dynamicAmount - previous
          });

          appliedFactors.push({
            code: code,
            title: rule.FactorTitle || code,
            type: factorType,
            value: value,
            ruleId: rule.RuleID,
            version: rule.Version
          });

        } else if (factorType === 'FIXED') {

          const quantity = code === 'CARGO'
            ? cargoUnits
            : 1;

          const amount = roundRial(
            value * quantity
          );

          dynamicFixedAmount += amount;

          components.push({
            code: code,
            title: rule.FactorTitle || code,
            quantity: quantity,
            unitPrice: value,
            amount: amount
          });

          appliedFactors.push({
            code: code,
            title: rule.FactorTitle || code,
            type: factorType,
            value: value,
            quantity: quantity,
            amount: amount,
            ruleId: rule.RuleID,
            version: rule.Version
          });

        } else {

          throw new Error(
            'نوع قانون پویا نامعتبر است: ' + code
          );
        }
      });

      const beforeMinimum =
        dynamicAmount + dynamicFixedAmount;

      const beforeDiscount = Math.max(
        minimumFare,
        beforeMinimum
      );

      components.push({
        code: 'MINIMUM_FARE_ADJUSTMENT',
        title: 'تعدیل حداقل کرایه',
        quantity: 1,
        unitPrice: 1,
        amount: beforeDiscount - beforeMinimum
      });

      // ----------------------------------------------
      // 8. بازیابی رزرو تخفیف
      // ----------------------------------------------

      const usageRecords = getDiscountUsageRecords_();

      const activeUsages = usageRecords.filter(item => {

        const usage = item.data;

        const status = String(
          usage.UsageStatus || ''
        ).toUpperCase();

        return (
          String(usage.TripID) === String(payload.tripId) &&
          [
            'RESERVED',
            'IN_PROGRESS',
            'REDEEMED'
          ].includes(status)
        );
      });

      if (activeUsages.length > 1) {
        throw new Error(
          'برای این سفر چند رزرو فعال تخفیف پیدا شده است.'
        );
      }

      let appliedDiscount = 0;
      let discountSource = 'NONE';
      let campaignSnapshot = null;
      let usageId = '';

      const discountEnabled =
        policy.DiscountEnabled === true ||
        String(policy.DiscountEnabled).toUpperCase() === 'TRUE';

      const maximumAllowedDiscount = Math.max(
        0,
        beforeDiscount - minimumFare
      );

      if (activeUsages.length === 1) {

        const usage = activeUsages[0].data;

        usageId = String(usage.UsageID);

        if (!discountEnabled) {
          throw new Error(
            'در Snapshot سیاست اولیه، تخفیف غیرفعال بوده است.'
          );
        }

        campaignSnapshot = usage.CampaignSnapshotJSON
          ? parseJSON(usage.CampaignSnapshotJSON, null)
          : getDiscountCampaign(usage.CampaignCode);

        if (!campaignSnapshot) {
          throw new Error(
            'نسخه کمپین تخفیف قابل بازیابی نیست.'
          );
        }

        const minimumCampaignFare = Number(
          campaignSnapshot.MinTripFare || 0
        );

        if (
          minimumCampaignFare > 0 &&
          beforeDiscount < minimumCampaignFare
        ) {
          throw new Error(
            'کرایه واقعی از حداقل مبلغ مجاز کمپین کمتر است؛ بررسی مالی لازم است.'
          );
        }

        const campaignCalculation =
          calculateDiscountAmount(
            campaignSnapshot,
            beforeDiscount
          );

        appliedDiscount = Math.min(
          campaignCalculation.DiscountAmount,
          maximumAllowedDiscount
        );

        discountSource = 'CAMPAIGN';

      } else if (
        String(inputs.discountSource || '').toUpperCase() === 'CAMPAIGN'
      ) {

        throw new Error(
          'در Snapshot تخفیف کمپینی ثبت شده اما رزرو معتبر آن پیدا نشد.'
        );

      } else if (
        String(inputs.discountSource || '').toUpperCase() === 'MANUAL'
      ) {

        if (!discountEnabled) {
          throw new Error(
            'تخفیف دستی در سیاست اولیه مجاز نبوده است.'
          );
        }

        appliedDiscount = Math.min(
          roundRial(inputs.requestedDiscountRial || 0),
          maximumAllowedDiscount
        );

        discountSource = appliedDiscount > 0
          ? 'MANUAL'
          : 'NONE';
      }

      // ----------------------------------------------
      // 9. محاسبه مبلغ نهایی و گرد کردن
      // ----------------------------------------------

      components.push({
        code: discountSource === 'CAMPAIGN'
          ? 'DISCOUNT_CAMPAIGN'
          : 'DISCOUNT',
        title: discountSource === 'CAMPAIGN'
          ? 'تخفیف کمپین'
          : 'تخفیف',
        quantity: 1,
        unitPrice: -appliedDiscount,
        amount: -appliedDiscount
      });

      const beforeRounding =
        beforeDiscount - appliedDiscount;

      const roundedFare = roundRial(
        tripPricingRound_(
          beforeRounding,
          roundingUnit
        )
      );

      finalFare = Math.max(
        minimumFare,
        roundedFare
      );

      components.push({
        code: 'ROUNDING',
        title: 'تعدیل گرد کردن مبلغ',
        quantity: 1,
        unitPrice: 1,
        amount: finalFare - beforeRounding
      });

      // ----------------------------------------------
      // 10. کنترل مجموع اجزا
      // ----------------------------------------------

      const componentsTotal = components.reduce(
        (sum, item) => sum + item.amount,
        0
      );

      if (componentsTotal !== finalFare) {
        throw new Error(
          'مجموع ریزمحاسبات با کرایه نهایی برابر نیست.'
        );
      }

      quoteId = Utilities.getUuid();

      const now = new Date();

      // ----------------------------------------------
      // 11. ثبت Snapshot نهایی
      // ----------------------------------------------

      const snapshotResult = saveTripPricingQuoteSnapshot_({

        quoteId: quoteId,

        tripId: payload.tripId,

        regionId: trip.RegionID,

        calculationType: 'FINAL_ACTUAL',

        currencyCode: 'IRR',

        policy: policy,

        rules: rules,

        inputs: Object.assign({}, inputs, {

          sourceQuoteId: sourceSnapshot.QuoteID,

          actualDistanceMeters: actualDistance,

          actualDistanceKm: distanceKm,

          actualDurationMinutes: actualDuration,

          finalCalculationAt: now.toISOString(),

          discountUsageId: usageId,

          discountSource: discountSource,

          appliedCampaignSnapshot: campaignSnapshot
        }),

        appliedFactors: appliedFactors,

        components: components,

        baseSubtotalRial: rawSubtotal,

        afterVehicleMultiplierRial: afterVehicle,

        dynamicMultiplier: dynamicMultiplier,

        dynamicFixedAmountRial: dynamicFixedAmount,

        beforeDiscountRial: beforeDiscount,

        requestedDiscountRial: appliedDiscount,

        appliedDiscountRial: appliedDiscount,

        finalFareRial: finalFare,

        createdAt: now,

        createdBy: payload.createdBy || 'SYSTEM'
      });

      Logger.log(
        'FINAL SNAPSHOT: ' +
        JSON.stringify(snapshotResult)
      );
    }

    // ------------------------------------------------
    // 12. ثبت ریزمحاسبات نهایی
    // ------------------------------------------------

    const breakdownSheet = ss.getSheetByName(
      TRIP_PRICING_CONFIG.BREAKDOWN_SHEET
    );

    if (!breakdownSheet) {
      throw new Error(
        'شیت TripFareBreakdowns پیدا نشد.'
      );
    }

    const breakdownHeaders = breakdownSheet.getRange(
      1,
      1,
      1,
      breakdownSheet.getLastColumn()
    ).getValues()[0].map(h => String(h).trim());

    const quoteColumn =
      breakdownHeaders.indexOf('QuoteID');

    if (quoteColumn < 0) {
      throw new Error(
        'ستون QuoteID در شیت ریزمحاسبات وجود ندارد.'
      );
    }

    const breakdownValues =
      breakdownSheet.getDataRange().getValues();

    const existingBreakdowns = breakdownValues
      .slice(1)
      .filter(row =>
        String(row[quoteColumn]) === String(quoteId)
      );

    const expectedComponents = components.filter(
      item => item.amount !== 0
    );

    if (existingBreakdowns.length === 0) {

      const rows = expectedComponents.map(component => {

        const record = {
          BreakdownID: Utilities.getUuid(),
          TripID: payload.tripId,
          FareComponent: component.code,
          ComponentTitle: component.title,
          CalculationType: 'FINAL_ACTUAL',
          Quantity: component.quantity,
          UnitPriceRial: roundRial(component.unitPrice),
          AmountRial: roundRial(component.amount),
          IsRefundable: false,
          CreatedAt: new Date(),
          QuoteID: quoteId,
          PolicyID: alreadyCalculated
            ? finalSnapshot.PolicyID
            : trip.PricingPolicyID,
          PolicyVersion: alreadyCalculated
            ? finalSnapshot.PolicyVersion
            : trip.PricingPolicyVersion
        };

        return breakdownHeaders.map(header =>
          Object.prototype.hasOwnProperty.call(record, header)
            ? record[header]
            : ''
        );
      });

      if (rows.length > 0) {

        breakdownSheet.getRange(
          breakdownSheet.getLastRow() + 1,
          1,
          rows.length,
          breakdownHeaders.length
        ).setValues(rows);
      }

    } else if (
      existingBreakdowns.length !== expectedComponents.length
    ) {

      throw new Error(
        'ریزمحاسبات قبلی ناقص است؛ ثبت خودکار مجدد متوقف شد.'
      );
    }

    SpreadsheetApp.flush();

    // ------------------------------------------------
    // 13. به‌روزرسانی کرایه نهایی سفر
    // ------------------------------------------------

    const tripHeaders = tripSheet.getRange(
      1,
      1,
      1,
      tripSheet.getLastColumn()
    ).getValues()[0].map(h => String(h).trim());

    const finalFareColumn =
      tripHeaders.indexOf('FinalFareRial') + 1;

    const updatedAtColumn =
      tripHeaders.indexOf('UpdatedAt') + 1;

    if (finalFareColumn <= 0) {
      throw new Error(
        'ستون FinalFareRial در شیت Trips موجود نیست.'
      );
    }

    tripSheet.getRange(
      trip._row,
      finalFareColumn
    ).setValue(finalFare);

    if (updatedAtColumn > 0) {
      tripSheet.getRange(
        trip._row,
        updatedAtColumn
      ).setValue(new Date());
    }

    SpreadsheetApp.flush();

    // ------------------------------------------------
    // 14. قطعی‌سازی تخفیف پس از ثبت کرایه
    // ------------------------------------------------

    let redemption = null;

    const usageRecordsAfterSave =
      getDiscountUsageRecords_();

    const usageToRedeem = usageRecordsAfterSave.find(item =>
      String(item.data.TripID) === String(payload.tripId) &&
      ['RESERVED', 'IN_PROGRESS', 'REDEEMED'].includes(
        String(item.data.UsageStatus || '').toUpperCase()
      )
    );

    if (usageToRedeem) {

      // تابع داخلی استفاده می‌شود تا قفل تو در تو ایجاد نشود.
      redemption = redeemDiscountUsageInternal_(
        usageToRedeem.data.UsageID
      );
    }

    // ------------------------------------------------
    // 15. خروجی
    // ------------------------------------------------

    return {

      success: true,

      alreadyCalculated: alreadyCalculated,

      tripId: payload.tripId,

      quoteId: quoteId,

      calculationType: 'FINAL_ACTUAL',

      actualDistanceMeters: actualDistance,

      actualDistanceKm: actualDistance / 1000,

      actualDurationMinutes: actualDuration,

      finalFareRial: finalFare,

      currency: 'ریال',

      components: components,

      discountRedemption: redemption
    };

  } finally {

    if (lock.hasLock()) {
      lock.releaseLock();
    }
  }
}


function getTripActualDurationMinutes_(trip) {
  if (!trip || !trip.StartedAt || !trip.CompletedAt) {
    throw new Error(
      'زمان شروع یا پایان سفر برای محاسبه مدت واقعی موجود نیست.'
    );
  }

  const startedAt = new Date(trip.StartedAt);
  const completedAt = new Date(trip.CompletedAt);

  const startTime = startedAt.getTime();
  const endTime = completedAt.getTime();

  if (
    !Number.isFinite(startTime) ||
    !Number.isFinite(endTime) ||
    endTime <= startTime
  ) {
    throw new Error(
      'زمان شروع و پایان سفر معتبر نیست.'
    );
  }

  const durationMinutes = (endTime - startTime) / 60000;

  if (
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0 ||
    durationMinutes > 1440
  ) {
    throw new Error(
      'مدت واقعی سفر خارج از محدوده مجاز است.'
    );
  }

  return durationMinutes;
}


function testCalculateFinalTripFare() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Trips');

  if (!sheet) {
    throw new Error('شیت Trips پیدا نشد.');
  }

  const data = sheet.getDataRange().getValues();

  if (data.length < 2) {
    throw new Error('هیچ سفری در شیت Trips ثبت نشده است.');
  }

  const headers = data[0].map(h => String(h).trim());

  const tripIdCol = headers.indexOf('TripID');
  const statusCol = headers.indexOf('TripStatus');
  const updatedCol = headers.indexOf('UpdatedAt');

  if (tripIdCol === -1 || statusCol === -1) {
    throw new Error(
      'ستون‌های موردنیاز پیدا نشدند. ستون‌های موجود: ' +
      headers.join(' | ')
    );
  }

  const completedTrips = [];

  for (let i = 1; i < data.length; i++) {
    const status = String(data[i][statusCol]).trim().toUpperCase();
    const tripId = String(data[i][tripIdCol] || '').trim();

    if (status === 'COMPLETED' && tripId) {
      completedTrips.push({
        tripId: tripId,
        updatedAt: updatedCol >= 0 ? data[i][updatedCol] : ''
      });
    }
  }

  if (completedTrips.length === 0) {
    throw new Error('هیچ سفر تکمیل‌شده‌ای با وضعیت COMPLETED پیدا نشد.');
  }

  completedTrips.sort((a, b) => {
    return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0);
  });

  const tripId = completedTrips[0].tripId;

  Logger.log('تعداد سفرهای تکمیل‌شده: ' + completedTrips.length);
  Logger.log('شناسه سفر انتخاب‌شده: ' + tripId);

  const result = calculateFinalTripFare({
    tripId: tripId,
    createdBy: 'SYSTEM'
  });

  Logger.log('========== FINAL FARE RESULT ==========');
  Logger.log(JSON.stringify(result, null, 2));
}

function diagnoseCompletedTripFare() {
  const tripId = '6cfa5112-a1d2-465e-bbbf-c5256da2bbe3';

  const result = tripOfferGetTrip_(tripId);
  const trip = result.trip;
  const sheet = result.sheet;

  const headers = sheet.getRange(
    1, 1, 1, sheet.getLastColumn()
  ).getValues()[0].map(h => String(h).trim());

  Logger.log('========== TRIP DIAGNOSTIC ==========');
  Logger.log('TripID: ' + tripId);
  Logger.log('TripStatus: ' + trip.TripStatus);

  Logger.log('StartedAt: ' + trip.StartedAt);
  Logger.log('CompletedAt: ' + trip.CompletedAt);

  Logger.log('ActualDurationMinutes: ' + trip.ActualDurationMinutes);
  Logger.log('ActualDistanceMeters: ' + trip.ActualDistanceMeters);

  Logger.log('ستون‌های موجود: ' + headers.join(' | '));

  const start = new Date(trip.StartedAt);
  const end = new Date(trip.CompletedAt);

  Logger.log('StartedAt Valid: ' + !isNaN(start.getTime()));
  Logger.log('CompletedAt Valid: ' + !isNaN(end.getTime()));

  if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
    Logger.log(
      'Duration From Timestamps: ' +
      Math.round((end.getTime() - start.getTime()) / 60000) +
      ' minutes'
    );
  }

  Logger.log('========== END DIAGNOSTIC ==========');
}

/**
 * محاسبه دقیق مدت واقعی سفر بر اساس زمان شروع و پایان
 * خروجی بر حسب دقیقه اعشاری است.
 */
function getTripActualDurationMinutes_(trip) {
  if (!trip || !trip.StartedAt || !trip.CompletedAt) {
    throw new Error('زمان شروع یا پایان سفر ثبت نشده است.');
  }

  const startedAt = new Date(trip.StartedAt);
  const completedAt = new Date(trip.CompletedAt);

  if (
    isNaN(startedAt.getTime()) ||
    isNaN(completedAt.getTime())
  ) {
    throw new Error('زمان شروع یا پایان سفر معتبر نیست.');
  }

  const elapsedMilliseconds =
    completedAt.getTime() - startedAt.getTime();

  if (
    elapsedMilliseconds <= 0 ||
    elapsedMilliseconds > 1440 * 60000
  ) {
    throw new Error('مدت واقعی سفر معتبر نیست.');
  }

  const durationMinutes = elapsedMilliseconds / 60000;

  if (
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0 ||
    durationMinutes > 1440
  ) {
    throw new Error('مدت واقعی سفر معتبر نیست.');
  }

  return durationMinutes;
}

function testFinalFareIdempotency() {

  const tripId = '6cfa5112-a1d2-465e-bbbf-c5256da2bbe3';

  Logger.log('========== FINAL FARE IDEMPOTENCY TEST ==========');

  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. دریافت Snapshotها
  const snapshotSheet = initializeTripPricingSnapshotSheet_();
  const snapshotValues = snapshotSheet.getDataRange().getValues();

  const snapshotHeaders = snapshotValues[0].map(h => String(h).trim());

  const snapshotRows = snapshotValues.slice(1).map(row => {
    const obj = {};
    snapshotHeaders.forEach((header, index) => {
      obj[header] = row[index];
    });
    return obj;
  });

  const beforeSnapshots = snapshotRows.filter(row =>
    String(row.TripID) === tripId &&
    String(row.CalculationType).toUpperCase() === 'FINAL_ACTUAL'
  );

  if (beforeSnapshots.length !== 1) {
    throw new Error(
      'تعداد Snapshot نهایی قبل از آزمون باید دقیقاً یک عدد باشد.'
    );
  }

  const originalQuoteId = String(beforeSnapshots[0].QuoteID);
  const originalFare = Number(beforeSnapshots[0].FinalFareRial);

  // 2. شمارش ریزمحاسبات
  const breakdownSheet = ss.getSheetByName(
    TRIP_PRICING_CONFIG.BREAKDOWN_SHEET
  );

  if (!breakdownSheet) {
    throw new Error('شیت TripFareBreakdowns پیدا نشد.');
  }

  const breakdownValues = breakdownSheet.getDataRange().getValues();
  const breakdownHeaders = breakdownValues[0].map(h => String(h).trim());

  const quoteIndex = breakdownHeaders.indexOf('QuoteID');

  if (quoteIndex < 0) {
    throw new Error('ستون QuoteID پیدا نشد.');
  }

  const beforeBreakdowns = breakdownValues.slice(1).filter(row =>
    String(row[quoteIndex]) === originalQuoteId
  ).length;

  // 3. دریافت وضعیت فعلی سفر
  const tripBefore = tripOfferGetTrip_(tripId).trip;

  const fareBefore = Number(tripBefore.FinalFareRial);

  // 4. اجرای مجدد محاسبه
  const result = calculateFinalTripFare({
    tripId: tripId,
    createdBy: 'TEST_IDEMPOTENCY'
  });

  Logger.log('RECALCULATION RESULT: ' + JSON.stringify(result));

  // 5. بررسی Snapshot بعد از اجرا
  const afterSnapshotValues = snapshotSheet.getDataRange().getValues();

  const afterSnapshots = afterSnapshotValues.slice(1).filter(row => {
    const obj = {};
    snapshotHeaders.forEach((header, index) => {
      obj[header] = row[index];
    });

    return (
      String(obj.TripID) === tripId &&
      String(obj.CalculationType).toUpperCase() === 'FINAL_ACTUAL'
    );
  });

  // 6. بررسی ریزمحاسبات بعد از اجرا
  const afterBreakdownValues = breakdownSheet.getDataRange().getValues();

  const afterBreakdowns = afterBreakdownValues.slice(1).filter(row =>
    String(row[quoteIndex]) === originalQuoteId
  ).length;

  // 7. بررسی مبلغ سفر
  const tripAfter = tripOfferGetTrip_(tripId).trip;

  const fareAfter = Number(tripAfter.FinalFareRial);

  // 8. کنترل نهایی
  if (!result.success) {
    throw new Error('اجرای مجدد محاسبه موفق نبود.');
  }

  if (result.alreadyCalculated !== true) {
    throw new Error('تابع محاسبه، اجرای قبلی را تشخیص نداده است.');
  }

  if (String(result.quoteId) !== originalQuoteId) {
    throw new Error('شناسه Quote در اجرای مجدد تغییر کرده است.');
  }

  if (afterSnapshots.length !== 1) {
    throw new Error('Snapshot تکراری ایجاد شده است.');
  }

  if (afterBreakdowns !== beforeBreakdowns) {
    throw new Error('تعداد ریزمحاسبات تغییر کرده است.');
  }

  if (
    fareBefore !== fareAfter ||
    fareAfter !== originalFare ||
    Number(result.finalFareRial) !== originalFare
  ) {
    throw new Error('مبلغ نهایی در اجرای مجدد تغییر کرده است.');
  }

  Logger.log('TEST 1: IDEMPOTENT EXECUTION: PASSED');
  Logger.log('TEST 2: SNAPSHOT DUPLICATION: PASSED');
  Logger.log('TEST 3: BREAKDOWN DUPLICATION: PASSED');
  Logger.log('TEST 4: FINAL FARE CONSISTENCY: PASSED');
  Logger.log('TEST 5: QUOTE ID CONSISTENCY: PASSED');

  Logger.log('========== ALL IDEMPOTENCY TESTS PASSED ==========');

  return {
    success: true,
    tripId: tripId,
    quoteId: originalQuoteId,
    finalFareRial: originalFare,
    snapshotCount: afterSnapshots.length,
    breakdownCount: afterBreakdowns
  };
}

function testFindDiscountFinalFareCandidate() {

  Logger.log('========== DISCOUNT FINAL FARE CANDIDATE TEST ==========');

  const usageRecords = getDiscountUsageRecords_();

  if (!Array.isArray(usageRecords)) {
    throw new Error('اطلاعات رزروهای تخفیف قابل دریافت نیست.');
  }

  const activeUsages = usageRecords.filter(item => {
    const status = String(
      item.data.UsageStatus || ''
    ).trim().toUpperCase();

    return ['RESERVED', 'IN_PROGRESS'].includes(status) &&
      item.data.TripID;
  });

  Logger.log('تعداد رزروهای فعال تخفیف: ' + activeUsages.length);

  if (activeUsages.length === 0) {
    Logger.log('هیچ رزرو فعال تخفیفی برای بررسی وجود ندارد.');
    return {
      success: true,
      candidateCount: 0,
      message: 'NO_ACTIVE_DISCOUNT_RESERVATIONS'
    };
  }

  const snapshotSheet = initializeTripPricingSnapshotSheet_();
  const snapshotValues = snapshotSheet.getDataRange().getValues();

  const snapshotHeaders = snapshotValues[0].map(
    h => String(h).trim()
  );

  const snapshotRows = snapshotValues.slice(1).map(row => {
    const obj = {};

    snapshotHeaders.forEach((header, index) => {
      obj[header] = row[index];
    });

    return obj;
  });

  const grouped = {};

  activeUsages.forEach(item => {
    const tripId = String(item.data.TripID);

    if (!grouped[tripId]) {
      grouped[tripId] = [];
    }

    grouped[tripId].push(item.data);
  });

  const candidates = [];

  Object.keys(grouped).forEach(tripId => {

    const usages = grouped[tripId];

    let trip;

    try {
      trip = tripOfferGetTrip_(tripId).trip;
    } catch (error) {
      Logger.log(
        'TRIP NOT FOUND: ' + tripId + ' | ' + error.message
      );
      return;
    }

    if (!trip) return;

    const tripStatus = String(
      trip.TripStatus || ''
    ).trim().toUpperCase();

    if (tripStatus !== 'COMPLETED') return;

    const finalSnapshots = snapshotRows.filter(row =>
      String(row.TripID) === tripId &&
      String(row.CalculationType).toUpperCase() === 'FINAL_ACTUAL'
    );

    const candidate = {
      tripId: tripId,
      tripStatus: tripStatus,
      usageCount: usages.length,
      usageIds: usages.map(u => String(u.UsageID)),
      usageStatuses: usages.map(u =>
        String(u.UsageStatus).toUpperCase()
      ),
      campaignCodes: usages.map(u => String(u.CampaignCode || '')),
      actualDistanceMeters: Number(trip.ActualDistanceMeters),
      actualDurationMinutes: Number(trip.ActualDurationMinutes),
      finalSnapshotCount: finalSnapshots.length
    };

    if (usages.length === 1 && finalSnapshots.length === 0) {
      candidate.eligible = true;
      candidates.push(candidate);
    } else {
      candidate.eligible = false;
      Logger.log(
        'CANDIDATE REQUIRES REVIEW: ' +
        JSON.stringify(candidate)
      );
    }
  });

  Logger.log('تعداد سفرهای مناسب آزمون: ' + candidates.length);

  candidates.forEach((candidate, index) => {
    Logger.log(
      'CANDIDATE ' + (index + 1) + ': ' +
      JSON.stringify(candidate)
    );
  });

  Logger.log('========== CANDIDATE TEST FINISHED ==========');

  return {
    success: true,
    candidateCount: candidates.length,
    candidates: candidates
  };
}

function inspectDiscountTestPrerequisites() {

  Logger.log('========== DISCOUNT TEST PREREQUISITES ==========');

  // 1. بررسی کمپین‌ها
  const campaigns = getAllDiscountCampaigns_();
  const now = new Date();

  const campaignReport = campaigns.map(c => ({
    code: c.CampaignCode,
    title: c.CampaignTitle,
    status: c.Status,
    regionId: c.RegionID,
    startAt: c.StartAt,
    endAt: c.EndAt,
    currentlyValid:
      String(c.Status).toUpperCase() === 'ACTIVE' &&
      new Date(c.StartAt).getTime() <= now.getTime() &&
      new Date(c.EndAt).getTime() >= now.getTime()
  }));

  Logger.log('CAMPAIGNS: ' + JSON.stringify(campaignReport));

  // 2. بررسی رانندگان، خودروها و نشست‌ها
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const profiles = tripOfferRead_(
    ss.getSheetByName('DriverProfiles')
  );

  const vehicles = tripOfferRead_(
    ss.getSheetByName('Vehicles')
  );

  const vehicleSessions = tripOfferRead_(
    ss.getSheetByName('DriverSessions')
  );

  const workSessions = tripOfferRead_(
    ss.getSheetByName('DriverWorkSessions')
  );

  const trips = tripOfferRead_(
    ss.getSheetByName('Trips')
  );

  const drivers = [];

  profiles.forEach(profile => {

    const driverId = String(profile.DriverID);

    if (
      String(profile.ProfileStatus).toUpperCase() !== 'ACTIVE'
    ) return;

    vehicles
      .filter(v =>
        String(v.DriverID) === driverId &&
        String(v.Status).toUpperCase() === 'APPROVED' &&
        (
          v.IsVerified === true ||
          String(v.IsVerified).toUpperCase() === 'TRUE'
        )
      )
      .forEach(vehicle => {

        const vehicleId = String(vehicle.VehicleID);

        const activeVehicleSession = vehicleSessions.some(s =>
          String(s.DriverID) === driverId &&
          String(s.VehicleID) === vehicleId &&
          String(s.Status).toUpperCase() === 'ACTIVE' &&
          !s.EndedAt
        );

        const onlineRegions = workSessions
          .filter(s =>
            String(s.DriverID) === driverId &&
            String(s.VehicleID) === vehicleId &&
            String(s.Status).toUpperCase() === 'ONLINE' &&
            !s.EndedAt
          )
          .map(s => String(s.RegionID));

        const hasActiveTrip = trips.some(t =>
          String(t.DriverID) === driverId &&
          TRIP_OFFER_CONFIG.ACTIVE_TRIP_STATUSES.includes(
            String(t.TripStatus).toUpperCase()
          )
        );

        if (activeVehicleSession && onlineRegions.length > 0) {
          drivers.push({
            driverId: driverId,
            vehicleId: vehicleId,
            vehicleTypeId: vehicle.VehicleTypeID,
            onlineRegions: onlineRegions,
            hasActiveTrip: hasActiveTrip,
            available: !hasActiveTrip
          });
        }
      });
  });

  Logger.log('AVAILABLE DRIVERS: ' + JSON.stringify(drivers));

  Logger.log('========== INSPECTION FINISHED ==========');

  return {
    success: true,
    campaigns: campaignReport,
    drivers: drivers
  };
}