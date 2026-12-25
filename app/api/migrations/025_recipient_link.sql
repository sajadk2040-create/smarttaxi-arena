-- s046: the recipient of a delivery usually does not have the app. Each delivery gets a secret, unguessable link token;
-- whoever opens /t/<token> sees where the parcel is and, when the driver arrives, the delivery code. No login.
ALTER TABLE trips ADD COLUMN recipient_token text UNIQUE;
