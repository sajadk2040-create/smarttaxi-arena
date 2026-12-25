-- s021: the ceiling of unpaid commission a driver may carry, per region, in rials. NULL = no ceiling (the default).
ALTER TABLE regions ADD COLUMN driver_debt_limit bigint CHECK (driver_debt_limit >= 0);
