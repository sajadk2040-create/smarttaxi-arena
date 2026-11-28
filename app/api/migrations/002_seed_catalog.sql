-- Seed of the role/permission catalog, ported from the legacy Apps Script sheets.
-- Catalog only: no users and no test data.

INSERT INTO roles (code, name, description) VALUES
  ('SUPER_ADMIN', 'مدیر کل', 'دسترسی کامل سامانه'),
  ('REGION_MANAGER', 'مدیر منطقه', 'مدیریت مناطق مجاز'),
  ('FINANCE_MANAGER', 'مدیر مالی', 'مدیریت امور مالی مجاز'),
  ('SUPPORT', 'پشتیبان', 'رسیدگی به درخواست‌های پشتیبانی'),
  ('DRIVER', 'راننده', 'دسترسی به پنل راننده'),
  ('PASSENGER', 'مسافر', 'دسترسی به پنل مسافر')
ON CONFLICT (code) DO NOTHING;

INSERT INTO permissions (code, name, module, description) VALUES
  ('users.view', 'مشاهده کاربران', 'users', ''),
  ('users.create', 'ایجاد کاربران', 'users', ''),
  ('users.update', 'ویرایش کاربران', 'users', ''),
  ('users.disable', 'غیرفعال‌سازی کاربران', 'users', ''),
  ('regions.view', 'مشاهده مناطق', 'regions', ''),
  ('regions.create', 'ایجاد مناطق', 'regions', ''),
  ('regions.update', 'ویرایش مناطق', 'regions', ''),
  ('regions.delete', 'حذف مناطق', 'regions', ''),
  ('boundaries.view', 'مشاهده محدوده‌ها', 'boundaries', ''),
  ('boundaries.edit', 'ویرایش محدوده‌ها', 'boundaries', ''),
  ('boundaries.publish', 'انتشار محدوده‌ها', 'boundaries', ''),
  ('drivers.view', 'مشاهده رانندگان', 'drivers', ''),
  ('drivers.approve', 'تأیید رانندگان', 'drivers', ''),
  ('drivers.update', 'ویرایش رانندگان', 'drivers', ''),
  ('trips.view', 'مشاهده سفرها', 'trips', ''),
  ('trips.manage', 'مدیریت سفرها', 'trips', ''),
  ('finance.view', 'مشاهده امور مالی', 'finance', ''),
  ('finance.manage', 'مدیریت امور مالی', 'finance', ''),
  ('finance.settle', 'تسویه حساب', 'finance', ''),
  ('support.view', 'مشاهده پشتیبانی', 'support', ''),
  ('support.manage', 'رسیدگی به پشتیبانی', 'support', ''),
  ('reports.view', 'مشاهده گزارش‌ها', 'reports', ''),
  ('settings.manage', 'مدیریت تنظیمات', 'settings', ''),
  ('self.profile', 'مدیریت پروفایل شخصی', 'self', ''),
  ('self.trips', 'مشاهده سفرهای شخصی', 'self', '')
ON CONFLICT (code) DO NOTHING;

-- SUPER_ADMIN holds every permission (future migrations that add permissions must grant them too).
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM (VALUES
  ('REGION_MANAGER', 'users.view'),
  ('REGION_MANAGER', 'regions.view'),
  ('REGION_MANAGER', 'drivers.view'),
  ('REGION_MANAGER', 'drivers.approve'),
  ('REGION_MANAGER', 'drivers.update'),
  ('REGION_MANAGER', 'trips.view'),
  ('REGION_MANAGER', 'trips.manage'),
  ('REGION_MANAGER', 'finance.view'),
  ('REGION_MANAGER', 'support.view'),
  ('REGION_MANAGER', 'support.manage'),
  ('REGION_MANAGER', 'reports.view'),
  ('FINANCE_MANAGER', 'trips.view'),
  ('FINANCE_MANAGER', 'finance.view'),
  ('FINANCE_MANAGER', 'finance.manage'),
  ('FINANCE_MANAGER', 'finance.settle'),
  ('FINANCE_MANAGER', 'reports.view'),
  ('SUPPORT', 'trips.view'),
  ('SUPPORT', 'support.view'),
  ('SUPPORT', 'support.manage'),
  ('DRIVER', 'self.profile'),
  ('DRIVER', 'self.trips'),
  ('PASSENGER', 'self.profile'),
  ('PASSENGER', 'self.trips')
) AS v(role_code, perm_code)
JOIN roles r ON r.code = v.role_code
JOIN permissions p ON p.code = v.perm_code
ON CONFLICT DO NOTHING;

INSERT INTO settings (key, value, description) VALUES
  ('SYSTEM_NAME', 'SmartTaxi', 'Application name'),
  ('SYSTEM_LANGUAGE', 'fa', 'Default language'),
  ('SYSTEM_DIRECTION', 'rtl', 'Interface direction'),
  ('CURRENCY', 'IRR', 'Currency code; configure the actual unit before transactions'),
  ('DEFAULT_TIMEZONE', 'Asia/Tehran', 'System timezone')
ON CONFLICT (key) DO NOTHING;
