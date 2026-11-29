export const roleNames: Record<string, string> = {
  SUPER_ADMIN: 'مدیر کل',
  REGION_MANAGER: 'مدیر منطقه',
  FINANCE_MANAGER: 'مدیر مالی',
  SUPPORT: 'پشتیبان',
  DRIVER: 'راننده',
  PASSENGER: 'مسافر',
};
export const roleName = (code: string) => roleNames[code] ?? code;
